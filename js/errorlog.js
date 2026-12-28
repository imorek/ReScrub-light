/* ===========================================================================
 * errorlog.js —— 全局错误处理与运行日志中心
 * ---------------------------------------------------------------------------
 * 目标：把「散落在各处的 try/catch 静默失败」变成「有级别、有来源、可检索、
 *   可导出」的统一日志，并兜住所有未被捕获的脚本错误与 Promise 拒绝。
 *
 * 一、日志中心 RSLog（全局唯一，挂到 window.RSLog）
 *   RSLog.log(level, tag, msg, detail)   写一条日志（level: debug/info/warn/error）
 *   RSLog.debug/info/warn/error(tag,msg,detail)  便捷写法；error 按配置弹出提示
 *   RSLog.safe(fn, tag, fallback)   执行 fn，异常自动记入日志并返回 fallback
 *   RSLog.wrap(fn, tag)             返回包装后的函数（保留 this 与参数），异常自动记录
 *   RSLog.list() / counts() / clear() / subscribe(fn)   读取、计数、清空、订阅
 *   RSLog.text() / download(fmt)    导出为文本 / 下载 .txt 或 .json
 *   RSLog.backend(cb)               读取本地服务日志尾部（GET /api/logs）
 *
 * 二、自动捕获（setup 时装配，永不重复注册）
 *   - window 'error'（含脚本报错与图片/脚本等资源加载失败）
 *   - window 'unhandledrejection'（未处理的 Promise 拒绝）
 *   - console.error / console.warn 镜像（可在面板里关闭）
 *   - 相同 tag+msg 的连续错误在 3 秒内合并计数，避免刷屏
 *
 * 三、面板 UI（「视图」选项卡 → 诊断 → 运行日志 / 状态栏徽标 / Ctrl+Alt+L）
 *   - 级别筛选、关键词搜索、自动滚底、清空、复制、导出 txt/json
 *   - 「后端日志」一键读取本地服务的日志尾部
 *   - 底部设置：保留条数、镜像控制台、错误弹提示
 *
 * 四、对外：window.RSLog、ACTIONS.runLog / clearLog / uploadLog、initErrorLog()
 * 依赖：core.js（el/ico/toast）、actions.js（ACTIONS）
 * =========================================================================== */
