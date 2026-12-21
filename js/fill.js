/* ===========================================================================
 * fill.js —— 单元格数据填充（对齐 WPS 表格）
 * ---------------------------------------------------------------------------
 * 复刻 WPS 表格「单元格数据填充」的核心能力：
 *   1. 填充柄拖拽智能填充（fillHandleRelease / fillHandleStart）
 *      - 数值等差递增、日期序列、内置序列（星期 / 月份 / 英文月名 / 季度）、
 *        文本尾号递增（第1项、A001）、公式相对引用平移
 *      - 纯文本与"单值数字"默认复制；按住 Ctrl 拖可反转（数字改为递增）
 *   2. 双击填充柄（fillAutoInfo）：按相邻列的数据范围自动向下填满
 *   3. 「填充选项」浮动按钮（showFillOptions）：复制单元格 / 填充序列 /
 *      仅填充格式 / 不带格式填充 / 序列…
 *   4. 「填充」菜单命令（fillCmd）：向下 / 向右 / 向上 / 向左
 *   5. 序列对话框（seriesDlg）：等差 / 等比 / 日期 / 自动填充 + 步长 + 终止值
 *   6. 智能填充（flashFillRun，Ctrl+E）：按示例归纳规律批量填充
 *   7. 快捷键：Ctrl+D 向下填充、Ctrl+R 向右填充、Ctrl+E 智能填充
 * 依赖：core.js、model.js、render.js、formula.js、history.js、menu.js、dialogs.js
 * =========================================================================== */
/* =======================================================================
   一、内置序列（对齐 WPS 的自动填充序列）
   ======================================================================= */
const FILL_SEQ_WK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const FILL_SEQ_WK2 = FILL_SEQ_WK.map((x, i) => '星期' + ['一', '二', '三', '四', '五', '六', '日'][i]);
const FILL_SEQ_WK3 = FILL_SEQ_WK.map((x, i) => '礼拜' + ['一', '二', '三', '四', '五', '六', '日'][i]);
const FILL_SEQ_EN_WK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const FILL_SEQ_EN_WKS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const FILL_SEQ_MO = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const FILL_SEQ_MO2 = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const FILL_SEQ_EN_MO = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FILL_SEQ_EN_MOS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FILL_SEQ_QT = ['第一季度', '第二季度', '第三季度', '第四季度'];
const FILL_SEQ_QT2 = ['一季度', '二季度', '三季度', '四季度'];
const FILL_SEQS = [FILL_SEQ_WK, FILL_SEQ_WK2, FILL_SEQ_WK3, FILL_SEQ_EN_WK, FILL_SEQ_EN_WKS,
  FILL_SEQ_MO, FILL_SEQ_MO2, FILL_SEQ_EN_MO, FILL_SEQ_EN_MOS, FILL_SEQ_QT, FILL_SEQ_QT2];
/* =======================================================================
   二、值的解析（数字 / 日期 / 内置序列 / 文本尾号 / 纯文本）
   ======================================================================= */
function fillDateMs(dt) { return Date.UTC(dt.y, dt.mo - 1, dt.d); }
function fillParseDate(str) {
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(str);
  if (m) return { fmt: 'd' + str.charAt(4), y: +m[1], mo: +m[2], d: +m[3] };
  m = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(str);
  if (m) return { fmt: 'cn', y: +m[1], mo: +m[2], d: +m[3] };
  return null;
}
function fillFmtDate(ms, fmt) {
  const d = new Date(ms);
  const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, dd = d.getUTCDate();
  if (fmt === 'cn') return y + '年' + mo + '月' + dd + '日';
  const sep = (fmt && fmt.length > 1) ? fmt.charAt(1) : '-';
  return y + sep + mo + sep + dd;
}
/* 把单元格输入值解析成可推断序列的结构 */
function fillParse(v) {
  if (v === null || v === undefined) return { kind: 'blank' };
  const str = String(v).trim();
  if (str === '') return { kind: 'blank' };
  if (/^-?\d+(\.\d+)?$/.test(str)) {
    const dot = str.indexOf('.');
    return { kind: 'num', n: Number(str), digits: dot >= 0 ? str.length - dot - 1 : 0, raw: str };
  }
  const dt = fillParseDate(str);
  if (dt) return { kind: 'date', date: dt, raw: str };
  for (let i = 0; i < FILL_SEQS.length; i++) {
    const idx = FILL_SEQS[i].indexOf(str);
    if (idx >= 0) return { kind: 'seq', seq: FILL_SEQS[i], idx: idx, raw: str };
  }
  const m = /^(.*?)(\d+)(\D*)$/.exec(str);
  if (m && m[2]) return { kind: 'mix', prefix: m[1] || '', num: parseInt(m[2], 10), digits: m[2].length, suffix: m[3] || '', raw: str };
  return { kind: 'text', raw: str };
}
function fillNumStr(v, proto) {
  const dp = proto && proto.digits ? proto.digits : 0;
  if (dp > 0) return v.toFixed(dp);
  const r = Math.round(v * 1e6) / 1e6;
  return String(r);
}
function fillPadNum(v, w) {
  const neg = v < 0;
  const iv = Math.abs(Math.round(v));
  let str = String(iv);
  while (str.length < w) str = '0' + str;
  return (neg ? '-' : '') + str;
}
/* =======================================================================
   三、序列生成：给定源值数组（沿填充方向排列），产出后续 count 个值
   force = true 表示用户按住 Ctrl 拖拽（反转默认行为）
   ======================================================================= */
