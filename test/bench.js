#!/usr/bin/env node
/* ===========================================================================
 * test/bench.js —— 大数据量基准（复刻现行数据模型）
 * ---------------------------------------------------------------------------
 * 干什么
 *   量化「30 万行」量级下的存储、撤销、重算、视口、排序开销，作为
 *   docs/optimization-plan.md 第 1 节的数字来源，也是 S1~S5 各阶段的验收口径。
 *
 * 运行
 *   node test/bench.js                         默认 30 万行 × 4 列
 *   BENCH_ROWS=50000 node test/bench.js        换规模
 *   BENCH_COLS=8 BENCH_FORMULAS=300000 node test/bench.js
 *   node --expose-gc test/bench.js             堆占用更精确
 *   node test/bench.js --save baseline.json   保存基线
 *   node test/bench.js --baseline b.json      与基线对比，劣化超阈值即 FAIL（退出 1）
 *
 * 关于「重算」为什么必须用真实引擎
 *   早期版本把重算写成了内联的 value*2 循环，测出来 358ms/轮；而真实调用
 *   js/formula.js 的 recalcAll()（tokenize + 递归下降求值）实测 4552ms/轮，
 *   相差一个数量级。用假循环会让 P3 的优先级判断整体失真，因此这里通过 vm
 *   加载真实的 model.js + formula.js，测量的就是产品实际跑的代码路径。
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

/* 目标值：见 docs/optimization-plan.md 第 8 节 */
const BUDGET = {
  'store.heapMB': 300, 'undo.snapshotMs': 200, 'undo.restoreMs': 50,
  'calc.recalc4Ms': 2000, 'calc.edit1Ms': 16,
  'viewport.layoutMs': 10, 'sort.localeCompareMs': 100
};

const MB = n => (n / 1048576).toFixed(1);
function heapMB() { return process.memoryUsage().heapUsed / 1048576; }
function gc() { if (global.gc) { global.gc(); global.gc(); } }
function now() { return Number(process.hrtime.bigint()) / 1e6; }
const out = [];
const row = (label, value) => out.push([label, value]);

/* ---- 真实公式引擎：把 model + formula 装进同一个 vm ---- */
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, RegExp, Error,
  TypeError, isNaN, parseInt, parseFloat
});
const ROOT = path.resolve(__dirname, '..');
for (const f of ['model.js', 'formula.js']) {
  let source = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
  /* 模型默认 MAXR=500，而基准要模拟 ROWS 行。若不改这里，=A501… 全是 #REF!，
     测到的只是预检拒绝速度而非正常公式吞吐；F2.2 的按需引用校验会因此被误判。 */
  if (f === 'model.js') source = source.replace('const MAXR = 500,', 'const MAXR = ' + Math.max(500, ROWS + 1) + ',');
  vm.runInContext(source, ctx, { filename: f });
}
const inVm = src => vm.runInContext(src, ctx, { filename: 'bench.js(vm)' });

console.log('=== ReScrub-light 大数据量基准（复刻现行数据模型，重算走真实引擎）===');
console.log('规模：' + ROWS.toLocaleString() + ' 行 × ' + COLS + ' 列 = ' + (ROWS * COLS).toLocaleString() +
            ' 个单元格，其中 ' + FML.toLocaleString() + ' 个公式格');
console.log('（如需精确堆占用，用 node --expose-gc test/bench.js 运行）\n');

/* ---- 1. 对象表存储 ---- */
gc(); const h0 = heapMB(); const t0 = now();
const cells = {};
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    cells[r + '_' + c] = { v: c === 0 ? r : ('文本' + r + '_' + c), f: '', s: null, cmt: '' };
  }
}
const tBuild = now() - t0; const h1 = heapMB();
row('对象表堆占用', (h1 - h0).toFixed(1) + ' MB（构建用时 ' + tBuild.toFixed(0) + ' ms）');

/* ---- 2. 整簿快照（撤销栈用）---- */
const sheet = { name: 'Sheet1', cells: cells, cw: {}, rh: {}, merges: [] };
const snapSheet = { name: 'Sheet1', cells: {}, cw: {}, rh: {}, merges: [] };
gc(); const t1 = now();
const snap = JSON.stringify([snapSheet, sheet]);
const tSnap = now() - t1;
row('snapshot() 整簿序列化', tSnap.toFixed(0) + ' ms，JSON ' + MB(snap.length) + ' MB');

/* ---- 3. 撤销还原 ---- */
const t2 = now(); const back = JSON.parse(snap); const tRestore = now() - t2;
row('restore() 一次撤销', tRestore.toFixed(0) + ' ms');
if (!back || !back[1]) throw new Error('还原失败');

/* ---- 4. 全表重算（真实引擎，固定 4 轮）---- */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
for (let r = 0; r < FML; r++) cells[r + '_1'].f = '=A' + (r + 1) + '*2';
inVm('CS().cells = ' + JSON.stringify({}) + ';');
/* 只把公式格灌进引擎（灌 120 万个单元格太慢，而重算只碰公式格） */
inVm('(function(){var c=CS().cells;for(var r=0;r<' + FML + ';r++){c[r+"_0"]={v:r,f:"",s:null,cmt:""};c[r+"_1"]={v:0,f:"=A"+(r+1)+"*2",s:null,cmt:""};}})()');
const t3 = now();
for (let i = 0; i < 4; i++) inVm('recalcAll()');
const tRecalc4 = now() - t3;
row('recalcAll() 一轮（真实引擎）', (tRecalc4 / 4).toFixed(0) + ' ms；4 轮合计 ' + tRecalc4.toFixed(0) + ' ms');

