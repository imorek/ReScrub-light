/* ===========================================================================
 * calc-worker.js —— 后台分片计算通道（Blob 内联 Worker + 主线程同内核回退）
 * ---------------------------------------------------------------------------
 * 通道为什么只能是 Blob 内联 Worker：实测（test/worker-probe.html、
 * test/worker-transfer-probe.html）已知 file:// 下脚本 URL Worker 会被拒（origin
 * 为 null），SharedArrayBuffer 需要跨域隔离响应头、file:// 下拿不到，所以只剩
 * 「Blob URL 内联 Worker + 结构化克隆 / 可转移缓冲」这一条可行路径。
 * 由此定了三条实现约束：
 *   1. Worker 侧代码必须**内联注入**，不能靠 importScripts 取工程模块；
 *   2. 内核源码由 calcKernelBuild.toString() 生成，自包含（见 calc-kernel.js）；
 *   3. 传数据只用结构化克隆（本批任务的载荷是下标数组与数值数组，都不大）。
 *
 * 一、对外接口
 *   - CalcWorker.probe()          惰性探测：构造 Blob Worker 并固定 onmessage/onerror
 *   - CalcWorker.available()      = probe() 的结果（不可用即为 false，不抛）
 *   - CalcWorker.run(task, payload, opts) → Promise<结果>
 *       可用走 Worker；**不可用 / 构造失败 / 超时 / Worker 报错一律回退到主线程
 *       同内核直算**，因此调用方无需处理失败，只拿结果（这正是「骨架」的意义：
 *       后台线程是加速项，不是可用性依赖）。
 *       只有「任务本身非法」（两个路径都会抛）才会 reject。
 *   - CalcWorker.cancel()         取消当前挂起任务并终止 Worker，下次 run 重新构造
 *   - CalcWorker.status()         通道状态快照（enabled / available / 原因 / 挂起数 / 统计）
 *   - CalcWorker.stats            计数对象：jobs / workerJobs / fallbackJobs / errors
 *                                / timedOut / cancelled / lastMs
 *   - CalcWorker.source()         生成 Worker 源码（测试据此验证「自包含」）
 *
 * 二、开关
 *   - CalcWorker.enabled  默认开；关掉即全程走主线程直算。
 *     与 B 树的差异：B 树把开关接到系统设置（SYS_CFG.calcWorker →
 *     applySysCfg）；A 树当前设置面板 / SYS_CFG 尚无该字段，而本移植不引入
 *     整套设置框架，因此这里只保留代码 / 测试可直接控制的 CalcWorker.enabled。
 *     主会话若后续增加设置项，再把该开关接到设置面板即可，不影响本通道语义。
 *
 * 三、与主线程计算的关系
 *   - 两条路径调用的是同一个 calcKernelBuild()，只是跑在不同 realm。排序键比较
 *     显式按原始下标定序（不依赖引擎稳定性），所以结果逐元素相同。
 *
 * 依赖：calc-kernel.js（内核与源码注入）；可选 window.RSLog（A 树 errorlog.js
 *         提供，缺省不影响计算）
 * =========================================================================== */
const CALC_WORKER_TIMEOUT_MS = 8000;   /* 单次后台计算的等待上限，超时即回退主线程 */
/* 触发后台计算的最小规模（参与排序的数据行数）。小范围直接主线程算：
   消息往返本身有成本，几十行的排序交给 Worker 反而更慢。 */
const CALC_WORKER_MIN_ROWS = 5000;
/* 大选区统计的后台化阈值（选区格数）。超过它就把「求和 / 最值 / 计数」的规约交
   后台内核（aggregate），避免一次大框选在主线程上扫完整个选区、拖住交互。 */
const CALC_WORKER_MIN_CELLS = 20000;
/* 大闭包重算的分片阈值与片大小（参与重算的公式格数）。超过阈值则切批求值，
   批间让出事件循环，主线程可先出一帧、也能被后续编辑取消。 */
const CALC_WORKER_MIN_CLOSURE = 5000;
const CALC_SHARD_SIZE = 2000;