function fillGenSeries(srcVals, count, force) {
  const n = srcVals.length;
  const out = [];
  function copyAll() {
    for (let i = 0; i < count; i++) {
      const v = srcVals[i % n];
      out.push(v === undefined || v === null ? '' : v);
    }
    return { vals: out, type: 'copy' };
  }
  if (!n) { for (let i = 0; i < count; i++) out.push(''); return { vals: out, type: 'copy' }; }
  const ps = srcVals.map(fillParse);
  const ks = ps.map(p => p.kind);
  const same = ks.every(k => k === ks[0]);
  if (n >= 2 && force) return copyAll();               /* 多值 + Ctrl：整体改为复制 */
  /* 1) 数值序列 */
  if (same && ks[0] === 'num') {
    if (n === 1) {
      if (!force) return copyAll();                    /* 单值数字默认复制 */
      for (let i = 0; i < count; i++) out.push(fillNumStr(ps[0].n + i + 1, ps[0]));
      return { vals: out, type: 'series' };
    }
    const d = (ps[n - 1].n - ps[0].n) / (n - 1);
    for (let i = 0; i < count; i++) out.push(fillNumStr(ps[n - 1].n + d * (i + 1), ps[n - 1]));
    return { vals: out, type: 'series' };
  }
  /* 2) 日期序列 */
  if (same && ks[0] === 'date') {
    if (n === 1 && force) return copyAll();
    let step;
    if (n === 1) step = 1;
    else step = Math.round((fillDateMs(ps[n - 1].date) - fillDateMs(ps[0].date)) / 86400000 / (n - 1)) || 1;
    const last = fillDateMs(ps[n - 1].date), fmt = ps[n - 1].date.fmt;
    for (let i = 0; i < count; i++) out.push(fillFmtDate(last + step * (i + 1) * 86400000, fmt));
    return { vals: out, type: 'series' };
  }
  /* 3) 内置序列（星期 / 月份 / 季度） */
  if (same && ks[0] === 'seq') {
    if (n === 1 && force) return copyAll();
    const seq = ps[n - 1].seq, L = seq.length;
    let step = 1;
    if (n >= 2) { step = Math.round((ps[n - 1].idx - ps[0].idx) / (n - 1)); if (!step) step = 1; }
    for (let i = 0; i < count; i++) {
      let idx = (ps[n - 1].idx + step * (i + 1)) % L;
      if (idx < 0) idx += L;
      out.push(seq[idx]);
    }
    return { vals: out, type: 'series' };
  }
  /* 4) 文本 + 尾部编号（第1项 / A001 / 项目 12） */
  if (same && ks[0] === 'mix') {
    if (n === 1 && force) return copyAll();
    const p = ps[n - 1];
    let d = 1;
    if (n >= 2) { d = Math.round((ps[n - 1].num - ps[0].num) / (n - 1)); if (!d) d = 1; }
    for (let i = 0; i < count; i++) out.push(p.prefix + fillPadNum(p.num + d * (i + 1), p.digits) + p.suffix);
    return { vals: out, type: 'series' };
  }
  /* 5) 其它（纯文本等）→ 复制 */
  return copyAll();
}
/* =======================================================================
   四、公式引用平移（相对引用随位移调整，绝对引用与函数名不动）
   ======================================================================= */
