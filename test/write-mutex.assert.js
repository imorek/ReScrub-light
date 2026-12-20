#!/usr/bin/env node
/* ===========================================================================
 * test/write-mutex.assert.js —— S6.46（B2）单一写入口 rsRunWrite 断言
 * ---------------------------------------------------------------------------
 * 目标：证明全表写操作互斥单入口的四处关键语义：
 *         · 并发调用**串行**执行（第二个等第一个结束才启动）——计数闸门时代
 *           两个全表异步操作可重叠的问题就此消除；
 *         · 一次失败**不卡死**后续写操作（链尾只挂不 reject 的尾巴）；
 *         · 忙碌闸门计数由入口自动维护（执行中为真、全部结束后归零）；
 *         · signal 透传；入口函数（rsRecalcThen / rsStructureAsync / doSortAsync /
 *           保存）确实委托 rsRunWrite（源码级检查，与 mutator-guard 同口径）。
 * 运行：node test/write-mutex.assert.js（CI 第 6 步串联执行）
 * =========================================================================== */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: { getElementById: function () { return { addEventListener: function () {} }; }, addEventListener: function () {} } });
for (const f of ['model.js', 'structure.js', 'charts.js', 'backend.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async function () {
  /* ---------- 1. 串行化：并发调用按调用顺序执行 ---------- */
  const order = [];
  const p1 = ctx.rsRunWrite('a', async function () { order.push('a-start'); await sleep(30); order.push('a-end'); return 1; });
  const p2 = ctx.rsRunWrite('b', async function () { order.push('b-start'); await sleep(10); order.push('b-end'); return 2; });
  /* 发起第二个时第一个还没结束：b-start 必须排在 a-end 之后 */
  ok(await p1 === 1 && await p2 === 2, '两个并发写操作都完成且返回各自结果');
  ok(order.join(',') === 'a-start,a-end,b-start,b-end', '串行执行：b 等 a 结束后才启动（计数闸门时代会重叠）');

  /* ---------- 2. 失败不卡死链 ---------- */
  const order2 = [];
  const p3 = ctx.rsRunWrite('c', function () { order2.push('c'); return Promise.reject(new Error('boom')); });
  let caught = null;
  p3.catch(function (e) { caught = e; });
  const p4 = ctx.rsRunWrite('d', function () { order2.push('d'); return Promise.resolve('ok'); });
  ok((await p4) === 'ok' && order2.join(',') === 'c,d', '一次写失败后链不卡死：后续写操作照常执行');
  ok(caught && caught.message === 'boom', '失败原因原样传给调用方');

  /* ---------- 3. 忙碌闸门计数自动维护 ---------- */
  let during = null;
  const p5 = ctx.rsRunWrite('e', async function () { during = ctx.rsIsBusy(); await sleep(20); return 'x'; });
  ok(ctx.rsIsBusy() === true, '调用即置闸：排队等待期间闸门也为真（入口自动 enter）');
  ok((await p5) === 'x' && during === true, '写操作执行期间闸门为真');
  ok(ctx.rsIsBusy() === false, '写操作结束后闸门归零（入口自动 leave）');

  /* ---------- 4. signal 透传 ---------- */
  const ac = new AbortController();
  let gotSignal = null;
  await ctx.rsRunWrite('f', function (signal) { gotSignal = signal; return Promise.resolve(1); }, { signal: ac.signal });
  ok(gotSignal === ac.signal, 'signal 原样透传给写操作');

  /* ---------- 5. 入口函数委托 rsRunWrite（源码级，与 mutator-guard 同口径） ---------- */
  const src = {
    model: fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8'),
    structure: fs.readFileSync(path.join(ROOT, 'js/structure.js'), 'utf8'),
    charts: fs.readFileSync(path.join(ROOT, 'js/charts.js'), 'utf8'),
    backend: fs.readFileSync(path.join(ROOT, 'js/backend.js'), 'utf8'),
  };
  ok(/function rsRecalcThen\(then, opts\) \{\s*return rsRunWrite\('recalc'/.test(src.model), 'rsRecalcThen 委托 rsRunWrite（model.js）');
  ok(/function rsStructureAsync\(task, doneMsg\) \{\s*return rsRunWrite\('structure'/.test(src.structure), 'rsStructureAsync 委托 rsRunWrite（structure.js）');
  ok(/function doSortAsync\(colIdx, desc, hasHeader, ns, opts\) \{\s*return rsRunWrite\('sort'/.test(src.charts), 'doSortAsync 委托 rsRunWrite（charts.js）');
  ok(/return rsRunWrite\('save'/.test(src.backend) && /return rsRunWrite\('saveAs'/.test(src.backend), '保存 / 另存为 委托 rsRunWrite（backend.js）');
  ok(!/function rsRecalcThen[\s\S]{0,400}?rsRecalcThen\(/.test(src.model.replace(/function rsRecalcThen\(then, opts\) \{\s*return rsRunWrite[\s\S]*?\n\}/, '')), 'rsRecalcThen 重复定义已删除（首版影子副本）');
  const manualGates = (src.structure.match(/rsBusyEnter\(\)/g) || []).length + (src.charts.match(/rsBusyEnter\(\)/g) || []).length;
  ok(manualGates === 0, '已迁移入口不再手工 enter（structure.js / charts.js 手工配对清零）');

  console.log('  ✓ 全部通过：' + pass + ' 条');
})().catch(function (e) { console.error(e); process.exit(1); });
