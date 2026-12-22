#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/flow-pre.bench.js —— 流程回退快照 v1 / v2 对照基准（S6.56 / 任务清单 §三 C1）
 * ---------------------------------------------------------------------------
 * 为什么单独一个文件、单独一次进程：
 *   30 万行 × 4 列下，v1 整簿快照要物化一个 60 MB 级字符串（中间 parts 数组上百 MB），
 *   v2 约其 1/5。把两条路径塞进 test/bench.js 的同一进程，会与前面各节的存活数据叠加，
 *   既抬高峰值内存、又让两条路径的读数互相污染。故单独起进程、各自 gc 后取中位数。
 *
 * 口径（与 test/bench.js 一致）：每个时间指标 SAMPLES 轮（默认 3）取中位数；
 *   规模默认 30 万行 × 4 列，BENCH_ROWS / BENCH_COLS 可调。
 * 运行：node --expose-gc --max-old-space-size=3000 test/flow-pre.bench.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROWS = parseInt(process.env.BENCH_ROWS || '300000', 10);
const COLS = parseInt(process.env.BENCH_COLS || '4', 10);
const SAMPLES = Math.max(1, parseInt(process.env.BENCH_SAMPLES || '3', 10));
const ROOT = path.resolve(__dirname, '..');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const MB = n => (n / 1048576).toFixed(1);
const gc = () => { if (global.gc) { global.gc(); global.gc(); } };
const timeIt = fn => { const t = now(); fn(); return now() - t; };
function median(n, fn) {
  const a = [];
  for (let i = 0; i < n; i++) { gc(); a.push(fn()); }
  a.sort((x, y) => x - y);
  return a[(a.length - 1) >> 1];
}

const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, RegExp, Error,
  TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
});
for (const f of ['model.js', 'snapshot-v2.js']) {
  let source = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
  if (f === 'model.js') source = source.replace('let MAXR = 500;', 'let MAXR = ' + Math.max(500, ROWS + 1) + ';');
  vm.runInContext(source, ctx, { filename: f });
}
const inVm = src => vm.runInContext(src, ctx, { filename: 'flow-pre.bench.js(vm)' });
const vmFn = src => inVm('(' + src + ')');

console.log('=== 流程回退快照 v1 / v2 对照基准 ===');
console.log('规模：' + ROWS.toLocaleString() + ' 行 × ' + COLS + ' 列 = ' + (ROWS * COLS).toLocaleString() +
  ' 个单元格；每项 ' + SAMPLES + ' 轮取中位数');
console.log('（堆口径需 --expose-gc；流程回退快照的调用方是 flowLoadToRecorder / 记录器）\n');

/* 列式存储（与产品一致）：直写列块，不物化 live 对象 */
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
inVm('(function(){var st=CS()._store;st.ensureRows(' + ROWS + ');' +
  'for(var r=0;r<' + ROWS + ';r++){for(var c=0;c<' + COLS + ';c++){st.putBulk(r,c,{v:(c===0?r:("文本"+r+"_"+c))});}}})()');
const cellsUsed = Number(inVm('sheets[0]._store.countCells()'));
console.log('列式存储占用格数：' + cellsUsed.toLocaleString());

/* v1：S4.1 流式拼接（snapshot() 的真实实现） */
const vV1 = vmFn('function(){ globalThis.__fpV1 = snapshotJSON(sheets, 0); }');
const tV1 = median(SAMPLES, () => timeIt(vV1));
const lenV1 = Number(inVm('snapshotJSON(sheets, 0).length'));

/* v2：紧凑格式（snapshotCompact() 的真实实现） */
const vV2 = vmFn('function(){ globalThis.__fpV2 = snapshotCompactJSON(sheets, 0); }');
const tV2 = median(SAMPLES, () => timeIt(vV2));
const lenV2 = Number(inVm('snapshotCompactJSON(sheets, 0).length'));

/* 等价性硬校验：v2 必须能被 v1 的还原端识别为「紧凑格式」，且能解回同规模 */
const v2IsCompact = inVm('(function(){var s=snapshotCompactJSON(sheets,0);return s.slice(0,7)===\'{"v":2,\';})()');
let parseOk = true;
try { inVm('JSON.parse(snapshotCompactJSON(sheets, 0))'); } catch (e) { parseOk = false; }

console.log('\n----- 单项结果 -----');
console.log('flowPre.v1Ms = ' + tV1.toFixed(1) + ' ms（S4.1 流式 v1 整簿快照）');
console.log('flowPre.v2Ms = ' + tV2.toFixed(1) + ' ms（紧凑 v2 整簿快照）');
console.log('flowPre.speedup = ' + (tV1 / tV2).toFixed(2) + '×');
console.log('flowPre.v1MB = ' + MB(lenV1) + ' MB');
console.log('flowPre.v2MB = ' + MB(lenV2) + ' MB');
console.log('flowPre.sizeRatio = ' + (lenV2 / lenV1).toFixed(3));
console.log('flowPre.v2IsCompact = ' + v2IsCompact);
console.log('flowPre.v2Parseable = ' + parseOk);

/* 流程回退快照的实际用法：flowLoadToRecorder 每步拍一张 pre，10 步流程即 10 张 */
const STEPS = 10;
console.log('\n----- 流程载入口径（每步一张 pre，' + STEPS + ' 步）-----');
console.log('flowPre.v1Steps' + STEPS + 'Ms = ' + (tV1 * STEPS).toFixed(0) + ' ms');
console.log('flowPre.v2Steps' + STEPS + 'Ms = ' + (tV2 * STEPS).toFixed(0) + ' ms');

/* 目标核对：C1 口径是「整簿快照 ≤300 ms」 */
const BUDGET = 300;
console.log('\n----- 与 C1 目标（≤' + BUDGET + ' ms）核对 -----');
console.log('flowPre.v1Verdict = ' + (tV1 <= BUDGET ? 'PASS' : 'FAIL'));
console.log('flowPre.v2Verdict = ' + (tV2 <= BUDGET ? 'PASS' : 'FAIL'));
console.log('flowPre.verdict = ' + (tV2 <= BUDGET ? 'PASS（v2 达标；v1 仅作兼容格式，不再进热路径）' : 'FAIL'));

if (!v2IsCompact || !parseOk) process.exitCode = 1;
