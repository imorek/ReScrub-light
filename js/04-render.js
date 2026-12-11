/* ===========================================================================
 * 04-render.js —— 网格渲染与视图同步
 * ---------------------------------------------------------------------------
 * 把数据模型画到页面上，并处理与滚动 / 缩放 / 状态栏的同步：
 *   - $id() 取元素快捷方法；scheduleRender() 合并重绘请求
 *   - visCols() / visRows() 计算当前可视行列范围
 *   - fmtValue(v, style) 按数字格式把值转成显示文本；cellCSS(style) 生成单元格内联样式
 *   - renderGrid() 网格主体渲染；renderHeads() / syncHeads() 行列标题与滚动同步
 *   - renderSelection() 选区、活动单元格、填充柄绘制
 *   - updateStatusStat() 状态栏统计（求和/平均/计数/最值）
 *   - syncFxBar() 编辑栏同步；scroll / resize 监听
 * 依赖：01-core.js、03-model.js
 * =========================================================================== */
/* ------------------------- 渲染 ------------------------- */
const gscroll = $id('gscroll');
function $id(x) { return document.getElementById(x); }
let rafPending = false;
function scheduleRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; renderGrid(); });
}
function firstIdx(arr, v, n) {
  for (let i = 0; i < n; i++) if (arr[i] + (arr[i + 1] !== undefined ? arr[i + 1] - arr[i] : v) > v) return i;
  return 0;
}
function visCols() {
  const s = CS(), g = gscroll, sl = g.scrollLeft, w = g.clientWidth;
  const cx = s._cx;
  let c0 = 0;
  for (let c = 0; c < MAXC; c++) { if (cx[c] + cw(c) > sl) { c0 = c; break; } }
  let c1 = MAXC - 1;
  for (let c = c0; c < MAXC; c++) { if (cx[c] > sl + w) { c1 = c - 1; break; } }
  return [Math.max(0, c0 - 1), Math.min(MAXC - 1, c1 + 1)];
}
function visRows() {
  const s = CS(), g = gscroll, st = g.scrollTop, h = g.clientHeight;
  const ry = s._ry;
  let r0 = 0;
  for (let r = 0; r < MAXR; r++) { if (ry[r] + rh(r) > st) { r0 = r; break; } }
  let r1 = MAXR - 1;
  for (let r = r0; r < MAXR; r++) { if (ry[r] > st + h) { r1 = r - 1; break; } }
  return [Math.max(0, r0 - 1), Math.min(MAXR - 1, r1 + 1)];
}
/* 数字格式化成显示文本 */
function fmtValue(v, st) {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'string') {
    const n = v.trim() === '' ? NaN : Number(v);
    if (!isNaN(n) && v.trim() !== '' && /^-?\d+(\.\d+)?$/.test(v.trim())) {
      const f = st && st.fmt ? st.fmt : '';
      if (f === '百分比') return (n * 100).toFixed(2).replace(/\.?0+$/, '') + '%';
      if (f === '货币' || f === '会计专用') return '￥' + n.toFixed(2);
      if (f === '千位分隔' || f === '数值') return n.toLocaleString('zh-CN', { maximumFractionDigits: (st && st.dp != null ? st.dp : 2) });
      if (f === '科学记数') return n.toExponential(4);
      if (f === '分数') return n.toFixed(0) + '/1';
      if (f === '文本') return v;
      const dp = st && st.dp != null ? st.dp : null;
      if (dp != null) return n.toFixed(dp);
      return v;
    }
    return v;
  }
  if (typeof v === 'number') {
    const stt = st || {};
    if (stt.fmt === '百分比') return (v * 100).toFixed(2).replace(/\.?0+$/, '') + '%';
    if (stt.fmt === '货币' || stt.fmt === '会计专用') return '￥' + v.toFixed(stt.dp != null ? stt.dp : 2);
    if (stt.fmt === '短日期') { const d = new Date(Math.round((v - 25569) * 86400000)); return isNaN(d) ? v : d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
    if (stt.fmt === '时间') { const t = v * 24; const hh = Math.floor(t), mm = Math.round((t - hh) * 60); return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm + ':00'; }
    if (stt.dp != null) return v.toFixed(stt.dp);
    return String(v);
  }
  return String(v);
}
function cellCSS(st) {
  if (!st) return '';
  let css = '';
  if (st.ff) css += 'font-family:"' + st.ff + '",inherit;';
  if (st.sz) css += 'font-size:' + (parseFloat(st.sz) * viewScale * 0.92).toFixed(1) + 'px;';
  if (st.b) css += 'font-weight:700;';
  if (st.i) css += 'font-style:italic;';
  if (st.u) css += 'text-decoration:underline;';
  if (st.st) css += 'text-decoration:line-through;';
  if (st.u && st.st) css = css.replace('text-decoration:underline;', 'text-decoration:underline line-through;');
  if (st.col) css += 'color:' + st.col + ';';
  if (st.bg) css += 'background:' + st.bg + ';';
  return css;
}
function renderGrid() {
  const s = CS(), g = gscroll, cv = $id('gcanvas');
  if (!s._cx) layout();
  cv.style.width = s._tw + 'px';
  cv.style.height = s._th + 'px';
  const [c0, c1] = visCols(), [r0, r1] = visRows();
  let ht = '';
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const m = mergeAt(r, c);
      if (m && (m.r1 !== r || m.c1 !== c)) continue;
      const w = m ? (s._cx[m.c2] + cw(m.c2) - s._cx[m.c1]) : cw(c);
      const h = m ? (s._ry[m.r2] + rh(m.r2) - s._ry[m.r1]) : rh(r);
      const ct = s.cells[r + '_' + c];
      const st = ct && ct.s ? ct.s : null;
      const raw = ct ? ct.v : '';
      const disp = ct && ct.err ? ct.err : fmtValue(raw, st);
      const isNum = disp !== '' && /^-?[\d￥%,.:]/.test(disp) && typeof raw !== 'object';
      let cls = 'cell' + (isNum ? ' num' : '');
      if (st && st.al === 'center') cls += ' ctr';
      if (st && st.al === 'right') cls += ' num';
      if (st && st.al === 'left') cls = 'cell';
      if (ct && ct.err) cls += ' err';
      const align = st && st.al ? ' style="' + 'justify-content:' + (st.al === 'center' ? 'center' : st.al === 'right' ? 'flex-end' : 'flex-start') + ';' + cellCSS(st) + '"'
        : (st ? ' style="' + cellCSS(st) + '"' : '');
      ht += '<div class="' + cls + '" data-rc="' + r + '_' + c + '" style="left:' + s._cx[c] + 'px;top:' + s._ry[r] + 'px;width:' +
        w + 'px;height:' + h + 'px;' + (st ? cellCSS(st) : '') + (st && st.al ? 'justify-content:' + (st.al === 'center' ? 'center' : st.al === 'right' ? 'flex-end' : 'flex-start') + ';' : '') +
        (!s.gridlines ? 'border-color:transparent;' : '') + '">' +
        '<span class="txt">' + (disp === '' ? '' : esc(disp)) + '</span>' +
        (ct && ct.cmt ? '<span class="cmt-dot"></span>' : '') + '</div>';
    }
  }
  /* 单元格写入独立的 #gridLayer 图层：这样重绘不会波及同层的编辑框 editbox 与选区覆盖层，
     正在编辑的单元格（含公式输入与鼠标拾取引用）在重绘后依然保留。 */
  let layer = $id('gridLayer');
  if (!layer || layer.parentNode !== cv) {
    layer = el('div', 'gridlayer');
    layer.id = 'gridLayer';
    cv.insertBefore(layer, cv.firstChild);
  }
  layer.innerHTML = ht;
  /* 条件格式：网格画完后由 js/18-conditional.js 的 condPaint 逐格套用命中的规则样式 */
  if (typeof condPaint === 'function') condPaint(c0, c1, r0, r1);
  renderHeads(c0, c1, r0, r1);
  renderSelection();
}
function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function renderHeads(c0, c1, r0, r1) {
  const s = CS(), g = gscroll;
  const ch = $id('colHeads'), rheads = $id('rowHeads');
  const ns = normSel();
  let h = '';
  for (let c = c0; c <= c1; c++) {
    const hot = c >= ns.c1 && c <= ns.c2;
    h += '<div class="hcell' + (hot ? ' hl' : '') + '" data-col="' + c + '" style="left:' + s._cx[c] + 'px;width:' + cw(c) + 'px;height:' + HEAD_H + 'px">' +
      colName(c) + '<div class="grip-x" data-grip="x" data-col="' + c + '"></div></div>';
  }
  ch.innerHTML = h;
  let v = '';
  for (let r = r0; r <= r1; r++) {
    const hot = r >= ns.r1 && r <= ns.r2;
    v += '<div class="rhead' + (hot ? ' hl' : '') + '" data-row="' + r + '" style="top:' + s._ry[r] + 'px;height:' + rh(r) + 'px">' +
      (r + 1) + '<div class="grip-y" data-grip="y" data-row="' + r + '"></div></div>';
  }
  rheads.innerHTML = v;
  syncHeads();
}
function syncHeads() {
  const g = gscroll, ch = $id('colHeads'), rh2 = $id('rowHeads');
  ch.scrollLeft = 0;
  rh2.scrollTop = 0;
  $$('.hcell', ch).forEach(n => { n.style.transform = 'translateX(' + (-g.scrollLeft) + 'px)'; });
  $$('.rhead', rh2).forEach(n => { n.style.transform = 'translateY(' + (-g.scrollTop) + 'px)'; });
}
/* 选区绘制 */
function renderSelection() {
  const s = CS(), cv = $id('gcanvas'), ns = normSel();
  $$('.selrect,.actrect', cv).forEach(n => n.remove());
  const x1 = s._cx[ns.c1], y1 = s._ry[ns.r1];
  const x2 = s._cx[ns.c2] + cw(ns.c2), y2 = s._ry[ns.r2] + rh(ns.r2);
  const r = el('div', 'selrect');
  r.style.cssText = 'left:' + x1 + 'px;top:' + y1 + 'px;width:' + (x2 - x1) + 'px;height:' + (y2 - y1) + 'px;';
  cv.appendChild(r);
  const a = el('div', 'actrect');
  const ar = s.active.r, ac = s.active.c;
  a.style.cssText = 'left:' + s._cx[ac] + 'px;top:' + s._ry[ar] + 'px;width:' + cw(ac) + 'px;height:' + rh(ar) + 'px;';
  cv.appendChild(a);
  /* 冻结分隔线 */
  $$('.fzline', cv).forEach(n => n.remove());
  if (s.freeze.r > 0 || s.freeze.c > 0) {
    if (s.freeze.r > 0) { const ln = el('div', 'fzline'); ln.style.cssText = 'position:absolute;left:0;right:0;top:' + (s._ry[s.freeze.r]) + 'px;height:2px;background:#8aa0bb;z-index:8;'; cv.appendChild(ln); }
    if (s.freeze.c > 0) { const ln = el('div', 'fzline'); ln.style.cssText = 'position:absolute;top:0;bottom:0;left:' + (s._cx[s.freeze.c]) + 'px;width:2px;background:#8aa0bb;z-index:8;'; cv.appendChild(ln); }
  }
  /* 填充柄 */
  $$('.filldot', cv).forEach(n => n.remove());
  const d = el('div', 'filldot');
  d.style.cssText = 'left:' + (x2 - 4) + 'px;top:' + (y2 - 4) + 'px;';
  d.id = 'fillDot';
  cv.appendChild(d);
  updateStatusStat();
  syncFxBar();
}
/* 状态栏统计 */
function colValues(ns) {
  const out = [];
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = getCell(r, c);
    if (!ct || ct.v === '') continue;
    const num = typeof ct.v === 'number' ? ct.v : (String(ct.v).trim() !== '' && !isNaN(Number(ct.v)) ? Number(ct.v) : null);
    if (num != null) out.push(num);
  }
  return out;
}
function colTexts(ns) {
  let n = 0;
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const ct = getCell(r, c);
    if (ct && ct.v !== '') n++;
  }
  return n;
}
function updateStatusStat() {
  const ns = normSel(), st = $id('statInfo');
  const nums = colValues(ns), cnt = colTexts(ns);
  if (cnt <= 1) { st.innerHTML = '<span>就绪</span>'; return; }
  let s = '<span>平均值: <b>' + (nums.length ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2) : '0') + '</b></span>' +
    '<span>计数: <b>' + nums.length + '</b></span>' +
    '<span>数值计数: <b>' + nums.length + '</b></span>' +
    '<span>最小值: <b>' + (nums.length ? Math.min.apply(null, nums) : '0') + '</b></span>' +
    '<span>最大值: <b>' + (nums.length ? Math.max.apply(null, nums) : '0') + '</b></span>' +
    '<span>求和: <b>' + nums.reduce((a, b) => a + b, 0).toFixed(2) + '</b></span>';
  st.innerHTML = s;
}
/* 公式栏同步 */
function syncFxBar(force) {
  const ns = normSel(), s = CS();
  $id('nameBox').value = (ns.r1 === ns.r2 && ns.c1 === ns.c2) ? refOf(ns.r1, ns.c1) : refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2);
  /* 重绘时别覆盖正在输入的内容，但要保证「提交后 / 点格切换后」编辑栏与单元格一致：
     · 单元格内就地编辑（editing.box 是焦点）——始终跳过；
     · 编辑栏聚焦且用户已改动内容（fxBarDirty）——跳过；
     其余情况照常同步，这样刚回车提交、或点另一个格时，编辑栏会刷新成对应内容。 */
  if (!force) {
    const ae = document.activeElement;
    const inCell = !!(typeof editing !== 'undefined' && editing && ae === editing.box);
    const dirtyBar = (typeof fxBarDirty !== 'undefined' && fxBarDirty);
    if (inCell || (typeof fxEditingBar === 'function' && fxEditingBar() && dirtyBar)) return;
  }
  const ct = getCell(s.active.r, s.active.c);
  $id('fxInput').value = ct ? (ct.f || (ct.v === '' ? '' : String(ct.v))) : '';
}
/* 滚动同步 */
gscroll.addEventListener('scroll', () => {
  syncHeads();
  renderGrid();
}, { passive: true });
window.addEventListener('resize', () => { refreshAdaptive(); });
/* 初始化 */
sheets.push(mkSheet('Sheet1'), mkSheet('Sheet2'), mkSheet('Sheet3'));
layout();
