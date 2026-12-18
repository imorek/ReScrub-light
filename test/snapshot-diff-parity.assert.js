#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/snapshot-diff-parity.assert.js —— S6.15 快照差分的格式无关性断言
 * ---------------------------------------------------------------------------
 * 背景：内部回退快照已从 v1 换成紧凑格式 v2，而 dirtyFromSnapshots()
 *       原来只认 v1 形状（sheets[i].cells 扁平键值表），换格式后会「两边都当空表」
 *       → 差分全丢 → 撤销层记错脏键。
 * 这里锁定三条路径（v1/v1、v2/v2、v1/v2 混排）必须给出**同一组**差分键，
 * 且与旧版逐格比较的基准一致。
 * 运行：node test/snapshot-diff-parity.assert.js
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
for (const f of ['model.js', 'formula.js', 'history.js', 'snapshot-v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'snapshot-diff(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
/* 旧版逐格比较（v1 专用），作为基准 */
function legacyDirty(aStr, bStr) {
  const A = JSON.parse(aStr), B = JSON.parse(bStr);
  const na = A.sheets || [], nb = B.sheets || [], byB = {}, out = new Set();
  for (let i = 0; i < nb.length; i++) byB[nb[i].name] = nb[i].cells || {};
  for (let i = 0; i < na.length; i++) {
    const nm = na[i].name, ca = na[i].cells || {}, cb = byB[nm] || {};
    for (const k in ca) if (JSON.stringify(ca[k]) !== JSON.stringify(cb[k])) out.add(nm + '\u0001' + k);
    for (const k in cb) if (!(k in ca)) out.add(nm + '\u0001' + k);
  }
  return out;
}
let seed = 20261218;
const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
function build(rows, cols, sheets) {
  run('sheets=[' + sheets.map(n => 'mkSheet("' + n + '")').join(',') + '];curSheet=0;');
  ctx.setGridRows(rows + 2);
  for (let si = 0; si < sheets.length; si++) {
    run('curSheet=' + si + ';');
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const k = R();
      if (k < 0.2) continue;
      const o = ctx.ensureCell(r, c); o.f = '';
      if (k < 0.4) o.v = '';
      else if (k < 0.6) o.v = String((R() * 100) | 0);
      else o.v = 'v' + r + '_' + c;
      if (k > 0.85) o.f = '=A' + (r + 1) + '*2';
      if (k > 0.92) o.s = ctx.internStyle({ b: 1 });
      if (k > 0.96) o.cmt = '注';
    }
    ctx.CS()._store.compact();
  }
}
const cases = [
  { name: '改一个值', mut: c => { const o = c.ensureCell(3, 0); o.v = '改过'; c.CS()._store.compact(); } },
  { name: '删一个格', mut: c => { c.CS()._store.remove(3 * 100 + 0); } },
  { name: '加一个公式', mut: c => { const o = c.ensureCell(5, 1); o.f = '=A6+1'; c.CS()._store.compact(); } },
  { name: '改样式', mut: c => { const o = c.ensureCell(2, 1); o.s = c.internStyle({ bg: '#0f0' }); c.CS()._store.compact(); } },
  { name: '清空批注', mut: c => { const o = c.ensureCell(2, 1); o.cmt = ''; c.CS()._store.compact(); } },
  { name: '不改', mut: null }
];
for (const cs of cases) {
  seed = 20261218;
  build(40, 4, ['S', 'T']);
  const v1a = run('snapshot()'), v2a = run('snapshotCompact()');
  cs.mut && cs.mut(ctx);
  const v1b = run('snapshot()'), v2b = run('snapshotCompact()');
  const legacy = Array.from(legacyDirty(v1a, v1b)).sort();
  const via = (a, b) => run('(function(){var o=new Set();dirtyFromSnapshots(' + JSON.stringify(a) + ',' + JSON.stringify(b) + ',o);return Array.from(o).sort();})()');
  const viaV1 = via(v1a, v1b), viaV2 = via(v2a, v2b), viaMix = via(v1a, v2b);
  ok(JSON.stringify(legacy) === JSON.stringify(viaV1), cs.name + '：v1 路径与旧基准一致',
    { legacy: legacy.length, v1: viaV1.length });
  ok(JSON.stringify(legacy) === JSON.stringify(viaV2), cs.name + '：v2 路径与旧基准一致',
    { legacy: legacy.slice(0, 4), v2: viaV2.slice(0, 4) });
  ok(JSON.stringify(legacy) === JSON.stringify(viaMix), cs.name + '：v1/v2 混排路径与旧基准一致',
    { legacy: legacy.slice(0, 4), mix: viaMix.slice(0, 4) });
}
console.log('\n=== 快照差分格式无关性断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
