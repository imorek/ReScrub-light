/* ===========================================================================
 * sidepanel.js —— 右侧任务窗格（侧边栏）与操作记录器
 * ---------------------------------------------------------------------------
 * 一、任务窗格 #sidePanel（结构与样式见 index.html 与 css/sidepanel.css）
 *   - setPaneVisible(show)   展开 / 收起窗格（收起时给 .sheet-area 加 .pane-off）
 *   - switchPane(name)       切换「记录 / 格式 / 信息」三个面板
 *   - startPaneResize(e,el)  拖动左边缘调整窗格宽度（220~620px，随界面缩放换算）
 *   - syncSidePane()         网格重绘后同步当前面板（在 renderGrid 之后被调用）
 *      · syncFormatPane()    同步字体/字号/数字格式与加粗对齐的按下态
 *      · syncInfoPane()      同步活动单元格、选区统计与工作表信息
 * 二、操作记录器 Recorder（与顶栏「开始记录」按钮、窗格「记录」面板联动）
 *   - start()/stop()/toggle()/tick()  开关记录与计时
 *   - note(kind, text, extra)         追加一步记录并刷新列表（列表倒序显示，最新在最上）
 *   - remove(id)                      删除指定的一步，并连同它之后的所有步骤一并删除（截断）；
 *                                     表格同步回退到该步执行之前，被删步骤的效果全部消失；
 *                                     这次回退本身会登记为一步可撤销的改动（误删可按 Ctrl+Z 撤回）
 *   - clear()/copy()/exportFile()/text() 清空、复制、导出为 txt（导出同样为倒序）
 *   - 删除回退依赖：命令 / 输入 / 撤销 / 重做四类记录都附执行前的整簿快照 pre，
 *     删除时直接 restore 到该快照即可；标记类（开始 / 停止记录）没有 pre，
 *     需要回退时取其后第一个带 pre 的步骤的快照（两者指向同一个「该步之前」状态）。
 *   - 捕获方式：包装 runAction / setCellInput / undo / redo 四个全局入口，
 *     功能区与菜单命令、单元格输入、撤销重做都会被自动记入（同批写入自动合并）。
 * 三、挂在 ACTIONS 上的两个开关：toggleSidePane（视图选项卡）、toggleRecord（宏）
 * 依赖：core、ribbon、model、render、formula、structure、
 *       actions（runAction/uiScale/SYS_CFG/labelOfAction）、charts（ACTIONS）
 * 加载顺序：在 17-bootstrap 之前，由 boot() 调用 initSidePanel() 完成初始化。
 * =========================================================================== */

/* ============================ 窗格常量与状态 ============================ */
const PANE_W_DEF = 302, PANE_W_MIN = 220, PANE_W_MAX = 620;
const PANE_TITLE = { record: '记录', format: '格式', info: '信息' };
let paneW = PANE_W_DEF, paneVisible = true, paneTab = 'record';

/* ============================ 通用小工具 ============================ */
function setTxt(id, v) { const n = document.getElementById(id); if (n) n.textContent = v; }
function setSelValue(sel, v) {
  if (!sel || v == null) return;
  const sv = String(v);
  for (let i = 0; i < sel.options.length; i++) if (sel.options[i].value === sv) { sel.value = sv; return; }
}
function fmtStat(v) { return Number(v.toFixed(2)).toString(); }

/* ============================ 操作记录器 ============================ */
const REC_TAG = { sys: '记录', cmd: '命令', input: '输入', undo: '撤销', redo: '重做' };
const REC_PRE_MAX = 400000;
/* 回退快照是否已超限（超限后不再重复拍一份注定被丢弃的快照） */
let recPreTooBig = false;                  /* 单条回退快照的长度上限，超出则不保留回退能力 */
let recEditBuf = null;                       /* 同一批同步写入的合并缓冲 */
const REC_RAW = {};                          /* 未包装的原始入口：重放时统一切回这里，避免再次记录 */

