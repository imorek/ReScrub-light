#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/heap-evict-trigger.assert.js —— W10 堆水位自动换出触发点断言
 * ---------------------------------------------------------------------------
 * mem-watch.js 的 blockOverflowMaybeRun 此前只在保存路径被调用——重编辑后
 * 堆增长要等到保存才换出。W10 把触发点挂到 renderGrid 的渲染节拍上
 * （自带冷却期与并发合并，未达水位时只是一次内存读）。
 * 运行时验证 renderGrid 需完整 DOM 画布，归入 browser-verify（S6 惯例）；
 * 本断言做源码级 + mem-watch 可加载性验证。
 * 运行：node test/heap-evict-trigger.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级：renderGrid 渲染节拍触发水位检查 */
const renderSrc = fs.readFileSync(path.join(ROOT, 'js/render.js'), 'utf8');
const rg = renderSrc.slice(renderSrc.indexOf('function renderGrid'));
ok(rg.includes('blockOverflowMaybeRun(false)'), 'renderGrid 渲染节拍触发水位检查');
ok(rg.indexOf('blockOverflowMaybeRun(false)') > rg.indexOf('function renderGrid'), '触发点在 renderGrid 内部（渲染收尾）');

/* 2. mem-watch 可加载 + maybeRun 导出 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'block-overflow.js', 'mem-watch.js']
});
const run = h.run;
ok(run('typeof blockOverflowMaybeRun') === 'function', 'mem-watch 定义 blockOverflowMaybeRun');
ok(run('typeof blockOverflowShouldRun') === 'function', 'mem-watch 定义 blockOverflowShouldRun（水位+冷却判定）');

console.log('\nheap-evict-trigger: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
