#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/load-order.assert.js —— S4 加载顺序即依赖图校验（结构治理 F1）
 * ---------------------------------------------------------------------------
 * 背景：index.html 的 script 顺序就是没有写下来的依赖图——ACTIONS 在
 * charts.js 声明却被更早加载的 actions.js/commands.js 引用，vm 子集加载
 * 直接 ReferenceError（S6.56 被迫用惰性箭头函数打补丁）。commands.js
 * 顶部现已声明依赖（S4），本断言把「声明 × 实际顺序」固化为 CI 门禁：
 *   1. index.html 引用的每个 js 文件都存在；
 *   2. charts.js（ACTIONS 声明）先于 commands.js（注册进表）；
 *   3. actions.js（merge* 实现）先于 commands.js（直接引用）；
 *   4. capabilities.js 先于 actions.js（runAction 查表）；
 *   5. core.js / model.js 先于 actions.js（基础 API）。
 * 运行：node test/load-order.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}

/* index.html 的 script 加载序 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const order = [];
const re = /<script src="js\/([a-z0-9-]+\.js)"/g; let m;
while ((m = re.exec(html))) order.push(m[1]);
const pos = f => order.indexOf(f);
ok(order.length >= 25, 'index.html 引用 ≥25 个 js（实际 ' + order.length + '）');

/* 1. 每个引用的文件都存在 */
const missing = order.filter(f => !fs.existsSync(path.join(ROOT, 'js', f)));
ok(missing.length === 0, '引用的 js 全部存在（缺失 ' + JSON.stringify(missing) + '）');

/* 2–5. 声明的依赖顺序 */
ok(pos('charts.js') >= 0 && pos('commands.js') >= 0 && pos('charts.js') < pos('commands.js'),
  'charts.js（ACTIONS 声明）先于 commands.js（注册进表）', { charts: pos('charts.js'), commands: pos('commands.js') });
ok(pos('actions.js') >= 0 && pos('actions.js') < pos('commands.js'),
  'actions.js（merge* 实现）先于 commands.js（直接引用）', { actions: pos('actions.js'), commands: pos('commands.js') });
ok(pos('capabilities.js') >= 0 && pos('capabilities.js') < pos('actions.js'),
  'capabilities.js（能力表）先于 actions.js（runAction 查表）', { cap: pos('capabilities.js'), actions: pos('actions.js') });
ok(pos('core.js') >= 0 && pos('core.js') < pos('actions.js') && pos('model.js') < pos('actions.js'),
  'core.js / model.js 先于 actions.js（基础 API）');

/* 6. commands.js 顶部有依赖声明（与本断言同源维护） */
const cmdSrc = fs.readFileSync(path.join(ROOT, 'js', 'commands.js'), 'utf8');
ok(/S4 依赖声明/.test(cmdSrc) && /charts\.js/.test(cmdSrc) && /actions\.js/.test(cmdSrc),
  'commands.js 顶部含 S4 依赖声明（charts.js / actions.js）');

/* 7. 惰性箭头已回退：commands.js 的合并注册是直接引用（S6.56 补丁还原） */
ok(/mergeSame:\s*mergeSameSel/.test(cmdSrc) && /mergeAcross:\s*mergeAcrossSel/.test(cmdSrc),
  '合并注册为直接引用（惰性箭头已回退，依赖序由本断言保证）');

console.log('\nload-order: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
