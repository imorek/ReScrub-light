#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/busy-gate.assert.js —— S6.26 忙碌闸门语义 断言
 * ---------------------------------------------------------------------------
 * 背景：闸门原先是布尔量。两个全表异步操作重叠时（例如保存与排序），
 *       先结束的那个会把闸门放掉，另一个还在跑时用户就能编辑了；
 *       而且保存路径**只置闸门、不查闸门**，会在排序进行到一半时拍下快照。
 * 本测试锁定：闸门是计数器语义；保存路径在忙碌时拒绝执行。
 * 运行：node test/busy-gate.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const toasts = [];
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast(msg) { toasts.push(String(msg)); },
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
const run = src => vm.runInContext(src, ctx, { filename: 'busy-gate(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
function reset() {
  run('rsBusyCount = 0;');
  toasts.length = 0;
}

/* ---- 1. 计数器语义：两次进入，一次离开后仍忙碌 ---- */
{
  reset();
  ok(run('rsIsBusy()') === false, '初始为不忙碌');
  ctx.rsBusyEnter();
  ok(run('rsIsBusy()') === true, '进入一次后为忙碌');
  ctx.rsBusyEnter();
  ctx.rsBusyLeave();
  ok(run('rsIsBusy()') === true, '两次进入、一次离开后**仍为忙碌**（重叠操作不会被提前放行）');
  ctx.rsBusyLeave();
  ok(run('rsIsBusy()') === false, '全部离开后为不忙碌');
}

/* ---- 2. 兼容旧调用点：rsSetBusy(true/false) 等价于 enter/leave ---- */
{
  reset();
  ctx.rsSetBusy(true);
  ctx.rsSetBusy(true);
  ctx.rsSetBusy(false);
  ok(run('rsIsBusy()') === true, 'rsSetBusy 兼容语义：两次置位一次复位后仍忙碌');
  ctx.rsSetBusy(false);
  ok(run('rsIsBusy()') === false, 'rsSetBusy 兼容语义：全部复位后不忙碌');
}

/* ---- 3. 多余的 leave 不会把计数变成负数 ---- */
{
  reset();
  ctx.rsBusyLeave();
  ok(run('rsIsBusy()') === false, '多余的 leave 不会导致异常状态');
  ctx.rsBusyEnter();
  ok(run('rsIsBusy()') === true, '计数仍可正常进入');
  ctx.rsBusyLeave();
}

/* ---- 4. 忙碌期间拒绝编辑与撤销 ---- */
{
  reset();
  run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
  run("ensureCell(0,0).v='原值';CS()._store.compact();");
  ctx.rsBusyEnter();
  ctx.setCellInput(0, 0, '不该写入');
  ok(run("CS()._store.readV(0,0)") === '原值', '忙碌期间的编辑被拒绝',
    run("CS()._store.readV(0,0)"));
  ctx.undo();
  ok(run("CS()._store.readV(0,0)") === '原值', '忙碌期间的撤销被拒绝',
    run("CS()._store.readV(0,0)"));
  ctx.rsBusyLeave();
  ctx.setCellInput(0, 0, '可以写入');
  ok(run("CS()._store.readV(0,0)") === '可以写入', '离开忙碌后编辑恢复正常',
    run("CS()._store.readV(0,0)"));
}

/* ---- 5. 保存路径在忙碌时拒绝执行（源码级检查：必须先查闸门再置闸门） ---- */
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'backend.js'), 'utf8');
  const fnStart = src.indexOf('function saveWorkbookIDB(');   /* S6.38：函数签名多了 opts 参数 */
  const fnEnd = src.indexOf('\nfunction beRestoreSnapshot', fnStart);
  const body = src.slice(fnStart, fnEnd > 0 ? fnEnd : undefined);
  const checkAt = body.indexOf('rsIsBusy()');
  const enterAt = body.indexOf('rsBusyEnter()');
  ok(checkAt >= 0, '保存路径在开始前检查了忙碌闸门');
  ok(enterAt >= 0, '保存路径使用了进入闸门的接口');
  ok(checkAt >= 0 && enterAt > checkAt, '保存路径是「先查后进」的顺序（查在进之前）');
}

console.log('\n=== 忙碌闸门语义断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