function recPad(n) { return (n < 10 ? '0' : '') + n; }
function recClock() {
  const d = new Date();
  return recPad(d.getHours()) + ':' + recPad(d.getMinutes()) + ':' + recPad(d.getSeconds());
}
function recStamp() {
  const d = new Date();
  return '' + d.getFullYear() + recPad(d.getMonth() + 1) + recPad(d.getDate()) + '_' + recPad(d.getHours()) + recPad(d.getMinutes());
}
const Recorder = {
  on: false, seq: 0, uid: 0, items: [], t0: 0, timer: null, replaying: false,
  /* 开始记录：不清空既有条目，序号继续向下排 */
  start: function () {
    if (this.on) return;
    this.on = true; this.t0 = Date.now();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(function () { Recorder.tick(); }, 1000);
    this.note('sys', '开始记录操作');
    toast('已开始记录操作，界面操作将逐步记入任务窗格');
  },
  /* 停止记录 */
  stop: function () {
    if (!this.on) { toast('当前未在记录，点击顶栏「开始记录」即可开始'); return; }
    this.on = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.note('sys', '停止记录操作，本次共 ' + this.steps() + ' 步');
    toast('已停止记录，共 ' + this.steps() + ' 步');
  },
  toggle: function () {
    if (this.on) this.stop();
    else { setPaneVisible(true); switchPane('record'); this.start(); }
  },
  /* 追加一步记录：id 为唯一标识（用于删除定位），n 为显示序号（只增不减）
     extra.op  该步的可重放指令（删除该步之后，用来把它后面的步骤重新应用一次）
     extra.pre 该步执行前的整簿快照（删除该步时据此把表格回退到执行之前） */
  note: function (kind, text, extra) {
    const op = (extra && extra.op) ? extra.op : null;
    let pre = (extra && extra.pre) ? extra.pre : null;
    if (pre && pre.length > REC_PRE_MAX) pre = null;
    /* S6.35：若上一条记录的 pre 已经因超限被丢弃，说明这张表本来就装不下回退快照，
       与其每次都白拍一份（30 万行时每步约 150 ms）再丢掉，不如直接跳过。 */
    if (pre && pre.length > REC_PRE_MAX) recPreTooBig = true;
    this.items.push({ id: ++this.uid, n: ++this.seq, t: recClock(), kind: kind, text: String(text), op: op, pre: pre });
    if (this.items.length > 300) this.items.splice(0, this.items.length - 300);
    renderRecordList(); updateRecordUI();
  },
  /* 删除指定步骤：连同它之后的所有步骤一并删除（截断），序号不重排（保留原步号，便于追溯）
     · 例：共 10 步，删除第 7 步 → 第 7、8、9、10 步全部删除，表格回到第 6 步完成后的状态
     · 回退点：优先取该步自己的 pre（命令 / 输入 / 撤销 / 重做类都有）；
       该步若是标记类（开始 / 停止记录，不改表格），取其后第一个带 pre 的步骤的快照，
       二者指向同一个「该步执行之前」的表格状态
     · 找不到可用快照（快照过大被丢弃）时只删记录文本，表格保持现状 */
  remove: function (id) {
    let idx = -1;
    for (let i = 0; i < this.items.length; i++) if (this.items[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    const it = this.items[idx];
    const cut = this.items.length - idx;       /* 该步及其后所有步骤一起删除 */
    let pre = it.pre;
    if (!pre) for (let k = idx + 1; k < this.items.length; k++) if (this.items[k].pre) { pre = this.items[k].pre; break; }
    if (pre) {
      /* 回退到该步执行之前，并让这次回退本身成为一步可撤销的改动（误删可按 Ctrl+Z 撤回）：
         · pushUndo() 先把差分基线与新层定在「删除前」状态；
         · restore() 内部会作废差分基线，这里把它接回，并把「删除前 → 回退后」的差异补进脏集；
         · 基线不可用时只回退表格，不强行留层。 */
      /* S6.15：回退快照只是内部用途（restore() 同时接受 v1 / v2），改用紧凑格式 v2 */
      const before = snapshotCompact();
      pushUndo();
      const keepBase = baseStruct, keepSheets = baseSheets;
      restore(pre);
      if (keepBase !== null) {
        baseStruct = keepBase; baseSheets = keepSheets;
        dirtyKeys = new Set();
        dirtyFromSnapshots(before, pre, dirtyKeys);
      } else dirtyKeys = null;
      /* 审计项 #14 例外：此处保持同步 recalcAll——记录截断回退后用户紧接着按 Ctrl+Z
         撤销回退本身，异步重算占住忙碌闸会把这次撤销拒掉（recorder-truncate 实测）。
         记录面板的回退规模受记录器快照上限约束，同步重算可接受。 */
      recalcAll(); renderGrid();
    }
    this.items.splice(idx, cut);
    renderRecordList(); updateRecordUI();
    if (cut > 1) toast('已删除第 ' + it.n + ' 步及其后 ' + (cut - 1) + ' 步，表格已同步回退');
    else if (pre) toast('已删除第 ' + it.n + ' 步，表格已同步回退');
    else toast('已删除该步骤（该步无表格改动）');
  },
  /* 计时器：每秒刷新记录中面板的状态文字 */
  tick: function () {
    if (!this.on) return;
    setTxt('recState', '记录中 ' + recDur());
    updateRecordUI(true);
  },
  /* 非「记录」类条目数，即真正的操作步数 */
  steps: function () { return this.items.filter(function (x) { return x.kind !== 'sys'; }).length; },
  clear: function () { this.items = []; this.seq = 0; recPreTooBig = false; renderRecordList(); updateRecordUI(); toast('已清空操作记录'); },
  text: function () {
    const lines = ['操作记录（本工作簿）', '说明：由任务窗格「开始记录」捕捉的界面操作步骤（按时间倒序）', ''];
    if (!this.items.length) lines.push('（暂无记录）');
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      lines.push('#' + recPad(it.n) + ' ' + it.t + ' [' + (REC_TAG[it.kind] || it.kind) + '] ' + it.text);
    }
    return lines.join('\r\n');
  },
  copy: function () {
    if (!this.items.length) { toast('暂无记录内容'); return; }
    const txt = this.text();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(
        function () { toast('操作记录已复制到剪贴板'); },
        function () { recFallbackCopy(txt); }
      );
    } else recFallbackCopy(txt);
  },
  exportFile: function () {
    if (!this.items.length) { toast('暂无记录内容'); return; }
    const blob = new Blob([this.text()], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '操作记录_' + recStamp() + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    toast('操作记录已导出为 txt 文件');
  }
};
function recDur() {
  const sec = Math.floor((Date.now() - Recorder.t0) / 1000);
  return recPad(Math.floor(sec / 60)) + ':' + recPad(sec % 60);
}
function recFallbackCopy(txt) {
  const ta = document.createElement('textarea');
  ta.value = txt; ta.style.position = 'fixed'; ta.style.left = '-9999px';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('操作记录已复制到剪贴板'); } catch (e) { toast('复制失败，可改用「导出」'); }
  ta.remove();
}
/* 单元格输入：同一同步批次内的多次写入合并为一条，避免粘贴/填充刷屏 */
function recFlushEdit() {
  if (!recEditBuf) return;
  const b = recEditBuf; recEditBuf = null;
  Recorder.note('input', b.n === 1 ? b.first : ('批量写入 ' + b.n + ' 处，起始 ' + b.first),
    { op: { t: 'set', writes: b.writes }, pre: b.pre });
}
function recLogEdit(r, c, text) {
  if (!Recorder.on || Recorder.replaying) return;
  const s = String(text == null ? '' : text);
  const first = refOf(r, c) + ' ← ' + (s.length > 42 ? s.slice(0, 42) + '…' : s);
  /* S6.15：记录器每次编辑都要拍一张「执行前」快照——v1 在大工作簿上要近 1 秒，
     且超过 REC_PRE_MAX 会被丢弃（等于白拍）。v2 同样内容约 1/5 体积、约 1/6 耗时。 */
  if (!recEditBuf) {
    /* S6.35：已确认装不下回退快照时直接跳过，不再白拍一份 */
    const pre = recPreTooBig ? null : snapshotCompact();
    if (pre && pre.length > REC_PRE_MAX) recPreTooBig = true;
    recEditBuf = { n: 0, first: first, writes: [], pre: pre };
    setTimeout(recFlushEdit, 0);
  }
  recEditBuf.n++;
  recEditBuf.writes.push({ r: r, c: c, text: s });
}

