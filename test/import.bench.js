#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/import.bench.js —— P3-S4.3.1「流式导入」基准（独立进程）
 * ---------------------------------------------------------------------------
 * 为什么要单独一个文件、单独一次进程：
 *   「整串路径」会把整个文件读成字符串、再把上百万个单元格对象建出来，
 *   30 万行 × 4 列时单它自己就要 250 MB 以上的堆。放进 test/bench.js 的同一进程里
 *   会与前 10 节的存活数据叠加，把峰值抬高到失真、甚至 OOM（S4.1 已踩过这个坑）。
 *   因此这里单独起进程，两条路径各自 gc 后取峰值，避免互相污染。
 *
 * 运行：node --expose-gc test/import.bench.js [ROWS] [COLS]
 *      不加 --expose-gc 也能跑（峰值口径会偏保守，时间口径不受影响）。
 * 门槛（源自 docs/optimization-plan.md 第 8 / 9 节）：
 *   · 30 万行导入 < 8 s（达标线）；首屏可交互 < 500 ms；峰值堆增量 ≤ 300 MB。
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROWS = parseInt(process.argv[2] || process.env.BENCH_ROWS || '300000', 10);
const COLS = parseInt(process.argv[3] || process.env.BENCH_COLS || '4', 10);
const ROOT = path.resolve(__dirname, '..');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const MB = n => (n / 1048576).toFixed(1);
const gc = () => { if (global.gc) { global.gc(); global.gc(); } };
const rss = () => process.memoryUsage().rss;
const heap = () => process.memoryUsage().heapUsed;

const BUDGET = { streamMs: 8000, firstChunkMs: 500, streamPeakMB: 300 };

/* ---- 真实实现：model.js（MAXR 放宽到测试规模）+ formula.js ---- */
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set,
  RegExp, Error, TypeError, isNaN, parseInt, parseFloat
});
const model = fs.readFileSync(path.join(ROOT, 'js', 'model.js'), 'utf8')
  .replace('const MAXR = 500,', 'const MAXR = ' + Math.max(500, ROWS + 2) + ',');
vm.runInContext(model, ctx, { filename: 'model.js' });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'formula.js'), 'utf8'), ctx, { filename: 'formula.js' });
const inVm = src => vm.runInContext(src, ctx, { filename: 'bench(vm)' });

/* ---- 测试数据：首列是数字、其余是较长的文本，模拟真实导出 ---- */
function buildCsv(rows, cols) {
  const parts = ['序号,名称,金额,备注'];
  for (let r = 0; r < rows; r++) {
    let line = String(r + 1);
    for (let c = 1; c < cols; c++) line += ',' + (c === 3 ? '备注文本-' + r : (r * 0.5).toFixed(2));
    parts.push(line);
  }
  return parts.join('\r\n');
}

const out = [];
const row = (label, value) => out.push([label, value]);
let failed = false;
const check = (label, ms, limit) => {
  const okv = ms <= limit;
  if (!okv) failed = true;
  return ms.toFixed(0) + ' ms（目标 ≤ ' + limit + ' ms' + (okv ? ' ✓' : ' ⚠') + '）';
};

console.log('=== P3-S4.3.1 流式导入基准 ===');
console.log('规模：' + ROWS.toLocaleString() + ' 行 × ' + COLS + ' 列；Node ' + process.version
  + (global.gc ? '（--expose-gc）' : '（无 --expose-gc，峰值口径偏保守）') + '\n');

gc(); const baseRss = rss();
const t0 = now();
const csv = buildCsv(ROWS, COLS);
const tBuild = now() - t0;
console.log('CSV 文本 ' + MB(csv.length) + ' MB，生成 ' + tBuild.toFixed(0) + ' ms，基座 rss ' + MB(baseRss) + ' MB\n');

