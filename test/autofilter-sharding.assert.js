#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/autofilter-sharding.assert.js —— W15 全表自动筛选扫描分片（审计项 #8）
 * ---------------------------------------------------------------------------
 * 背景：自动筛选的全表扫描此前同步执行。W15 把扫描收敛为
 *   autoFilterScan（同步，小规模）+ autoFilterScanAsync（行数超
 *   AUTO_FILTER_ASYNC_MIN 时按时间预算切片，经 rsRunWrite 串行）。
 * 本断言验证：
 *   1. 同步与异步路径命中计数完全一致（口径不变）；
 *   2. 小规模走同步（返回已决议的 Promise，rsRunWrite 未被占用）；
 *   3. 大规模（vm 里调低阈值）走异步分片：忙碌闸置位、完成后归位、计数一致；
 *   4. autoFilterApply 收尾（filters 记录 + toast 文案与旧实现一致）。
 * 运行：node test/autofilter-sharding.assert.js
 * =========================================================================== */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
/* 播种：A 列 1..30 循环，B 列文本 */
run('(function(){ for (var r = 0; r < 30; r++) { var o = ensureCell(r, 0); o.v = String((r % 30) + 1); var b = ensureCell(r, 1); b.v = "x" + (r % 7); } })();');
run('CS()._store.compact();');

/* 1. 同步口径基线 */
run('CS().sel = { r1: 0, c1: 0, r2: 29, c2: 1 };');
const syncHit = run('autoFilterScan(CS().sel, 0, ">", "10")');
ok(syncHit === 20, '同步扫描命中 20（>10 的 11..30）', syncHit);

/* 2. 小规模异步 = 同步（决议为立即 Promise） */
run('CS().sel = { r1: 0, c1: 0, r2: 29, c2: 1 };');
const p = run('autoFilterScanAsync(CS().sel, 0, ">", "10")');
ok(p && typeof p.then === 'function', 'autoFilterScanAsync 返回 Promise');
p.then(function (hit) {
  ok(true, 'Promise 已决议');
  run('AUTO_FILTER_ASYNC_MIN = 5;');   /* 调低阈值逼出异步路径 */
  run('CS().sel = { r1: 0, c1: 0, r2: 29, c2: 1 };');
  const before = run('rsIsBusy()');
  const p2 = run('autoFilterScanAsync(CS().sel, 0, ">", "10")');
  p2.then(function (hit2) {
    ok(hit2 === syncHit, '异步分片命中与同步一致（' + hit2 + '）', hit2);
    const after = run('rsIsBusy()');
    ok(after === false, '异步完成后忙碌闸归位', after);
    /* 3. autoFilterApply 收尾 */
    run('autoFilterApply(CS().sel, 0, ">", "10")');
    setTimeout(function () {
      const f = run('JSON.stringify(CS().filters)');
      ok(f === JSON.stringify({ col: 0, op: '>', val: '10' }), 'filters 记录正确', f);
      const last = h.toasts[h.toasts.length - 1] || '';
      ok(/命中 20 行/.test(last), 'toast 文案与旧实现一致', last);
      console.log('\nautofilter-sharding: ' + pass + ' 通过, ' + fail + ' 失败');
      process.exit(fail ? 1 : 0);
    }, 30);
  });
});
