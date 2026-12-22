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
 *
 * P3-S2 存储层：单元格不再一格一个 JS 对象（"行_列" 字符串键 + 稀疏对象表，
 *   实测 30 万行 × 4 列约 174 MB 堆），改由 SheetStore 以「按列分块 + 类型化数组 +
 *   字符串去重表 + 样式池 id」紧凑存放；对外仍由 makeCellsView() 的 Proxy 暴露
 *   原来的对象访问语义（cells["r_c"] 读 / 写 / delete、Object.keys、for..in），
 *   22 个模块的调用点因此不需要整体改写。少数热路径（公式求值、视口渲染、差分结算）
 *   改走 store 的直读 / 直写 API，避免为整表物化出几十万个临时对象。
 *   外部契约（cells 的值形状 { v, f, s, cmt, err, link }）与快照 JSON 完全不变。
 * =========================================================================== */
let MAXR = 500;                        /* 默认 500 行；setGridRows() 只增不减 */
const MAXC = 100, ROW_H = 22, COL_W = 72, HEAD_W = 46, HEAD_H = 23;
const GRID_ROW_HARD = 1048576;          /* 行数硬顶 */
const GRID_CELL_HARD = 2000000;         /* 导入实际格数硬顶，不等于 MAXR×MAXC 预留容量 */
let viewScale = 1;
let sheets = [], curSheet = 0;
/* =======================================================================
   样式池（P3-S2.1）
   -----------------------------------------------------------------------
   单元格样式对象原先「一格一份」：30 万格同款格式就是 30 万个内容相同的对象（实测约 73 MB）。
   internStyle() 把内容相同的样式归并成同一个「已冻结」对象，写路径一律先复制再 intern。
   于是同款样式只存一份、差分比较可直接用引用相等（a.s === b.s 命中）、快照里也不再重复。
   冻结是为了让「漏网的原地写」立刻暴露，而不是悄悄污染所有共享该样式的格子；
   确需改样式时用 cloneStyle() 复制一份再 internStyle()，不要原地改。
   ======================================================================= */
const STYLE_POOL = new Map();   /* 规范键 → 样式 id */
const STYLE_BY_ID = [null];     /* 样式 id → 冻结样式对象（0 号保留给「无样式」） */
function styleKeyOf(s) {
  const ks = Object.keys(s).sort();
  let out = '';
  for (let i = 0; i < ks.length; i++) out += ks[i] + '\u0002' + String(s[ks[i]]) + '\u0003';
  return out;
}
function styleIdOf(s) {
  if (!s) return 0;
  const k = styleKeyOf(s);
  let id = STYLE_POOL.get(k);
  if (id === undefined) { id = STYLE_BY_ID.length; STYLE_BY_ID.push(Object.freeze(Object.assign({}, s))); STYLE_POOL.set(k, id); }
  return id;
}
function styleAtId(id) { return id > 0 ? STYLE_BY_ID[id] : null; }
function internStyle(s) { return s ? styleAtId(styleIdOf(s)) : null; }
/* 复制一份可改的样式（写路径用：先 cloneStyle 再改再 internStyle） */
function cloneStyle(s) { return s ? Object.assign({}, s) : null; }

/* =======================================================================
   分块列式类型化存储（P3-S2.2）
   -----------------------------------------------------------------------
   每列按 100 行一块（S4.3.3 使冷块在 500 行容量下也真实存在）；块内用定长类型化数组存值，字符串（文本 / 公式 / 批注 / 错误 /
   链接）统一进列级去重表，样式存全局池 id。数值走 Float64Array 直存，文本走 Int32Array
   指向字符串表。空块 / 空字段数组惰性分配，因此稀疏表不会为没数据的列付出代价。
   对外仍通过 cells 的对象语义读写；store 自己只在「直读 / 直写 / 遍历」时被直接调用。
   ----------------------------------------------------------------------- */
const STORE_BLK = 100;                  /* 分块粒度：100 行一块；500 行容量也能形成真实冷块 */
function StoreBlock(n) {
  this.n = n;
  this.rev = 0;                       /* 逻辑写版本：换出期间写入必须使旧序列化失效 */
  this.tag = new Uint8Array(n);         /* 0 空 1 数值 2 文本 */
  this.num = new Float64Array(n);       /* tag=1 的数值 */
  this.vstr = new Int32Array(n);        /* tag=2 的字符串表下标，-1 无 */
  for (let i = 0; i < n; i++) this.vstr[i] = -1;
  this.f = null; this.s = null; this.cmt = null; this.err = null; this.link = null;  /* 惰性分配 */
  this.empty = null;            /* 「存在但全空」标记（批量直写路径用，惰性分配） */
  this.winW = null; this.winD = null;   /* 求值窗口状态，Uint32Array，惰性；不进快照 */
}
/* 块内某位是否承载数据（值 / 公式 / 样式 / 批注 / 错误 / 链接 任一非空） */
function blkOcc(b, i) {
  return b.tag[i] !== 0 ||
    (b.f !== null && b.f[i] >= 0) || (b.s !== null && b.s[i] > 0) ||
    (b.cmt !== null && b.cmt[i] >= 0) || (b.err !== null && b.err[i] >= 0) ||
    (b.link !== null && b.link[i] >= 0) ||
    /* 「存在但各字段全空」的格：putObj 经 live 保留存在性，putBulk 直写列块时用 empty 位记录 */
    (b.empty !== null && b.empty[i] === 1);
}
function SheetStore(maxr, maxc) {
  this.maxr = maxr; this.maxc = maxc;
  this.nblk = Math.ceil(maxr / STORE_BLK);
  this.cols = [];
  for (let c = 0; c < maxc; c++) this.cols.push(new Array(this.nblk).fill(null));
  this.strTab = [];                     /* 列级字符串去重表 */
  this.strMap = new Map();
  this.live = new Map();                /* idx → 活对象（交互 / 命令路径的权威副本） */
  this.cold = new Map();                /* c_b → 已写入外部 Block 存储的元数据 */
  this.loading = new Map();             /* c_b → 进行中的异步换入 Promise */
  this.evicting = new Map();            /* c_b → 进行中的异步换出 Promise，防止同块重入 */
}
SheetStore.prototype.coldKey = function (c, b) { return c + '_' + b; };
SheetStore.prototype.hasCold = function () { return this.cold.size > 0; };
SheetStore.prototype.coldAt = function (c, b) { return this.cold.has(this.coldKey(c, b)); };
SheetStore.prototype.readBlock = function (c, b) {
  const blk = this.cols[c][b];
  if (!blk && this.coldAt(c, b)) {
    const e = new Error('数据块尚未加载（列 ' + c + '，块 ' + b + '），请先等待 Block 预加载完成');
    e.coldBlock = true; e.col = c; e.block = b;
    throw e;
  }
  return blk;
};
SheetStore.prototype.assertHot = function () {
  if (this.cold.size) {
    const e = new Error('工作表含有未加载的冷数据块，请先执行 blockOverflowLoadAll()');
    e.coldBlock = true;
    throw e;
  }
};
SheetStore.prototype.blk = function (c, b, create) {
  let x = this.cols[c][b];
  if (!x && this.coldAt(c, b)) this.readBlock(c, b);
  if (!x && create) { x = new StoreBlock(Math.min(STORE_BLK, this.maxr - b * STORE_BLK)); this.cols[c][b] = x; }
  return x;
};
/* 扩容时重建旧块：旧尾块可能只有 maxr 当时的槽数，直接补 nblk 会让后续
   类型化数组越界写被静默丢弃。winW/winD 也按原值搬运，live 的 idx 不受行数变化影响。 */
function blkResize(blk, want) {
  if (blk.n === want) return blk;
  const nb = new StoreBlock(want), n = Math.min(blk.n, want);
  nb.rev = blk.rev;
  nb.tag.set(blk.tag.subarray(0, n)); nb.num.set(blk.num.subarray(0, n)); nb.vstr.set(blk.vstr.subarray(0, n));
  if (blk.f) { nb.f = new Int32Array(want).fill(-1); nb.f.set(blk.f.subarray(0, n)); }
  if (blk.s) { nb.s = new Int32Array(want); nb.s.set(blk.s.subarray(0, n)); }
  if (blk.cmt) { nb.cmt = new Int32Array(want).fill(-1); nb.cmt.set(blk.cmt.subarray(0, n)); }
  if (blk.err) { nb.err = new Int32Array(want).fill(-1); nb.err.set(blk.err.subarray(0, n)); }
  if (blk.link) { nb.link = new Int32Array(want).fill(-1); nb.link.set(blk.link.subarray(0, n)); }
  if (blk.empty) { nb.empty = new Uint8Array(want); nb.empty.set(blk.empty.subarray(0, n)); }
  if (blk.winW) { nb.winW = new Uint32Array(want); nb.winW.set(blk.winW.subarray(0, n)); }
  if (blk.winD) { nb.winD = new Uint32Array(want); nb.winD.set(blk.winD.subarray(0, n)); }
  return nb;
}
SheetStore.prototype.growRows = function (newMaxr) {
  if (!(newMaxr > this.maxr)) return false;
  const nblk = Math.ceil(newMaxr / STORE_BLK);
  for (let c = 0; c < this.maxc; c++) {
    const col = this.cols[c];
    for (let b = 0; b < col.length; b++) {
      const blk = col[b];
      if (!blk) continue;
      const want = Math.min(STORE_BLK, newMaxr - b * STORE_BLK);
      if (blk.n !== want) col[b] = blkResize(blk, want);
    }
    while (col.length < nblk) col.push(null);
  }
  /* 冷块记录仍是旧槽数，但 installBlockRecord 会按当前容量分配新块并补空槽。 */
  this.cold.forEach(function (meta) { meta.n = Math.min(STORE_BLK, newMaxr - meta.b * STORE_BLK); });
  this.maxr = newMaxr; this.nblk = nblk;
  return true;
};
/* 批量导入直写：只写列块、不建 live 对象。restore() 走这条路，
   省掉「putObj 建 live → compact 再全表重写一遍」的双倍成本。
   写入前必须保证行容量已足够（由 restore 预扫后统一扩容），否则块会被截短。 */
SheetStore.prototype.putBulk = function (r, c, o) {
  if (r >= this.maxr) throw new RangeError('批量写入的行超出当前容量：' + r);
  if (o === null || o === undefined) { this.remove(r * this.maxc + c); return; }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (i < 0 || i >= blk.n) throw new RangeError('批量写入的块下标越界：' + r + '_' + c);
  const v = o.v;
  if (v === '' || v === null || v === undefined) { blk.tag[i] = 0; blk.num[i] = 0; blk.vstr[i] = -1; }
  else if (typeof v === 'number') { blk.tag[i] = 1; blk.num[i] = v; blk.vstr[i] = -1; }
  else { blk.tag[i] = 2; blk.vstr[i] = this.addStr(v); blk.num[i] = 0; }
  if (o.f) { if (!blk.f) blk.f = new Int32Array(blk.n).fill(-1); blk.f[i] = this.addStr(o.f); }
  else if (blk.f) blk.f[i] = -1;
  if (o.s) { if (!blk.s) blk.s = new Int32Array(blk.n); blk.s[i] = styleIdOf(o.s); }
  else if (blk.s) blk.s[i] = 0;
  if (o.cmt) { if (!blk.cmt) blk.cmt = new Int32Array(blk.n).fill(-1); blk.cmt[i] = this.addStr(o.cmt); }
  else if (blk.cmt) blk.cmt[i] = -1;
  if (o.err) { if (!blk.err) blk.err = new Int32Array(blk.n).fill(-1); blk.err[i] = this.addStr(o.err); }
  else if (blk.err) blk.err[i] = -1;
  if (o.link) { if (!blk.link) blk.link = new Int32Array(blk.n).fill(-1); blk.link[i] = this.addStr(o.link); }
  else if (blk.link) blk.link[i] = -1;
  /* 全空但「存在」的格仍要占位：否则快照里这一格会消失（与 putObj 经 live 保留存在性不一致） */
  const isEmpty = blk.tag[i] === 0 &&
    !(blk.f !== null && blk.f[i] >= 0) && !(blk.s !== null && blk.s[i] > 0) &&
    !(blk.cmt !== null && blk.cmt[i] >= 0) && !(blk.err !== null && blk.err[i] >= 0) &&
    !(blk.link !== null && blk.link[i] >= 0);
  if (isEmpty) { if (!blk.empty) blk.empty = new Uint8Array(blk.n); blk.empty[i] = 1; }
  else if (blk.empty) blk.empty[i] = 0;
  blk.rev++;
};
/* 覆盖写：先清掉该格的 live 覆盖，再直写列块。
   S6.19：读路径是「live 优先于列块」，若不先清掉 live 覆盖，
   直写列块的样式/值会被旧 live 对象盖住（写进去却读不出来）。
   选区级写操作用它取代逐格 ensureCell——后者会把整个选区物化成 live 活对象
   （30 万行 × 4 列实测多出 120 万个活对象、堆 +206 MB）。 */
