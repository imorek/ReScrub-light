#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cp = require('child_process');
const mode = process.argv[2] === 'old' ? 'old' : 'new';
const ROOT = path.resolve(__dirname, '..');
const source = mode === 'old'
  ? cp.execFileSync('git', ['show', 'a7ff375:js/model.js'], { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 })
  : fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8');
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat });
vm.runInContext(source.replace('let MAXR = 500;', 'let MAXR = 100002;'), ctx, { filename: mode + '-model.js' });
vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', ctx);
const store = ctx.CS()._store, keys = new Set();
for (let r = 0; r < 100000; r++) { store.writeV(r, 0, 'v' + r); keys.add('S\u0001' + r + '_0'); }
store.compact();
const base = new Map(), byName = { S: ctx.CS() };
function mb(n) { return Math.round(n / 1048576 * 10) / 10; }
global.gc();
const before = process.memoryUsage(), start = Date.now();
const result = mode === 'old'
  ? ctx.opsFromDirty(base, keys, byName)
  : ctx.opsFromDirty(base, keys, byName, 80000);
const elapsed = Date.now() - start;
global.gc();
const after = process.memoryUsage();
if (mode === 'old' && base.size !== 100000) throw new Error('旧实现基线数量错误');
if (mode === 'new' && base.size !== 0) throw new Error('新实现应丢弃旧基线');
if (mode === 'old' && result.length !== 100000) throw new Error('旧实现未生成预期 ops');
if (mode === 'new' && (!result.degraded || !result.discardBase || result.ops.length !== 0)) throw new Error('新实现未短路');
console.log(JSON.stringify({ mode, cells: 100000, resultOps: mode === 'old' ? result.length : result.ops.length,
  baseSize: base.size, elapsedMs: elapsed,
  heapBeforeMB: mb(before.heapUsed), heapAfterMB: mb(after.heapUsed),
  heapDeltaMB: mb(after.heapUsed - before.heapUsed), rssAfterMB: mb(after.rss) }, null, 2));
