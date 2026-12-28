/* ===========================================================================
 * actions.js —— 动作分发、缩放与自适应、常用格式辅助
 * ---------------------------------------------------------------------------
 *   - zoomTo(z) 设置网格显示比例（仅影响表格区域，等同 WPS 的显示比例）
 *   - 自适应缩放：ADAPT_BASE 基准尺寸 + applyAdaptiveScale() 按窗口换算整体缩放
 *     ADAPT_BASE / adaptMode / uiScale / SYS_CFG 等配置常量，applySysCfg() 应用系统设置
 *   - applyFontSize / decimalApply / numFmtApply / colorPatch / pickColorDialog 格式辅助
 *   - mergeSelection / unmergeSelection / autoSumAt 合并与自动求和
 *   - runAction(id, ctx) 统一动作入口：先匹配 zoom:/fnPick:/ts_/cs 前缀，再查 ACTIONS
 *   - labelOfAction(id) 由动作 id 反查菜单里的中文名（用于“不可用”提示）
 * 依赖：core.js、model.js、render.js、menu.js
 * =========================================================================== */
/* =======================================================================
   动作分发
   ======================================================================= */
function zoomTo(z) {
  viewScale = z / 100;
  document.getElementById('zoomRange').value = z;
  document.getElementById('zoomVal').textContent = z + '%';
  layout(); renderGrid();
}
/* =======================================================================
   自适应缩放：让整个界面随窗口尺寸自动适配，避免小窗口下被裁剪
   ======================================================================= */
