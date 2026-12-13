/* ===========================================================================
 * model.js —— 表格数据模型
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
    name: name, cells: typeof createBlockCells === 'function' ? createBlockCells() : {}, cw: {}, rh: {}, merges: [], freeze: { r: 0, c: 0 },
    filters: {}, dv: {}, conds: [], sel: { r1: 0, c1: 0, r2: 0, c2: 0 }, active: { r: 0, c: 0 },
    gridlines: true, headingsOn: true
  };
}
function CS() {
  const s = sheets[curSheet];
  if (s && typeof ensureBlockCells === 'function') ensureBlockCells(s);
  return s;
}
/* 样式池：相同 JSON 的样式只保留一个冻结对象，读取时懒池化。
   需要原地修改的调用点必须先复制，不能用共享对象做 delete / 属性写入。 */
const STYLE_POOL = new Map(), STYLE_OBJECTS = [];
function styleKeyOf(st) {
  const o = {};
  Object.keys(st).sort().forEach(k => { o[k] = st[k]; });
  return JSON.stringify(o);
}
function poolStyle(st) {
  if (!st) return null;
  const key = styleKeyOf(st);
  let id = STYLE_POOL.get(key);
  if (id === undefined) {
    id = STYLE_OBJECTS.length;
    STYLE_POOL.set(key, id);
    STYLE_OBJECTS.push(Object.freeze(Object.assign({}, st)));
  }
  return STYLE_OBJECTS[id];
}
function stylePoolStats() { return { styles: STYLE_OBJECTS.length, keys: STYLE_POOL.size }; }
/* ---------------------------------------------------------------------------
   撤销差分用的脏键集合（S1）
   只在「一次操作从开始到结算」的窗口内开启：pushUndo() 开、settleTop() 关。
   getCell / ensureCell 是绝大多数单元格读写的必经之路，在这里登记被访问过的格子，
   差分就只需结算这一小片、而不必每次遍历整张表（30 万行全表遍历见 test/bench.js：
   全表结构化比较约 4 s，而只结算脏格在毫秒级）。
   注意：纯读热点（公式求值、条件格式评估、排序、导出）改走 cells 直读，不进脏集，
   否则「读」会把整表灌进差分范围，等于没省。
   --------------------------------------------------------------------------- */
let dirtyKeys = null;
function getCell(r, c) {
  const s = CS(), x = s.cells[r + '_' + c] || null;
  if (x !== null && dirtyKeys !== null) dirtyKeys.add(s.name + '\u0001' + r + '_' + c);
  if (x && x.s) x.s = poolStyle(x.s);
  return x;
}
function ensureCell(r, c) {
  const s = CS(), k = r + '_' + c;
  let x = s.cells[k];
  if (!x) {
    if (typeof s.cells.$ensure === 'function') x = s.cells.$ensure(k);
    else { x = { v: '', f: '', s: null, cmt: '' }; s.cells[k] = x; }
  }
  if (x.s) x.s = poolStyle(x.s);
  if (dirtyKeys !== null) dirtyKeys.add(s.name + '\u0001' + k);
  return x;
}
/* 给「不经 getCell / ensureCell 直接改 cells」的少数位置补记脏（删除、挪动、批量改写） */
function markDirtyKey(sheetName, key) { if (dirtyKeys !== null) dirtyKeys.add(sheetName + '\u0001' + key); }
function hasCell(r, c) { return !!CS().cells[r + '_' + c]; }
function cw(c) { return (CS().cw[c] || COL_W) * viewScale; }
function rh(r) { return (CS().rh[r] || ROW_H) * viewScale; }
function sameLayoutMap(a, b) {
  if (!a || !b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) { const k = ka[i]; if (a[k] !== b[k]) return false; }
  return true;
}
function layout() {
  const s = CS();
  if (s._cx && s._ry && s._layoutScale === viewScale &&
      sameLayoutMap(s.cw, s._layoutCw) && sameLayoutMap(s.rh, s._layoutRh)) return;
  const cx = new Array(MAXC), ry = new Array(MAXR), customC = Object.keys(s.cw).length > 0, customR = Object.keys(s.rh).length > 0;
  let x = 0, y = 0;
  if (!customC) {
    const step = COL_W * viewScale;
    for (let c = 0; c < MAXC; c++) { cx[c] = x; x += step; }
  } else for (let c = 0; c < MAXC; c++) { cx[c] = x; x += cw(c); }
  s._cx = cx; s._tw = x;
  if (!customR) {
    const step = ROW_H * viewScale;
    for (let r = 0; r < MAXR; r++) { ry[r] = y; y += step; }
  } else for (let r = 0; r < MAXR; r++) { ry[r] = y; y += rh(r); }
  s._ry = ry; s._th = y;
  s._layoutCw = Object.assign({}, s.cw);
  s._layoutRh = Object.assign({}, s.rh);
  s._layoutScale = viewScale;
}
/* 视口二分索引（S1 止血）
 * layout() 生成的 _cx / _ry 是单调递增的前缀和数组，因此「找第一个右边界越过滚动位置的行/列」
 * 完全可以用 O(log N) 二分完成，无需从 0 线性扫到命中（30 万行时线性扫约 29 ms、二分约 0.2 ms）。
 * 放在 model.js 而非 render.js，是因为它是纯数据层函数（不含任何 DOM），
 * 渲染层（render.js 的 visRows/visCols）与命中测试（interaction.js 的 idxAt）以及规模基准
 * 都能直接复用，避免两处各写一份实现而漂移。
 * 约定：arr[i] 为第 i 条的前缀起点且单调递增，i 取值 [0, n-1]，返回值为同样区间的下标。 */
