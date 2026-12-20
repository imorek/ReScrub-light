#!/usr/bin/env node
/* ===========================================================================
 * test/undo-baseline.assert.js —— S6.45 撤销差分基线（列式 UndoBaseline）断言
 * ---------------------------------------------------------------------------
 * 目标：证明列式基线对调用方（opsFromDirty / rollBase / settleTop）与旧 Map 版
 *       逐语义等价，并覆盖 S6.45 引入的越界风险：
 *         · get/delete 对「副本里从未分配的列 / 块」必须返回 null / 空操作，
 *           不得抛 TypeError（S6.45 首版缺陷：fileio/tabletools/struct-async/sort-async 红）；
 *         · set 扩容后 get 可读、size/count 一致；
 *         · 基线快照隔离：基线建立后改原表，基线值不变；
 *         · 端到端：opsFromDirty 用列式基线产出的 ops 与用 Map 基线完全一致；
 *         · 异步版（structOfSheetsAsync）与同步版逐键一致。
 * 运行：node test/undo-baseline.assert.js（CI 第 6 步串联执行）
 * =========================================================================== */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const CTX = { console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout };
const ctx = vm.createContext(CTX);
for (const f of ['model.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
function eq(a, b, name) { assert.deepStrictEqual(a, b, name); pass++; console.log('  ✓ ' + name); }
function norm(v) { return v === undefined ? null : v; }
const SEP = String.fromCharCode(1);
function key(nm, r, c) { return nm + SEP + r + '_' + c; }

/* 建一张稀疏混合表：列 0/3 有数据（值/公式/样式/错误/批注/链接），列 1/2 从未分配，
   行 999+ 未分配 —— 正好制造「副本里没有的列/块」这类越界键 */
function setup() {
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', ctx);
  const store = ctx.CS()._store;
  store.writeV(0, 0, 'hello');
  store.writeF(1, 0, 'SUM(A1:A2)');
  store.writeS(2, 0, { bg: '#ff0' });
  store.writeErr(3, 0, 'Err:42');
  store.putObj(4, 3, { v: 'tail', cmt: 'note', link: 'https://x' });
  store.writeV(10, 3, 10);
  store.compact();
  return store;
}

/* ---------- 1. 与 Map 版基线逐键等价 ---------- */
(function parity() {
  const store = setup();
  const legacy = ctx.structOfSheetsLegacy();
  const col = ctx.structOfSheets();
  ok(legacy.size === 6 && col.size === 6, '基线规模一致（6 个非空格）');
  const legacyKeys = new Set();
  legacy.forEach(function (v, k) { legacyKeys.add(k); });
  const colKeys = new Set();
  col.forEach(function (v, k) { colKeys.add(k); });
  eq([...colKeys].sort(), [...legacyKeys].sort(), 'forEach 键集与 Map 版一致');
  for (const k of legacyKeys) {
    eq(norm(col.get(k)), norm(legacy.get(k)), 'get 相等：' + k);
  }
})();

/* ---------- 2. 越界键：null / 空操作，不抛错 ---------- */
(function oob() {
  const store = setup();
  const col = ctx.structOfSheets();
  const badKeys = [key('S', 0, 1), key('S', 0, 2), key('S', 999, 0), key('Gone', 0, 0), 'S', 'S' + SEP + 'bad', 'S' + SEP, 'S' + SEP + '_0'];
  for (const k of badKeys) {
    let v = 'unset';
    try { v = norm(col.get(k)); } catch (e) { v = 'THREW:' + e.message; }
    ok(v === null, 'get 越界键返回 null（不抛错）：' + JSON.stringify(k));
  }
  const before = col.count;
  for (const k of badKeys) { try { col.delete(k); } catch (e) { ok(false, 'delete 越界键抛错：' + k + ' → ' + e.message); } }
  ok(col.count === before, 'delete 越界键是空操作，计数不变');
  col.delete(key('S', 0, 0));
  ok(norm(col.get(key('S', 0, 0))) === null && col.count === before - 1, 'delete 生效且计数减一');
})();

/* ---------- 3. set 扩容：超容量写入后可读 ---------- */
(function grow() {
  const store = setup();
  const col = ctx.structOfSheets();
  const n0 = col.size;
  col.set(key('S', 5000, 7), { v: 'far', f: null, s: 0, cmt: null, err: null, link: null });
  eq(norm(col.get(key('S', 5000, 7))).v, 'far', 'set 扩容后 get 可读');
  ok(col.size === n0 + 1, '扩容后 size 一致（惰性统计与 count 口径都对）');
  col.set(key('New', 0, 0), { v: 'x', f: null, s: 0, cmt: null, err: null, link: null });
  eq(norm(col.get(key('New', 0, 0))).v, 'x', 'set 到不存在的表自动建表后可读');
})();

/* ---------- 4. 快照隔离：基线建立后改原表，基线不变 ---------- */
(function isolation() {
  const store = setup();
  const col = ctx.structOfSheets();
  const before = norm(col.get(key('S', 0, 0)));
  store.writeV(0, 0, 'changed');
  store.writeV(10, 3, 999);
  eq(norm(col.get(key('S', 0, 0))), before, '原表改值后基线仍是旧值（快照隔离）');
  eq(norm(col.get(key('S', 10, 3))).v, 10, '原表改值后另一格基线不变');
})();

/* ---------- 5. 端到端：opsFromDirty 与 Map 基线产出一致 ---------- */
(function integration() {
  const store = setup();
  const legacy = ctx.structOfSheetsLegacy();
  const col = ctx.structOfSheets();
  const byName = { S: ctx.CS() };
  const keys = new Set();
  store.each(function (r, c) { keys.add(key('S', r, c)); });
  store.writeV(0, 0, 'edited');
  store.writeV(7, 3, 'fresh');
  store.writeV(0, 0, 'edited2');
  store.writeV(8, 3, 'fresh2');
  /* 新建的格在真实流程里由 getCell/ensureCell 在操作窗口内登记进脏键集 */
  keys.add(key('S', 7, 3)); keys.add(key('S', 8, 3));
  /* 两次调用面对同一表状态：legacy 先结算，col 后结算，结果应逐 ops 一致 */
  const opsLegacy = ctx.opsFromDirty(legacy, keys, byName, 1000);
  const opsCol = ctx.opsFromDirty(col, keys, byName, 1000);
  eq(JSON.stringify(opsLegacy.ops), JSON.stringify(opsCol.ops), 'opsFromDirty：列式基线与 Map 基线产出 ops 完全一致');
  ok(opsCol.ops.length >= 2 && opsCol.ops.every(function (op) { return op && typeof op.k === 'string'; }), 'ops 结构完整（k + before/after）');
})();

/* ---------- 6. 异步版与同步版逐键一致 ---------- */
(async function asyncParity() {
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;', ctx);
  const st2 = ctx.CS()._store;
  st2.writeV(0, 0, 'a'); st2.writeF(1, 0, '1+1'); st2.writeV(2, 3, 'b');
  st2.compact();
  const sync = ctx.structOfSheets();
  const asyncB = await ctx.structOfSheetsAsync({ sliceMs: 1 });
  const syncKeys = new Map();
  sync.forEach(function (v, k) { syncKeys.set(k, v); });
  const asyncKeys = new Map();
  asyncB.forEach(function (v, k) { asyncKeys.set(k, v); });
  eq([...syncKeys.keys()].sort(), [...asyncKeys.keys()].sort(), '异步版键集与同步版一致');
  for (const [k, v] of syncKeys) eq(norm(asyncB.get(k)), norm(v), '异步版值一致：' + k);
  console.log('  ✓ 全部通过：' + pass + ' 条');
})().catch(function (e) { console.error(e); process.exit(1); });
