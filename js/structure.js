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
  old.each(function (r, c, o) {
    markDirtyKey(s.name, r + '_' + c);
    const np = fn(r, c);
    if (!np) return;
    const nr = np[0], nc2 = np[1];
    if (nr < 0 || nr >= MAXR || nc2 < 0 || nc2 >= MAXC) return;
    nst.putObj(nr, nc2, cellStruct(o));
    markDirtyKey(s.name, nr + '_' + nc2);
  });
  s._store = nst; s.cells = makeCellsView(nst);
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
  Object.keys(s.cells).forEach(k => { const p = k.split('_'), r = +p[0]; if (r >= at && r < at + n) { delete s.cells[k]; markDirtyKey(s.name, k); } });
  relayoutCells((r, c) => r >= at + n ? [r - n, c] : (r >= at ? null : [r, c]));
  const nh = {}; Object.keys(s.rh).forEach(k => { const r = +k; if (r >= at && r < at + n) return; nh[r >= at + n ? r - n : r] = s.rh[k]; }); s.rh = nh;
  s.merges = s.merges.filter(m => !(m.r1 >= at && m.r2 < at + n));
  s.merges.forEach(m => { if (m.r1 >= at + n) { m.r1 -= n; m.r2 -= n; } else if (m.r2 >= at + n) m.r2 -= n; });
  layout(); renderGrid();
}
function deleteCols(at, n) {
  pushUndo(); const s = CS();
  Object.keys(s.cells).forEach(k => { const p = k.split('_'), c = +p[1]; if (c >= at && c < at + n) { delete s.cells[k]; markDirtyKey(s.name, k); } });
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
  const ns = normSel();
  pushUndo();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = ensureCell(r, c);
    ct.s = internStyle(Object.assign({}, ct.s || {}, patch));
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