function idxAtOrAfter(arr, v, n) {
  let lo = 0, hi = n - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; }
  return lo;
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
/* =======================================================================
   差分撤销的数据层（S1 止血）
   -----------------------------------------------------------------------
   撤销栈原先每层存一份「整簿 JSON」（实测 60.4 MB / 层，60 层最坏 3.6 GB）。
   下面这组纯函数把它拆成「只记本次操作真正改动过的格子 + 一小段工作表元数据」：
     · 单元格结构 = { v, f, s, cmt, err, link } 这 6 个可撤销字段；
     · s 是唯一会被原地改动的对象字段（如清除超链接会 delete ct.s.col），故拍基线时深拷贝一份，
       值为 null 时零开销；
     · 键 = 工作表名 + ':' + 单元格键，因此增删工作表也能被差分正确覆盖。
   放在 model.js 而非 history.js 的原因：① 这里是纯数据层、不依赖 DOM；
   ② 规模基准 test/bench.js 可以直接加载这些函数测真实成本，不必另写一份复刻实现。
   ======================================================================= */
/* s（样式）是唯一会在原地被改的对象字段（如「清除超链接」会 delete ct.s.col），
   所以这里必须深拷贝一份，否则基线会被后续原地改动污染、差分漏判。s 为 null（多数格）时无开销。 */
function cellStruct(c) { return { v: c.v, f: c.f, s: c.s ? Object.assign({}, c.s) : null, cmt: c.cmt, err: c.err, link: c.link }; }
function copyStruct(t) { return { v: t.v, f: t.f, s: t.s ? Object.assign({}, t.s) : null, cmt: t.cmt, err: t.err, link: t.link }; }
function sameStruct(a, b) {
  if (a.v !== b.v || a.f !== b.f || a.cmt !== b.cmt || a.err !== b.err || a.link !== b.link) return false;
  if (a.s === b.s) return true;
  if (!a.s || !b.s) return false;
  return JSON.stringify(a.s) === JSON.stringify(b.s);
}
/* 把所有工作表的所有非空格拍成差分基线：Map<工作表名:单元格键, 单元格结构> */
function structOfSheets() {
  if (typeof ensureBlockWorkbook === 'function') ensureBlockWorkbook();
  const m = new Map();
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i], cs = sh.cells;
    for (const k in cs) { const c = cs[k]; m.set(sh.name + '\u0001' + k, cellStruct(c)); }
  }
  return m;
}
/* 由「脏集 + 增量基线」算出本次操作的差分（history.js 的 settleTop 调用它）。
   keys：getCell / ensureCell 在「pushUndo 到结算」窗口内登记过的「工作表名\u0001单元格键」；
   byName：工作表名 → cells 对象。顺带把基线更新到本次操作之后，供下一次结算使用。
   放在 model.js 是为了让规模基准能直接测真实实现（见 test/bench.js 第 7 节）。 */
function opsFromDirty(base, keys, byName) {
  const ops = [];
  keys.forEach(function (k) {
    const cut = k.indexOf('\u0001');
    const nm = k.slice(0, cut), key = k.slice(cut + 1);
    const before = base.get(k) || null;
    const sc = byName[nm];
    const cell = (sc && sc[key]) || null;
    const after = cell ? cellStruct(cell) : null;
    if (before === null && after === null) return;
    if (before !== null && after !== null && sameStruct(before, after)) return;
    ops.push({ k: k, before: before ? copyStruct(before) : null, after: after ? copyStruct(after) : null });
    if (after !== null) base.set(k, cellStruct(cell)); else base.delete(k);
  });
  return ops;
}
/* 按差分撤销（dir=-1，取 before）或重做（dir=1，取 after）：撤销与重做共用一条实现 */
function applyCellOps(ops, dir) {
  if (typeof ensureBlockWorkbook === 'function') ensureBlockWorkbook();
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i], cut = op.k.indexOf('\u0001');
    const nm = op.k.slice(0, cut), key = op.k.slice(cut + 1);
    const t = dir === 1 ? op.after : op.before;
    for (let j = 0; j < sheets.length; j++) {
      const sh = sheets[j];
      if (sh.name !== nm) continue;
      if (t === null) delete sh.cells[key];
      else sh.cells[key] = copyStruct(t);
      break;
    }
  }
}