'use strict';
(function () {
  if (window.RSLog) { return; }

  /* ============================ 配置与数据 ============================ */
  var CFG_KEY = 'rs_log_cfg';
  var DEF_CFG = { max: 1000, mirror: true, popup: true, autoScroll: true };
  var LEVELS = ['debug', 'info', 'warn', 'error'];
  var LVTXT = { debug: '调试', info: '信息', warn: '警告', error: '错误' };
  var LVRANK = { debug: 0, info: 1, warn: 2, error: 3 };
  var MAX_OPT = [500, 1000, 2000, 5000];

  var cfg = (function () {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(CFG_KEY) || '{}') || {}; } catch (e) { o = {}; }
    for (var k in DEF_CFG) { if (o[k] === undefined) { o[k] = DEF_CFG[k]; } }
    o.max = Math.max(100, Math.min(20000, parseInt(o.max, 10) || DEF_CFG.max));
    return o;
  })();
  function cfgSave() { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* 存不下就只用内存 */ } }

  var items = [];
  var counts = { debug: 0, info: 0, warn: 0, error: 0 };
  var seq = 0, subs = [];

  function two(n) { return n < 10 ? '0' + n : '' + n; }
  function hms(d) { return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) + '.' + ('00' + d.getMilliseconds()).slice(-3); }
  function stamp(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + hms(d); }
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function notify() { for (var i = 0; i < subs.length; i++) { try { subs[i](); } catch (e) { /* 订阅者异常不影响主流程 */ } } }
  function beInfo() {
    try { return (typeof BE !== 'undefined' && BE) ? BE : null; } catch (e) { return null; }
  }

  /* 写入一条日志；短时间内同来源同内容的重复项合并为「×N」
   * 容错设计：合并窗口内允许中间插入其它日志（例如错误同时弹出一条提示），
   *   因此不只看最后一条，而是回看最近 8 条；仍找不到才新建条目。 */
  function push(level, tag, msg, detail) {
    if (LEVELS.indexOf(level) < 0) { level = 'info'; }
    var now = Date.now(), dnow = new Date(now), key = level + '|' + tag + '|' + msg;
    for (var k = items.length - 1, seen = 0; k >= 0 && seen < 8; k--, seen++) {
      var c = items[k];
      if (c.key === key && (now - c.tms) < 3000) {
        c.n = (c.n || 1) + 1; c.tms = now; c.t = hms(dnow);
        notify();
        return c;
      }
    }
    var it = { id: ++seq, level: level, tag: tag || '应用', msg: cut(msg, 2000),
               detail: detail == null ? '' : String(detail), t: hms(dnow), ts: stamp(dnow), n: 1, key: key, tms: now };
    items.push(it);
    counts[level] = (counts[level] || 0) + 1;
    while (items.length > cfg.max) {
      var d = items.shift();
      counts[d.level] = Math.max(0, (counts[d.level] || 1) - 1);
    }
    notify();
    return it;
  }

  /* ============================ 对外日志中心 ============================ */
  var RSLog = {
    log: function (level, tag, msg, detail) { return push(level, tag, msg, detail); },
    debug: function (tag, msg, detail) { return push('debug', tag, msg, detail); },
    info: function (tag, msg, detail) { return push('info', tag, msg, detail); },
    warn: function (tag, msg, detail) { return push('warn', tag, msg, detail); },
    error: function (tag, msg, detail) {
      var it = push('error', tag, msg, detail);
      if (cfg.popup && typeof toast === 'function') { toast('出错了：' + cut(it.msg, 56)); }
      return it;
    },
    list: function () { return items; },
    counts: function () { return { debug: counts.debug, info: counts.info, warn: counts.warn, error: counts.error, total: items.length }; },
    clear: function () { items.length = 0; counts = { debug: 0, info: 0, warn: 0, error: 0 }; notify(); },
    subscribe: function (fn) { subs.push(fn); return function () { var i = subs.indexOf(fn); if (i >= 0) { subs.splice(i, 1); } }; },
    config: function () { return cfg; },
    setMax: function (n) { cfg.max = Math.max(100, Math.min(20000, parseInt(n, 10) || DEF_CFG.max)); cfgSave(); push('info', '日志', '保留条数已设为 ' + cfg.max); },
    safe: function (fn, tag, fallback) {
      try { return fn(); }
      catch (e) { push('error', tag || '应用', e && e.message ? e.message : String(e), e && e.stack ? e.stack : ''); return fallback; }
    },
    wrap: function (fn, tag) {
      if (typeof fn !== 'function') { return fn; }
      return function () {
        try { return fn.apply(this, arguments); }
        catch (e) { push('error', tag || '应用', e && e.message ? e.message : String(e), e && e.stack ? e.stack : ''); }
      };
    },
    text: function (onlyLevel) {
      var out = ['# ReScrub-light 运行日志  ' + stamp(new Date()),
                 '# 共 ' + items.length + ' 条（调试 ' + counts.debug + ' / 信息 ' + counts.info + ' / 警告 ' + counts.warn + ' / 错误 ' + counts.error + '）', ''];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (onlyLevel && LVRANK[it.level] < LVRANK[onlyLevel]) { continue; }
        out.push('[' + it.ts + '] [' + LVTXT[it.level].toUpperCase() + '] ' + it.tag + ' · ' + it.msg + (it.n > 1 ? '  (x' + it.n + ')' : ''));
        if (it.detail) { out.push('        ' + it.detail.replace(/\n/g, '\n        ')); }
      }
      return out.join('\n');
    },
    download: function (fmt) {
      fmt = fmt === 'json' ? 'json' : 'txt';
      var text = fmt === 'json'
        ? JSON.stringify({ exportedAt: new Date().toISOString(), counts: RSLog.counts(), items: items }, null, 2)
        : RSLog.text();
      var name = 'ReScrub-light-运行日志-' + stamp(new Date()).replace(/[: ]/g, '-') + '.' + fmt;
      try {
        var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        push('info', '日志', '已导出运行日志：' + name);
      } catch (e) {
        push('error', '日志', '导出失败：' + (e && e.message ? e.message : e), '');
      }
    },
    backend: function (cb) {
      if (typeof fetch !== 'function') { cb('当前环境不支持网络请求'); return; }
      var b = beInfo();
      var base = (b && b.url) ? b.url : 'http://127.0.0.1:8765';
      fetch(base + '/api/logs?lines=300', { cache: 'no-store' }).then(function (r) {
        if (!r.ok) { throw new Error('HTTP ' + r.status); }
        return r.json();
      }).then(function (j) { cb(null, j); })
        .catch(function (e) { cb(e && e.message ? e.message : String(e)); });
    },
    open: function () { openPane(); },
    close: function () { closePane(); },
    toggle: function () { togglePane(); }
  };

  /* ============================ 自动捕获 ============================ */
  var origConsole = null;
  function joinArgs(a) {
    var out = [];
    for (var i = 0; i < a.length; i++) {
      var v = a[i];
      if (v instanceof Error) { out.push(v.message + (v.stack ? '\n' + v.stack : '')); }
      else if (v && typeof v === 'object') { try { out.push(JSON.stringify(v)); } catch (e) { out.push('[对象]'); } }
      else { out.push(String(v)); }
    }
    return cut(out.join(' '), 1500);
  }
  function installConsole() {
    if (origConsole || typeof console === 'undefined') { return; }
    origConsole = { error: console.error, warn: console.warn };
    console.error = function () {
      try { origConsole.error.apply(console, arguments); } catch (e) { /* 忽略 */ }
      if (cfg.mirror) { push('error', '控制台', joinArgs(arguments)); }
    };
    console.warn = function () {
      try { origConsole.warn.apply(console, arguments); } catch (e) { /* 忽略 */ }
      if (cfg.mirror) { push('warn', '控制台', joinArgs(arguments)); }
    };
  }

  var globalsInstalled = false;
  function installGlobal() {
    if (globalsInstalled) { return; }
    globalsInstalled = true;
    window.addEventListener('error', function (ev) {
      try {
        if (ev && ev.message) {
          RSLog.error('脚本', ev.message,
            (ev.filename ? String(ev.filename).split('/').pop() : '') + ':' + (ev.lineno || 0) + ':' + (ev.colno || 0) +
            (ev.error && ev.error.stack ? '\n' + ev.error.stack : ''));
        } else if (ev && ev.target && ev.target !== window && (ev.target.src || ev.target.href)) {
          var u = ev.target.src || ev.target.href;
          push('warn', '资源', '加载失败：' + String(u).split('/').pop(), u);
        }
      } catch (e) { /* 捕获器自身异常不允许再抛出 */ }
    }, true);
    window.addEventListener('unhandledrejection', function (ev) {
      try {
        var r = ev ? ev.reason : null;
        RSLog.error('Promise', r && r.message ? r.message : String(r), r && r.stack ? r.stack : '');
      } catch (e) { /* 忽略 */ }
    });
    installConsole();
  }
  function installHotkey() {
    window.addEventListener('keydown', function (e) {
      if (!e.ctrlKey || !e.altKey) { return; }
      if ((e.key || '').toLowerCase() === 'l') { e.preventDefault(); togglePane(); }
    });
  }

  /* ============================ 状态栏徽标 ============================ */
  var badgeEl = null;
  function installStatusBadge() {
    if (badgeEl) { return; }
    var right = document.querySelector('.sbar .right');
    if (!right) { return; }
    badgeEl = el('button', 'lg-badge', '');
    badgeEl.addEventListener('click', function () { openPane(); });
    right.insertBefore(badgeEl, right.firstChild);
    updateBadge();
  }
  function updateBadge() {
    if (!badgeEl) { return; }
    var n = counts.error, w = counts.warn;
    badgeEl.innerHTML = ico(n ? 'bug' : 'log', 12) + '<span>' + (n ? ('错误 ' + n) : '日志') + '</span>';
    badgeEl.className = 'lg-badge' + (n ? ' has-err' : '');
    badgeEl.title = '运行日志：错误 ' + n + ' · 警告 ' + w + '（点击查看，Ctrl+Alt+L）';
  }

  /* ============================ 日志面板 ============================ */
  var UI = { open: false, mask: null, listEl: null, filter: 'all', kw: '', view: 'front', auto: cfg.autoScroll !== false };

  function nOf(lv) { return lv === 'all' ? items.length : (counts[lv] || 0); }
  function barHtml() {
    return '<button class="lg-lv on" data-lv="all">全部<span class="n" data-n="all">' + nOf('all') + '</span></button>' +
      '<button class="lg-lv" data-lv="info"><span class="d"></span>信息<span class="n" data-n="info">' + nOf('info') + '</span></button>' +
      '<button class="lg-lv" data-lv="warn"><span class="d"></span>警告<span class="n" data-n="warn">' + nOf('warn') + '</span></button>' +
      '<button class="lg-lv" data-lv="error"><span class="d"></span>错误<span class="n" data-n="error">' + nOf('error') + '</span></button>' +
      '<input class="lg-sp" id="lgSp" placeholder="搜索来源 / 内容" value="' + esc(UI.kw) + '">' +
      '<button class="lg-tb' + (UI.auto ? ' on' : '') + '" id="lgAuto" title="有新日志时自动滚动到底部">自动滚底</button>' +
      '<button class="lg-tb" id="lgClear">清空</button>' +
      '<button class="lg-tb" id="lgCopy">复制</button>' +
      '<button class="lg-tb" id="lgTxt">导出</button>' +
      '<button class="lg-tb" id="lgJson">JSON</button>' +
      '<button class="lg-tb" id="lgBack">后端日志</button>';
  }
  function footHtml() {
    var opts = MAX_OPT.map(function (n) { return '<option value="' + n + '"' + (cfg.max === n ? ' selected' : '') + '>' + n + '</option>'; }).join('');
    return '<div class="lg-set">保留最近 <select id="lgMax">' + opts + '</select> 条' +
      '<label><input type="checkbox" id="lgMirror"' + (cfg.mirror ? ' checked' : '') + '>镜像控制台</label>' +
      '<label><input type="checkbox" id="lgPopup"' + (cfg.popup ? ' checked' : '') + '>错误弹提示</label></div>' +
      '<button class="btn pri" id="lgClose">关闭</button>';
  }

  function renderList() {
    if (!UI.listEl || UI.view !== 'front') { return; }
    var arr = [], i, it;
    for (i = items.length - 1; i >= 0 && arr.length < 600; i--) {
      it = items[i];
      if (UI.filter !== 'all' && it.level !== UI.filter) { continue; }
      if (UI.kw) {
        var s = (it.tag + ' ' + it.msg + ' ' + it.detail).toLowerCase();
        if (s.indexOf(UI.kw) < 0) { continue; }
      }
      arr.push(it);
    }
    arr.reverse();
    if (!arr.length) { UI.listEl.innerHTML = '<div class="lg-empty">' + (items.length ? '没有符合筛选条件的日志' : '暂无日志记录') + '</div>'; return; }
    var html = '';
    for (i = 0; i < arr.length; i++) {
      it = arr[i];
      html += '<div class="lg-row lv-' + it.level + '">' +
        '<span class="lg-dot"></span>' +
        '<span class="lg-t">' + it.t + '</span>' +
        '<span class="lg-tag" title="' + esc(it.tag) + '">' + esc(it.tag) + '</span>' +
        '<span class="lg-msg">' + esc(it.msg) + (it.n > 1 ? ' <span class="lg-x">×' + it.n + '</span>' : '') + '</span>' +
        (it.detail ? '<button class="lg-tb lg-more">详情</button>' : '') +
        (it.detail ? '<pre class="lg-det" hidden>' + esc(it.detail) + '</pre>' : '') +
        '</div>';
    }
    UI.listEl.innerHTML = html;
    if (UI.auto) { UI.listEl.scrollTop = UI.listEl.scrollHeight; }
  }
  function refreshBar() {
    if (!UI.mask) { return; }
    var cnt = UI.mask.querySelector('.lg-cnt');
    if (cnt) { cnt.textContent = '错误 ' + counts.error + ' · 警告 ' + counts.warn + ' · 共 ' + items.length + ' 条'; }
    UI.mask.querySelectorAll('[data-n]').forEach(function (n) { n.textContent = nOf(n.getAttribute('data-n')); });
  }
  function markLv() {
    if (!UI.mask) { return; }
    UI.mask.querySelectorAll('.lg-lv').forEach(function (b) { b.className = 'lg-lv' + (b.getAttribute('data-lv') === UI.filter ? ' on' : ''); });
  }
  function markAuto() {
    if (!UI.mask) { return; }
    var b = UI.mask.querySelector('#lgAuto');
    if (b) { b.className = 'lg-tb' + (UI.auto ? ' on' : ''); }
  }
  function refresh() { updateBadge(); if (UI.mask) { refreshBar(); renderList(); } }

  function showBackend() {
    if (!UI.listEl) { return; }
    UI.view = 'back';
    UI.listEl.className = 'lg-back';
    UI.listEl.innerHTML = '<div class="lg-empty">正在读取本地服务日志…</div>';
    RSLog.backend(function (err, j) {
      if (!UI.listEl || UI.view !== 'back') { return; }
      if (err) {
        UI.listEl.innerHTML = '<div class="lg-note">未能读取本地服务日志：' + esc(err) + '　请先运行 python server/server.py --port 8765。</div>';
        push('warn', '日志', '读取后端日志失败：' + err);
        return;
      }
      var lines = (j && j.lines) || [];
      UI.listEl.innerHTML = '<div class="lg-note">本地服务日志（文件 ' + esc((j && j.file) || '内存缓冲') + '　级别 ' + esc((j && j.level) || 'INFO') + '　共 ' + lines.length + ' 行）</div>' +
        esc(lines.length ? lines.join('\n') : '（暂无记录）');
    });
  }
  function showFront() {
    if (!UI.listEl) { return; }
    UI.view = 'front';
    UI.listEl.className = 'lg-list';
    renderList();
  }

  function bindBar(root) {
    root.querySelectorAll('.lg-lv').forEach(function (b) {
      b.addEventListener('click', function () { UI.filter = b.getAttribute('data-lv'); markLv(); showFront(); });
    });
    var sp = root.querySelector('#lgSp');
    if (sp) {
      UI.kw = sp.value.trim().toLowerCase();
      sp.addEventListener('input', function () { UI.kw = sp.value.trim().toLowerCase(); renderList(); });
    }
    var auto = root.querySelector('#lgAuto');
    if (auto) { auto.addEventListener('click', function () { UI.auto = !UI.auto; cfg.autoScroll = UI.auto; cfgSave(); markAuto(); renderList(); }); }
    var cl = root.querySelector('#lgClear');
    if (cl) { cl.addEventListener('click', function () { RSLog.clear(); push('info', '日志', '运行日志已清空'); }); }
    var cp = root.querySelector('#lgCopy');
    if (cp) { cp.addEventListener('click', function () { copyLog(); }); }
    var tx = root.querySelector('#lgTxt'); if (tx) { tx.addEventListener('click', function () { RSLog.download('txt'); }); }
    var js = root.querySelector('#lgJson'); if (js) { js.addEventListener('click', function () { RSLog.download('json'); }); }
    var bk = root.querySelector('#lgBack');
    if (bk) { bk.addEventListener('click', function () { if (UI.view === 'back') { showFront(); } else { showBackend(); } }); }
  }
  function copyLog() {
    var txt = RSLog.text();
    var done = function (ok) { push(ok ? 'info' : 'warn', '日志', ok ? '已复制 ' + items.length + ' 条日志到剪贴板' : '复制失败，请改用「导出」'); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { done(true); }, function () { done(false); });
        return;
      }
      throw new Error('no clipboard');
    } catch (e) {
      var ta = el('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(true); } catch (x) { done(false); }
      ta.remove();
    }
  }

  function openPane() {
    if (UI.open) { var s0 = UI.mask && UI.mask.querySelector('#lgSp'); if (s0) { s0.focus(); } return; }
    if (typeof el !== 'function') { return; }
    var old = document.querySelector('.mask');
    if (old) { old.remove(); }
    var mask = el('div', 'mask');
    var dlg = el('div', 'dlg lg-win');
    dlg.innerHTML =
      '<div class="dlg-h"><span>' + ico('log', 15) + '</span>运行日志 · 错误与事件记录' +
      '<span class="lg-cnt"></span><button class="x">' + ico('close', 14) + '</button></div>' +
      '<div class="dlg-b"><div class="lg-bar">' + barHtml() + '</div><div class="lg-list" id="lgList"></div></div>' +
      '<div class="dlg-f">' + footHtml() + '</div>';
    mask.appendChild(dlg);
    document.body.appendChild(mask);
    UI.open = true; UI.mask = mask; UI.listEl = dlg.querySelector('#lgList'); UI.view = 'front'; UI.kw = '';
    dlg.querySelector('.dlg-h .x').addEventListener('click', closePane);
    dlg.querySelector('#lgClose').addEventListener('click', closePane);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) { closePane(); } });
    UI.listEl.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.lg-more') : null;
      if (!b) { return; }
      var det = b.parentNode.querySelector('.lg-det');
      if (det) { det.hidden = !det.hidden; b.textContent = det.hidden ? '详情' : '收起'; }
    });
    bindBar(dlg);
    dlg.querySelector('#lgMax').addEventListener('change', function (e) { RSLog.setMax(e.target.value); });
    dlg.querySelector('#lgMirror').addEventListener('change', function (e) { cfg.mirror = e.target.checked; cfgSave(); push('info', '日志', '控制台镜像已' + (cfg.mirror ? '开启' : '关闭')); });
    dlg.querySelector('#lgPopup').addEventListener('change', function (e) { cfg.popup = e.target.checked; cfgSave(); });
    markLv(); markAuto();
    refreshBar(); renderList();
    UI.listEl.focus && UI.listEl.focus();
    RSLog.debug('日志', '日志面板已打开');
  }
  function closePane() {
    if (!UI.open) { return; }
    if (UI.mask && UI.mask.parentNode) { UI.mask.remove(); }
    UI.open = false; UI.mask = null; UI.listEl = null; UI.view = 'front';
  }
  function togglePane() { if (UI.open) { closePane(); } else { openPane(); } }

  RSLog.subscribe(refresh);

  /* ============================ 动作注册与初始化 ============================ */
  /* S6.48（结构治理 F6 例外，有意保留）：这些动作**不能**搬到 commands.js 集中注册，
     因为它们注册的是**闭包**，直接引用本模块 IIFE 内的私有状态（openPane / closePane /
     togglePane / UI）。搬走就得把这些内部状态暴露成全局 —— 那比「注册点分散」更糟。
     例外清单由 test/actions-registry.assert.js 看守，且要求本注释在位（防止清单悄悄膨胀）。 */
  function registerActions() {
    if (typeof ACTIONS === 'undefined') { return; }
    ACTIONS.runLog = function () { openPane(); };
    ACTIONS.clearLog = function () { RSLog.clear(); if (typeof toast === 'function') { toast('运行日志已清空'); } };
    ACTIONS.uploadLog = function () { RSLog.download('txt'); };
    ACTIONS.exportLogJson = function () { RSLog.download('json'); };
  }
  function setup() {
    installGlobal();
    installStatusBadge();
    installHotkey();
    registerActions();
    RSLog.info('系统', '运行日志已就绪：保留最近 ' + cfg.max + ' 条，错误计数显示在状态栏右下角');
    /* 启动阶段汇总：boot() 与后续初始化段通常早于本模块执行（那时 RSLog 尚不存在），
     *   它们把结果记在 window.__bootFail / window.__bootTotal，这里等本次同步代码跑完再补记一条。 */
    setTimeout(function () {
      var f = window.__bootFail || [], t = window.__bootTotal || 0;
      if (f.length) {
        RSLog.warn('启动', '界面初始化完成，但有 ' + f.length + ' 个阶段失败：' + f.join('、'));
      } else {
        RSLog.info('启动', '界面初始化完成，' + (t ? '共 ' + t + ' 个阶段' : '各阶段') + '全部成功');
      }
    }, 0);
    var b = beInfo();
    RSLog.debug('系统', '环境：' + (navigator.userAgent || '未知') + '　协议 ' + location.protocol);
    RSLog.debug('系统', '本地服务：' + ((b && b.url) ? b.url : 'http://127.0.0.1:8765') + '（' + ((b && b.on) ? '已连接' : '未连接') + '）');
  }

  window.RSLog = RSLog;
  window.initErrorLog = setup;
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', setup); }
  else { setup(); }
})();
