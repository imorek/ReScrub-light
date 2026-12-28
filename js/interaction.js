/* ===========================================================================
 * interaction.js —— 选区、填充与单元格编辑
 * ---------------------------------------------------------------------------
 * 鼠标与键盘在网格上的直接交互：
 *   - hitFromEvent(e) 命中测试；idxAt() 坐标转行列下标
 *   - setSel / selectCell / activateCell / ensureVisible 选区设置与滚动可见
 *   - selectCols / selectRows 整列整行选择
 *   - startResizeCol / startResizeRow 拖拽调整列宽行高（双击自适应）
 *   - drawFillPreview / doFill / shiftRef 填充柄拖拽填充（含公式相对引用调整）
 *   - startEdit / commitEdit / cancelEdit 单元格就地编辑
 * 注意：本文件定义 editing / dragMode / gcanvas 等交互状态，供其他模块引用。
 * 依赖：core.js、model.js、render.js、formula.js
 * =========================================================================== */
/* =======================================================================
   选区与鼠标交互
   ======================================================================= */
const gcanvas = document.getElementById('gcanvas');
let dragMode = null, editing = null, editOriginal = '';
let lastDotClick = 0;   /* 填充柄双击判定：同一位置两次按下间隔小于 420ms 视为双击自动填充 */
/* 双击进编辑的自检测状态：因为 mousedown 里会 preventDefault 并重建网格 DOM，
   浏览器不再派发 click / dblclick，所以双击必须自己按「同格 400ms 内两次按下」判定。
   见下方 gcanvas 的 mousedown 处理。 */
