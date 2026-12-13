#!/usr/bin/env node
/* ===========================================================================
 * test/snapshot.peak.js —— S4.1 整簿快照「峰值内存」隔离测量
 * ---------------------------------------------------------------------------
 * 为什么单独一个脚本：快照的内存要看峰值，而在同一个进程里连测两条路径会互相污染
 * （前一次遗留的垃圾还没被回收，后一次的读数就偏低）。这里一个进程只做一件事：
 * 建好同一份存储 → 只跑一条快照路径 → 记录 RSS / heap 增量与进程峰值 RSS。
 * RSS 涨上去基本不回落，所以「RSS 增量 + 进程峰值」正好当峰值口径用。
 *
 * 用法：
 *   node --expose-gc --max-old-space-size=3000 test/snapshot.peak.js new    # 流式（S4.1）
 *   node --expose-gc --max-old-space-size=3000 test/snapshot.peak.js old    # 旧物化 toPlain
 *   BENCH_ROWS=12500 node --expose-gc test/snapshot.peak.js new             # 产品容量档
 * 行数取 BENCH_ROWS（默认 30 万，与 test/bench.js 一致），列数固定 4。
 * 300k 档必须抬 --max-old-space-size（旧路径在默认 1626 MB 上限下会 OOM）。
 * =========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROWS = parseInt(process.env.BENCH_ROWS || '300000', 10);
const COLS = 4;
const which = process.argv[2] === 'old' ? 'old' : 'new';

/* 与 test/bench.js 同一套装载方式：model + formula 进同一个 vm，并把 MAXR 撑到 ROWS+1 */
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, RegExp, Error,
  TypeError, isNaN, parseInt, parseFloat
});
const ROOT = path.resolve(__dirname, '..');
for (const f of ['model.js', 'formula.js']) {
  let source = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
  if (f === 'model.js') source = source.replace('const MAXR = 500,', 'const MAXR = ' + Math.max(500, ROWS + 1) + ',');
  vm.runInContext(source, ctx, { filename: f });
}
const inVm = src => vm.runInContext(src, ctx, { filename: 'snapshot.peak.js(vm)' });
const MB = n => (n / 1048576).toFixed(1);

/* 建库：与基准第 9 节同形状（值 + 空公式 / 无样式 / 无批注），构建成本不进入测量区间 */
inVm('(function(){ var st = new SheetStore(' + (ROWS + 1) + ', ' + COLS + ');'
  + ' for (var r = 0; r < ' + ROWS + '; r++) { for (var c = 0; c < ' + COLS + '; c++) {'
  + " st.putObj(r, c, { v: c === 0 ? r : ('文本' + r + '_' + c), f: '', s: null, cmt: '' }); } }"
  + ' st.compact();'
  + " var sh = { name: 'Sheet1', cw: {}, rh: {}, merges: [], cells: makeCellsView(st), _store: st };"
  + ' globalThis.__sheets = [sh]; })()');

const OLD = '(function(){ var a = [], i, k, sh, o;'
  + ' for (i = 0; i < __sheets.length; i++) { sh = __sheets[i]; o = {};'
  + " for (k in sh) if (k !== 'cells' && k.charAt(0) !== '_') o[k] = sh[k];"
  + ' o.cells = sh._store.toPlain(); a.push(o); }'
  + ' return JSON.stringify({ sheets: a, cur: 0 }).length; })()';

if (global.gc) { global.gc(); global.gc(); }
const m0 = process.memoryUsage();
const t = Date.now();
const len = inVm((which === 'old' ? OLD : 'snapshotJSON(__sheets, 0).length'));
const ms = Date.now() - t;
const m1 = process.memoryUsage();
if (global.gc) { global.gc(); global.gc(); }
const m2 = process.memoryUsage();

console.log('路径=' + (which === 'old' ? 'old（toPlain 物化）' : 'new（S4.1 流式）')
  + '  规模=' + ROWS.toLocaleString() + ' 行 × ' + COLS + ' 列'
  + '  耗时=' + ms + 'ms  体积=' + MB(len) + 'MB');
console.log('  RSS 增量 +' + MB(m1.rss - m0.rss) + 'MB'
  + ' | heap 增量 +' + MB(m1.heapUsed - m0.heapUsed) + 'MB'
  + ' | 进程峰值 RSS ' + MB(m1.rss) + 'MB'
  + ' | gc 后保留 heap ' + (m2.heapUsed - m0.heapUsed >= 0 ? '+' : '') + MB(m2.heapUsed - m0.heapUsed) + 'MB');
