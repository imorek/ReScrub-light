/* ===========================================================================
 * charts.js —— 辅助实现、图表浮层与动作表（第一批）
 * ---------------------------------------------------------------------------
 * 一、对话框辅助逻辑：
 *   - doFind / doReplace 查找与替换的执行逻辑
 *   - doSort / cellSortKey 排序实现（多关键字、升降序）
 *   - fnDescOf / pickFunctionCategory 函数说明与「插入函数」分类选择
 *   - applyTableStyle / applyCellStyle 套用表格样式与单元格样式
 *   - printPreview / doPrint 打印预览与打印
 * 二、图表与浮动对象：
 *   - addChartWindow(type, showTitle) 按当前选区数据插入
 *     柱形 / 折线 / 饼图 / 条形 / 散点 / 雷达图，返回可拖动、可缩放的浮动窗
 *   - addFloatBox(kind, content) 插入文本框 / 形状 / 图片等浮动对象
 * 三、const ACTIONS = {...} 动作表第一批定义（文件菜单、查找、排序、打印等），
 *     其余动作由 js/commands.js 用 Object.assign(ACTIONS, {...}) 追加。
 * 依赖：core.js、第三方 vendors/echarts-5.6.0.min.js
 * =========================================================================== */
/* =======================================================================
   辅助实现
   ======================================================================= */
let painterStyle = null;
function doFind(dlg, all) {
  const q = dlg.querySelector('#findQ').value;
  if (!q) { toast('请输入查找内容'); return; }
  const s = CS(), box = dlg.querySelector('#findResult');
  const hits = [];
  /* S6.17：改用存储层遍历（Object.keys(s.cells) 实测 3516 ms，且会物化 live 活对象） */
  const ql = q.toLowerCase();
  s._store.each(function (r, c, ct) {
    const txt = ct.f || (ct.v === undefined ? '' : String(ct.v));
    if (txt.toLowerCase().indexOf(ql) >= 0) hits.push({ r: r, c: c, txt: txt });
  });
  if (!hits.length) { box.innerHTML = '未找到匹配项'; return; }
  if (all) {
    box.innerHTML = '共找到 ' + hits.length + ' 个匹配项：<br>' + hits.slice(0, 30).map(h => refOf(h.r, h.c) + ' — ' + esc(h.txt)).join('<br>');
  } else {
    const cur = s.active;
    let best = null;
    for (let i = 0; i < hits.length; i++) { if (hits[i].r > cur.r || (hits[i].r === cur.r && hits[i].c > cur.c)) { best = hits[i]; break; } }
    if (!best) best = hits[0];
    activateCell(best.r, best.c, false);
    box.innerHTML = '已定位到 ' + refOf(best.r, best.c) + ' — ' + esc(best.txt);
  }
}
function doReplace(dlg, all) {
  /* S6.27：全表异步操作进行中时拒绝本命令——
     异步操作会分片让出主线程，期间用户若触发别的写命令，
     两者的写回会交错，结果不可预期（旧的会被覆盖或覆盖新的）。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  const q = dlg.querySelector('#findQ').value, rep = dlg.querySelector('#repQ').value;
  if (!q) { toast('请输入查找内容'); return; }
  const s = CS(), box = dlg.querySelector('#findResult');
  let n = 0;
  const written = [];
  pushUndo();
  /* S6.17：改用存储层遍历，并**先收集后替换**——
     原实现一边枚举代理键一边改值，改动会把格物化成 live 活对象，
     遍历期间再物化 120 万个格；实测枚举本身就要 3516 ms。 */
  const ql = q.toLowerCase(), targets = [];
  s._store.each(function (r, c, ct) {
    if (ct.f) return;
    const txt = ct.v === undefined ? '' : String(ct.v);
    if (!txt) return;
    if (txt.toLowerCase().indexOf(ql) >= 0) {
      const nv = txt.split(q).join(rep);
      if (nv !== txt) targets.push({ r: r, c: c, nv: nv });
    }
  });
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i], ct = s._store.objRC(t.r, t.c);
    ct.v = t.nv; n++; markDirtyKey(s.name, t.r + '_' + t.c);
    written.push(t);
    if (!all && n >= 1) break;
  }
  if (!n) undoStack.pop();
  /* W9：收尾重算从全表 recalcAll 收敛为按已改写格的局部重算（recalcFrom 走依赖图）。
     改动格集合通常远小于全表，大表上这是主要收益点。 */
  if (written.length && typeof recalcFrom === 'function') {
    for (let i = 0; i < written.length; i++) recalcFrom([written[i].r * s._store.maxc + written[i].c]);
  } else if (typeof recalcAll === 'function') recalcAll();
  renderGrid();
  box.innerHTML = n ? '已完成 ' + (all ? '全部' : '首个') + '替换，共 ' + n + ' 处' : '未找到匹配项';
}
/* 排序写回一格：直写列块（不建 live 活对象）。
   S6.40：原实现逐格 ensureCell 把整个排序范围物化成 live ——
   8 万格实测 live=80000，随后的快照因此慢 20 倍。
   只搬 v/f/s/cmt 四个字段，与原实现逐字一致（目标格刚被清空过，err/link 本就为空）。 */