/* 只改样式：写进列块的样式索引，不物化活对象、也不必重读其余字段。
   S6.19：选区级「设置单元格格式」原本逐格 ensureCell + 改样式，
   会把整个选区物化成 live 活对象（30 万行 × 4 列实测多出 120 万个、堆 +206 MB）。
   live 里的格仍**原地改**（与旧实现逐字一致，且不丢它的值）；
   其余的格直接把样式写进列块。 */
SheetStore.prototype.setStyleBulk = function (r, c, s) {
  const idx = r * this.maxc + c;
  const live = this.live.get(idx);
  if (live !== undefined) { live.s = s; return; }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (!blk.s) blk.s = new Int32Array(blk.n);
  blk.s[i] = s ? styleIdOf(s) : 0;
  blk.rev++;
};
/* 按「字段补丁」写一格：只改补丁里出现的字段，其余原样保留；**不物化 live 活对象**。
   S6.41：数列填充 / 不带格式填充 / 拖拽填充 / 超链接批注等批量写，
   原先逐格 ensureCell → 把整个目标范围物化成 live（读也物化：getCell 走 objRC）。
   patch 形如 { v:…, f:…, s:…, cmt:…, err:…, link:… }；未出现的字段保持原值。
   注意：传 null / undefined 的字段会被视为「显式清空」（putBulk 的语义）。 */
SheetStore.prototype.patchCell = function (r, c, patch, scratch) {
  const cur = this.readFields(r, c, scratch);
  for (const k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) cur[k] = patch[k];
  this.live.delete(r * this.maxc + c);
  this.putBulk(r, c, cur);
};
SheetStore.prototype.putBulkOverride = function (r, c, o) {
  this.live.delete(r * this.maxc + c);
  this.putBulk(r, c, o);
};
/* 一次性把行容量抬到 need（只增不减）。restore() 用它替代逐行 ensureRow：
   逐行扩容会把已建列块反复重建，30 万行时是 O(n²)。 */
SheetStore.prototype.ensureRows = function (need) {
  if (need <= this.maxr) return false;
  if (need > GRID_ROW_HARD) throw new RangeError('快照行数超过网格硬顶');
  return this.growRows(need);
};
SheetStore.prototype.addStr = function (s) {
  let id = this.strMap.get(s);
  if (id === undefined) { id = this.strTab.length; this.strTab.push(s); this.strMap.set(s, id); }
  return id;
};
/* 把 "行_列" 键解析成 idx（越界返回 -1）。热路径不走这里。 */
SheetStore.prototype.keyToIdx = function (k) {
  const u = k.indexOf('_');
  if (u < 0) return -1;
  const r = +k.slice(0, u), c = +k.slice(u + 1);
  if (!(r >= 0 && r < this.maxr && c >= 0 && c < this.maxc)) return -1;
  return r * this.maxc + c;
};
/* 该格是否「存在」（活对象或缓冲区任一非空字段） */
SheetStore.prototype.exists = function (idx) {
  if (idx < 0 || idx >= this.maxr * this.maxc) return false;
  if (this.live.has(idx)) return true;
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0;
  if (this.coldAt(c, b)) return true;
  const blk = this.readBlock(c, b);
  return !!blk && blkOcc(blk, r - b * STORE_BLK);
};
SheetStore.prototype.existsRC = function (r, c) { return this.exists(r * this.maxc + c); };
/* 解包缓冲区某位为普通单元格对象（可传入复用对象，避免遍历时大量临时分配） */
SheetStore.prototype.unpackInto = function (blk, i, o) {
  o.v = ''; o.f = ''; o.s = null; o.cmt = ''; o.err = null; o.link = '';
  if (blk.tag[i] === 1) o.v = blk.num[i];
  else if (blk.tag[i] === 2) o.v = this.strTab[blk.vstr[i]];
  if (blk.f !== null && blk.f[i] >= 0) o.f = this.strTab[blk.f[i]];
  if (blk.s !== null && blk.s[i] > 0) o.s = styleAtId(blk.s[i]);
  if (blk.cmt !== null && blk.cmt[i] >= 0) o.cmt = this.strTab[blk.cmt[i]];
  if (blk.err !== null && blk.err[i] >= 0) o.err = this.strTab[blk.err[i]];
  if (blk.link !== null && blk.link[i] >= 0) o.link = this.strTab[blk.link[i]];
  return o;
};
SheetStore.prototype.unpack = function (blk, i) {
  return this.unpackInto(blk, i, { v: '', f: '', s: null, cmt: '', err: null, link: '' });
};
/* 取活对象（不存在则按缓冲区解包一份并登记）；ensureCell 用这个「保证存在」 */
SheetStore.prototype.obj = function (idx) {
  let o = this.live.get(idx);
  if (o !== undefined) return o;
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  o = blk ? this.unpack(blk, r - b * STORE_BLK) : { v: '', f: '', s: null, cmt: '', err: null, link: '' };
  this.live.set(idx, o);
  return o;
};
SheetStore.prototype.objRC = function (r, c) { return this.obj(r * this.maxc + c); };
/* 删除某格（活对象与缓冲区一起清） */
SheetStore.prototype.remove = function (idx) {
  this.live.delete(idx);
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk) return;
  blk.rev++;
  const i = r - b * STORE_BLK;
  blk.tag[i] = 0; blk.num[i] = 0; blk.vstr[i] = -1;
  if (blk.f) blk.f[i] = -1; if (blk.s) blk.s[i] = 0;
  if (blk.cmt) blk.cmt[i] = -1; if (blk.err) blk.err[i] = -1; if (blk.link) blk.link[i] = -1;
  if (blk.empty) blk.empty[i] = 0;
  if (blk.winW) { blk.winW[i] = 0; blk.winD[i] = 0; }   /* 窗口状态一并清掉，避免删格后残留 */
};
SheetStore.prototype.removeRC = function (r, c) { this.remove(r * this.maxc + c); };
/* 整体写入一个普通单元格对象（cells[k] = obj 的落地） */
SheetStore.prototype.putObj = function (r, c, o) {
  const idx = r * this.maxc + c;
  if (o === null || o === undefined) { this.remove(idx); return; }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  const v = o.v;
  if (v === '' || v === null || v === undefined) { blk.tag[i] = 0; blk.num[i] = 0; blk.vstr[i] = -1; }
  else if (typeof v === 'number') { blk.tag[i] = 1; blk.num[i] = v; blk.vstr[i] = -1; }
  else { blk.tag[i] = 2; blk.vstr[i] = this.addStr(v); blk.num[i] = 0; }
  if (o.f) { if (!blk.f) blk.f = new Int32Array(blk.n).fill(-1); blk.f[i] = this.addStr(o.f); }
  else if (blk.f) blk.f[i] = -1;
  if (o.s) { if (!blk.s) blk.s = new Int32Array(blk.n); blk.s[i] = styleIdOf(o.s); }
  else if (blk.s) blk.s[i] = 0;
  if (o.cmt) { if (!blk.cmt) blk.cmt = new Int32Array(blk.n).fill(-1); blk.cmt[i] = this.addStr(o.cmt); }
  else if (blk.cmt) blk.cmt[i] = -1;
  if (o.err) { if (!blk.err) blk.err = new Int32Array(blk.n).fill(-1); blk.err[i] = this.addStr(o.err); }
  else if (blk.err) blk.err[i] = -1;
  if (o.link) { if (!blk.link) blk.link = new Int32Array(blk.n).fill(-1); blk.link[i] = this.addStr(o.link); }
  else if (blk.link) blk.link[i] = -1;
  blk.rev++;
  this.live.set(idx, o);
};
/* 遍历所有非空格：cb(r, c, obj)；先活对象、后缓冲区，避免重复。 */
/* S6.10 分片游标版：把「遍历所有非空格」拆成可推进的单元——
   live 活对象阶段每格一个单元，块阶段每个（列, 块）一个单元。
   顺序与原 each 完全一致（live 先、然后列序、块序、行序）。 */
SheetStore.prototype.eachCursor = function (cb) {
  this.assertHot();
  const maxc = this.maxc, self = this, nblk = this.nblk;
  const seen = new Set();
  const liveList = [];
  this.live.forEach(function (o, idx) { seen.add(idx); liveList.push(idx); }, this);
  let phase = 0, li = 0, c = 0, b = 0;
  return {
    step: function () {
      if (phase === 0) {
        if (li >= liveList.length) { phase = 1; return true; }
        const idx = liveList[li++], r = (idx / maxc) | 0;
        cb(r, idx - r * maxc, self.live.get(idx));
        return true;
      }
      if (phase === 2) return false;
      while (c < maxc) {
        const col = self.cols[c];
        if (b >= nblk) { c++; b = 0; continue; }
        const blk = col ? col[b] : null;
        const base = b * STORE_BLK;
        b++;
        if (!blk) continue;
        const n = blk.n;
        for (let i = 0; i < n; i++) {
          if (!blkOcc(blk, i)) continue;
          const r = base + i, idx = r * maxc + c;
          if (seen.has(idx)) continue;
          cb(r, c, self.unpack(blk, i));
        }
        return true;                        /* 一个块为一个工作单元 */
      }
      phase = 2;
      return false;
    }
  };
};
SheetStore.prototype.each = function (cb) {
  const cur = this.eachCursor(cb);
  while (cur.step()) { /* 排干游标：与改造前逐格一致 */ }
};
/* 遍历所有「公式格」（cb(r, c, idx)；includeErr 为真时把只有错误码的格子也算上）。
   与 each() 的区别是它不需要把某格解包成对象——批量重算（recalcGraphAll / recalcAllLegacy）
   只需要知道「哪些格是公式」，30 万格若都走 unpack() 就会白造 30 万个临时对象，
   还要额外维护一个 seen 集合去重。这里直接读块内的 f / err 索引数组：
   blk.f === null 的列块整块跳过，真稀疏时几乎不做事；live 里的格子已在上面 forEach 处理过，
   块侧用 live.has 做针对性去重（只对真有公式/错误的位调用）。 */
/* S6.9 分片游标版：把公式格遍历拆成可推进的「工作单元」——
   live 活对象阶段每格一个单元，块阶段每个（列, 块）一个单元。
   顺序与原 eachFormula 完全一致（live 先、然后列序、块序、行序），
   因此同步排干与异步分片的结果逐格相同。 */
