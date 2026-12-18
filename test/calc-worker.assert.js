#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/calc-worker.assert.js —— A 树后台分片计算通道专项断言
 * ---------------------------------------------------------------------------
 * 覆盖：内核自包含、Worker 源码协议、不可用/异常/超时/取消回退、开关，
 * 以及后台路径与主线程路径逐元素一致。这里只验证已移植的纯计算通道；
 * charts.js / formula.js / render.js 的业务接入由主会话另行集成。
 * 运行：node test/calc-worker.assert.js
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
function loadKernelContext(extra) {
  const c = vm.createContext(Object.assign({ console }, extra || {}));
  vm.runInContext(srcOf('calc-kernel.js'), c, { filename: 'calc-kernel.js' });
  return c;
}
function loadChannelContext(extra) {
  const c = loadKernelContext(Object.assign({ setTimeout, clearTimeout, Date }, extra || {}));
  vm.runInContext(srcOf('calc-worker.js'), c, { filename: 'calc-worker.js' });
  return c;
}

/* 进程内 Worker 桩：真跑注入源码，并可模拟正常、报错、超时。 */
function makeFakes() {
  const urls = {}; let seq = 0;
  const instances = [];
  const state = { mode: 'ok' };
  class BlobStub { constructor(parts, opts) { this.parts = parts || []; this.type = (opts && opts.type) || ''; } }
  const URLStub = {
    createObjectURL(b) { const u = 'blob:fake-' + (++seq); urls[u] = (b && b.parts ? b.parts.join('') : ''); return u; },
    revokeObjectURL(u) { delete urls[u]; }
  };
  class WorkerStub {
    constructor(url) { this.url = url; this.onmessage = null; this.onerror = null; this.terminated = false; instances.push(this); }
    postMessage(msg) {
      const self = this;
      if (state.mode === 'silent') return;
      if (state.mode === 'throw') {
        setTimeout(() => { if (self.onerror) self.onerror({ type: 'error', message: '模拟 Worker 脚本错误' }); }, 0);
        return;
      }
      const calls = [];
      const box = vm.createContext({ self: { onmessage: null, postMessage(m) { calls.push(m); } }, console });
      vm.runInContext(urls[this.url] || '', box, { filename: 'inline-worker.js' });
      vm.runInContext('self.onmessage({data:' + JSON.stringify(msg) + '});', box);
      const reply = calls[0];
      setTimeout(() => { if (self.onmessage) self.onmessage({ data: reply }); }, 0);
    }
    terminate() { this.terminated = true; }
  }
  return { state, instances, urls, globals: { Blob: BlobStub, URL: URLStub, Worker: WorkerStub } };
}

