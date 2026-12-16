/* ===========================================================================
 * core.js —— 基础工具与图标库
 * ---------------------------------------------------------------------------
 * 本文件是整个界面的最底层依赖，必须最先加载。包含两部分：
 *   1. 通用工具函数：$ / $$ / el / toast / clamp
 *      - $  按选择器取单个元素
 *      - $$ 按选择器取元素数组（真正数组，可 forEach）
 *      - el 创建元素（tag, className, innerHTML）
 *      - toast(msg) 屏幕下方气泡提示
 *      - clamp(v, min, max) 数值区间收敛
 *   2. SVG 图标库 I 以及图标生成函数 ico(name, size, cls)
 *      - I[name] 中存放每个图标的 <svg> 内部路径；新增图标只需往 I 中加键值
 * 对外提供：$、$$、el、toast、clamp、I、ico
 * 依赖：无
 * =========================================================================== */
'use strict';
/* ------------------------- 通用小工具 ------------------------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
const el = (tag, cls, html) => { const d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; };
/* 提示气泡；同时把内容记入运行日志（含失败/错误字样时记为「警告」级） */
const TOAST_BAD = /失败|错误|出错|异常|无法|不能|不支持|无效|未安装|检测不到|未检测到|缺少|拒绝|超时/;
function toast(msg) {
  if (window.RSLog && window.RSLog.log) {
    const s = String(msg == null ? '' : msg);
    window.RSLog.log(TOAST_BAD.test(s) ? 'warn' : 'info', '提示', s);
  }
  const t = el('div', 'toast', msg);
  document.body.appendChild(t);
  setTimeout(() => { t.style.transition = 'opacity .25s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 260); }, 1600);
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/* ------------------------- 图标库 ------------------------- */
const I = {
  save:'<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M8 4v5h7V4"/><rect x="10" y="13" width="5" height="5" rx=".5"/>',
  undo:'<path d="M9 8H15a5 5 0 010 10H9"/><path d="M9 8l3-3M9 8l3 3"/>',
  redo:'<path d="M15 8H9a5 5 0 000 10h6"/><path d="M15 8l-3-3M15 8l-3 3"/>',
  share:'<circle cx="6" cy="12" r="2.4"/><circle cx="17.5" cy="6" r="2.4"/><circle cx="17.5" cy="18" r="2.4"/><path d="M8.2 10.9l7-3.6M8.2 13.1l7 3.6"/>',
  gear:'<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M4.7 8l1.9 1.1M17.4 14.9l1.9 1.1M4.7 16l1.9-1.1M17.4 9.1l1.9-1.1"/>',
  help:'<circle cx="12" cy="12" r="8.4"/><path d="M9.6 9.6a2.5 2.5 0 014.7 1c0 1.6-2.4 2-2.4 3.5"/><path d="M12 17.2h.01"/>',
  user:'<circle cx="12" cy="8" r="3.4"/><path d="M5.2 19.6a7 7 0 0113.6 0"/>',
  close:'<path d="M6 6l12 12M18 6l-12 12"/>',
  min:'<path d="M6 12h12"/>',
  max:'<rect x="6" y="6" width="12" height="12" rx="1"/>',
  caret:'<path d="M7 10l5 5 5-5"/>',
  caretUp:'<path d="M7 14l5-5 5 5"/>',
  arrow_r:'<path d="M5 12h13M13 7l5 5-5 5"/>',
  arrow_l:'<path d="M19 12H6M11 7l-5 5 5 5"/>',
  arrow_d:'<path d="M12 5v13M7 13l5 5 5-5"/>',
  check:'<path d="M5 12.5l4.5 4.5L19 7"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  minus:'<path d="M5 12h14"/>',
  paste:'<rect x="6.5" y="5" width="11" height="15.5" rx="1.5"/><rect x="9" y="2.6" width="6" height="3.6" rx="1"/><path d="M9.6 11h4.8M9.6 15h4.8"/>',
  cut:'<circle cx="7" cy="18" r="2.4"/><circle cx="17" cy="18" r="2.4"/><path d="M9 16.2L17 4M15 16.2L7 4"/>',
  copy:'<rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M6 15.5V6.5A1.5 1.5 0 017.5 5h8.5"/>',
  brush:'<rect x="3.6" y="4" width="12" height="4.6" rx="1"/><path d="M15.6 6.3h3.4v2.6a1.6 1.6 0 01-1.6 1.6H11v2.5"/><rect x="9" y="13" width="4.4" height="8" rx="1"/>',
  font:'<path d="M4.6 19.4l5.6-14.4 5.6 14.4M6.6 15.2h7.2"/>',
  fontUp:'<path d="M3 20l4.3-12.4 4.3 12.4M4.3 16.6h6.1"/><path d="M19.5 15V7M17 9.5l2.5-2.5 2.5 2.5"/>',
  fontDown:'<path d="M3 20l4.3-12.4 4.3 12.4M4.3 16.6h6.1"/><path d="M19.5 7v8M17 12.5l2.5 2.5 2.5-2.5"/>',
  bold:'<path d="M8 5h4.2a3.1 3.1 0 010 6.2H8z"/><path d="M8 11.2h5.1a3.4 3.4 0 010 6.8H8z"/>',
  italic:'<path d="M14.5 5h-5M13.6 5L10.4 19M11.5 19H6.6"/>',
  underline:'<path d="M7 4.4v6.6a5 5 0 0010 0V4.4"/><path d="M4.4 20h15.2"/>',
  strike:'<path d="M15.5 7.5a4 4 0 00-3.4-1.5c-1.8 0-3.2.9-3.2 2.4"/><path d="M8.5 16c.5 1.2 1.9 2 3.6 2 1.9 0 3.4-.9 3.4-2.5"/><path d="M4 12h16"/>',
  fontColor:'<path d="M5.4 16.4l5-12 5 12M6.9 12.9h7"/><rect x="4.2" y="18.6" width="15.6" height="3.2" rx="1"/>',
  fillColor:'<path d="M4.4 12.2l7.4-7.6 6.2 6.4-7.4 7.4z"/><path d="M19 12.6v3.4a1.8 1.8 0 01-3.6 0"/><rect x="3.6" y="20" width="16.8" height="2.6" rx=".8"/>',
  pinyin:'<rect x="4" y="6" width="16" height="4.6" rx="1"/><rect x="4" y="13.4" width="16" height="6.6" rx="1"/><path d="M8 10.6v2.8M16 10.6v2.8"/>',
  alignL:'<path d="M4 6.4h16M4 10.4h9.6M4 14.4h16M4 18.4h9.6"/>',
  alignC:'<path d="M4 6.4h16M7.2 10.4h9.6M4 14.4h16M7.2 18.4h9.6"/>',
  alignR:'<path d="M4 6.4h16M10.4 10.4h9.6M4 14.4h16M10.4 18.4h9.6"/>',
  alignT:'<path d="M6 4.6v14.8M10 4.6v9.4M14 4.6v14.8M18 4.6v9.4"/>',
  alignM:'<path d="M6 4.6v14.8M10 7.3v9.4M14 4.6v14.8M18 7.3v9.4"/>',
  alignB:'<path d="M6 4.6v14.8M10 10v9.4M14 4.6v14.8M18 10v9.4"/>',
  wrap:'<path d="M4 6.5h16M4 11h10.5a3 3 0 010 6H9"/><path d="M11.4 14.4L9 17l2.4 2.6"/>',
  merge:'<rect x="3.4" y="8" width="17.2" height="8" rx="1.4"/><path d="M8.4 12h2.6M13 12h2.6M9.6 9.6L7 12l2.6 2.4M14.4 9.6L17 12l-2.6 2.4"/>',
  mergeOff:'<rect x="3.4" y="8" width="7" height="8" rx="1.2"/><rect x="13.6" y="8" width="7" height="8" rx="1.2"/><path d="M10.4 12h3.2M9 9.7l-2 2.3 2 2.3M15 9.7l2 2.3-2 2.3"/>',
  crossMerge:'<rect x="3.4" y="8" width="17.2" height="8" rx="1.4"/><path d="M12 8v8"/>',
  currency:'<path d="M7 5.2l5 6.8 5-6.8M12 12v7M8 13h8M8 16h8"/>',
  percent:'<path d="M5.5 18.5L18.5 5.5"/><circle cx="7.6" cy="7.6" r="2.4"/><circle cx="16.4" cy="16.4" r="2.4"/>',
  comma:'<path d="M5.4 8.6h4.2M12.6 8.6h1.4M5.4 13.6h4.2M12.6 13.6h1.4M5.4 18.6h4.2M12.6 18.6h1.4" opacity=".85"/><path d="M9.6 8.6h1.6M9.6 13.6h1.6M9.6 18.6h1.6"/>',
  incDot:'<circle cx="6" cy="12" r="2.4"/><path d="M11 12h8M15 8v8"/>',
  decDot:'<circle cx="6" cy="12" r="2.4"/><path d="M11 12h8"/>',
  numFmt:'<path d="M4.6 9.4h4.6M12.4 9.4h3.4M4.6 14.6h4.6M12.4 14.6h3.4"/><path d="M9.2 9.4l-.8 5.2"/>',
  date:'<rect x="4" y="5.4" width="16" height="14.6" rx="1.4"/><path d="M4 10h16M8.6 3.4v3.4M15.4 3.4v3.4"/><path d="M8 13.4h2.4M13.6 13.4h2.4M8 16.6h2.4M13.6 16.6h2.4"/>',
  condFmt:'<rect x="3.6" y="6.4" width="16.8" height="11.2" rx="1.4"/><path d="M3.6 10h16.8M3.6 14.2h16.8M9.2 6.4v11.2M14.8 6.4v11.2"/><rect x="9.2" y="14.2" width="5.6" height="3.4"/>',
  tblStyle:'<rect x="3.6" y="6" width="16.8" height="12" rx="1.2"/><path d="M3.6 10h16.8M3.6 14h16.8M9.2 6v12M14.8 6v12"/><rect x="3.6" y="6" width="5.6" height="4"/><rect x="14.8" y="10" width="5.6" height="4"/>',
  cellStyle:'<rect x="3.6" y="6.6" width="11.4" height="11.4" rx="1.2"/><path d="M3.6 10.8h11.4"/><path d="M18 9l1 2.1 2.3.3-1.7 1.6.4 2.3-2-1.1-2 1.1.4-2.3L15 11.4l2.3-.3z"/>',
  insCell:'<rect x="3.6" y="6" width="16.8" height="12" rx="1.2"/><path d="M3.6 12h16.8M9.2 6v12M14.8 6v12" opacity=".5"/><path d="M12 14.6v-5.2M9.6 12h4.8"/>',
  delCell:'<rect x="3.6" y="6" width="16.8" height="12" rx="1.2"/><path d="M3.6 12h16.8M9.2 6v12M14.8 6v12" opacity=".5"/><path d="M9.6 12h4.8"/>',
  cellFmt:'<rect x="3.6" y="6" width="13.4" height="12" rx="1.2"/><path d="M3.6 11h13.4M9.4 6v12"/><circle cx="18.6" cy="16" r="2.6"/><path d="M18.6 12v-1M18.6 20v1M14.6 16h-1M22.6 16h1"/>',
  fill:'<rect x="4" y="7" width="8.6" height="8.6" rx="1.2"/><path d="M8.3 15.6v5M6 18.2l2.3 2.4 2.3-2.4"/><path d="M15 8.6h5M15 12h5M15 15.4h3">',
  clear:'<path d="M8 18.4l-3.4-3.4 8-8a1.6 1.6 0 012.2 0l3.2 3.2a1.6 1.6 0 010 2.2z"/><path d="M4 20.6h16.4"/>',
  sort:'<path d="M4 6.4h7M4 11.4h5M4 16.4h3.6"/><path d="M17 5v14M13.6 15.4L17 19l3.4-3.6"/>',
  sortUp:'<path d="M4 6.4h8M4 12h6M4 17.6h4"/><path d="M19 19V6M15.4 9.6L19 5.8l3.6 3.8"/>',
  sortDown:'<path d="M4 6.4h4M4 12h6M4 17.6h8"/><path d="M19 5v13M15.4 14.4L19 18.2l3.6-3.8"/>',
  filter:'<path d="M3.6 5h16.8l-6.4 7.6v6.4l-4-2.4v-4z"/>',
  advFilter:'<path d="M3.6 5h13l-4.6 5.6v5.2l-4-2.2v-3z"/><path d="M16.6 14.4l3.4 3.6M20 14.4l-3.4 3.6"/>',
  find:'<circle cx="10.4" cy="10.4" r="5.6"/><path d="M14.6 14.6l4.6 4.6M4.6 19h4"/>',
  replace:'<circle cx="9.6" cy="9.6" r="4.6"/><path d="M12.9 12.9l3.6 3.6"/><path d="M16 19.4h5M18.6 16.8l2.6 2.6-2.6 2.6"/>',
  grid:'<rect x="3.6" y="5.6" width="16.8" height="12.8" rx="1.2"/><path d="M3.6 9.9h16.8M3.6 14.1h16.8M9.2 5.6v12.8M14.8 5.6v12.8"/>',
  picture:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.4"/><circle cx="8.4" cy="10" r="1.7"/><path d="M3.8 17.2l5-5.2 3.8 3.8 2.6-2.2 5 5.4"/>',
  shapes:'<rect x="3.4" y="4" width="8.4" height="8.4" rx="1.2"/><circle cx="16.6" cy="15" r="5.2"/>',
  chart:'<path d="M4 20V4.6M4 20h16.4"/><rect x="7.4" y="11.4" width="3" height="6"/><rect x="12.4" y="7" width="3" height="10.4"/><rect x="17.4" y="13.4" width="3" height="4"/>',
  tbox:'<rect x="3.4" y="6.4" width="17.2" height="11.2" rx="1.4"/><path d="M7.4 10.6h9.2M10.6 10.6v5.4M13.4 10.6v5.4M8.6 16h7"/>',
  wordart:'<path d="M4.6 17.6l4.4-11.2 4.4 11.2M6.2 14h5.6"/><path d="M16 6.4l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/>',
  symbol:'<path d="M8.6 7.4c-3.6 0-3.6 9.2 0 9.2M15.4 7.4c3.6 0 3.6 9.2 0 9.2M9.6 19h5"/>',
  equation:'<path d="M4.6 8h5.6M4.6 16h5.6M7.4 8v8M13.4 8.4h6M13.4 15.6h6M16.4 8.4v7.2M13.4 12h6"/>',
  link:'<path d="M10 14.2a3.1 3.1 0 004.3 0l2.8-2.8a3.1 3.1 0 00-4.3-4.3L11.5 8.3"/><path d="M14 9.8a3.1 3.1 0 00-4.3 0l-2.8 2.8A3.1 3.1 0 0011.2 17l1.3-1.3"/>',
  comment:'<path d="M4.4 5.6h15.2a1.2 1.2 0 011.2 1.2v9.2a1.2 1.2 0 01-1.2 1.2H10.4l-4.4 4v-4H4.4a1.2 1.2 0 01-1.2-1.2V6.8a1.2 1.2 0 011.2-1.2z"/><path d="M7.6 9.8h8M7.6 13.2h5"/>',
  pivot:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.4"/><path d="M3.4 10.2h17.2M3.4 15h17.2M10 5.4v13.2"/><path d="M13.6 8.4l3 2.2-3 2.2" opacity=".8"/>',
  headFoot:'<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="1.4"/><path d="M3.4 8.6h17.2M3.4 15.6h17.2"/>',
  spark:'<path d="M3.4 16.6l4.6-6 3.8 3 4.6-7.4 4.2 5.4"/><path d="M3.4 19.6h17.2" opacity=".5"/>',
  screenshot:'<path d="M4.4 8.6V5.6a1.2 1.2 0 011.2-1.2h3M15.4 4.4h3a1.2 1.2 0 011.2 1.2v3M19.6 15.4v3a1.2 1.2 0 01-1.2 1.2h-3M8.6 19.6h-3a1.2 1.2 0 01-1.2-1.2v-3"/><rect x="8.4" y="8.4" width="7.2" height="7.2" rx="1"/>',
  object:'<rect x="3.4" y="6.4" width="17.2" height="11.2" rx="1.4"/><path d="M3.4 10.4h17.2M7 14.4h3"/>',
  iconlib:'<rect x="3.4" y="3.4" width="7.2" height="7.2" rx="1.4"/><circle cx="17" cy="7" r="3.6"/><path d="M7 13.4l4.2 7.2H2.8z"/><rect x="13.4" y="13" width="7.2" height="7.2" rx="1.4"/>',
  pageSize:'<rect x="5.4" y="3.4" width="13.2" height="17.2" rx="1.2"/><path d="M8.4 7.6h7.2M8.4 11.6h7.2M8.4 15.6h4"/>',
  orient:'<rect x="4.4" y="3.4" width="9.2" height="17.2" rx="1.2"/><path d="M17 8.4l3.6 3.6-3.6 3.6M16.6 12h4"/>',
  margin:'<rect x="4" y="4" width="16" height="16" rx="1.2"/><path d="M8 4v16M16 4v16" stroke-dasharray="2 2"/>',
  printArea:'<rect x="4.4" y="7.4" width="15.2" height="9.2" rx="1"/><path d="M8.4 7.4V4.4h7.2v3M8.4 16.6v3h7.2v-3"/>',
  printTitle:'<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="1.2"/><path d="M3.4 8.6h17.2M3.4 15.4h17.2" opacity=".5"/><path d="M6.4 11.4h11.2"/>',
  bg:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.2"/><path d="M4 17.2l4.6-5.4 3.4 3.2 2.6-2.2 5 5"/>',
  breakView:'<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="1.2"/><path d="M12 4.4v15.2M3.4 12h17.2" stroke-dasharray="3 2"/>',
  scalePage:'<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="1.2"/><path d="M9.4 9.4h5.2v5.2H9.4z"/><path d="M6.4 6.4l4 4M17.6 17.6l-4-4"/>',
  fx:'<text x="2" y="17.4" font-size="16" font-family="Georgia,Times New Roman,serif" font-style="italic" fill="currentColor" stroke="none">ƒx</text>',
  sum:'<path d="M15.4 5.4H7l5 6.6-5 6.6h8.4"/>',
  nameMgr:'<path d="M4 6.6h9M4 12h16M4 17.4h16"/><rect x="15" y="5.4" width="5.4" height="3.4" rx="1"/>',
  defineName:'<path d="M4 6.6h7M4 12h16M4 17.4h16"/><path d="M17.6 4.4l2 2-4.6 4.6-2.4.6.6-2.4z"/>',
  trace:'<circle cx="6" cy="6.4" r="2.6"/><circle cx="18.4" cy="18" r="2.6"/><path d="M8.6 6.4H14.4v9.4"/>',
  errCheck:'<path d="M12 3.6l8.6 15.4H3.4z"/><path d="M12 9.4v4.6M12 17h.01"/>',
  showFormula:'<rect x="3.4" y="6.4" width="17.2" height="11.2" rx="1.2"/><path d="M6.4 10h11.2M6.4 13.6h8" opacity=".85"/>',
  calcOpt:'<circle cx="12" cy="12" r="2.6"/><path d="M12 4v2M12 18v2M5 10l1.7 1M17.3 13l1.7 1M5 14l1.7-1M17.3 11l1.7-1"/>',
  validate:'<rect x="3.4" y="6.4" width="17.2" height="11.2" rx="1.2"/><path d="M7.6 12.2l2.8 2.8 5.4-5.8"/>',
  consolidate:'<path d="M3.6 6.4h5.4M3.6 12h5.4M3.6 17.6h5.4M15 6.4h5.4M15 12h5.4M15 17.6h5.4"/><path d="M10.4 12h3.2"/>',
  simulate:'<path d="M4 18.4l6.6-7 3.8 3 5.6-9.4"/><path d="M3.6 20.4h16.8" opacity=".5"/><path d="M18 5v4.4h-4.4"/>',
  subtotal:'<path d="M4.6 6.4h6v11.2H4.6M15.4 6.4v11.6M12.4 15.6l3 3 3-3"/>',
  group:'<path d="M6.4 4.4v15.2M17.6 4.4v15.2M6.4 12h3M14.6 12h3"/><path d="M9.4 9l-3 3 3 3M14.6 9l3 3-3 3"/>',
  ungroup:'<path d="M5.4 4.4v15.2M18.6 4.4v15.2M5.4 12h4M14.6 12h4"/><path d="M14.6 9l-3 3 3 3M9.4 9l3 3-3 3"/>',
  spell:'<path d="M3.6 18.6h16.8"/><path d="M6 15l4-9.6 4 9.6M7.6 11.6h4.8"/><path d="M17 10.4l3 3-3 3"/>',
  translate:'<path d="M3.6 6h9M8.1 6v2.4a6.4 6.4 0 01-4.2 5.2"/><path d="M5.6 13.6c2.2 1.4 5.2 1.4 7.4.2"/><path d="M12.6 18.4l3.2-8 3.2 8M13.9 15.8h4"/>',
  lock:'<rect x="5" y="10.6" width="14" height="9.4" rx="1.6"/><path d="M8.2 10.6V7.6a3.8 3.8 0 017.6 0v3"/>',
  lockBook:'<rect x="3.6" y="3.6" width="16.8" height="16.8" rx="1.6"/><rect x="9" y="11.4" width="6" height="6" rx="1"/><path d="M10.6 11.4V9.6a1.4 1.4 0 012.8 0v1.8"/>',
  unlock:'<rect x="5" y="10.6" width="14" height="9.4" rx="1.6"/><path d="M8.2 10.6V7.6a3.8 3.8 0 017.6 0"/>',
  shareBook:'<circle cx="5.6" cy="12" r="2.4"/><circle cx="18" cy="6" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="M7.8 10.9l7.8-3.7M7.8 13.1l7.8 3.7"/>',
  normalView:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.2"/><path d="M3.4 9.4h17.2M3.4 14.6h17.2M9 5.4v13.2M15.6 5.4v13.2"/>',
  pageView:'<rect x="6.4" y="3.4" width="11.2" height="17.2" rx="1.2"/><path d="M9.4 8h5.2M9.4 12h5.2M9.4 16h3.2"/>',
  customView:'<rect x="3.4" y="5.4" width="13.2" height="13.2" rx="1.2"/><path d="M6.8 5.4v13.2M3.4 9.4h3.4"/><circle cx="19" cy="17.4" r="2.6"/><path d="M19 13.8v-1M19 21.4v1M15.4 17.4h-1M22.6 17.4h1"/>',
  gridline:'<rect x="3.4" y="4" width="17.2" height="16" rx="1.2"/><path d="M3.4 9.3h17.2M3.4 14.6h17.2M9.2 4v16M14.8 4v16"/>',
  formulaBar:'<path d="M4 11.6h12.4M4 15.6h9"/>',
  heading:'<rect x="3.4" y="6" width="17.2" height="12" rx="1.2"/><path d="M3.4 10h17.2"/><path d="M7 13.4h1.6v2.6M13.8 13.4h2.4M13.8 16h2.4"/>',
  zoomIcon:'<circle cx="10.4" cy="10.4" r="5.4"/><path d="M14.4 14.4l4.6 4.6M8 10.4h4.8M10.4 8v4.8"/>',
  fullScreen:'<path d="M4 9.4V5.4a1.2 1.2 0 011.2-1.2h4M15.4 4.2h4a1.2 1.2 0 011.2 1.2v4M20.6 15.4v4a1.2 1.2 0 01-1.2 1.2h-4M8.6 20.6h-4a1.2 1.2 0 01-1.2-1.2v-4"/>',
  freeze:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.2" opacity=".6"/><rect x="3.4" y="5.4" width="6.6" height="4.6" rx="1"/><rect x="3.4" y="10" width="17.2" height="8.6" rx="1"/>',
  split:'<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="1.2"/><path d="M3.4 12h17.2M12 4.4v15.2" stroke-dasharray="3 2"/>',
  newWin:'<rect x="4" y="7.4" width="13.2" height="12" rx="1.2"/><path d="M8 4.4h11.6a1.2 1.2 0 011.2 1.2v11.4"/>',
  arrange:'<rect x="3.4" y="4.4" width="8.4" height="7.4" rx="1.2"/><rect x="12.6" y="12.6" width="8.4" height="7.4" rx="1.2"/>',
  hideWin:'<path d="M3.6 12c2.6-4 5.6-6 8.4-6s5.8 2 8.4 6c-2.6 4-5.6 6-8.4 6s-5.8-2-8.4-6z"/><circle cx="12" cy="12" r="2.6"/><path d="M4.6 19.6L19.4 4.4"/>',
  recovery:'<path d="M19.6 12a7.6 7.6 0 11-2.6-5.7"/><path d="M19.6 4.4v4.4h-4.4"/><path d="M12 9v3.6l2.6 1.6"/>',
  pdfTool:'<path d="M6.4 3.4h7.2l4.4 4.4v12.8H6.4z"/><path d="M13.6 3.4v4.4h4.4"/><path d="M9 13h6M9 16.4h4"/>',
  tableTool:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.2"/><path d="M3.4 10h17.2M3.4 14.6h17.2M9 5.4v13.2M15 5.4v13.2"/><rect x="3.4" y="5.4" width="5.6" height="4.6"/>',
  /* ---- 表格拆分 / 合并（tabletools.js） ---- */
  splittable:'<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="1.4"/><path d="M12 4.4v15.2" stroke-dasharray="3 2"/><path d="M6.2 9.4h3.2M6.2 13h3.2M14.6 9.4h3.2M14.6 13h3.2" opacity=".7"/>',
  mergetable:'<rect x="3.2" y="4.4" width="7.4" height="15.2" rx="1.4"/><rect x="13.4" y="4.4" width="7.4" height="15.2" rx="1.4"/><path d="M11.4 12h1.2"/><path d="M7.4 8.8h4.2M12.4 8.8h4.2" opacity=".55"/>',
  backup:'<path d="M6.4 8.6a4.4 4.4 0 016.2-4.2 4 4 0 016.6 2.6 3.4 3.4 0 01-.8 6.8H8a3.4 3.4 0 01-1.6-5.2z"/><path d="M12 14v5.6M9.6 17.4L12 19.8l2.4-2.4"/>',
  plugin:'<path d="M9.4 4.4h5.2v3a1.6 1.6 0 003.2 0v-3h2.8v6h-3a1.6 1.6 0 000 3.2h3v5.2h-5.2v-3a1.6 1.6 0 00-3.2 0v3H6.4v-6h3a1.6 1.6 0 000-3.2h-3z"/>',
  refresh:'<path d="M19.6 12a7.6 7.6 0 11-2.2-5.4"/><path d="M19.6 4.4v4.6h-4.6"/>',
  cloud:'<path d="M6.4 8.6a4.4 4.4 0 016.2-4.2 4 4 0 016.6 2.6 3.4 3.4 0 01-.8 6.8H8a3.4 3.4 0 01-1.6-5.2z"/>',
  history:'<circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3.2 2"/>',
  question:'<circle cx="12" cy="12" r="8.4"/><path d="M9.6 9.6a2.5 2.5 0 014.7 1c0 1.6-2.4 2-2.4 3.5"/>',
  star:'<path d="M12 4l2.4 5 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4-3.9-3.8 5.4-.8z"/>',
  mic:'<rect x="9.4" y="3.4" width="5.2" height="9.2" rx="2.6"/><path d="M6.4 11.4a5.6 5.6 0 0011.2 0M12 17v3.4M9.4 20.4h5.2"/>',
  keyboard:'<rect x="2.6" y="7.4" width="18.8" height="9.2" rx="1.6"/><path d="M5.6 10.4h1.6M9 10.4h1.6M12.4 10.4h1.6M15.8 10.4h1.6M7.4 13.6h9.2"/>',
  eye:'<path d="M3.6 12c2.6-4 5.6-6 8.4-6s5.8 2 8.4 6c-2.6 4-5.6 6-8.4 6s-5.8-2-8.4-6z"/><circle cx="12" cy="12" r="2.6"/>',
  briefcase:'<rect x="3.4" y="7.4" width="17.2" height="11.2" rx="1.4"/><path d="M8.6 7.4V5.4a1.4 1.4 0 011.4-1.4h4a1.4 1.4 0 011.4 1.4v2"/>',
  text:'<path d="M4.6 5.4h14.8M12 5.4v13.2M8.6 18.6h6.8"/>',
  image:'<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.4"/><circle cx="8.4" cy="10" r="1.7"/><path d="M3.8 17.2l5-5.2 3.8 3.8 2.6-2.2 5 5.4"/>',
  doc2:'<path d="M6.4 3.4h7.2l4.4 4.4v12.8H6.4z"/><path d="M13.6 3.4v4.4h4.4"/>',
  dots:'<circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/>',
  sortAsc:'<path d="M4 7h10M4 12.6h7M4 18.2h4"/><path d="M18 5v14M15 15.6L18 19l3-3.4"/>',
  unlockShield:'<circle cx="12" cy="12" r="8.4"/><path d="M8.6 12.6l2.4 2.4 4.4-5"/>',
  /* ---- 节点工作区专用图标（nodecanvas.js） ---- */
  node:'<circle cx="5.6" cy="6.2" r="2.2"/><circle cx="5.6" cy="17.8" r="2.2"/><circle cx="18.4" cy="12" r="2.2"/><path d="M7.6 7.2l8.8 3.9M7.6 16.8l8.8-3.9"/>',
  file:'<path d="M6.4 3.4h7.2l4.4 4.4v12.8H6.4z"/><path d="M13.6 3.4v4.4h4.4"/><path d="M9.4 12.8h5.2M9.4 16.2h5.2"/>',
  folder:'<path d="M3.6 6.6h5l1.8 2.2h9.6v9.2a1.4 1.4 0 01-1.4 1.4H5a1.4 1.4 0 01-1.4-1.4z"/>',
  openFile:'<path d="M3.6 6.6h5l1.8 2.2h9.6v1.4"/><path d="M3.6 19.4l2.6-7h15.2l-2.6 7z"/>',
  upload:'<path d="M12 16.6V5.8"/><path d="M8.2 9.6L12 5.8l3.8 3.8"/><path d="M4.8 19.2h14.4"/>',
  sigma:'<path d="M17 5.4H7.4l4.6 6.6-4.6 6.6H17"/>',
  dedup:'<rect x="3.6" y="5.4" width="11" height="11" rx="1.4"/><rect x="9.4" y="9.6" width="11" height="9.6" rx="1.4"/>',
  series:'<path d="M4 19.4h16"/><rect x="5.4" y="13" width="3" height="6.4"/><rect x="10.4" y="9" width="3" height="10.4"/><rect x="15.4" y="15" width="3" height="4.4"/>',
  cond:'<rect x="3.6" y="6.4" width="16.8" height="11.2" rx="1.4"/><path d="M3.6 10h16.8M9.2 6.4v11.2"/><rect x="9.2" y="10" width="5.6" height="3.6"/>',
  outNode:'<rect x="3.4" y="5.4" width="3.4" height="13.2" rx="1.2"/><path d="M8.4 12h11"/><path d="M15.6 8.6L19 12l-3.4 3.4"/>',
  db:'<ellipse cx="12" cy="6" rx="7.4" ry="2.8"/><path d="M4.6 6v12c0 1.6 3.3 2.8 7.4 2.8s7.4-1.2 7.4-2.8V6"/><path d="M4.6 12c0 1.6 3.3 2.8 7.4 2.8s7.4-1.2 7.4-2.8"/>',
  magnet:'<path d="M6.4 4.4v7.8a5.6 5.6 0 0011.2 0V4.4"/><path d="M6.4 4.4h3.4M14.2 4.4h3.4"/><path d="M6.4 9.2h3.4M14.2 9.2h3.4"/>',
  /* ---- 诊断与日志（errorlog.js） ---- */
  log:'<rect x="4" y="3.6" width="16" height="16.8" rx="1.6"/><path d="M7.4 8.2h9.2M7.4 12h9.2M7.4 15.8h5.6"/>',
  bug:'<rect x="7.4" y="7.4" width="9.2" height="11.2" rx="4.6"/><path d="M7.4 11.4H4.6M7.4 15H4.6M16.6 11.4h2.8M16.6 15h2.8M9.4 7.2L8 5.4M14.6 7.2L16 5.4"/>'
};
function ico(name, size, cls) {
  const d = I[name] || I.grid;
  return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" width="' + size + '" height="' + size +
    '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
}
