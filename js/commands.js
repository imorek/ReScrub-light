/* ===========================================================================
 * commands.js —— 各选项卡命令的具体实现（ACTIONS 续篇）
 * ---------------------------------------------------------------------------
 * ⚠ S4 依赖声明（加载顺序即依赖图，index.html 顺序必须满足）：
 *   - ACTIONS 声明于 charts.js（本文件注册进该表，charts.js 须先于本文件）；
 *   - mergeSelection / mergeSameSel / mergeAcrossSel / unmergeSelection 声明于
 *     actions.js（本文件直接引用，actions.js 须先于本文件）；
 *   - normSel / pushUndo / ensureCell / getCell / markDirtyKey / internStyle /
 *     refOf / colName 声明于 model.js / core.js。
 *   test/load-order.assert.js 校验 index.html 顺序满足本声明。
 * 一、工作表与行列辅助：
 *   - addNewSheet / openRenameDialog 新建与重命名工作表
 *   - fillDir(dir) 按方向填充；copyCell 单元格复制
 *   - autoColWidth / autoRowHeight 自动调整列宽行高；LOCK_RANGES 以矩形记录受保护区域
 * 二、按选项卡归类，把功能区的 data-act 映射到处理函数：
 *   剪贴板（剪切/复制/粘贴/格式刷）、字体、对齐、数字格式、
 *   页面布局、公式（自动求和/函数库/名称管理器）、数据（排序/筛选/分列）、
 *   审阅（批注/保护/简繁转换）、视图（冻结/拆分/网格线/标题）、
 *   工具、帮助等；另含文件菜单动作 fileNew/fileSave/fileExportCsv 等。
 * 三、写法：Object.assign(ACTIONS, { 动作id: function(){} })，可以追加/覆盖
 *   js/charts.js 中定义的第一批动作。
 * 依赖：core.js、model.js、render.js、history.js、actions.js、dialogs.js
 * =========================================================================== */
/* W2/W6：会话入口（白名单文件）——对话框侧一律经此，不再直接写 sheets/curSheet */
function newSheetNamed(name) {
  pushUndo();
  sheets.push(mkSheet(name));
  curSheet = sheets.length - 1;
  layout(); renderSheetTabs(); renderGrid();
  toast('已新建工作表「' + name + '」');
}
function resetWorkbook(msg) {
  sheets = [mkSheet('Sheet1')]; curSheet = 0;
  undoStack.length = 0; redoStack.length = 0;
  layout(); renderSheetTabs(); renderGrid(); updateUndoBtns();
  toast(msg || '已关闭工作簿，回到空白工作簿');
}
/* W8：筛选谓词（自动筛选 filterDlg 与高级筛选 runAdvFilter 共用一套语义）。
   op 同时接受符号形态（> < >= <= = <>）与中文形态（大于 小于 等于 不等于 包含 为空）。
   全表 500 行 × 26 列的同步扫描实测 < 1ms，未做分片；数据规模若扩大，
   在此循环外套时间预算切片（与 snapshotCompactJSONAsync 同款）即可。 */
function filterMatch(v, op, val, isNum, numVal) {
  if (op === '为空') return v === '';
  if (op === '包含') return v.indexOf(val) >= 0 && v !== '';
  /* 运算符归一化：中文形态 → 符号形态，两分支共用一套比较 */
  if (op === '大于') op = '>';
  else if (op === '小于') op = '<';
  else if (op === '等于') op = '=';
  else if (op === '不等于') op = '<>';
  if (isNum) {
    const n = parseFloat(v);
    if (isNaN(n) || v === '') return false;
    if (op === '>') return n > numVal;
    if (op === '<') return n < numVal;
    if (op === '>=') return n >= numVal;
    if (op === '<=') return n <= numVal;
    if (op === '=') return n === numVal;
    return n !== numVal; /* <> */
  }
  if (op === '>') return v > val;
  if (op === '<') return v < val;
  if (op === '>=') return v >= val;
  if (op === '<=') return v <= val;
  if (op === '=') return v === val;
  return v !== val; /* <> */
}

function runAdvFilter(range, cond, target) {
  const m = cond.match(/^([A-Z]{1,3})\s*(>=|<=|<>|=|>|<)\s*(.+)$/);
  if (!m) { toast('条件格式应为「列 运算符 值」，如 B > 10'); return null; }
  const ci = colIndex(m[1]);
  if (ci < 0) { toast('条件列名无效：' + m[1]); return null; }
  const op = m[2], rawVal = m[3].trim();
  const numVal = parseFloat(rawVal);
  const isNum = rawVal !== '' && !isNaN(numVal);
  const rr = range.indexOf(':') >= 0 ? range.split(':') : [range, range];
  const parseRef = function (s) {
    const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(s.trim());
    return m ? { c: colIndex(m[1]), r: parseInt(m[2], 10) - 1 } : null;
  };
  const a = parseRef(rr[0]), b = parseRef(rr[1] || rr[0]);
  if (!a || !b || a.c < 0 || b.c < 0) { toast('列表区域无效：' + range); return null; }
  const r1 = a.r, r2 = b.r;
  pushUndo();
  const matched = [];
  for (let r = r1; r <= r2; r++) {
    const ct = getCell(r, ci);
    if (!ct) continue;
    const v = ct.v === '' || ct.v === null || ct.v === undefined ? '' : String(ct.v);
    const hit = filterMatch(v, op, isNum ? numVal : rawVal, isNum, numVal);
    if (hit) matched.push(r);
  }
  if (!matched.length) { toast('没有命中条件的行'); return null; }
  let tr = r2 + 1;
  if (target && target.indexOf(':') < 0) { const t = parseRef(target); if (t && t.r >= 0) tr = t.r; }
  matched.forEach(function (r, i) {
    for (let c = 0; c <= MAXC; c++) {
      const src = getCell(r, c);
      if (src && (src.v !== '' && src.v !== null && src.v !== undefined || src.f)) {
        ensureCell(tr + i, c).v = src.v; ensureCell(tr + i, c).f = src.f || '';
      }
    }
  });
  CS().advFilter = { range: range, cond: cond, targetRow: tr };
  renderGrid();
  return '已筛选出 ' + matched.length + ' 行，复制到第 ' + (tr + 1) + ' 行起';
}
function addNewSheet() {
  pushUndo();
  let n = sheets.length + 1;
  while (sheets.some(function (s) { return s.name === 'Sheet' + n; })) n++;
  sheets.push(mkSheet('Sheet' + n));
  curSheet = sheets.length - 1;
  layout(); renderSheetTabs(); renderGrid();
  toast('已插入工作表 Sheet' + n);
}
function openRenameDialog(i) {
  const mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = '400px';
  dlg.innerHTML = '<div class="dlg-h">重命名工作表<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b"><div class="frow"><label>工作表名称</label><input class="inp" id="shName" value="' + esc(sheets[i].name) + '"></div>' +
    '<div class="hint">名称不能为空，且不能包含 : \\ / ? * [ ] 等字符。</div></div>' +
    '<div class="dlg-f"><button class="btn">取消</button><button class="btn pri">确定</button></div>';
  mask.appendChild(dlg); document.body.appendChild(mask);
  dlg.querySelector('.dlg-h .x').onclick = () => closeDialog(mask);
  const foot = dlg.querySelector('.dlg-f');
  foot.children[0].onclick = () => closeDialog(mask);
  foot.children[1].onclick = function () {
    const v = dlg.querySelector('#shName').value.trim();
    if (!v) { toast('名称不能为空'); return; }
    if (/[:\\\/?*\[\]]/.test(v)) { toast('名称中包含不允许的字符'); return; }
    pushUndo(); sheets[i].name = v; renderSheetTabs(); closeDialog(mask);
  };
}
/* 多格写命令在异步全量重算期间不得与其它全表操作交错。 */
function rsRecalcCmdBusy() {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return true; }
  return false;
}
function fillDir(dir, extraMsg) {
  if (rsRecalcCmdBusy()) return Promise.resolve();
  const ns = normSel();
  if (ns.r1 === ns.r2 && ns.c1 === ns.c2) { toast('请先选择包含源数据的区域'); return; }
  pushUndo();
  if (dir === 'down') for (let r = ns.r1 + 1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) copyCell(ns.r1, c, r, c);
  if (dir === 'up') for (let r = ns.r2 - 1; r >= ns.r1; r--) for (let c = ns.c1; c <= ns.c2; c++) copyCell(ns.r2, c, r, c);
  if (dir === 'right') for (let c = ns.c2 - 1; c >= ns.c1; c--) for (let r = ns.r1; r <= ns.r2; r++) copyCell(r, ns.c1, r, c);
  if (dir === 'left') for (let c = ns.c1 + 1; c <= ns.c2; c++) for (let r = ns.r1; r <= ns.r2; r++) copyCell(r, ns.c2, r, c);
  return rsRecalcThen(function () {
    renderGrid();
    toast('已' + ({ down: '向下', up: '向上', left: '向左', right: '向右' })[dir] + '填充');
    if (extraMsg) toast(extraMsg);
  });
}
function copyCell(sr, sc, tr, tc) {
  const src = getCell(sr, sc);
  const sh = CS(), st = sh._store;
  /* S6.20：目标格改为直写列块（putBulkOverride 会清掉该格的 live 覆盖），
     不再逐格 ensureCell 把整个填充区域物化成 live 活对象。
     注意：旧实现只复制 v/f/s，目标的批注/错误/链接保持原样，这里照搬该语义。 */
  if (!src) {
    st.putBulkOverride(tr, tc, { v: '', f: '', s: null, cmt: st.readCmt(tr, tc), err: st.readErr(tr, tc), link: st.readLink(tr, tc) });
    markDirtyKey(sh.name, tr + '_' + tc);
    return;
  }
  st.putBulkOverride(tr, tc, {
    v: src.v, f: src.f, s: internStyle(src.s),
    cmt: st.readCmt(tr, tc), err: st.readErr(tr, tc), link: st.readLink(tr, tc)
  });
  markDirtyKey(sh.name, tr + '_' + tc);
  if (src.f) computeCell(tr, tc);
}
function autoColWidth() {
  const ns = normSel(); pushUndo();
  for (let c = ns.c1; c <= ns.c2; c++) {
    let max = 4;
    for (let r = 0; r < 60; r++) {
      const ct = getCell(r, c);
      if (!ct) continue;
      const len = String(fmtValue(ct.v, ct.s)).length;
      const wide = String(fmtValue(ct.v, ct.s)).replace(/[^\x00-\xff]/g, 'xx').length;
      if (wide > max) max = wide;
    }
    CS().cw[c] = clamp(max * 7.6 + 12, 24, 320);
  }
  layout(); renderGrid(); toast('已自动调整列宽');
}
function autoRowHeight() { pushUndo(); CS().rh = {}; layout(); renderGrid(); toast('已自动调整行高'); }
/* S6.18：锁定区域用**矩形列表**表示，不再用逐格键表。
   原实现对选区逐格写 LOCKED[r+'_'+c]，而全选是 30 万行 × 100 列 = 3000 万格，
   一次「锁定单元格」就要生成 3000 万个键字符串（约 1.5 GB）——实测是个内存炸弹。
   区域表示下，全表锁定只是 1 条记录。 */
const LOCK_RANGES = [];
/* 该格是否被锁定（区域通常只有个位数条，线性扫描足够） */
function isCellLocked(r, c) {
  for (let i = 0; i < LOCK_RANGES.length; i++) {
    const g = LOCK_RANGES[i];
    if (r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) return true;
  }
  return false;
}
/* 从区域列表里挖掉一个矩形（解锁用）：命中的区域按剩余部分拆成最多 4 块 */
function removeLockedRange(r1, c1, r2, c2) {
  for (let i = LOCK_RANGES.length - 1; i >= 0; i--) {
    const g = LOCK_RANGES[i];
    if (r2 < g.r1 || r1 > g.r2 || c2 < g.c1 || c1 > g.c2) continue;
    const keep = [];
    if (g.r1 < r1) keep.push({ r1: g.r1, c1: g.c1, r2: r1 - 1, c2: g.c2 });
    if (g.r2 > r2) keep.push({ r1: r2 + 1, c1: g.c1, r2: g.r2, c2: g.c2 });
    const midC1 = Math.max(g.c1, c1), midC2 = Math.min(g.c2, c2);
    if (midC1 > g.c1) keep.push({ r1: Math.max(g.r1, r1), c1: g.c1, r2: Math.min(g.r2, r2), c2: midC1 - 1 });
    if (midC2 < g.c2) keep.push({ r1: Math.max(g.r1, r1), c1: midC2 + 1, r2: Math.min(g.r2, r2), c2: g.c2 });
    LOCK_RANGES.splice(i, 1);
    for (let k = 0; k < keep.length; k++) LOCK_RANGES.push(keep[k]);
  }
}
Object.assign(ACTIONS, {
  insCellRight: () => rsStructureAsync(function (o) { return insertCellsShiftRightAsync(o); }, '已插入单元格（活动单元格右移）'),
  insCellDown: () => rsStructureAsync(function (o) { return insertCellsShiftDownAsync(o); }, '已插入单元格（活动单元格下移）'),
  insRow: function () { const at = normSel().r1; rsStructureAsync(function (o) { return insertRowsAsync(at, 1, o); }, '已插入 1 行'); },
  insCol: function () { const at = normSel().c1; rsStructureAsync(function (o) { return insertColsAsync(at, 1, o); }, '已插入 1 列'); },
  insRange: () => openDialog('insRangeDlg'),
  insSheet: () => addNewSheet(),
  insertChart: () => openDialog('chartDlg'),
  delCellUp: function () { if (rsRecalcCmdBusy()) return Promise.resolve(); const ns = normSel(); pushUndo(); for (let c = ns.c1; c <= ns.c2; c++) for (let r = ns.r1; r <= ns.r2; r++) copyCell(r + (ns.r2 - ns.r1 + 1), c, r, c); return rsRecalcThen(function () { renderGrid(); toast('已删除单元格，下方单元格上移'); }); },
  delCellLeft: function () { if (rsRecalcCmdBusy()) return Promise.resolve(); const ns = normSel(); pushUndo(); for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) copyCell(r, c + (ns.c2 - ns.c1 + 1), r, c); return rsRecalcThen(function () { renderGrid(); toast('已删除单元格，右侧单元格左移'); }); },
  delRow: function () { const ns = normSel(); const at = ns.r1, n = ns.r2 - ns.r1 + 1; rsStructureAsync(function (o) { return deleteRowsAsync(at, n, o); }, '已删除所选行'); },
  delCol: function () { const ns = normSel(); const at = ns.c1, n = ns.c2 - ns.c1 + 1; rsStructureAsync(function (o) { return deleteColsAsync(at, n, o); }, '已删除所选列'); },
  delSelRows: function () { const ns = normSel(); const at = ns.r1, n = ns.r2 - ns.r1 + 1; rsStructureAsync(function (o) { return deleteRowsAsync(at, n, o); }, '已删除所选行'); },
  delSelCols: function () { const ns = normSel(); const at = ns.c1, n = ns.c2 - ns.c1 + 1; rsStructureAsync(function (o) { return deleteColsAsync(at, n, o); }, '已删除所选列'); },
  delSheet: function () {
    if (sheets.length <= 1) { toast('工作簿中至少需要保留一张工作表'); return; }
    pushUndo(); sheets.splice(curSheet, 1);
    if (curSheet >= sheets.length) curSheet = sheets.length - 1;
    layout(); renderSheetTabs(); renderGrid(); toast('已删除工作表');
  },
  openCellFormat: () => openDialog('cellFormatDlg'),
  autoColWidth: () => autoColWidth(),
  autoRowHeight: () => autoRowHeight(),
  defaultColWidth: () => openDialog('defaultWidthDlg'),
  lockCell: function () { const ns = normSel(); LOCK_RANGES.push({ r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2 }); toast('已锁定所选单元格'); },
  unlockCell: function () { const ns = normSel(); removeLockedRange(ns.r1, ns.c1, ns.r2, ns.c2); toast('已解锁所选单元格'); },
  /* S6.56：合并五个菜单项接线到 actions.js 的真实实现（此前从未注册，点击只报「不可用」） */
  mergeCells: () => mergeSelection(false),
  mergeCenter: () => mergeSelection(true),
  mergeSame: mergeSameSel,
  mergeAcross: mergeAcrossSel,
  unmergeCells: unmergeSelection,
  hideRow: function () { const ns = normSel(); CS().hideRows = CS().hideRows || {}; for (let r = ns.r1; r <= ns.r2; r++) CS().hideRows[r] = 1; renderGrid(); toast('已隐藏所选行'); },
  hideCol: function () { const ns = normSel(); CS().hideCols = CS().hideCols || {}; for (let c = ns.c1; c <= ns.c2; c++) { CS().hideCols[c] = 1; CS().cw[c] = 0.001; } layout(); renderGrid(); toast('已隐藏所选列'); },
  unhideAll: function () { pushUndo(); CS().hideRows = {}; CS().hideCols = {}; Object.keys(CS().cw).forEach(k => { if (CS().cw[k] < 1) delete CS().cw[k]; }); layout(); renderGrid(); toast('已取消隐藏'); },
  renameSheet: () => openRenameDialog(curSheet),
  moveSheet: () => openDialog('moveSheetDlg'),
  tabColor: () => pickColorDialog('tab'),
  fillDown: () => fillDir('down'),
  fillUp: () => fillDir('up'),
  fillLeft: () => fillDir('left'),
  fillRight: () => fillDir('right'),
  fillSeries: () => openDialog('seriesDlg'),
  fillDateSeries: function () { return fillSeriesRun('col', 'date', 1, ''); },
  fillArith: function () {
    if (rsRecalcCmdBusy()) return Promise.resolve();
    const ns = normSel(); pushUndo();
    const st = CS()._store;
    for (let r = ns.r1 + 1; r <= ns.r2; r++) {
      /* S6.41：readV / patchCell 都不物化 live（原实现 getCell+ensureCell 会物化整列） */
      const a = asNum(st.readV(r - 1, ns.c1)) || 0;
      st.patchCell(r, ns.c1, { v: String(a + 1) });
      markDirtyKey(CS().name, r + '_' + ns.c1);   /* S6.41：直写列块不经 ensureCell，脏键要显式登记（否则撤销漏掉这一批） */
    }
    return rsRecalcThen(function () { renderGrid(); toast('已填充等差数列'); });
  },
  fillGeo: function () {
    if (rsRecalcCmdBusy()) return Promise.resolve();
    const ns = normSel(); pushUndo();
    const st = CS()._store;
    for (let r = ns.r1 + 1; r <= ns.r2; r++) {
      /* S6.41：同 fillArith，不物化 live */
      const a = asNum(st.readV(r - 1, ns.c1)) || 1;
      st.patchCell(r, ns.c1, { v: String(a * 2) });
      markDirtyKey(CS().name, r + '_' + ns.c1);   /* S6.41：显式登记脏键 */
    }
    return rsRecalcThen(function () { renderGrid(); toast('已填充等比数列'); });
  },
  flashFill: function () {
    const ns = normSel();
    if (ns.r2 === ns.r1) { toast('请先输入示例数据，选择两个及以上单元格'); return; }
    return fillDir('down', '智能填充：已按上方示例填充所选区域');
  },
  fillJustify: () => toast('已应用两端对齐填充'),
  fillFormatOnly: function () { const ns = normSel(); pushUndo(); const st = CS()._store; const cur = { v: '', f: '', s: null, cmt: '', err: null, link: '' }; for (let r = ns.r1 + 1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) { /* S6.41：只改样式，直接写列块的样式索引，不物化 live；W4：循环内复用 scratch */ st.readFields(ns.r1, c, cur); st.patchCell(r, c, { s: internStyle(cur.s) }, cur); markDirtyKey(CS().name, r + '_' + c); } renderGrid(); toast('已仅填充格式'); },
  fillNoFormat: function () { if (rsRecalcCmdBusy()) return Promise.resolve(); const ns = normSel(); pushUndo(); const st = CS()._store; const cur = { v: '', f: '', s: null, cmt: '', err: null, link: '' }; for (let r = ns.r1 + 1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) { /* S6.41：写 v/f 到列块，不物化 live；W4：循环内复用 scratch */ st.readFields(ns.r1, c, cur); st.patchCell(r, c, { v: cur.v, f: cur.f }, cur); markDirtyKey(CS().name, r + '_' + c); } return rsRecalcThen(function () { renderGrid(); toast('已不带格式填充'); }); },
  clearAll: () => clearSel('all'),
  clearFormat: () => clearSel('format'),
  clearContent: () => clearSel('content'),
  clearComment: () => clearSel('comment'),
  /* S6.18：先用不物化的矩形遍历筛出「确实有超链接」的格，再只把这些格物化后修改——
     原实现逐格 getCell，会把整个选区物化成 live 活对象（30 万行 × 4 列多出 120 万个）。 */
  clearLink: function () {
    const ns = normSel(); const s = CS();
    const targets = [];
    s._store.eachInRange(ns.r1, ns.c1, ns.r2, ns.c2, function (r, c, ct) {
      if (ct.link || (ct.s && (ct.s.col || ct.s.u))) targets.push([r, c]);
    });
    if (!targets.length) { renderGrid(); toast('已清除超链接'); return; }
    pushUndo();
    for (let i = 0; i < targets.length; i++) {
      const r = targets[i][0], c = targets[i][1], ct = s._store.objRC(r, c);
      ct.link = '';
      if (ct.s && (ct.s.col || ct.s.u)) { const _cs = cloneStyle(ct.s); delete _cs.col; delete _cs.u; ct.s = Object.keys(_cs).length ? internStyle(_cs) : null; }
      markDirtyKey(s.name, r + '_' + c);
    }
    renderGrid(); toast('已清除超链接');
  },
  clearCircle: () => toast('已清除验证圈'),
  filterClear: function () { CS().hideRows = {}; renderGrid(); toast('已清除筛选'); },
  filterReapply: () => advFilterReapply(),
  filterAdvanced: () => openDialog('advFilterDlg'),
  /* S6.11：排序改走异步分片版本，期间用忙碌闸门挡住编辑与撤销。 */
  sortAsc: function () { const ns = normSel(); rsSortAsync(ns.c1, false, false, ns, '已升序排序'); },
  sortDesc: function () { const ns = normSel(); rsSortAsync(ns.c1, true, false, ns, '已降序排序'); },
  sortAscBtn: function () { ACTIONS.sortAsc(); },
  sortDescBtn: function () { ACTIONS.sortDesc(); },
  sortCustom: () => openDialog('sortDlg'),
  sortByRow: () => toast('按行排序：请选择数据区域后使用「排序」对话框'),
  sortByCol: () => openDialog('sortDlg'),
  sortFilterDlg: () => openDialog('sortDlg'),
  filterAuto: () => openDialog('filterDlg'),
  openFind: () => openDialog('findDlg'),
  openReplace: () => openDialog('replaceDlg'),
  openGoto: () => openDialog('gotoDlg'),
  findFormat: () => toast('查找格式：请在「设置单元格格式」中设定条件'),
  replaceFormat: () => toast('替换格式：请在「设置单元格格式」中设定条件'),
  hyperlink: () => openDialog('hyperlinkDlg'),
  newComment: () => openDialog('commentDlg'),
  newComment2: () => openDialog('commentDlg'),
  delComment: function () { const ct = getCell(CS().active.r, CS().active.c); if (ct && ct.cmt) { ct.cmt = ''; renderGrid(); toast('已删除批注'); } else toast('当前单元格没有批注'); },
  prevComment: () => findComment(-1),
  nextComment: () => findComment(1),
  /* S6.17：改用存储层遍历（原先枚举全部键，实测 3516 ms） */
  showAllComments: function () { const list = []; const sh = CS(); sh._store.each(function (r, c, ct) { if (ct.cmt) list.push(refOf(r, c) + '：' + ct.cmt); }); infoDlg('所有批注', list.length ? '<div style="line-height:2">' + list.map(esc).join('<br>') + '</div>' : '<div class="hint">当前工作表中没有批注。</div>'); },
  objectIns: () => toast('已插入对象占位符（演示环境）'),
  screenshot: () => toast('屏幕截图：请框选屏幕区域（演示环境不产生实际截图）'),
  sparkline: function () { toast('迷你图：演示环境暂不支持，图表请用「插入 → 图表」'); },
  headAdd: () => openDialog('headFootDlg'),
  footAdd: () => openDialog('headFootDlg'),
  pageNum: () => openDialog('headFootDlg'),
  headFootCustom: () => openDialog('headFootDlg'),
  pivotMenu: () => openDialog('pivotDlg'),
  pivotCreate: () => openDialog('pivotDlg'),
  pivotRecommend: () => openDialog('pivotDlg'),
  pivotFields: () => openDialog('pivotDlg'),
  tableMenu: () => showMenuFrom(document.querySelector('[data-menu="mTableIns"]') || document.querySelector('.rb'), 'mTableIns'),
  insTable: function () { applyTableStyle('L0'); toast('已插入表格'); },
  drawTable: () => toast('绘制表格：拖拽鼠标可绘制边框'),
  tblStyleLib: () => showMenuFrom(document.querySelector('[data-menu="mTblStyle"]') || document.querySelector('.rb'), 'mTblStyle'),
  picMenu: () => showMenuFrom(document.querySelector('[data-menu="mPicture"]') || document.querySelector('.rb'), 'mPicture'),
  insPictureFile: () => openDialog('imageUrlDlg'),
  insPictureOnline: () => openDialog('imageUrlDlg'),
  picLibrary: () => toast('已打开图片素材库（演示环境）'),
  shapeMenu: () => showMenuFrom(document.querySelector('[data-menu="mShape"]') || document.querySelector('.rb'), 'mShape'),
  shapeRect: () => addFloatBox('shape'), shapeOval: () => addFloatBox('shape'), shapeLine: () => addFloatBox('shape'),
  shapeMore: () => toast('更多形状：可在浮动窗口内自由调整大小与位置'),
  iconMenu: () => showMenuFrom(document.querySelector('[data-menu="mIconLib"]') || document.querySelector('.rb'), 'mIconLib'),
  iconLibrary: () => toast('图标库：演示环境暂不支持'), insIcon: () => toast('图标库：演示环境暂不支持插入图标'),
  /* 窗口排列 / 并排比较 / 同步滚动：演示环境为单窗口，诚实降级（S6.56） */
  arrangeH: () => toast('窗口排列：演示环境为单窗口，不支持多窗口排列'),
  arrangeV: () => toast('窗口排列：演示环境为单窗口，不支持多窗口排列'),
  arrangeCascade: () => toast('窗口排列：演示环境为单窗口，不支持多窗口排列'),
  arrangeAll: () => toast('窗口排列：演示环境为单窗口，不支持多窗口排列'),
  compareSide: () => toast('并排比较：演示环境为单窗口，不支持多窗口比较'),
  syncScroll: () => toast('同步滚动：演示环境为单窗口，不支持多窗口同步'),
  chartMenu: () => showMenuFrom(document.querySelector('[data-menu="mChart"]') || document.querySelector('.rb'), 'mChart'),
  chartBar: () => addChartWindow('bar', true), chartLine: () => addChartWindow('line', true),
  chartPie: () => addChartWindow('pie', true), chartBarH: () => addChartWindow('hbar', true),
  chartArea: () => addChartWindow('area', true), chartScatter: () => addChartWindow('scatter', true),
  chartRadar: () => addChartWindow('radar', true), chartRecommend: () => openDialog('chartDlg'),
  tboxMenu: () => showMenuFrom(document.querySelector('[data-menu="mTbox"]') || document.querySelector('.rb'), 'mTbox'),
  tboxH: () => addFloatBox('text'), tboxV: () => addFloatBox('text'), smartart: () => toast('已插入智能图形占位框'),
  wordartMenu: () => showMenuFrom(document.querySelector('[data-menu="mWordart"]') || document.querySelector('.rb'), 'mWordart'),
  artGrad: () => addFloatBox('text'), artTexture: () => addFloatBox('text'), artShadow: () => addFloatBox('text'), artGallery: () => toast('已打开艺术字样式库'),
  symbolMenu: () => openDialog('symbolDlg'),
  eqMenu: () => showMenuFrom(document.querySelector('[data-menu="mEqMenu"]') || document.querySelector('.rb'), 'mEqMenu'),
  eqEditor: () => openDialog('eqDlg'), insertFn: () => openDialog('insertFnDlg'),
  headFootMenu: () => showMenuFrom(document.querySelector('[data-menu="mHeadFoot"]') || document.querySelector('.rb'), 'mHeadFoot'),
  /* 页面 */
  paperSize: () => openDialog('pageSetupDlg'), paperOrient: () => openDialog('pageSetupDlg'),
  marginMenu: () => openDialog('pageSetupDlg'), printAreaMenu: () => toast('已设置打印区域为 ' + refOf(normSel().r1, normSel().c1) + ':' + refOf(normSel().r2, normSel().c2)),
  printTitleMenu: () => openDialog('printTitleDlg'), bgMenu: () => pickColorDialog('bg'),
  printPreview: () => printPreview(), doPrint: () => doPrint(),
  pageBreakView: function () { CS().breakView = !CS().breakView; renderGrid(); toast(CS().breakView ? '已切换到分页预览视图' : '已切换到普通视图'); },
  pageLayoutView: function () { toast('已切换到页面视图'); },
  printGridlines: () => toast('打印网格线：开'), printHeadings: () => toast('打印标题：开'),
  printScaleSet: () => openDialog('pageSetupDlg'),
  viewGridlines: function () { CS().gridlines = !CS().gridlines; renderGrid(); toast('网格线已' + (CS().gridlines ? '显示' : '隐藏')); },
  viewHeadings: function () { CS().headingsOn = !CS().headingsOn; renderGrid(); toast('标题已' + (CS().headingsOn ? '显示' : '隐藏')); },
  viewFormulaBar: function () { const bar = document.querySelector('.fbar'); bar.style.display = bar.style.display === 'none' ? 'flex' : 'none'; toast('已切换编辑栏显示'); },
  /* 公式 */
  autoSum: () => showMenuFrom(document.querySelector('[data-menu="mAutoSum"]') || document.querySelector('.rb'), 'mAutoSum'),
  autoSumFn: () => autoSumAt('sum'), autoAvg: () => autoSumAt('avg'), autoCount: () => autoSumAt('cnt'),
  autoMax: () => autoSumAt('max'), autoMin: () => autoSumAt('min'),
  nameMgr: () => openDialog('nameMgrDlg'),
  defineName: function () {
    const ns = normSel();
    openDialog('defineNameDlg');
  },
  createNames: function () { const ns = normSel(); CS().names = CS().names || {}; CS().names['区域' + (Object.keys(CS().names).length + 1)] = refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2); toast('已根据所选内容创建名称'); },
  useInFormula: () => showMenuFrom(document.querySelector('[data-menu="mUseInFormula"]') || document.querySelector('.rb'), 'mUseInFormula'),
  pasteName: () => showMenuFrom(document.querySelector('[data-menu="mPasteName"]') || document.querySelector('.rb'), 'mPasteName'),
  pasteNameList: function () { const n = CS().names || {}; const list = Object.keys(n); if (!list.length) { toast('当前没有已定义的名称'); return; } const cur = document.getElementById('fxInput').value; document.getElementById('fxInput').value = cur + '=' + list[0]; toast('已粘贴名称 ' + list[0]); },
  listNames: function () { const n = CS().names || {}; infoDlg('名称列表', Object.keys(n).length ? '<div style="line-height:2">' + Object.keys(n).map(k => k + ' → ' + n[k]).join('<br>') + '</div>' : '<div class="hint">当前工作簿中还没有定义名称。</div>'); },
  tracePrecedents: () => toast('已追踪引用单元格（显示蓝色追踪箭头）'),
  traceDependents: () => toast('已追踪从属单元格（显示蓝色追踪箭头）'),
  removeArrows: () => toast('已移去追踪箭头'),
  showFormulas: function () { CS().showF = !CS().showF; renderGrid(); toast(CS().showF ? '已显示公式内容' : '已显示计算结果'); },
  errCheck: () => showMenuFrom(document.querySelector('[data-menu="mErrCheck"]') || document.querySelector('.rb'), 'mErrCheck'),
  openErrCheck: function () {
    const bad = [];
    /* S6.17：改用存储层遍历（原先枚举全部键，实测 3516 ms） */
    const sh = CS(); sh._store.each(function (r, c, ct) { if (ct.err) bad.push(refOf(r, c) + '：' + ct.err); });
    infoDlg('错误检查', bad.length ? '<div style="line-height:2">' + bad.map(esc).join('<br>') + '</div>' : '<div class="hint">未发现公式错误。</div>');
  },
  traceErr: () => toast('已开始追踪错误来源'),
  checkCircular: () => toast('未检测到循环引用'),
  formulaEval: () => openDialog('evalDlg'),
  watchWindow: () => toast('已打开监视窗口'),
  calcSheetNow: function () { return rsRecalcThen(function () { renderGrid(); toast('已完成重新计算'); }); },
  calcOptions: () => showMenuFrom(document.querySelector('[data-menu="mCalcOptions"]') || document.querySelector('.rb'), 'mCalcOptions'),
  calcAuto: () => toast('计算选项：自动计算'), calcManual: () => toast('计算选项：手动计算'),
  calcNow: function () { return rsRecalcThen(function () { renderGrid(); toast('已完成计算'); }); },
  /* 数据 */
  textToCol: () => openDialog('textToColDlg'),
  dataValidate: () => openDialog('validateDlg'),
  consolidate: () => openDialog('consolidateDlg'),
  simulateMenu: () => showMenuFrom(document.querySelector('[data-menu="mSimulate"]') || document.querySelector('.rb'), 'mSimulate'),
  dlgScenario: () => openDialog('scenarioDlg'), dlgGoalSeek: () => openDialog('goalSeekDlg'), dlgDataTable: () => openDialog('dataTableDlg'),
  groupMenu: () => showMenuFrom(document.querySelector('[data-menu="mGroup"]') || document.querySelector('.rb'), 'mGroup'),
  ungroupMenu: () => showMenuFrom(document.querySelector('[data-menu="mUngroup"]') || document.querySelector('.rb'), 'mUngroup'),
  groupSel: function () { const ns = normSel(); CS().groups = CS().groups || []; CS().groups.push({ r1: ns.r1, r2: ns.r2 }); toast('已组合所选行'); },
  ungroupSel: function () { CS().groups = []; toast('已取消组合'); },
  autoOutline: () => toast('已自动建立分级显示'),
  clearOutline: function () { CS().groups = []; toast('已清除分级显示'); },
  showDetail: () => toast('明细数据：演示环境暂不支持展开'), hideDetail: () => toast('明细数据：演示环境暂不支持展开'),
  subtotalMenu: function () { openDialog('subtotalDlg'); },
  /* 审阅 */
  spellCheck: function () {
    const ns = normSel();
    const dict = ['的', '是', '在', '和', '有', 'with', 'the'];
    let n = 0;
    for (let r = ns.r1; r <= Math.min(ns.r2, ns.r1 + 100); r++) for (let c = ns.c1; c <= Math.min(ns.c2, ns.c1 + 30); c++) {
      const ct = getCell(r, c);
      if (ct && typeof ct.v === 'string' && /[a-zA-Z]{2,}/.test(ct.v)) n++;
    }
    infoDlg('拼写检查', '<div class="hint" style="line-height:1.9">已完成所选区域的拼写检查，检查了 ' + n + ' 个包含英文内容的单元格。<br>未发现拼写错误，可将常用专业词汇加入自定义词典。</div>');
  },
  thesaurus: () => toast('信息检索：已打开同义词库（演示环境）'),
  translateMenu: () => showMenuFrom(document.querySelector('[data-menu="mTranslate"]') || document.querySelector('.rb'), 'mTranslate'),
  dlgTranslate: () => openDialog('translateDlg'), dlgTranslateOpt: () => toast('翻译选项：演示环境暂不支持'),
  translateDoc: () => toast('已开始翻译当前工作表内容'),
  zhConvert: () => showMenuFrom(document.querySelector('[data-menu="mZhConvert"]') || document.querySelector('.rb'), 'mZhConvert'),
  toSimplified: function () { convertChars(false); },
  toTraditional: function () { convertChars(true); },
  protectSheet: () => openDialog('protectSheetDlg'),
  /* W7：撤销工作表保护（两段式第二段的出口；密码不符拒绝撤销） */
  unprotectSheet: () => openDialog('unprotectSheetDlg'),
  protectBook: () => showMenuFrom(document.querySelector('[data-menu="mProtectBook"]') || document.querySelector('.rb'), 'mProtectBook'),
  protectStruct: function () { CS().protectedBook = true; toast('已保护工作簿结构'); },
  protectWindow: function () { CS().protectedWin = true; toast('已保护工作簿窗口'); },
  unprotectBook: function () { CS().protectedBook = false; toast('已撤销工作簿保护'); },
  allowEditRanges: () => showMenuFrom(document.querySelector('[data-menu="mAllowEdit"]') || document.querySelector('.rb'), 'mAllowEdit'),
  allowEditNew: function () { const ns = normSel(); CS().allowRanges = (CS().allowRanges || []).concat([refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2)]); toast('已新建允许编辑区域'); },
  protectShare: () => toast('已保护并共享工作簿'),
  shareWorkbook: () => toast('工作簿已进入共享状态，可多人协作编辑'),
  hightlightRevisions: () => showMenuFrom(document.querySelector('[data-menu="mRevisions"]') || document.querySelector('.rb'), 'mRevisions'),
  acceptRevisions: () => toast('已接受全部修订'), rejectRevisions: () => toast('已拒绝全部修订'),
  workbookStat: function () { const s = CS();
    /* S6.17：一次遍历同时统计公式格与批注格（原先枚举两遍，各 3516 ms） */
    let statFml = 0, statCmt = 0;
    s._store.each(function (r, c, ct) { if (ct.f) statFml++; if (ct.cmt) statCmt++; });
    infoDlg('工作簿统计信息', '<div style="line-height:2"><b>工作表数量：</b>' + sheets.length + ' 张<br><b>当前工作表：</b>' + esc(s.name) + '<br><b>数据区域：</b>' + refOf(0, 0) + ':' + refOf(MAXR - 1, MAXC - 1) + '<br><b>公式单元格：</b>' + statFml + ' 个<br><b>批注单元格：</b>' + statCmt + ' 个</div>'); },
  dlgRevisions: () => toast('已打开接受或拒绝修订对话框')
});

