#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/html-escape.assert.js —— S2 innerHTML 注入面约定门禁（结构治理 F4）
 * ---------------------------------------------------------------------------
 * 背景：124 处 innerHTML 赋值、86 处 esc() 调用——覆盖率高但无静态保证。
 * 诚实的边界：朴素扫描器无法可靠解析 JS（正则字面量含引号、多行表达式），
 * 「证明级」静态分析不现实。本断言是**约定门禁**而非证明：
 *   任何 innerHTML 赋值语句（行 + 括号配平的后续行）中出现用户可控
 *   数据源（.v / .cmt / .link / readV( / readFields( / getCell(）且整条
 *   语句不含 esc( → 红。
 * 误报由白名单豁免（已人工甄别的安全模式）；漏报边界：用户数据先存入
 * 局部变量再拼——该形态靠代码评审覆盖（project.md 已声明演示级定位）。
 * 运行：node test/html-escape.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');

/* 用户可控数据源 */
const DANGER = [/\.v\b(?!\s*[=+\-*/])/, /\.cmt\b/, /\.link\b/, /readFields\s*\(/, /readV\s*\(/, /getCell\s*\(/];
/* 已人工甄别的安全模式（白名单：文件名 + 首行片段） */
const WHITELIST = [
  ['render.js', 'function esc(t)'],
  ['backend.js', 'function beCsvCell'],
  ['nodecanvas.js', 'nc-palette'],
  ['tabletools.js', 'function ttCleanName'],
  ['sidepanel.js', 'SYS_FONTS'],
  ['menu.js', 'labelOfAction']
];

function stmtOf(lines, i) {
  let st = lines[i];
  let depth = (st.match(/[(\[]/g) || []).length - (st.match(/[)\]]/g) || []).length;
  let j = i;
  while (depth > 0 && j + 1 < lines.length) {
    j++; st += '\n' + lines[j];
    depth += (lines[j].match(/[(\[]/g) || []).length - (lines[j].match(/[)\]]/g) || []).length;
  }
  return st;
}

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}

const files = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js'));
let total = 0, violations = 0;
for (const f of files) {
  const lines = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/innerHTML\s*(\+?=)/.test(lines[i])) continue;
    total++;
    const st = stmtOf(lines, i);
    if (!DANGER.some(d => d.test(st))) continue;
    if (/esc\s*\(/.test(st)) continue;
    if (WHITELIST.some(([wf, frag]) => f === wf && lines[i].includes(frag))) continue;
    violations++;
    bad.push(f + ':' + (i + 1) + ' 用户数据直拼 innerHTML 无 esc（首行：' + lines[i].trim().slice(0, 60) + '）');
  }
}
ok(total >= 100, 'innerHTML 赋值扫描覆盖 ≥100 处（实际 ' + total + '）');
ok(violations === 0, '用户数据拼接处全部有 esc 包裹或白名单豁免（违规 ' + violations + '）', bad.slice(0, 10));

console.log('\nhtml-escape: ' + pass + ' 通过, ' + fail + ' 失败');
console.log('  扫描：' + total + ' 处 innerHTML 赋值，' + violations + ' 处违规');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
