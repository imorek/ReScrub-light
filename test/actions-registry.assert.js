#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/actions-registry.assert.js —— 结构治理 F6（ACTIONS 注册集中化）门禁
 * ---------------------------------------------------------------------------
 * 背景：F6 在 S5 阶段把分散在各文件的 `Object.assign(ACTIONS, {...})` 集中到了
 *       commands.js，但当时的验收口径只是「全量 CI 全绿」——**没有专用断言**。
 *       后果：若将来注册块再度分散到各文件，不会被自动发现（F1/F2/F4/F5/F7 都有
 *       专用断言，唯独 F6 没有）。本文件补上这道门禁。
 *
 * 看守五件事：
 *   1) **注册点白名单**：只有 4 个文件允许注册动作；新文件开始注册 → 失败；
 *   2) **例外必须自带理由注释**：3 个例外文件都要有「F6 例外」标记，
 *      防止例外清单悄悄膨胀、理由随人走丢；
 *   3) **覆盖顺序**：fill.js 覆盖 commands.js 的 10 个 fill* 动作，
 *      必须在它之后加载 —— 顺序错了会**静默失效**（不报错，只是优化没生效）；
 *   4) **运行时证明覆盖生效**：加载后 ACTIONS.fillDown 的实现确实来自 fill.js
 *      （commands.js 调 fillDir，fill.js 调 fillCmd，可区分）；
 *   5) **职责分层不被打破**：bootstrap.js 与 commands.js 的注册集合必须不相交
 *      （实测零重名）。若将来出现重名，说明分层被打破，必须显式决定谁覆盖谁。
 *
 * 运行：node test/actions-registry.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const { createHarness } = require('./harness');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* ---- 扫描注册点：Object.assign(ACTIONS, {...}) 的顶层键 + ACTIONS.x = ---- */
function registeredIds(file) {
  const s = fs.readFileSync(path.join(ROOT, 'js', file), 'utf8');
  const out = new Set();
  let i = 0;
  while ((i = s.indexOf('Object.assign(ACTIONS', i)) >= 0) {
    const j = s.indexOf('{', i);
    let depth = 0, k = j;
    for (; k < s.length; k++) {
      if (s[k] === '{') depth++;
      else if (s[k] === '}') { depth--; if (depth === 0) break; }
    }
    /* 只取块内**行首两空格**的键，避免把嵌套对象字面量的键误当成动作名 */
    (s.slice(j + 1, k).match(/^ {2}([A-Za-z_$][\w$]*)\s*:/gm) || [])
      .forEach(m => out.add(m.trim().replace(/:$/, '')));
    i = k;
  }
  (s.match(/ACTIONS\.([A-Za-z_$][\w$]*)\s*=/g) || [])
    .forEach(m => out.add(m.replace(/^ACTIONS\./, '').replace(/\s*=$/, '')));
  return out;
}
/* 是否存在注册语句（不含纯注释里的示例写法） */
function hasRegistration(file) {
  const s = fs.readFileSync(path.join(ROOT, 'js', file), 'utf8');
  return s.split('\n').some(l => {
    const t = l.replace(/^\s*/, '');
    if (t.startsWith('*') || t.startsWith('/*') || t.startsWith('//')) return false;  // 注释里的示例不算
    return /Object\.assign\(ACTIONS/.test(l) || /ACTIONS\.[A-Za-z_$][\w$]*\s*=/.test(l);
  });
}

const ALLOWED = ['commands.js', 'fill.js', 'bootstrap.js', 'errorlog.js'];

/* ---- 1. 注册点白名单 ---- */
{
  const files = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js'));
  const offenders = files.filter(f => !ALLOWED.includes(f) && hasRegistration(f));
  ok(offenders.length === 0,
    '只有白名单内的 4 个文件注册动作（新文件不得再分散注册）', offenders);
  ok(files.length > ALLOWED.length, '（自检）js/ 下确实有白名单之外的文件，本断言不是空转',
    { total: files.length, allowed: ALLOWED.length });
}

/* ---- 2. 例外文件必须自带理由注释 ---- */
{
  for (const f of ['fill.js', 'bootstrap.js', 'errorlog.js']) {
    const s = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    /* fill.js 的说明是历史注释（「覆盖 commands.js 里的同名动作」），另两个用 S6.48 标记 */
    const has = /F6 例外/.test(s) || /覆盖 commands\.js 里的同名动作/.test(s);
    ok(has, f + ' 自带「为什么可以在这里注册」的理由注释（防止例外清单悄悄膨胀）');
  }
  /* commands.js 是主注册表，不需要例外说明，但必须确实承载了大部分动作 */
  const ids = ALLOWED.map(f => [f, registeredIds(f)]);
  const cmdCount = (ids.find(x => x[0] === 'commands.js')[1]).size;
  const total = ids.reduce((a, x) => a + x[1].size, 0);
  ok(cmdCount > 0 && cmdCount * 2 > total,
    'commands.js 是主注册表（承载过半动作）', { commands: cmdCount, total: total });
}

/* ---- 3. 覆盖顺序：fill.js 必须在 commands.js 之后 ---- */
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const order = (html.match(/js\/[a-z0-9-]+\.js/g) || []);
  const pos = f => order.indexOf('js/' + f);
  ok(pos('commands.js') >= 0 && pos('fill.js') >= 0 && pos('commands.js') < pos('fill.js'),
    'fill.js 在 commands.js 之后加载（它覆盖 10 个 fill* 动作，顺序错了会静默失效）',
    { commands: pos('commands.js'), fill: pos('fill.js') });
  const overlap = [...registeredIds('fill.js')].filter(x => registeredIds('commands.js').has(x));
  ok(overlap.length >= 5, '（自检）fill.js 确实覆盖了 commands.js 的同名动作，本断言有意义',
    { overlapCount: overlap.length, sample: overlap.slice(0, 4) });
}

