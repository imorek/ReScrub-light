#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/sheet-protect.assert.js —— W7 保护工作表两段式断言
 * ---------------------------------------------------------------------------
 * 第一段：protectSheet 开启保护（CS().protect.on）；
 * 第二段：保护开启后 setCellInput 对锁定格拦截（toast 提示）；
 *         撤销走 unprotectSheetDlg（密码不符拒绝撤销）。
 * 运行：node test/sheet-protect.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 1. 源码级 */
const cmdSrc = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
ok(cmdSrc.includes("unprotectSheet: () => openDialog('unprotectSheetDlg')"), 'commands.js 注册 unprotectSheet');
const dlgSrc = fs.readFileSync(path.join(ROOT, 'js/dialogs.js'), 'utf8');
ok(dlgSrc.includes('unprotectSheetDlg'), 'dialogs.js 定义 unprotectSheetDlg');
ok(dlgSrc.includes('密码不正确，无法撤销保护'), '撤销对话框含密码校验');
const formSrc = fs.readFileSync(path.join(ROOT, 'js/formula.js'), 'utf8');
ok(formSrc.includes('CS().protect && CS().protect.on'), 'setCellInput 保护拦截');

/* 2. 运行时 */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'snapshot-v2.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js', 'dialogs.js']
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
run('ensureCell(1,1).v="x";');
run("ACTIONS.protectSheet();"); /* 打开对话框（不落库），直接设置保护状态模拟确定 */
run('CS().protect = { on: true, pwd: "pw", allow: [] };');
run('LOCK_RANGES.push({ r1: 1, c1: 1, r2: 1, c2: 1 });');

/* 保护开启：锁定格编辑被拦截 */
const toasts0 = h.toasts.length;
run('setCellInput(1, 1, "new");');
ok(h.toasts.length > toasts0 && h.toasts[h.toasts.length - 1].indexOf('保护') >= 0, '保护开启后锁定格编辑被拦截', h.toasts.slice(-1));
ok(run('getCell(1,1).v') === 'x', '拦截后原值不变');

/* 未锁定格不受保护拦截（锁定区域之外） */
run('setCellInput(2, 2, "y");');
ok(run('getCell(2,2).v') === 'y', '非锁定格编辑不受保护拦截');

/* 3. 撤销对话框：密码不符拒绝 */
run('CS().protect = { on: true, pwd: "pw", allow: [] };');
const dlg = { querySelector: function (sel) { return sel === '#upPwd' ? { value: 'wrong' } : null; } };
/* 直接调用 foot 的 fn（模拟点确定） */
/* DIALOGS 在 vm 里；通过 run 取 foot 并执行 */
const r = run('(function(){ var f = DIALOGS.unprotectSheetDlg.foot[1]; f.fn({ querySelector: function(sel){ return { value: "wrong" }; } }); return CS().protect.on; })()');
ok(r === true, '密码不符时拒绝撤销（保护仍在）');

/* 密码正确：撤销成功，锁定格恢复可编辑 */
const r2 = run('(function(){ var f = DIALOGS.unprotectSheetDlg.foot[1]; f.fn({ querySelector: function(sel){ return { value: "pw" }; } }); return CS().protect.on; })()');
ok(r2 === false, '密码正确后撤销保护');
run('setCellInput(1, 1, "new");');
ok(run('getCell(1,1).v') === 'new', '撤销后锁定格恢复可编辑');

console.log('\nsheet-protect: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