/* ============================ 动作名反查（供记录用） ============================ */
function labelIn(node, id) {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) { const lb = labelIn(node[i], id); if (lb) return lb; }
    return null;
  }
  if (node.id === id && node.label) return node.label;
  if (node.items) { for (let i = 0; i < node.items.length; i++) { const lb = labelIn(node.items[i], id); if (lb) return lb; } }
  if (node.rows) { for (let i = 0; i < node.rows.length; i++) { const lb = labelIn(node.rows[i], id); if (lb) return lb; } }
  return null;
}
function ribbonLabel(id) {
  for (const tab in RIBBON) {
    const gs = RIBBON[tab] || [];
    for (let i = 0; i < gs.length; i++) {
      const its = gs[i].items || [];
      for (let j = 0; j < its.length; j++) { const lb = labelIn(its[j], id); if (lb) return lb; }
    }
  }
  return null;
}
function actionLabel(id) {
  if (!id) return '';
  if (id.indexOf('zoom:') === 0) return '设置显示比例 ' + id.slice(5) + '%';
  if (id.indexOf('fnPick:') === 0) return '插入函数 · ' + id.slice(7);
  if (id.indexOf('ts_') === 0) return '套用表格样式 ' + id.slice(3);
  if (id.slice(0, 2) === 'cs' && /^cs[A-Z]/.test(id)) return '套用单元格样式 ' + id.slice(2);
  const rl = ribbonLabel(id);
  if (rl) return rl;
  const ml = labelOfAction(id);
  if (ml && ml !== id) return ml;
  return id;
}

