/* ===========================================================================
 * 07-history.js —— 撤销/重做与剪贴板
 * ---------------------------------------------------------------------------
 *   - snapshot() / restore() 整簿快照序列化（下划线开头的临时字段不入快照）
 *   - pushUndo() 压栈；undo() / redo() 回退与恢复；updateUndoBtns() 按钮可用态
 *   - autoSaveHint() 保存提示
 *   - selSnapshot() / tsvOf() / copySel() / clearSel() / pasteClip() 复制剪切粘贴
 *   - goMove() 按方向移动活动格；selectAll() 全选
 *   - toggleAbsRefs() 引用方式切换提示
 *   - 名称框与编辑栏（#nameBox / #fxInput）的事件绑定
 * 依赖：03-model.js、04-render.js、06-interaction.js
 * =========================================================================== */
const undoStack = [], redoStack = [];
function snapshot() {
  return JSON.stringify({ sheets: sheets, cur: curSheet }, function (k, v) { return (k && k.charAt(0) === '_') ? undefined : v; });
}
function restore(str) {
  const o = JSON.parse(str);
  sheets = o.sheets; curSheet = o.cur;
  layout(); renderGrid(); renderSheetTabs(); updateUndoBtns();
}
function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
  updateUndoBtns(); autoSaveHint();
}
function undo() { if (!undoStack.length) { toast('没有可撤销的操作'); return; } redoStack.push(snapshot()); restore(undoStack.pop()); }
function redo() { if (!redoStack.length) { toast('没有可恢复的操作'); return; } undoStack.push(snapshot()); restore(redoStack.pop()); }
function updateUndoBtns() {
  const u = document.getElementById('btnUndoTop'), r = document.getElementById('btnRedoTop');
  u.classList.toggle('dis', !undoStack.length);
  r.classList.toggle('dis', !redoStack.length);
}
let saveTimer = null;
function autoSaveHint() {
  const dot = document.getElementById('dirtyDot');
  if (dot) dot.style.background = '#f0a92b';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (dot) dot.style.background = '#35b76a'; }, 900);
}
/* =======================================================================
   剪贴板
   ======================================================================= */
let clipData = null;
function selSnapshot() {
  const ns = normSel(), rows = [];
  for (let r = ns.r1; r <= ns.r2; r++) {
    const row = [];
    for (let c = ns.c1; c <= ns.c2; c++) {
      const ct = getCell(r, c);
      row.push(ct ? { v: ct.v, f: ct.f, s: ct.s ? Object.assign({}, ct.s) : null } : null);
    }
    rows.push(row);
  }
  return { rows: rows, r1: ns.r1, c1: ns.c1, r2: ns.r2, c2: ns.c2 };
}
function tsvOf(snap) {
  return snap.rows.map(row => row.map(x => x ? (x.f || (x.v === undefined ? '' : String(x.v))) : '').join('\t')).join('\n');
}
function copySel(cut) {
  const snap = selSnapshot();
  clipData = snap;
  const txt = tsvOf(snap);
  try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt); } catch (e) { }
  toast(cut ? '已剪切 ' + snap.rows.length + ' 行' : '已复制 ' + snap.rows.length + ' 行 × ' + (snap.c2 - snap.c1 + 1) + ' 列');
  if (cut) clearSel('content');
}
function clearSel(mode) {
  const ns = normSel();
  pushUndo();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = getCell(r, c);
    if (!ct) continue;
    if (mode === 'content' || mode === 'all') { ct.v = ''; ct.f = ''; ct.err = null; }
    if (mode === 'format' || mode === 'all') ct.s = null;
    if (mode === 'comment' || mode === 'all') ct.cmt = '';
    if (!ct.v && !ct.f && !ct.s && !ct.cmt) delete CS().cells[r + '_' + c];
  }
  recalcAll(); renderGrid();
}
function pasteClip() {
  function apply(snap) {
    pushUndo();
    const s = CS(), base = s.active;
    for (let i = 0; i < snap.rows.length; i++) for (let j = 0; j < snap.rows[i].length; j++) {
      const r = base.r + i, c = base.c + j;
      if (r >= MAXR || c >= MAXC) continue;
      const src = snap.rows[i][j];
      const t = ensureCell(r, c);
      if (src) {
        if (src.f) {
          let f = src.f;
          if (i || j) f = f.replace(/(\$?)([A-Z]{1,3})(\$?)([0-9]+)/g, function (all, d1, col, d2, row) {
            const nc = d1 ? col : colName(colIndex(col) + j);
            const nr = d2 ? row : (parseInt(row, 10) + i);
            return d1 + nc + d2 + nr;
          });
          t.f = f; t.v = src.v; t.s = src.s; computeCell(r, c);
        } else { t.f = ''; t.v = src.v; t.err = null; t.s = src.s; }
      } else { t.v = ''; t.f = ''; t.s = null; }
    }
    recalcAll(); renderGrid();
    toast('已粘贴');
  }
  if (clipData) apply(clipData);
  else if (navigator.clipboard && navigator.clipboard.readText) {
    navigator.clipboard.readText().then(txt => {
      if (!txt) { toast('剪贴板为空'); return; }
      const lines = txt.replace(/\r/g, '').split('\n');
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      apply({ rows: lines.map(l => l.split('\t').map(v => ({ v: v, f: '', s: null }))), r1: 0, c1: 0, r2: 0, c2: 0 });
    }).catch(() => toast('无法读取系统剪贴板'));
  } else toast('剪贴板为空');
}
/* =======================================================================
   键盘操作
   ======================================================================= */
