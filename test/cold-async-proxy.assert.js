#!/usr/bin/env node
'use strict';
/* W14：rangeValuesAsync 冷块异步代理——区间跨到冷块时先 await 换入再读，
   不再依赖调用方恰好先跑过 recalcAllAsync 的全表 loadAll。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'block-overflow.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js'],
  stubs: { localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; })() }
});
const run = h.run;
let pass = 0, fail = 0;
function ok(good, name, extra) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

(async function () {
  run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
  run('(function(){ for (var r = 0; r < 10; r++) CS()._store.putObj(r, 0, { v: r + 1, f: "", s: null, cmt: "" }); })();');
  run('CS()._store.compact();');

  /* 换出 (列 0, 块 0) → 冷块（evictBlock 返回 Promise） */
  await run('CS()._store.evictBlock(0, 0, "S")');

  const cold = run('CS()._store.coldAt(0, 0)');
  ok(cold === true, '目标块确认为冷块', cold);
  /* 同步路径读冷块按设计抛错（文档口径：同步读要求块已加载）——记录而不是误判 */
  let syncThrew = false;
  try { run('rangeValues("A1:A10", {})'); } catch (e) { syncThrew = /尚未加载/.test(String(e.message || e)); }
  ok(syncThrew, '同步 rangeValues 读冷块按设计抛「尚未加载」（异步代理的由来）');

  /* 关键断言：异步区间读在冷块下不再踩空 */
  const p = run('rangeValuesAsync("A1:A10", {})');
  ok(p && typeof p.then === 'function', 'rangeValuesAsync 返回 Promise');
  const vals = await p;
  ok(vals && vals.range === true && JSON.stringify(vals.values) === JSON.stringify([1,2,3,4,5,6,7,8,9,10]), '冷块区间异步读取值完整（10 格，信封 values）', vals);

  /* 聚合口径同样走代理 */
  run('globalThis.__aggName = evalAggName; evalAggName = "SUM";');
  const p2 = run('rangeValuesAsync("A1:A10", {})');
  const aggVals = await p2;
  ok(aggVals && aggVals.range === true && aggVals.agg && aggVals.agg.sum === 55 && aggVals.agg.count === 10, '聚合口径冷块区间 SUM = 55（信封 agg）', aggVals);
  run('evalAggName = globalThis.__aggName;');

  console.log('\ncold-async-proxy: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
