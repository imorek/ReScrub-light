#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/legacy-memo.assert.js —— S6.30 环路兜底求值不得指数爆炸 断言
 * ---------------------------------------------------------------------------
 * 背景：环路兜底（旧版 4 轮递归）在**每次引用到公式格时都重新求值**——
 *       stack 只挡住「同一条路径上的环」。区间公式彼此重叠时，求值树呈指数增长：
 *       20 个 SUM 区间公式的重算实测 3.6 s，24 个直接跑不完。
 *       现在按轮记忆化（每格每轮只算一次）→ 线性。
 * 运行：node test/legacy-memo.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {},
  esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'legacy-memo(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* ---- 1. 重叠区间公式（形成环）的重算必须快速完成 ---- */
{
  const t0 = Date.now();
  run('sheets=[mkSheet("区")];curSheet=0;setGridRows(400);');
  for (let i = 0; i < 30; i++) {
    const o = ctx.ensureCell(i, 0); o.f = '=SUM(A1:B' + (i + 1) + ')'; o.v = '';
  }
  run('CS()._store.compact();');
  ctx.recalcAll();
  const ms = Date.now() - t0;
  ok(ms < 3000, '30 个重叠区间公式的重算在 3 秒内完成（实测 ' + ms + ' ms；旧实现跑不完）', ms);
  /* 结果必须自洽：值有限且单调 */
  let selfConsistent = true, prev = -1;
  for (let i = 0; i < 30; i++) {
    const v = Number(ctx.CS()._store.readV(i, 0));
    if (!isFinite(v) || v < prev) { selfConsistent = false; break; }
    prev = v;
  }
  ok(selfConsistent, '重叠区间公式重算后的值有限且单调（无 NaN / 乱序）');
}

/* ---- 2. 记忆化后同步与异步路径一致 ---- */
{
  const build = function () {
    run('sheets=[mkSheet("区")];curSheet=0;setGridRows(400);');
    for (let i = 0; i < 20; i++) {
      const o = ctx.ensureCell(i, 0); o.f = '=SUM(A1:B' + (i + 1) + ')'; o.v = '';
    }
    run('CS()._store.compact();');
  };
  const vals = function () {
    const out = [];
    for (let i = 0; i < 20; i++) out.push(String(ctx.CS()._store.readV(i, 0)));
    return out.join('|');
  };
  build(); ctx.recalcAll(); const syncV = vals();
  build();
  (async () => {
    await ctx.recalcAllAsync({});
    const asyncV = vals();
    ok(syncV === asyncV, '环路工作簿：异步重算与同步结果一致', { sync: syncV.slice(0, 40), async: asyncV.slice(0, 40) });
    console.log('\n=== 环路兜底记忆化断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
    process.exit(fail ? 1 : 0);
  })().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
}