SheetStore.prototype.eachFormulaCursor = function (cb, includeErr) {
  this.assertHot();
  const maxc = this.maxc, self = this, nblk = this.nblk;
  /* live 阶段：保留 live.forEach 的插入顺序（与原实现一致，不能改成 idx 升序） */
  const liveList = [];
  this.live.forEach(function (o, idx) {
    if (o.f || (includeErr && o.err)) liveList.push(idx);
  });
  let phase = 0, li = 0, c = 0, b = 0;
  return {
    /* 处理一个工作单元；返回 true 表示后面还有 */
    step: function () {
      if (phase === 0) {
        if (li >= liveList.length) { phase = 1; return true; }
        const idx = liveList[li++], r = (idx / maxc) | 0;
        cb(r, idx - r * maxc, idx);
        return true;
      }
      if (phase === 2) return false;
      while (c < maxc) {
        const col = self.cols[c];
        if (b >= nblk) { c++; b = 0; continue; }
        const blk = col ? col[b] : null;
        const base = b * STORE_BLK;
        b++;
        if (!blk) continue;
        const hasF = blk.f !== null, hasE = includeErr && blk.err !== null;
        if (!hasF && !hasE) continue;
        const n = blk.n;
        for (let i = 0; i < n; i++) {
          if (!(hasF && blk.f[i] >= 0) && !(hasE && blk.err[i] >= 0)) continue;
          const r = base + i, idx = r * maxc + c;
          if (self.live.has(idx)) continue;    /* 活对象已在上面处理 */
          cb(r, c, idx);
        }
        return true;                          /* 一个块为一个工作单元 */
      }
      phase = 2;
      return false;
    }
  };
};
SheetStore.prototype.eachFormula = function (cb, includeErr) {
  const cur = this.eachFormulaCursor(cb, includeErr);
  while (cur.step()) { /* 排干游标：与改造前逐格一致 */ }
};
/* 所有非空格的 "行_列" 键（供 Object.keys / for..in）。
   顺序固定按 (行, 列) 升序：内部既有活对象、又有分块缓冲，遍历顺序天然与当初写入顺序不同，
   若不排序，两次快照（snapshot → restore → snapshot）会因键序不同而序列化出不同字符串。 */
/* 已用单元格数：不物化对象、不拼键字符串。
   S6.17：原先各处用 Object.keys(s.cells).length 统计——那会经代理的 ownKeys
   现拼出全部键字符串（30 万行 × 4 列实测 3516 ms），随后任何属性访问还会
   经 obj() 把 120 万个格**物化成 live 活对象**。这里直接按块计数。 */
/* 矩形范围内的非空格遍历（不物化对象、不拼键字符串）。
   S6.18：选区级操作若逐格调 getCell，会把整个选区**物化成 live 活对象**
   （30 万行 × 4 列实测多出 120 万个活对象、堆 +206 MB）。
   只读扫描改用本方法；确实要改的格再单独物化。 */
SheetStore.prototype.eachInRange = function (r1, c1, r2, c2, cb) {
  this.assertHot();
  const maxc = this.maxc;
  if (r2 < r1 || c2 < c1) return;
  const seen = new Set();
  this.live.forEach(function (o, idx) {
    const r = (idx / maxc) | 0, c = idx - r * maxc;
    if (r < r1 || r > r2 || c < c1 || c > c2) return;
    seen.add(idx);
    cb(r, c, o);
  });
  for (let c = c1; c <= c2 && c < maxc; c++) {
    const col = this.cols[c];
    if (!col) continue;
    const b0 = Math.max(0, (r1 / STORE_BLK) | 0), b1 = Math.min(this.nblk - 1, (r2 / STORE_BLK) | 0);
    for (let b = b0; b <= b1; b++) {
      const blk = col[b];
      if (!blk) continue;
      const base = b * STORE_BLK;
      const lo = Math.max(0, r1 - base), hi = Math.min(blk.n - 1, r2 - base);
      for (let i = lo; i <= hi; i++) {
        if (!blkOcc(blk, i)) continue;
        const idx = (base + i) * maxc + c;
        if (seen.has(idx)) continue;
        cb(base + i, c, this.unpack(blk, i));
      }
    }
  }
};
SheetStore.prototype.countCells = function () {
  let n = 0;
  const seen = new Set();
  this.live.forEach(function (o, idx) { seen.add(idx); n++; });
  for (let c = 0; c < this.maxc; c++) {
    const col = this.cols[c];
    if (!col) continue;
    for (let b = 0; b < this.nblk; b++) {
      const blk = col[b];
      if (!blk) continue;
      for (let i = 0; i < blk.n; i++) {
        if (!blkOcc(blk, i)) continue;
        const idx = (b * STORE_BLK + i) * this.maxc + c;
        if (seen.has(idx)) continue;
        n++;
      }
    }
  }
  return n;
};
SheetStore.prototype.keys = function () {
  const maxc = this.maxc, arr = [];
  this.each(function (r, c) { arr.push(r * maxc + c); });
  arr.sort(function (a, b) { return a - b; });
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) { const v = arr[i], r = (v / maxc) | 0; out[i] = r + '_' + (v - r * maxc); }
  return out;
};
/* 导出为纯对象（快照用）：不物化活对象，避免整簿序列化时弹出几十万个临时对象 */
SheetStore.prototype.toPlain = function () {
  const ks = this.keys(), o = {};
  for (let i = 0; i < ks.length; i++) {
    const k = ks[i], u = k.indexOf('_'), r = +k.slice(0, u), c = +k.slice(u + 1);
    const cell = { v: this.readV(r, c), f: this.readF(r, c), s: this.readS(r, c), cmt: this.readCmt(r, c), err: this.readErr(r, c), link: this.readLink(r, c) };
    if (cell.err == null) delete cell.err;
    if (cell.link === '') delete cell.link;
    o[k] = cell;
  }
  return o;
};
/* 需要转义的字符：引号、反斜杠、控制字符、孤立代理项。
   命中才退回 JSON.stringify，否则直接「引号 + 原文 + 引号」——对绝大多数文本更快。 */
