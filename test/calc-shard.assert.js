#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/calc-shard.assert.js —— 后台分片计算内核规约与分片边界断言
 * ---------------------------------------------------------------------------
 * A 树本文件只验证 calc-kernel.js / calc-worker.js 所拥有的纯计算契约：
 * 阈值常量、aggregate 口径、分片边界，以及通道分批调用与整批调用一致。
 * charts.js / formula.js / render.js 的业务接入由主会话另行集成，不在本
 * 专项断言中臆测尚不存在的入口。
 * 运行：node test/calc-shard.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const bad = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (actual !== undefined ? ' → ' + actual : '')); }
}
const J = v => JSON.stringify(v);
const srcOf = f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
function settle(p, ms, label) {
  return Promise.race([Promise.resolve(p), new Promise((_, rej) =>
    setTimeout(() => rej(new Error('等待超时：' + label)), ms || 4000))]);
}

console.log('\n[A] 阈值常量与内核规约');
{
  const cwSrc = srcOf('calc-worker.js');
  ok(/const CALC_WORKER_MIN_CELLS = 20000/.test(cwSrc), '大选区统计阈值 20000');
  ok(/const CALC_WORKER_MIN_CLOSURE = 5000/.test(cwSrc), '大闭包分片阈值 5000');
  ok(/const CALC_SHARD_SIZE = 2000/.test(cwSrc), '分片大小 2000');
  ok(/CALC_WORKER_MIN_ROWS = 5000/.test(cwSrc), '排序阈值 5000');
  const c = vm.createContext({ console, Math, Number, String, Boolean, JSON, Object, Array, Map, Set, Date, isNaN, parseInt, parseFloat });
  vm.runInContext(srcOf('calc-kernel.js'), c, { filename: 'calc-kernel.js' });
  const run = s => vm.runInContext(s, c);
  const agg = run('calcKernel().aggregate([3,1,4,1,5,9,2,6])');
  ok(agg.count === 8 && agg.sum === 31 && agg.min === 1 && agg.max === 9, 'aggregate count/sum/min/max 口径', J(agg));
  ok(Math.abs(agg.avg - 31 / 8) < 1e-12, 'aggregate avg 口径', String(agg.avg));
  const empty = run('calcKernel().aggregate([])');
  ok(empty.count === 0 && empty.sum === 0 && empty.min === null && empty.max === null, '空数组不产生 NaN/Infinity', J(empty));
  const negs = run('calcKernel().aggregate([-5,-3,-9])');
  ok(negs.count === 3 && negs.sum === -17 && negs.min === -9 && negs.max === -3, '负值与最值口径', J(negs));
  ok(run('calcKernel().run("aggregate",{nums:[1,2,3]}).sum') === 6, 'run 分派 aggregate 一致');
}

console.log('\n[B] 分片边界与分批等价');
(async function () {
  const c = vm.createContext({ console, Math, Number, String, Boolean, JSON, Object, Array, Map, Set, Date, setTimeout, clearTimeout });
  vm.runInContext(srcOf('calc-kernel.js'), c, { filename: 'calc-kernel.js' });
  vm.runInContext(srcOf('calc-worker.js'), c, { filename: 'calc-worker.js' });
  const size = vm.runInContext('CALC_SHARD_SIZE', c);
  const minClosure = vm.runInContext('CALC_WORKER_MIN_CLOSURE', c);
  ok(size === 2000 && minClosure === 5000, '分片常量可由通道环境读取');
  ok(Math.ceil(minClosure / size) === 3, '阈值闭包按片大小切成 3 批');
  const nums = Array.from({ length: 5001 }, (_, i) => (i % 17) - 8);
  const whole = vm.runInContext('calcKernel().aggregate(' + JSON.stringify(nums) + ')', c);
  const chunks = [];
  for (let i = 0; i < nums.length; i += size) chunks.push(nums.slice(i, i + size));
  const parts = chunks.map(x => vm.runInContext('calcKernel().aggregate(' + JSON.stringify(x) + ')', c));
  const merged = {
    count: parts.reduce((s, x) => s + x.count, 0),
    sum: parts.reduce((s, x) => s + x.sum, 0),
    min: Math.min(...parts.map(x => x.min)),
    max: Math.max(...parts.map(x => x.max)),
    avg: parts.reduce((s, x) => s + x.sum, 0) / parts.reduce((s, x) => s + x.count, 0)
  };
  ok(J(merged) === J(whole), '分批 aggregate 与整批 aggregate 口径一致', J({ merged, whole }));
  ok(chunks.length === 3 && chunks[0].length === 2000 && chunks[1].length === 2000 && chunks[2].length === 1001,
    '5001 个元素按 2000 分成 3 批', J(chunks.map(x => x.length)));

  console.log('\n[C] 无 Worker 宿主的多批回退');
  const CW = vm.runInContext('CalcWorker', c);
  ok(CW.available() === false, '本 Node vm 无 Worker 时判不可用');
  const results = [];
  for (const chunk of chunks) results.push(await settle(CW.run('aggregate', { nums: chunk }), 2000, 'C-分批'));
  ok(results.length === 3 && CW.stats.fallbackJobs === 3, '每个分片都可靠回退主线程', J(CW.stats));
  const fallbackMerged = {
    count: results.reduce((s, x) => s + x.count, 0),
    sum: results.reduce((s, x) => s + x.sum, 0),
    min: Math.min(...results.map(x => x.min)),
    max: Math.max(...results.map(x => x.max)),
    avg: results.reduce((s, x) => s + x.sum, 0) / results.reduce((s, x) => s + x.count, 0)
  };
  ok(J(fallbackMerged) === J(whole), '多批回退合并结果与整批一致', J(fallbackMerged));

  console.log('\n=== 后台分片内核断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：' + bad.join('；'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
