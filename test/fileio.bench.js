#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const mode = process.argv[2] === 'old' ? 'old' : 'new';
const OTHER = '/home/mouzn/Downloads/ReScrub-light-s4-5-1/ReScrub-light';
const ROOT = mode === 'old' ? OTHER : path.resolve(__dirname, '..');
const FILE = process.env.IO_BENCH_FILE || '/tmp/rescrub/io-bench.xlsx';
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, RangeError, isNaN, parseInt, parseFloat, Uint8Array, DataView,
  TextDecoder, TextEncoder, DecompressionStream, Blob, Response, Promise, setTimeout });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8'), ctx, { filename: 'model.js' });
if (mode === 'new') vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io.js'), 'utf8'), ctx, { filename: 'file-io.js' });
const bytes = new Uint8Array(fs.readFileSync(FILE));
function mb(n) { return Math.round(n / 1048576 * 10) / 10; }
(async () => {
  const times = [];
  let book;
  for (let i = 0; i < 3; i++) {
    if (global.gc) global.gc();
    const before = process.memoryUsage().heapUsed, start = Date.now();
    book = await ctx.xlsxReadWorkbook(bytes);
    times.push(Date.now() - start);
    if (i === 0) console.error(mode + ' 首次解析 heap 增量约 ' + mb(process.memoryUsage().heapUsed - before) + ' MB');
  }
  if (book.length !== 1 || book[0].rows.length !== 5000 || book[0].rows[4999][9] !== 'v49999') {
    throw new Error('性能样本内容校验失败');
  }
  console.log(JSON.stringify({ mode, rows: 5000, cols: 10, cells: 50000, timesMs: times,
    last: book[0].rows[4999][9] }, null, 2));
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
