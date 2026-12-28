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
 *   node test/bench.js --samples 5            调采样轮数（默认 3）
 *
 * 采样口径
 *   每个「时间」指标跑 SAMPLES 轮取中位数（默认 3 轮，--samples 可调）。单次采样在共享
 *   机器上摆动可达 ±45%，正好落进 35% 容差里，会把正常抖动误判成劣化；3 轮中位数能压掉
 *   单次 GC 尖峰，也让基线与 CI 判定用同一口径。内存 / 字节类指标仍单次采集（它们只记录、
 *   不参与判定）。测量体统一预编译成 vm 内函数后循环调用，避免把 runInContext 的编译开销
 *   混进读数——否则第 1 轮慢、后几轮命中编译缓存变快，中位数会系统性偏低。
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
const os = require('os');

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
};
const ROWS = parseInt(process.env.BENCH_ROWS || '300000', 10);
const COLS = parseInt(process.env.BENCH_COLS || '4', 10);
const FML = Math.min(parseInt(process.env.BENCH_FORMULAS || '300000', 10), ROWS);
const SAVE = arg('save', '');
const BASE = arg('baseline', '');
/* 容差与绝对增量门槛都可由 CLI 或环境变量覆盖，便于 CI 按机型放宽 / 收紧，
   也就实现了「门禁阈值可调、可回滚」：
     node test/bench.js --baseline test/bench-baseline.json --tolerance 1.5
     BENCH_TOLERANCE=1.5 BENCH_MIN_DELTA=5 node test/bench.js --baseline test/bench-baseline.json
   放宽即放行一次误报（回滚），收紧即更高门槛。 */
const TOLERANCE = parseFloat(process.env.BENCH_TOLERANCE || arg('tolerance', '1.35'));   /* 允许 35% 波动 */
const MIN_DELTA = parseFloat(process.env.BENCH_MIN_DELTA || arg('min-delta', '2'));      /* 绝对增量门槛（ms），防亚毫秒误报 */

/* 目标值：见 docs/optimization-plan.md 第 8 节、docs/scale-s1-plan.md 第 3.4 / 6 节
   与 docs/scale-s3-plan.md 第 5 节 */
const BUDGET = {
  'store.heapMB': 300, 'undo.snapshotMs': 200, 'undo.snapshotStreamMs': 300,
  'undo.diffRestoreMs': 150, 'undo.diffStack60MB': 120,
  'calc.recalcMs': 2000, 'calc.edit1Ms': 16, 'calc.closure10kMs': 150,
  'viewport.layoutMs': 10, 'viewport.visRowsBinaryMs': 1,
  'sort.localeCompareMs': 100,   /* 产品排序管线 @ 5 万键（默认 500 行全表）的目标 */
  /* S6.2：restore() 拆成 JSON.parse（V8 决定，不可控）与写入列块（本次优化对象）。
     写入项目标取旧实现（putObj + compact）实测的约 65%，留出优化余量又不过松。 */
  'undo.restoreWriteMs': 1900,
  'snapshotV2.parseMs': 700,          /* S6.3：紧凑格式 v2 的 JSON.parse（v1 约 1900 ms） */
  'snapshotV2.writeMs': 1200,          /* S6.3：紧凑格式 v2 的写出（v1 约 1100 ms） */
};

const MB = n => (n / 1048576).toFixed(1);
function heapMB() { return process.memoryUsage().heapUsed / 1048576; }
/* 三口径内存快照：类型化数组在 ArrayBuffer 里，不计入 heapUsed，
   因此只报 heap 会低估列式存储的真实占用、也看不出它的收益去向。 */
function memSnapshot() { const m = process.memoryUsage(); return { heap: m.heapUsed, ab: m.arrayBuffers || 0, rss: m.rss }; }
function gc() { if (global.gc) { global.gc(); global.gc(); } }
function now() { return Number(process.hrtime.bigint()) / 1e6; }
/* 采样轮数：每个时间指标跑 SAMPLES 轮取中位数。3 轮即可压掉单次 GC 尖峰，又不至于把门禁
   拖太久；需要更稳时可 --samples 5（耗时随轮数线性增长）。 */
const SAMPLES = Math.max(1, parseInt(process.env.BENCH_SAMPLES || arg('samples', '3'), 10));
/* 中位数采样：每轮先 gc 再调 fn，fn 返回该轮耗时（内部用 timeIt 包测量体）。
   为何是中位数而非最小值：基线与 CI 判定必须同口径，中位数对单次尖峰有抵抗力，又不像
   最小值那样系统性低估——最小值把每轮里偏快的那次当作真值，基线偏低、反而更容易误报。 */
