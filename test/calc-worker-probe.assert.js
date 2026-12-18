#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/calc-worker-probe.assert.js —— S6.43 后台计算通道「能力探测」回归门禁
 * ---------------------------------------------------------------------------
 * 背景：S6.43 在**真实浏览器**里做端到端验证时发现一个静默失效的缺陷：
 *
 *   function canConstruct() {
 *     return typeof Worker === 'function' && typeof Blob === 'function' &&
 *       typeof URL === 'object' && URL !== null && typeof URL.createObjectURL === 'function';
 *   }
 *
 *   `URL` 是**构造函数**（typeof === 'function'），不是对象 →
 *   这个判断**恒为 false** → 通道探测永远失败 →
 *   后台计算（排序次序计算、大选区统计）**全部静默回退主线程**。
 *
 *   后果特别隐蔽：功能完全正常，只是「后台线程」这个加速项从未生效，
 *   而且 Node 侧的旧用例测不出来（Node 里 URL 同样是函数，旧用例只测了回退路径）。
 *
 * 本测试用**假的浏览器环境**（Worker / Blob / URL 桩）验证：
 *   ① 探测能通过；
 *   ② 任务真的走「Worker 路径」（stats.workerJobs 增加，而非回退）；
 *   ③ Worker 回包与主线程直算结果一致；
 *   ④ 探测失败时仍然回退主线程（不抛，功能不坏）。
 * 运行：node test/calc-worker-probe.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

/* const CalcWorker 是**词法绑定**，不是 vm 上下文的属性 → 必须用 vm.runInContext 取 */
const CW = ctx => vm.runInContext('CalcWorker', ctx);
const CWStats = ctx => JSON.parse(JSON.stringify(vm.runInContext('CalcWorker.stats', ctx)));
const CWStatus = ctx => vm.runInContext('CalcWorker.status()', ctx);

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 造一个「像浏览器」的执行环境：Worker / Blob / URL 都可用，Worker 会真的回包 */
function makeBrowserishCtx(opts) {
  const opts2 = opts || {};
  const workers = [];
  class FakeWorker {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      workers.push(this);
    }
    postMessage(data) {
      const self = this;
      /* 真实 Worker 是异步的：用 setTimeout 模拟一次消息往返 */
      setTimeout(() => {
        if (self.terminated) return;
        if (opts2.workerThrows) { if (self.onerror) self.onerror({ type: 'error', message: 'boom' }); return; }
        let result = null, okFlag = true, err = '';
        try { result = ctx.__kernel().run(data.task, data.payload); }
        catch (e) { okFlag = false; err = String(e && e.message ? e.message : e); }
        if (self.onmessage) self.onmessage({ data: { id: data.id, ok: okFlag, result: result, err: err } });
      }, opts2.delayMs || 1);
    }
    terminate() { this.terminated = true; }
  }
  const ctx = vm.createContext({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
    Promise,
    Worker: FakeWorker,
    Blob: class FakeBlob { constructor(parts, o) { this.parts = parts; this.type = o && o.type; } },
    /* URL 在浏览器与 Node 里都是**构造函数**（typeof === 'function'）——这正是原缺陷的根源 */
    URL: class FakeURL {
      static createObjectURL() { return 'blob:fake/' + (FakeURL._n = (FakeURL._n || 0) + 1); }
      static revokeObjectURL() { }
    },
    document: { addEventListener() { }, getElementById() { return null; } },
    toast() { }, renderGrid() { }, renderSheetTabs() { }, updateUndoBtns() { }, layout() { }
  });
  for (const f of ['model.js', 'formula.js', 'calc-kernel.js', 'calc-worker.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
  }
  ctx.__kernel = () => vm.runInContext('calcKernel()', ctx);
  ctx.__workers = workers;
  return ctx;
}