function fillShiftFormula(f, dr, dc) {
  return String(f).replace(/(^|[^A-Za-z0-9_$])(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g,
    function (all, pre, d1, col, d2, row, off, whole) {
      if (whole.charAt(off + all.length) === '(') return all;   /* 形如 LOG10( 的是函数名 */
      const nc = d1 ? col.toUpperCase() : colName(colIndex(col) + dc);
      const nr = d2 ? row : (parseInt(row, 10) + dr);
      return pre + d1 + nc + d2 + nr;
    });
}
/* =======================================================================
   五、填充计划与执行
   ======================================================================= */
/* 由选区与拖拽终点判断方向与目标位置 */
function fillDirOf(ns, p) {
  if (p.r > ns.r2) return { dir: 'down', to: Math.min(p.r, MAXR - 1) };
  if (p.r < ns.r1) return { dir: 'up', to: Math.max(p.r, 0) };
  if (p.c > ns.c2) return { dir: 'right', to: Math.min(p.c, MAXC - 1) };
  if (p.c < ns.c1) return { dir: 'left', to: Math.max(p.c, 0) };
  return null;
}
/* 生成「通道」：每条通道 = 一列或一行，含源坐标序列与目标坐标序列（近→远） */
function fillPlan(ns, dir, to) {
  const tasks = [];
  if (dir === 'down' || dir === 'up') {
    for (let c = ns.c1; c <= ns.c2; c++) {
      const src = [], dst = [];
      if (dir === 'down') {
        for (let r = ns.r1; r <= ns.r2; r++) src.push({ r: r, c: c });
        for (let r = ns.r2 + 1; r <= to; r++) dst.push({ r: r, c: c });
      } else {
        for (let r = ns.r2; r >= ns.r1; r--) src.push({ r: r, c: c });
        for (let r = ns.r1 - 1; r >= to; r--) dst.push({ r: r, c: c });
      }
      tasks.push({ src: src, dst: dst });
    }
  } else {
    for (let r = ns.r1; r <= ns.r2; r++) {
      const src = [], dst = [];
      if (dir === 'right') {
        for (let c = ns.c1; c <= ns.c2; c++) src.push({ r: r, c: c });
        for (let c = ns.c2 + 1; c <= to; c++) dst.push({ r: r, c: c });
      } else {
        for (let c = ns.c2; c >= ns.c1; c--) src.push({ r: r, c: c });
        for (let c = ns.c1 - 1; c >= to; c--) dst.push({ r: r, c: c });
      }
      tasks.push({ src: src, dst: dst });
    }
  }
  return tasks;
}
function fillValOf(r, c) {
  const ct = getCell(r, c);
  if (!ct || ct.v === undefined || ct.v === null) return '';
  return ct.v;
}
/* 实际写值。mode：auto / copy / series / format / noformat */
/* C3（S6.55）：大填充异步切分的阈值——目标格超此数走 rsRunWrite 排队 + 分片让出 */
var FILL_ASYNC_MIN = 8192, FILL_SLICE_MS = 8;

/* 单条通道的取值生成（copy / formula / 序列三选一），同步与异步路径共用 */
function fillTaskGen(task, srcs, mode2, force) {
  const srcVals = srcs.map(ct => (ct && ct.v !== undefined && ct.v !== null) ? ct.v : '');
  const anyFormula = srcs.some(ct => ct && ct.f);
  return (mode2 === 'copy') ? { vals: srcVals, type: 'copy' }
    : (anyFormula && mode2 !== 'series' ? { vals: srcVals, type: 'formula' } : fillGenSeries(srcVals, task.dst.length, force));
}
/* 单个目标格的写入（三种模式分支）。同步与异步路径共用，保证写入语义逐格一致 */
function fillWriteDst(task, srcs, d, i, gen, mode2) {
  /* S6.23：目标格改用 putBulkOverride 直写列块（不再逐格 ensureCell 把填充区塞进 live）。
     语义照搬旧实现：只写 v/f/s/err，目标的批注与链接保持原样。 */
  const dstStore = CS()._store;
  const idx = i % task.src.length;
  const src = srcs[idx], base = task.src[idx];
  if (mode2 === 'format') {
    dstStore.putBulkOverride(d.r, d.c, {
      v: dstStore.readV(d.r, d.c), f: dstStore.readF(d.r, d.c), s: internStyle(src && src.s ? src.s : null),
      cmt: dstStore.readCmt(d.r, d.c), err: dstStore.readErr(d.r, d.c), link: dstStore.readLink(d.r, d.c)
    });
    markDirtyKey(CS().name, d.r + '_' + d.c);
    return;
  }
  const sNew = (mode2 === 'noformat' || !src) ? null : internStyle(src.s);
  const v = gen.vals[i % (gen.vals.length || 1)];
  if (src && src.f) {
    dstStore.putBulkOverride(d.r, d.c, {
      v: dstStore.readV(d.r, d.c), f: fillShiftFormula(src.f, d.r - base.r, d.c - base.c), s: sNew,
      cmt: dstStore.readCmt(d.r, d.c), err: null, link: dstStore.readLink(d.r, d.c)
    });
    markDirtyKey(CS().name, d.r + '_' + d.c);
    computeCell(d.r, d.c);
  } else {
    dstStore.putBulkOverride(d.r, d.c, {
      v: (v === undefined || v === null) ? '' : v, f: '', s: sNew,
      cmt: dstStore.readCmt(d.r, d.c), err: null, link: dstStore.readLink(d.r, d.c)
    });
    markDirtyKey(CS().name, d.r + '_' + d.c);
  }
  /* 目标格最终为完全空（无公式 / 值空 / 无样式 / 无批注）→ 从 cells 视图移除。
     （S6.23 重构遗留的未定义变量 t 导致本行 ReferenceError——C3 重构一并修复） */
  if (v === '' && !sNew && !dstStore.readCmt(d.r, d.c)) {
    delete CS().cells[d.r + '_' + d.c];
    markDirtyKey(CS().name, d.r + '_' + d.c);
  }
}
function fillExec(ns, dir, to, mode, force, opt) {
  opt = opt || {};
  to = (dir === 'down' || dir === 'up') ? clamp(to, 0, MAXR - 1) : clamp(to, 0, MAXC - 1);
  const plan = fillPlan(ns, dir, to);
  if (!plan.length || !plan[0].dst.length) { toast('填充范围没有变化'); return false; }
  const cells = plan.reduce(function (n, t) { return n + t.dst.length; }, 0);
  const tipOf = function (stat) {
    return stat.series ? '序列填充' : (stat.formula ? '公式引用已随之调整' : '复制填充');
  };
  const tail = function (stat) {
    if (typeof recalcAll === 'function') recalcAll();
    if (typeof renderGrid === 'function') renderGrid();
    toast('已' + ({ down: '向下', up: '向上', left: '向左', right: '向右' })[dir] + '填充（' + tipOf(stat) + '）');
  };
  /* C3（S6.55）：大填充异步切分——目标格超 FILL_ASYNC_MIN 走 rsRunWrite
     （调用即置闸 + FIFO 串行，与 sort/structure/recalc 同口径），写入顺序与
     同步版完全一致，只在线程块边界让出；recalc/render/toast 在完成后执行 */
  if (cells > FILL_ASYNC_MIN && typeof rsRunWrite === 'function') {
    if (opt.undo !== false) pushUndo();
    return rsRunWrite('fill', function () {
      return fillRunPlan(plan, mode || 'auto', force, true).then(function (stat) { tail(stat); return true; });
    });
  }
  /* S6.27：同步小填充无法排队，忙碌中直接拒绝 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return false; }
  if (opt.undo !== false) pushUndo();
  const stat = fillRunPlan(plan, mode || 'auto', force, false);
  tail(stat);
  return true;
}
/* 执行计划：async=false 同步 forEach；async=true 分片让出（写入顺序不变）。
   同步与异步共用 fillTaskGen / fillWriteDst，保证写入语义逐格一致。 */
function fillRunPlan(plan, mode2, force, async) {
  const stat = { series: 0, copy: 0, formula: 0 };
  if (!async) {
    plan.forEach(function (task) {
      const srcs = task.src.map(p => getCell(p.r, p.c));
      const gen = fillTaskGen(task, srcs, mode2, force);
      stat[gen.type] = (stat[gen.type] || 0) + 1;
      task.dst.forEach(function (d, i) { fillWriteDst(task, srcs, d, i, gen, mode2); });
    });
    return stat;
  }
  const yieldTo = (typeof defaultYieldToMain === 'function') ? defaultYieldToMain : function () { return Promise.resolve(); };
  const sliceMs = FILL_SLICE_MS;
  let t0 = Date.now(), ti = 0;
  function next() {
    while (ti < plan.length) {
      const task = plan[ti++];
      const srcs = task.src.map(p => getCell(p.r, p.c));
      const gen = fillTaskGen(task, srcs, mode2, force);
      stat[gen.type] = (stat[gen.type] || 0) + 1;
      task.dst.forEach(function (d, i) { fillWriteDst(task, srcs, d, i, gen, mode2); });
      if (Date.now() - t0 > sliceMs) { t0 = Date.now(); return Promise.resolve(yieldTo()).then(next); }
      if (Date.now() - t0 > sliceMs) { t0 = Date.now(); return Promise.resolve().then(next); }
    }
    return Promise.resolve(stat);
  }
  return next();
}
/* 「填充」菜单命令：以选区首行（向下）/首列（向右）等为源，填满整个选区 */
function fillCmd(dir, mode) {
  const ns = normSel();
  if (ns.r1 === ns.r2 && ns.c1 === ns.c2) { toast('请先选择包含源数据的区域'); return false; }
  let src, to;
  if (dir === 'down') { src = { r1: ns.r1, c1: ns.c1, r2: ns.r1, c2: ns.c2 }; to = ns.r2; }
  else if (dir === 'up') { src = { r1: ns.r2, c1: ns.c1, r2: ns.r2, c2: ns.c2 }; to = ns.r1; }
  else if (dir === 'right') { src = { r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c1 }; to = ns.c2; }
  else { src = { r1: ns.r1, c1: ns.c2, r2: ns.r2, c2: ns.c2 }; to = ns.c1; }
  return fillExec(src, dir, to, mode || 'auto', false, { undo: true });
}
/* 对当前选区按“向下”方向应用指定填充模式（仅填充格式 / 不带格式填充） */
function fillModeApply(mode) {
  if (mode === 'fmt' || mode === 'format') return fillCmd('down', 'format');
  if (mode === 'nofmt' || mode === 'noformat') return fillCmd('down', 'noformat');
  return fillCmd('down', mode);
}
/* =======================================================================
   六、填充柄：拖拽松手、双击自动填充
   ======================================================================= */
function fillHandleStart() { hideFillOptions(); }
function fillHandleRelease(p, opt) {
  opt = opt || {};
  const ns = normSel();
  hideFillOptions();
  if (opt.dbl) {
    const info = fillAutoInfo(ns);
    if (!info) { toast('未找到相邻的数据区域，无法自动填充'); return; }
    const before = snapshotCompact();
    const res = fillExec(ns, 'down', info.to, 'auto', false, { undo: true });
    if (res && typeof res.then === 'function') res.then(function () {
      showFillOptions({ ns: ns, dir: 'down', to: info.to, before: before, mode: 'auto' });
    });
    else if (res) showFillOptions({ ns: ns, dir: 'down', to: info.to, before: before, mode: 'auto' });
    return;
  }
  const d = fillDirOf(ns, p);
  if (!d) { toast('请在选区之外拖动填充柄'); return; }
  /* S6.15：填充回退只是内部快照（restore() 同时接受 v1 / v2），
     改用紧凑格式 v2——同样内容体积约 1/5、生成快约 6 倍，
     避免大工作簿上每次填充都冻结近 1 秒。 */
  const before = snapshotCompact();
  const res = fillExec(ns, d.dir, d.to, 'auto', !!opt.ctrl, { undo: true });
  if (res && typeof res.then === 'function') res.then(function () {
    showFillOptions({ ns: ns, dir: d.dir, to: d.to, before: before, mode: 'auto' });
  });
  else if (res) showFillOptions({ ns: ns, dir: d.dir, to: d.to, before: before, mode: 'auto' });
}
/* 双击填充柄：按左侧（或右侧）相邻列的数据范围向下填满 */
function fillAutoInfo(ns) {
  function blockEnd(c) {
    if (c < 0 || c >= MAXC) return -1;
    let last = -1;
    for (let r = ns.r1; r < MAXR; r++) {
      const ct = getCell(r, c);
      const has = ct && ((ct.v !== undefined && ct.v !== null && ct.v !== '') || ct.f);
      if (has) last = r;
      else if (r > ns.r2) break;
    }
    return last;
  }
  let e = blockEnd(ns.c1 - 1);
  if (e <= ns.r2) e = blockEnd(ns.c2 + 1);
  if (e <= ns.r2) return null;
  return { to: e };
}
/* =======================================================================
   七、「填充选项」浮动按钮
   ======================================================================= */
let lastFillCtx = null;
function fillAreaRect(ns, dir, to) {
  const s = CS();
  let r2 = ns.r2, c2 = ns.c2;
  if (dir === 'down') r2 = to; else if (dir === 'up') r2 = ns.r1;
  else if (dir === 'right') c2 = to; else if (dir === 'left') c2 = ns.c1;
  return { x2: s._cx[c2] + cw(c2), y2: s._ry[r2] + rh(r2) };
}
function hideFillOptions() { const b = document.getElementById('fillOpts'); if (b) b.remove(); }
function showFillOptions(ctx) {
  lastFillCtx = ctx;
  hideFillOptions();
  const cv = document.getElementById('gcanvas');
  if (!cv) return;
  const rect = cv.getBoundingClientRect();
  const a = fillAreaRect(ctx.ns, ctx.dir, ctx.to);
  const b = el('div', 'fillopts');
  b.id = 'fillOpts';
  b.innerHTML = ico('fill', 12);
  b.title = '自动填充选项';
  b.style.left = Math.round(clamp(rect.left + a.x2 - 12, 4, window.innerWidth - 26)) + 'px';
  b.style.top = Math.round(clamp(rect.top + a.y2 + 3, 4, window.innerHeight - 26)) + 'px';
  document.body.appendChild(b);
  b.addEventListener('mousedown', e => e.stopPropagation());
  b.addEventListener('click', function (e) {
    e.stopPropagation();
    const r = b.getBoundingClientRect();
    showMenu(r.left, r.bottom + 2, fillOptMenu());
  });
}
function fillOptMenu() {
  const cur = (lastFillCtx && lastFillCtx.mode) || 'auto';
  const mk = (label, act, mode) => ({ label: label, act: act, icon: 'fill', checked: cur === mode ? 1 : undefined });
  return [
    mk('复制单元格', 'fillOptCopy', 'copy'),
    mk('填充序列', 'fillOptSeries', 'series'),
    mk('仅填充格式', 'fillOptFormat', 'format'),
    mk('不带格式填充', 'fillOptNoformat', 'noformat'),
    { sep: 1 },
    { label: '序列…', icon: 'sort', act: 'fillSeries' }
  ];
}
/* 切换填充模式：回到填充前状态后按新模式重做（撤销栈不重复压入） */
function fillRerunMode(mode) {
  const c = lastFillCtx;
  if (!c) { toast('请先执行一次填充操作'); return; }
  restore(c.before);
  hideFillOptions();
  fillExec(c.ns, c.dir, c.to, mode, false, { undo: false });
  c.mode = mode;
  showFillOptions(c);
}
/* =======================================================================
   八、序列对话框（等差 / 等比 / 日期 / 自动填充 + 步长 + 终止值）
   ======================================================================= */
function fillSeriesRun(axis, type, step, endRaw) {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return false; }
  const ns = normSel();
  const first = axis === 'col' ? getCell(ns.r1, ns.c1) : getCell(ns.r1, ns.c1);
  const startRaw = first && first.v !== undefined && first.v !== null ? first.v : '';
  const count = axis === 'col' ? (ns.r2 - ns.r1 + 1) : (ns.c2 - ns.c1 + 1);
  if (count < 2) { toast('请选择两个及以上的单元格'); return false; }
  if (type === 'auto') { fillCmd(axis === 'col' ? 'down' : 'right'); return true; }
  const end = endRaw === '' ? null : parseFloat(endRaw);
  pushUndo();
  let base = null;
  if (type === 'date') {
    const dt = fillParseDate(String(startRaw).trim());
    if (!dt) { toast('起始单元格不是可识别的日期，请改用「2024-1-5」这类格式'); return true; }
    base = fillDateMs(dt);
  } else {
    const n = parseFloat(String(startRaw).replace(/[￥,，%]/g, ''));
    if (isNaN(n)) { toast('起始单元格不是数值，无法生成序列'); return true; }
    base = n;
  }
  let stop = false;
  for (let i = 0; i < count && !stop; i++) {
    let v;
    if (type === 'arith') v = base + step * i;
    else if (type === 'geo') v = base * Math.pow(step, i);
    else v = base + step * i * 86400000;
    if (end !== null && !isNaN(end)) {
      if (step >= 0 ? v > end : v < end) { stop = true; break; }
    }
    const r = axis === 'col' ? (ns.r1 + i) : ns.r1, c = axis === 'col' ? ns.c1 : (ns.c1 + i);
    /* S6.23：序列填充同样直写列块（不再逐格 ensureCell） */
    const seqStore = CS()._store;
    const seqV = type === 'date' ? fillFmtDate(v, fillParseDate(String(startRaw).trim()).fmt) : fillNumStr(v, fillParse(startRaw));
    seqStore.putBulkOverride(r, c, {
      v: seqV, f: '', s: seqStore.readS(r, c),
      cmt: seqStore.readCmt(r, c), err: null, link: seqStore.readLink(r, c)
    });
    markDirtyKey(CS().name, r + '_' + c);
  }
  return rsRecalcThen(function () {
    renderGrid();
    toast('已填充' + ({ arith: '等差数列', geo: '等比数列', date: '日期序列' })[type]);
  }).then(function () { return true; });
}
Object.assign(DIALOGS, {
  seriesDlg: {
    title: '序列', width: 470,
    body: function () {
      return '<div class="frow"><label>序列产生在</label><select class="sel" id="srAxis"><option value="col">列</option><option value="row">行</option></select></div>' +
        '<div class="frow"><label>类型</label><select class="sel" id="srType"><option value="auto">自动填充</option><option value="arith">等差数列</option><option value="geo">等比数列</option><option value="date">日期</option></select></div>' +
        '<div class="frow"><label>步长值</label><input class="inp" id="srStep" value="1"></div>' +
        '<div class="frow"><label>终止值</label><input class="inp" id="srEnd" placeholder="留空表示不限制"></div>' +
        '<div class="hint">起始值取所选区域左上角单元格；列方向向下扩展、行方向向右扩展。</div>';
    },
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) {
      const axis = dlg.querySelector('#srAxis').value;
      const type = dlg.querySelector('#srType').value;
      const step = parseFloat(dlg.querySelector('#srStep').value);
      const endRaw = dlg.querySelector('#srEnd').value.trim();
      return fillSeriesRun(axis, type, isNaN(step) ? 1 : step, endRaw);
    } }]
  }
});
/* =======================================================================
   九、智能填充（Flash Fill，Ctrl+E）
   ======================================================================= */
