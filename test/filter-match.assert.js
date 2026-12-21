#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/filter-match.assert.js —— W8 filterMatch 共享谓词断言
 * ---------------------------------------------------------------------------
 * 自动筛选（filterDlg，中文运算符）与高级筛选（runAdvFilter，符号运算符）
 * 共用 filterMatch。本断言对全部运算符 × 数值/字符串两种形态做穷举验证。
 * 运行：node test/filter-match.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 源码级：两处调用点都改用了 filterMatch */
const cmdSrc = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
ok(cmdSrc.includes('function filterMatch('), 'commands.js 定义 filterMatch');
ok(cmdSrc.includes('const hit = filterMatch(v, op,'), 'runAdvFilter 改用 filterMatch');
const dlgSrc = fs.readFileSync(path.join(ROOT, 'js/dialogs.js'), 'utf8');
ok(dlgSrc.includes('autoFilterApply('), 'filterDlg 委托 autoFilterApply（W15 扫描收敛）');
ok(cmdSrc.includes('filterMatch(v, op, val'), 'autoFilterScan 扫描用 filterMatch');

/* 运行时：穷举运算符 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;

const cases = [
  /* [op, val, isNum, input, expected] */
  ['为空', '', false, '', true], ['为空', '', false, 'x', false],
  ['包含', 'a', false, 'banana', true], ['包含', 'a', false, 'xyz', false], ['包含', 'a', false, '', false],
  ['等于', '5', false, '5', true], ['等于', '5', false, '6', false],
  ['不等于', '5', false, '6', true], ['不等于', '5', false, '5', false],
  ['大于', '5', true, '6', true], ['大于', '5', true, '5', false], ['大于', '5', true, 'abc', false], ['大于', '5', true, '', false],
  ['小于', '5', true, '4', true], ['小于', '5', true, '5', false],
  ['等于', '5', true, '5', true], ['等于', '5', true, '5.0', true],
  ['不等于', '5', true, '6', true], ['不等于', '5', true, '5', false],
  ['>', '5', true, '6', true], ['>', '5', true, '5', false],
  ['<', '5', true, '4', true], ['<', '5', true, '5', false],
  ['>=', '5', true, '5', true], ['>=', '5', true, '4', false],
  ['<=', '5', true, '5', true], ['<=', '5', true, '6', false],
  ['=', '5', true, '5', true], ['=', '5', true, '6', false],
  ['<>', '5', true, '6', true], ['<>', '5', true, '5', false],
  /* 字符串形态的比较运算符 */
  ['大于', 'abc', false, 'abd', true], ['小于', 'abc', false, 'aaa', true]
];
for (const c of cases) {
  const op = c[0], val = c[1], isNum = c[2], input = c[3], expected = c[4];
  const call = 'filterMatch(' + JSON.stringify(input) + ', ' + JSON.stringify(op) + ', ' + JSON.stringify(val) + ', ' + isNum + ', ' + (isNum ? JSON.stringify(parseFloat(val)) : 'null') + ')';
  const got = run(call);
  ok(got === expected, call + ' = ' + expected, got);
}

console.log('\nfilter-match: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