/* 日志是可选能力：RSLog 在 errorlog.js 里定义且最后加载，这里只做「有则用」 */
function calcWorkerLog(level, msg, detail) {
  try {
    if (typeof window !== 'undefined' && window.RSLog && typeof window.RSLog.log === 'function') {
      window.RSLog.log(level, '后台计算', msg, detail);
    }
  } catch (e) { /* 日志通道异常不影响计算本身 */ }
}

/* 生成注入 Worker 的源码：
     var __rsKernel = (function calcKernelBuild(){ … })();
     self.onmessage = function (ev) { … __rsKernel.run(task, payload) … };
   整段只依赖语言内置对象，不引用任何工程全局，也不含 importScripts。
   回复统一为 { id, ok, result } 或 { id, ok:false, err }，便于主线程按 id 结算。 */
function calcWorkerSource() {
  return [
    'var __rsKernel = (' + calcKernelBuild.toString() + ')();',
    'self.onmessage = function (ev) {',
    '  var d = (ev && ev.data) ? ev.data : {};',
    '  var r = { id: d.id, ok: true, result: null };',
    '  try {',
    '    r.result = __rsKernel.run(d.task, d.payload);',
    '  } catch (err) {',
    '    r.ok = false;',
    '    r.err = String((err && err.name) || "Error") + ": " + String((err && err.message) || "");',
    '  }',
    '  self.postMessage(r);',
    '};'
  ].join('\n');
}

