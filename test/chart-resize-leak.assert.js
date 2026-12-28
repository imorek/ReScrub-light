#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/chart-resize-leak.assert.js —— 图表 resize 监听器泄漏（2026-12-22）
 * ---------------------------------------------------------------------------
 * 缺陷：`addChartWindow()` 每渲染一个图表就执行
 *       `window.addEventListener('resize', () => chart.resize())`。
 *       用的是**匿名箭头函数** → 永远无法 removeEventListener；而 addChartWindow()
 *       是「每次插入图表」都会走的路径（commands.js / dialogs.js 调用）。
 *       后果：反复插入图表会无限累积监听器，每个都持有 chart 实例（连带 canvas /
 *       DOM 子树）无法回收；resize 时还对一堆已脱离文档的图表做无用功。
 *
 * 修复：全局只装一个 resize 监听器 + 登记表；宿主脱离文档或 resize 抛错则当场剔除。
 *
 * 本测试用「会记录 addEventListener 调用次数的假 window」直接验证：
 *   注册 N 个图表 → resize 监听器**只有 1 个**（这是泄漏是否修复的判据）。
 *
 * 运行：node test/chart-resize-leak.assert.js
 * =========================================================================== */
const vm = require('vm');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 假 window / document：记录监听器，并可控制「宿主是否还在文档里」 */
function makeCtx() {
  const listeners = [];                 /* {type, fn} */
  const attached = new Set();           /* 视为仍在文档里的宿主 */
  const sandbox = {
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
    window: {
      addEventListener: function (type, fn) { listeners.push({ type: type, fn: fn }); },
      removeEventListener: function () { },
      RSLog: null, echarts: undefined
    },
    document: {
      contains: function (el) { return attached.has(el); },
      addEventListener: function () { }, createElement: function () { return { style: {}, appendChild() {} }; },
      getElementById: function () { return null; }, querySelector: function () { return null; },
      querySelectorAll: function () { return []; }, body: { appendChild() {} }
    },
    navigator: { userAgent: 'node' },
    toast: function () { }, esc: function (s) { return String(s == null ? '' : s); },
    RSLog: { write() {}, warn() {}, error() {} },
    echarts: undefined,
    __listeners: listeners, __attached: attached
  };
  const ctx = vm.createContext(sandbox);
  /* charts.js 顶层可能引用其它模块；只取需要的两个函数所在文件，缺失的全局用桩补 */
  const src = fs.readFileSync(path.join(ROOT, 'js', 'charts.js'), 'utf8');
  vm.runInContext(src, ctx, { filename: 'charts.js' });
  return { ctx, listeners, attached };
}

const R = (ctx, code) => vm.runInContext(code, ctx);

console.log('=== 图表 resize 监听器泄漏断言 ===');

/* ---- 1. 注册 N 个图表，只允许有 1 个 resize 监听器 ---- */
{
  const { ctx, listeners, attached } = makeCtx();
  const N = 12;
  for (let i = 0; i < N; i++) {
    R(ctx, 'var h' + i + ' = { id: "host' + i + '" }; var c' + i + ' = { n: ' + i + ', resized: 0, resize: function () { this.resized++; } };');
    R(ctx, 'chartRegisterResize(h' + i + ', c' + i + ');');
    attached.add(R(ctx, 'h' + i));
  }
  const resizeCount = listeners.filter(l => l.type === 'resize').length;
  ok(resizeCount === 1, '注册 ' + N + ' 个图表后，window 上的 resize 监听器**只有 1 个**', resizeCount);
  ok(listeners.length === 1, 'window 上没有其它多余监听器', listeners.map(l => l.type));
  ok(R(ctx, 'chartResizePending()') === N, '登记表条数 = 注册数', R(ctx, 'chartResizePending()'));

  /* ---- 2. 触发 resize：所有在册图表都应被 resize ---- */
  listeners[0].fn();
  const allResized = Array.from({ length: N }, (_, i) => R(ctx, 'c' + i + '.resized')).every(v => v === 1);
  ok(allResized, '触发一次 resize，' + N + ' 个在册图表各被 resize 一次');

  /* ---- 3. 宿主脱离文档 → 应从登记表剔除（这是释放引用的关键） ---- */
  for (let i = 0; i < N; i++) attached.delete(R(ctx, 'h' + i));
  listeners[0].fn();
  ok(R(ctx, 'chartResizePending()') === 0, '宿主全部脱离文档后，登记表被清空（引用已释放）',
    R(ctx, 'chartResizePending()'));
  const beforeExtra = Array.from({ length: N }, (_, i) => R(ctx, 'c' + i + '.resized'));
  listeners[0].fn();
  const afterExtra = Array.from({ length: N }, (_, i) => R(ctx, 'c' + i + '.resized'));
  ok(JSON.stringify(beforeExtra) === JSON.stringify(afterExtra),
    '剔除后再触发 resize 不会重复调用已脱离文档的图表');
}

/* ---- 4. 自检：旧写法（每次都 addEventListener）会让监听器数随图表数增长 ---- */
{
  const { ctx, listeners, attached } = makeCtx();
  /* 模拟旧实现：每个图表各自绑一个匿名监听器 */
  R(ctx, 'var legacy = function (host, chart) { window.addEventListener("resize", function () { chart.resize(); }); };');
  for (let i = 0; i < 5; i++) {
    R(ctx, 'legacy({ id: "h" }, { resize: function () {} });');
  }
  const legacyCount = listeners.filter(l => l.type === 'resize').length;
  ok(legacyCount === 5, '（自检）旧写法确实每图一个监听器（5 图 → 5 个），本测试的判据有意义', legacyCount);
}

/* ---- 5. 自检：源码里不再有「逐图绑定」的写法 ---- */
{
  const raw = fs.readFileSync(path.join(ROOT, 'js', 'charts.js'), 'utf8');
  /* 必须**先剥注释**再匹配：修复说明里引用了那行旧代码作为对照，
     不剥注释会让这条断言永远红（我自己第一次跑就撞上了）。 */
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const perChartRe = /window\.addEventListener\(\s*'resize'\s*,\s*\(\s*\)\s*=>\s*chart\.resize\(\)\s*\)/;
  const perChart = perChartRe.test(src);
  /* 自检必须用**与判定同一条**精确正则：验证「带注释的原文会命中、剥掉注释后不命中」，
     这才证明剥注释这一步是必要的（修复说明里引用了旧代码作为对照）。
     注意不能用宽泛的 () => chart.resize() —— 建图后那句一次性的
     setTimeout(() => chart.resize(), 200) 是**合法**的，不是监听器注册。 */
  ok(perChartRe.test(raw) === true && perChartRe.test(src) === false,
    '（自检）带注释的原文会命中旧写法、剥注释后不命中 → 剥注释这步必要且断言不是空转');
  ok(/setTimeout\(\(\) => chart\.resize\(\)/.test(src),
    '（自检）建图后一次性的 setTimeout resize 仍在（它是合法的，不应被误删）');
  ok(!perChart, '源码里不再有 addEventListener(\'resize\', () => chart.resize()) 这种逐图绑定');
  ok(/function chartRegisterResize\s*\(/.test(src), '改用 chartRegisterResize 统一登记');
  ok(/chartResizeBound/.test(src), '存在「只绑一次」的开关（防止重复安装全局监听器）');
}

console.log('\n=== 图表 resize 泄漏断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
