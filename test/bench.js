#!/usr/bin/env node
/* ===========================================================================
 * test/bench.js —— 大数据量基准（复刻现行数据模型，重算 / 视口 / 撤销走真实实现）
 * ---------------------------------------------------------------------------
 * 干什么
 *   量化「30 万行」量级下的存储、撤销、重算、视口、排序开销，作为
 *   docs/optimization-plan.md 与 docs/scale-s1-plan.md 的数字来源，也是 S1~S5 各阶段的验收口径。
 *
 * 运行
 *   node test/bench.js                         默认 30 万行 × 4 列
 *   BENCH_ROWS=50000 node test/bench.js        换规模
 *   BENCH_COLS=8 BENCH_FORMULAS=300000 node test/bench.js
 *   node --expose-gc test/bench.js             堆占用更精确
 *   node test/bench.js --save baseline.json   保存基线
 *   node test/bench.js --baseline b.json      与基线对比，劣化超阈值即 FAIL（退出 1）
 *
 * 关于「为什么必须走真实实现」
 *   早期版本把重算写成了内联的 value*2 循环（测出 358ms/轮），而真实调用
 *   js/formula.js 的 recalcAll()（tokenize + 递归下降求值）实测数千毫秒，相差一个数量级。
 *   同理，S1 的视口二分与差分撤销如果在基准里另写一份复刻，就会与产品代码漂移。
 *   因此这里通过 vm 加载真实的 model.js（含 idxAtOrAfter / structOfSheets / diffStruct /
 *   applyCellOps）与 formula.js，测量的就是产品实际跑的代码路径。
 * =========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
};
const ROWS = parseInt(process.env.BENCH_ROWS || '300000', 10);
const COLS = parseInt(process.env.BENCH_COLS || '4', 10);
const FML = Math.min(parseInt(process.env.BENCH_FORMULAS || '300000', 10), ROWS);
const SAVE = arg('save', '');
const BASE = arg('baseline', '');
const TOLERANCE = parseFloat(arg('tolerance', '1.35'));   /* 允许 35% 波动 */
const MIN_DELTA = 2;                                      /* 绝对增量门槛（ms），防亚毫秒误报 */

/* 目标值：见 docs/optimization-plan.md 第 8 节、docs/scale-s1-plan.md 第 3.4 / 6 节
   与 docs/scale-s3-plan.md 第 5 节 */
const BUDGET = {
  'store.heapMB': 300, 'undo.snapshotMs': 200, 'undo.snapshotStreamMs': 300,
  'undo.diffRestoreMs': 150, 'undo.diffStack60MB': 120,
  'calc.recalcMs': 2000, 'calc.edit1Ms': 16, 'calc.closure10kMs': 150,
  'viewport.layoutMs': 10, 'viewport.visRowsBinaryMs': 1,
  'sort.localeCompareMs': 100   /* 产品排序管线 @ 5 万键（默认 500 行全表）的目标 */
};

const MB = n => (n / 1048576).toFixed(1);
function heapMB() { return process.memoryUsage().heapUsed / 1048576; }
/* 三口径内存快照：类型化数组在 ArrayBuffer 里，不计入 heapUsed，
   因此只报 heap 会低估列式存储的真实占用、也看不出它的收益去向。 */
function memSnapshot() { const m = process.memoryUsage(); return { heap: m.heapUsed, ab: m.arrayBuffers || 0, rss: m.rss }; }
function gc() { if (global.gc) { global.gc(); global.gc(); } }
function now() { return Number(process.hrtime.bigint()) / 1e6; }
/* 多次采样取最小值：GC 只会让某次变慢、不会让某次变快，最小值最接近真实成本 */
function bestOf(n, fn) { let best = Infinity; for (let i = 0; i < n; i++) { gc(); const t = now(); fn(); const d = now() - t; if (d < best) best = d; } return best; }
const out = [];
const row = (label, value) => out.push([label, value]);

/* ---- 真实实现：把 model + formula 装进同一个 vm ---- */
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, RegExp, Error,
  TypeError, isNaN, parseInt, parseFloat
});
const ROOT = path.resolve(__dirname, '..');
for (const f of ['model.js', 'formula.js']) {
  let source = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
  /* 模型默认 MAXR=500，而基准要模拟 ROWS 行。若不改这里，=A501… 全是 #REF!，
     测到的只是预检拒绝速度而非正常公式吞吐；F2.2 的按需引用校验会因此被误判。 */
  if (f === 'model.js') source = source.replace('let MAXR = 500;', 'let MAXR = ' + Math.max(500, ROWS + 1) + ';');
  vm.runInContext(source, ctx, { filename: f });
}
const inVm = src => vm.runInContext(src, ctx, { filename: 'bench.js(vm)' });

