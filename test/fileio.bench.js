#!/usr/bin/env node
'use strict';
/* 同负载对比：old = 对照树整读路径，new = 当前分段流式路径。
   只测纯解析，不含 SheetStore 写入。*/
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
if (mode === 'new') vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/file-io-stream.js'), 'utf8'), ctx, { filename: 'file-io-stream.js' });
const bytes = new Uint8Array(fs.readFileSync(FILE));
function mb(n) { return Math.round(n / 1048576 * 10) / 10; }
(async () => {
  const times = [];
  let book = null, streamed = null, firstDelta = 0;
  for (let i = 0; i < 3; i++) {
    if (global.gc) global.gc();
    const before = process.memoryUsage().heapUsed, start = Date.now();
    if (mode === 'old') {
      book = await ctx.xlsxReadWorkbook(bytes);
      times.push(Date.now() - start);
    } else {
      streamed = { sheets: 0, rows: 0, last: '' };
      await ctx.xlsxReadSheets(bytes, {
        onSheetStart: function () { streamed.sheets++; },
        onRows: function (r) {
          streamed.rows += r.length;
          const tail = r[r.length - 1];
          if (tail && tail.length) streamed.last = tail[tail.length - 1];
        }
      });
      times.push(Date.now() - start);
    }
    if (i === 0) firstDelta = process.memoryUsage().heapUsed - before;
  }
  const rows = Number(process.env.IO_BENCH_ROWS || 5000);
  const expectLast = 'v' + (rows * 10 - 1);
  if (mode === 'old') {
    if (book.length !== 1 || book[0].rows.length !== rows || book[0].rows[rows - 1][9] !== expectLast) {
      throw new Error('整读样本内容校验失败');
    }
  } else if (streamed.sheets !== 1 || streamed.rows !== rows || streamed.last !== expectLast) {
    throw new Error('流式样本内容校验失败：' + JSON.stringify(streamed));
  }
  console.log(JSON.stringify({
    mode: mode, rows: rows, cols: 10, cells: rows * 10, timesMs: times,
    firstHeapDeltaMB: mb(firstDelta), last: mode === 'old' ? book[0].rows[rows - 1][9] : streamed.last
  }, null, 2));
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });