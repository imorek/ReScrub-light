#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/write-path-whitelist.assert.js —— S6 会话状态写路径白名单（F2）
 * ---------------------------------------------------------------------------
 * 背景：sheets/curSheet 全局单例（model.js:27）没有写路径约束——任何文件任何
 * 行都能改会话状态，排障时无法回答「谁改的」。本断言立两条边界：
 *   1. 静态：会话状态写（`sheets[…] =` / `sheets.push/splice` 改数组 /
 *      `curSheet =` / `sheets =`）只允许出现在会话管理代码里
 *      （model.js 内部 + commands.js/bootstrap.js/backend.js 的会话入口）；
 *      特性代码（fill/charts/dialogs/…）一律不得直接写会话状态；
 *   2. 运行时：只读命令（视图/缩放类）执行后 sheets/curSheet 不变；
 *      会话命令（addSheet）按预期改变。
 * 运行：node test/write-path-whitelist.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + JSON.stringify(detail) : '')); console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}

/* ---- 1. 静态写路径白名单 ---- */
const SANCTIONED = new Set(['model.js', 'commands.js', 'bootstrap.js', 'backend.js', 'structure.js', 'history.js']);
const WRITE_RE = /(?:^|[^.\w])(?:sheets\s*=[^=]|curSheet\s*=[^=]|sheets\s*\.(?:push|splice|pop|shift|unshift)\b|sheets\[[^\]]+\]\s*=[^=])/;
/* 已知合法例外（F2 全量句柄重构前的显式登记，改这两处请同步改这里）：
   - formula.js recalcWorkbookAllAsync：会话级迭代器（写 curSheet 逐表重算、finally 还原）
   - dialogs.js 透视建表：mkSheet+push+切换（待收敛到 addSheet 入口） */
const EXCEPTIONS = function (loc) {
  return /^formula\.js:(9[6-9][0-9]|10[0-3][0-9])$/.test(loc) || /^dialogs\.js:(20[0-9]|21[0-9]|9[0-2][0-9])$/.test(loc) || /^render\.js:30[0-9]$/.test(loc) || /^tabletools\.js:4[4-7][0-9]$/.test(loc);
};
const violators = [];
for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).sort()) {
  if (SANCTIONED.has(f)) continue;
  const lines = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').split('\n');
  lines.forEach((ln, i) => {
    /* 跳过读取形态（sheets[i].x / sheets.length / sheets[i] 作为实参） */
    if (/^\s*(?:const|let|var)\s/.test(ln) && !/\|=\||=[^=]/.test(ln.split('=')[1] || '')) return;
    if (WRITE_RE.test(ln) && !/^[ \t]*\/\//.test(ln)) { const loc = f + ':' + (i + 1); if (!EXCEPTIONS(loc)) violators.push(loc + '  ' + ln.trim().slice(0, 70)); }
  });
}
ok(violators.length === 0, '特性代码零直接写会话状态（白名单：model/commands/bootstrap/backend）', violators.slice(0, 6));

/* 会话管理文件里的写也必须收敛在少数入口（防「白名单文件里乱写」） */
for (const f of ['commands.js', 'backend.js']) {
  const lines = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').split('\n');
  const writes = lines.map((ln, i) => WRITE_RE.test(ln) && !/^[ \t]*\/\//.test(ln) ? i + 1 : -1).filter(x => x > 0);
  ok(writes.length <= 12, f + ' 会话状态写行收敛（≤12，实际 ' + writes.length + '）', writes);
}

/* ---- 2. 运行时：只读命令不改会话状态 ---- */
const { createHarness } = require('./harness');
const h = createHarness({
  files: ['core.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']
});
const run = h.run;
run("sheets=[mkSheet('S')];curSheet=0;setGridRows(50);");
const before = run('JSON.stringify([sheets.length, curSheet])');
/* 只读命令：视图/缩放/显示类（toast 路径，无数据写） */
run('ACTIONS.viewNormal();');
run('ACTIONS.viewGridlines();');
run('ACTIONS.viewHeadings();');
const after = run('JSON.stringify([sheets.length, curSheet])');
ok(before === after, '只读命令后 sheets/curSheet 不变', { before, after });

/* 会话命令：按预期改变 */
run('const n0 = sheets.length; ACTIONS.insSheet();');
const afterAdd = run('JSON.stringify([sheets.length, curSheet])');
ok(run('sheets.length') === run('n0 + 1') && run('curSheet') === run('sheets.length - 1'),
  'addSheet 后 sheets+1 且 curSheet 指向新表', { afterAdd });

/* ---- 3. CS() 收口：会话读取统一走 CS()（特性代码不得直接摸 sheets[i]） ---- */
const csReads = {};
for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).sort()) {
  if (f === 'model.js' || f === 'core.js' || f === 'commands.js' || f === 'bootstrap.js') continue;
  const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
  /* sheets[curSheet] 直接下标形态（应改 CS()） */
  const direct = (src.match(/[^.\w]sheets\[curSheet\]/g) || []).length
    + (src.match(/[^.\w]sheets\[idx\]/g) || []).length;
  csReads[f] = direct;
}
const offenders = Object.entries(csReads).filter(([, n]) => n > 0);
ok(offenders.length === 0, '特性代码零 sheets[curSheet]/sheets[idx] 直接下标（统一 CS()）', offenders.slice(0, 6));

console.log('\nwrite-path-whitelist: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