function sortWriteCell(st, r, c, cell) {
  st.putBulkOverride(r, c, { v: cell.v, f: cell.f, s: cell.s, cmt: cell.cmt });
}
function doSort(colIdx, desc, hasHeader, ns) {
  const s = CS();
  if (ns.r2 >= MAXR && typeof ensureGridRows === 'function') ensureGridRows(ns.r2 + 1, ns.c2 + 1);
  const st = s._store;
  const start = hasHeader ? ns.r1 + 1 : ns.r1;
  /* 键取扁平形态（数值或字符串），整行快照后一次排序：比较器不再逐次做 String() 转换，
     文本通道复用进程内唯一 Collator，纯数值列完全不进文本比较。 */
  const rows = [];
  for (let r = start; r <= ns.r2; r++) {
    const row = [];
    /* 每格只取一次（原实现 getCell(r,c) 调用了两次，白白多一半的代理开销） */
    for (let c = ns.c1; c <= ns.c2; c++) { const g = getCell(r, c); row.push(g ? Object.assign({}, g) : null); }
    rows.push({ key: sortValOf(cellSortValue(colIdx, r)), row: row });
  }
  rows.sort(function (a, b) { return sortValCmp(a.key, b.key, desc); });
  pushUndo();
  /* 清空范围从 start 开始：hasHeader 时 start = r1+1，
     原实现从 r1 开始会把表头行一起删掉且无处写回（数据丢失，已修正）。 */
  for (let r = start; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) { delete s.cells[r + '_' + c]; markDirtyKey(s.name, r + '_' + c); }
  rows.forEach(function (item, i) {
    const r = start + i, src = item.row;
    for (let j = 0; j < src.length; j++) {
      const cell = src[j];
      if (!cell) continue;
      /* S6.40：直写列块，不物化 live 活对象（见 doSortAsync 的同名改动） */
      sortWriteCell(st, r, ns.c1 + j, cell);
      if (cell.f) computeCell(r, ns.c1 + j);
    }
  });
  /* 审计项 #14：UI 入口走 rsSortAsync（异步分片）；本同步版仅作 sort-async
     的对拍参考，保持「返回即重算完毕」的同步语义。 */
  recalcAll(); renderGrid();
}
/* S6.10 异步分片排序：与 doSort 等价，但按行块让出主线程。
   实测 30 万行 × 4 列的同步排序独占主线程 3383 ms：
     提取键与行快照 1432 ms + 原生排序 24 ms + 清空原区域 1021 ms + 写回 906 ms。
   原生 sort 本身很快（24 ms），不分片；其余三个阶段都按行块让出。 */
/* B2（S6.46）：排序是整表写，经 rsRunWrite 串行化；分片让出语义不变 */
function doSortAsync(colIdx, desc, hasHeader, ns, opts) {
  return rsRunWrite('sort', function (signal) {
    const merged = Object.assign({}, opts || {});
    if (signal) merged.signal = signal;
    return doSortWork(colIdx, desc, hasHeader, ns, merged);
  });
}
/* S6.63：按行排序——把选区每行转置为一条「列」，复用列排序的键扁平化与比较口径，
   再转置写回。异步分片让出、rsRunWrite 串行化均由 doSortAsync 统一提供。 */
async function doSortByRowWork(keyCol, desc, hasHeader, ns, opts) {
  const o = opts || {};
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const s = CS(), st = s._store;
  const start = hasHeader ? ns.r1 + 1 : ns.r1;
  const items = [];
  for (let r = start; r <= ns.r2; r++) {
    const row = [];
    for (let c = ns.c1; c <= ns.c2; c++) { const g = getCell(r, c); row.push(g ? Object.assign({}, g) : null); }
    const key = sortValOf(cellSortValue(keyCol, r));
    items.push({ key: key, row: row });
    if (signal && signal.aborted) throw new Error('排序已取消');
    if ((r - start) % 2000 === 0) await yieldTo();
  }
  const idx = items.map(function (_, i) { return i; });
  idx.sort(function (a, b) { const r = sortValCmp(items[a].key, items[b].key, desc); return r !== 0 ? r : a - b; });
  const order = idx.map(function (i) { return items[i].row; });
  items.length = 0;
  if (typeof pushUndoAsync === 'function') await pushUndoAsync({ yieldTo: yieldTo, signal: signal });
  else pushUndo();
  for (let i = 0; i < order.length; i++) {
    const r = start + i, row = order[i];
    for (let j = 0; j < row.length; j++) {
      const c = ns.c1 + j, cell = row[j];
      if (cell) sortWriteCell(st, r, c, cell);
      else sortWriteCell(st, r, c, { v: '', f: '', s: null, cmt: st.readCmt(r, c) });
      markDirtyKey(s.name, r + '_' + c);
    }
    if (signal && signal.aborted) throw new Error('排序已取消');
    if (i % 2000 === 0) await yieldTo();
  }
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({ yieldTo: yieldTo, signal: signal });
  else recalcAll();
  renderGrid();
}
async function doSortWork(colIdx, desc, hasHeader, ns, opts) {
  const o = opts || {};
  const rowChunk = o.rowChunk > 0 ? o.rowChunk : 2000;
  const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const s = CS();
  if (ns.r2 >= MAXR && typeof ensureGridRows === 'function') ensureGridRows(ns.r2 + 1, ns.c2 + 1);
  const st = s._store;
  const start = hasHeader ? ns.r1 + 1 : ns.r1;
  const total = ns.r2 - start + 1;
  const rows = [], keys = [];
  /* 阶段 1：提取排序键与行快照（键一次扁平化，主线程与后台内核共用同一批键） */
  for (let base = start; base <= ns.r2; base += rowChunk) {
    const end = Math.min(ns.r2, base + rowChunk - 1);
    for (let r = base; r <= end; r++) {
      const row = [];
      for (let c = ns.c1; c <= ns.c2; c++) { const g = getCell(r, c); row.push(g ? Object.assign({}, g) : null); }
      const key = sortValOf(cellSortValue(colIdx, r));
      rows.push({ key: key, row: row });
      keys.push(key);
    }
    if (onProgress) onProgress({ phase: 'extract', done: end - start + 1, total: total });
    if (signal && signal.aborted) throw new Error('排序已取消');
    await yieldTo();
  }
  /* 阶段 2：排序。
     小规模（< CALC_WORKER_MIN_ROWS）直接主线程直算——消息往返本身有成本，
     几十行的排序交给后台反而更慢。
     大规模把「次序计算」交后台内核：内核与主线程是同一套比较口径
     （见 js/calc-kernel.js 与 test/sort.assert.js 的跨实现对拍），
     结果逐元素相同；通道不可用 / 超时 / 出错一律自动回退主线程直算。
     注意：行快照仍在主线程提取（要跨线程传的只是键数组，不是单元格数据）。 */
  const offload = typeof CalcWorker !== 'undefined' && CalcWorker.enabled &&
    typeof CALC_WORKER_MIN_ROWS === 'number' && keys.length >= CALC_WORKER_MIN_ROWS;
  const order = [];
  if (offload) {
    const idx = await CalcWorker.run('sortIndex', { keys: keys, desc: !!desc });
    for (let i = 0; i < idx.length; i++) order.push(rows[idx[i]]);
  } else {
    const idx = rows.map(function (_, i) { return i; });
    idx.sort(function (a, b) { const r = sortValCmp(keys[a], keys[b], desc); return r !== 0 ? r : a - b; });
    for (let i = 0; i < idx.length; i++) order.push(rows[idx[i]]);
  }
  rows.length = 0;
  if (onProgress) onProgress({ phase: 'sorted', done: total, total: total, offload: !!offload });
  /* 阶段 3：清空原区域（与 doSort 同序：pushUndo 在排序之后、清空之前） */
  /* pushUndo 的结算与基线构建也分片让出（S6.10），否则这里会独占 2 s 以上 */
  if (typeof pushUndoAsync === 'function') await pushUndoAsync({ yieldTo: yieldTo, signal: signal });
  else pushUndo();
  for (let base = start; base <= ns.r2; base += rowChunk) {
    const end = Math.min(ns.r2, base + rowChunk - 1);
    for (let r = base; r <= end; r++) for (let c = ns.c1; c <= ns.c2; c++) { delete s.cells[r + '_' + c]; markDirtyKey(s.name, r + '_' + c); }
    if (onProgress) onProgress({ phase: 'clear', done: end - start + 1, total: ns.r2 - start + 1 });
    if (signal && signal.aborted) throw new Error('排序已取消');
    await yieldTo();
  }
  /* 阶段 4：写回 */
  for (let i = 0; i < order.length; i += rowChunk) {
    const end = Math.min(order.length, i + rowChunk);
    for (let k = i; k < end; k++) {
      const r = start + k, src = order[k].row;
      for (let j = 0; j < src.length; j++) {
        const cell = src[j];
        if (!cell) continue;
        /* S6.40：直写列块，不物化 live 活对象。
           原实现逐格 ensureCell → 整个排序范围变成 live（8 万格实测 live=80000），
           既吃内存，又让随后的快照慢 20 倍（真实浏览器实测 175 ms vs 8 ms）。
           公式的值由阶段 5 的 recalcAllAsync 统一重算（原实现的行内 computeCell 是冗余的）。 */
        sortWriteCell(st, r, ns.c1 + j, cell);
      }
    }
    if (onProgress) onProgress({ phase: 'write', done: end, total: order.length });
    if (signal && signal.aborted) throw new Error('排序已取消');
    await yieldTo();
  }
  /* 阶段 5：重算（复用 S6.9 的分片重算，同样不独占主线程） */
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({ yieldTo: yieldTo, signal: signal });
  else recalcAll();
  renderGrid();
}
/* S6.11 排序入口的统一封装：置忙碌闸门 → 异步排序 → 恢复；
   失败时也必须恢复闸门，否则用户会被永久锁死。 */
/* S6.46（B2）：闸门与串行化交给 doSortAsync → rsRunWrite；并发排序排队执行 */
function rsSortAsync(colIdx, desc, hasHeader, ns, doneMsg) {
  pushUndo();                       /* 与原同步路径保持一致：命令层先入一层，doSort 内再入一层 */
  return doSortAsync(colIdx, desc, hasHeader, ns, {}).then(function () {
    toast(doneMsg || '排序完成');
  }, function (e) {
    toast('排序失败：' + (e && e.message ? e.message : e));
    throw e;
  });
}
/* 排序键的原始显示值（空值返回 null）；扁平化与比较由 model.js 的 sortValOf / sortValCmp 完成。 */
function cellSortValue(c, r) {
  const ct = getCell(r, c);
  if (!ct || ct.v === '' || ct.v === undefined) return null;
  return ct.v;
}
function fnDescOf(n) {
  const map = {
    SUM: '求和函数：计算所选区域中所有数值的总和。语法 SUM(数值1, 数值2, …)，例如 =SUM(A1:A10)。',
    AVERAGE: '算术平均值：返回所选数值的平均数。语法 AVERAGE(数值1, …)，例如 =AVERAGE(B2:B20)。',
    MAX: '最大值函数：返回一组数值中的最大值。语法 MAX(数值1, …)。',
    MIN: '最小值函数：返回一组数值中的最小值。语法 MIN(数值1, …)。',
    COUNT: '计数函数：统计区域中包含数字的单元格个数。语法 COUNT(值1, …)。',
    COUNTA: '非空计数：统计区域中非空单元格个数，文本也计入。',
    IF: '逻辑判断：条件成立返回一个值，不成立返回另一个值。语法 IF(条件, 成立值, 不成立值)。',
    AND: '逻辑与：所有参数都为真时返回 TRUE。',
    OR: '逻辑或：任一参数为真即返回 TRUE。',
    NOT: '逻辑非：对参数的逻辑值取反。',
    ABS: '绝对值：返回数值的绝对值。',
    INT: '取整：将数值向下舍入为最接近的整数。',
    ROUND: '四舍五入：按指定小数位数对数值四舍五入。语法 ROUND(数值, 位数)。',
    ROUNDUP: '向上舍入：远离零方向按指定位数舍入。',
    ROUNDDOWN: '向下舍入：向零方向按指定位数舍入。',
    MOD: '取余：返回两数相除的余数。语法 MOD(被除数, 除数)。',
    POWER: '乘幂：返回数字的乘幂结果。',
    SQRT: '平方根：返回数值的正平方根。',
    SIGN: '符号函数：返回数字的符号（1、0 或 -1）。',
    LEN: '文本长度：返回文本字符串的字符个数。',
    LEFT: '左截取：从文本左侧开始返回指定个数的字符。',
    RIGHT: '右截取：从文本右侧开始返回指定个数的字符。',
    MID: '中间截取：从文本指定位置开始返回指定长度的字符。',
    UPPER: '将文本转换为大写字母。',
    LOWER: '将文本转换为小写字母。',
    PROPER: '将文本中每个单词的首字母转换为大写。',
    TRIM: '清除文本首尾空格，并压缩中间多余空格。',
    CONCATENATE: '文本合并：将多个文本项合并为一个文本字符串。',
    TEXTJOIN: '使用分隔符号连接区域中的文本。',
    SUBSTITUTE: '在文本中替换指定的字符。',
    REPT: '按给定次数重复文本。',
    FIND: '在文本中查找另一段文本的起始位置。',
    VALUE: '将文本形式的数字转换为数值。',
    TEXT: '将数值转换为指定格式的文本。',
    TODAY: '返回当前日期。',
    NOW: '返回当前日期和时间。',
    YEAR: '返回日期对应的年份。',
    MONTH: '返回日期对应的月份。',
    DAY: '返回日期对应的日。',
    DAYS: '返回两个日期之间的天数。',
    VLOOKUP: '纵向查找：在区域首列查找指定值并返回同行中指定列的值。语法 VLOOKUP(查找值, 区域, 列序号, 匹配方式)。',
    SUMIF: '条件求和：对满足条件的单元格求和。语法 SUMIF(条件区域, 条件, 求和区域)。',
    COUNTIF: '条件计数：统计满足条件的单元格个数。',
    AVERAGEIF: '条件平均值：对满足条件的单元格求平均。',
    MEDIAN: '中位数：返回一组数值的中位数。',
    LARGE: '返回数据集中第 k 个最大值。',
    SMALL: '返回数据集中第 k 个最小值。',
    STDEV: '估算样本的标准偏差。',
    RANK: '返回某数值在数据集中的排位。',
    ISBLANK: '判断单元格是否为空。',
    ISNUMBER: '判断值是否为数字。',
    ISTEXT: '判断值是否为文本。',
    COUNTBLANK: '统计区域中空白单元格的个数。',
    IFERROR: '当公式出错时返回指定值，否则返回公式结果。',
    ROW: '返回引用的行号。', COLUMN: '返回引用的列号。',
    ROWS: '返回引用区域中的行数。', COLUMNS: '返回引用区域中的列数。',
    PV: '返回投资的现值。', FV: '返回投资的未来值。', NPV: '返回投资的净现值。',
    IRR: '返回内部收益率。', PMT: '返回贷款的等额还款额。', RATE: '返回年金的各期利率。',
    DEC2BIN: '将十进制数转换为二进制数。', BIN2DEC: '将二进制数转换为十进制数。',
    HEX2DEC: '将十六进制数转换为十进制数。', DEC2HEX: '将十进制数转换为十六进制数。',
    WEBSERVICE: '从网络服务返回数据。', ENCODEURL: '返回 URL 编码后的字符串。',
    FILTERXML: '通过指定的 XPath 从 XML 数据中返回特定数据。',
    TRUE: '返回逻辑值 TRUE。', FALSE: '返回逻辑值 FALSE。'
  };
  return map[n] || '该函数属于所在类别，可在「插入函数」对话框中查看参数说明与示例。';
}
function pickFunctionCategory(cat) {
  toast('函数类别：' + cat);
  openDialog('insertFnDlg');
}
function applyTableStyle(code) {
  const ns = normSel();
  const themes = {
    'L0': ['#e6f6ef', '#c9ebdc', '#0ca76d'], 'L1': ['#f2f4f7', '#dfe4ea', '#5b6470'], 'L2': ['#fdf3e7', '#f7e0c2', '#b8842a'],
    'M0': ['#0ca76d', '#2f9c78', '#ffffff'], 'M1': ['#5b6470', '#76818f', '#ffffff'], 'M2': ['#e08c33', '#c9772a', '#ffffff'],
    'D0': ['#0a5c3e', '#09885a', '#ffffff'], 'D1': ['#2c3440', '#3b4552', '#ffffff'], 'D2': ['#5a3a1c', '#754c26', '#ffffff']
  };
  const t = themes[code] || themes['L0'];
  pushUndo();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = ensureCell(r, c);
    const st = Object.assign({}, ct.s || {});
    if (r === ns.r1) { st.bg = t[0]; st.col = t[2]; st.b = 1; }
    else st.bg = (r % 2 === 0) ? t[1] : '';
    ct.s = internStyle(st);
  }
  renderGrid(); toast('已套用表格样式');
}
function applyCellStyle(id) {
  const styles = {
    csNormal: {}, csGood: { bg: '#c6efce', col: '#006100' }, csBad: { bg: '#ffc7ce', col: '#9c0006' },
    csNeutral: { bg: '#ffeb9c', col: '#9c6500' }, csAccent: { b: 1, col: '#0ca76d' },
    csHeading: { b: 1, sz: '14', col: '#09885a' }, csCheck: { bg: '#fdeceb', col: '#d63a2f' },
    csExplain: { i: 1, col: '#5b6470' }, csTotal: { b: 1, bg: '#f2f4f7' },
    csLink: { col: '#0563c1', u: 1 }, csNote: { bg: '#fff7e6', col: '#8a6a20' }
  };
  const st = styles[id] || {};
  if (!rsUndoBegin()) return;
  applyFormat(st);
  toast('已应用单元格样式');
}
function printPreview() {
  const mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = '720px';
  const s = CS();
  let rowsHtml = '';
  const r1 = 0, r2 = Math.min(24, MAXR - 1), c1 = 0, c2 = Math.min(9, MAXC - 1);
  for (let r = r1; r <= r2; r++) {
    let line = '';
    for (let c = c1; c <= c2; c++) {
      const ct = getCell(r, c);
      line += '<div style="width:74px;border-right:1px solid #d5dae1;padding:4px 6px;overflow:hidden;white-space:nowrap;font-size:11px">' +
        esc(ct ? (ct.err || fmtValue(ct.v, ct.s)) : '') + '</div>';
    }
    rowsHtml += '<div style="display:flex;border-bottom:1px solid #e6eaef">' + line + '</div>';
  }
  dlg.innerHTML = '<div class="dlg-h">打印预览<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b" style="background:#eef1f5">' +
    '<div style="background:#fff;border:1px solid #d5dae1;box-shadow:0 8px 24px rgba(20,35,60,.14);padding:26px 24px">' +
    '<div style="font-size:13px;font-weight:700;margin-bottom:10px">' + esc(s.name) + '</div>' +
    '<div style="border-left:1px solid #d5dae1;border-top:1px solid #d5dae1;overflow:hidden">' + rowsHtml + '</div>' +
    '<div class="hint" style="margin-top:12px">第 1 页 · 纸张 A4 · 纵向 · 缩放 100%</div>' +
    '</div></div>' +
    '<div class="dlg-f"><button class="btn">页面设置</button><button class="btn pri">打印</button></div>';
  mask.appendChild(dlg); document.body.appendChild(mask);
  dlg.querySelector('.dlg-h .x').onclick = () => closeDialog(mask);
  dlg.querySelector('.dlg-f').children[0].onclick = () => { closeDialog(mask); openDialog('pageSetupDlg'); };
  dlg.querySelector('.dlg-f').children[1].onclick = () => { closeDialog(mask); doPrint(); };
}
function doPrint() { toast('已发送到默认打印机（演示环境不产生实际打印）'); }
/* ---------------------------------------------------------------------------
 * 图表 resize 的统一分发（2026-12-22 修复监听器泄漏）
 * 原实现：每渲染一个图表就 `window.addEventListener('resize', () => chart.resize())`。
 * 问题：用的是**匿名箭头函数**，永远无法 removeEventListener；而 addChartWindow()
 *       是「每次插入图表」都会走的路径 → 反复插入会无限累积监听器，且每个都持有
 *       chart 实例（连带 canvas / DOM 子树）无法被回收。resize 时还会对一堆已脱离
 *       文档的图表做无用功。
 * 现做法：全局**只装一个** resize 监听器，内部遍历登记表；宿主元素已不在文档里的
 *       条目当场剔除（释放引用），resize 抛错的条目同样剔除。
 * ------------------------------------------------------------------------- */
const chartResizeList = [];
let chartResizeBound = false;
function chartRegisterResize(host, chart) {
  chartResizeList.push({ host: host, chart: chart });
  if (chartResizeBound) return;
  chartResizeBound = true;
  window.addEventListener('resize', function () {
    for (let i = chartResizeList.length - 1; i >= 0; i--) {
      const it = chartResizeList[i];
      /* 宿主已脱离文档 → 剔除，释放对 chart 的引用（这是泄漏的关键收口） */
      if (!it.host || !it.chart || (typeof document !== 'undefined' && document.contains && !document.contains(it.host))) {
        chartResizeList.splice(i, 1);
        continue;
      }
      try { it.chart.resize(); }
      catch (e) { chartResizeList.splice(i, 1); }   /* 已 dispose 的图表：剔除即可 */
    }
  });
}
/* 供测试与诊断读取当前登记条数 */
function chartResizePending() { return chartResizeList.length; }

function addChartWindow(type, showTitle) {
  const ns = normSel();
  const cats = [], series = [];
  const c0 = ns.c1, r0 = ns.r1;
  let rStart = ns.r1;
  const headCell = getCell(ns.r1, ns.c1);
  const hasHead = false;
  for (let r = ns.r1; r <= ns.r2; r++) {
    const a = getCell(r, c0);
    cats.push(a && a.v !== '' ? String(a.v) : refOf(r, c0));
  }
  const colCount = Math.min(3, ns.c2 - ns.c1);
  for (let j = 1; j <= colCount; j++) {
    const data = [];
    for (let r = ns.r1; r <= ns.r2; r++) {
      const ct = getCell(r, c0 + j);
      data.push(ct ? (asNum(ct.v) || 0) : 0);
    }
    series.push({ name: colName(c0 + j) + ' 列', type: type === 'pie' ? 'pie' : (type === 'line' ? 'line' : (type === 'area' ? 'line' : 'bar')), data: data, smooth: true, areaStyle: type === 'area' ? {} : undefined });
  }
  /* S6.56：单列选区（无数值系列）时饼图/雷达图会读 series[0].data 崩溃——
     此前 bar/line 静默出空图、pie/radar 直接抛错。统一明确拒绝。 */
  if (!series.length) { toast('图表需要至少两列数据：首列为分类，其余列为数值系列'); return; }
  const win = el('div', 'float-win');
  win.style.cssText = 'left:' + (140 + Math.random() * 60) + 'px;top:' + (110 + Math.random() * 50) + 'px;width:520px;height:340px;';
  const s = CS();
  win.innerHTML = '<div class="fw-h">' + ico('chart', 15) + '<span>图表 ' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2) + '</span>' +
    '<button class="x">' + ico('close', 13) + '</button></div>' +
    '<div class="fw-b"><div class="chart-host" style="width:100%;height:100%"></div></div>' +
    '<svg class="fw-resize" viewBox="0 0 12 12" fill="none" stroke="#8b95a1" stroke-width="1.4"><path d="M11 5L5 11M11 9l-2 2"/></svg>';
  win.style.position = 'absolute';
  document.querySelector('.sheet-area').appendChild(win);
  win.querySelector('.x').onclick = () => win.remove();
  const host = win.querySelector('.chart-host');
  const opt = {
    color: ['#0ca76d', '#e08c33', '#00b050', '#7030a0'],
    tooltip: { trigger: 'axis' },
    legend: { top: 4, textStyle: { fontSize: 11 } },
    grid: { left: 46, right: 18, top: showTitle ? 46 : 28, bottom: 28 },
    title: showTitle ? { text: s.name + ' 数据图表', left: 'center', top: 6, textStyle: { fontSize: 13, color: '#252b34' } } : undefined,
    xAxis: type === 'pie' ? undefined : { type: 'category', data: cats, axisLabel: { fontSize: 10, color: '#5b6470' } },
    yAxis: type === 'pie' ? undefined : { type: 'value', axisLabel: { fontSize: 10, color: '#5b6470' }, splitLine: { lineStyle: { color: '#eef1f5' } } },
    series: type === 'pie'
      ? [{ type: 'pie', radius: ['38%', '66%'], center: ['50%', '54%'], data: cats.map((n, i) => ({ name: n, value: series[0].data[i] })), label: { fontSize: 10 } }]
      : (type === 'bar' ? series.map(x => ({ name: x.name, type: 'bar', data: x.data, barMaxWidth: 22 })) : series)
  };
  if (type === 'hbar' && type !== 'pie') { opt.yAxis = { type: 'category', data: cats, axisLabel: { fontSize: 10 } }; opt.xAxis = { type: 'value', axisLabel: { fontSize: 10 } }; }
  if (type === 'scatter') { opt.series = series.map(x => ({ name: x.name, type: 'scatter', data: x.data.map((v, i) => [i, v]), symbolSize: 8 })); }
  if (type === 'radar') {
    opt.radar = { indicator: cats.slice(0, 8).map(n => ({ name: n, max: Math.max.apply(null, series[0].data.concat([1])) })), radius: '60%', center: ['50%', '56%'] };
    opt.series = series.map(x => ({ name: x.name, type: 'radar', data: [{ value: x.data.slice(0, 8) }] }));
  }
  try {
    const chart = echarts.init(host);
    chart.setOption(opt);
    setTimeout(() => chart.resize(), 60);
    chartRegisterResize(host, chart);
  } catch (e) {
    if (window.RSLog) { window.RSLog.warn('图表', '图表渲染失败：' + (e && e.message ? e.message : e), e && e.stack ? e.stack : ''); }
    host.innerHTML = '<div class="hint" style="padding:20px">图表渲染环境未就绪</div>';
  }
  /* 拖动与缩放 */
  const head = win.querySelector('.fw-h');
  head.addEventListener('mousedown', function (e) {
    if (e.target.closest('.x')) return;
    const sx = e.clientX, sy = e.clientY, ox = win.offsetLeft, oy = win.offsetTop;
    function mv(ev) { win.style.left = (ox + (ev.clientX - sx) / uiScale) + 'px'; win.style.top = (oy + (ev.clientY - sy) / uiScale) + 'px'; }
    function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); if (host._echart) host._echart.resize(); }
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    e.preventDefault();
  });
  const rs = win.querySelector('.fw-resize');
  rs.addEventListener('mousedown', function (e) {
    const sx = e.clientX, sy = e.clientY, ow = win.offsetWidth, oh = win.offsetHeight;
    function mv(ev) { win.style.width = Math.max(280, ow + (ev.clientX - sx) / uiScale) + 'px'; win.style.height = Math.max(200, oh + (ev.clientY - sy) / uiScale) + 'px'; try { echarts.getInstanceByDom(host).resize(); } catch (x) { } }
    function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); }
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    e.preventDefault(); e.stopPropagation();
  });
  toast('已插入图表，可拖动标题栏移动、拖拽右下角缩放');
}
/* 浮层小工具：文本框 / 形状 / 图片 */
function addFloatBox(kind, content) {
  const win = el('div', 'float-win');
  win.style.cssText = 'left:' + (180 + Math.random() * 80) + 'px;top:' + (120 + Math.random() * 60) + 'px;width:300px;height:150px;';
  const bars = kind === 'image' ? '' : '<div style="flex:0 0 30px;display:flex;align-items:center;gap:14px;padding:0 12px;border-bottom:1px solid var(--line-2);background:#fbfcff;font-size:12px;color:#5b6470">' +
    '<span><b>B</b></span><span><i>I</i></span><span><u>U</u></span><span style="color:#d63a2f">A</span><span style="background:#ffd54f;padding:0 6px;border-radius:3px">高亮</span></div>';
  win.innerHTML = '<div class="fw-h">' + ico(kind === 'image' ? 'image' : (kind === 'shape' ? 'shapes' : 'tbox'), 15) + '<span>' + ({ image: '图片', shape: '形状', text: '文本框' })[kind] + '</span><button class="x">' + ico('close', 13) + '</button></div>' +
    (kind === 'image' ? '<div class="fw-b"><img src="' + content + '" style="max-width:100%;max-height:100%" alt="插入的图片"></div>' :
      kind === 'shape' ? '<div class="fw-b" style="display:flex;align-items:center;justify-content:center"><div style="width:70%;height:68%;border:2px solid #0ca76d;border-radius:8px;background:rgba(12,167,109,.10)"></div></div>'
        : bars + '<div class="fw-b" style="padding:12px;font-size:13px;line-height:1.7" contenteditable="true">在此输入文本内容…</div>') +
    '<svg class="fw-resize" viewBox="0 0 12 12" fill="none" stroke="#8b95a1" stroke-width="1.4"><path d="M11 5L5 11M11 9l-2 2"/></svg>';
  document.querySelector('.sheet-area').appendChild(win);
  win.querySelector('.x').onclick = () => win.remove();
  const head = win.querySelector('.fw-h');
  head.addEventListener('mousedown', function (e) {
    if (e.target.closest('.x')) return;
    const sx = e.clientX, sy = e.clientY, ox = win.offsetLeft, oy = win.offsetTop;
    function mv(ev) { win.style.left = (ox + (ev.clientX - sx) / uiScale) + 'px'; win.style.top = (oy + (ev.clientY - sy) / uiScale) + 'px'; }
    function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); }
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    e.preventDefault();
  });
  toast('已插入' + ({ image: '图片', shape: '形状', text: '文本框' })[kind] + '，可拖动与缩放');
}
/* =======================================================================
   全部功能动作
   ======================================================================= */
const ACTIONS = {
  /* 剪贴板 */
  paste: () => pasteClip(),
  pasteValues: function () {
    if (!clipData) { toast('剪贴板为空'); return; }
    if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return Promise.resolve(); }
    pushUndo(); const s = CS(), base = s.active;
    clipData.rows.forEach(function (row, i) {
      row.forEach(function (src, j) {
        if (!src) return;
        const r = base.r + i, c = base.c + j;
        if (r >= MAXR || c >= MAXC) return;
        const t = ensureCell(r, c); t.f = ''; t.s = null; t.v = src.v; t.err = null;
      });
    });
    return rsRecalcThen(function () { renderGrid(); toast('已粘贴为数值'); });
  },
  pastePic: () => toast('已粘贴为图片（演示环境以缩略图占位）'),
  pasteLink: () => toast('已粘贴链接'),
  pasteKeep: () => toast('粘贴选项：保持源格式'),
  pasteMatch: () => toast('粘贴选项：匹配目标格式'),
  pasteBorder: () => toast('粘贴选项：仅粘贴边框'),
  pasteNoBorder: () => toast('粘贴选项：无边框'),
  pasteSpecial: () => openDialog('pasteSpecialDlg'),
  pasteTranspose: function () {
    if (!clipData) { toast('剪贴板为空'); return; }
    if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return Promise.resolve(); }
    pushUndo(); const s = CS(), base = s.active;
    clipData.rows.forEach(function (row, i) { row.forEach(function (src, j) {
      if (!src) return;
      const r = base.r + j, c = base.c + i;
      if (r >= MAXR || c >= MAXC) return;
      const t = ensureCell(r, c); t.v = src.v; t.f = src.f; t.s = src.s; if (t.f) computeCell(r, c);
    }); });
    return rsRecalcThen(function () { renderGrid(); toast('已转置粘贴'); });
  },
  cut: () => copySel(true),
  copy: () => copySel(false),
  brush: function () {
    const ns = normSel(), ct = getCell(ns.r1, ns.c1);
    painterStyle = ct && ct.s ? Object.assign({}, ct.s) : {};
    toast('格式已复制，请选择目标区域');
  },
  /* 字体 */
  bold: () => applyFormatToggle('b'),
  italic: () => applyFormatToggle('i'),
  underline: () => applyFormatToggle('u'),
  strike: () => applyFormatToggle('st'),
  fontColor: () => pickColorDialog('col'),
  fillColor: () => pickColorDialog('bg'),
  pinyin: () => infoDlg('拼音指南', '<div class="hint" style="line-height:1.9">拼音指南可将选定单元格中的中文汉字标注拼音，便于低龄读者阅读。</div><div class="frow" style="margin-top:10px"><label>对齐方式</label><select class="sel"><option>居中</option><option>左对齐</option><option>右对齐</option></select></div><div class="frow"><label>字号</label><select class="sel"><option>与正文一致</option><option>正文的 80%</option><option>正文的 60%</option></select></div><div class="fout hint">示例：中国 → zhōng guó</div>'),
  fontUp: () => applyFontSize(2),
  fontDown: () => applyFontSize(-2),
  clearFmt: () => clearSel('format'),
  /* 对齐 */
  alignL: () => applyFormat({ al: 'left' }),
  alignC: () => applyFormat({ al: 'center' }),
  alignR: () => applyFormat({ al: 'right' }),
  alignT: () => applyFormat({ va: 'top' }),
  alignM: () => applyFormat({ va: 'middle' }),
  alignB: () => applyFormat({ va: 'bottom' }),
  wrapText: () => applyFormatToggle('wrap'),
  incIndent: () => toast('已增加缩进'),
  decIndent: () => toast('已减少缩进'),
  textDir: () => toast('文字方向：水平/垂直排列'),
  rotateText: () => toast('已旋转文字 90°'),
  shrinkFit: () => applyFormat({ sz: '10' }),
  /* 数字格式 */
  fmtCurrency: () => numFmtApply('货币'),
  fmtPercent: () => numFmtApply('百分比'),
  fmtComma: () => numFmtApply('数值'),
  fmtDate: () => numFmtApply('短日期'),
  fmtTime: () => numFmtApply('时间'),
  incDecimal: () => decimalApply(1),
  decDecimal: () => decimalApply(-1)
};