const ADAPT_BASE = { w: 1366, h: 768 };   /* 界面基准设计尺寸 */
let adaptMode = 'shrink';                  /* shrink=仅缩小以适应 / full=完全自适应(可放大) / off=关闭 */
let uiScale = 1;                           /* 当前界面整体缩放系数 */
const SYS_CFG = {
  zoomMode: 'shrink',                      /* 自适应缩放策略 */
  gridlines: true, editbar: true, headings: true, statusbar: true, ribbon: true, tabs: true,
  defaultFont: '微软雅黑', defaultSize: '11',
  enterMove: 'down', wrapText: false, showZero: true, warnOverwrite: true,
  autoSave: false, autoSaveMin: 10, backupPath: 'C:\\Users\\WPS\\Backup',
  lang: '中文（简体）', startup: '开始页', anim: true,
  calcWorker: true                           /* 大范围计算交给后台线程（排序 / 大选区统计）；不可用自动回退主线程 */
};
function applyAdaptiveScale() {
  const wps = document.querySelector('.wps');
  if (!wps) return;
  if (adaptMode === 'off' || wps.classList.contains('win-float')) {
    wps.style.width = ''; wps.style.height = '';
    wps.style.transform = ''; wps.style.transformOrigin = '';
    uiScale = 1; return;
  }
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  let s = Math.min(vw / ADAPT_BASE.w, vh / ADAPT_BASE.h);
  if (adaptMode === 'shrink') s = Math.min(1, s);
  s = clamp(s, 0.5, 1.6);
  if (Math.abs(s - 1) < 0.012) s = 1;
  if (s === 1) {
    wps.style.width = ''; wps.style.height = '';
    wps.style.transform = ''; wps.style.transformOrigin = '';
  } else {
    wps.style.width = (vw / s) + 'px';
    wps.style.height = (vh / s) + 'px';
    wps.style.transformOrigin = 'top left';
    wps.style.transform = 'scale(' + s + ')';
  }
  uiScale = s;
}
function updateAdaptiveBadge() {
  const b = document.getElementById('adaptBtn');
  if (!b) return;
  b.classList.toggle('on', adaptMode !== 'off');
  b.textContent = adaptMode === 'off' ? '自适应' : ('自适应 ' + Math.round(uiScale * 100) + '%');
  b.title = '自适应缩放：随窗口大小自动调整显示比例（当前 ' + Math.round(uiScale * 100) + '%' + (adaptMode === 'off' ? '，已关闭' : '') + '）';
}
function refreshAdaptive() {
  applyAdaptiveScale();
  layout(); renderGrid();
  updateAdaptiveBadge();
}
function applySysCfg() {
  adaptMode = SYS_CFG.zoomMode;
  applyAdaptiveScale();
  const she = CS();
  if (she) { she.gridlines = SYS_CFG.gridlines; she.headingsOn = SYS_CFG.headings; }
  const fbar = document.querySelector('.fbar'); if (fbar) fbar.style.display = SYS_CFG.editbar ? 'flex' : 'none';
  const sbar = document.querySelector('.sbar'); if (sbar) sbar.style.display = SYS_CFG.statusbar ? 'flex' : 'none';
  const rb = document.querySelector('.rbwrap'); if (rb) rb.style.display = SYS_CFG.ribbon ? '' : 'none';
  const tb = document.querySelector('.tabbar'); if (tb) tb.style.display = SYS_CFG.tabs ? '' : 'none';
  /* 后台计算通道开关（calc-worker.js 在本段之前加载） */
  if (typeof CalcWorker !== 'undefined') CalcWorker.enabled = SYS_CFG.calcWorker;
  layout(); renderGrid();
  updateAdaptiveBadge();
  /* S6.58：自动保存设置的**唯一应用点**——任何改动 SYS_CFG.autoSave / autoSaveMin 的地方，
     都经此重新调度（幂等：关闭时停表，开启时按新间隔重排），消除「改完要刷新才生效」。 */
  if (typeof beAutoSaveSchedule === 'function') beAutoSaveSchedule();
}
function applyFontSize(delta) {
  const ns = normSel(), ct = getCell(ns.r1, ns.c1);
  let cur = ct && ct.s && ct.s.sz ? parseFloat(ct.s.sz) : 12;
  cur = clamp(cur + delta, 6, 72);
  const o = {}; o.sz = String(cur);
  applyFormat(o);
  toast('字号：' + cur);
}
function colorPatch(key, color) {
  const o = {}; o[key] = color; applyFormat(o);
  toast((key === 'col' ? '字体颜色' : '填充颜色') + '：' + color);
}
function numFmtApply(name) {
  const ns = normSel(), sh = CS(), store = sh._store; pushUndo();
  /* S6.19：同 applyFormat——直写列块，避免把整个选区物化成 live 活对象 */
  /* 同 applyFormat：按原样式缓存合并结果，避免逐格 internStyle */
  const merged = new Map();
  for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
    const oldS = store.readS(r, c);
    let s = merged.get(oldS);
    if (s === undefined) { s = internStyle(Object.assign({}, oldS || {}, { fmt: name })); merged.set(oldS, s); }
    store.setStyleBulk(r, c, s);
    markDirtyKey(sh.name, r + '_' + c);
  }
  renderGrid(); toast('数字格式：' + name);
}
function decimalApply(d) {
  const ns = normSel(), ct = getCell(ns.r1, ns.c1);
  let cur = ct && ct.s && ct.s.dp != null ? ct.s.dp : 2;
  cur = clamp(cur + d, 0, 30);
  const o = {}; o.dp = cur; o.fmt = ct && ct.s && ct.s.fmt ? ct.s.fmt : '数值';
  applyFormat(o); toast('小数位数：' + cur);
}
function mergeRect(r1, c1, r2, c2, center) {
  pushUndo();
  CS().merges = CS().merges.filter(m => !(m.r1 <= r2 && m.r2 >= r1 && m.c1 <= c2 && m.c2 >= c1));
  CS().merges.push({ r1: r1, c1: c1, r2: r2, c2: c2 });
  if (center) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
    if (r !== r1 || c !== c1) { delete CS().cells[r + '_' + c]; markDirtyKey(CS().name, r + '_' + c); }
  }
  if (center) ensureCell(r1, c1).s = internStyle(Object.assign({}, ensureCell(r1, c1).s || {}, { al: 'center', va: 'middle' }));
  renderGrid();
}
function mergeSelection(center) {
  const ns = normSel();
  if (ns.r1 === ns.r2 && ns.c1 === ns.c2) { toast('请选择两个及以上的单元格再合并'); return; }
  mergeRect(ns.r1, ns.c1, ns.r2, ns.c2, center);
  toast('已合并单元格');
}
/* 跨列居中：每行独立合并 c1..c2 并居中（每行一步撤销） */
function mergeAcrossSel() {
  const ns = normSel();
  if (ns.c1 === ns.c2) { toast('请选择两列及以上的区域再跨列居中'); return; }
  for (let r = ns.r1; r <= ns.r2; r++) mergeRect(r, ns.c1, r, ns.c2, true);
  renderGrid(); toast('已跨列居中');
}
/* 合并相同单元格：每行内连续相同值的单元格合并为一块 */
function mergeSameSel() {
  const ns = normSel();
  let n = 0;
  for (let r = ns.r1; r <= ns.r2; r++) {
    let c = ns.c1;
    while (c <= ns.c2) {
      const a = getCell(r, c) || {}, b = getCell(r, c + 1);
      const va = a.v !== undefined ? a.v : '', vb = b && b.v !== undefined ? b.v : '';
      if (va === vb && va !== '') {
        let e = c + 1;
        while (e <= ns.c2) {
          const t = getCell(r, e) || {};
          const tv = t.v !== undefined ? t.v : '';
          if (tv !== va) break;
          e++;
        }
        if (e - c >= 2) { mergeRect(r, c, r, e - 1, false); n++; }
        c = e;
      } else c++;
    }
  }
  renderGrid(); toast(n ? '已合并 ' + n + ' 组相同单元格' : '没有发现可合并的相同单元格');
}
function unmergeSelection() {
  const ns = normSel(); pushUndo();
  CS().merges = CS().merges.filter(m => !(m.r1 <= ns.r2 && m.r2 >= ns.r1 && m.c1 <= ns.c2 && m.c2 >= ns.c1));
  renderGrid(); toast('已取消合并');
}
function autoSumAt(kind) {
  const ns = normSel(), s = CS();
  if (ns.c1 === ns.c2 && ns.r1 === ns.r2) { toast('请先选择需要求和的数据区域'); return; }
  const r = ns.r2 + 1, c = ns.c1;
  const fns = { sum: 'SUM', avg: 'AVERAGE', cnt: 'COUNT', max: 'MAX', min: 'MIN' };
  const f = '=' + fns[kind] + '(' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2) + ')';
  if (!rsUndoBegin()) return;
  setCellInput(r, c, f);
  activateCell(r, c, false);
  renderGrid(); toast('已插入 ' + fns[kind] + ' 函数');
}
function pickColorDialog(key) {
  const colors = ['#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8', '#3f48cc', '#a349a4', '#ffffff', '#c3c3c3'];
  const mask = el('div', 'mask');
  const dlg = el('div', 'dlg');
  dlg.style.width = '360px';
  dlg.innerHTML = '<div class="dlg-h">选择' + (key === 'col' ? '字体' : '填充') + '颜色<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b"><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:8px">' +
    colors.map(c => '<button class="cchip" data-c="' + c + '" style="height:34px;border-radius:6px;border:1px solid #d7dde5;background:' + c + '"></button>').join('') +
    '</div><div class="frow" style="margin-top:14px"><label>自定义颜色</label><input class="inp" id="customColor" value="#' + (key === 'col' ? 'c00000' : 'fff2cc') + '"></div>' +
    '<div class="hint">标准色板与自定义十六进制颜色均可用。</div></div>' +
    '<div class="dlg-f"><button class="btn">取消</button><button class="btn pri">确定</button></div>';
  mask.appendChild(dlg); document.body.appendChild(mask);
  dlg.querySelector('.x').onclick = () => mask.remove();
  dlg.querySelectorAll('.cchip').forEach(b => b.onclick = () => { colorPatch(key, b.getAttribute('data-c')); mask.remove(); });
  const foot = dlg.querySelector('.dlg-f');
  foot.children[0].onclick = () => mask.remove();
  foot.children[1].onclick = () => {
    const v = dlg.querySelector('#customColor').value.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(v)) { colorPatch(key, v); mask.remove(); } else toast('请输入有效的颜色值');
  };
}
/* ------------------------- 主分发 ------------------------- */
function runAction(id, ctx) {
  if (!id) return;
  if (id.indexOf('zoom:') === 0) { zoomTo(+id.slice(5)); return; }
  if (id.indexOf('fnPick:') === 0) { pickFunctionCategory(id.slice(7)); return; }
  if (id.indexOf('ts_') === 0) { applyTableStyle(id.slice(3)); return; }
  if (id.indexOf('cs') === 0 && /^cs[A-Z]/.test(id)) { applyCellStyle(id); return; }
  const f = ACTIONS[id];
  if (f) { f(ctx || {}); return; }
  /* S3：能力表单一事实源——占位/不支持给诚实文案，未登记的才报「不可用」 */
  const cap = typeof CAPABILITIES !== 'undefined' ? CAPABILITIES[id] : null;
  if (cap) { toast(cap.note); return; }
  toast('「' + labelOfAction(id) + '」：该命令在当前演示工作簿中不可用');
}
function labelOfAction(id) {
  for (const k in MENUS) {
    const items = resolveMenu(k);
    for (let i = 0; i < items.length; i++) if (items[i].act === id) return items[i].label;
  }
  return id;
}
