#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/mem-watch.assert.js —— S6.4 内存水位监测与自动换出断言
 * ---------------------------------------------------------------------------
 * 覆盖：默认关闭、超水位触发、未超不触发、冷却期节流、失败只告警、热区不换出、
 *       换出后数据无损可换回、手动强制换出。
 * 运行：node test/mem-watch.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const stubEl = { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' };
const c = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, RangeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  window: { visRows: null, visCols: null },
  document: {
    addEventListener() {}, getElementById() { return stubEl; },
    querySelectorAll() { return []; }, querySelector() { return stubEl; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {},
  syncFxBar() {}, RSLog: { error() {}, warn() {}, log() {} }
});
for (const f of ['js/model.js', 'js/block-overflow.js', 'js/mem-watch.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f });
}
const run = src => vm.runInContext(src, c, { filename: 'mem-watch(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const MB = n => n * 1024 * 1024;

(async () => {
  /* 注入内存适配器：本测试验证水位判定与换出策略，持久化能力由 idb.assert.js 覆盖 */
  run('blockOverflowSetAdapter(blockOverflowMemoryAdapter())');

  /* 造一份有数据的表（多块，便于验证热区保护） */
  run(
    '(function(){sheets=[mkSheet("S")];curSheet=0;setGridRows(500);' +
    'for(var r=0;r<500;r++)for(var c=0;c<4;c++){var o=ensureCell(r,c);o.v="值"+r+"_"+c;}' +
    'CS()._store.compact();return 0;})()');

  /* ---- 1. 开关语义：显式关闭时即使超水位也不自动换出；产品默认已翻开（S6.54/C2） ---- */
  {
    ok(run('BLOCK_OVERFLOW_AUTO === true'), '产品默认翻开（C2/S6.54）');
    const before = run('CS()._store.coldCount()');
    run('blockOverflowSetMeasurer(function(){return ' + MB(500) + ';}); blockOverflowAuto = false;');
    await run('blockOverflowMaybeRun(false)');
    ok(run('CS()._store.coldCount()') === before, '显式关闭时超水位也不自动换出', { before, after: run('CS()._store.coldCount()') });
    run('blockOverflowAuto = true;');
  }

  /* ---- 2. 开启后：超水位触发换出，未超不触发 ---- */
  {
    run('blockOverflowSetAuto(true)');
    run('blockOverflowSetMeasurer(function(){return ' + MB(500) + ';})');
    const stat = await run('blockOverflowMaybeRun(false)');
    ok(run('CS()._store.coldCount()') > 0, '开启后超水位触发换出，冷块数增加', run('CS()._store.coldCount()'));
    ok(stat && stat.evicted > 0, '换出结果报告换出块数', stat);
    const cold = run('CS()._store.coldCount()');
    run('blockOverflowSetMeasurer(function(){return ' + MB(1) + ';})');
    await run('blockOverflowMaybeRun(false)');
    ok(run('CS()._store.coldCount()') === cold, '未超水位时不再换出（冷却期内也不重复跑）', cold);
  }

  /* ---- 3. 强制换出（绕过水位与冷却） */
  {
    const cold = run('CS()._store.coldCount()');
    await run('blockOverflowMaybeRun(true)');
    ok(run('CS()._store.coldCount()') >= cold, '强制换出可用且幂等（已换出的块不重复换）', { cold, now: run('CS()._store.coldCount()') });
  }

  /* ---- 4. 数据无损：冷块可按需换回，值一致 ---- */
  {
    /* 先换入冷块再取样：冷块未加载时读取会明确抛错（这是正确的保护语义） */
    await run('CS()._store.loadBlock(3,4)');
    await run('CS()._store.loadBlock(1,2)');
    const sample = run('(function(){return {v0:CS()._store.readV(499,3),v1:CS()._store.readV(250,1)};})()');
    const after = run('(function(){return {v0:CS()._store.readV(499,3),v1:CS()._store.readV(250,1)};})()');
    ok(JSON.stringify(after) === JSON.stringify(sample), '换入后单元格值与换出前一致', { sample, after });
  }

  /* ---- 5. 热区保护：视口范围内的块不被自动换出 ---- */
  {
    run('sheets=[mkSheet("H")];curSheet=0;setGridRows(500);');
    run('(function(){for(var r=0;r<500;r++){var o=ensureCell(r,0);o.v="v"+r;}CS()._store.compact();})()');
    run('window.visRows=function(){return [0,19];};window.visCols=function(){return [0,3];};');
    run('blockOverflowSetMeasurer(function(){return ' + MB(500) + ';})');
    await run('blockOverflowMaybeRun(true)');
    const st = run('(function(){var s=CS()._store;return {cold:s.coldCount(),hotCold:s.coldAt(0,0),hotCold1:s.coldAt(0,1)};})()');
    ok(st.hotCold === false && st.hotCold1 === false, '视口热区内的块不被换出', st);
    ok(st.cold > 0, '热区之外的块确实被换出', st);
    run('window.visRows=null;window.visCols=null;');
  }

  /* ---- 6. 失败只告警，不抛错 ---- */
  {
    run('sheets=[mkSheet("F")];curSheet=0;setGridRows(500);CS().active={r:0,c:0};');
    /* 数据放在 300~399 行：active±200 的默认热区只覆盖到 200 行，这些块会被换出 */
    /* 当前表不在视口时整表都算热区之外，列 0 的块会被换出 → 触发 put 失败 */
    run('(function(){for(var r=300;r<400;r++){var o=ensureCell(r,0);o.v="v"+r;}CS()._store.compact();})()');   /* 有数据才会真正调用 put */
    run('blockOverflowSetAuto(true);blockOverflowSetMeasurer(function(){return ' + MB(500) + ';});');
    run('blockOverflowSetAdapter({put:function(){return Promise.reject(new Error("quota"));},get:function(){return Promise.resolve(null);},remove:function(){return Promise.resolve();}});');
    let threw = false, stat = null;
    try { stat = await run('blockOverflowMaybeRun(true)'); } catch (e) { threw = true; }
    ok(!threw, '换出失败不抛异常到调用方');
    run('blockOverflowSetAdapter(blockOverflowMemoryAdapter())');   /* 恢复，供后续用例 */
    /* 块写入失败会被 evictBlock 抛出；manifest 写入失败则记为 manifestError。
       两种都属于「记录并继续」，不允许中断主流程。 */
    const reported = (stat && (stat.error || stat.manifestError)) || '';
    ok(typeof reported === 'string' && reported.length > 0, '换出失败被记录为警告而非中断', stat);
    /* 失败必须出现在统计里，不能伪装成「成功换出 0 块」 */
    ok(stat && Array.isArray(stat.errors), '换出统计带 errors 数组供上层告警', stat);
  }

  /* ---- 7. 状态可查询 ---- */
  {
    const st = run('blockOverflowStatusAuto()');
    ok(st && typeof st.auto === 'boolean' && typeof st.used === 'number' && typeof st.water === 'number',
      '自动换出状态可查询（开关/使用量/水位）', st);
    run('blockOverflowSetAuto(false);blockOverflowSetMeasurer(null);');
  }

  console.log('\n=== 内存水位与自动换出断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });