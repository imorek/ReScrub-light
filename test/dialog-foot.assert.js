#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/dialog-foot.assert.js —— S6.56 补充：对话框 foot 按钮真实执行冒烟
 * ---------------------------------------------------------------------------
 * 背景：smoke.js 只体检 body()/onOpen() 不抛错；foot 按钮的确定/取消
 * 处理函数从未被批量执行过。S6.56 功能审计中发现 foot 层是「界面承诺
 * 了没做」的高发区（合并死接线就在这一层），于是把 33 支对话框的
 * 每个 foot 按钮在受控 DOM 桩下真实执行一遍。
 *
 * 桩口径：querySelector 返回带 value 的元素（select 取合法值 '0'，
 * 避免 parseInt('') → NaN 坐标——真实浏览器 select 总有实值）；
 * querySelectorAll 返回单元素数组；按钮元素带 getAttribute。
 * 任何 foot 处理抛错 = 真缺陷（对话框一确定就崩）。
 *
 * 运行：node test/dialog-foot.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
function el(extra) {
  return Object.assign({
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
    children: [], appendChild() {}, removeChild() {}, insertBefore() {},
    setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
    focus() {}, click() {}, remove() {}, value: '0', textContent: '', innerHTML: '',
    querySelector: () => el(), querySelectorAll: () => [el()]
  }, extra || {});
}
const toasts = [];
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast(m) { toasts.push(String(m)); }, esc: s => s, RSLog: { write() {}, warn() {} },
  document: { getElementById: () => el(), createElement: () => el(), addEventListener() {}, body: el(), documentElement: el(), querySelector: () => el(), querySelectorAll: () => [] },
  navigator: { userAgent: 'node' }, window: {}, location: { href: '' }, ACTIONS: {}, DIALOGS: {}, MENUS: {},
  openDialog() {}, showMenuFrom() {},
  layout() {}, renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {},
  hideFillOptions() {}, showFillOptions() {}, syncFxBar() {}, invalidateGraph() {}
});
for (const f of ['core.js', 'ribbon.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'commands.js', 'dialogs.js', 'charts.js', 'fill.js', 'conditional.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
/* core.js 的 function toast 覆盖初始桩——加载完成后重新注入记录器 */
ctx.toast = m => { toasts.push(String(m)); };
const run = c => vm.runInContext(c, ctx);

/* 播种：6×3 小工作簿 + 活动选区 */
run('sheets = [mkSheet("S")]; curSheet = 0; dirtyKeys = new Set(); aggDirtyBlocks = new Set();');
run('setGridRows(6);');
for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) {
  run(`(function(){ const o = ensureCell(${r}, ${c}); o.v = 'v${r}_${c}'; o.f = ''; })()`);
}
run('CS()._store.compact();');
run('CS().sel = { r1: 0, c1: 0, r2: 5, c2: 2 };');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + detail : '')); }
}

const names = run('Object.keys(DIALOGS)');
ok(names.length >= 30, '对话框注册数 ≥30（实际 ' + names.length + '）');
const dlgEl = () => el({ querySelector: () => el(), querySelectorAll: () => [el()] });
let bodyCrash = 0, footCrash = 0, footRun = 0;
for (const name of names) {
  /* body：必须返回字符串且不抛错 */
  let body;
  try { body = run(`DIALOGS[${JSON.stringify(name)}].body()`); }
  catch (e) { bodyCrash++; bad.push(name + ' body: ' + e.message); continue; }
  ok(typeof body === 'string', 'body 返回字符串：' + name);
  /* foot：每个按钮真实执行（取消按钮 fn 可为空；确定按钮必须可执行） */
  const foot = run(`DIALOGS[${JSON.stringify(name)}].foot`);
  if (!foot) continue;
  for (let i = 0; i < foot.length; i++) {
    const fn = foot[i].fn;
    if (typeof fn !== 'function') continue;
    footRun++;
    try { fn(dlgEl()); }
    catch (e) { footCrash++; bad.push(name + ' foot[' + i + '] ' + foot[i].label + ': ' + e.message); }
  }
}
ok(bodyCrash === 0, 'body 零崩溃', bad.filter(b => /body:/.test(b)));
ok(footCrash === 0, 'foot 按钮真实执行零崩溃（共执行 ' + footRun + ' 个）', bad.filter(b => /foot\[/.test(b)));
ok(run('typeof SYS_FONTS') === 'object', 'SYS_FONTS 已定义（ribbon.js 声明，body 依赖）');

console.log('\ndialog-foot: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
