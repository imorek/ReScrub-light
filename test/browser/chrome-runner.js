/* S6.39 Chrome 实机验证 runner（由 test/browser/serve.js 注入**真实的 index.html**）。
 * Chrome 没有 Marionette，所以改为：页面自己跑探针 → POST 结果回 serve.js。
 * 探针文件形如 `return (async function(){...})();`，用 new Function 包一层即可执行。 */
(function () {
  'use strict';

  var bootErrors = [];
  window.addEventListener('error', function (e) {
    /* 带上出处与堆栈：只有消息时无法定位是哪个函数 */
    bootErrors.push(String(e.message) + ' @' + (e.filename || '?').split('/').pop() + ':' + (e.lineno || 0) + ':' + (e.colno || 0) +
      (e.error && e.error.stack ? ' | ' + String(e.error.stack).split('\n').slice(1, 4).join(' <- ') : ''));
  });
  window.addEventListener('unhandledrejection', function (e) { bootErrors.push('rejection:' + String(e.reason)); });

  function post(name, payload) {
    try {
      return fetch('/' + name, { method: 'POST', body: typeof payload === 'string' ? payload : JSON.stringify(payload) })
        .catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  async function runProbe(file, name) {
    try {
      /* file 已以 / 开头：再拼一个 / 会得到 // → 协议相对 URL → Failed to fetch */
      var src = await (await fetch(file)).text();
      var fn = new Function(src);
      var res = await fn();
      await post(name, res);
      return 'ok';
    } catch (e) {
      await post(name, JSON.stringify({ error: e.message, stack: String(e.stack || '').split('\n').slice(0, 4) }));
      return 'error:' + e.message;
    }
  }

  (async function () {
    /* 等 bootstrap 与首屏渲染跑完（真实 index.html 的 DOM 已就绪） */
    await new Promise(function (r) { setTimeout(r, 1500); });

    await post('chrome-boot', JSON.stringify({
      errors: bootErrors,
      ua: navigator.userAgent,
      /* 能力探测：与 Firefox 侧口径一致，便于横向对比 */
      hasWorker: typeof Worker !== 'undefined',
      hasLocks: !!(navigator.locks),
      hasStream: !!(window.File && File.prototype.stream),
      hasPerfMemory: !!(window.performance && performance.memory),
      hasCollator: typeof Intl !== 'undefined' && !!Intl.Collator,
      hasStructuredClone: typeof structuredClone === 'function',
      hasIDB: typeof indexedDB !== 'undefined',
      /* 应用是否真的初始化了：sheets 为空说明初始化失败，后面的探针都没意义 */
      sheetsReady: (typeof sheets !== 'undefined' && !!sheets && sheets.length > 0),
      sheetCount: (typeof sheets !== 'undefined' && sheets) ? sheets.length : -1,
      hasGridDom: !!document.getElementById('gcanvas'),   /* 真实容器 id 是 gcanvas */
      logCounts: window.RSLog ? window.RSLog.counts() : 'no-log'
    }));

    var a = await runProbe('/test/browser/app-smoke.js', 'chrome-app-smoke');
    var b = await runProbe('/test/browser/idb-probe.js', 'chrome-idb-probe');
    await post('chrome-done', JSON.stringify({ smoke: a, idb: b }));
  })();
})();
