/* ===========================================================================
 * structure.js —— 行列结构、单元格格式与工作表标签
 * ---------------------------------------------------------------------------
 *   - relayoutCells(fn) 批量重排单元格坐标（插入/删除行列的底层支持）
 *   - insertRows / insertCols / deleteRows / deleteCols
 *   - insertCellsShiftRight / insertCellsShiftDown 插入单元格并推挤
 *   - applyFormat(patch) / applyFormatToggle(key) / setFontFromBar() 格式应用
 *   - renderSheetTabs() 底部工作表标签渲染；gotoSheet(i) 切换工作表
 *   - 工作表标签的首/前/后/末导航按钮绑定
 * 依赖：core.js、model.js、render.js、history.js
 * =========================================================================== */
/* 批量重排单元格坐标（插入/删除行列的底层支持）。
   cells 现为存储视图，不能整体替换成普通对象，改为建一个新存储按目标坐标搬过去。 */
function relayoutCells(fn) {
  const s = CS(), old = s._store, nst = new SheetStore(MAXR, MAXC);
  /* S6.36：共享字符串表。整表搬移把每个格的字符串重新 addStr 进新表，
     120 万格就是 120 万次 Map 查找 + 数组增长（实测 putBulk 一段就要 520 ms）；
     搬移后旧表整体被丢弃，新表正好需要旧表的全部字符串 —— 直接共用同一份表即可。 */
  nst.strTab = old.strTab; nst.strMap = old.strMap;
  old.each(function (r, c, o) {
    markDirtyKey(s.name, r + '_' + c);
    const np = fn(r, c);
    if (!np) return;
    const nr = np[0], nc2 = np[1];
    if (nr < 0 || nr >= MAXR || nc2 < 0 || nc2 >= MAXC) return;
    /* S6.16：用 putBulk 直写列块，而不是 putObj 写 live 活对象。
       原实现在 30 万行 × 4 列上会留下 120 万个 live 活对象
       （堆从 120 MB 涨到 512 MB，且存储退化成非列式，后续读写都变慢）。 */
    /* 直接把解包出的格写进列块：cellStruct() 只是再复制一份同形状对象，
       而 putBulk 内部的 styleIdOf 本来就会把样式登记进池里，
       因此这层复制纯属多余——30 万行 × 4 列时少分配 120 万个临时对象。 */
    nst.putBulk(nr, nc2, o);
    markDirtyKey(s.name, nr + '_' + nc2);
  });
  s._store = nst; s.cells = makeCellsView(nst);
}
/* S6.16 异步分片重排：与 relayoutCells 等价，但按时间预算切片让出主线程。
   实测 30 万行 × 4 列上同步重排会独占主线程约 3.3 s（整表逐格搬移），
   期间页面完全无响应。切片后最长连续独占降到几十毫秒。
   依赖：eachCursor（model.js）——每次 step() 处理一个块或一个 live 活对象。 */
