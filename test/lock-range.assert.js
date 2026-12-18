#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/lock-range.assert.js —— S6.18 锁定区域化 + 真正生效 断言
 * ---------------------------------------------------------------------------
 * 背景：原实现把锁定记在「只写不读」的逐格键表里——既没锁住任何东西，
 *       又在全选（30 万行 × 100 列 = 3000 万格）时生成 3000 万个键字符串
 *       （实测按 1000×100 外推：约 23 s、约 4 GB，浏览器必崩）。
 * 本测试锁定：区域表示、锁定真正拒改、解锁只解指定范围、全表锁定 O(1)。
 * 运行：node test/lock-range.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const toasts = [];
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast(msg) { toasts.push(String(msg)); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
ctx.ACTIONS = {};
for (const f of ['model.js', 'formula.js', 'history.js', 'commands.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'lock-range(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
function reset() {
  run('LOCK_RANGES.length = 0; sheets=[mkSheet("S")];curSheet=0;setGridRows(500);');
  run('ensureCell(0,0).v="原值";ensureCell(5,5).v="原值";ensureCell(9,9).v="原值";');
  run('CS()._store.compact();');
}

reset();

/* ---- 1. 锁定区域内判定为锁定，区域外不锁定 ---- */
{
  run('LOCK_RANGES.push({r1:2,c1:2,r2:6,c2:6});');
  ok(run('isCellLocked(3,3)') === true, '锁定区域内的格判定为锁定');
  ok(run('isCellLocked(1,1)') === false, '锁定区域外的格判定为未锁定');
  ok(run('isCellLocked(7,7)') === false, '锁定区域边界外一格未锁定');
}

/* ---- 2. 锁定格拒改（此前锁定是只写不读的假功能） ---- */
{
  reset();
  run('LOCK_RANGES.push({r1:0,c1:0,r2:2,c2:2});');
  const beforeLocked = run('CS()._store.readV(1,1)');
  ctx.setCellInput(1, 1, '改了');
  const afterLocked = run('CS()._store.readV(1,1)');
  ok(afterLocked === beforeLocked, '锁定格的编辑被拒绝（值未变）', { beforeLocked, afterLocked });
  ok(toasts.some(t => /锁定/.test(t)), '锁定格的编辑给出明确提示', toasts.slice(-2));
  ctx.setCellInput(8, 8, '改了');
  ok(run('CS()._store.readV(8,8)') === '改了', '未锁定格的编辑正常生效', run('CS()._store.readV(8,8)'));
}

/* ---- 3. 解锁只解指定范围，其余仍锁定 ---- */
{
  reset();
  run('LOCK_RANGES.push({r1:0,c1:0,r2:9,c2:9});');
  run('removeLockedRange(4,4,5,5);');
  ok(run('isCellLocked(1,1)') === true, '解锁后：范围外围仍锁定');
  ok(run('isCellLocked(4,4)') === false, '解锁后：被解的区域不再锁定');
  ok(run('isCellLocked(5,5)') === false, '解锁后：被解区域的对角格也不再锁定');
  ok(run('isCellLocked(6,6)') === true, '解锁后：紧邻的格仍锁定');
}

/* ---- 4. 全表锁定是 O(1)：只产生 1 条区域记录 ---- */
{
  reset();
  const t = Date.now();
  run('LOCK_RANGES.push({r1:0,c1:0,r2:299999,c2:99});');
  const ms = Date.now() - t;
  const count = run('LOCK_RANGES.length');
  ok(count === 1, '全表锁定只产生 1 条区域记录（不再逐格建键）', count);
  ok(ms < 50, '全表锁定是瞬时的（实测 < 50 ms）', ms);
  ok(run('isCellLocked(299999,99)') === true, '全表锁定的末格也判定为锁定');
}

/* ---- 5. 解锁后编辑恢复可用 ---- */
{
  reset();
  run('LOCK_RANGES.push({r1:0,c1:0,r2:2,c2:2});');
  run('removeLockedRange(0,0,2,2);');
  ctx.setCellInput(1, 1, '解锁后可改');
  ok(run('CS()._store.readV(1,1)') === '解锁后可改', '解锁后该格可正常编辑', run('CS()._store.readV(1,1)'));
}

console.log('\n=== 锁定区域化断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