console.log('=== ReScrub-light 大数据量基准（复刻现行数据模型，重算/视口/撤销走真实实现）===');
console.log('规模：' + ROWS.toLocaleString() + ' 行 × ' + COLS + ' 列 = ' + (ROWS * COLS).toLocaleString() +
            ' 个单元格，其中 ' + FML.toLocaleString() + ' 个公式格');
console.log('（如需精确堆占用，用 node --expose-gc test/bench.js 运行）\n');

/* ---- 1. 对象表存储 ---- */
gc(); const h0 = heapMB(); const t0 = now();
let cells = {};
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    cells[r + '_' + c] = { v: c === 0 ? r : ('文本' + r + '_' + c), f: '', s: null, cmt: '' };
  }
}
const tBuild = now() - t0; const h1 = heapMB();
row('对象表堆占用', (h1 - h0).toFixed(1) + ' MB（构建用时 ' + tBuild.toFixed(0) + ' ms）');

/* ---- 2. 整簿快照（低频路径：填充回退 / 流程起点 / 记录器 pre）---- */
const sheet = { name: 'Sheet1', cells: cells, cw: {}, rh: {}, merges: [] };
const snapSheet = { name: 'Sheet1', cells: {}, cw: {}, rh: {}, merges: [] };
gc(); const t1 = now();
const snap = JSON.stringify([snapSheet, sheet]);
const tSnap = now() - t1;
row('snapshot() 整簿序列化', tSnap.toFixed(0) + ' ms，JSON ' + MB(snap.length) + ' MB');

/* ---- 3. 整簿还原（低频路径）---- */
const t2 = now(); const back = JSON.parse(snap); const tRestore = now() - t2;
row('restore() 整簿还原（低频路径）', tRestore.toFixed(0) + ' ms');
if (!back || !back[1]) throw new Error('还原失败');

/* ---- 4. 全量显式重算（真实引擎，S3 拓扑一遍）----
   S3 后 recalcAll() 已从「固定 4 轮全表扫」改为「重建依赖图 + 拓扑一遍」，
   这里测的就是产品实际跑的这条路径。 */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
/* 只把公式格灌进引擎（灌 120 万个单元格太慢，而重算只碰公式格） */
inVm('(function(){var c=CS().cells;for(var r=0;r<' + FML + ';r++){c[r+"_0"]={v:r,f:"",s:null,cmt:""};c[r+"_1"]={v:0,f:"=A"+(r+1)+"*2",s:null,cmt:""};}})()');
const t3 = now();
inVm('recalcAll()');
const tRecalc = now() - t3;
row('recalcAll() 全量重算（S3 依赖递归一遍）', tRecalc.toFixed(0) + ' ms（原固定 4 轮约 ' + (tRecalc * 4).toFixed(0) + ' ms 量级）');

/* ---- 5. 单格编辑增量 + 万格闭包 ----
   S3 的编辑路径不再全表重算：setCellInput() 只重算「该格 + 依赖它的闭包」。 */
const t4 = now();
inVm('setCellInput(' + Math.floor(FML / 2) + ', 0, "编辑");');
const tEdit = now() - t4;
row('单格编辑（增量重算闭包）', tEdit.toFixed(2) + ' ms（原实现「编辑 1 格 + 全量重算」约 5400 ms）');
/* 万格闭包：1 万个公式格同时引用 A1，改 A1 触发 1 万格重算 */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
inVm('(function(){var c=CS().cells;c["0_0"]={v:1,f:"",s:null,cmt:""};for(var r=1;r<=10000;r++){c[r+"_0"]={v:0,f:"=A1*"+(r+1),s:null,cmt:""};}})()');
inVm('recalcAll()');
const t5 = now();
inVm('setCellInput(0, 0, 2);');
const t5ms = now() - t5;
row('1 万格闭包重算', t5ms.toFixed(2) + ' ms');

/* ---- 6. 视口（与重算统一使用放宽后的真实模型）---- */
const tLayout = now(); inVm('layout()'); const tLay = now() - tLayout;
row('layout() 建前缀和', tLay.toFixed(1) + ' ms');
/* 线性对照：复刻原实现「从 0 扫到命中」 */
const tLinear = now();
inVm('(function(){var s=CS(),ry=s._ry,st=3000000,h=700,r0=0;' +
     'for(var r=0;r<' + ROWS + ';r++){if(ry[r]+rh(r)>st){r0=r;break;}}' +
     'var r1=' + ROWS + '-1;for(var r=r0;r<' + ROWS + ';r++){if(ry[r]>st+h){r1=r-1;break;}}})()');