(async () => {
  /* ============ ① 探测通过（URL 是函数也要认） ============ */
  {
    const ctx = makeBrowserishCtx({});
    const available = CW(ctx).available();
    ok(available === true, '浏览器式环境下通道探测通过（URL 是构造函数也算支持）',
      { reason: CWStatus(ctx).reason });
    ok(ctx.__workers.length === 1, '探测确实构造了一个 Worker', ctx.__workers.length);
    ok(/可用/.test(CWStatus(ctx).reason || ''), '状态里说明通道可用', CWStatus(ctx).reason);
  }

  /* ============ ② 任务真的走 Worker 路径 ============ */
  {
    const ctx = makeBrowserishCtx({});
    const keys = [];
    for (let i = 0; i < 1000; i++) keys.push((1000 - i) % 97);
    const before = CWStats(ctx);
    const res = await CW(ctx).run('sortIndex', { keys: keys, desc: false });
    const after = CWStats(ctx);
    ok(after.workerJobs === before.workerJobs + 1, '任务走了 Worker 路径（不是回退主线程）', after);
    ok(after.fallbackJobs === before.fallbackJobs, '没有发生回退', after);
    ok(Array.isArray(res) && res.length === keys.length, 'Worker 回包长度正确', res && res.length);
  }

  /* ============ ③ Worker 结果与主线程直算一致 ============ */
  {
    const ctx = makeBrowserishCtx({});
    const keys = [];
    for (let i = 0; i < 500; i++) keys.push(i % 3 === 0 ? i : 't' + (i % 17));
    const w = await CW(ctx).run('sortIndex', { keys: keys, desc: false });
    const m = vm.runInContext('calcKernel().run("sortIndex", { keys: ' + JSON.stringify(keys) + ', desc: false })', ctx);
    ok(JSON.stringify(w) === JSON.stringify(m), 'Worker 结果与主线程直算逐元素相同');
    const w2 = await CW(ctx).run('sortIndex', { keys: keys, desc: true });
    const m2 = vm.runInContext('calcKernel().run("sortIndex", { keys: ' + JSON.stringify(keys) + ', desc: true })', ctx);
    ok(JSON.stringify(w2) === JSON.stringify(m2), '降序时也逐元素相同');
  }

  /* ============ ④ Worker 报错时回退主线程（功能不坏） ============ */
  {
    const ctx = makeBrowserishCtx({ workerThrows: true });
    const before = CWStats(ctx);
    const res = await CW(ctx).run('sortIndex', { keys: [3, 1, 2], desc: false });
    const after = CWStats(ctx);
    ok(after.fallbackJobs === before.fallbackJobs + 1, 'Worker 出错时回退主线程', after);
    ok(Array.isArray(res) && res.length === 3, '回退后仍拿到正确结果', res);
  }

  /* ============ ⑤ 完全没有 Worker 的环境：探测失败但不抛 ============ */
  {
    const ctx = vm.createContext({
      console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
      Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, Promise,
      document: { addEventListener() { }, getElementById() { return null; } },
      toast() { }, renderGrid() { }
    });
    for (const f of ['model.js', 'formula.js', 'calc-kernel.js', 'calc-worker.js']) {
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
    }
    ok(CW(ctx).available() === false, '没有 Worker 时探测返回 false（不抛）');
    const res = await CW(ctx).run('sortIndex', { keys: [2, 1], desc: false });
    ok(Array.isArray(res) && res.length === 2, '探测失败时任务仍能完成（回退主线程）', res);
  }

  /* ============ ⑥ 源码自检：canConstruct 不得用 typeof URL === 'object' ============ */
  {
    const src = fs.readFileSync(path.join(ROOT, 'js', 'calc-worker.js'), 'utf8');
    /* 只看**代码**：注释里为了说明问题会引用旧写法，不能误判 */
    const codeOnly = src.split('\n').filter(function (ln) { const t = ln.trim(); return !(t.startsWith('/*') || t.startsWith('*') || t.startsWith('//')); }).join('\n');
    ok(!/typeof URL === 'object'/.test(codeOnly),
      "源码里不再有 typeof URL === 'object'（URL 是构造函数，判断恒假）");
    ok(/typeof URL\.createObjectURL === 'function'/.test(codeOnly),
      '能力判断改为直接检查 URL.createObjectURL 是函数');
  }

  console.log('\n=== 后台计算通道探测门禁汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