/* ============================ 入口包装：自动捕获操作 ============================ */
(function recWrap() {
  REC_RAW.run = runAction; REC_RAW.set = setCellInput; REC_RAW.undo = undo; REC_RAW.redo = redo; REC_RAW.render = renderGrid;
  runAction = function (id, ctx) {
    if (Recorder.on && !Recorder.replaying && id) {
      const cs = CS();
      Recorder.note('cmd', actionLabel(id), {
        op: { t: 'run', id: id, ctx: ctx, sel: { r1: cs.sel.r1, c1: cs.sel.c1, r2: cs.sel.r2, c2: cs.sel.c2 }, active: { r: cs.active.r, c: cs.active.c } },
        pre: snapshotCompact()
      });
    }
    return REC_RAW.run(id, ctx);
  };
  setCellInput = function (r, c, text) { recLogEdit(r, c, text); return REC_RAW.set(r, c, text); };
  undo = function () {
    if (Recorder.on && !Recorder.replaying) Recorder.note('undo', '撤销一步操作', { op: { t: 'undo' }, pre: snapshotCompact() });
    return REC_RAW.undo();
  };
  redo = function () {
    if (Recorder.on && !Recorder.replaying) Recorder.note('redo', '重做一步操作', { op: { t: 'redo' }, pre: snapshotCompact() });
    return REC_RAW.redo();
  };
  renderGrid = function () { REC_RAW.render.apply(this, arguments); syncSidePane(); };
})();

