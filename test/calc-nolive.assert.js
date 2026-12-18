#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/calc-nolive.assert.js —— S6.22 计算层不物化活对象 断言
 * ---------------------------------------------------------------------------
 * 背景：computeCell() 原本用 getCell(r,c) 判断「有没有公式」，
 *       而 getCell 会把该格**物化成 live 活对象**。
 *       粘贴一整片公式时，每个公式格都会进 live；
 *       全量重算虽然走的是不物化路径，但被 computeCell 带偏后仍会残留。
 * 现改为 readF 直读列块，脏键登记照旧。
 * 本测试锁定：求值结果不变、依赖图照常建立、live 不增长、撤销仍可用。
 * 运行：node test/calc-nolive.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {},
  esc(s) { return String(s == null ? '' : s); },
  navigator: { clipboard: null },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'calc-nolive(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const ROWS = 200;
function seed() {
  run('sheets=[mkSheet("S")];curSheet=0;setGridRows(' + (ROWS + 5) + ');');
  for (let r = 0; r < ROWS; r++) {
    const a = ctx.ensureCell(r, 0); a.v = String(r); a.f = '';
    const b = ctx.ensureCell(r, 1); b.f = '=A' + (r + 1) + '*2'; b.v = '';
    const c = ctx.ensureCell(r, 2); c.f = '=B' + (r + 1) + '+1'; c.v = '';
  }
  ctx.CS()._store.compact();
}

(async () => {
/* ---- 1. computeCell 不物化，且求值结果正确 ---- */
{
  seed();
  const liveBefore = ctx.CS()._store.live.size;
  ctx.computeCell(10, 1);
  const liveAfter = ctx.CS()._store.live.size;
  ok(liveAfter === liveBefore, 'computeCell 不物化 live 活对象',
    { before: liveBefore, after: liveAfter });
  ok(ctx.CS()._store.readV(10, 1) === 20, 'computeCell 求值结果正确', ctx.CS()._store.readV(10, 1));
}

/* ---- 2. 全量异步重算不物化，且全部值正确 ---- */
{
  seed();
  await ctx.recalcAllAsync({});
  const live = ctx.CS()._store.live.size;
  ok(live === 0, '全量异步重算后 live 活对象为 0', live);
  let allOk = true;
  for (let r = 0; r < ROWS; r++) {
    if (ctx.CS()._store.readV(r, 1) !== r * 2) { allOk = false; break; }
    if (ctx.CS()._store.readV(r, 2) !== r * 2 + 1) { allOk = false; break; }
  }
  ok(allOk, '全量异步重算的值全部正确（B=A*2、C=B+1）');
}

/* ---- 3. 依赖图照常建立：改 A 后下游 B、C 跟着更新 ---- */
{
  seed();
  await ctx.recalcAllAsync({});
  ctx.setCellInput(5, 0, '100');
  ok(ctx.CS()._store.readV(5, 1) === 200, '改上游后下游公式 B 正确更新', ctx.CS()._store.readV(5, 1));
  ok(ctx.CS()._store.readV(5, 2) === 201, '改上游后下游公式 C 正确更新', ctx.CS()._store.readV(5, 2));
  ok(ctx.CS()._store.live.size <= 2, '增量重算只物化被改的格', ctx.CS()._store.live.size);
}

/* ---- 4. 撤销仍可用（脏键登记没丢） ---- */
{
  seed();
  await ctx.recalcAllAsync({});
  const before = ctx.CS()._store.readV(5, 0);
  ctx.pushUndo();                     /* 先开一层，撤销才有对应操作 */
  ctx.setCellInput(5, 0, '999');
  const changed = ctx.CS()._store.readV(5, 0);
  ctx.undo();
  const restored = ctx.CS()._store.readV(5, 0);
  ok(String(changed) === '999' && String(restored) === String(before),
    '公式格的编辑与撤销照常工作', { before, changed, restored });
}

/* ---- 5. 无公式的格：computeCell 不做任何事，也不登记脏键 ---- */
{
  seed();
  const liveBefore = ctx.CS()._store.live.size;
  ctx.computeCell(3, 0);           /* A3 是纯值，没有公式 */
  ok(ctx.CS()._store.live.size === liveBefore, '对无公式格调用 computeCell 不物化',
    { before: liveBefore, after: ctx.CS()._store.live.size });
  ok(ctx.CS()._store.readV(3, 0) === '3', '对无公式格调用 computeCell 不改值', ctx.CS()._store.readV(3, 0));
}

console.log('\n=== 计算层不物化断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e && e.stack ? e.stack : e); process.exit(1); });