/* B2（S6.46）：结构搬移是整表写，经 rsRunWrite 串行化；按块让出语义不变 */
function relayoutCellsAsync(fn, opts) {
  return rsRunWrite('relayout', function (signal) {
    const merged = Object.assign({}, opts || {});
    if (signal) merged.signal = signal;
    return relayoutCellsWork(fn, merged);
  });
}
async function relayoutCellsWork(fn, opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const s = CS(), old = s._store, nst = new SheetStore(MAXR, MAXC);
  /* S6.36：与同步版一致 —— 共享字符串表，避免整表搬移时重新驻留 120 万个字符串 */
  nst.strTab = old.strTab; nst.strMap = old.strMap;
  const cursor = old.eachCursor(function (r, c, cell) {
    markDirtyKey(s.name, r + '_' + c);
    const np = fn(r, c);
    if (!np) return;
    const nr = np[0], nc2 = np[1];
    if (nr < 0 || nr >= MAXR || nc2 < 0 || nc2 >= MAXC) return;
    nst.putBulk(nr, nc2, cell);   /* 同上：不再复制一份同形状对象 */
    markDirtyKey(s.name, nr + '_' + nc2);
  });
  let sliceStart = Date.now();
  while (cursor.step()) {
    if (Date.now() - sliceStart >= sliceMs) {
      if (signal && signal.aborted) throw new Error('结构操作已取消');
      await yieldTo();
      sliceStart = Date.now();
    }
  }
  s._store = nst; s.cells = makeCellsView(nst);
}
/* 异步版行列结构操作：语义与同步版逐条对应，只是把整表搬移切片让出。 */
async function insertRowsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  await relayoutCellsAsync((r, c) => [r >= at ? r + n : r, c], opts);
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; nh[r >= at ? r + n : r] = s.rh[k]; }); s.rh = nh;
  s.merges.forEach(m => { if (m.r1 >= at) { m.r1 += n; m.r2 += n; } else if (m.r2 >= at) m.r2 += n; });
  layout(); renderGrid();
}
async function insertColsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  await relayoutCellsAsync((r, c) => [r, c >= at ? c + n : c], opts);
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; nw[c >= at ? c + n : c] = s.cw[k]; }); s.cw = nw;
  s.merges.forEach(m => { if (m.c1 >= at) { m.c1 += n; m.c2 += n; } else if (m.c2 >= at) m.c2 += n; });
  layout(); renderGrid();
}
async function deleteRowsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  await relayoutCellsAsync((r, c) => r >= at + n ? [r - n, c] : (r >= at ? null : [r, c]), opts);
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; if (r >= at && r < at + n) return; nh[r >= at + n ? r - n : r] = s.rh[k]; }); s.rh = nh;
  s.merges = s.merges.filter(m => !(m.r1 >= at && m.r2 < at + n));
  s.merges.forEach(m => { if (m.r1 >= at + n) { m.r1 -= n; m.r2 -= n; } else if (m.r2 >= at + n) m.r2 -= n; });
  layout(); renderGrid();
}
async function deleteColsAsync(at, n, opts) {
  await pushUndoAsync(opts); const s = CS();
  await relayoutCellsAsync((r, c) => c >= at + n ? [r, c - n] : (c >= at ? null : [r, c]), opts);
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; if (c >= at && c < at + n) return; nw[c >= at + n ? c - n : c] = s.cw[k]; }); s.cw = nw;
  s.merges = s.merges.filter(m => !(m.c1 >= at && m.c2 < at + n));
  s.merges.forEach(m => { if (m.c1 >= at + n) { m.c1 -= n; m.c2 -= n; } else if (m.c2 >= at + n) m.c2 -= n; });
  layout(); renderGrid();
}
async function insertCellsShiftRightAsync(opts) {
  const ns = normSel(); await pushUndoAsync(opts); const s = CS();
  const w = ns.c2 - ns.c1 + 1;
  await relayoutCellsAsync((r, c) => {
    if (r >= ns.r1 && r <= ns.r2 && c >= ns.c1) return [r, c + w];
    return [r, c];
  }, opts);
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({ yieldTo: opts && opts.yieldTo, signal: opts && opts.signal });
  else recalcAll();
  renderGrid(); toast('已插入单元格（活动单元格右移）');
}
async function insertCellsShiftDownAsync(opts) {
  const ns = normSel(); await pushUndoAsync(opts);
  const h = ns.r2 - ns.r1 + 1;
  await relayoutCellsAsync((r, c) => {
    if (c >= ns.c1 && c <= ns.c2 && r >= ns.r1) return [r + h, c];
    return [r, c];
  }, opts);
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({ yieldTo: opts && opts.yieldTo, signal: opts && opts.signal });
  else recalcAll();
  renderGrid(); toast('已插入单元格（活动单元格下移）');
}
/* 界面入口统一封装：置忙碌闸门 → 异步结构操作 → 恢复（失败也必须恢复）。 */
/* B2（S6.46）：闸门与串行化交给 rsRunWrite；失败 toast 保留在入口链外 */
function rsStructureAsync(task, doneMsg) {
  return rsRunWrite('structure', function () {
    return task({}).then(function () { if (doneMsg) toast(doneMsg); },
      function (e) { toast('操作失败：' + (e && e.message ? e.message : e)); throw e; });
  });
}