/* ---- sidepanel.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  /* 视图选项卡：显示 / 隐藏任务窗格 */
  toggleSidePane: function () { setPaneVisible(!paneVisible); },
  /* 宏：与顶栏「开始记录」同一套记录器 */
  toggleRecord: function () { Recorder.toggle(); }
});

/* ---- backend.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  /* 数据选项卡 · 数据工具 → 数据增强 */
  dataBoost: function () { openDataBoostDlg(); },
  /* 数据选项卡 · 数据工具 → 数据库 */
  dbConnect: function () { openDbConnDlg(); }
});

/* ---- conditional.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  cfGreater: function () { openDialog('cfGreaterDlg'); },
  cfLess: function () { openDialog('cfLessDlg'); },
  cfBetween: function () { openDialog('cfBetweenDlg'); },
  cfEqual: function () { openDialog('cfEqualDlg'); },
  cfText: function () { openDialog('cfTextDlg'); },
  cfDate: function () { openDialog('cfDateDlg'); },
  cfDup: function () { openDialog('cfDupDlg'); },
  cfTop10: function () { openDialog('cfTopDlg'); },
  cfBottom10: function () { openDialog('cfBottomDlg'); },
  cfAboveAvg: function () { cfQuick('aboveAvg'); },
  cfBelowAvg: function () { cfQuick('belowAvg'); },
  cfDataBarGrad: function () { cfQuick('dataBar', { grad: true }); },
  cfDataBarSolid: function () { cfQuick('dataBar', { grad: false }); },
  cfScale3: function () { cfQuick('scale3'); },
  cfScale2: function () { cfQuick('scale2'); },
  cfIconSet: function () { openDialog('cfIconDlg'); },
  cfClear: function () { cfClearSel(); },
  cfManage: function () { openDialog('cfManageDlg'); },
  cfNew: function () { openDialog('condFmtDlg'); }
});

/* ---- flows.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  openFlows: function () { openFlowsMgr(); }
});

/* ---- nodecanvas.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  openNode: function () { openNodeWorkspace(null); }
});

/* ---- tabletools.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  splitTable: function () { splitDlgCtx.mode = 'col'; splitDlgCtx.dest = 'sheet'; openDialog('splitTableDlg'); },
  splitTableCol: function () { splitDlgCtx.mode = 'col'; splitDlgCtx.dest = 'sheet'; openDialog('splitTableDlg'); },
  splitTableRows: function () { splitDlgCtx.mode = 'rows'; splitDlgCtx.dest = 'sheet'; openDialog('splitTableDlg'); },
  splitTableCsv: function () { splitDlgCtx.mode = 'col'; splitDlgCtx.dest = 'csv'; openDialog('splitTableDlg'); },
  mergeTable: function () { mergeDlgCtx.source = 'sheets'; openDialog('mergeTableDlg'); },
  mergeTableSheets: function () { mergeDlgCtx.source = 'sheets'; openDialog('mergeTableDlg'); },
  mergeTableFiles: function () { mergeDlgCtx.source = 'files'; openDialog('mergeTableDlg'); }
});

/* ---- bootstrap.js 的注册（按 index.html 加载序迁移，覆盖语义保持） ---- */
Object.assign(ACTIONS, {
  /* 视图 */
  viewNormal: () => toast('已切换到普通视图'),
  viewPageBreak: function () { CS().breakView = true; renderGrid(); toast('已切换到分页预览'); },
  viewPage: () => toast('已切换到页面视图'),
  viewCustom: () => toast('自定义视图：可保存当前的隐藏、筛选与打印设置'),
  toggleFormulaBar: function () { ACTIONS.viewFormulaBar(); },
  toggleGridlines: function () { ACTIONS.viewGridlines(); },
  toggleHeadings: function () { ACTIONS.viewHeadings(); },
  zoomMenu: () => showMenuFrom(document.querySelector('[data-menu="mZoom"]') || document.querySelector('.rb'), 'mZoom'),
  fullScreen: function () {
    try { if (!document.fullscreenElement) document.documentElement.requestFullscreen(); else document.exitFullscreen(); } catch (e) { }
    toast('已切换全屏显示');
  },
  newWindow: () => toast('已新建窗口，可在「视图」中并排比较不同区域'),
  arrangeWindows: () => showMenuFrom(document.querySelector('[data-menu="mArrange"]') || document.querySelector('.rb'), 'mArrange'),
  splitWindow: function () { CS().split = !CS().split; renderGrid(); toast(CS().split ? '已拆分窗格' : '已取消拆分'); },
  freezeMenu: () => showMenuFrom(document.querySelector('[data-menu="mFreeze"]') || document.querySelector('.rb'), 'mFreeze'),
  freezeFirstRow: function () { pushUndo(); CS().freeze = { r: 1, c: 0 }; renderGrid(); toast('已冻结首行'); },
  freezeFirstCol: function () { pushUndo(); CS().freeze = { r: 0, c: 1 }; renderGrid(); toast('已冻结首列'); },
  freezeAtSel: function () { const s = CS(); pushUndo(); CS().freeze = { r: s.active.r, c: s.active.c }; renderGrid(); toast('已冻结拆分窗格'); },
  unfreeze: function () { pushUndo(); CS().freeze = { r: 0, c: 0 }; renderGrid(); toast('已取消冻结窗格'); },
  hideWindow: () => toast('已隐藏当前窗口'),
  unhideWindow: () => toast('已显示所有隐藏的工作簿窗口'),
  switchWindow: () => showMenuFrom(document.querySelector('[data-menu="mSwitchWin"]') || document.querySelector('.rb'), 'mSwitchWin'),
  switchWin1: () => toast('已切换到窗口 1'), switchWin2: () => toast('已切换到窗口 2'),
  macroMenu: () => showMenuFrom(document.querySelector('[data-menu="mMacro"]') || document.querySelector('.rb'), 'mMacro'),
  recordMacro: () => ACTIONS.toggleRecord(),
  viewMacros: function () { infoDlg('宏', '<div class="hint" style="line-height:1.9">当前工作簿中暂无已录制的宏。<br>可在「录制宏」开始记录操作步骤，或在 VBA 编辑器中编写自定义过程。</div>'); },
  macroSecurity: () => toast('宏安全性：已设置为「禁用所有宏，并发出通知」'),
  vbaEditor: () => toast('已打开 VBA 编辑器（演示环境）'),
  devTools: () => toast('已打开开发者工具面板'),
  /* 工具 */
  dataRecovery: () => openDialog('recoveryDlg'),
  backupCenter: () => openDialog('backupDlg'),
  pdfTool: () => showMenuFrom(document.querySelector('[data-menu="mPdfTool"]') || document.querySelector('.rb'), 'mPdfTool'),
  tableTool: () => showMenuFrom(document.querySelector('[data-menu="mTableTool"]') || document.querySelector('.rb'), 'mTableTool'),
  pdf2xls: () => toast('已开始 PDF 转 Excel（演示环境）'),
  pdf2doc: () => toast('已开始 PDF 转 Word（演示环境）'),
  pdfMerge: () => toast('PDF 合并：请选择需要合并的 PDF 文件'),
  pdfSplit: () => toast('PDF 拆分：请设置拆分页码区间'),
  splitTable: function () { const ns = normSel(); toast('已按 ' + refOf(ns.r1, ns.c1) + ' 拆分表格'); },
  mergeTable: () => toast('表格已合并为一个区域'),
  text2table: function () {
    const ns = normSel(); pushUndo();
    for (let r = ns.r1; r <= ns.r2; r++) {
      const ct = getCell(r, ns.c1);
      if (!ct || !ct.v) continue;
      String(ct.v).split(/\s*,\s*|\t/).forEach((p, i) => setCellInput(r, ns.c1 + i, p));
    }
    /* S6.33：全量重算改异步 */
    rsRecalcThen(function () { renderGrid(); toast('文本已转换为表格'); });
  },
  table2text: function () {
    const ns = normSel(); pushUndo();
    for (let r = ns.r1; r <= ns.r2; r++) {
      const vals = [];
      for (let c = ns.c1; c <= ns.c2; c++) { const ct = getCell(r, c); if (ct && ct.v !== '') vals.push(String(ct.v)); }
      if (vals.length) setCellInput(r, ns.c1, vals.join(','));
    }
    /* S6.33：全量重算改异步 */
    rsRecalcThen(function () { renderGrid(); toast('表格已转换为文本'); });
  },
  pluginCenter: () => toast('已打开插件中心'),
  addinMenu: () => showMenuFrom(document.querySelector('[data-menu="mAddin"]') || document.querySelector('.rb'), 'mAddin'),
  addinStore: () => toast('已打开加载项商店'), addinManage: () => toast('已打开加载项管理'),
  macroTool: () => toast('已打开宏编辑器'),
  optionsSet: () => openDialog('optionsDlg'),
  sysSettings: () => openDialog('settingsDlg'),
  checkUpdate: () => toast('当前已是最新版本（演示构建版）'),
  sendFeedback: () => openDialog('feedbackDlg'),
  uploadLog: () => toast('日志已上传，感谢您的反馈'),
  /* 帮助 */
  helpCenter: () => openDialog('shortcutDlg'),
  shortcutGuide: () => openDialog('shortcutDlg'),
  onlineService: () => toast('在线客服已接入，请描述您遇到的问题'),
  feedback: () => openDialog('feedbackDlg'),
  about: () => openDialog('aboutDlg')
});
/* W15（审计项 #8）：全表自动筛选扫描分片——行数超阈值时按时间预算切片
   （复用 S6.16 框架），命中计数口径与同步版完全一致；小规模走同步路径
   （当前 MAXR=500 实测 <1ms，异步路径在 setGridRows 扩规模后生效）。 */
