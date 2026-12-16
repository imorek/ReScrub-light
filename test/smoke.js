#!/usr/bin/env node
/* ===========================================================================
 * test/smoke.js —— 加载冒烟测试
 * ---------------------------------------------------------------------------
 * 用 jsdom 真机加载「工程版 index.html」与「单文件版 ReScrub-light.html」，
 * 断言：加载期无脚本错误、关键模块符号齐全、boot() 各初始化阶段全部成功、
 *       动作表条目数达标。
 * 目标：10 秒内发现「某个 js 丢失 / 加载顺序被打乱 / 初始化阶段抛错」这类
 *       会让界面白屏或功能缺失的阻断级问题（即方案中的 P0 类回归）。
 *
 * 运行：node test/smoke.js
 * 依赖：jsdom（本仓库在 ReScrub-light/test/ 下 `npm i jsdom`；
 *       若同级 _verify/node_modules 已装亦可自动回退到那里）
 * =========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');

/* jsdom 是可选依赖：装了走真机加载，没装退到零依赖的 vm 加载器。
   两条路径断言同一组条件，因此「没装 jsdom」不会让门禁失效，只会让覆盖变浅。 */
let jsdom = null;
(function resolveJsdom() {
  const cands = [
    'jsdom',
    path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom'),
  ];
  for (const c of cands) { try { jsdom = require(c); return; } catch (e) { /* 继续找 */ } }
  jsdom = null;
})();
const { JSDOM, VirtualConsole } = jsdom || {};

const ROOT = path.resolve(__dirname, '..');            // ReScrub-light/
const WORKSPACE = path.resolve(ROOT, '..');            // 工作区根
const PROJECT = path.join(ROOT, 'index.html');
const SINGLE = path.join(WORKSPACE, 'ReScrub-light.html');

/* 必须存在的顶层符号：漏掉任一，说明对应模块缺失或加载顺序被打乱 */
const REQUIRED = [
  'toast', 'ico', 'el',                                        // core
  'CS', 'getCell', 'ensureCell', 'layout', 'colName', 'refOf', 'normSel', // model
  'esc', 'renderGrid',                                         // render
  'tokenize', 'evalFormula', 'recalcAll', 'setCellInput',      // formula
  'pushUndo', 'dirtyFromSnapshots',                            // history
  'DIALOGS', 'openDialog', 'infoDlg', 'closeDialog',           // dialogs
  'sysCfgBody', 'collectSysCfg', 'resetSysCfg',
  'ACTIONS',                                                   // charts
  'detectTextEncoding', 'xlsxReadWorkbook', 'xlsxReadSheets',  // file-io / file-io-stream
  'blockOverflowEvictWorkbook', 'blockOverflowRecoverWorkbook', 'blockOverflowStatus', // block-overflow
  'Recorder',                                                  // sidepanel（操作记录器）
  'flowUpsert',                                                // flows
  'ncToFlow', 'ncSaveToLibrary',                               // nodecanvas
  'ttSplitByColumn', 'ttMergeTables', 'ttDetectHeaderRows', 'ttRunSplit', // tabletools
  'boot',                                                      // bootstrap
  'RSLog', 'initErrorLog',                                     // errorlog
  '__rsReady',                                                 // 启动自检标记（加载期防护）
];
const MIN_ACTIONS = 351;   // 动作表条目下限（与 ACTIONS 实际规模对齐）

let pass = 0, fail = 0;
const bad = [];
const ok = n => { pass++; console.log('  \u2713 ' + n); };
const no = (n, d) => { fail++; bad.push(n + (d ? ' → ' + d : '')); console.log('  \u2717 ' + n + (d ? ' → ' + d : '')); };
const eq = (n, got, want) => (got === want ? ok(n + ' = ' + want) : no(n, '实际 ' + got + '，期望 ' + want));

const targets = [
  { name: '工程版', file: PROJECT, expectStages: 8, engine: 'jsdom' },
];
if (fs.existsSync(SINGLE)) targets.push({ name: '单文件版', file: SINGLE, expectStages: null, engine: 'jsdom' });

/* 对话框体检：把全部对话框的 body()/onOpen() 跑一遍，
   把「打开某个对话框才炸」这类问题提前到加载期。 */
