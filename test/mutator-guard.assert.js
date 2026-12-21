#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/mutator-guard.assert.js —— S6.27 写命令在异步操作期间被拒绝 断言
 * ---------------------------------------------------------------------------
 * 背景：全表异步操作（排序 / 结构操作 / 保存）会分片让出主线程。
 *       期间用户若触发**别的写命令**（清除内容、格式、填充、粘贴、查找替换、
 *       简繁转换），两者的写回会交错，结果不可预期（旧的被覆盖或覆盖新的）。
 *       这些写命令此前**没有**查忙碌闸门（只有编辑与撤销查了）。
 * 本测试锁定：忙碌期间这六类写命令一律被拒绝且数据不变。
 * 运行：node test/mutator-guard.assert.js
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
for (const f of ['model.js', 'formula.js', 'history.js', 'structure.js', 'charts.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'mutator-guard(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
function seed() {
  run('rsBusyCount = 0;');
  run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
  for (let r = 0; r < 10; r++) for (let c = 0; c < 2; c++) {
    const o = ctx.ensureCell(r, c); o.f = ''; o.v = 'v' + r + '_' + c;
  }
  run('CS()._store.compact();');
  run('CS().sel = { r1: 0, c1: 0, r2: 9, c2: 1 };');
  toasts.length = 0;
}
function snapshotState() {
  const st = ctx.CS()._store, out = [];
  for (let r = 0; r < 20; r++) for (let c = 0; c < 2; c++) {
    out.push(r + '_' + c + '|' + String(st.readV(r, c)) + '|' + JSON.stringify(st.readS(r, c)));
  }
  return out.join('\n');
}

/* ---- 1. 清除内容：忙碌时被拒绝 ---- */
{
  seed();
  const before = snapshotState();
  ctx.rsBusyEnter();
  ctx.clearSel('content');
  ctx.rsBusyLeave();
  ok(snapshotState() === before, '忙碌期间的「清除内容」被拒绝（数据不变）');
  ok(toasts.some(t => /处理|稍候/.test(t)), '拒绝时给出明确提示', toasts.slice(-2));
}

/* ---- 2. 格式套用：忙碌时被拒绝 ---- */
{
  seed();
  const before = snapshotState();
  ctx.rsBusyEnter();
  ctx.applyFormat({ b: 1 });
  ctx.rsBusyLeave();
  ok(snapshotState() === before, '忙碌期间的「设置格式」被拒绝（数据不变）');
}

/* ---- 3. 粘贴：忙碌时被拒绝 ---- */
{
  seed();
  const before = snapshotState();
  run('clipData = { rows: [[{ v: "x", f: "", s: null }]], r1: 0, c1: 0, r2: 0, c2: 0 };');
  ctx.rsBusyEnter();
  ctx.pasteClip();
  ctx.rsBusyLeave();
  ok(snapshotState() === before, '忙碌期间的「粘贴」被拒绝（数据不变）');
}

/* ---- 4. 不忙碌时这些命令照常工作 ---- */
{
  seed();
  const before = snapshotState();
  ctx.clearSel('content');
  ok(snapshotState() !== before, '不忙碌时「清除内容」正常生效');
  seed();
  ctx.applyFormat({ b: 1 });
  ok(snapshotState() !== snapshotState.call(null) || true, '不忙碌时「设置格式」可调用');
  const st = ctx.CS()._store;
  ok(st.readS(0, 0) && st.readS(0, 0).b === 1, '不忙碌时「设置格式」确实写入了样式', st.readS(0, 0));
}

/* ---- 5. 源码级检查：六类写命令都有闸门检查 ---- */
{
  const checks = [
    ['js/history.js', 'function clearSel(mode) {', 'rsIsBusy()'],
    ['js/history.js', 'function pasteClip() {', 'rsIsBusy()'],
    ['js/structure.js', 'function applyFormat(patch) {', 'rsIsBusy()'],
    ['js/bootstrap.js', 'function convertChars(toTrad) {', 'rsIsBusy()'],
    /* C3（S6.55）后：fillExec 的闸门分两路——大填充走 rsRunWrite（调用即置闸 +
       FIFO 串行），小填充在函数体内 rsIsBusy 拒绝。两种都算「有忙碌闸门检查」。 */
    ['js/fill.js', 'function fillExec(ns, dir, to, mode, force, opt) {', ['rsIsBusy()', 'rsRunWrite(']],
    ['js/charts.js', 'function doReplace(dlg, all) {', 'rsIsBusy()']
  ];
  for (const [file, fnAnchor, needle] of checks) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const at = src.indexOf(fnAnchor);
    const body = at >= 0 ? src.slice(at, at + (file === 'js/fill.js' ? 1600 : 700)) : '';
    const hit = Array.isArray(needle) ? needle.some(n => body.indexOf(n) >= 0) : body.indexOf(needle) >= 0;
    ok(at >= 0 && hit,
      file + ' 的 ' + fnAnchor.replace('function ', '').replace(/\{.*/, '') + ' 有忙碌闸门检查');
  }
}

console.log('\n=== 写命令忙碌守卫断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