const tLin = now() - tLinear;
row('visRows() 线性扫描全表', tLin.toFixed(1) + ' ms（原实现，随 MAXR 线性增长）');
/* 二分：直接调用 model.js 的真实函数 idxAtOrAfter（与 render.js / interaction.js 同一实现） */
const tBin = now();
inVm('(function(){var s=CS(),ry=s._ry;idxAtOrAfter(ry,3000000,' + ROWS + ');idxAtOrAfter(ry,3000700,' + ROWS + ');})()');
const tBinary = now() - tBin;
row('visRows() 二分查找', tBinary.toFixed(2) + ' ms（S1 实现，O(log N)）');

/* ---- 7. 差分撤销（S1 主体）----
   真实调用 model.js 的 structOfSheets() / opsFromDirty() / applyCellOps()，
   即 history.js 撤销栈实际使用的同一组函数。结算只遍历「脏集」（本次操作碰过的格子），
   与全表大小无关；基线建成一次后按脏键增量维护，不再整表重建。 */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
inVm('(function(){var c=CS().cells;for(var r=0;r<' + ROWS + ';r++){for(var q=0;q<' + COLS + ';q++){c[r+"_"+q]={v:(q===0?r:("文本"+r+"_"+q)),f:"",s:null,cmt:""};}}})()');
const tBase = now(); inVm('var _s1base = structOfSheets();'); const tBaseMs = now() - tBase;
row('structOfSheets() 建基线（仅首次）', tBaseMs.toFixed(0) + ' ms（之后按脏键增量维护）');
/* 这两项是亚毫秒级，单次采样容易被一次 GC 顶到几百毫秒，取 3 次最小值才反映真实成本 */
const tOpMs = bestOf(3, function () {
  inVm('dirtyKeys = new Set(); ensureCell(150000, 0).v = "改";');
});
row('单格编辑（含记脏）', tOpMs.toFixed(3) + ' ms');
const tSetMs = bestOf(3, function () {
  inVm('var _byName = {}; for (var _i = 0; _i < sheets.length; _i++) _byName[sheets[_i].name] = sheets[_i].cells;' +
       'var _s1ops = opsFromDirty(_s1base, dirtyKeys, _byName);');
});
inVm('dirtyKeys = null;');
row('结算（脏集 → 差分）', tSetMs.toFixed(3) + ' ms（对照：全表比对约 2600 ms）');
const tApply = now(); inVm('applyCellOps(_s1ops, -1)'); const tApplyMs = now() - tApply;
row('applyCellOps() 撤销一次', tApplyMs.toFixed(2) + ' ms（只改差分里的格子）');
/* 每层栈字节：构造 n 格改动 → 结算 → 取 JSON 长度（基线增量复用，无需每次重建） */
function layerBytesOf(n) {
  inVm('dirtyKeys = new Set();');
  inVm('(function(){for(var i=0;i<' + n + ';i++){ensureCell(i,1).v="x"+i;}})()');
  return inVm('(function(){var m={};for(var j=0;j<sheets.length;j++)m[sheets[j].name]=sheets[j].cells;' +
              'var o=opsFromDirty(_s1base,dirtyKeys,m);dirtyKeys=null;return JSON.stringify(o).length;})()');
}
const L1 = layerBytesOf(1), L100 = layerBytesOf(100), L1000 = layerBytesOf(1000);
row('单层撤销内存（单格改动）', L1 + ' B/层（整簿快照为 ' + MB(snap.length) + ' MB/层）');
row('60 层栈（每层千格改动）', MB(L1000 * 60) + ' MB（对照整簿 ' + MB(snap.length * 60) + ' MB）');

/* ---- 8. 排序 ----
   口径说明（S6.1）：排序成本 = 键提取 + 比较。此前这里只跑一次比较、且紧跟 120 万格构建，
   GC 压力让单次数值偏高；现按本节统一的多次采样取最小值，并把「旧产品管线」与「新产品管线」
   放在同一份数据上对照（提取 + 比较都算）：
     · 旧：asNum（正则）提取 + 比较器内 String(x).localeCompare(String(y))；
     · 新：sortValOf（Number 快路径 + 字符预检）+ sortValCmp（预编译 Collator，纯数值列不进文本比较）。
   门禁只卡「产品实际工作档位」：默认容量 500 行的全表排序（5 万键）。30 万行合成数据保留为
   压力参考但不设门槛——纯非 ASCII 文本的比对成本由 ICU 决定，比较器写法无法把它压进 100 ms。 */