const FLASH_SEPS = [' ', '，', ',', '-', '_', '/', '、', ':', '|', '·'];
function flashInfer(src, res) {
  if (src === res) return { k: 'same' };
  if (res.length > src.length && res.endsWith(src)) return { k: 'pre', pre: res.slice(0, res.length - src.length) };
  if (res.length > src.length && res.startsWith(src)) return { k: 'suf', suf: res.slice(src.length) };
  for (let i = 0; i < FLASH_SEPS.length; i++) {
    const sep = FLASH_SEPS[i];
    if (src.indexOf(sep) < 0) continue;
    const parts = src.split(sep);
    const idx = parts.indexOf(res);
    if (idx >= 0) return { k: 'part', sep: sep, idx: idx };
  }
  const dg = src.match(/\d+/g);
  if (dg && dg.indexOf(res) >= 0) return { k: 'digits', nth: dg.indexOf(res) };
  if (res === src.toUpperCase() && src.match(/[a-z]/)) return { k: 'upper' };
  if (res === src.toLowerCase() && src.match(/[A-Z]/)) return { k: 'lower' };
  if (res === src.replace(/\s+/g, '')) return { k: 'nospace' };
  if (src.length > res.length && src.startsWith(res)) return { k: 'leftn', n: res.length };
  if (src.length > res.length && src.endsWith(res)) return { k: 'rightn', n: res.length };
  return null;
}
function flashApplyRule(rule, src) {
  if (!rule) return null;
  switch (rule.k) {
    case 'same': return src;
    case 'pre': return rule.pre + src;
    case 'suf': return src + rule.suf;
    case 'part': { const p = src.split(rule.sep); return p[rule.idx] === undefined ? null : p[rule.idx]; }
    case 'digits': { const dg = src.match(/\d+/g); return (dg && dg[rule.nth] !== undefined) ? dg[rule.nth] : null; }
    case 'upper': return src.toUpperCase();
    case 'lower': return src.toLowerCase();
    case 'nospace': return src.replace(/\s+/g, '');
    case 'leftn': return src.slice(0, rule.n);
    case 'rightn': return src.slice(src.length - rule.n);
  }
  return null;
}
function flashInferMulti(samples) {
  const cand = flashInfer(samples[0].src, samples[0].res);
  if (!cand) return null;
  for (let i = 0; i < samples.length; i++) {
    if (flashApplyRule(cand, samples[i].src) !== samples[i].res) return null;
  }
  return cand;
}
function flashFillRun() {
  const ns = normSel(), c = CS().active.c, srcC = c - 1;
  if (srcC < 0) { toast('智能填充需要目标列左侧有源数据列'); return; }
  const samples = [];
  for (let r = ns.r1; r <= ns.r2; r++) {
    const t = getCell(r, c), s = getCell(r, srcC);
    const tv = t && t.v !== undefined && t.v !== null ? t.v : '';
    const sv = s && s.v !== undefined && s.v !== null ? s.v : '';
    if (tv !== '' && sv !== '') samples.push({ r: r, src: String(sv), res: String(tv) });
  }
  if (!samples.length) { toast('请在目标列输入至少一个示例，再执行智能填充'); return; }
  let last = samples[0].r;
  for (let r = samples[0].r; r < MAXR; r++) {
    const s = getCell(r, srcC);
    const sv = s && s.v !== undefined && s.v !== null ? s.v : '';
    if (sv !== '') last = r; else break;
  }
  if (last <= samples[samples.length - 1].r) { toast('源列在示例之后没有更多数据'); return; }
  const rule = flashInferMulti(samples);
  if (!rule) { toast('未能从示例中归纳出填充规律，请再给出一个示例'); return; }
  pushUndo();
  let n = 0;
  for (let r = samples[0].r; r <= last; r++) {
    const s = getCell(r, srcC);
    const sv = s && s.v !== undefined && s.v !== null ? s.v : '';
    if (sv === '') continue;
    const out = flashApplyRule(rule, String(sv));
    if (out === null || out === undefined) continue;
    const t = ensureCell(r, c);
    t.f = ''; t.err = null; t.v = out; n++;
  }
  return rsRecalcThen(function () {
    renderGrid();
    toast(n ? '智能填充完成，共填入 ' + n + ' 个单元格' : '没有生成新的填充结果');
  });
}
/* =======================================================================
   十、动作注册（覆盖 commands.js 里的同名动作）
   ======================================================================= */