/* ============================ 面板显示与切换 ============================ */
function setPaneVisible(show) {
  paneVisible = !!show;
  const area = document.querySelector('.sheet-area');
  if (area) area.classList.toggle('pane-off', !paneVisible);
  const pb = document.getElementById('paneBtn');
  if (pb) pb.classList.toggle('on', paneVisible);
  layout(); renderGrid();
}
function switchPane(name) {
  paneTab = name || 'record';
  const pane = document.getElementById('sidePanel');
  if (!pane) { syncSidePane(); return; }
  const tabs = pane.querySelectorAll('.sp-tab'), panes = pane.querySelectorAll('.sp-pane');
  for (let i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].getAttribute('data-pane') === paneTab);
  for (let i = 0; i < panes.length; i++) panes[i].classList.toggle('on', panes[i].getAttribute('data-pane') === paneTab);
  setTxt('spTitle', '任务窗格 · ' + (PANE_TITLE[paneTab] || paneTab));
  syncSidePane();
  if (paneTab === 'record') renderRecordList();
}
function startPaneResize(e, pane) {
  e.preventDefault(); e.stopPropagation();
  const startX = e.clientX, startW = paneW, sc = uiScale || 1;
  document.body.style.userSelect = 'none';
  function mv(ev) {
    paneW = clamp(startW + (startX - ev.clientX) / sc, PANE_W_MIN, PANE_W_MAX);
    pane.style.width = paneW + 'px';
    layout(); scheduleRender();
  }
  function up() {
    document.body.style.userSelect = '';
    document.removeEventListener('mousemove', mv);
    document.removeEventListener('mouseup', up);
  }
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', up);
}

/* ============================ 面板同步 ============================ */
function syncSidePane() {
  if (!paneVisible) return;
  if (paneTab === 'format') syncFormatPane();
  else if (paneTab === 'info') syncInfoPane();
}
function syncFormatPane() {
  const s = CS(); if (!s) return;
  const ct = getCell(s.active.r, s.active.c);
  const st = (ct && ct.s) || {};
  setSelValue(document.getElementById('spFont'), st.ff || SYS_CFG.defaultFont);
  setSelValue(document.getElementById('spSize'), st.sz || SYS_CFG.defaultSize);
  setSelValue(document.getElementById('spNumFmt'), st.fmt || '常规');
  const pane = document.getElementById('sidePanel'); if (!pane) return;
  const tools = pane.querySelectorAll('.sp-tool[data-pane-act]');
  for (let i = 0; i < tools.length; i++) {
    const a = tools[i].getAttribute('data-pane-act');
    let press = false;
    if (a === 'bold') press = !!st.b;
    else if (a === 'italic') press = !!st.i;
    else if (a === 'underline') press = !!st.u;
    else if (a === 'strike') press = !!st.st;
    else if (a === 'alignL') press = st.al === 'left';
    else if (a === 'alignC') press = st.al === 'center';
    else if (a === 'alignR') press = st.al === 'right';
    else if (a === 'alignT') press = st.va === 'top';
    else if (a === 'alignM') press = st.va === 'middle';
    else if (a === 'alignB') press = st.va === 'bottom';
    tools[i].classList.toggle('on', press);
  }
  const wf = document.getElementById('spWrap');
  if (wf) wf.classList.toggle('on', !!st.wrap);
}
function cellKind(ct) {
  if (!ct) return '空';
  if (ct.err) return '错误';
  if (ct.f) return '公式';
  if (ct.v === '' || ct.v == null) return '空';
  if (typeof ct.v === 'number') return '数值';
  const t = String(ct.v).trim();
  if (t !== '' && /^-?\d+(\.\d+)?$/.test(t)) return '数值';
  return '文本';
}
function syncInfoPane() {
  const s = CS(); if (!s) return;
  const ns = normSel();
  const ct = getCell(s.active.r, s.active.c);
  setTxt('infoAddr', refOf(s.active.r, s.active.c));
  setTxt('infoRange', (ns.r1 === ns.r2 && ns.c1 === ns.c2) ? refOf(ns.r1, ns.c1) : refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2));
  setTxt('infoDim', (ns.r2 - ns.r1 + 1) + ' × ' + (ns.c2 - ns.c1 + 1));
  setTxt('infoVal', ct ? (ct.err ? ct.err : (ct.v === '' || ct.v == null ? '—' : String(ct.v))) : '—');
  setTxt('infoFml', ct && ct.f ? ct.f : '—');
  setTxt('infoType', cellKind(ct));
  setTxt('infoSheet', s.name);
  setTxt('infoUsed', s._store.countCells());   /* S6.17：不再枚举全部键 */
  setTxt('infoMax', MAXR + ' × ' + MAXC);
  /* 选区统计：选区过大时跳过，避免拖选大区域时卡顿 */
  if ((ns.r2 - ns.r1 + 1) * (ns.c2 - ns.c1 + 1) > 20000) {
    setTxt('infoCnt', '选区内单元格过多，已省略统计');
    setTxt('infoSum', '—'); setTxt('infoAvg', '—'); setTxt('infoMinMax', '—');
    return;
  }
  const cnt = colTexts(ns), nums = colValues(ns);
  setTxt('infoCnt', cnt + ' 个非空格');
  if (!nums.length) { setTxt('infoSum', '—'); setTxt('infoAvg', '—'); setTxt('infoMinMax', '—'); return; }
  let sum = 0, mn = nums[0], mx = nums[0];
  for (let i = 0; i < nums.length; i++) { sum += nums[i]; if (nums[i] < mn) mn = nums[i]; if (nums[i] > mx) mx = nums[i]; }
  setTxt('infoSum', fmtStat(sum));
  setTxt('infoAvg', fmtStat(sum / nums.length));
  setTxt('infoMinMax', fmtStat(mn) + ' / ' + fmtStat(mx));
}