/* ---- 4. 运行时证明覆盖生效 ---- */
{
  /* 按 index.html 的顺序加载；fill.js 的实现调 fillCmd，commands.js 的调 fillDir */
  const h = createHarness({
    files: ['core.js', 'model.js', 'formula.js', 'history.js', 'render.js',
      'actions.js', 'charts.js', 'commands.js', 'fill.js'],
    stubs: {
      fillCmd() { return 'fill.js'; }, fillDir() { return 'commands.js'; },
      openDialog() { }, pushUndo() { }, renderGrid() { }, toast() { }
    }
  });
  /* 注意：不能用 h.ctx.ACTIONS —— actions.js 顶层的 `const ACTIONS = {}` 是 vm 里的
     **词法绑定**，会遮蔽 harness 注入的同名上下文属性（读到的永远是空对象）。
     必须用 h.run() 在上下文里求值。 */
  const fd = h.run('typeof ACTIONS !== "undefined" && ACTIONS.fillDown ? ACTIONS.fillDown.toString() : ""');
  const src = String(fd || '');
  ok(/fillCmd/.test(src) && !/fillDir/.test(src),
    '加载后 ACTIONS.fillDown 的实现来自 fill.js（覆盖确实生效，不是被 commands.js 盖回去）',
    src.slice(0, 80));
}

/* ---- 5. 职责分层：bootstrap.js 与 commands.js 注册集合不相交 ---- */
{
  const cmd = registeredIds('commands.js'), boot = registeredIds('bootstrap.js');
  const overlap = [...boot].filter(x => cmd.has(x));
  ok(overlap.length === 0,
    'bootstrap.js（文件/会话级动作）与 commands.js（编辑命令）注册集合不相交',
    overlap);
  ok(boot.size > 0, '（自检）bootstrap.js 确实注册了动作', boot.size);
  /* errorlog.js 的动作是日志面板专用（闭包引用模块私有 UI 状态） */
  const elog = registeredIds('errorlog.js');
  ok([...elog].every(x => /Log/i.test(x)),
    'errorlog.js 只注册日志面板相关动作（闭包引用私有状态，不能外搬）', [...elog]);
}

console.log('\n=== ACTIONS 注册集中化（F6）门禁断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