(async function main() {
  console.log('\n[A] 内核自包含与基础口径');
  const ctx = loadKernelContext();
  ok(vm.runInContext('typeof calcKernelBuild', ctx) === 'function', 'calcKernelBuild 是可注入的顶层函数');
  ok(vm.runInContext('CALC_KERNEL_VERSION', ctx) === 'calc-kernel/2', '内核版本为 calc-kernel/2');
  const buildSrc = vm.runInContext('calcKernelBuild.toString()', ctx);
  const forbidden = ['document', 'window', 'importScripts', 'CS(', 'esc(', 'asNum', 'calcKernelSingleton', 'calcKernel(', 'Math.random'];
  ok(!forbidden.some(t => buildSrc.includes(t)), '内核源码不含外部工程引用');
  try {
    const bare = vm.createContext({ console });
    vm.runInContext('var K=(' + buildSrc + ')();', bare);
    ok(J(vm.runInContext('K.run("sortIndex",{keys:[3,null,1],desc:false})', bare)) === J([2, 0, 1]),
      '内核源码在空白沙箱可独立求值');
  } catch (e) { ok(false, '内核源码在空白沙箱可独立求值', String(e && e.message)); }
  const K = vm.runInContext('calcKernel()', ctx);
  ok(J(K.sortIndex([3, 1, 2], false)) === J([1, 2, 0]), '数值升序');
  ok(J(K.sortIndex([3, 1, 2], true)) === J([0, 2, 1]), '数值降序');
  ok(J(K.sortIndex([2, null, 1, undefined, 3], false)) === J([2, 0, 4, 1, 3]), '空值恒最后且组内原序');
  ok(J(K.sortIndex(['b', 'a', 'C'], false)) === J([1, 0, 2]), '文本按 Intl.Collator 口径');
  ok(J(K.sortIndex([1, 1, 1], false)) === J([0, 1, 2]), '等键按原始下标稳定排序');
  ok(J(K.aggregate([1, 2, 3, 4])) === J({ count: 4, sum: 10, min: 1, max: 4, avg: 2.5 }), 'aggregate 基础口径');
  ok(J(K.aggregate([NaN, Infinity, -Infinity, '7', null, 5])) === J({ count: 1, sum: 5, min: 5, max: 5, avg: 5 }), 'aggregate 只统计有限数值');
  let threw = '';
  try { K.run('nope', {}); } catch (e) { threw = String(e && e.message); }
  ok(threw.startsWith('未知计算任务'), '未知任务抛可读错误', threw);

  console.log('\n[B] Worker 源码协议');
  const fakes = makeFakes();
  const chCtx = loadChannelContext(fakes.globals);
  const wSrc = vm.runInContext('calcWorkerSource()', chCtx);
  ok(!wSrc.includes('importScripts'), 'Worker 源码不依赖 importScripts');
  ok(wSrc.includes('__rsKernel') && wSrc.includes('self.onmessage'), 'Worker 源码含内核注入与消息入口');
  try {
    const calls = [];
    const box = vm.createContext({ self: { onmessage: null, postMessage(m) { calls.push(m); } }, console });
    vm.runInContext(wSrc, box);
    vm.runInContext('self.onmessage({data:{id:7,task:"sortIndex",payload:{keys:[3,1,2],desc:false}}});', box);
    ok(J(calls[0]) === J({ id: 7, ok: true, result: [1, 2, 0] }), 'Worker 源码在空白沙箱可独立完成一次往返', J(calls[0]));
  } catch (e) { ok(false, 'Worker 源码在空白沙箱可独立完成一次往返', String(e && e.message)); }

  console.log('\n[C] 不可用时可靠回退');
  const noWorkerCtx = loadChannelContext();
  const CW0 = vm.runInContext('CalcWorker', noWorkerCtx);
  ok(CW0.status().probed === false, '首次调用前不探测');
  ok(CW0.available() === false, '无 Worker 能力时判不可用');
  ok(CW0.enabled === true, '默认启用');
  const fallback = await settle(CW0.run('sortIndex', { keys: [3, 1, 2], desc: false }), 2000, 'C-回退');
  ok(J(fallback) === J([1, 2, 0]), '不可用时回退主线程同内核直算', J(fallback));
  ok(CW0.stats.fallbackJobs === 1 && CW0.stats.workerJobs === 0, '统计区分回退与后台', J(CW0.stats));
  CW0.enabled = false;
  const off = await settle(CW0.run('sortIndex', { keys: [2, 1], desc: true }), 2000, 'C-关闭');
  ok(J(off) === J([0, 1]), '开关关闭时主线程直算可用', J(off));
  let rejected = '';
  try { await settle(CW0.run('nope', {}), 2000, 'C-非法任务'); } catch (e) { rejected = String(e && e.message); }
  ok(rejected.startsWith('未知计算任务'), '非法任务如实拒绝', rejected);

  console.log('\n[D] Worker 正常、异常、超时、取消路径');
  const CW = vm.runInContext('CalcWorker', chCtx);
  ok(CW.available() === true, '有 Worker 能力时判可用');
  ok(fakes.instances.length === 1, '探测只构造一个 Worker');
  const normal = await settle(CW.run('sortIndex', { keys: [5, 3, 9, 1], desc: false }), 3000, 'D-正常');
  ok(J(normal) === J([3, 1, 0, 2]), 'Worker 正常往返结果正确', J(normal));
  ok(CW.stats.workerJobs === 1 && CW.stats.fallbackJobs === 0, '正常往返计入后台完成', J(CW.stats));
  const before = fakes.instances.length;
  await settle(CW.run('aggregate', { nums: [1, 2, 3] }), 3000, 'D-复用');
  ok(fakes.instances.length === before, '同一 Worker 被复用');
  fakes.state.mode = 'throw';
  const errored = await settle(CW.run('sortIndex', { keys: [2, 1], desc: true }), 3000, 'D-报错');
  ok(J(errored) === J([0, 1]), 'Worker 报错仍回退出正确结果', J(errored));
  ok(CW.stats.errors === 1 && CW.status().available === false, '报错后标记不可用并计数');
  fakes.state.mode = 'ok';
  CW.terminate();
  await settle(CW.run('sortIndex', { keys: [1, 2] }, { timeoutMs: 500 }), 3000, 'D-重建');
  fakes.state.mode = 'silent';
  const timedOut = await settle(CW.run('sortIndex', { keys: [4, 2, 3], desc: false }, { timeoutMs: 200 }), 3000, 'D-超时');
  ok(J(timedOut) === J([1, 2, 0]), '超时时回退出正确结果', J(timedOut));
  ok(CW.stats.timedOut >= 1, '超时计数增加');
  const cancelledBefore = CW.stats.cancelled;
  const pending = CW.run('sortIndex', { keys: [9, 8, 7], desc: false }, { timeoutMs: 5000 });
  CW.cancel();
  const cancelled = await settle(pending, 3000, 'D-取消');
  ok(J(cancelled) === J([2, 1, 0]), '取消后仍回退出正确结果', J(cancelled));
  ok(CW.stats.cancelled > cancelledBefore, '取消计数增加');

  console.log('\n[E] Worker 与主线程结果逐元素一致');
  fakes.state.mode = 'ok';
  CW.terminate();
  const keys = [];
  let seed = 424242;
  for (let i = 0; i < 6000; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; keys.push(seed % 997); }
  const viaWorker = await settle(CW.run('sortIndex', { keys, desc: false }), 6000, 'E-后台');
  CW.enabled = false;
  const viaMain = await settle(CW.run('sortIndex', { keys, desc: false }), 6000, 'E-主线程');
  CW.enabled = true;
  ok(J(viaWorker) === J(viaMain), '6000 元素后台路径与主线程路径逐元素相同');
  ok(vm.runInContext('CALC_WORKER_TIMEOUT_MS', chCtx) === 8000, '默认超时 8000ms');
  ok(vm.runInContext('CALC_WORKER_MIN_ROWS', chCtx) === 5000, '排序阈值 5000');

  console.log('\n=== 后台分片计算通道断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：' + bad.join('；'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