function median(n, fn) {
  const a = [];
  for (let i = 0; i < n; i++) { gc(); a.push(fn()); }
  a.sort((x, y) => x - y);
  return a[(a.length - 1) >> 1];
}
function timeIt(fn) { const t = now(); fn(); return now() - t; }
/* 把测量体一次编译成 vm 内函数，循环调用时不再付 runInContext 的编译开销 */
const vmFn = src => inVm('(' + src + ')');
const out = [];
const row = (label, value) => out.push([label, value]);

/* ---- 真实实现：把 model + formula 装进同一个 vm ---- */
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, RegExp, Error,
  TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  /* history.js 在加载期与 restore() 里会碰 DOM；这里给最小桩，让真实 restore() 可被测量 */
  document: {
    addEventListener() {},
    getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; },
    querySelector() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, toast() {},
  RSLog: { error() {}, warn() {}, log() {} }
});
const ROOT = path.resolve(__dirname, '..');
for (const f of ['model.js', 'formula.js', 'history.js', 'structure.js', 'snapshot-v2.js']) {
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
console.log('采样：每个时间指标 ' + SAMPLES + ' 轮取中位数（--samples 可调；单次采样在共享机器上摆动可达 ±45%）');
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
let snap = '';
const tSnap = median(SAMPLES, function () { return timeIt(function () { snap = JSON.stringify([snapSheet, sheet]); }); });
row('对象表 JSON.stringify（对照，非产品 snapshot()）', tSnap.toFixed(0) + ' ms，JSON ' + MB(snap.length) + ' MB');

/* ---- 3. 整簿还原（低频路径）---- */
let back = null;
const tRestore = median(SAMPLES, function () { return timeIt(function () { back = JSON.parse(snap); }); });
row('JSON.parse 快照（还原第一步，对照）', tRestore.toFixed(0) + ' ms');
if (!back || !back[1]) throw new Error('还原失败');

/* ---- 4. 全量显式重算（真实引擎，S3 拓扑一遍）----
   S3 后 recalcAll() 已从「固定 4 轮全表扫」改为「重建依赖图 + 拓扑一遍」，
   这里测的就是产品实际跑的这条路径。 */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
/* 只把公式格灌进引擎（灌 120 万个单元格太慢，而重算只碰公式格）。
   每轮先重建「工作表 + 公式格 + 依赖图」再计时，保证各轮测的是同一种冷状态。 */
const seedRecalc = function () {
  inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
  inVm('(function(){var c=CS().cells;for(var r=0;r<' + FML + ';r++){c[r+"_0"]={v:r,f:"",s:null,cmt:""};c[r+"_1"]={v:0,f:"=A"+(r+1)+"*2",s:null,cmt:""};}})()');
};
const vRecalc = vmFn('function(){ recalcAll(); }');
seedRecalc();
const tRecalc = median(SAMPLES, function () { seedRecalc(); return timeIt(vRecalc); });
row('recalcAll() 全量重算（S3 依赖递归一遍）', tRecalc.toFixed(0) + ' ms（原固定 4 轮约 ' + (tRecalc * 4).toFixed(0) + ' ms 量级）');

/* ---- 5. 单格编辑增量 + 万格闭包 ----
   S3 的编辑路径不再全表重算：setCellInput() 只重算「该格 + 依赖它的闭包」。 */
/* 每轮写入不同的值，保证每轮都是「真实改动 + 闭包重算」，而不是「写成同一个值」的空操作 */
const EDIT_R = Math.floor(FML / 2);
const vEdit = vmFn('function(){ globalThis.__beEdit = (globalThis.__beEdit || 0) + 1; setCellInput(' + EDIT_R + ', 0, "编辑" + globalThis.__beEdit); }');
const tEdit = median(SAMPLES, function () { return timeIt(vEdit); });
row('单格编辑（增量重算闭包）', tEdit.toFixed(2) + ' ms（原实现「编辑 1 格 + 全量重算」约 5400 ms）');
/* 万格闭包：1 万个公式格同时引用 A1，改 A1 触发 1 万格重算 */
const seedClosure = function () {
  inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
  inVm('(function(){var c=CS().cells;c["0_0"]={v:1,f:"",s:null,cmt:""};for(var r=1;r<=10000;r++){c[r+"_0"]={v:0,f:"=A1*"+(r+1),s:null,cmt:""};}})()');
  inVm('recalcAll()');
};
/* 同样每轮换值：A1 从 1000 起递增，每轮都触发完整的 1 万格闭包 */
const vClosure = vmFn('function(){ globalThis.__beCl = (globalThis.__beCl || 1000) + 1; setCellInput(0, 0, globalThis.__beCl); }');
seedClosure();
const t5ms = median(SAMPLES, function () { return timeIt(vClosure); });
row('1 万格闭包重算', t5ms.toFixed(2) + ' ms');

/* ---- 6. 视口（与重算统一使用放宽后的真实模型）---- */
const vLayout = vmFn('function(){ layout(); }');
const tLay = median(SAMPLES, function () { return timeIt(vLayout); });
row('layout() 建前缀和', tLay.toFixed(1) + ' ms');
/* 线性对照：复刻原实现「从 0 扫到命中」 */
const vLinear = vmFn('function(){var s=CS(),ry=s._ry,st=3000000,h=700,r0=0;' +
     'for(var r=0;r<' + ROWS + ';r++){if(ry[r]+rh(r)>st){r0=r;break;}}' +
     'var r1=' + ROWS + '-1;for(var r=r0;r<' + ROWS + ';r++){if(ry[r]>st+h){r1=r-1;break;}} }');
const tLin = median(SAMPLES, function () { return timeIt(vLinear); });
row('visRows() 线性扫描全表', tLin.toFixed(1) + ' ms（原实现，随 MAXR 线性增长）');
/* 二分：直接调用 model.js 的真实函数 idxAtOrAfter（与 render.js / interaction.js 同一实现） */
const vBinary = vmFn('function(){var s=CS(),ry=s._ry;idxAtOrAfter(ry,3000000,' + ROWS + ');idxAtOrAfter(ry,3000700,' + ROWS + '); }');
const tBinary = median(SAMPLES, function () { return timeIt(vBinary); });
row('visRows() 二分查找', tBinary.toFixed(2) + ' ms（S1 实现，O(log N)）');

/* ---- 7. 差分撤销（S1 主体）----
   真实调用 model.js 的 structOfSheets() / opsFromDirty() / applyCellOps()，
   即 history.js 撤销栈实际使用的同一组函数。结算只遍历「脏集」（本次操作碰过的格子），
   与全表大小无关；基线建成一次后按脏键增量维护，不再整表重建。 */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
inVm('(function(){var c=CS().cells;for(var r=0;r<' + ROWS + ';r++){for(var q=0;q<' + COLS + ';q++){c[r+"_"+q]={v:(q===0?r:("文本"+r+"_"+q)),f:"",s:null,cmt:""};}}})()');
/* structOfSheets() 每次都全量重建，可重复采样；产品里「仅首次」指冷启动只算一次 */
const vBase = vmFn('function(){ globalThis._s1base = structOfSheets(); }');
const tBaseMs = median(SAMPLES, function () { return timeIt(vBase); });
/* S6.45 对照：旧 Map 版基线构建耗时（_s1baseLegacy 不参与后续流程，纯测量） */
const vBaseLegacy = vmFn('function(){ globalThis._s1baseLegacy = structOfSheetsLegacy(); }');
const tBaseLegacyMs = median(SAMPLES, function () { return timeIt(vBaseLegacy); });
row('structOfSheets() 建基线（仅首次）', tBaseMs.toFixed(0) + ' ms（之后按脏键增量维护）');
/* 记脏与结算是亚毫秒级，按 SAMPLES 轮取中位数，每轮的写入值都不同：
   若每轮写成同一个值，opsFromDirty 会判为「无变化」，结算退化成空操作、
   测出来的就不是真实差分成本了。 */
const vMarkDirty = vmFn('function(){ dirtyKeys = new Set(); ensureCell(150000, 0).v = "改"; }');
const tOpMs = median(SAMPLES, function () { return timeIt(vMarkDirty); });
row('单格编辑（含记脏）', tOpMs.toFixed(3) + ' ms');
const vDirty = vmFn('function(){ globalThis.__beSettle = (globalThis.__beSettle || 0) + 1; dirtyKeys = new Set(); ensureCell(150000, 0).v = "改" + globalThis.__beSettle; }');
const vSettle = vmFn('function(){ var _byName = {}; for (var _i = 0; _i < sheets.length; _i++) _byName[sheets[_i].name] = sheets[_i].cells;' +
       'globalThis._s1ops = opsFromDirty(_s1base, dirtyKeys, _byName); }');
const tSetMs = median(SAMPLES, function () { return timeIt(function () { vDirty(); vSettle(); }); });
inVm('dirtyKeys = null;');
row('结算（脏集 → 差分）', tSetMs.toFixed(3) + ' ms（对照：全表比对约 2600 ms）');
const vApply = vmFn('function(){ applyCellOps(_s1ops, -1); }');
const tApplyMs = median(SAMPLES, function () { return timeIt(vApply); });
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
   口径说明（S6.1）：排序成本 = 键提取 + 比较。一次比较的读数受 GC 影响大，因此这里与其它
   时间指标一样跑 SAMPLES 轮取中位数，并把「旧产品管线」与「新产品管线」放在同一份数据上
   对照（提取 + 比较都算）：
     · 旧：asNum（正则）提取 + 比较器内 String(x).localeCompare(String(y))；
     · 新：sortValOf（Number 快路径 + 字符预检）+ sortValCmp（加载期构造的唯一 Collator，纯数值列不进文本比较）。
   门禁只卡「产品实际工作档位」：默认容量 500 行的全表排序（5 万键）。30 万行合成数据保留为
   压力参考但不设门槛——纯非 ASCII 文本的比对成本由 ICU 决定，比较器写法无法把它压进 100 ms。 */
gc();
const mkSort = n => '(function(){var a=[];for(var r=0;r<' + n + ';r++)a.push("行"+r);return a;})()';
const oldPipe = src => '(function(){var a=' + src + ';var keys=a.map(function(v){var n=asNum(v);return n!=null?n:String(v);});' +
  'keys.sort(function(x,y){if(typeof x==="number"&&typeof y==="number")return x-y;' +
  'return String(x).localeCompare(String(y));});return keys.length;})()';
const newPipe = src => '(function(){var a=' + src + ';var keys=a.map(sortValOf);' +
  'keys.sort(function(x,y){return sortValCmp(x,y,false);});return keys.length;})()';
const vOldPipe = vmFn('function(){var a=[];for(var r=0;r<' + ROWS + ';r++)a.push("行"+r);' +
  'var keys=a.map(function(v){var n=asNum(v);return n!=null?n:String(v);});' +
  'keys.sort(function(x,y){if(typeof x==="number"&&typeof y==="number")return x-y;' +
  'return String(x).localeCompare(String(y));});return keys.length;}');
const vNewPipe30 = vmFn('function(){var a=[];for(var r=0;r<' + ROWS + ';r++)a.push("行"+r);' +
  'var keys=a.map(sortValOf);keys.sort(function(x,y){return sortValCmp(x,y,false);});return keys.length;}');
const vNewPipe50 = vmFn('function(){var a=[];for(var r=0;r<50000;r++)a.push("行"+r);' +
  'var keys=a.map(sortValOf);keys.sort(function(x,y){return sortValCmp(x,y,false);});return keys.length;}');
const vNewPipeNum = vmFn('function(){var a=[];for(var r=0;r<' + ROWS + ';r++)a.push(String(r));' +
  'var keys=a.map(sortValOf);keys.sort(function(x,y){return sortValCmp(x,y,false);});return keys.length;}');
const tS1 = median(SAMPLES, function () { return timeIt(vOldPipe); });
row('排序管线：旧式（asNum + localeCompare）', tS1.toFixed(1) + ' ms');
const tS2 = median(SAMPLES, function () { return timeIt(vNewPipe30); });
row('排序管线：产品（sortValOf + Collator）', tS2.toFixed(1) + ' ms');
const tS3 = median(SAMPLES, function () { return timeIt(vNewPipe50); });
row('排序管线：产品 @ 5 万键（默认容量全表）', tS3.toFixed(1) + ' ms');
const tS4 = median(SAMPLES, function () { return timeIt(vNewPipeNum); });
row('排序管线：产品 @ 30 万数值键', tS4.toFixed(1) + ' ms');

/* ---- 9. 列式类型化存储（真实 SheetStore，非对照对象表）---- */
const vStoreBuild = vmFn('function(){ var st = new SheetStore(' + (ROWS + 1) + ', ' + COLS + ');'
   + ' for (var r = 0; r < ' + ROWS + '; r++) { for (var c = 0; c < ' + COLS + '; c++) {'
   + " st.putObj(r, c, { v: c === 0 ? r : ('文本' + r + '_' + c), f: '', s: null, cmt: '' }); } }"
   + ' st.compact(); globalThis.__benchStore = st; }');
const tStoreTyped = median(SAMPLES, function () { return timeIt(vStoreBuild); });
/* 内存增量单独量一次：先把上一轮的 store 置空并 gc，读到的才是「单份常驻」而非叠加值 */
inVm('globalThis.__benchStore = null;');
gc(); const ms0 = memSnapshot();
vStoreBuild();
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
/* 新路径：纯拼接、无整簿中间对象 */
const vSnapNew = vmFn('function(){ snapshotJSON(__benchSheets, 0).length; }');
const tSnapNew = median(SAMPLES, function () { return timeIt(vSnapNew); });
/* 旧路径：toPlain() 会物化 120 万个临时对象，峰值内存高，同样按 SAMPLES 轮取中位数 */
const vSnapOld = vmFn('function(){ ' + LEGACY_JSON + '.length; }');
const tSnapOld = median(SAMPLES, function () { return timeIt(vSnapOld); });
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
/* 真实 restore()（S6.2）：解析产品快照 JSON → 预扫容量 → putBulk 直写列块。
   它会替换 vm 里的 sheets，因此必须在快照等价性校验之后完成。 */
const __restoreSnap = inVm('snapshotJSON(__benchSheets, 0)');
ctx.__restoreSnap = __restoreSnap;
/* parse 与 write 分开计时：完整 restore = parse + write。 */
const tRestoreParse = median(SAMPLES, function () { return timeIt(function () { ctx.__parsed = JSON.parse(__restoreSnap); }); });
ctx.__parsedRestore = ctx.__parsed;
/* 写入项只测「解析之后的写入成本」：restore() 内部会 JSON.parse，这里传一个已解析的
   对象会被再次 stringify，反而把序列化成本混进读数。因此单独测写入段：
   预扫键 + putBulk 直写列块。 */
const RESTORE_WRITE_SRC = [
  '(function(){var o=__parsedRestore;var arr=[];',
  'for(var i=0;i<o.sheets.length;i++){',
  'var raw=o.sheets[i],cs=raw.cells||{};var sh=mkSheet(raw.name);var st=sh._store;var maxRow=-1;',
  'for(var k in cs){var u=k.indexOf(\"_\");if(u<0)continue;var r=+k.slice(0,u);if(r>maxRow)maxRow=r;}',
  'st.ensureRows(maxRow+1);',
  'for(var k in cs){var u=k.indexOf(\"_\");if(u<0)continue;st.putBulk(+k.slice(0,u),+k.slice(u+1),cs[k]);}',
  'arr.push(sh);}sheets=arr;})()'
].join('\n');
const tRestoreWrite = median(SAMPLES, function () { return timeIt(function () { inVm(RESTORE_WRITE_SRC); }); });
row('restore() JSON.parse（V8，参照）', tRestoreParse.toFixed(0) + ' ms');
row('restore() 写入列块（S6.2 优化项）', tRestoreWrite.toFixed(0) + ' ms');
/* S6.3 紧凑快照 v2：同一批数据的体积 / 写出 / 解析 */
const tSnapV2Write = median(SAMPLES, function () { return timeIt(function () { ctx.__snapV2 = inVm('snapshotCompact()'); }); });
row('快照 v2 写出（紧凑格式）', tSnapV2Write.toFixed(0) + ' ms，JSON ' + (ctx.__snapV2.length / 1048576).toFixed(1) + ' MB');
const tSnapV2Parse = median(SAMPLES, function () { return timeIt(function () { ctx.__parsedV2 = JSON.parse(ctx.__snapV2); }); });
row('快照 v2 JSON.parse（V8，参照）', tSnapV2Parse.toFixed(0) + ' ms');
gc();
/* S6.45 对照行放最后 push：不打乱前面 flat() 已按索引对齐的 out[N] */
row('structOfSheetsLegacy() 建基线（S6.45 前对照）', tBaseLegacyMs.toFixed(0) + ' ms');

/* ---- 9b. B6（S6.50）结构搬移块对齐零拷贝（真实 SheetStore + 真实 insertRows/insertCols）----
   同机对照（30 万行 × 4 列，2026-12-20）：旧逐格 relayout 路径 insertRows(200000,100)
   约 3406 ms / insertCols(2,1) 约 3887 ms / deleteRows(100000,100) 约 4526 ms；
   B6 快速路径分别约 1100 / 1655 / 1447 ms（2.4～3.1×）。剩余成本是搬动区
   逐格登记脏键（撤销差分必需），与搬动比例成正比。 */
const b6StoreBuild = vmFn('function(){ sheets = [mkSheet("Sheet1")]; curSheet = 0;'
   + ' var st = new SheetStore(' + (ROWS + 200) + ', ' + COLS + ');'
   + ' for (var r = 0; r < ' + ROWS + '; r++) { for (var c = 0; c < ' + COLS + '; c++) {'
   + " st.putObj(r, c, { v: c === 0 ? r : ('文本' + r + '_' + c), f: '', s: null, cmt: '' }); } }"
   + ' st.compact(); sheets[0]._store = st; globalThis.__b6Store = st; }');
function b6Time(label, src) {
  let t = Infinity;
  for (let s = 0; s < Math.min(3, SAMPLES); s++) {
    inVm('dirtyKeys = null; globalThis.__b6Store = null');   /* 上一轮的脏键未结算（产品里下一次 pushUndo 才结算），重建前先关掉 */
    b6StoreBuild();
    t = Math.min(t, timeIt(function () { inVm(src); }));
  }
  row(label, t.toFixed(1) + ' ms');
}
b6Time('insertRows(100000,100) 块对齐零拷贝', 'insertRows(100000, 100)');
b6Time('insertCols(2,1) 整块搬移', 'insertCols(2, 1)');
b6Time('deleteRows(100000,100) 块对齐零拷贝', 'deleteRows(100000, 100)');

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
flat('restore() JSON.parse（V8，参照）', out[28][1], null);
flat('restore() 写入列块（S6.2 优化项）', out[29][1], 'undo.restoreWriteMs');
flat('快照 v2 写出（紧凑格式）', out[30][1], 'snapshotV2.writeMs');
flat('快照 v2 JSON.parse（V8，参照）', out[31][1], 'snapshotV2.parseMs');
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
flat('structOfSheetsLegacy() 建基线（S6.45 前对照）', out[out.length - 1][1], 'undoDiff.legacyBaseMs');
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
/* B6（S6.50）结构搬移：追加在 out 末尾，按尾部索引取（不打乱前面按索引对齐的条目） */
flat('insertRows(100000,100) 块对齐零拷贝', out[out.length - 3][1], null);
flat('insertCols(2,1) 整块搬移', out[out.length - 2][1], null);
flat('deleteRows(100000,100) 块对齐零拷贝', out[out.length - 1][1], null);
console.log('-'.repeat(78));
console.log('附：撤销栈若保留 60 层整簿快照，最坏约 ' + MB(snap.length * 60) + ' MB（S1 差分撤销已把它降到 ' + MB(L1000 * 60) + ' MB 量级）');
console.log('（内存数字未用 --expose-gc 时为近似值，趋势与量级可靠）');
console.log('（⚠ 标记表示已超 docs/optimization-plan.md 第 8 节的目标值，属预期——正是待优化项）');
console.log('（快照峰值内存用隔离进程量：node --expose-gc --max-old-space-size=3000 test/snapshot.peak.js old|new）');

const result = {
  meta: {
    rows: ROWS, cols: COLS, formulas: FML, node: process.version, at: new Date().toISOString(),
    /* 机型随基线一起记录：跨机型复用同一基线时数字会整体漂移，重建前先看 platform / cpu 是否一致 */
    platform: process.platform + '/' + process.arch,
    cpu: (os.cpus()[0] || {}).model || '未知',
    /* 采样口径随基线一起记录：换轮数（--samples）等于换了口径，判定前要对齐 */
    samples: SAMPLES, aggregate: 'median',
    tolerance: TOLERANCE, minDelta: MIN_DELTA
  },
  store: { heapMB: parseFloat(out[0][1]) },

  undoDiff: {
    baseMs: tBaseMs, legacyBaseMs: tBaseLegacyMs, opMs: tOpMs, settleMs: tSetMs, applyMs: tApplyMs,
    layerBytes1: L1, layerBytes100: L100, layerBytes1000: L1000,
    stack60OneCellMB: parseFloat(MB(L1 * 60)), stack60KCellMB: parseFloat(MB(L1000 * 60)),
  },
  undo: { snapshotMs: tSnap, snapshotMB: parseFloat(MB(snap.length)), restoreMs: tRestore, restoreParseMs: tRestoreParse, restoreWriteMs: tRestoreWrite, stack60MB: parseFloat(MB(snap.length * 60)) },
  calc: { recalcMs: tRecalc, edit1Ms: tEdit, closure10kMs: t5ms },
  viewport: { layoutMs: tLay, visRowsLinearMs: tLin, visRowsBinaryMs: tBinary },
  sort: { oldPipelineMs: tS1, productMs: tS2, product50kMs: tS3, productNumericMs: tS4 },
  storeTyped: {
    buildMs: tStoreTyped,
    heapMB: (ms1.heap - ms0.heap) / 1048576,
    abMB: (ms1.ab - ms0.ab) / 1048576,
    rssMB: (ms1.rss - ms0.rss) / 1048576
  },
  snapshotV2: { writeMs: tSnapV2Write, parseMs: tSnapV2Parse, jsonMB: ctx.__snapV2.length / 1048576 },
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
  const bm = base.meta || {};
  /* 自身波动就超过容差的指标：不得参与劣化判定，否则门禁必然偶发误报。
     2026-12-22 实测（同机同负载连续三次）：viewport.visRowsLinearMs 的极差/最小值
     已超过 TOLERANCE，且它是「旧实现线性扫描」**对照项**，不是产品路径
     （产品路径是同组的 visRowsBinaryMs，O(log N)，仍参与判定）。
     与内存/字节指标同理：只记录、不判劣化。加新条目前请先量它的自身波动。 */
  const NOISY = new Set(['viewport.visRowsLinearMs']);
  let bad = 0, judged = 0, skipped = 0; const noisyHit = [];
  console.log('\n基线：' + (bm.at || '未知日期') + '，' +
    (bm.rows ? bm.rows.toLocaleString() + ' 行 × ' + bm.cols + ' 列' : '规模未知') + '，' +
    (bm.node || 'node ?') + '，' + (bm.cpu || '机型未知'));
  if (bm.samples && bm.samples !== SAMPLES) {
    console.log('  ⚠ 基线与本次采样轮数不同（基线 ' + bm.samples + ' 轮 / 本次 ' + SAMPLES + ' 轮），口径不一致，建议对齐 --samples 后再判');
  }
  if (bm.cpu && result.meta.cpu && bm.cpu !== result.meta.cpu) {
    console.log('  ⚠ 基线机型与本次不同（' + bm.cpu + ' ≠ ' + result.meta.cpu + '），跨机型数字会整体漂移，建议在同机型重建基线');
  }
  if (bm.rows && bm.rows !== ROWS) {
    console.log('  ⚠ 基线与本次规模不同（' + bm.rows + ' ≠ ' + ROWS + ' 行），请对齐规模后再判定');
  }
  console.log('与基线对比（容差 ' + Math.round((TOLERANCE - 1) * 100) + '%，绝对增量门槛 ' + MIN_DELTA + ' ms）');
  for (const [k, v] of flatAll(result)) {
    if (typeof v !== 'number' || !(k in b)) continue;
    /* 元数据（规模 / 容差 / 采样轮数）不是性能指标，不参与劣化判定 */
    if (k.startsWith('meta.')) { skipped++; continue; }
    if (/MB$|Bytes\d*$/.test(k)) { skipped++; continue; }   /* 内存与字节量受 GC 时机影响，只记录不判劣化 */
    if (NOISY.has(k)) { skipped++; noisyHit.push(k); continue; }   /* 自身波动超容差的对照项 */
    judged++;
    const ratio = v / b[k];
    if (ratio > TOLERANCE && (v - b[k]) > MIN_DELTA) {
      console.log('  ⚠ ' + k.padEnd(26) + b[k].toFixed(1) + ' → ' + v.toFixed(1) + '（×' + ratio.toFixed(2) + '）');
      bad++;
    }
  }
  console.log('判定 ' + judged + ' 项，忽略 ' + skipped + ' 项（内存 / 字节 / 元数据' +
    (noisyHit.length ? ' / 高波动对照项: ' + noisyHit.join(',') : '') + '）');
  console.log(bad ? '基准对比：FAIL（' + bad + ' 项劣化）' : '基准对比：PASS（无显著劣化）');
  process.exit(bad ? 1 : 0);
}
console.log('\n基准已采集（未指定 --baseline，不做劣化判定）');