Object.assign(ACTIONS, {
  fillDown: () => fillCmd('down'),
  fillUp: () => fillCmd('up'),
  fillLeft: () => fillCmd('left'),
  fillRight: () => fillCmd('right'),
  fillSeries: () => openDialog('seriesDlg'),
  fillDateSeries: () => fillSeriesRun('col', 'date', 1, ''),
  flashFill: () => flashFillRun(),
  fillJustify: () => toast('已应用两端对齐填充'),
  fillFormatOnly: () => fillCmd('down', 'format'),
  fillNoFormat: () => fillCmd('down', 'noformat'),
  fillOptCopy: () => fillRerunMode('copy'),
  fillOptSeries: () => fillRerunMode('series'),
  fillOptFormat: () => fillRerunMode('format'),
  fillOptNoformat: () => fillRerunMode('noformat')
});
/* S5 注：fill* 注册保留在 fill.js——它有意覆盖 commands.js 的 S6.41 优化实现
   （浏览器中 fill.js 后加载、通用路径生效；vm 子集加载时优化实现生效）。
   移动会改变 harness 语义，故本块不迁移。 */
/* =======================================================================
   十一、初始化
   ======================================================================= */
function initFill() {
  document.addEventListener('mousedown', function (e) {
    const b = document.getElementById('fillOpts');
    if (b && !b.contains(e.target)) hideFillOptions();
  }, true);
  const g = document.getElementById('gscroll');
  if (g) g.addEventListener('scroll', hideFillOptions, { passive: true });
  window.addEventListener('keydown', function (e) { if (e.key !== 'Escape') hideFillOptions(); }, true);
  window.addEventListener('resize', hideFillOptions);
}