const JSON_NEEDS_ESC = /["\\\u0000-\u001f\ud800-\udfff]/;
/* 常见单元格（只有值，其余字段为空）的固定尾巴；与 toPlain() 对象逐字段等价 */
const CELL_EMPTY_TAIL = ',"f":"","s":null,"cmt":""}';
/* 按 JSON.stringify 语义序列化字符串；''、null 与数字单独短路。 */
function jsonTextOf(s) {
  if (s === undefined || s === null) return 'null';
  if (s === '') return '""';
  return JSON_NEEDS_ESC.test(s) ? JSON.stringify(s) : '"' + s + '"';
}
/* 流式生成 cells 的 JSON（整簿快照用）——S4.1
 * 旧路径 toPlain() 会先为每个非空格物化一个 { v, f, s, cmt, err, link } 对象，再交给
 * JSON.stringify：120 万格时 toPlain 自身约 1.5 s（往同一个对象里插 120 万键会退化成字典模式），
 * 序列化再约 1.2 s，且几十万个临时对象同时压在堆上。
 * 这里按「行块 → 列」逐格直接拼接字符串：
 *   · 遍历顺序与 keys() 一致（行、列升序），「快照 → 还原 → 快照」得到的字符串仍然稳定；
 *   · 只复用同一个读取对象 scratch，不创建整簿中间对象；
 *   · 字段书写顺序与 toPlain() 的单元格对象完全相同（v, f, s, cmt, err, link），取值逐字段等价，
 *     因此输出与 JSON.stringify(toPlain()) 逐字节一致，外部 JSON 格式不变；
 *   · 常见格（只有值）走固定尾巴常量，避免每格重复拼 5 个空字段。
 *   · 拼接策略：所有单元格片段先进同一个数组，最后一次性 join。三种写法实测（30 万行 × 4 列 =
 *     120 万格、88 MB 输出）——逐格 seg += 1260 ms；按行块先 join 再合并 814 ms（最快，但峰值
 *     RSS 852 MB）；单数组一次 join 1044 ms、峰值 RSS 658 MB。旧物化路径是 2535 ms / 735 MB。
 *     取「单数组一次 join」是速度与峰值内存的折中：比旧路径快 2.4 倍，峰值还略低，符合
 *     「内存峰值不增加」的验收前提。
 * 不变式：readV/readF/readS/readCmt/readErr/readLink 只返回 ''、数字、字符串、null 或
 *   池内冻结样式对象，不会是 undefined，故每个字段都能按 JSON.stringify 的语义安全序列化。
 */
/* S6.7 分片游标：把上面的单次大循环拆成「每次一行块（STORE_BLK 行）」的可推进游标。
   同步路径直接排干（输出逐字节不变），异步路径每 N 块让出一次主线程，
   避免整簿快照一次性独占线程 1 秒以上（实测 30 万行 × 4 列：snapshot() 阻塞 1210 ms）。 */
SheetStore.prototype.jsonCellsCursor = function (parts, styleCache) {
  this.assertHot();
  const maxc = this.maxc, maxr = this.maxr, nblk = this.nblk;
  const scratch = { v: '', f: '', s: null, cmt: '', err: null, link: '' };
  let liveIdx = null, li = 0;
  if (this.live.size) {                       /* 活对象按 idx 升序并入同一遍遍历，保持键序 */
    liveIdx = [];
    this.live.forEach(function (o, idx) { liveIdx.push(idx); });
    liveIdx.sort(function (a, b) { return a - b; });
  }
  /* 平铺进外部数组时不靠 join 的分隔符，逗号由本函数自己插入（首个片段前不加） */
  let first = true, b = 0;
  const self = this;
  return {
    totalBlocks: nblk,
    /* 处理下一个行块；返回 true 表示后面还有块 */
    step: function () {
      if (b >= nblk) return false;
      const base = b * STORE_BLK, bn = Math.min(STORE_BLK, maxr - base);
      for (let i = 0; i < bn; i++) {
        const r = base + i, rowBase = r * maxc;
        for (let c = 0; c < maxc; c++) {
          const idx = rowBase + c;
          let o;
          if (liveIdx !== null && li < liveIdx.length && liveIdx[li] === idx) { o = self.live.get(idx); li++; }
          else {
            const blk = self.cols[c][b];
            if (!blk || !blkOcc(blk, i)) continue;
            o = self.unpackInto(blk, i, scratch);
          }
          if (first) first = false; else parts.push(',');
          parts.push(cellJsonText(r, c, o, styleCache));
        }
      }
      b++;
      return b < nblk;
    },
    done: function () { return b >= nblk; }
  };
};
SheetStore.prototype.jsonCellsInto = function (parts, styleCache) {
  const cur = this.jsonCellsCursor(parts, styleCache);
  while (cur.step()) { /* 排干游标：与改造前逐字节一致 */ }
};
/* 单表 cells 的 JSON（自持 styleCache，供断言与外部单独取用）。整簿快照走 jsonCellsInto 平铺。 */
SheetStore.prototype.jsonCells = function () {
  const parts = [];
  this.jsonCellsInto(parts, new Map());
  return '{' + parts.join('') + '}';
};
/* 单个单元格 → JSON 片段。字段顺序必须与 toPlain() 的单元格对象一致（v, f, s, cmt, err, link） */
function cellJsonText(r, c, o, styleCache) {
  const v = o.v, f = o.f, s = o.s, cmt = o.cmt, err = o.err, link = o.link;
  const sv = typeof v === 'number' ? (isFinite(v) ? String(v) : 'null')
    : v === '' ? '""' : v == null ? 'null'
    : (JSON_NEEDS_ESC.test(v) ? JSON.stringify(v) : '"' + v + '"');
  /* 键由纯数字与下划线组成，无需转义，等价于 JSON.stringify('r_c') */
  const head = '"' + r + '_' + c + '":{"v":' + sv;
  if (f === '' && s === null && cmt === '' && err === null && link === '') return head + CELL_EMPTY_TAIL;
  let out = head + ',"f":' + jsonTextOf(f) + ',"s":' + (s == null ? 'null' : jsonStyleText(s, styleCache)) +
    ',"cmt":' + jsonTextOf(cmt);
  if (err != null) out += ',"err":' + jsonTextOf(err);
  if (link !== '') out += ',"link":' + jsonTextOf(link);
  return out + '}';
}
/* 池内样式是冻结且稳定的，按对象身份缓存序列化结果 */
function jsonStyleText(s, cache) {
  let j = cache.get(s);
  if (j === undefined) { j = JSON.stringify(s); cache.set(s, j); }
  return j;
}
/* 单张工作表的 JSON 片段推入 parts：先按 for..in 顺序输出元数据字段，再输出 cells
   （与原实现一致，cells 恒在最后）。逐字段 JSON.stringify，效果与 JSON.stringify(o) 相同；
   undefined / 函数值按 JSON 语义略过。平铺写法让整簿快照只产生一个最终大字符串。 */
function sheetJsonInto(parts, sh, styleCache) {
  let first = true;
  parts.push('{');
  for (const k in sh) {
    if (k === 'cells' || k.charAt(0) === '_') continue;
    const val = sh[k];
    if (val === undefined || typeof val === 'function') continue;
    if (!first) parts.push(',');
    parts.push(JSON.stringify(k) + ':' + JSON.stringify(val));
    first = false;
  }
  if (!first) parts.push(',');
  parts.push('"cells":{');
  sh._store.jsonCellsInto(parts, styleCache);
  parts.push('}');
  parts.push('}');
}
/* 整簿快照 JSON：{ "sheets": [...], "cur": N }。与 JSON.stringify({ sheets, cur }) 逐字节等价。
   styleCache 跨表共享（样式池是全局的，同款样式的 JSON 片段可复用）。 */
function snapshotJSON(arr, cur) {
  const parts = ['{"sheets":['];
  const styleCache = new Map();
  for (let i = 0; i < arr.length; i++) {
    if (i) parts.push(',');
    sheetJsonInto(parts, arr[i], styleCache);
  }
  /* W6：锁定区域作为顶层键持久化（为空时输出与旧版逐字节一致） */
  const _hasLocks = typeof LOCK_RANGES !== 'undefined' && Array.isArray(LOCK_RANGES) && LOCK_RANGES.length;
  parts.push(_hasLocks ? '],"locks":' + JSON.stringify(LOCK_RANGES) + ',"cur":' + JSON.stringify(cur) + '}' : '],"cur":' + JSON.stringify(cur) + '}');
  return parts.join('');
}
/* S6.7 异步分片整簿快照：与 snapshotJSON 输出逐字节一致，但每 N 个行块让出一次主线程。
   opts:
     chunkBlocks  每让出一次处理多少行块（默认 8；一个行块 = STORE_BLK 行）
     onProgress   进度回调 ({done, total, phase})，phase 为 'cells' / 'final'
     yieldTo      自定义让出实现（默认 setTimeout 0；测试可注入计数实现）
     signal       取消信号（只需有 .aborted 布尔字段）
   为什么要分片：实测 30 万行 × 4 列时同步 snapshot() 会独占主线程 1210 ms，
   期间浏览器无法重绘、滚动或响应点击。分片后单元格遍历被拆成小段，
   仅最后的「字符串物化」（parts.join）仍是一次 O(体积) 的操作——那一步无法拆，
   因为对外契约就是「一个完整 JSON 字符串」。 */
/* 让出主线程：优先 MessageChannel（浏览器里延迟最低，约 0.1 ms），
   Node 下用 setImmediate，均远快于 setTimeout(0)（浏览器嵌套 5 次后被钳到 4 ms）。 */
function defaultYieldToMain() {
  if (typeof MessageChannel === 'function') {
    if (!defaultYieldToMain._mc) {
      const mc = new MessageChannel();
      defaultYieldToMain._mc = mc;
      defaultYieldToMain._waiters = [];
      mc.port1.onmessage = function () {
        const w = defaultYieldToMain._waiters.shift();
        if (w) w();
      };
    }
    return new Promise(function (resolve) {
      defaultYieldToMain._waiters.push(resolve);
      defaultYieldToMain._mc.port2.postMessage(0);
    });
  }
  if (typeof setImmediate === 'function') return new Promise(function (resolve) { setImmediate(resolve); });
  return new Promise(function (resolve) { setTimeout(resolve, 0); });
}
/* S6.7 异步分片整簿快照：与 snapshotJSON 输出逐字节一致，但按时间预算切片让出主线程。
   opts:
     sliceMs      单个切片的时长预算（默认 12 ms）；到达预算即让出
     chunkBlocks   单个切片最多处理多少行块（默认 64，防止小块表频繁让出）
     onProgress   进度回调 ({done, total, phase})，phase 为 'cells' / 'final'
     yieldTo      自定义让出实现（默认见 defaultYieldToMain；测试可注入计数实现）
     signal       取消信号（只需有 .aborted 布尔字段）
   为什么要分片：实测 30 万行 × 4 列时同步 snapshot() 会独占主线程 1210 ms，
   期间浏览器无法重绘、滚动或响应点击。分片后单元格遍历被拆成小段，
   仅最后的「字符串物化」（parts.join）仍是一次 O(体积) 的操作——那一步无法拆，
   因为对外契约就是「一个完整 JSON 字符串」。
   为什么用时间预算而不是固定块数：固定块数在快机器上会让出过于频繁
   （实测 375 次 setTimeout 让出使总耗时 +43%），时间预算能自适应机器速度。 */
async function snapshotJSONAsync(arr, cur, opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const maxBlocks = o.chunkBlocks > 0 ? o.chunkBlocks : 64;
  const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  const styleCache = new Map();
  let totalBlocks = 0;
  for (let i = 0; i < arr.length; i++) totalBlocks += arr[i]._store.nblk;
  let blocksDone = 0;
  const parts = ['{"sheets":['];
  for (let i = 0; i < arr.length; i++) {
    if (i) parts.push(',');
    const sh = arr[i];
    /* 先输出该表元数据（与 sheetJsonInto 同序），再逐行块输出 cells */
    let first = true;
    parts.push('{');
    for (const k in sh) {
      if (k === 'cells' || k.charAt(0) === '_') continue;
      const val = sh[k];
      if (val === undefined || typeof val === 'function') continue;
      if (!first) parts.push(',');
      parts.push(JSON.stringify(k) + ':' + JSON.stringify(val));
      first = false;
    }
    if (!first) parts.push(',');
    parts.push('"cells":{');
    const cursor = sh._store.jsonCellsCursor(parts, styleCache);
    let sliceStart = Date.now(), blocksInSlice = 0;
    while (cursor.step()) {
      blocksDone++; blocksInSlice++;
      if (blocksInSlice >= maxBlocks || Date.now() - sliceStart >= sliceMs) {
        blocksInSlice = 0;
        if (onProgress) onProgress({ done: blocksDone, total: totalBlocks, phase: 'cells' });
        if (signal && signal.aborted) throw new Error('快照已取消');
        await yieldTo();
        /* 计时从让出结束后重新开始：让出本身的等待时间不应占用下一个切片的预算，
           否则切片会越切越短、让出次数指数上升（实测 3000 块被切成 381 片）。 */
        sliceStart = Date.now();
      }
    }
    parts.push('}');
    parts.push('}');
  }
  /* W6：锁定区域作为顶层键持久化（为空时输出与旧版逐字节一致） */
  const _hasLocks = typeof LOCK_RANGES !== 'undefined' && Array.isArray(LOCK_RANGES) && LOCK_RANGES.length;
  parts.push(_hasLocks ? '],"locks":' + JSON.stringify(LOCK_RANGES) + ',"cur":' + JSON.stringify(cur) + '}' : '],"cur":' + JSON.stringify(cur) + '}');
  if (onProgress) onProgress({ done: totalBlocks, total: totalBlocks, phase: 'cells' });
  /* 字符串物化：一次性把片段拼成完整 JSON（对外契约要求单个字符串，无法再拆） */
  const out = parts.join('');
  if (onProgress) onProgress({ done: totalBlocks, total: totalBlocks, phase: 'final' });
  return out;
}/* 差分结算用：读取某格的「结构」（不存在返回 null），样式取池内冻结对象 */
SheetStore.prototype.readStruct = function (r, c) {
  const idx = r * this.maxc + c, o = this.live.get(idx);
  if (o !== undefined) {
    const empty = (o.v === '' || o.v === null || o.v === undefined) && !o.f && !o.s && !o.cmt && !o.err && !o.link;
    return empty ? null : cellStruct(o);
  }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk) return null;
  const i = r - b * STORE_BLK;
  if (!blkOcc(blk, i)) return null;
  return cellStruct(this.unpack(blk, i));
};
/* 直读：值（live 优先，其后是数值/文本缓冲区） */
SheetStore.prototype.readV = function (r, c) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) return o.v; }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk) return '';
  const i = r - b * STORE_BLK;
  if (blk.tag[i] === 1) return blk.num[i];
  if (blk.tag[i] === 2) return this.strTab[blk.vstr[i]];
  return '';
};
/* 一次解析列块，读出该格的全部字段。
   S6.24：逐字段调用读接口（readV/readF/readS/…）会为每个字段各解析一次列块，
   选区级操作里这是主要开销；本方法把解析收成一次。 */
SheetStore.prototype.readFields = function (r, c, scratch) {
  const idx = r * this.maxc + c;
  if (this.live.size) {
    const o = this.live.get(idx);
    if (o !== undefined) {
      if (!scratch) return { v: o.v, f: o.f, s: o.s, cmt: o.cmt, err: o.err, link: o.link };
      scratch.v = o.v; scratch.f = o.f; scratch.s = o.s; scratch.cmt = o.cmt; scratch.err = o.err; scratch.link = o.link;
      return scratch;
    }
  }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  const out = scratch || { v: '', f: '', s: null, cmt: '', err: null, link: '' };
  out.v = ''; out.f = ''; out.s = null; out.cmt = ''; out.err = null; out.link = '';
  if (!blk) return out;
  const i = r - b * STORE_BLK;
  if (blk.tag[i] === 1) out.v = blk.num[i];
  else if (blk.tag[i] === 2) out.v = this.strTab[blk.vstr[i]];
  if (blk.f !== null && blk.f[i] >= 0) out.f = this.strTab[blk.f[i]];
  if (blk.s !== null && blk.s[i] > 0) out.s = styleAtId(blk.s[i]);
  if (blk.cmt !== null && blk.cmt[i] >= 0) out.cmt = this.strTab[blk.cmt[i]];
  if (blk.err !== null && blk.err[i] >= 0) out.err = this.strTab[blk.err[i]];
  if (blk.link !== null && blk.link[i] >= 0) out.link = this.strTab[blk.link[i]];
  return out;
};
SheetStore.prototype.readF = function (r, c) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) return o.f; }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk || blk.f === null) return '';
  const v = blk.f[r - b * STORE_BLK];
  return v >= 0 ? this.strTab[v] : '';
};
SheetStore.prototype.readErr = function (r, c) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) return o.err; }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk || blk.err === null) return null;
  const v = blk.err[r - b * STORE_BLK];
  return v >= 0 ? this.strTab[v] : null;
};
SheetStore.prototype.readS = function (r, c) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) return o.s; }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk || blk.s === null) return null;
  return styleAtId(blk.s[r - b * STORE_BLK]);
};
SheetStore.prototype.readCmt = function (r, c) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) return o.cmt; }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk || blk.cmt === null) return '';
  const v = blk.cmt[r - b * STORE_BLK];
  return v >= 0 ? this.strTab[v] : '';
};
SheetStore.prototype.readLink = function (r, c) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) return o.link; }
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  if (!blk || blk.link === null) return '';
  const v = blk.link[r - b * STORE_BLK];
  return v >= 0 ? this.strTab[v] : '';
};
/* 直写：有活对象写活对象，否则写缓冲区（求值写回 / 批量导入用，避免整表物化） */
SheetStore.prototype.writeV = function (r, c, v) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) { o.v = v; return; } }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (v === '' || v === null || v === undefined) { blk.tag[i] = 0; blk.num[i] = 0; blk.vstr[i] = -1; }
  else if (typeof v === 'number') { blk.tag[i] = 1; blk.num[i] = v; blk.vstr[i] = -1; }
  else { blk.tag[i] = 2; blk.vstr[i] = this.addStr(v); blk.num[i] = 0; }
  blk.rev++;
};
SheetStore.prototype.writeF = function (r, c, f) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) { o.f = f; return; } }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (f) { if (!blk.f) blk.f = new Int32Array(blk.n).fill(-1); blk.f[i] = this.addStr(f); }
  else if (blk.f) blk.f[i] = -1;
  blk.rev++;
};
SheetStore.prototype.writeErr = function (r, c, e) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) { o.err = e; return; } }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (e) { if (!blk.err) blk.err = new Int32Array(blk.n).fill(-1); blk.err[i] = this.addStr(e); }
  else if (blk.err) blk.err[i] = -1;
  blk.rev++;
};
SheetStore.prototype.writeS = function (r, c, s) {
  const idx = r * this.maxc + c;
  if (this.live.size) { const o = this.live.get(idx); if (o !== undefined) { o.s = s; return; } }
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (s) { if (!blk.s) blk.s = new Int32Array(blk.n); blk.s[i] = styleIdOf(s); }
  else if (blk.s) blk.s[i] = 0;
  blk.rev++;
};
/* 求值窗口状态（S3 的 _win/_done）
   -----------------------------------------------------------------------
   原先放在 idx → { w, d } 的 Map 上。全量重算里每一格都要 winOf / doneOf /
   setWin / setDone 各一次，Map 的哈希查找、以及 setWin 首次还要 new 一个 { w, d }
   对象，是热路径上最容易被忽略的固定开销（30 万公式格 = 上百万次 Map 操作 +
   几十万个短命对象），而 this.win.clear() 又要整体回收一次 Map。
   改为寄存在列块内的两个 Uint32Array（惰性分配，与窗口状态同生命周期）：
     · winOf / doneOf 只是「定位块 + 下标读数组」，无哈希、无对象；
     · 窗口号 recalcWin 单调自增，数组初值 0 天然表示「未被任何窗口接管」，
       因此开新窗口时无需清空——换一个尚未用过的窗口号，上一轮状态整体失效；
     · 状态寄存在块上而非单元格对象上，所以活对象（live）与缓冲区都能覆盖，
       且下划线风格的生命周期与快照解耦（这两个数组不参与任何序列化）。 */
SheetStore.prototype.winOf = function (idx) {
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  return blk && blk.winW !== null ? blk.winW[r - b * STORE_BLK] : 0;
};
SheetStore.prototype.doneOf = function (idx) {
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0, blk = this.readBlock(c, b);
  return blk && blk.winD !== null ? blk.winD[r - b * STORE_BLK] : 0;
};
SheetStore.prototype.setWin = function (idx, v) {
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (blk.winW === null) blk.winW = new Uint32Array(blk.n);
  if (blk.winD === null) blk.winD = new Uint32Array(blk.n);
  blk.winW[i] = v;
};
SheetStore.prototype.setDone = function (idx, v) {
  const r = (idx / this.maxc) | 0, c = idx - r * this.maxc;
  const b = (r / STORE_BLK) | 0, blk = this.blk(c, b, true), i = r - b * STORE_BLK;
  if (blk.winD === null) blk.winD = new Uint32Array(blk.n);
  blk.winD[i] = v;
};
/* 把活对象写回缓冲区并清空 live（把交互期物化出来的对象交还给紧凑存储） */
SheetStore.prototype.compact = function () {
  const self = this;
  this.live.forEach(function (o, idx) {
    const r = (idx / self.maxc) | 0, c = idx - r * self.maxc;
    self.putObj(r, c, o);
  });
  this.live.clear();
};
/* 冷块换出后重建字符串表：strTab/strMap 是表级资源，若不清理由已换出块
   独占的字符串，文本工作簿即使脱离类型化块也不会真正释放内存。 */
SheetStore.prototype.pruneStrings = function () {
  const old = this.strTab, next = [], map = new Map();
  function useString(s) {
    let id = map.get(s);
    if (id === undefined) { id = next.length; next.push(s); map.set(s, id); }
    return id;
  }
  function useId(id) { return id >= 0 && id < old.length ? useString(old[id]) : -1; }
  for (let c = 0; c < this.maxc; c++) for (let b = 0; b < this.nblk; b++) {
    const blk = this.cols[c][b];
    if (!blk) continue;
    for (let i = 0; i < blk.n; i++) {
      if (blk.tag[i] === 2) blk.vstr[i] = useId(blk.vstr[i]);
      if (blk.f && blk.f[i] >= 0) blk.f[i] = useId(blk.f[i]);
      if (blk.cmt && blk.cmt[i] >= 0) blk.cmt[i] = useId(blk.cmt[i]);
      if (blk.err && blk.err[i] >= 0) blk.err[i] = useId(blk.err[i]);
      if (blk.link && blk.link[i] >= 0) blk.link[i] = useId(blk.link[i]);
    }
  }
  this.live.forEach(function (o) {
    if (typeof o.v === 'string' && o.v) useString(o.v);
    if (o.f) useString(o.f); if (o.cmt) useString(o.cmt);
    if (o.err) useString(o.err); if (o.link) useString(o.link);
  });
  this.strTab = next; this.strMap = map;
};

/* cells 的对象视图：把「行_列」键的对象访问转发给 store，保留原语义 */
function makeCellsView(store) {
  const target = {};
  return new Proxy(target, {
    get(t, k) {
      if (typeof k !== 'string') return t[k];
      const idx = store.keyToIdx(k);
      if (idx < 0) return t[k];
      return store.exists(idx) ? store.obj(idx) : undefined;
    },
    set(t, k, v) {
      if (typeof k !== 'string') { t[k] = v; return true; }
      const idx = store.keyToIdx(k);
      if (idx < 0) { t[k] = v; return true; }
      const r = (idx / store.maxc) | 0;
      store.putObj(r, idx - r * store.maxc, v);
      return true;
    },
    has(t, k) {
      if (typeof k !== 'string') return k in t;
      const idx = store.keyToIdx(k);
      return idx >= 0 && store.exists(idx);
    },
    deleteProperty(t, k) {
      if (typeof k !== 'string') return delete t[k];
      const idx = store.keyToIdx(k);
      if (idx >= 0) store.remove(idx);
      return true;
    },
    ownKeys(t) { return store.keys().concat(Object.keys(t)); },
    getOwnPropertyDescriptor(t, k) {
      if (typeof k !== 'string') return Object.getOwnPropertyDescriptor(t, k);
      const idx = store.keyToIdx(k);
      if (idx < 0 || !store.exists(idx)) return undefined;
      return { value: store.obj(idx), writable: true, enumerable: true, configurable: true };
    },
  });
}

function mkSheet(name) {
  const store = new SheetStore(MAXR, MAXC);
  return {
    name: name, cells: makeCellsView(store), _store: store, cw: {}, rh: {}, merges: [], freeze: { r: 0, c: 0 },
    filters: {}, dv: {}, conds: [], sel: { r1: 0, c1: 0, r2: 0, c2: 0 }, active: { r: 0, c: 0 },
    gridlines: true, headingsOn: true
  };
}
/* S6.11 全局忙碌闸门：全表异步操作（排序/重算/快照）执行期间禁止用户改动数据。
   同步版本整段跑在一个同步块里，用户不可能插进来；异步分片后这个窗口变长，
   必须显式挡住编辑与撤销，否则「取数 → 写回」之间用户改的格子会被覆盖。 */
/* 用**计数器**而不是布尔量：两个全表异步操作可能重叠（例如保存与排序），
   布尔量会让先结束的那个把闸门放掉，另一个还在跑时用户就能编辑了。
   S6.46（B2）后计数器由 rsRunWrite 内部自动维护，外部仅剩兼容层。 */
let rsBusyCount = 0;
function rsBusyEnter() { rsBusyCount++; }
function rsBusyLeave() { if (rsBusyCount > 0) rsBusyCount--; }
/* 兼容旧调用点：true = 进入，false = 离开 */
function rsSetBusy(v) { if (v) rsBusyEnter(); else rsBusyLeave(); }
/* B2：单一写入口——所有全表写操作（排序 / 结构 / 全量重算 / 保存）经此串行化。
   原先是「计数闸门 + 逐入口记得配对 enter/leave」：两个全表异步操作可重叠、
   漏配对就永久忙碌。入口内 FIFO promise 链保证串行；闸门计数降为兼容层
   （由入口自动 enter/leave）。链尾只挂「不会 reject 的尾巴」：一次写失败
   不会卡死后续所有写操作 ✓ */
let rsWriteChain = Promise.resolve();
function rsRunWrite(label, fn, opts) {
  opts = opts || {};
  /* 调用即置闸：排队等待期间同样挡住编辑（快照一致性从「发起」点开始保证） */
  if (typeof rsBusyEnter === 'function') rsBusyEnter();
  const run = rsWriteChain.then(function () {
    return Promise.resolve()
      .then(function () { return fn(opts.signal); })
      .then(function (v) { if (typeof rsBusyLeave === 'function') rsBusyLeave(); return v; },
            function (e) { if (typeof rsBusyLeave === 'function') rsBusyLeave(); throw e; });
  });
  rsWriteChain = run.then(function () {}, function () {});
  return run;
}
/* 改了多个格、必须全量重算的命令的统一出口：
   置忙碌闸门 → 异步全量重算（不独占主线程）→ 释放闸门 → 续接回调。
   S6.33：原先这些命令直接调同步 recalcAll()，在 10 万公式格的工作簿上
   每次都独占主线程约 421 ms；改异步后界面可继续响应。
   S6.46（B2）：闸门与串行化交给 rsRunWrite——并发调用串行排队而非被拒，
   续接回调仍在闸门释放**之后**执行（渲染时用户已可继续操作）。 */
function rsRecalcThen(then, opts) {
  return rsRunWrite('recalc', function (signal) {
    const o = opts || {};
    o.signal = signal;
    return typeof recalcAllAsync === 'function' ? recalcAllAsync(o) : Promise.resolve(recalcAll());
  }).then(function () { if (then) then(); });
}
function rsIsBusy() { return rsBusyCount > 0; }
function CS() { return sheets[curSheet]; }
/* 会话级逐表重算的受控切表入口（S6 会话状态写路径白名单）：
   跨表/全量重算迭代器需要临时切换当前表并在 finally 还原，直接写 curSheet
   会被 test/write-path-whitelist.assert.js 拦下，故把写路径收敛在本文件内。
   读：recalcSheetIndex()；写：recalcSwitchSheet(i)。 */