const PROBE_SRC = fs.readFileSync(path.join(__dirname, 'dialog-probe.js'), 'utf8');
function dialogProbe(w, inVm) {
  if (inVm) return w(PROBE_SRC);
  try { return w('(' + PROBE_SRC.replace(/^\/\*[\s\S]*?\*\//, '') + ')'); }
  catch (e) { return ['探针执行失败：' + (e && e.message ? e.message : e)]; }
}

function runOne(t) {
  return new Promise(resolve => {
    if (t.engine === 'vm') { runVm(t).then(resolve); return; }
    if (!fs.existsSync(t.file)) { no(t.name + '：文件存在', t.file); return resolve(); }
    const errs = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', e => errs.push('jsdomError: ' + (e && e.message ? e.message : e)));
    vc.on('error', (...a) => errs.push('console.error: ' + a.map(String).join(' ')));

    JSDOM.fromFile(t.file, {
      runScripts: 'dangerously', resources: 'usable',
      pretendToBeVisual: true, virtualConsole: vc,
    }).then(dom => {
      const w = dom.window;
      let fired = false;
      const done = () => {
        if (fired) return; fired = true;
        setTimeout(() => {
          let probe = {};
          try {
            probe = w.eval(`(function(){
              var o = {}, k = ${JSON.stringify(REQUIRED)};
              o.missing = [];
              for (var i = 0; i < k.length; i++) {
                try { if (typeof eval(k[i]) === 'undefined') o.missing.push(k[i]); }
                catch (e) { o.missing.push(k[i]); }
              }
              try { o.actions = Object.keys(ACTIONS).length; } catch (e) { o.actionsErr = String(e.message); }
              o.bootFail = (window.__bootFail || []).slice();
              o.bootTotal = window.__bootTotal;
              return o;
            })()`);
          } catch (e) { probe = { evalErr: String(e && e.message) }; }

          console.log('\n[' + t.name + '] ' + path.basename(t.file));
          eq(t.name + ' 加载期脚本错误', errs.length, 0);
          if (errs.length) errs.slice(0, 5).forEach(e => console.log('    ! ' + e));

          if (probe.evalErr) { no(t.name + ' 探针可执行', probe.evalErr); return resolve(); }
          eq(t.name + ' 缺失模块符号数', (probe.missing || []).length, 0);
          if ((probe.missing || []).length) console.log('    ! 缺失：' + probe.missing.join('、'));

          eq(t.name + ' boot 失败阶段数', (probe.bootFail || []).length, 0);
          if ((probe.bootFail || []).length) console.log('    ! 失败：' + probe.bootFail.join('、'));

          if (t.expectStages != null) eq(t.name + ' boot 阶段总数', probe.bootTotal, t.expectStages);
          else console.log('  \u2713 ' + t.name + ' boot 阶段总数 = ' + probe.bootTotal + '（不设固定值）');

          if (probe.actions >= MIN_ACTIONS) ok(t.name + ' 动作数 = ' + probe.actions + '（≥' + MIN_ACTIONS + '）');
          else no(t.name + ' 动作数', '实际 ' + probe.actions + '，期望 ≥' + MIN_ACTIONS);
          resolve();
        }, 900);
      };
      if (w.document.readyState === 'complete') done();
      else w.addEventListener('load', done);
    }).catch(e => { no(t.name + ' 加载', String(e && e.message)); resolve(); });
  });
}

(async () => {
  console.log('加载冒烟测试 —— ' + (jsdom ? 'jsdom 真机加载' : '零依赖 vm 加载（未装 jsdom，覆盖较浅）'));
  const vmTarget = { name: '工程版(vm)', file: PROJECT, expectStages: 8, engine: 'vm' };
  /* vm 路径不依赖 jsdom，且能顺带做对话框体检（jsdom 路径不好注入探针），两种情况都跑 */
  const all = jsdom ? targets.concat([vmTarget]) : [vmTarget];
  for (const t of all) await runOne(t);
  console.log('\n=== 汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) { console.log('失败项：'); bad.forEach(b => console.log('  \u00b7 ' + b)); }
  process.exit(fail ? 1 : 0);
})();

/* ===========================================================================
 * 零依赖回退路径：用 Node 的 vm 按 index.html 的真实脚本顺序加载
 * ---------------------------------------------------------------------------
 * 为什么保留这条路
 *   jsdom 需要 `npm i jsdom`。没装它时，上面的真机路径跑不了；如果 smoke 因此
 *   整体失败，就会退回到「没有门禁」的状态。这条路不装任何依赖也能抓住
 *   「文件丢失 / 顺序被打乱 / 顶层抛错 / boot 阶段失败」这类 P0 回归。
 * =========================================================================== */
function runVm(t) {
  return new Promise(resolve => {
    const vm = require('vm');
    const INDEX = fs.readFileSync(t.file, 'utf8');
    const jsOrder = [...INDEX.matchAll(/<script[^>]+src="([^"]+\.js)"/g)].map(m => m[1]);
    const cssOrder = [...INDEX.matchAll(/<link[^>]+href="([^"]+\.css)"/g)].map(m => m[1]);
    /* 内联脚本也要跑：__rsReady、onerror 捕获等都在 index.html 的行内 script 里，
       只加载外部脚本会让这些断言误报。 */
    const inline = [...INDEX.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
      .map(m => m[1]).filter(c => c.trim().length > 0);

    /* ---- DOM / 浏览器环境桩 ---- */
    function stubEl(tag) {
      const e = {
        tagName: String(tag || 'DIV').toUpperCase(), children: [], childNodes: [], dataset: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        style: { setProperty() {}, removeProperty() {} },
        addEventListener() {}, removeEventListener() {},
        setAttribute() {}, getAttribute: () => null, removeAttribute() {},
        appendChild(c) { this.children.push(c); return c; },
        insertBefore(c) { this.children.unshift(c); return c; }, remove() {},
        querySelector: () => null, querySelectorAll: () => [], closest: () => null,
        focus() {}, blur() {}, click() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
        offsetWidth: 0, offsetHeight: 0, clientWidth: 1200, clientHeight: 700,
        getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }),
        innerHTML: '', textContent: '', value: '', checked: false, parentElement: null
      };
      return e;
    }
    const wctl = stubEl(); wctl.children = [stubEl(), stubEl(), stubEl()];
    const document = {
      documentElement: stubEl('html'), body: stubEl('body'), head: stubEl('head'), activeElement: null,
      createElement: stubEl, createElementNS: stubEl, createDocumentFragment: stubEl,
      getElementById: () => stubEl(), querySelector: s => (s === '.wctl' ? wctl : stubEl()),
      querySelectorAll: () => [], getElementsByTagName: () => [], getElementsByClassName: () => [],
      addEventListener() {}, removeEventListener() {}, createEvent: () => ({ initEvent() {} })
    };
    const raf = [];
    const sb = {
      console, document, setTimeout, clearTimeout, setInterval, clearInterval,
      requestAnimationFrame: f => raf.push(f),
      navigator: { clipboard: {}, userAgent: 'node-smoke' },
      location: { href: 'file:///i.html', protocol: 'file:' },
      localStorage: {
        _d: new Map(),
        getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
        setItem(k, v) { this._d.set(k, String(v)); },
        removeItem(k) { this._d.delete(k); }, clear() {}
      },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      innerWidth: 1366, innerHeight: 768,
      URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
      Blob: function () {},
      FileReader: function () { this.readAsText = () => {}; this.readAsArrayBuffer = () => {}; },
      fetch: () => Promise.reject(new Error('冒烟测试禁止真实网络请求')),
      AbortController: function () { this.abort = () => {}; },
      DecompressionStream: function () {},
      echarts: { init: () => ({ setOption() {}, resize() {}, dispose() {} }), getInstanceByDom: () => null }
    };
    sb.window = sb; sb.globalThis = sb; sb.self = sb;
    sb.addEventListener = () => {}; sb.removeEventListener = () => {};
    const ctx = vm.createContext(sb);
    const inVm = src => vm.runInContext(src, ctx, { filename: 'probe.js' });

    const loadErr = [], missing = [];
    for (const rel of [...cssOrder, ...jsOrder]) {
      const abs = path.join(ROOT, rel);
      if (!fs.existsSync(abs)) { loadErr.push(rel + '：文件不存在'); continue; }
      if (rel.endsWith('.css')) continue;
      try { vm.runInContext(fs.readFileSync(abs, 'utf8'), ctx, { filename: rel }); }
      catch (e) { loadErr.push(rel + ' → ' + e.constructor.name + ': ' + e.message); }
    }
    /* 内联脚本（含启动自检）放在外部脚本之后执行，与浏览器行为一致 */
    for (const code of inline) {
      try { vm.runInContext(code, ctx, { filename: 'index.html(内联)' }); }
      catch (e) { loadErr.push('index.html 内联脚本 → ' + e.message); }
    }
    try { while (raf.length) raf.shift()(); } catch (e) { loadErr.push('渲染 → ' + e.message); }
    const q = src => { try { return vm.runInContext(src, ctx); } catch (e) { return '<err ' + e.message + '>'; } };

    for (const sym of REQUIRED) { let ok; try { ok = q('typeof ' + sym + " !== 'undefined'"); } catch (e) { ok = false; } if (!ok) missing.push(sym); }
    const probe = { missing, bootFail: q('window.__bootFail'), bootTotal: q('window.__bootTotal'), actions: q('Object.keys(ACTIONS).length') };
    let dlgBad = [];
    try { dlgBad = dialogProbe(inVm, true) || []; } catch (e) { dlgBad = ['探针失败：' + e.message]; }

    console.log('\n[' + t.name + '] ' + path.basename(t.file) + '（vm）');
    eq(t.name + ' 加载期脚本错误', loadErr.length, 0);
    loadErr.slice(0, 5).forEach(e => console.log('    ! ' + e));
    eq(t.name + ' 缺失模块符号数', missing.length, 0);
    if (missing.length) console.log('    ! 缺失：' + missing.join('、'));
    eq(t.name + ' boot 失败阶段数', (probe.bootFail || []).length, 0);
    if (t.expectStages != null) eq(t.name + ' boot 阶段总数', probe.bootTotal, t.expectStages);
    if (probe.actions >= MIN_ACTIONS) ok(t.name + ' 动作数 = ' + probe.actions + '（≥' + MIN_ACTIONS + '）');
    else no(t.name + ' 动作数', '实际 ' + probe.actions + '，期望 ≥' + MIN_ACTIONS);
    if (dlgBad.length) { no(t.name + ' 对话框体检', dlgBad.slice(0, 3).join('；')); }
    else ok(t.name + ' 对话框体检（' + q('Object.keys(DIALOGS).length') + ' 支 body/onOpen 不抛错）');
    resolve();
  });
}
