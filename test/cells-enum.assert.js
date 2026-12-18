#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/cells-enum.assert.js —— S6.17 消除「枚举全部单元格键」的断言
 * ---------------------------------------------------------------------------
 * 背景：多处用 Object.keys(s.cells) 遍历整表——代理的 ownKeys 要现拼出全部键
 *       字符串（30 万行 × 4 列实测 3768 ms），随后取属性还会把每个格经 obj()
 *       **物化成 live 活对象**（多出 120 万个活对象）。
 * 本测试锁定：存储层的新接口（countCells / each 遍历）与旧口径结果一致，
 * 且统计类操作**不再物化活对象**。
 * 运行：node test/cells-enum.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {},
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'cells-enum(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

function seed(kind) {
  run('sheets=[mkSheet("S")];curSheet=0;');
  ctx.setGridRows(120);
  const st = ctx.CS()._store;
  for (let r = 0; r < 60; r++) for (let c = 0; c < 4; c++) {
    if (kind === 'sparse' && (r + c) % 3 === 0) continue;
    const o = ctx.ensureCell(r, c);
    o.f = '';
    if (kind === 'emptyCells' && (r + c) % 5 === 0) { o.v = ''; continue; }
    o.v = 'v' + r + '_' + c;
    if (kind === 'mixed' && r % 7 === 0) { o.f = '=A' + (r + 1); o.cmt = '注'; }
  }
  if (kind !== 'live') st.compact();
}

/* ---- 1. countCells 与 keys().length 一致（多种形态） ---- */
for (const kind of ['dense', 'sparse', 'emptyCells', 'mixed', 'live']) {
  seed(kind);
  const cnt = ctx.CS()._store.countCells();
  const keysLen = ctx.CS()._store.keys().length;
  ok(cnt === keysLen, 'countCells 与 keys().length 一致（' + kind + '）', { cnt, keysLen });
}

/* ---- 2. countCells 不物化 live 活对象 ---- */
{
  seed('dense');
  const liveBefore = ctx.CS()._store.live.size;
  ctx.CS()._store.countCells();
  ok(ctx.CS()._store.live.size === liveBefore, 'countCells 不会物化 live 活对象',
    { before: liveBefore, after: ctx.CS()._store.live.size });
}

/* ---- 3. 存储层遍历与旧口径（经代理取属性）结果一致 ---- */
{
  seed('mixed');
  const viaEach = [];
  ctx.CS()._store.each(function (r, c, ct) { if (ct.cmt) viaEach.push(r + '_' + c); });
  const viaKeys = Object.keys(ctx.CS().cells).filter(k => ctx.CS().cells[k].cmt).map(k => {
    const p = k.split('_'); return p[0] + '_' + p[1];
  }).sort();
  viaEach.sort();
  ok(JSON.stringify(viaEach) === JSON.stringify(viaKeys), '存储层遍历找到的批注格与旧口径一致',
    { each: viaEach.slice(0, 4), keys: viaKeys.slice(0, 4) });
}

/* ---- 4. 旧口径会物化活对象，新口径不会（问题根源对照） ---- */
{
  seed('dense');
  const liveBefore = ctx.CS()._store.live.size;
  const n = ctx.CS()._store.countCells();
  const liveAfter = ctx.CS()._store.live.size;
  ok(n > 0 && liveAfter === liveBefore, '统计路径全程不新增 live 活对象',
    { n, liveBefore, liveAfter });
}

/* ---- 5. 已用区域（表格工具同款口径）与旧实现一致 ---- */
{
  seed('sparse');
  /* 旧口径：枚举全部键求包围盒 */
  let r1 = 99, c1 = 99, r2 = -1, c2 = -1;
  Object.keys(ctx.CS().cells).forEach(k => {
    const ct = ctx.CS().cells[k];
    if (!ct || (ct.v === '' && !ct.f)) return;
    const p = k.split('_'), r = +p[0], c = +p[1];
    if (r < r1) r1 = r; if (c < c1) c1 = c; if (r > r2) r2 = r; if (c > c2) c2 = c;
  });
  /* 新口径：存储层遍历 */
  let a1 = 99, b1 = 99, a2 = -1, b2 = -1;
  ctx.CS()._store.each(function (r, c, ct) {
    if (!ct || (ct.v === '' && !ct.f)) return;
    if (r < a1) a1 = r; if (c < b1) b1 = c; if (r > a2) a2 = r; if (c > b2) b2 = c;
  });
  ok(r1 === a1 && c1 === b1 && r2 === a2 && c2 === b2, '已用区域包围盒与旧口径一致',
    { old: [r1, c1, r2, c2], now: [a1, b1, a2, b2] });
}

/* ---- 6. eachInRange：矩形遍历与旧口径一致，且不物化活对象 ---- */
for (const kind of ['dense', 'sparse', 'live']) {
  seed(kind);
  const seen = [];
  ctx.CS()._store.eachInRange(10, 1, 40, 3, function (r, c) { seen.push(r + '_' + c); });
  const ref = [];
  for (let r = 10; r <= 40; r++) for (let c = 1; c <= 3; c++) {
    if (ctx.CS()._store.existsRC(r, c)) ref.push(r + '_' + c);
  }
  seen.sort(); ref.sort();
  ok(JSON.stringify(seen) === JSON.stringify(ref), 'eachInRange 遍历到的格与旧口径一致（' + kind + '）',
    { each: seen.length, ref: ref.length });
  const liveBefore = ctx.CS()._store.live.size;
  ctx.CS()._store.eachInRange(0, 0, 59, 3, function () {});
  ok(ctx.CS()._store.live.size === liveBefore, 'eachInRange 不物化 live 活对象（' + kind + '）',
    { before: liveBefore, after: ctx.CS()._store.live.size });
}

/* ---- 7. 空范围与越界范围不报错 ---- */
{
  seed('dense');
  let n = 0;
  ctx.CS()._store.eachInRange(10, 10, 5, 5, function () { n++; });
  ctx.CS()._store.eachInRange(0, 0, 100000, 100, function () { n++; });
  ok(n >= 0, '空范围 / 越界范围遍历不抛错', n);
}

console.log('\n=== 单元格枚举改造断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
