/* ===========================================================================
 * test/browser/app-worker.js —— 后台计算通道在**真实浏览器**里的端到端验证
 * ---------------------------------------------------------------------------
 * 为什么需要它：S6.37 只验证了「Blob 内联 Worker 能不能跑」这个**前提**
 *   （探针 PASS），并没有跑通本项目自己的 js/calc-worker.js 实际链路。
 *   通道真跑不通时，排序/大选区统计会静默回退到主线程 —— 性能没了，
 *   但**功能看起来是正常的**（最难发现的一类假象）。
 *
 * 本脚本验证：
 *   1) 通道探测可用；
 *   2) sortIndex 任务走**真实 Worker**（stats.workerJobs 增加，而非回退）；
 *   3) Worker 返回的排序下标与主线程直算**逐元素相同**；
 *   4) aggregate 任务同样走 Worker 且结果正确；
 *   5) 应用层的大规模异步排序确实把「次序计算」交给了后台
 *      （rsSortAsync → doSortAsync → CW.run('sortIndex')）；
 *   6) 全程无未捕获错误。
 * 由 test/browser-verify.sh 在 headless Firefox 里执行。
 * =========================================================================== */
return (async function () {
  var out = {};
  try {
    /* ---- 0) 前提：通道本身存在且已启用 ---- */
    /* 注意：Marionette 的 executeScript 跑在**沙箱**里，看得到页面全局对象的属性，
       但看不到页面脚本里的 const/let **词法绑定**（CalcWorker 就是 const）。
       所以这里用 window.eval 在**页面自己的全局作用域**里取它。 */
    var CW = null;
    try { CW = window.eval('CalcWorker'); } catch (e) { out.calcWorkerEvalError = e.message; }
    out.hasCalcWorker = !!CW;
    out.hasCalcWorkerGlobal = (typeof CalcWorker !== 'undefined');
    if (!out.hasCalcWorker) { out.error = 'CalcWorker 未定义'; return JSON.stringify(out); }
    out.enabled = !!CW.enabled;
    out.available = !!CW.available();
    out.probeReason = (CW.status && CW.status().reason) || '';
    out.statsAtStart = JSON.parse(JSON.stringify(CW.stats));   /* 开机时是否已经有任务跑过 */
    out.pendingAtStart = CW.status ? CW.status().pending : -1;

    /* ---- 1) sortIndex：真实 Worker 往返 + 与主线程逐元素对拍 ---- */
    var N = 20000;
    var keys = new Array(N);
    for (var i = 0; i < N; i++) {
      /* 一半是数值、一半是文本：两条比较通道都要走到 */
      keys[i] = (i % 2 === 0) ? ((N - i) % 1009) : ('文本' + (i % 733));
    }
    var before = JSON.parse(JSON.stringify(CW.stats));
    var wRes = await CW.run('sortIndex', { keys: keys, desc: false });
    var after = JSON.parse(JSON.stringify(CW.stats));
    out.workerJobsDelta = after.workerJobs - before.workerJobs;
    out.fallbackJobsDelta = after.fallbackJobs - before.fallbackJobs;
    out.usedWorker = out.workerJobsDelta > 0 && out.fallbackJobsDelta === 0;

    /* 主线程直算同一批键（走同一内核、同一比较口径） */
    var mainRes = calcKernel().run('sortIndex', { keys: keys, desc: false });
    out.sameLength = (wRes.length === mainRes.length);
    var firstDiff = -1;
    for (var j = 0; j < Math.min(wRes.length, mainRes.length); j++) {
      if (wRes[j] !== mainRes[j]) { firstDiff = j; break; }
    }
    out.identical = out.sameLength && firstDiff === -1;
    out.firstDiff = firstDiff;

    /* 排序结果的自检（键是数值与文本混合，整体「非降」不成立）：
       ① 下标必须是 0..N-1 的**完整排列**；
       ② 纯数值那一半按数值应非降。 */
    var seen = new Uint8Array(N), permOK = true;
    for (var q2 = 0; q2 < mainRes.length; q2++) {
      var ix = mainRes[q2];
      if (ix < 0 || ix >= N || seen[ix]) { permOK = false; break; }
      seen[ix] = 1;
    }
    out.isPermutation = permOK;
    var numsOnly = [], txtOnly = 0;
    for (var q3 = 0; q3 < mainRes.length; q3++) {
      var kv = keys[mainRes[q3]];
      if (typeof kv === 'number') numsOnly.push(kv); else txtOnly++;
    }
    var nonDecreasing = true;
    for (var k = 1; k < numsOnly.length; k++) if (numsOnly[k] < numsOnly[k - 1]) { nonDecreasing = false; break; }
    out.numericNonDecreasing = nonDecreasing;
    out.textCount = txtOnly;

    /* ---- 2) aggregate：真实 Worker 往返 + 数值正确 ---- */
    var nums = new Float64Array(50000);
    var expect = 0;
    for (var m = 0; m < nums.length; m++) { nums[m] = (m % 97) * 0.5 - 10; expect += nums[m]; }
    var before2 = JSON.parse(JSON.stringify(CW.stats));
    var agg = await CW.run('aggregate', { nums: nums });
    var after2 = JSON.parse(JSON.stringify(CW.stats));
    out.aggWorkerJobsDelta = after2.workerJobs - before2.workerJobs;
    out.aggUsedWorker = out.aggWorkerJobsDelta > 0;
    out.aggSum = agg && typeof agg.sum === 'number' ? agg.sum : null;
    out.aggExpected = expect;
    out.aggCorrect = out.aggSum !== null && Math.abs(out.aggSum - expect) < 1e-6;
    out.aggMin = agg ? agg.min : null, out.aggMax = agg ? agg.max : null;
    out.aggMinCorrect = agg && agg.min === -10;
    out.aggMaxCorrect = agg && agg.max === 38;   /* (96*0.5-10) */

    /* ---- 3) 应用层：大排序是否真的走了后台 ---- */
    try {
      var R = 12000, C = 3;
      setGridRows(R + 5);
      for (var r = 0; r < R; r++) for (var c = 0; c < C; c++) {
        var o = ensureCell(r, c); o.f = ''; o.v = c === 0 ? String((R - r) % 1009) : ('v' + r + '_' + c);
      }
      CS()._store.compact();
      CS().sel = { r1: 0, c1: 0, r2: R - 1, c2: C - 1 };
      var before3 = JSON.parse(JSON.stringify(CW.stats));
      await rsSortAsync(0, false, false, CS().sel, {});
      var after3 = JSON.parse(JSON.stringify(CW.stats));
      out.appSortWorkerJobsDelta = after3.workerJobs - before3.workerJobs;
      out.appSortUsedWorker = out.appSortWorkerJobsDelta > 0;
      /* 排序结果正确性自检 */
      var vals = [];
      for (var q = 0; q < R; q++) vals.push(CS()._store.readV(q, 0));
      var sortedCopy = vals.slice().sort(function (x, y) { return Number(x) - Number(y); });
      out.appSortCorrect = JSON.stringify(vals) === JSON.stringify(sortedCopy);
      out.liveAfterSort = CS()._store.live.size;
    } catch (e) { out.appSortError = e.message; }

    /* ---- 4) 大选区统计：渲染后的状态栏会对 36000 格的选区求规约，
       按阈值也该走后台。等它跑完，确认没有挂起的任务（不是泄漏）。 ---- */
    await new Promise(function (r) { setTimeout(r, 800); });
    out.finalWorkerJobs = CW.stats.workerJobs;
    out.finalFallbackJobs = CW.stats.fallbackJobs;
    out.finalJobs = CW.stats.jobs;
    out.finalPending = CW.status ? CW.status().pending : -1;
    out.noStuckJob = out.finalPending === 0;
    out.allJobsAccounted = (out.finalWorkerJobs + out.finalFallbackJobs) === out.finalJobs;

    out.stats = CW.stats;
    out.status = CW.status ? CW.status() : null;
    out.logCounts = window.RSLog ? window.RSLog.counts() : 'n/a';
  } catch (e) {
    out.error = e.message + ' @ ' + ((e.stack || '').split('\n')[1] || '');
  }
  return JSON.stringify(out);
})();