/* ---- 5. 编辑 1 个格子后重算 ---- */
const t4 = now();
inVm('setCellInput(' + Math.floor(FML / 2) + ', 0, ' + Math.floor(FML / 2) + '); recalcAll();');
const tEdit = now() - t4;
row('编辑 1 格后 recalcAll()', tEdit.toFixed(0) + ' ms（每次录入都要等这么久）');

/* ---- 6. 视口 ---- */
const tLayout = now(); inVm('layout()'); const tLay = now() - tLayout;
row('layout() 建前缀和', tLay.toFixed(1) + ' ms');
const tLinear = now();
inVm('(function(){var s=CS(),ry=s._ry,st=3000000,h=700,r0=0;' +
     'for(var r=0;r<' + ROWS + ';r++){if(ry[r]+rh(r)>st){r0=r;break;}}' +
     'var r1=' + ROWS + '-1;for(var r=r0;r<' + ROWS + ';r++){if(ry[r]>st+h){r1=r-1;break;}}})()');
const tLin = now() - tLinear;
row('visRows() 线性扫描全表', tLin.toFixed(1) + ' ms（随 MAXR 线性增长）');
const tBin = now();
inVm('(function(){var s=CS(),ry=s._ry,st=3000000,h=700;' +
     'function lo(v){var a=0,b=' + ROWS + '-1;while(a<b){var m=(a+b)>>1;if(ry[m]+rh(m)<v)a=m+1;else b=m;}return a;}' +
     'lo(st);lo(st+h);})()');
const tBinary = now() - tBin;
row('visRows() 二分查找', tBinary.toFixed(1) + ' ms（目标实现）');

/* ---- 7. 排序 ---- */
const mk = '(function(){var a=[];for(var r=0;r<' + ROWS + ';r++)a.push({k:"行"+r});return a;})()';
const tS1 = now(); inVm(mk + '.sort(function(x,y){return x.k.localeCompare(y.k);})'); const tSortA = now() - tS1;
row('doSort 全表 localeCompare', tSortA.toFixed(1) + ' ms');
const tS2 = now(); inVm(mk + '.sort(function(x,y){return x.k<y.k?-1:x.k>y.k?1:0;})'); const tSortB = now() - tS2;
row('doSort 预编译键比较器', tSortB.toFixed(1) + ' ms');

/* ---- 输出 ---- */
console.log('指标'.padEnd(30) + '实测'.padEnd(10) + '目标');
console.log('-'.repeat(78));
const flat = (label, value, key) => {
  const v = parseFloat(String(value).replace(/[^0-9.]/g, '').split(' ')[0]);
  const limit = key && BUDGET[key] != null ? BUDGET[key] : null;
  const bad = limit != null && !isNaN(v) && v > limit;
  console.log('  ' + label.padEnd(28) + String(value).padEnd(10) + (limit == null ? '' : (bad ? '⚠ 超目标 ' + limit : '✓ ≤' + limit)));
};
flat('对象表堆占用', out[0][1], 'store.heapMB');
flat('snapshot() 整簿序列化', out[1][1], 'undo.snapshotMs');
flat('restore() 一次撤销', out[2][1], 'undo.restoreMs');
flat('recalcAll() 一轮（真实引擎）', out[3][1], null);
flat('4 轮全量重算', out[3][1].split('4 轮合计 ')[1] || out[3][1], 'calc.recalc4Ms');
flat('编辑 1 格后 recalcAll()', out[4][1], 'calc.edit1Ms');
flat('layout() 建前缀和', out[5][1], 'viewport.layoutMs');
flat('visRows() 线性扫描全表', out[6][1], null);
flat('visRows() 二分查找', out[7][1], null);
flat('doSort 全表 localeCompare', out[8][1], 'sort.localeCompareMs');
flat('doSort 预编译键比较器', out[9][1], null);
console.log('-'.repeat(78));
console.log('附：撤销栈若保留 60 层整簿快照，最坏约 ' + MB(snap.length * 60) + ' MB（这也是要先换成差分撤销的原因）');
console.log('（内存数字未用 --expose-gc 时为近似值，趋势与量级可靠）');
console.log('（⚠ 标记表示已超 docs/optimization-plan.md 第 8 节的目标值，属预期——正是待优化项）');

const result = {
  meta: { rows: ROWS, cols: COLS, formulas: FML, node: process.version, at: new Date().toISOString() },
  store: { heapMB: parseFloat(out[0][1]) },
  undo: { snapshotMs: tSnap, snapshotMB: parseFloat(MB(snap.length)), restoreMs: tRestore, stack60MB: parseFloat(MB(snap.length * 60)) },
  calc: { recalc1Ms: tRecalc4 / 4, recalc4Ms: tRecalc4, edit1Ms: tEdit },
  viewport: { layoutMs: tLay, visRowsLinearMs: tLin, visRowsBinaryMs: tBinary },
  sort: { localeCompareMs: tSortA, plainKeyMs: tSortB }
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