gc();
const mkSort = n => '(function(){var a=[];for(var r=0;r<' + n + ';r++)a.push("行"+r);return a;})()';
const oldPipe = src => '(function(){var a=' + src + ';var keys=a.map(function(v){var n=asNum(v);return n!=null?n:String(v);});' +
  'keys.sort(function(x,y){if(typeof x==="number"&&typeof y==="number")return x-y;' +
  'return String(x).localeCompare(String(y));});return keys.length;})()';
const newPipe = src => '(function(){var a=' + src + ';var keys=a.map(sortValOf);' +
  'keys.sort(function(x,y){return sortValCmp(x,y,false);});return keys.length;})()';
const tS1 = bestOf(5, () => inVm(oldPipe(mkSort(ROWS))));
row('排序管线：旧式（asNum + localeCompare）', tS1.toFixed(1) + ' ms');
const tS2 = bestOf(5, () => inVm(newPipe(mkSort(ROWS))));
row('排序管线：产品（sortValOf + Collator）', tS2.toFixed(1) + ' ms');
const tS3 = bestOf(5, () => inVm(newPipe(mkSort(50000))));
row('排序管线：产品 @ 5 万键（默认容量全表）', tS3.toFixed(1) + ' ms');
const tS4 = bestOf(5, () => inVm('(function(){var a=[];for(var r=0;r<' + ROWS + ';r++)a.push(String(r));' +
  'var keys=a.map(sortValOf);keys.sort(function(x,y){return sortValCmp(x,y,false);});return keys.length;})()'));
row('排序管线：产品 @ 30 万数值键', tS4.toFixed(1) + ' ms');

/* ---- 9. 列式类型化存储（真实 SheetStore，非对照对象表）---- */
gc(); const ms0 = memSnapshot(); const tS0 = now();
inVm('(function(){ var st = new SheetStore(' + (ROWS + 1) + ', ' + COLS + ');'
   + ' for (var r = 0; r < ' + ROWS + '; r++) { for (var c = 0; c < ' + COLS + '; c++) {'
   + " st.putObj(r, c, { v: c === 0 ? r : ('文本' + r + '_' + c), f: '', s: null, cmt: '' }); } }"
   + ' st.compact(); globalThis.__benchStore = st; })()');
const tStoreTyped = now() - tS0;
gc();   /* 先回收构建期的临时对象与 live 残留，再量常驻占用 */
const ms1 = memSnapshot();
row('列式存储构建（120 万格）', tStoreTyped.toFixed(0) + ' ms');
row('列式存储 heap 增量', ((ms1.heap - ms0.heap) / 1048576).toFixed(1) + ' MB');
row('列式存储 ArrayBuffer 增量', ((ms1.ab - ms0.ab) / 1048576).toFixed(1) + ' MB');
row('列式存储 rss 增量', ((ms1.rss - ms0.rss) / 1048576).toFixed(1) + ' MB');

/* ---- 10. 整簿快照（真实路径）----
   §2 测的是「对照对象表」的序列化；这里测产品真实路径：S4.1 的
   SheetStore.jsonCells() / snapshotJSON()（流式拼接）与旧实现 toPlain() + JSON.stringify 的对照。
   两条路径必须逐字节一致，否则外部快照格式就变了。
   先释放 §1 的对象表（1.2M 个对象，约 178 MB）——后面不再用到；否则它会与 60 MB 级的
   快照串同时驻留，把默认堆顶到上限。 */
cells = null; sheet.cells = null; gc();
inVm('(function(){ var st = __benchStore;'
   + " var sh = { name: 'Sheet1', cw: {}, rh: {}, merges: [], cells: makeCellsView(st), _store: st };"
   + ' globalThis.__benchSheets = [sh]; })()');
const LEGACY_JSON = '(function(){ var a = [], i, k, sh, o;'
  + ' for (i = 0; i < __benchSheets.length; i++) { sh = __benchSheets[i]; o = {};'
  + " for (k in sh) if (k !== 'cells' && k.charAt(0) !== '_') o[k] = sh[k];"
  + ' o.cells = sh._store.toPlain(); a.push(o); }'
  + ' return JSON.stringify({ sheets: a, cur: 0 }); })()';