/* ============================ 「记录」面板界面刷新 ============================ */
function renderRecordList() {
  const list = document.getElementById('recList');
  if (!list) return;
  if (!Recorder.items.length) {
    list.innerHTML = '<div class="sp-empty">点击顶栏「开始记录」，界面操作会被逐步记入此处。</div>';
    return;
  }
  /* 倒序渲染：最新的步骤排在列表最上方；每条右侧带删除按钮 */
  let h = '';
  for (let i = Recorder.items.length - 1; i >= 0; i--) {
    const it = Recorder.items[i];
    const tip = '删除该步骤及其之后的全部步骤，表格回退到这一步之前';
    h += '<div class="rec-item" data-id="' + it.id + '">' +
      '<span class="no">' + it.n + '</span><span class="tm">' + it.t + '</span>' +
      '<span class="rec-tag t-' + it.kind + '">' + (REC_TAG[it.kind] || it.kind) + '</span>' +
      '<span class="tx">' + esc(it.text) + '</span>' +
      '<button class="rec-del" data-del="' + it.id + '" title="' + tip + '" aria-label="' + tip + '">×</button></div>';
  }
  list.innerHTML = h;
  list.scrollTop = 0;
}
function updateRecordUI(tickOnly) {
  const rbtn = document.getElementById('btnRecord');
  if (rbtn) {
    rbtn.classList.toggle('on', Recorder.on);
    const t = rbtn.querySelector('.rtxt');
    if (t) t.textContent = Recorder.on ? '停止记录' : '开始记录';
    rbtn.title = Recorder.on ? '停止记录：结束捕捉操作步骤' : '开始记录：捕捉接下来的界面操作步骤';
  }
  const led = document.getElementById('recLed');
  if (led) led.classList.toggle('on', Recorder.on);
  const stop = document.getElementById('recStop');
  if (stop) stop.classList.toggle('pri', Recorder.on);
  if (tickOnly) { setTxt('recCount', Recorder.steps() + ' 步'); return; }
  setTxt('recState', Recorder.on ? ('记录中 ' + recDur()) : (Recorder.items.length ? '已停止记录' : '未开始记录'));
  setTxt('recCount', Recorder.steps() + ' 步');
}

