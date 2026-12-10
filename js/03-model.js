/* ===========================================================================
 * 03-model.js —— 表格数据模型
 * ---------------------------------------------------------------------------
 * 定义工作簿 / 工作表的纯数据结构与基础取数逻辑（不含任何 DOM 绘制）：
 *   - 常量 MAXR / MAXC（总行列数）、ROW_H / COL_W（默认行高列宽）、HEAD_W / HEAD_H
 *   - sheets（工作表数组）、curSheet（当前工作表下标）
 *   - mkSheet(name) 新建一张工作表的数据对象
 *   - CS() 当前工作表；getCell / ensureCell / hasCell 单元格读写
 *   - cw(c) / rh(r) 带显示比例的行列尺寸；layout() 计算行列偏移与总宽高
 *   - colName(c) / colIndex(name) / refOf(r,c) 列名与单元格地址互转
 *   - normSel() 规范化选区；mergeAt(r,c) 查找包含某格合并区域
 * 依赖：无（纯数据层，可被渲染层与公式层共用）
 * =========================================================================== */
const MAXR = 500, MAXC = 100, ROW_H = 22, COL_W = 72, HEAD_W = 46, HEAD_H = 23;
let viewScale = 1;
let sheets = [], curSheet = 0;
function mkSheet(name) {
  return {
    name: name, cells: {}, cw: {}, rh: {}, merges: [], freeze: { r: 0, c: 0 },
    filters: {}, dv: {}, conds: [], sel: { r1: 0, c1: 0, r2: 0, c2: 0 }, active: { r: 0, c: 0 },
    gridlines: true, headingsOn: true
  };
}
function CS() { return sheets[curSheet]; }
function getCell(r, c) { return CS().cells[r + '_' + c] || null; }
function ensureCell(r, c) {
  const k = r + '_' + c;
  let x = CS().cells[k];
  if (!x) { x = { v: '', f: '', s: null, cmt: '' }; CS().cells[k] = x; }
  return x;
}
function hasCell(r, c) { return !!CS().cells[r + '_' + c]; }
function cw(c) { return (CS().cw[c] || COL_W) * viewScale; }
function rh(r) { return (CS().rh[r] || ROW_H) * viewScale; }
function layout() {
  const s = CS(), cx = [], ry = [];
  let x = 0;
  for (let c = 0; c < MAXC; c++) { cx.push(x); x += cw(c); }
  s._cx = cx; s._tw = x;
  let y = 0;
  for (let r = 0; r < MAXR; r++) { ry.push(y); y += rh(r); }
  s._ry = ry; s._th = y;
}
/* 列标字母 */
function colName(c) {
  let s = '';
  c = c + 1;
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
}
function colIndex(name) {
  let n = 0;
  name = name.toUpperCase();
  for (let i = 0; i < name.length; i++) n = n * 26 + (name.charCodeAt(i) - 64);
  return n - 1;
}
/* 区域地址 */
function refOf(r, c) { return colName(c) + (r + 1); }
function normSel() {
  const s = CS().sel;
  return { r1: Math.min(s.r1, s.r2), c1: Math.min(s.c1, s.c2), r2: Math.max(s.r1, s.r2), c2: Math.max(s.c1, s.c2) };
}
/* 合并单元格 */
function mergeAt(r, c) {
  const ms = CS().merges;
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    if (r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) return m;
  }
  return null;
}
