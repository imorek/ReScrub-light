#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/range-dep.assert.js —— W12 区域级依赖按格登记断言
 * ---------------------------------------------------------------------------
 * 审计遗留项「区域级依赖 _ref 按格」：SUM(A1:A3) 这类区域引用必须按**格**
 * 登记依赖（改 A1/A2/A3 任一格都触发重算），不能只登记区域端点。
 * S6.44 已在直读路径补登记；本断言固化语义：改区域中间格 → 依赖公式更新。
 * 运行：node test/range-dep.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 源码级：直读路径补登记在位 */
const src = fs.readFileSync(path.join(ROOT, 'js/formula.js'), 'utf8');
ok(src.includes('if (curRefs !== null) curRefs.push(r * st.maxc + c);'), '直读路径逐格登记依赖（S6.44 在位）');

/* 运行时：区域中间格改动触发依赖公式 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
run('ensureCell(0,0).v=1;ensureCell(1,0).v=2;ensureCell(2,0).v=3;');
run('ensureCell(0,1).f="=SUM(A1:A3)";');
run('recalcAll();');
ok(run('getCell(0,1).v') === 6, 'SUM(A1:A3) 初值 = 6', run('getCell(0,1).v'));

/* 依赖图按格登记：A2 的下标上有指向 B1 的边 */
const a2edge = run('JSON.stringify(sheets[0]._dep.get(1*CS()._store.maxc+0))');
ok(a2edge === '[1]', 'A2（区域中间格）→ B1 有逐格边', a2edge);

/* 改中间格 A2 → 局部重算即更新 */
run('ensureCell(1,0).v=20;');
run('recalcFrom([1*CS()._store.maxc+0]);');
ok(run('getCell(0,1).v') === 24, '改区域中间格 A2 后 SUM 更新为 24（按格依赖）', run('getCell(0,1).v'));

/* 改端点 A1 同样触发 */
run('ensureCell(0,0).v=10;');
run('recalcFrom([0*CS()._store.maxc+0]);');
ok(run('getCell(0,1).v') === 33, '改端点 A1 后 SUM 更新为 33', run('getCell(0,1).v'));

console.log('\nrange-dep: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