/* 新路径：纯拼接、无整簿中间对象，跑 3 次取最小值 */
const tSnapNew = bestOf(3, function () { inVm('snapshotJSON(__benchSheets, 0).length;'); });
/* 旧路径：toPlain() 会物化 120 万个临时对象，峰值内存高，只跑 2 次取最小值 */
const tSnapOld = bestOf(2, function () { inVm(LEGACY_JSON + '.length;'); });
const snapLen = inVm('snapshotJSON(__benchSheets, 0).length');
row('整簿快照（S4.1 流式，真实路径）', tSnapNew.toFixed(0) + ' ms');
row('整簿快照（旧 toPlain 物化）', tSnapOld.toFixed(0) + ' ms（对照）');
row('整簿快照 JSON 体积', MB(snapLen) + ' MB');
/* 瞬时堆增量：不 gc，量「刚做完这一次」的堆占用。注意这是「分配量」口径——它把还没来得及
   回收的中间串也算进来，因此只适合两条路径横向比较；真实峰值内存请用隔离进程量：
   node --expose-gc --max-old-space-size=3000 test/snapshot.peak.js old|new */
function peakMB(fn) { gc(); const a = memSnapshot(); fn(); const b = memSnapshot(); return (b.heap - a.heap) / 1048576; }
const peakNew = peakMB(function () { inVm('globalThis.__tmpS = snapshotJSON(__benchSheets, 0);'); });
const peakOld = peakMB(function () { inVm('globalThis.__tmpS = ' + LEGACY_JSON + ';'); });
inVm('globalThis.__tmpS = null;');
row('快照瞬时分配量（流式，未 gc）', peakNew.toFixed(1) + ' MB（口径见注释，非峰值）');
row('快照瞬时分配量（旧物化，未 gc）', peakOld.toFixed(1) + ' MB（对照）');
/* 等价性硬校验：30 万行 / 300 个行块边界下，两条路径必须给出完全相同的字符串 */
const sameSnap = inVm(LEGACY_JSON + ' === snapshotJSON(__benchSheets, 0)');
if (sameSnap !== true) {
  console.log('  ⚠ 流式快照与旧实现在 30 万行数据上不一致！');
  process.exitCode = 1;
}
cells = null; inVm('globalThis.__benchSheets = null;'); gc();

/* ---- 输出 ---- */
console.log('指标'.padEnd(30) + '实测'.padEnd(10) + '目标');
console.log('-'.repeat(78));
const flat = (label, value, key) => {
  /* 只取首段数字：值字符串可能带「（原固定 4 轮约 …）」这类说明，避免把说明里的数字读进来 */
  const v = parseFloat(String(value).split(' ')[0].replace(/[^0-9.]/g, ''));
  const limit = key && BUDGET[key] != null ? BUDGET[key] : null;
  const bad = limit != null && !isNaN(v) && v > limit;
  console.log('  ' + label.padEnd(28) + String(value).padEnd(10) + (limit == null ? '' : (bad ? '⚠ 超目标 ' + limit : '✓ ≤' + limit)));
};
flat('对象表堆占用', out[0][1], 'store.heapMB');
flat('snapshot() 整簿序列化', out[1][1], 'undo.snapshotMs');
flat('restore() 整簿还原（低频路径）', out[2][1], null);
flat('recalcAll() 全量重算（S3 依赖递归一遍）', out[3][1], 'calc.recalcMs');
flat('单格编辑（增量重算闭包）', out[4][1], 'calc.edit1Ms');
flat('1 万格闭包重算', out[5][1], 'calc.closure10kMs');
flat('layout() 建前缀和', out[6][1], 'viewport.layoutMs');
flat('visRows() 线性扫描全表', out[7][1], null);
flat('visRows() 二分查找', out[8][1], 'viewport.visRowsBinaryMs');
flat('structOfSheets() 建基线（仅首次）', out[9][1], null);
flat('单格编辑（含记脏）', out[10][1], null);
flat('结算（脏集 → 差分）', out[11][1], null);
flat('applyCellOps() 撤销一次', out[12][1], 'undo.diffRestoreMs');
flat('单层撤销内存（单格改动）', out[13][1], null);
flat('60 层栈（每层千格改动）', out[14][1], 'undo.diffStack60MB');
flat('排序管线：旧式（asNum + localeCompare）', out[15][1], null);
flat('排序管线：产品（sortValOf + Collator）', out[16][1], null);
flat('排序管线：产品 @ 5 万键（默认容量全表）', out[17][1], 'sort.localeCompareMs');
flat('排序管线：产品 @ 30 万数值键', out[18][1], null);
flat('列式存储构建（120 万格）', out[19][1], null);
flat('列式存储 heap 增量', out[20][1], null);
flat('列式存储 ArrayBuffer 增量', out[21][1], null);
flat('列式存储 rss 增量', out[22][1], null);
flat('整簿快照（S4.1 流式，真实路径）', out[23][1], 'undo.snapshotStreamMs');
flat('整簿快照（旧 toPlain 物化）', out[24][1], null);
flat('整簿快照 JSON 体积', out[25][1], null);
flat('快照瞬时分配量（流式，未 gc）', out[26][1], null);
flat('快照瞬时分配量（旧物化，未 gc）', out[27][1], null);
console.log('-'.repeat(78));
console.log('附：撤销栈若保留 60 层整簿快照，最坏约 ' + MB(snap.length * 60) + ' MB（S1 差分撤销已把它降到 ' + MB(L1000 * 60) + ' MB 量级）');
console.log('（内存数字未用 --expose-gc 时为近似值，趋势与量级可靠）');
console.log('（⚠ 标记表示已超 docs/optimization-plan.md 第 8 节的目标值，属预期——正是待优化项）');
console.log('（快照峰值内存用隔离进程量：node --expose-gc --max-old-space-size=3000 test/snapshot.peak.js old|new）');