let lastGridClick = { t: 0, r: -1, c: -1 };
function idxAt(arr, pos, sizeFn, n) {
  let lo = 0, hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pos < arr[mid] + sizeFn(mid)) hi = mid; else lo = mid + 1;
  }
  return Math.min(n - 1, lo);
}
function hitFromEvent(e) {
  const rect = gcanvas.getBoundingClientRect();
  const s = CS();
  const x = clamp((e.clientX - rect.left) / uiScale, 0, gcanvas.clientWidth - 1);
  const y = clamp((e.clientY - rect.top) / uiScale, 0, gcanvas.clientHeight - 1);
  return { r: idxAt(s._ry, y, rh, MAXR), c: idxAt(s._cx, x, cw, MAXC) };
}
function setSel(r1, c1, r2, c2, activeR, activeC) {
  const s = CS();
  s.sel = { r1: r1, c1: c1, r2: r2 === undefined ? r1 : r2, c2: c2 === undefined ? c1 : c2 };
  s.active = { r: activeR === undefined ? r1 : activeR, c: activeC === undefined ? c1 : activeC };
  renderGrid();
}
function selectCell(r, c) { setSel(r, c, r, c, r, c); }
function activateCell(r, c, keepRange) {
  const s = CS();
  if (keepRange) { s.sel.r2 = r; s.sel.c2 = c; }
  else { s.sel = { r1: r, c1: c, r2: r, c2: c }; }
  s.active = { r: r, c: c };
  ensureVisible(r, c);
  renderGrid();
}
function ensureVisible(r, c) {
  const s = CS(), g = gscroll;
  const x1 = s._cx[c], x2 = x1 + cw(c), y1 = s._ry[r], y2 = y1 + rh(r);
  let offL = s.freeze.c > 0 && c >= s.freeze.c ? (s._cx[s.freeze.c] - s._cx[0]) : 0;
  let offT = s.freeze.r > 0 && r >= s.freeze.r ? (s._ry[s.freeze.r] - s._ry[0]) : 0;
  if (x1 < g.scrollLeft + offL) g.scrollLeft = Math.max(0, x1 - offL - 4);
  if (x2 > g.scrollLeft + g.clientWidth) g.scrollLeft = x2 - g.clientWidth + 4;
  if (y1 < g.scrollTop + offT) g.scrollTop = Math.max(0, y1 - offT - 4);
  if (y2 > g.scrollTop + g.clientHeight) g.scrollTop = y2 - g.clientHeight + 4;
}
gcanvas.addEventListener('mousedown', function (e) {
  if (e.button !== 0) return;
  fxBarDirty = false;   /* 点单元格即视为切格：编辑栏可以刷新为新单元格内容 */
  const dot = document.getElementById('fillDot');
  if (dot && (e.target === dot || (e.target.classList && e.target.classList.contains('filldot'))) && dot.contains(e.target)) {
    /* 填充柄：按下时记录时间，420ms 内的第二次按下按「双击自动填充」处理 */
    const nowDot = Date.now();
    const dblDot = (nowDot - lastDotClick < 420);
    lastDotClick = nowDot;
    if (editing) commitEdit();
    dragMode = { type: 'fill', dbl: dblDot };
    if (typeof fillHandleStart === 'function') fillHandleStart();
    e.preventDefault(); return;
  }
  const cell = e.target.closest ? e.target.closest('.cell') : null;
  if (!cell) return;
  const p = cell.getAttribute('data-rc').split('_');
  const r = +p[0], c = +p[1];
  /* 自行判定双击：浏览器在下面的 preventDefault + 重绘之后不会再派发 dblclick。
     同一单元格 400ms 内第二次按下即视为双击，进入就地编辑。 */
  const now = Date.now();
  const isDbl = (now - lastGridClick.t < 400) && lastGridClick.r === r && lastGridClick.c === c;
  lastGridClick = { t: now, r: r, c: c };
  if (editing) commitEdit();
  if (isDbl) { selectCell(r, c); startEdit(); e.preventDefault(); return; }
  const ns = normSel();
  if (e.shiftKey) { const s = CS(); s.sel.r2 = r; s.sel.c2 = c; s.active = { r: r, c: c }; renderGrid(); }
  else { CS().sel = { r1: r, c1: c, r2: r, c2: c }; CS().active = { r: r, c: c }; renderGrid(); }
  dragMode = { type: 'sel', r: r, c: c };
  e.preventDefault();
});
document.addEventListener('mousemove', function (e) {
  if (!dragMode) return;
  if (dragMode.type === 'sel') {
    const p = hitFromEvent(e);
    const s = CS();
    s.sel.r2 = p.r; s.sel.c2 = p.c;
    s.active = { r: dragMode.r, c: dragMode.c };
    renderGrid();
  } else if (dragMode.type === 'fill') {
    const p = hitFromEvent(e);
    drawFillPreview(p);
  } else if (dragMode.type === 'colsel') {
    const p = hitFromEvent(e);
    selectCols(dragMode.c, p.c);
  } else if (dragMode.type === 'rowsel') {
    const p = hitFromEvent(e);
    if (p.r >= MAXR - 1 && typeof ensureGridRows === 'function') ensureGridRows(p.r + 64, MAXC);
    selectRows(dragMode.r, p.r);
  }
});
function drawFillPreview(p) {
  const s = CS(), ns = normSel();
  const r1 = Math.min(ns.r1, p.r), r2 = Math.max(ns.r2, p.r);
  const c1 = Math.min(ns.c1, p.c), c2 = Math.max(ns.c2, p.c);
  $$('.fillfill', gcanvas).forEach(n => n.remove());
  const x1 = s._cx[c1] - s._cx[ns.c1], y1 = s._ry[r1] - s._ry[ns.r1];
  if (p.r >= ns.r2) {
    const f = el('div', 'fillfill');
    f.style.cssText = 'left:' + s._cx[ns.c1] + 'px;top:' + (s._ry[ns.r2] + rh(ns.r2)) + 'px;width:' + (s._cx[ns.c2] + cw(ns.c2) - s._cx[ns.c1]) + 'px;height:' + (s._ry[p.r] + rh(p.r) - s._ry[ns.r2] - rh(ns.r2)) + 'px;';
    gcanvas.appendChild(f);
  }
  if (p.r < ns.r1) {
    const f = el('div', 'fillfill');
    f.style.cssText = 'left:' + s._cx[ns.c1] + 'px;top:' + s._ry[p.r] + 'px;width:' + (s._cx[ns.c2] + cw(ns.c2) - s._cx[ns.c1]) + 'px;height:' + (s._ry[ns.r1] - s._ry[p.r]) + 'px;';
    gcanvas.appendChild(f);
  }
  if (p.c >= ns.c2) {
    const f = el('div', 'fillfill');
    f.style.cssText = 'left:' + (s._cx[ns.c2] + cw(ns.c2)) + 'px;top:' + s._ry[ns.r1] + 'px;width:' + (s._cx[p.c] + cw(p.c) - s._cx[ns.c2] - cw(ns.c2)) + 'px;height:' + (s._ry[ns.r2] + rh(ns.r2) - s._ry[ns.r1]) + 'px;';
    gcanvas.appendChild(f);
  }
  if (p.c < ns.c1) {
    const f = el('div', 'fillfill');
    f.style.cssText = 'left:' + s._cx[p.c] + 'px;top:' + s._ry[ns.r1] + 'px;width:' + (s._cx[ns.c1] - s._cx[p.c]) + 'px;height:' + (s._ry[ns.r2] + rh(ns.r2) - s._ry[ns.r1]) + 'px;';
    gcanvas.appendChild(f);
  }
}
document.addEventListener('mouseup', function (e) {
  if (!dragMode) return;
  if (dragMode.type === 'fill') {
    $$('.fillfill', gcanvas).forEach(n => n.remove());
    doFill(hitFromEvent(e), { dbl: dragMode.dbl, ctrl: e.ctrlKey });
  }
  dragMode = null;
});
function doFill(p, opt) {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return Promise.resolve(); }
  /* 交给 fill.js 的智能填充引擎（序列识别、公式平移、填充选项按钮）；
     该模块因故缺失时退回下方的基础复制逻辑。 */
  if (typeof fillHandleRelease === 'function') return fillHandleRelease(p, opt || {});
  const s = CS(), ns = normSel();
  pushUndo();
  const st = CS()._store;
  const cur = { v: '', f: '', s: null, cmt: '', err: null, link: '' };
  if (p.r > ns.r2) {
    const span = ns.r2 - ns.r1 + 1;
    for (let r = ns.r2 + 1; r <= p.r; r++) {
      for (let c = ns.c1; c <= ns.c2; c++) {
        /* S6.41：readFields / patchCell 都不物化 live（原实现 getCell+ensureCell 会物化整个填充范围） */
        st.readFields(ns.r1 + ((r - ns.r1) % span), c, cur); const src = cur;
        if (src.v !== '' || src.f !== '' || src.s !== null || src.cmt !== '') {
          st.patchCell(r, c, { v: src.v, f: src.f ? src.f.replace(/([A-Z]+)([0-9]+)/g, mk => shiftRef(mk, r - ns.r1 - ((r - ns.r1) % span))) : '', s: internStyle(src.s) });
          markDirtyKey(CS().name, r + '_' + c);   /* S6.41：显式登记脏键 */
        } else if (st.existsRC(r, c)) { st.patchCell(r, c, { v: '', f: '' }); markDirtyKey(CS().name, r + '_' + c); }
      }
    }
  } else if (p.r < ns.r1) {
    for (let r = p.r; r < ns.r1; r++) for (let c = ns.c1; c <= ns.c2; c++) {
      /* S6.41：不物化 live */
      st.readFields(ns.r1, c, cur); if (cur.v !== '' || cur.f !== '' || cur.s !== null || cur.cmt !== '') { st.patchCell(r, c, { v: cur.v, s: internStyle(cur.s) }, cur); markDirtyKey(CS().name, r + '_' + c); }
    }
  } else if (p.c > ns.c2) {
    for (let c = ns.c2 + 1; c <= p.c; c++) for (let r = ns.r1; r <= ns.r2; r++) {
      /* S6.41：不物化 live */
      st.readFields(r, ns.c1, cur); if (cur.v !== '' || cur.f !== '' || cur.s !== null || cur.cmt !== '') { st.patchCell(r, c, { v: cur.v, f: cur.f || '', s: internStyle(cur.s) }, cur); markDirtyKey(CS().name, r + '_' + c); }
    }
  } else if (p.c < ns.c1) {
    for (let c = p.c; c < ns.c1; c++) for (let r = ns.r1; r <= ns.r2; r++) {
      /* S6.41：不物化 live */
      const src = st.readFields(r, ns.c1);
      if (src.v !== '' || src.f !== '' || src.s !== null || src.cmt !== '') st.patchCell(r, c, { v: src.v, f: src.f || '', s: internStyle(src.s) });
    }
  }
  return rsRecalcThen(function () {
    renderGrid();
  });
}
function shiftRef(ref, d) {
  const m = /^([A-Z]*)([0-9]+)$/.exec(ref);
  if (!m) return ref;
  return m[1] + (parseInt(m[2], 10) + d);
}
/* 整列 / 整行选择 */
function selectCols(c1, c2) {
  const s = CS();
  s.sel = { r1: 0, c1: Math.min(c1, c2), r2: MAXR - 1, c2: Math.max(c1, c2) };
  s.active = { r: 0, c: c1 };
  renderGrid();
}
function selectRows(r1, r2) {
  const s = CS();
  s.sel = { r1: Math.min(r1, r2), c1: 0, r2: Math.max(r1, r2), c2: MAXC - 1 };
  s.active = { r: r1, c: 0 };
  renderGrid();
}
document.getElementById('colHeads').addEventListener('mousedown', function (e) {
  if (e.target.classList.contains('grip-x')) { startResizeCol(e, +e.target.getAttribute('data-col')); return; }
  const n = e.target.closest ? e.target.closest('.hcell') : null;
  if (!n) return;
  if (editing) commitEdit();
  const c = +n.getAttribute('data-col');
  selectCols(c, c);
  dragMode = { type: 'colsel', c: c };
  e.preventDefault();
});
document.getElementById('rowHeads').addEventListener('mousedown', function (e) {
  if (e.target.classList.contains('grip-y')) { startResizeRow(e, +e.target.getAttribute('data-row')); return; }
  const n = e.target.closest ? e.target.closest('.rhead') : null;
  if (!n) return;
  if (editing) commitEdit();
  const r = +n.getAttribute('data-row');
  if (r >= MAXR - 1 && typeof ensureGridRows === 'function') ensureGridRows(r + 64, MAXC);
  selectRows(r, r);
  dragMode = { type: 'rowsel', r: r };
  e.preventDefault();
});
function startResizeCol(e, c) {
  const s = CS();
  const startX = e.clientX, startW = s.cw[c] || COL_W;
  function mv(ev) {
    const w = Math.max(12, startW + (ev.clientX - startX) / (viewScale * uiScale));
    s.cw[c] = w; layout(); renderGrid();
  }
  function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); pushUndo(); }
  document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
}
function startResizeRow(e, r) {
  const s = CS();
  const startY = e.clientY, startH = s.rh[r] || ROW_H;
  function mv(ev) {
    const h = Math.max(8, startH + (ev.clientY - startY) / (viewScale * uiScale));
    s.rh[r] = h; layout(); renderGrid();
  }
  function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); pushUndo(); }
  document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
}
document.getElementById('corner').addEventListener('mousedown', function (e) {
  const s = CS();
  s.sel = { r1: 0, c1: 0, r2: MAXR - 1, c2: MAXC - 1 };
  s.active = { r: 0, c: 0 };
  renderGrid(); e.preventDefault();
});
/* ------------------------- 单元格编辑 ------------------------- */
function startEdit(initial) {
  const s = CS(), r = s.active.r, c = s.active.c;
  if (editing) return;
  const ct = getCell(r, c);
  editOriginal = ct ? ct.v : '';
  const box = document.createElement('textarea');
  box.className = 'editbox';
  box.value = initial !== undefined ? initial : (ct ? (ct.f || (ct.v === undefined ? '' : String(ct.v))) : '');
  const st = ct && ct.s ? ct.s : null;
  const w = cw(c), h = rh(r), sig = Math.max(11, 12.5 * viewScale);
  box.style.cssText = 'left:' + s._cx[c] + 'px;top:' + s._ry[r] + 'px;width:' + (w + 1) + 'px;height:' + (h + 1) + 'px;font-size:' + sig.toFixed(1) + 'px;' +
    ((st && st.al) ? 'text-align:' + st.al + ';justify-content:' + st.al + ';' : '') + (st ? cellCSS(st) : '');
  gcanvas.appendChild(box);
  editing = { r: r, c: c, box: box };
  box.focus();
  if (initial === undefined) box.setSelectionRange(box.value.length, box.value.length);
  box.addEventListener('keydown', function (e) {
    if (typeof fxHelpKey === 'function' && fxHelpKey(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitEdit(1, 0); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
    else if (e.key === 'Tab') { e.preventDefault(); commitEdit(0, e.shiftKey ? -1 : 1); }
    else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey) {
      e.preventDefault(); commitEdit(e.key === 'ArrowDown' ? 1 : -1, 0);
    }
donothing: ;
  });
  box.addEventListener('blur', function () { if (typeof fxHelpHide === 'function') fxHelpHide(); if (editing) commitEdit(0, 0); });
  box.addEventListener('input', function () { box.style.height = Math.max(h + 1, Math.min(120, box.scrollHeight + 2)) + 'px'; });
}
function commitEdit(dr, dc) {
  if (!editing) return;
  /* 忙碌期间**不提交、也不销毁编辑框**：下面的 setCellInput 会被闸门拒绝，
     若照原流程走下去，编辑框已被 remove()、用户输入的内容直接丢失，
     而数据其实没变（还顺带留下空撤销记录）。提前返回可让用户等操作结束后再次回车提交。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) {
    if (typeof toast === 'function') toast('正在处理，请稍候（编辑内容已保留，稍后再按回车）');
    return;
  }
  const { r, c, box } = editing;
  const val = box.value;
  editing = null;
  box.remove();
  const prev = editOriginal;
  if (String(val) !== String(prev)) {
    if (!rsUndoBegin()) return;
    setCellInput(r, c, val);   /* setCellInput 已做「该格 + 依赖闭包」的增量重算，无需再全量 recalcAll */
  }
  renderGrid();
  if (dr || dc) {
    if (r + dr >= MAXR && typeof ensureGridRows === 'function') ensureGridRows(r + dr + 1, c + dc + 1);
    activateCell(clamp(r + dr, 0, MAXR - 1), clamp(c + dc, 0, MAXC - 1), false);
  }
  syncFxBar();
  autoSaveHint();
}
function cancelEdit() {
  if (!editing) return;
  const box = editing.box;
  editing = null;
  box.remove();
  renderGrid();
}
gcanvas.addEventListener('dblclick', function (e) {
  const cell = e.target.closest ? e.target.closest('.cell') : null;
  if (!cell) return;
  const p = cell.getAttribute('data-rc').split('_');
  const r = +p[0], c = +p[1];
  selectCell(r, c);
  startEdit();
});
gcanvas.addEventListener('wheel', function (e) { if (editing) commitEdit(0, 0); }, { passive: true });
