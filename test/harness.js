'use strict';
/* ===========================================================================
 * test/harness.js —— S1 共享测试装载器（结构治理 F3）
 * ---------------------------------------------------------------------------
 * 背景：73 个断言文件各自手写 vm context + DOM 桩，重复且口径漂移——
 *   core.js 的 `function toast` 会覆盖 vm 初始桩（action-honesty 被迫在
 *   加载后重新注入记录器）；select 桩有的给 ''、有的给 '0'，已致误报排查。
 * 本模块把「建 context → 加载 js → 重注入记录器 → 取桩」收敛为一个工厂：
 *   const { ctx, run, toasts, el } = createHarness({ files: [...], stubs: {...} });
 *
 * 约定：
 *   - files：按需加载的 js 文件名（相对 js/），按给定顺序 vm.runInContext；
 *   - stubs：可选的自定义桩（覆盖默认桩，如 openDialog/showMenuFrom）；
 *   - toast：自动记录到 toasts[]（core.js 加载后重新注入，消灭覆盖坑）；
 *   - el()：统一 DOM 桩，select/input 默认 value='0'（避免 parseInt('')→NaN）；
 *   - run(src)：在 ctx 内执行代码并返回结果。
 *
 * 旧断言文件不必一次全改；新文件一律走本工厂。
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');

/* 统一 DOM 桩：select/input 默认 '0'，避免 parseInt('')→NaN 坐标 */
let EL_VALUE = '0';
function el(extra) {
  return Object.assign({
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    children: [], appendChild() {}, removeChild() {}, insertBefore() {},
    setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
    focus() {}, click() {}, remove() {}, value: EL_VALUE, textContent: '', innerHTML: '',
    querySelector: () => el(), querySelectorAll: () => [el()]
  }, extra || {});
}

function createHarness(opts) {
  opts = opts || {};
  EL_VALUE = opts.elValue !== undefined ? opts.elValue : '0';
  const files = opts.files || [];
  const stubs = Object.assign({
    /* 默认 UI 桩：测试不关心渲染，只关心数据/动作语义 */
    openDialog() {}, showMenuFrom() {},
    layout() {}, renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {},
    hideFillOptions() {}, showFillOptions() {}, syncFxBar() {}, invalidateGraph() {}
  }, opts.stubs || {});

  const toasts = [];
  const ctx = vm.createContext(Object.assign({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
    setInterval, clearInterval,   /* S6.67：部分测试（保存/自动保存）需要定时器 */
    toast: m => { toasts.push(String(m)); },     /* 初始桩；core.js 加载后会被覆盖 */
    esc: s => s,
    RSLog: { write() {}, warn() {}, error() {} },
    document: {
      getElementById: () => el(), createElement: () => el(), addEventListener() {},
      body: el(), documentElement: el(), querySelector: () => el(), querySelectorAll: () => []
    },
    navigator: { userAgent: 'node' },
    /* S6.48：window 至少要有 addEventListener —— render.js 等模块在加载期就注册
       resize 监听，缺了它会直接抛 TypeError 让整个装载失败。 */
    window: { addEventListener() {}, removeEventListener() {}, requestAnimationFrame: function (f) { return setTimeout(f, 0); } },
    location: { href: '' },
    ACTIONS: {}, DIALOGS: {}, MENUS: {}
  }, stubs));

  /* 加载 js 文件（按给定顺序）——core.js 的 function toast 会覆盖上面的桩 */
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
  }
  /* 关键：加载完成后重新注入 toast 记录器（消灭「core.js 覆盖桩」坑） */
  ctx.toast = m => { toasts.push(String(m)); };

  return {
    ctx, toasts, el,
    run: src => vm.runInContext(src, ctx, { filename: 'harness(vm)' })
  };
}

module.exports = { createHarness, el, ROOT };