function insertRows(at, n) {
  pushUndo(); const s = CS();
  relayoutCells((r, c) => [r >= at ? r + n : r, c]);
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; nh[r >= at ? r + n : r] = s.rh[k]; }); s.rh = nh;
  s.merges.forEach(m => { if (m.r1 >= at) { m.r1 += n; m.r2 += n; } else if (m.r2 >= at) m.r2 += n; });
  layout(); renderGrid();
}
function insertCols(at, n) {
  pushUndo(); const s = CS();
  relayoutCells((r, c) => [r, c >= at ? c + n : c]);
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; nw[c >= at ? c + n : c] = s.cw[k]; }); s.cw = nw;
  s.merges.forEach(m => { if (m.c1 >= at) { m.c1 += n; m.c2 += n; } else if (m.c2 >= at) m.c2 += n; });
  layout(); renderGrid();
}
function deleteRows(at, n) {
  pushUndo(); const s = CS();
  /* S6.16：原先这里先用 Object.keys(s.cells) 枚举**全部**单元格键（30 万行 × 4 列实测 3516 ms），
     再只删落在范围内的那些——而这些格随后会被 relayoutCells 重建的存储直接丢弃，
     且 relayoutCells 已经把源坐标登记为脏键（撤销差分照样看得到）。
     因此该枚举纯属多余且是删除行/列操作的最大一笔开销，直接去掉。 */
  relayoutCells((r, c) => r >= at + n ? [r - n, c] : (r >= at ? null : [r, c]));
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; if (r >= at && r < at + n) return; nh[r >= at + n ? r - n : r] = s.rh[k]; }); s.rh = nh;
  s.merges = s.merges.filter(m => !(m.r1 >= at && m.r2 < at + n));
  s.merges.forEach(m => { if (m.r1 >= at + n) { m.r1 -= n; m.r2 -= n; } else if (m.r2 >= at + n) m.r2 -= n; });
  layout(); renderGrid();
}
function deleteCols(at, n) {
  pushUndo(); const s = CS();
  /* 同 deleteRows：去掉多余的整表键枚举（详见那里的说明） */
  relayoutCells((r, c) => c >= at + n ? [r, c - n] : (c >= at ? null : [r, c]));
  const nw = {}; Object.keys(s.cw).forEach(k => { const c = +k; if (c >= at && c < at + n) return; nw[c >= at + n ? c - n : c] = s.cw[k]; }); s.cw = nw;
  s.merges = s.merges.filter(m => !(m.c1 >= at && m.c2 < at + n));
  s.merges.forEach(m => { if (m.c1 >= at + n) { m.c1 -= n; m.c2 -= n; } else if (m.c2 >= at + n) m.c2 -= n; });
  layout(); renderGrid();
}
function insertCellsShiftRight() {
  const ns = normSel(); pushUndo(); const s = CS();
  const w = ns.c2 - ns.c1 + 1;
  relayoutCells((r, c) => {
    if (r >= ns.r1 && r <= ns.r2 && c >= ns.c1) return [r, c + w];
    return [r, c];
  });
  recalcAll(); renderGrid(); toast('已插入单元格（活动单元格右移）');
}
function insertCellsShiftDown() {
  const ns = normSel(); pushUndo();
  const h = ns.r2 - ns.r1 + 1;
  relayoutCells((r, c) => {
    if (c >= ns.c1 && c <= ns.c2 && r >= ns.r1) return [r + h, c];
    return [r, c];
  });
  recalcAll(); renderGrid(); toast('已插入单元格（活动单元格下移）');
}
/* 格式操作 */
function applyFormat(patch) {
  /* S6.27：全表异步操作进行中时拒绝本命令——
     异步操作会分片让出主线程，期间用户若触发别的写命令，
     两者的写回会交错，结果不可预期（旧的会被覆盖或覆盖新的）。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  const ns = normSel(), sh = CS(), store = sh._store;
  pushUndo();
  /* S6.19：改为直写列块，不再逐格 ensureCell——
     后者会把整个选区物化成 live 活对象（30 万行 × 4 列多出 120 万个、堆 +206 MB）。
     读路径是 live 优先，所以先按块读取当前值与字段，再整体覆盖写回（putBulkOverride 会清掉 live 覆盖）。 */
  /* 合并后的样式只取决于「原样式」，而原样式来自样式池（对象身份稳定），
     因此按原样式缓存合并结果：internStyle 要为样式建键字符串，逐格调用很贵。 */
  const merged = new Map();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const oldS = store.readS(r, c);
    let s = merged.get(oldS);
    if (s === undefined) { s = internStyle(Object.assign({}, oldS || {}, patch)); merged.set(oldS, s); }
    store.setStyleBulk(r, c, s);
    markDirtyKey(sh.name, r + '_' + c);
  }
  renderGrid();
}
function applyFormatToggle(key) {
  const ns = normSel(), ct = getCell(ns.r1, ns.c1);
  const cur = ct && ct.s ? ct.s[key] : 0;
  applyFormat((function () { const o = {}; o[key] = cur ? 0 : 1; return o; })());
}
function setFontFromBar() {
  const f = document.querySelector('[data-field="fontName"]');
  const s2 = document.querySelector('[data-field="fontSize"]');
  if (!f || !s2) return;
  const patch = {};
  if (f.value) patch.ff = f.value;
  if (s2.value) patch.sz = s2.value;
  applyFormat(patch);
}
/* 工作表 */
function renderSheetTabs() {
  const wrap = document.getElementById('stabsList');
  wrap.innerHTML = sheets.map((sh, i) =>
    '<button class="stab' + (i === curSheet ? ' on' : '') + '" data-si="' + i + '">' + esc(sh.name) +
    (sheets.length > 1 ? '<span class="cl" data-del="' + i + '">×</span>' : '') + '</button>').join('');
}
document.getElementById('stabsList').addEventListener('click', function (e) {
  if (e.target.hasAttribute('data-del')) {
    const i = +e.target.getAttribute('data-del');
    if (sheets.length <= 1) { toast('工作簿中至少需要保留一张工作表'); return; }
    pushUndo(); sheets.splice(i, 1); if (curSheet >= sheets.length) curSheet = sheets.length - 1;
    layout(); renderSheetTabs(); renderGrid(); toast('已删除工作表');
    return;
  }
  const t = e.target.closest ? e.target.closest('.stab') : null;
  if (!t) return;
  const i = +t.getAttribute('data-si');
  if (i === curSheet) return;
  curSheet = i; layout(); renderSheetTabs(); renderGrid();
});
document.getElementById('stabsList').addEventListener('dblclick', function (e) {
  const t = e.target.closest ? e.target.closest('.stab') : null;
  if (!t) return;
  const i = +t.getAttribute('data-si');
  openRenameDialog(i);
});
document.getElementById('addSheet').addEventListener('click', function () {
  pushUndo();
  let n = sheets.length + 1;
  while (sheets.some(s => s.name === 'Sheet' + n)) n++;
  sheets.push(mkSheet('Sheet' + n)); curSheet = sheets.length - 1;
  layout(); renderSheetTabs(); renderGrid(); toast('已插入工作表 Sheet' + n);
});
function gotoSheet(i) { curSheet = clamp(i, 0, sheets.length - 1); layout(); renderSheetTabs(); renderGrid(); }
document.getElementById('btnSFirst').addEventListener('click', () => gotoSheet(0));
document.getElementById('btnSPrev').addEventListener('click', () => gotoSheet(curSheet - 1));
document.getElementById('btnSNext').addEventListener('click', () => gotoSheet(curSheet + 1));
document.getElementById('btnSLast').addEventListener('click', () => gotoSheet(sheets.length - 1));