const CalcWorker = (function () {
  let enabled = true;
  let probed = false, ok = false, reason = '尚未探测';
  let worker = null, objectUrl = null;
  let seq = 0;
  const pending = {};
  const stats = {
    jobs: 0, workerJobs: 0, fallbackJobs: 0,
    errors: 0, timedOut: 0, cancelled: 0, lastMs: 0
  };

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  /* 构造 Worker 的四个前置能力，缺一即判不可用（不抛错，只降级） */
  function canConstruct() {
    /* S6.43：原先写的是 typeof URL === 'object' —— 但 URL 是**构造函数**（typeof 为 'function'），
       这个判断恒为 false → 通道探测永远失败 → 后台计算**全部静默回退主线程**。
       真实浏览器端到端验证（test/browser/app-worker.js）才把它暴露出来。
       Node 侧测不出来：Node 里 URL 同样是函数，且旧用例只测了回退路径。 */
    return typeof Worker === 'function' && typeof Blob === 'function' &&
      typeof URL !== 'undefined' && URL !== null && typeof URL.createObjectURL === 'function';
  }

  function releaseUrl() {
    if (objectUrl !== null) {
      try { URL.revokeObjectURL(objectUrl); } catch (e) { /* 撤销失败无妨 */ }
      objectUrl = null;
    }
  }

  /* 结算一个挂起任务：ok 走 resolve，其余走 reject（reject 由 run() 接住并回退） */
  function makeSettle(id) {
    return function (kind, value) {
      const p = pending[id];
      if (!p || p.done) return;
      p.done = true;
      clearTimeout(p.timer);
      delete pending[id];
      if (kind === 'ok') p.resolve(value);
      else p.reject(new Error(String(value)));
    };
  }

  /* Worker 报错（脚本异常 / 加载失败）：本批全部回退，并把通道标记为不可用，
     不再反复构造——反复重试只会让每次操作都先等一个必然失败的 Worker。 */
  function onWorkerError(ev) {
    stats.errors++;
    ok = false;
    reason = 'Worker 运行出错：' + String((ev && (ev.message || ev.type)) || 'error');
    calcWorkerLog('warn', '后台线程出错，已回退主线程计算', reason);
    const ids = Object.keys(pending);
    for (let i = 0; i < ids.length; i++) makeSettle(ids[i])('error', reason);
    try { if (worker) worker.terminate(); } catch (e) { /* 已终止 */ }
    worker = null;
    releaseUrl();
  }

  function attach(w) {
    w.onmessage = function (ev) {
      const d = (ev && ev.data) ? ev.data : {};
      const p = pending[d.id];
      if (!p) return;                                  /* 迟到或已被取消的回复：丢弃 */
      makeSettle(d.id)(d.ok ? 'ok' : 'error', d.ok ? d.result : (d.err || '后台计算失败'));
    };
    w.onerror = onWorkerError;
  }

  /* 惰性探测：只在第一次真正要用后台计算时构造，加载期零成本 */
  function probe() {
    if (probed) return ok;
    probed = true;
    if (!canConstruct()) {
      ok = false; reason = '宿主不支持 Blob 内联 Worker';
      return false;
    }
    try {
      objectUrl = URL.createObjectURL(new Blob([calcWorkerSource()], { type: 'text/javascript' }));
      worker = new Worker(objectUrl);
      attach(worker);
      ok = true; reason = '可用（Blob 内联 Worker）';
      calcWorkerLog('debug', '后台计算通道就绪', reason);
    } catch (e) {
      ok = false;
      worker = null;
      reason = '构造 Worker 失败：' + String((e && e.message) || e);
      releaseUrl();
    }
    return ok;
  }

  /* 把任务交给 Worker；返回的 Promise 在回包时 resolve，出错 / 超时 reject */
  function dispatch(task, payload, opts) {
    const id = ++seq;
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        stats.timedOut++;
        makeSettle(id)('error', '后台计算超时（' + (opts.timeoutMs || CALC_WORKER_TIMEOUT_MS) + ' ms）');
      }, opts.timeoutMs || CALC_WORKER_TIMEOUT_MS);
      pending[id] = { resolve: resolve, reject: reject, timer: timer, done: false };
      try {
        worker.postMessage({ id: id, task: task, payload: payload });
      } catch (e) {
        makeSettle(id)('error', '消息发送失败：' + String((e && e.message) || e));
      }
    });
  }

  function runOnMain(task, payload) { return calcKernel().run(task, payload); }

  /* 统一入口：任何后台侧失败都回退主线程同内核直算，调用方只拿到结果 */
  function run(task, payload, opts) {
    opts = opts || {};
    stats.jobs++;
    if (!task) return Promise.reject(new Error('缺少计算任务'));
    const t0 = nowMs();
    const finish = function (v) { stats.lastMs = nowMs() - t0; return v; };
    if (!enabled || !probe()) {
      stats.fallbackJobs++;
      /* 用 Promise 链包住主线程调用：非法任务应得到 rejected Promise，而不是
         在 run() 同步阶段直接抛出，确保两条执行路径的调用契约一致。 */
      return Promise.resolve().then(function () { return runOnMain(task, payload); }).then(finish);
    }
    return dispatch(task, payload, opts).then(
      function (v) { stats.workerJobs++; return finish(v); },
      function () { stats.fallbackJobs++; return finish(runOnMain(task, payload)); }
    );
  }

  /* 取消：终止 Worker 并让挂起任务走回退（不回退也不是错——调用方只想要结果，
     这里选择「取消即回退」，语义与超时一致，避免取消后调用方拿到半截状态） */
  function cancel() {
    const ids = Object.keys(pending);
    if (ids.length) stats.cancelled += ids.length;
    for (let i = 0; i < ids.length; i++) makeSettle(ids[i])('error', '已取消后台计算');
  }

  function terminate() {
    if (worker) { try { worker.terminate(); } catch (e) { /* 已终止 */ } }
    worker = null;
    releaseUrl();
    probed = false; ok = false; reason = '已终止，等待重新探测';
  }

  function status() {
    return {
      enabled: enabled,
      probed: probed,
      available: ok,
      reason: reason,
      timeoutMs: CALC_WORKER_TIMEOUT_MS,
      pending: Object.keys(pending).length,
      stats: { jobs: stats.jobs, workerJobs: stats.workerJobs, fallbackJobs: stats.fallbackJobs,
        errors: stats.errors, timedOut: stats.timedOut, cancelled: stats.cancelled, lastMs: stats.lastMs }
    };
  }

  return {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; },
    probe: probe,
    available: function () { return probe(); },
    run: run,
    cancel: cancel,
    terminate: terminate,
    status: status,
    stats: stats,
    source: calcWorkerSource
  };
})();
