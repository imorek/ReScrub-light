#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat });
for (const f of ['model.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
function setup(rows) {
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', ctx);
  if (rows > 500) ctx.setGridRows(rows);
  const store = ctx.CS()._store;
  for (let r = 0; r < rows; r++) store.writeV(r, 0, 'v' + r);
  store.compact();
  const keys = new Set();
  for (let r = 0; r < rows; r++) keys.add('S\u0001' + r + '_0');
  return { store, keys, byName: { S: ctx.CS() } };
}
const small = setup(3);
const base = new Map();
const legacy = ctx.opsFromDirty(base, small.keys, small.byName);
ok(Array.isArray(legacy) && legacy.length === 3 && base.size === 3, '三参数旧调用仍返回差分数组并更新基线');
const unchanged = ctx.opsFromDirty(base, small.keys, small.byName, 2);
ok(unchanged.degraded === false && unchanged.ops.length === 0 && !unchanged.discardBase, '键数超限但无真实变化时不降级、不丢基线');
const limited = ctx.opsFromDirty(new Map(), small.keys, small.byName, 2);
ok(limited.degraded === true && limited.ops.length === 0, '超过显式上限时直接降级且不返回 ops');
ok(limited.ops.length === 0 && base.size === 3, '小规模基线不受另一次超限调用污染');

const many = setup(80001);
let copies = 0;
const originalCopy = ctx.copyStruct;
ctx.copyStruct = function (t) { copies++; return originalCopy(t); };
const bigBase = new Map(), result = ctx.opsFromDirty(bigBase, many.keys, many.byName, 80000);
ok(result.degraded === true && result.discardBase === true && result.ops.length === 0 && copies === 0, '80001 脏键短路且没有 before/after ops 拷贝');
ok(bigBase.size === 0, '超限直接丢弃旧基线而不生成整表基线对象');

const changedBase = new Map([['Gone\u00010_0', { v: 'old' }], ['S\u00010_0', { v: 'old' }]]);
const changedKeys = new Set(['Gone\u00010_0', 'S\u00010_0']);
const changed = ctx.opsFromDirty(changedBase, changedKeys, { S: ctx.CS() }, 1);
ok(changed.degraded && changed.discardBase && changedBase.get('Gone\u00010_0').v === 'old', '超限只标记丢弃基线，不在原 Map 上留下半更新状态');

/* 真实 history：丢弃后下一次操作重建基线，小编辑仍可撤销。 */
const node = () => ({ classList: { toggle() {} }, style: {}, value: '', innerHTML: '', addEventListener: function(){} });
const h = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: { getElementById: node, addEventListener: function(){} }, toast: function(){}, renderGrid: function(){}, renderSheetTabs: function(){}, invalidateGraph: function(){} });
for (const f of ['model.js', 'history.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), h, { filename: f });
h.setGridRows(100002); vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', h);
h.pushUndo();
for (let r = 0; r < 80001; r++) h.CS()._store.writeV(r, 0, 'v' + r);
h.CS()._store.compact();
for (let r = 0; r < 80001; r++) h.markDirtyKey('S', r + '_0');
h.settleTop();
ok(vm.runInContext('baseStruct===null && undoStack[undoStack.length-1].degraded', h), 'settleTop 超限后释放基线并保留明确降级标记');
h.pushUndo(); h.ensureCell(0, 0).v = 'next'; h.settleTop(); h.undo();
ok(h.getCell(0, 0).v === 'v0' && vm.runInContext('baseStruct!==null', h), '下一次 pushUndo 重建基线且后续小编辑可撤销');
console.log('\n=== 撤销超限短路断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL 0');
