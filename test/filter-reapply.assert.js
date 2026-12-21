#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/filter-reapply.assert.js —— W3 高级筛选「重新应用」真重算断言
 * ---------------------------------------------------------------------------
 * 背景：filterReapply 此前只 toast('已重新应用筛选条件')，不重算任何东西。
 * W3 把筛选做成真计算：runAdvFilter 解析「列 运算符 值」条件、命中行复制到
 * 目标区，条件存进 CS().advFilter；「重新应用」用存下的条件对**当前**数据
 * 真重算（数据变了结果跟着变）。本断言验证：
 *   1. 源码级：filterReapply → advFilterReapply → runAdvFilter（无裸 toast）；
 *   2. 运行时：筛选结果正确写入；改数据后重新应用，结果跟着变；
 *   3. 无存条件时给诚实提示，不谎报。
 * 运行：node test/filter-reapply.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级 */
const cmd = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
const boot = fs.readFileSync(path.join(ROOT, 'js/bootstrap.js'), 'utf8');
ok(/filterReapply:\s*\(\)\s*=>\s*advFilterReapply\(\)/.test(cmd), 'filterReapply 路由到 advFilterReapply');
ok(cmd.includes('function advFilterReapply') && cmd.includes('runAdvFilter('), 'advFilterReapply 调 runAdvFilter（真重算）');
ok(!/filterReapply[^']*'已重新应用筛选条件'/.test(cmd), '无「已重新应用筛选条件」谎报文案');
ok(boot.includes('advFilterDlg') && cmd.includes('function runAdvFilter'), 'runAdvFilter 在 commands.js（对话框 foot 与命令同源调用）');

/* 2. 运行时 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
/* A 列序号、B 列值：1..10 / 12..21（B>15 命中 6 行：16..21） */
for (let r = 0; r < 10; r++) {
  const o = h.ctx.ensureCell(r, 0); o.v = String(r + 1);
  const b = h.ctx.ensureCell(r, 1); b.v = String(12 + r);
}
run('CS()._store.compact();');
run('runAdvFilter("A1:A10", "B > 15", "")');
/* 结果应复制到第 12 行起（A12:A17 = 5..10，B12:B17 = 27..32） */
const res1 = [];
for (let r = 10; r <= 15; r++) res1.push(run('CS()._store.readV(' + r + ',0)') + ':' + run('CS()._store.readV(' + r + ',1)'));
ok(res1.join(',') === '5:16,6:17,7:18,8:19,9:20,10:21', '筛选结果正确写入目标区（B>15 命中 6 行，从第 11 行起）', res1);
ok(run('CS().advFilter && CS().advFilter.cond') === 'B > 15', '条件已存入 CS().advFilter');

/* 3. 数据变了 → 重新应用 → 结果跟着变（B 列改成全部 ≤15，无命中 → 诚实提示） */
for (let r = 0; r < 10; r++) { h.ctx.ensureCell(r, 1).v = '5'; }
const toastsBefore = h.toasts.length;
run('advFilterReapply()');
ok(h.toasts.length > toastsBefore && /没有命中条件的行/.test(h.toasts[h.toasts.length - 1]),
  '数据变化后重新应用真重算（新数据无命中 → 诚实提示）', h.toasts.slice(-1));

/* 4. 无存条件 → 诚实提示 */
run('CS().advFilter = null;');
h.toasts.length = 0;
run('advFilterReapply()');
ok(h.toasts.length === 1 && /没有已保存的筛选条件/.test(h.toasts[0]), '无存条件时诚实提示（不谎报）', h.toasts);

console.log('\nfilter-reapply: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