/* ============================ 初始化 ============================ */
/* 「格式」面板各工具按钮与图标名的对应 */
const PANE_ICON = {
  bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strike',
  fontColor: 'fontColor', fillColor: 'fillColor',
  alignL: 'alignL', alignC: 'alignC', alignR: 'alignR', alignT: 'alignT', alignM: 'alignM', alignB: 'alignB'
};
function initSidePanel() {
  const pane = document.getElementById('sidePanel');
  if (pane) {
    const hic = document.getElementById('spHeadIcon'); if (hic) hic.innerHTML = ico('mic', 14);
    const sc = document.getElementById('spClose');
    if (sc) { sc.innerHTML = ico('arrow_r', 13); sc.addEventListener('click', function () { setPaneVisible(false); }); }
    /* 工具按钮图标 */
    const tools = pane.querySelectorAll('.sp-tool');
    for (let i = 0; i < tools.length; i++) {
      const a = tools[i].getAttribute('data-pane-act');
      if (PANE_ICON[a]) tools[i].innerHTML = ico(PANE_ICON[a], 15);
    }
    /* 下拉数据 */
    const fs = document.getElementById('spFont');
    if (fs) fs.innerHTML = SYS_FONTS.map(function (f) { return '<option>' + f + '</option>'; }).join('');
    const ss = document.getElementById('spSize');
    if (ss) ss.innerHTML = SYS_SIZES.map(function (f) { return '<option>' + f + '</option>'; }).join('');
    const nm = document.getElementById('spNumFmt');
    if (nm) nm.innerHTML = NUM_FMT_OPTS.map(function (f) { return '<option>' + f + '</option>'; }).join('');
    /* 页签 */
    const tabs = pane.querySelectorAll('.sp-tab');
    for (let i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () { switchPane(this.getAttribute('data-pane')); });
    }
    /* 「格式」面板：按钮与下拉 */
    pane.addEventListener('click', function (e) {
      const t = e.target.closest ? e.target.closest('[data-pane-act]') : null;
      if (t) { runAction(t.getAttribute('data-pane-act')); syncFormatPane(); }
    });
    pane.addEventListener('change', function (e) {
      const f = e.target.getAttribute ? e.target.getAttribute('data-pane-field') : null;
      if (f === 'fontName') { applyFormat({ ff: e.target.value }); toast('字体：' + e.target.value); }
      else if (f === 'fontSize') { applyFormat({ sz: e.target.value }); toast('字号：' + e.target.value); }
      else if (f === 'numFmt') numFmtApply(e.target.value);
      syncFormatPane();
    });
    /* 数字与边框区的快捷按钮 */
    const cf = document.getElementById('spClearFmt');
    if (cf) cf.addEventListener('click', function () { runAction('clearFmt'); syncFormatPane(); });
    const wf = document.getElementById('spWrap');
    if (wf) wf.addEventListener('click', function () { runAction('wrapText'); syncFormatPane(); });
    /* 宽度拖拽 */
    const rs = document.getElementById('spResize');
    if (rs) rs.addEventListener('mousedown', function (e) { startPaneResize(e, pane); });
    pane.style.width = paneW + 'px';
  }
  /* 「记录」面板底部按钮 */
  const rbtn = document.getElementById('btnRecord');
  if (rbtn) rbtn.addEventListener('click', function () { Recorder.toggle(); });
  const rstop = document.getElementById('recStop');
  if (rstop) rstop.addEventListener('click', function () { Recorder.stop(); });
  const rclr = document.getElementById('recClear');
  if (rclr) rclr.addEventListener('click', function () { Recorder.clear(); });
  const rcpy = document.getElementById('recCopy');
  if (rcpy) rcpy.addEventListener('click', function () { Recorder.copy(); });
  const rexp = document.getElementById('recExport');
  if (rexp) rexp.addEventListener('click', function () { Recorder.exportFile(); });
  /* 记录列表：点击条目右侧「×」删除该步骤（事件委托） */
  const rlist = document.getElementById('recList');
  if (rlist) rlist.addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('.rec-del') : null;
    if (!b) return;
    e.stopPropagation();
    Recorder.remove(Number(b.getAttribute('data-del')));
  });
  /* 状态栏任务窗格开关 */
  const pb = document.getElementById('paneBtn');
  if (pb) { pb.classList.toggle('on', paneVisible); pb.addEventListener('click', function () { setPaneVisible(!paneVisible); }); }
  /* 初始状态 */
  updateRecordUI(); renderRecordList();
  switchPane(paneTab);
}

/* ============================ 挂到动作表 ============================ */
/* S5：ACTIONS 注册已集中到 commands.js（本文件不再注册） */