function recalcSheetIndex() { return curSheet; }
function recalcSwitchSheet(i) { curSheet = i; }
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
/* B4：脏块集合（块级聚合摘要缓存的失效标记）。与 dirtyKeys 同点维护——
   写入漏斗（getCell/ensureCell/markDirtyKey）同步登记「哪个 (列, 块) 变脏」，
   聚合路径按块 O(1) 判定，不必每次聚合遍历全部脏格。 */
let aggDirtyBlocks = new Set();
function markAggBlockDirty(sheetName, r, c) { aggDirtyBlocks.add(sheetName + '\u0001' + c + ':' + ((r / STORE_BLK) | 0)); }
function getCell(r, c) {
  const s = CS(), st = s._store;
  if (!st.existsRC(r, c)) return null;
  if (dirtyKeys !== null) { dirtyKeys.add(s.name + '\u0001' + r + '_' + c); markAggBlockDirty(s.name, r, c); }
  return st.objRC(r, c);
}
function ensureCell(r, c) {
  const s = CS();
  if (dirtyKeys !== null) { dirtyKeys.add(s.name + '\u0001' + r + '_' + c); markAggBlockDirty(s.name, r, c); }
  return s._store.objRC(r, c);
}
/* 给「不经 getCell / ensureCell 直接改 cells」的少数位置补记脏（删除、挪动、批量改写） */
function markDirtyKey(sheetName, key) {
  if (dirtyKeys !== null) {
    dirtyKeys.add(sheetName + '\u0001' + key);
    const i = key.indexOf('_'), m = /^(\d+)_(\d+)$/.exec(key);
    if (m) markAggBlockDirty(sheetName, +m[1], +m[2]);
  }
}
function hasCell(r, c) { return CS()._store.existsRC(r, c); }
function cw(c) { return (CS().cw[c] || COL_W) * viewScale; }
function rh(r) { const s = CS(); return (s.hideRows && s.hideRows[r]) ? 0 : (s.rh[r] || ROW_H) * viewScale; }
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
      sameLayoutMap(s.cw, s._layoutCw) && sameLayoutMap(s.rh, s._layoutRh) &&
      sameLayoutMap(s.hideRows || {}, s._layoutHideRows || {})) return;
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
  s._layoutHideRows = Object.assign({}, s.hideRows || {});
  s._layoutScale = viewScale;
}
/* S6.62：网格行容量按需自动扩容（默认 500 行，超出即增，只增不减）。
   返回是否发生扩容；供写入入口在触碰边界前调用。
   每次按 256 行对齐并至少预留 +256 行，避免逐行写入时每行都触发一次 growRows
   （那会把 500→501→502… 变成 O(n²) 搬块）。
   受 GRID_ROW_HARD / GRID_CELL_HARD 双硬顶约束；触顶返回 false，由调用方诚实截断。 */
function ensureGridRows(need, cols) {
  if (!(need > MAXR)) return false;
  if (need > GRID_ROW_HARD) return false;
  const c = Math.max(1, cols || MAXC);
  if (need * c > GRID_CELL_HARD) return false;
  const step = Math.max(256, Math.ceil(MAXR * 0.5));
  let target = Math.ceil(need / 256) * 256;
  if (target < need + step) target = Math.ceil((need + step) / 256) * 256;
  setGridRows(Math.min(GRID_ROW_HARD, target));
  return true;
}
/* 只增行容量、不缩容；列数不变，因此 live/依赖图使用的 idx 不需要重映射。 */
function setGridRows(n) {
  n = Math.floor(Number(n));
  if (!isFinite(n)) throw new TypeError('行容量必须是有限数值');
  n = Math.max(500, Math.min(GRID_ROW_HARD, n));
  if (n <= MAXR) return MAXR;
  const old = MAXR;
  MAXR = n;
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i];
    if (s._store) s._store.growRows(n);
    s._cx = null; s._ry = null;
  }
  return old;
}
/* 已用格与常驻内存估算：只用于诊断，不把估算值冒充 process.memoryUsage 实测。 */
function usedCellsOf(st) {
  const seen = new Set();
  let n = 0;
  st.cold.forEach(function (meta) { n += meta.count || 0; });
  st.live.forEach(function (o, idx) { seen.add(idx); n++; });
  for (let c = 0; c < st.maxc; c++) for (let b = 0; b < st.nblk; b++) {
    const blk = st.cols[c][b];
    if (!blk) continue;
    const base = b * STORE_BLK;
    for (let i = 0; i < blk.n; i++) {
      if (!blkOcc(blk, i)) continue;
      const idx = (base + i) * st.maxc + c;
      if (!seen.has(idx)) n++;
    }
  }
  return n;
}
/* 常驻内存估算（S6.4 水位口径）。
   注意这不是 process.memoryUsage 的替代——它只算「本仓数据结构的常驻部分」，
   好处是可预测、可在浏览器里稳定复现；坏处是漏掉 JS 引擎自身开销。
   字符串按实测口径计：短字符串约 48 B 对象头 + 2 B/字符（V8 实测约 51 B/个），
   只按 2×字符数会低估 3~4 倍——120 万个文本格时差出约 300 MB。
   live 活对象按每格约 160 B 计（对象头 + 6 个字段 + Map 条目开销的实测均值量级）。 */
const MEM_STR_HEAD = 48, MEM_STR_CHAR = 2, MEM_LIVE_CELL = 160;
function sheetMemBytes(st) {
  let bytes = st.cold.size * 96 + st.loading.size * 96;
  for (let c = 0; c < st.maxc; c++) for (let b = 0; b < st.nblk; b++) {
    const blk = st.cols[c][b];
    if (!blk) continue;
    bytes += blk.tag.byteLength + blk.num.byteLength + blk.vstr.byteLength;
    if (blk.f) bytes += blk.f.byteLength; if (blk.s) bytes += blk.s.byteLength;
    if (blk.cmt) bytes += blk.cmt.byteLength; if (blk.err) bytes += blk.err.byteLength;
    if (blk.link) bytes += blk.link.byteLength;
    if (blk.winW) bytes += blk.winW.byteLength; if (blk.winD) bytes += blk.winD.byteLength;
  }
  let chars = 0;
  for (let i = 0; i < st.strTab.length; i++) chars += st.strTab[i].length;
  return bytes + st.strTab.length * MEM_STR_HEAD + chars * MEM_STR_CHAR + st.live.size * MEM_LIVE_CELL;
}
function memEstimate() {
  let bytes = 0;
  for (let i = 0; i < sheets.length; i++) bytes += sheetMemBytes(sheets[i]._store);
  return bytes;
}
function memReclaim() {
  let count = 0;
  for (let i = 0; i < sheets.length; i++) {
    const st = sheets[i]._store;
    count += st.live.size;
    st.compact();
  }
  return count;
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
   排序键与比较器（S6.1）
   -----------------------------------------------------------------------
   旧实现在比较器里反复 `String(x).localeCompare(String(y))`：每次比较都要做一次
   字符串转换 + 一次 locale 解析。现在：
     · sortValOf(v) 一次产出扁平键（数值或字符串），数值判定走 Number() 快路径，
       只有可能含 ￥/,，/% 时才走 asNum 的正则；
     · sortValCmp() 只做分支判断，文本通道复用加载期构造的唯一 Intl.Collator 实例
       （比较器内不再调用函数），纯数值列完全不进文本比较；
   语义与原实现一致：空值恒排在最后（与 desc 无关），两侧都是数值走数值比较，其余走
   文本比较。
   ======================================================================= */
let SORT_COLLATOR = null;
try {
  /* 进程内唯一实例：构造放在加载期，比较器不再为每次比较付一次函数调用 */
  if (typeof Intl === 'object' && typeof Intl.Collator === 'function') {
    SORT_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'variant' });
  }
} catch (e) { SORT_COLLATOR = null; }
function sortCollator() { return SORT_COLLATOR; }
/* 单元格显示值 → 排序键。n 非空表示该值应按数值排序，s 恒为字符串形态。 */
function sortKeyOf(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return { n: isFinite(v) ? v : null, s: String(v) };
  const s = String(v);
  const n = asNum(s);
  return { n: n, s: s };
}
function sortCmp(a, b, desc) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;                       /* 空值恒在最后，升降序都一样 */
  if (b === null) return -1;
  let r;
  if (a.n !== null && b.n !== null) r = a.n === b.n ? 0 : (a.n < b.n ? -1 : 1);
  else {
    const col = sortCollator();
    r = col ? col.compare(a.s, b.s) : (a.s < b.s ? -1 : (a.s > b.s ? 1 : 0));
  }
  return desc ? -r : r;
}
/* 数值判定快路径：先试 Number()；失败时只有可能含千分位 / 货币字符才走 asNum 的
   正则解析。30 万行量级上正则替换是主要成本，四个 indexOf 便宜得多。 */
function sortNumOf(s) {
  const n = Number(s);
  if (n === n) return n;
  /* 与 asNum 的正则字符集逐一对应：￥(U+FFE5) 半角逗号 全角逗号 百分号 */
  if (s.indexOf('\uffe5') < 0 && s.indexOf(',') < 0 && s.indexOf('\uff0c') < 0 && s.indexOf('%') < 0) return null;
  return asNum(s);
}
/* 大批量排序入口：返回排好序的「原下标」数组。
   与旧实现的差异只在成本，不在语义：
     · 键不逐行建对象，改为 Float64Array 数值 + 空值位图 + 原值引用；
     · 数值判定走快路径（Number() 不行才走 asNum 正则）；
     · 文本通道复用进程内唯一 Intl.Collator，且 String(字符串) 不复制；
     · 纯数值列完全不进文本比较。 */
/* 扁平排序键：数值或字符串（null 表示空值）。比较器不需要解包对象。 */
function sortValOf(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v === v ? v : String(v);
  /* 互证发现：布尔此前落到文本通道（sortValOf(true) === 'true'），
     与本项目自身的 asNum 口径（true → 1 / false → 0）矛盾——
     公式结果里的 TRUE / FALSE 会被排到所有数字之后、且按字母序排。
     对照树已在 S6.1 合并时补上这一缺口，这里对齐。 */
  if (typeof v === 'boolean') return v ? 1 : 0;
  const num = sortNumOf(String(v));
  return num === null ? String(v) : num;
}
/* 扁平键比较器：两侧都是数值走数值通道，其余走进程内唯一 Intl.Collator；
   空值恒在最后（与 desc 无关）。与旧「String(x).localeCompare(String(y))」的唯一差别是
   文本通道复用同一个 Collator 实例、且数值键不再被转成字符串后比较。 */
function sortValCmp(x, y, desc) {
  if (x === null || y === null) {
    if (x === null && y === null) return 0;
    return x === null ? 1 : -1;              /* 空值恒在最后，升降序都一样 */
  }
  let r;
  if (typeof x === 'number' && typeof y === 'number') {
    r = x === y ? 0 : (x < y ? -1 : 1);      /* 纯数值列：完全不进文本比较 */
  } else if (typeof x === 'string' && typeof y === 'string') {
    r = SORT_COLLATOR ? SORT_COLLATOR.compare(x, y) : (x < y ? -1 : (x > y ? 1 : 0));
  } else {
    const sx = String(x), sy = String(y);
    r = SORT_COLLATOR ? SORT_COLLATOR.compare(sx, sy) : (sx < sy ? -1 : (sx > sy ? 1 : 0));
  }
  return desc ? -r : r;
}