function goMove(dr, dc, shift) {
  const s = CS();
  const r = clamp(s.active.r + dr, 0, MAXR - 1), c = clamp(s.active.c + dc, 0, MAXC - 1);
  if (shift) { s.sel.r2 = r; s.sel.c2 = c; s.active = { r: r, c: c }; ensureVisible(r, c); renderGrid(); }
  else activateCell(r, c, false);
}
function selectAll() { const s = CS(); s.sel = { r1: 0, c1: 0, r2: MAXR - 1, c2: MAXC - 1 }; s.active = { r: s.active.r, c: s.active.c }; renderGrid(); }
document.addEventListener('keydown', function (e) {
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;
  if (document.querySelector('.dlg')) return;
  const k = e.key;
  if (e.ctrlKey || e.metaKey) {
    const kk = k.toLowerCase();
    if (kk === 'c') { copySel(false); e.preventDefault(); }
    else if (kk === 'x') { copySel(true); e.preventDefault(); }
    else if (kk === 'v') { pasteClip(); e.preventDefault(); }
    else if (kk === 'z') { e.shiftKey ? redo() : undo(); e.preventDefault(); }
    else if (kk === 'y') { redo(); e.preventDefault(); }
    else if (kk === 'a') { selectAll(); e.preventDefault(); }
    else if (kk === 'b') { applyFormat({ b: 1 }); e.preventDefault(); }
    else if (kk === 'i') { applyFormat({ i: 1 }); e.preventDefault(); }
    else if (kk === 'u') { applyFormat({ u: 1 }); e.preventDefault(); }
    else if (kk === 'f') { e.stopPropagation(); document.getElementById('globalSearch').focus(); }
    else if (kk === 's') { toast('工作簿已保存'); autoSaveHint(); e.preventDefault(); }
    else if (kk === 'k') { openDialog('hyperlinkDlg'); e.preventDefault(); }
    else if (kk === '1') { openDialog('cellFormatDlg'); e.preventDefault(); }
    /* 填充快捷键（对齐 WPS）：Ctrl+D 向下填充、Ctrl+R 向右填充、Ctrl+E 智能填充 */
    else if (kk === 'd') { if (typeof fillCmd === 'function') fillCmd('down'); e.preventDefault(); }
    else if (kk === 'r') { if (typeof fillCmd === 'function') fillCmd('right'); e.preventDefault(); }
    else if (kk === 'e') { if (typeof flashFillRun === 'function') flashFillRun(); e.preventDefault(); }
    return;
  }
  if (e.altKey) return;
  switch (k) {
    case 'ArrowUp': goMove(-1, 0, e.shiftKey); e.preventDefault(); break;
    case 'ArrowDown': goMove(1, 0, e.shiftKey); e.preventDefault(); break;
    case 'ArrowLeft': goMove(0, -1, e.shiftKey); e.preventDefault(); break;
    case 'ArrowRight': goMove(0, 1, e.shiftKey); e.preventDefault(); break;
    case 'Enter': { const s = CS(); activateCell(clamp(s.active.r + (e.shiftKey ? -1 : 1), 0, MAXR - 1), s.active.c, false); e.preventDefault(); break; }
    case 'Tab': { const s = CS(); activateCell(s.active.r, clamp(s.active.c + (e.shiftKey ? -1 : 1), 0, MAXC - 1), false); e.preventDefault(); break; }
    case 'Delete':
    case 'BackSpace': clearSel('content'); e.preventDefault(); break;
    case 'F2': startEdit(); e.preventDefault(); break;
    case 'F4': toggleAbsRefs(); e.preventDefault(); break;
    case 'F5': { const s = CS(); activateCell(0, s.active.c, false); e.preventDefault(); break; }
    case 'Home': { const s = CS(); activateCell(e.ctrlKey ? 0 : s.active.r, 0, false); e.preventDefault(); break; }
    case 'End': { const s = CS(), last = MAXC - 1; if (e.ctrlKey) { activateCell(MAXR - 1, last, false); } else { activateCell(s.active.r, last, false); } e.preventDefault(); break; }
    case 'PageUp': { const s = CS(), step = Math.max(1, Math.floor(gscroll.clientHeight / ROW_H)); activateCell(clamp(s.active.r - step, 0, MAXR - 1), s.active.c, false); e.preventDefault(); break; }
    case 'PageDown': { const s = CS(), step = Math.max(1, Math.floor(gscroll.clientHeight / ROW_H)); activateCell(clamp(s.active.r + step, 0, MAXR - 1), s.active.c, false); e.preventDefault(); break; }
    case 'Escape': if (editing) cancelEdit(); hideMenus(); break;
    default:
      if (k.length === 1 && !e.ctrlKey && !e.metaKey) { startEdit(k); e.preventDefault(); }
  }
}, true);
function toggleAbsRefs() { toast('切换引用方式（相对/绝对）'); }
/* 名称框 & 编辑栏 */
const nameBox = document.getElementById('nameBox');
const fxInput = document.getElementById('fxInput');
nameBox.addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  const v = nameBox.value.trim();
  const m = /^([A-Za-z]{1,3})([0-9]+)(?::([A-Za-z]{1,3})([0-9]+))?$/.exec(v.replace(/\$/g, ''));
  if (!m) { toast('请输入有效地址，如 A1 或 A1:C5'); return; }
  const r1 = parseInt(m[2], 10) - 1, c1 = colIndex(m[1]);
  if (m[3]) { const r2 = parseInt(m[4], 10) - 1, c2 = colIndex(m[3]); CS().sel = { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) }; CS().active = { r: r1, c: c1 }; }
  else CS().sel = { r1: r1, c1: c1, r2: r1, c2: c1 }; CS().active = { r: r1, c: c1 };
  ensureVisible(r1, c1);
  renderGrid();
});
fxInput.addEventListener('keydown', function (e) {
  if (typeof fxHelpKey === 'function' && fxHelpKey(e)) return;
  if (e.key === 'Enter') {
    const s = CS();
    startEdit(fxInput.value); commitEdit(1, 0);
    fxBarDirty = false; syncFxBar(true);
  } else if (e.key === 'Escape') { fxBarDirty = false; fxInput.blur(); syncFxBar(true); }
});
fxInput.addEventListener('input', function () {
  if (editing) editing.box.value = fxInput.value;
  if (typeof fxHelpInput === 'function') fxHelpInput();
});
document.getElementById('fxBtn').addEventListener('click', function () { openDialog('insertFnDlg'); });
document.getElementById('nameBoxWrap').addEventListener('mousedown', function (e) { if (e.target.tagName !== 'INPUT') nameBox.focus(); });
