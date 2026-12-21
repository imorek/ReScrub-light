#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/replace-local-recalc.assert.js —— W9 查找替换局部重算断言
 * ---------------------------------------------------------------------------
 * doReplace 的收尾重算从全表 recalcAll 收敛为按已改写格的 recalcFrom（依赖图
 * 局部重算）。本断言验证：
 *   1. 源码级：doReplace 主路径走 recalcFrom（recalcAll 仅作缺函数时的兜底）；
 *   2. 运行时：替换只改动命中格；依赖被替换格的公式随之更新；
 *   3. 未命中格不受影响。
 * 运行：node test/replace-local-recalc.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级：主路径 recalcFrom，recalcAll 仅兜底 */
const src = fs.readFileSync(path.join(ROOT, 'js/charts.js'), 'utf8');
const dr = src.slice(src.indexOf('function doReplace'));
ok(dr.includes('typeof recalcFrom ===') && dr.includes('recalcFrom([written[i].r'), 'doReplace 主路径用 recalcFrom 局部重算');
ok(dr.includes('else if (typeof recalcAll'), 'recalcAll 降级为兜底分支');

/* 2. 运行时 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
run('ensureCell(0,0).v="5";');
run('ensureCell(1,0).v="3";');
run('ensureCell(2,0).v="5";');
run('ensureCell(0,1).f="=A1+A2";'); /* 依赖 A1 的公式 */

const dlg = {
  querySelector: function (sel) {
    if (sel === '#findQ') return { value: '5' };
    if (sel === '#repQ') return { value: '8' };
    return { innerHTML: '' };
  }
};
h.ctx.__dlg = dlg;
run('doReplace(__dlg, true);');

ok(run('getCell(0,0).v') === '8', '命中格 A1 被替换');
ok(run('getCell(1,0).v') === '3', '未命中格 A2 不变');
ok(run('getCell(2,0).v') === '8', '多处命中格 A3 被替换');
const dep = run('getCell(0,1).v');
ok(dep === 11, '依赖公式随替换更新（局部重算生效）', dep);

/* 3. 首个替换模式（all=false）只改一处 */
h.ctx.__dlg = dlg;
run('doReplace(__dlg, false);');
ok(run('getCell(0,0).v') === '8', '首个替换模式：值保持（已替换过）');

console.log('\nreplace-local-recalc: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