/* =======================================================================
   差分撤销的数据层（S1 止血 + S2 存储层适配）
   -----------------------------------------------------------------------
   撤销栈原先每层存一份「整簿 JSON」（实测 60.4 MB / 层，60 层最坏 3.6 GB）。
   下面这组纯函数把它拆成「只记本次操作真正改动过的格子 + 一小段工作表元数据」：
     · 单元格结构 = { v, f, s, cmt, err, link } 这 6 个可撤销字段；
     · s 现为池内冻结对象（internStyle），差分比较可直接命中引用相等；
     · 键 = 工作表名 + ':' + 单元格键，因此增删工作表也能被差分正确覆盖。
   放在 model.js 而非 history.js 的原因：① 这里是纯数据层、不依赖 DOM；
   ② 规模基准 test/bench.js 可以直接加载这些函数测真实成本，不必另写一份复刻实现。
   ======================================================================= */
function cellStruct(c) { return { v: c.v, f: c.f, s: internStyle(c.s), cmt: c.cmt, err: c.err, link: c.link }; }
function copyStruct(t) { return { v: t.v, f: t.f, s: internStyle(t.s), cmt: t.cmt, err: t.err, link: t.link }; }
function sameStruct(a, b) {
  if (a.v !== b.v || a.f !== b.f || a.cmt !== b.cmt || a.err !== b.err || a.link !== b.link) return false;
  if (a.s === b.s) return true;
  if (!a.s || !b.s) return false;
  return styleKeyOf(a.s) === styleKeyOf(b.s);
}
/* ===========================================================================
 * S6.45 撤销差分基线：列式存储（替代「每格一个 JS 对象」的 Map）
 * ---------------------------------------------------------------------------
 * 起因：原基线是 Map<"表名\0r_c", 单元格结构> —— **每个格子一个 JS 对象**。
 *   30 万行 × 4 列（120 万格）实测：构建 982 ms、堆 +174.6 MB（RSS 463 MB）。
 *   而构建发生在 pushUndo 里 → 主线程**冻结近一秒** ✗，内存也常驻 ✗。
 *
 * 做法：基线改存**列块副本**（类型化数组 ✓）—— 与工作表本身的存储同构 ✓：
 *   · 构建 = 复制各列块（memcpy ✓）→ 毫秒级 ✓；
 *   · 内存 = 类型化数组 ≈ 原表的 1/6 ✓；
 *   · 取「操作前」的值 = 基线存储的 readStruct（不物化 ✓）。
 *
 * 对外接口与原来的 Map **完全一致**（get / set / delete / forEach / size），
 * 调用方（opsFromDirty / rollBase / settleTop）无需改动 ✓。
 * =========================================================================== */
function cloneStoreBlock(blk) {
  const nb = new StoreBlock(blk.n);
  nb.rev = blk.rev;
  nb.tag.set(blk.tag); nb.num.set(blk.num); nb.vstr.set(blk.vstr);
  if (blk.f) nb.f = new Int32Array(blk.f);
  if (blk.s) nb.s = new Int32Array(blk.s);
  if (blk.cmt) nb.cmt = new Int32Array(blk.cmt);
  if (blk.err) nb.err = new Int32Array(blk.err);
  if (blk.link) nb.link = new Int32Array(blk.link);
  if (blk.empty) nb.empty = new Uint8Array(blk.empty);
  if (blk.winW) nb.winW = new Uint32Array(blk.winW);
  if (blk.winD) nb.winD = new Uint32Array(blk.winD);
  return nb;
}
/* 复制一张表的列块（含 live 活对象 → 写进副本的块） */
function cloneSheetStore(st) {
  const out = new SheetStore(st.maxr, st.maxc);
  out.strTab = st.strTab.slice();      /* 字符串表浅拷贝（字符串对象共享 ✓） */
  /* strMap 不复制：基线只在回滚少数格时新增字符串，让它按需增长即可 ✓
     （原来 120 万条 Map 条目正是内存大头 ✗） */
  for (let c = 0; c < st.maxc; c++) {
    const col = st.cols[c];
    if (!col) continue;
    const dst = out.cols[c];
    for (let b = 0; b < st.nblk; b++) {
      const blk = col[b];
      if (blk) dst[b] = cloneStoreBlock(blk);
    }
  }
  /* live 里的格（交互期未 compact）也要进基线：基线代表「操作前」的完整状态 ✓ */
  if (st.live.size) {
    st.live.forEach(function (o, idx) {
      const r = (idx / st.maxc) | 0, c = idx - r * st.maxc;
      out.putObj(r, c, o);
    });
    /* 关键：putObj 会把传入的对象登记进副本的 live 表 —— 必须清掉，
       否则副本仍引用**原表的活对象**，用户后续改 live 会串到基线里
       （H4 用例：原地改样式后撤销，样式恢复不了 ✓）。副本应当是纯块式的 ✓。 */
    out.live.clear();
  }
  return out;
}
/* 撤销差分基线：对调用方而言就是一个 Map（键为 "表名\0r_c"） */
function UndoBaseline() {
  this.maps = new Map();        /* 表名 → 列式副本 */
  this.count = 0;               /* 有效格数（近似 size ✓） */
}
UndoBaseline.prototype.get = function (key) {
  const cut = key.indexOf('\u0001');
  if (cut < 0) return null;
  const st = this.maps.get(key.slice(0, cut));
  if (!st) return null;
  const cellKey = key.slice(cut + 1);
  /* 畸形键（空行号/非数字）在 Map 版里就是「不存在」，列式版同样按不存在处理 ✓ */
  const m = /^([0-9]+)_([0-9]+)$/.exec(cellKey);
  if (!m) return null;
  const r = +m[1], c = +m[2];
  const col = st.cols[c];
  if (!col) return null;                 /* 该列从未分配 → 操作前不存在 ✓（不越界读） */
  const b = (r / STORE_BLK) | 0;
  if (!col[b]) return null;              /* 该块未分配 → 同上 ✓（不抛 TypeError） */
  return st.readStruct(r, c);
};
UndoBaseline.prototype.set = function (key, struct) {
  const cut = key.indexOf('\u0001');
  if (cut < 0) return;
  const nm = key.slice(0, cut);
  let st = this.maps.get(nm);
  if (!st) { st = new SheetStore(1, 1); this.maps.set(nm, st); }
  const cellKey = key.slice(cut + 1), u = cellKey.indexOf('_');
  if (u < 0) return;
  const r = +cellKey.slice(0, u), c = +cellKey.slice(u + 1);
  if (r >= st.maxr || c >= st.maxc) {         /* 行/列超出副本容量 → 扩容 */
    if (c >= st.maxc) { for (let i = st.maxc; i <= c; i++) st.cols.push(new Array(st.nblk).fill(null)); st.maxc = c + 1; }
    if (r >= st.maxr) st.ensureRows(r + 1);
  }
  st.putBulk(r, c, struct);
  this.count++;
  this._size = undefined;   /* size 惰性缓存失效，保持与 Map.size 一致 ✓ */
};
UndoBaseline.prototype.delete = function (key) {
  const cut = key.indexOf('\u0001');
  if (cut < 0) return;
  const st = this.maps.get(key.slice(0, cut));
  if (!st) return;
  const cellKey = key.slice(cut + 1);
  const m = /^([0-9]+)_([0-9]+)$/.exec(cellKey);
  if (!m) return;
  const r = +m[1], c = +m[2];
  const col = st.cols[c];
  if (!col) return;                      /* 该列从未分配 → 基线里没有这一格，不减计数 ✓ */
  const b = (r / STORE_BLK) | 0;
  if (!col[b]) return;                   /* 该块未分配 → 同上 ✓（不触发 readBlock 崩溃） */
  st.remove(r * st.maxc + c);
  this.count--;
};
UndoBaseline.prototype.forEach = function (cb) {
  this.maps.forEach(function (st, nm) {
    st.each(function (r, c, o) { cb(cellStruct(o), nm + '\u0001' + r + '_' + c); });
  });
};
/* size：惰性统计（没人频繁用；避免每次都遍历全部格） */
Object.defineProperty(UndoBaseline.prototype, 'size', {
  get: function () {
    if (this._size === undefined) {
      let n = 0;
      this.maps.forEach(function (st) { st.each(function () { n++; }); });
      this._size = n;
    }
    return this._size;
  }
});
/* 把所有工作表的所有非空格拍成差分基线（列式基线 ✓） */
function structOfSheets() {
  const b = new UndoBaseline();
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    if (sh._store) b.maps.set(sh.name, cloneSheetStore(sh._store));
  }
  return b;
}
/* 旧实现（保留作对照与回退依据）：Map 版基线 */
function structOfSheetsLegacy() {
  const m = new Map();
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    sh._store.each(function (r, c, o) { m.set(sh.name + '\u0001' + r + '_' + c, cellStruct(o)); });
  }
  return m;
}
/* S6.10 异步版差分基线：按时间预算切片让出主线程。
   30 万行 × 4 列的全量基线构建约 2.2 s，是排序等全表操作里最大的单次独占。
   注意：必须用「时间预算」而不是「每个单元让出一次」——
   live 活对象可能有百万级（整表改动后全在 live 里），逐单元让出会慢到不可用。 */
async function structOfSheetsAsync(opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  /* S6.45：与同步版一致，改用**列式基线**（原先异步版仍在建「每格一个对象」的 Map ✗，
     120 万格同样要 174 MB ✗）。复制列块是 memcpy 级操作，按块让出即可 ✓。 */
  const b = new UndoBaseline();
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    if (signal && signal.aborted) throw new Error('基线构建已取消');
    const st = sh._store;
    const copy = new SheetStore(st.maxr, st.maxc);
    copy.strTab = st.strTab.slice();
    let sliceStart = Date.now();
    for (let c = 0; c < st.maxc; c++) {
      const col = st.cols[c];
      if (col) for (let bi = 0; bi < st.nblk; bi++) if (col[bi]) copy.cols[c][bi] = cloneStoreBlock(col[bi]);
      if (Date.now() - sliceStart >= sliceMs) { await yieldTo(); sliceStart = Date.now(); }
    }
    if (st.live.size) {
      st.live.forEach(function (o2, idx) {
        const r = (idx / st.maxc) | 0, c2 = idx - r * st.maxc;
        copy.putObj(r, c2, o2);
      });
      copy.live.clear();   /* 同上：副本不留原表活对象引用 ✓ */
    }
    b.maps.set(sh.name, copy);
  }
  return b;
}
/* 由「脏集 + 增量基线」算出本次操作的差分（history.js 的 settleTop 调用它）。
   keys：getCell / ensureCell 在「pushUndo 到结算」窗口内登记过的「工作表名\u0001单元格键」；
   byName：工作表名 → 工作表对象或 cells 视图。顺带把基线更新到本次操作之后，供下一次结算使用。 */
