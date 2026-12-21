#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/chart-create.assert.js —— S6.56：图表创建崩溃回归（饼图/雷达图）
 * ---------------------------------------------------------------------------
 * 背景：全项目功能审计发现——单列选区（极常见操作）时 series 为空数组，
 * 饼图/雷达图读 series[0].data 直接抛 TypeError；bar/line 则静默出空图。
 * 修复：无数值系列时统一明确拒绝（toast），不再创建空窗或崩溃。
 *
 * 覆盖：
 *   1. 单列选区 + 六种图表入口均不抛错（此前 pie/radar 崩溃）；
 *   2. 单列选区给出明确拒绝提示；
 *   3. 双列选区 + pie/radar 选项构建不抛错（echarts 缺失由 try/catch 兜底，
 *      断言的是选项构建路径——崩溃点所在）；
 *   4. 六种图表动作接线存在（chartBar/chartLine/chartPie/chartBarH/
 *      chartScatter/chartRadar）。
 * 运行：node test/chart-create.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
function el() {
  return {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
    children: [], appendChild() {}, removeChild() {}, insertBefore() {},
    setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
    focus() {}, click() {}, remove() {}, value: '', textContent: '', innerHTML: '',
    querySelector: () => el(), querySelectorAll: () => []
  };
}
const toasts = [];
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast(m) { toasts.push(String(m)); }, esc: s => s, RSLog: { write() {}, warn() {} },
  document: { getElementById: () => el(), createElement: () => el(), addEventListener() {}, body: el(), documentElement: el(), querySelector: () => el(), querySelectorAll: () => [] },
  navigator: { userAgent: 'node' }, window: {}, location: { href: '' }, ACTIONS: {}, DIALOGS: {}, MENUS: {}
});
for (const f of ['core.js', 'ribbon.js', 'model.js', 'formula.js', 'history.js', 'charts.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
ctx.toast = m => { toasts.push(String(m)); };
const run = c => vm.runInContext(c, ctx);

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + detail : '')); }
}

/* 播种：6 行 × 2 列数值区（首列分类、次列数值） */
run('sheets = [mkSheet("S")]; curSheet = 0; dirtyKeys = new Set(); aggDirtyBlocks = new Set();');
run('setGridRows(8);');
run('(function(){ for (var r = 0; r < 8; r++) { ensureCell(r,0).v = "C"+r; ensureCell(r,1).v = String((r%5)+1); ensureCell(r,0).f=""; ensureCell(r,1).f=""; } CS()._store.compact(); })()');

/* ---- 1. 单列选区：六种图表入口均不抛错（此前 pie/radar 崩溃） ---- */
{
  toasts.length = 0;
  run('CS().sel = { r1: 0, c1: 0, r2: 7, c2: 0 };');
  let crashed = false;
  try {
    for (const t of ['bar', 'line', 'pie', 'hbar', 'scatter', 'radar']) {
      run('addChartWindow(' + JSON.stringify(t) + ', true)');
    }
  } catch (e) { crashed = true; console.log('    崩溃: ' + e.message); }
  ok(!crashed, '单列选区下六种图表入口零崩溃（回归 pie/radar TypeError）');
  ok(toasts.some(t => /至少两列/.test(t)), '单列选区给出明确拒绝提示', toasts.slice(0, 2));
}

/* ---- 2. 双列选区：pie/radar 选项构建不抛错 ---- */
{
  toasts.length = 0;
  run('CS().sel = { r1: 0, c1: 0, r2: 7, c2: 1 };');
  let crashed = false;
  try {
    run('addChartWindow("pie", true)');
    run('addChartWindow("radar", true)');
    run('addChartWindow("bar", true)');
  } catch (e) { crashed = true; console.log('    崩溃: ' + e.message); }
  ok(!crashed, '双列选区 pie/radar/bar 选项构建零崩溃（echarts 缺失由 try/catch 兜底）');
}

/* ---- 3. 六种图表动作接线存在 ---- */
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'commands.js'), 'utf8');
  for (const a of ['chartBar', 'chartLine', 'chartPie', 'chartBarH', 'chartScatter', 'chartRadar']) {
    ok(new RegExp(a + '\\s*:').test(src), '动作接线存在：' + a);
  }
}

console.log('\nchart-create: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