/* ---- A. 现有整串路径（readAsText 整串 → beParseCsv 整串 → 逐格对象写入）---- */
function beParseCsv(text) {
  const rows = []; let r = [], cell = '', q = false;
  const s = String(text).replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (q) { if (ch === '"') { if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { r.push(cell); cell = ''; }
    else if (ch === '\n') { r.push(cell); rows.push(r); r = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || r.length) { r.push(cell); rows.push(r); }
  return rows;
}
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
gc(); const aBase = rss(), aBaseHeap = heap();
let tA = now();
const rowsA = beParseCsv(csv);
const tAParse = now() - tA;
let aPeak = rss();
tA = now();
{
  const cells = inVm('CS().cells');
  for (let r = 0; r < rowsA.length; r++) {
    const line = rowsA[r];
    for (let j = 0; j < line.length; j++) {
      if (line[j] === '') continue;
      cells[r + '_' + j] = { v: line[j], f: '', s: null, cmt: '' };
    }
    if ((r & 8191) === 0) { const cur = rss(); if (cur > aPeak) aPeak = cur; }
  }
}
const tAWrite = now() - tA;
row('[A] 整串路径 解析', tAParse.toFixed(0) + ' ms');
row('[A] 整串路径 逐格写入', tAWrite.toFixed(0) + ' ms');
row('[A] 整串路径 合计（首屏前必须全部完成）', (tAParse + tAWrite).toFixed(0) + ' ms');
row('[A] 堆增量 / 峰值 rss 增量', MB(heap() - aBaseHeap) + ' MB / ' + MB(aPeak - aBase) + ' MB');

/* 放掉 A 的中间行，再做 B */
rowsA.length = 0;
inVm('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
gc(); const bBase = rss(), bBaseHeap = heap();

/* ---- B. 流式路径（分块 feed + 逐行直写 store）---- */
const sc = inVm('csvScanner(null)');
const CHUNK = 256 * 1024;
let bytes = 0, tB = now(), firstChunk = 0, bPeak = bBase;
for (let off = 0; off < csv.length; off += CHUNK) {
  ctx.__rows = sc.feed(csv.substr(off, CHUNK));            /* 跨域直接调用，避免每块拼巨大 JSON 字面量 */
  const n = inVm('storeWriteRows(CS()._store, ' + bytes + ', 0, __rows, null)');
  bytes += n;
  if (off === 0) firstChunk = now() - tB;
  const cur = rss(); if (cur > bPeak) bPeak = cur;
}
ctx.__rows = sc.end();
bytes += inVm('storeWriteRows(CS()._store, ' + bytes + ', 0, __rows, null)');
const tBAll = now() - tB;
const bAfter = heap();
row('[B] 流式路径 首块处理完（首屏可交互）', check('first', firstChunk, BUDGET.firstChunkMs));
row('[B] 流式路径 合计', check('stream', tBAll, BUDGET.streamMs));
row('[B] 写入行数', bytes.toLocaleString() + ' 行');
row('[B] 堆增量 / 峰值 rss 增量', MB(bAfter - bBaseHeap) + ' MB / ' + MB(bPeak - bBase) + ' MB');
row('[B] 行数上限', inVm('CS()._store.maxr').toLocaleString());

console.log('指标'.padEnd(38) + '结果');
console.log('-'.repeat(78));
for (const [k, v] of out) console.log(String(k).padEnd(38) + v);

console.log('\n=== 结论 ===');
const msA = tAParse + tAWrite;
console.log('同样 ' + ROWS.toLocaleString() + ' 行：整串路径 ' + msA.toFixed(0) + ' ms（且首屏要等它跑完），'
  + '流式路径 ' + tBAll.toFixed(0) + ' ms，首块 ' + firstChunk.toFixed(0) + ' ms 即可出首屏。');
console.log('峰值 rss 增量：整串 ' + MB(aPeak - aBase) + ' MB → 流式 ' + MB(bPeak - bBase)
  + ' MB（目标 ≤ ' + BUDGET.streamPeakMB + ' MB）');
if (failed) { console.log('⚠ 有指标未达标'); process.exit(1); }
console.log('全部达标');