function opsFromDirty(base, keys, byName, limit) {
  function afterOf(k) {
    const cut = k.indexOf('\u0001'), nm = k.slice(0, cut), key = k.slice(cut + 1);
    const sc = byName[nm];
    if (!sc) return null;
    if (sc._store) return sc._store.readStruct(+key.slice(0, key.indexOf('_')), +key.slice(key.indexOf('_') + 1));
    const cell = sc[key];
    return cell ? cellStruct(cell) : null;
  }
  /* 键数超限先无分配地核对真实差异，避免把「改回原值/只读触碰」误判为超限。
     只有实际变化也超限时才丢弃旧基线；下一次 pushUndo 再按当前状态重建。 */
  if (limit != null && keys.size > limit) {
    let changed = 0;
    keys.forEach(function (k) {
      if (changed > limit) return;
      const before = base.get(k) || null, after = afterOf(k);
      if ((before === null && after !== null) || (before !== null && after === null) ||
          (before !== null && after !== null && !sameStruct(before, after))) changed++;
    });
    if (changed > limit) return { ops: [], degraded: true, discardBase: true };
  }
  const ops = [];
  keys.forEach(function (k) {
    const before = base.get(k) || null, after = afterOf(k);
    if (before === null && after === null) return;
    if (before !== null && after !== null && sameStruct(before, after)) return;
    ops.push({ k: k, before: before ? copyStruct(before) : null, after: after ? copyStruct(after) : null });
    if (after !== null) base.set(k, cellStruct(after)); else base.delete(k);
  });
  return limit == null ? ops : { ops: ops, degraded: false };
}
/* S6.10 异步版差分计算：与 opsFromDirty 同语义，但逐键循环分片让出主线程。 */
async function opsFromDirtyAsync(base, keys, byName, limit, opts) {
  const o = opts || {};
  const sliceMs = o.sliceMs > 0 ? o.sliceMs : 12;
  const yieldTo = typeof o.yieldTo === 'function' ? o.yieldTo : defaultYieldToMain;
  const signal = o.signal || null;
  function afterOf(k) {
    const cut = k.indexOf('\u0001'), nm = k.slice(0, cut), key = k.slice(cut + 1);
    const sc = byName[nm];
    if (!sc) return null;
    if (sc._store) return sc._store.readStruct(+key.slice(0, key.indexOf('_')), +key.slice(key.indexOf('_') + 1));
    const cell = sc[key];
    return cell ? cellStruct(cell) : null;
  }
  /* 直接用迭代器遍历脏键集：避免 Array.from 复制百万级键（实测 240 万键要多占约 20 MB） */
  const total = keys.size;
  /* 超限预检：与同步版同样先无分配地核对真实差异 */
  if (limit != null && total > limit) {
    let changed = 0, sliceStart = Date.now();
    const it0 = keys.values();
    for (let i = 0; i < total; i++) {
      const k = it0.next().value;
      const before = base.get(k) || null, after = afterOf(k);
      if ((before === null && after !== null) || (before !== null && after === null) ||
          (before !== null && after !== null && !sameStruct(before, after))) changed++;
      if (changed > limit) break;
      if (Date.now() - sliceStart >= sliceMs) {
        if (signal && signal.aborted) throw new Error('差分结算已取消');
        await yieldTo();
        sliceStart = Date.now();
      }
    }
    if (changed > limit) return { ops: [], degraded: true, discardBase: true };
  }
  const ops = [];
  let sliceStart = Date.now();
  const it = keys.values();
  for (let i = 0; i < total; i++) {
    /* 让出检查必须在 continue 之前：否则「未变化的键」会把让出点整个跳过，
       整轮差分退化成一个同步大块（实测百万级脏键时独占 1 s 以上）。 */
    if (Date.now() - sliceStart >= sliceMs) {
      if (signal && signal.aborted) throw new Error('差分结算已取消');
      await yieldTo();
      sliceStart = Date.now();
    }
    const k = it.next().value;
    const before = base.get(k) || null, after = afterOf(k);
    if (before === null && after === null) continue;
    if (before !== null && after !== null && sameStruct(before, after)) continue;
    ops.push({ k: k, before: before ? copyStruct(before) : null, after: after ? copyStruct(after) : null });
    if (after !== null) base.set(k, cellStruct(after)); else base.delete(k);
  }
  return limit == null ? ops : { ops: ops, degraded: false };
}

/* 复合撤销必须先预检所有目标块，避免热格已改、冷格抛错形成部分操作。 */
function assertCellOpsLoaded(ops) {
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i], cut = op.k.indexOf('\u0001'), nm = op.k.slice(0, cut), key = op.k.slice(cut + 1);
    const u = key.indexOf('_'), r = +key.slice(0, u), c = +key.slice(u + 1);
    for (let j = 0; j < sheets.length; j++) {
      const st = sheets[j]._store;
      if (sheets[j].name === nm && st.coldAt(c, (r / STORE_BLK) | 0)) {
        const e = new Error('撤销目标包含未加载冷块，请先执行 blockOverflowLoadAll()');
        e.coldBlock = true; throw e;
      }
    }
  }
}
/* 按差分撤销（dir=-1，取 before）或重做（dir=1，取 after）：撤销与重做共用一条实现 */
function applyCellOps(ops, dir) {
  assertCellOpsLoaded(ops);
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i], cut = op.k.indexOf('\u0001');
    const nm = op.k.slice(0, cut), key = op.k.slice(cut + 1);
    const t = dir === 1 ? op.after : op.before;
    for (let j = 0; j < sheets.length; j++) {
      const sh = sheets[j];
      if (sh.name !== nm) continue;
      if (t === null) sh._store.remove(sh._store.keyToIdx(key));
      else {
        const u = key.indexOf('_');
        /* S6.23：改用 putBulkOverride 直写列块。putObj 虽也写列块，但还会把该格
           登记进 live——撤销一步涉及上万个格时，那一步就把上万个格塞进了 live。
           undo() 之后会 invalidateGraph()，依赖图本就要重建，不依赖 live 状态。 */
        sh._store.putBulkOverride(+key.slice(0, u), +key.slice(u + 1), copyStruct(t));
      }
      break;
    }
  }
}

/* =======================================================================
   S4.3.1 流式导入（CSV / TSV 文本）
   -----------------------------------------------------------------------
   原先只有「数据增强」对话框里一条整串路径：FileReader.readAsText 先把整个文件
   读成一个字符串，beParseCsv 再整体扫描，最后逐格 ensureCell / setCellInput。
   30 万行 × 4 列实测：解析 415 ms + 逐格写入 1888 ms = 2304 ms，堆增量 277.6 MB，
   且首屏必须等它全部跑完（期间界面无响应）。
   这里改为「按块喂入 + 逐行直写 store」：
     · csvScanner() 跨块保持解析状态（引号、双引号转义、CRLF、单独 CR、BOM）；
       分隔符未指定时先缓存首行再自动嗅探；
     · storeWriteRows() 把已完成的整行直接写进列块（writeV / writeF），不建中间整表、
       不为每格物化对象；文本按原样字符串写 v（与现有导入一致，数值由求值期的 asNum
       解析），以 = 开头写公式 f，由调用方统一 recalcAll；需要时登记撤销脏键；
     · 上层每喂一块就交还一次事件循环，首块处理完即可绘制首屏并推进度。
   30 万行 × 4 列同一档实测：1154 ms、堆增量 101.7 MB、首块 23 ms。
   ----------------------------------------------------------------------- */

/* 从一行文本推断分隔符：逗号 / 制表符 / 分号中「引号外」出现次数最多者。 */
function sniffDelim(line) {
  let comma = 0, tab = 0, semi = 0, inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i);
    if (inQ) { if (ch === '"') inQ = false; continue; }
    if (ch === '"') { inQ = true; continue; }
    if (ch === ',') comma++;
    else if (ch === '\t') tab++;
    else if (ch === ';') semi++;
  }
  if (tab > comma && tab >= semi) return '\t';
  if (semi > comma && semi > tab) return ';';
  return comma > 0 ? ',' : (tab > 0 ? '\t' : ',');
}

/* 增量 CSV 解析器。delim 传 null / 省略时，先缓存首行自动嗅探，再回头处理缓存。
   feed(chunk) 返回本块新完成的整行（二维字符串数组，行内空串表示空单元格）；
   end() 返回收尾余下的最后一行（无内容时为空数组）。 */
function csvScanner(delim) {
  let d = delim || null;
  let head = '';                       /* delim 未定时先攒首行 */
  let row = [], cell = '', inQ = false, first = true, pendCR = false;
  const out = [];
  function pushRow() { row.push(cell); cell = ''; out.push(row); row = []; }
  function consume(chunk) {
    const n = chunk.length;
    for (let i = 0; i < n; i++) {
      const ch = chunk.charAt(i);
      if (first) { first = false; if (ch === '\uFEFF') continue; }       /* 去 UTF-8 BOM */
      if (inQ) {                                                        /* 引号内原样累积 */
        if (ch === '"') { if (chunk.charAt(i + 1) === '"') { cell += '"'; i++; } else inQ = false; }
        else cell += ch;
        continue;
      }
      if (pendCR) {                                                     /* 上一块末尾留下的 CR */
        pendCR = false;
        if (ch === '\n') { pushRow(); continue; }                       /* CRLF 视为一次换行 */
        pushRow();                                                      /* 单独 CR 也换行 */
      }
      if (ch === '"') { inQ = true; continue; }
      if (ch === d) { row.push(cell); cell = ''; continue; }
      if (ch === '\n') { pushRow(); continue; }
      if (ch === '\r') { pendCR = true; continue; }
      cell += ch;
    }
    return out.splice(0, out.length);
  }
  return {
    feed: function (chunk) {
      if (d === null) {
        head += chunk;
        const nl = head.indexOf('\n');
        if (nl < 0 && head.length < 1048576) return [];                 /* 首行还没到齐 */
        d = nl < 0 ? ',' : sniffDelim(head.slice(0, nl));
        const buf = head; head = '';
        return consume(buf);
      }
      return consume(chunk);
    },
    end: function () {
      if (d === null) d = ',';
      if (cell !== '' || row.length) pushRow();
      return out.splice(0, out.length);
    }
  };
}

/* 把一批整行写进 store：从第 r0 行、第 c0 列起，越界即停。返回写入的行数。
   opts.dirty 为真时按 opts.sheetName 登记撤销脏键（差分撤销据此把本次导入整体回退）。
   默认仍返回写入行数（保持既有导入测试/基准契约）；opts.detail 为真时返回
   { written, truncated }，调用方据此判断是否被 MAXR/MAXC 截断。
   文本一律按原样字符串存（与现有导入一致），仅以 = 开头的写为公式。 */
function storeWriteRows(store, r0, c0, rows, opts) {
  const sheetName = opts && opts.dirty ? opts.sheetName : null;
  let written = 0, truncated = false;
  if (r0 + rows.length > store.maxr) {
    let cols = 0;
    for (let i = 0; i < rows.length; i++) cols = Math.max(cols, rows[i].length);
    if (typeof ensureGridRows === 'function') ensureGridRows(r0 + rows.length, c0 + cols);
  }
  for (let i = 0; i < rows.length; i++) {
    const r = r0 + i;
    if (r >= store.maxr) { truncated = true; break; }
    const row = rows[i];
    for (let j = 0; j < row.length; j++) {
      const c = c0 + j;
      if (c >= store.maxc) { truncated = true; break; }
      const t = row[j];
      if (t === '' || t === null || t === undefined) continue;
      if (t.charCodeAt(0) === 61) store.writeF(r, c, t);                /* '=' 开头视为公式 */
      else store.writeV(r, c, t);
      if (sheetName !== null) markDirtyKey(sheetName, r + '_' + c);
    }
    written++;
  }
  return opts && opts.detail ? { written: written, truncated: truncated } : written;
}

/* 清空一张工作表的全部单元格：直接换一个空 store（列宽 / 行高 / 合并等元数据保留）。
   先遍历旧格登记脏键，使「导入覆盖旧内容」这一步能被差分撤销整体回退。 */
function resetSheetCells(s) {
  s._store.each(function (r, c) { markDirtyKey(s.name, r + '_' + c); });
  s._store = new SheetStore(MAXR, MAXC);
  s.cells = makeCellsView(s._store);
}