const result = {
  meta: { rows: ROWS, cols: COLS, formulas: FML, node: process.version, at: new Date().toISOString() },
  store: { heapMB: parseFloat(out[0][1]) },
  undo: { snapshotMs: tSnap, snapshotMB: parseFloat(MB(snap.length)), restoreMs: tRestore, stack60MB: parseFloat(MB(snap.length * 60)) },
  undoDiff: {
    baseMs: tBaseMs, opMs: tOpMs, settleMs: tSetMs, applyMs: tApplyMs,
    layerBytes1: L1, layerBytes100: L100, layerBytes1000: L1000,
    stack60OneCellMB: parseFloat(MB(L1 * 60)), stack60KCellMB: parseFloat(MB(L1000 * 60)),
  },
  calc: { recalcMs: tRecalc, edit1Ms: tEdit, closure10kMs: t5ms },
  viewport: { layoutMs: tLay, visRowsLinearMs: tLin, visRowsBinaryMs: tBinary },
  sort: { oldPipelineMs: tS1, productMs: tS2, product50kMs: tS3, productNumericMs: tS4 },
  storeTyped: {
    buildMs: tStoreTyped,
    heapMB: (ms1.heap - ms0.heap) / 1048576,
    abMB: (ms1.ab - ms0.ab) / 1048576,
    rssMB: (ms1.rss - ms0.rss) / 1048576
  },
  snapshotStream: {
    streamMs: tSnapNew, legacyMs: tSnapOld, jsonMB: parseFloat(MB(snapLen)),
    allocStreamMB: peakNew, allocLegacyMB: peakOld
  }
};
if (SAVE) { fs.writeFileSync(path.resolve(SAVE), JSON.stringify(result, null, 2)); console.log('\n基线已保存 → ' + SAVE); }

if (BASE) {
  const base = JSON.parse(fs.readFileSync(path.resolve(BASE), 'utf8'));
  const flatAll = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? flatAll(v, p + k + '.') : [[p + k, v]]);
  const b = Object.fromEntries(flatAll(base));
  let bad = 0;
  console.log('\n与基线对比（容差 ' + Math.round((TOLERANCE - 1) * 100) + '%，绝对增量门槛 ' + MIN_DELTA + ' ms）');
  for (const [k, v] of flatAll(result)) {
    if (typeof v !== 'number' || !(k in b)) continue;
    if (/MB$|Bytes\d*$/.test(k)) continue;   /* 内存与字节量受 GC 时机影响，只记录不判劣化 */
    const ratio = v / b[k];
    if (ratio > TOLERANCE && (v - b[k]) > MIN_DELTA) {
      console.log('  ⚠ ' + k.padEnd(26) + b[k].toFixed(1) + ' → ' + v.toFixed(1) + '（×' + ratio.toFixed(2) + '）');
      bad++;
    }
  }
  console.log(bad ? '基准对比：FAIL（' + bad + ' 项劣化）' : '基准对比：PASS（无显著劣化）');
  process.exit(bad ? 1 : 0);
}
console.log('\n基准已采集（未指定 --baseline，不做劣化判定）');