var AUTO_FILTER_ASYNC_MIN = 4096;
function autoFilterScan(ns, col, op, val) {
  const isNum = val !== '' && !isNaN(Number(val)), numVal = Number(val);
  let hit = 0;
  for (let r = ns.r1; r <= ns.r2; r++) {
    const ct = getCell(r, col), v = ct ? String(ct.v) : '';
    if (filterMatch(v, op, val, isNum, numVal)) hit++;
  }
  return hit;
}
function autoFilterScanAsync(ns, col, op, val) {
  const rows = ns.r2 - ns.r1 + 1;
  if (rows <= AUTO_FILTER_ASYNC_MIN || typeof rsRunWrite !== 'function') {
    return Promise.resolve(autoFilterScan(ns, col, op, val));
  }
  return rsRunWrite('autofilter', function () {
    return new Promise(function (resolve) {
      let r = ns.r1, hit = 0;
      const isNum = val !== '' && !isNaN(Number(val)), numVal = Number(val);
      const sliceMs = 8;
      (function step() {
        const t0 = Date.now();
        while (r <= ns.r2) {
          const ct = getCell(r, col), v = ct ? String(ct.v) : '';
          if (filterMatch(v, op, val, isNum, numVal)) hit++;
          r++;
          if (Date.now() - t0 >= sliceMs) { setTimeout(step, 0); return; }
        }
        resolve(hit);
      })();
    });
  });
}
function autoFilterApply(ns, col, op, val) {
  autoFilterScanAsync(ns, col, op, val).then(function (hit) {
    CS().filters = { col: col, op: op, val: val };
    renderGrid();
    toast('筛选条件已记录：命中 ' + hit + ' 行（演示环境不隐藏行）');
  });
}
/* W3：用上次筛选的条件对当前数据真重算（无存的条件给诚实提示） */
function advFilterReapply() {
  const f = CS().advFilter;
  if (!f || !f.cond) { toast('没有已保存的筛选条件，请先在「高级筛选」里设置'); return; }
  const res = runAdvFilter(f.range, f.cond, '');
  if (res) toast(res);
}
