#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/capabilities-matrix.assert.js —— S3 能力矩阵（结构治理 F5）
 * ---------------------------------------------------------------------------
 * 背景：46 处「演示环境」占位各自为政，能力矩阵无单一事实源；S6.56 的
 * 合并五动作死接线（菜单引用了、ACTIONS 没有）就是「接线与实现脱钩」
 * 的实例。本断言把「菜单引用的每个动作必须可解析」固化为 CI 门禁：
 *   1. menu/ribbon/bootstrap 引用的每个 act：必须在 ACTIONS（实现）
 *      或 CAPABILITIES（占位/不支持）之一——死接线永久防回归；
 *   2. CAPABILITIES 中 status='impl' 的能力必须在 ACTIONS 有注册
 *      （矩阵与实现一致）；
 *   3. CAPABILITIES 中占位/不支持的能力必须在 ACTIONS 有注册
 *      （点了给诚实提示，不是静默「不可用」）；
 *   4. runAction 查表：占位能力给诚实文案（不再是「该命令不可用」）。
 * 运行：node test/capabilities-matrix.assert.js
 * =========================================================================== */
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const { createHarness } = require('./harness');

let pass = 0, fail = 0; const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}

/* ---- 1. 菜单引用动作 ⊆ ACTIONS ∪ CAPABILITIES ---- */
{
  /* 收集 ACTIONS 全量键（所有 Object.assign(ACTIONS) 块的顶层键） */
  const acts = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    /* 两种注册形态：Object.assign(ACTIONS, {...}) 与 const ACTIONS = {...} 初始声明 */
    for (const anchor of ['Object.assign(ACTIONS', 'const ACTIONS = {', 'ACTIONS = {']) {
      let i = s.indexOf(anchor);
      while (i >= 0) {
        let depth = 0, j = i, started = false;
        while (j < s.length) {
          if (s[j] === '{') { depth++; started = true; }
          if (s[j] === '}') { depth--; if (started && depth === 0) break; }
          j++;
        }
        const re = /(?:^|[,\n])\s*([A-Za-z0-9_$]+)\s*:\s*(?:\(|function|[A-Za-z0-9_$]+\s*[,}\n])/g; let m;
        while ((m = re.exec(s.slice(i, j + 1)))) acts.add(m[1]);
        i = s.indexOf(anchor, j);
      }
    }
    /* ACTIONS.x = ... 赋值形态（bootstrap.js 等） */
    const reAssign = /ACTIONS\.([A-Za-z0-9_]+)\s*=/g; let ra;
    while ((ra = reAssign.exec(s))) acts.add(ra[1]);
  }
  /* 收集 CAPABILITIES 键（从源码静态提取，不依赖加载顺序） */
  const capSrc = fs.readFileSync(path.join(ROOT, 'js', 'capabilities.js'), 'utf8');
  const caps = new Set();
  const reCap = /(?:^|\n)\s*([A-Za-z0-9_]+)\s*:\s*\{\s*status:/g; let m;
  while ((m = reCap.exec(capSrc))) caps.add(m[1]);
  ok(caps.size >= 25, 'CAPABILITIES 注册 ≥25 项（实际 ' + caps.size + '）');

  /* 菜单/ribbon 引用的动作 */
  const refs = new Set();
  for (const f of ['menu.js', 'ribbon.js', 'bootstrap.js']) {
    const s = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    let r;
    const re1 = /act:\s*'([A-Za-z0-9_]+)'/g; while ((r = re1.exec(s))) refs.add(r[1]);
    const re2 = /B\('([A-Za-z0-9_]+)'/g; while ((r = re2.exec(s))) refs.add(r[1]);
  }
  ok(refs.size >= 250, '菜单/ribbon 动作引用 ≥250 个（实际 ' + refs.size + '）');
  /* 菜单容器/对话框入口 id：由 menu 基础设施（showMenuFrom/openDialog）分发，不走 ACTIONS */
  const INFRA = new Set(['cellFmtMenu','cellStyle','clearMenu','condFmt','dataImport','delCellMenu','dlgSymbol','dlgZoom','fileOpen','fillMenu','findMenu','insCellMenu','memDiag','sortMenu','tblStyle','tsNew','tsSummaryRow','tsSummaryStyle','tsToRange']);
  const dead = [...refs].filter(a => !acts.has(a) && !caps.has(a) && !INFRA.has(a) && !/^cs[A-Z]/.test(a) && !/^ts_/.test(a)).sort();
  ok(dead.length === 0, '菜单引用的动作全部可解析（ACTIONS 实现 / CAPABILITIES 占位 / 基础设施 id），死接线 ' + dead.length + ' 个', dead.slice(0, 10));
}

/* ---- 2–4. 运行时一致性（harness 加载 capabilities + actions + commands） ---- */
{
  const h = createHarness({
    files: ['capabilities.js', 'core.js', 'ribbon.js', 'model.js', 'formula.js', 'history.js', 'actions.js', 'commands.js']
  });
  const run = h.run;
  const caps = run('typeof CAPABILITIES !== "undefined" ? Object.keys(CAPABILITIES) : []');
  ok(caps.length >= 25, 'CAPABILITIES 运行时加载成功（' + caps.length + ' 项）');

  /* impl 能力必须在 ACTIONS 有注册 */
  const implMissing = run('Object.keys(CAPABILITIES).filter(k => CAPABILITIES[k].status === "impl" && typeof ACTIONS[k] !== "function")');
  ok(implMissing.length === 0, 'status=impl 的能力全部在 ACTIONS 注册（缺失 ' + JSON.stringify(implMissing) + '）');

  /* 占位/不支持能力必须在源码有注册（跨 js/ 全量静态校验——bootstrap.js 不在 harness 加载序） */
  const phMissing = caps.filter(k => {
    const re = new RegExp('\\b' + k + '\\s*:\\s*(?:function\\b|\\(|[A-Za-z0-9_$]+\\s*[,}\n])');
    return !fs.readdirSync(path.join(ROOT, 'js')).some(f => f.endsWith('.js') && re.test(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8')));
  });
  ok(phMissing.length === 0, '占位/不支持能力全部有注册（缺失 ' + JSON.stringify(phMissing) + '）');

  /* runAction 查表给诚实文案（不再报「该命令不可用」） */
  h.toasts.length = 0;
  run("runAction('sparkline')");
  ok(h.toasts.some(t => /迷你图/.test(t) && t.indexOf('不可用') < 0), 'runAction 占位能力给诚实文案（' + (h.toasts[0] || '') + '）');
  h.toasts.length = 0;
  run("runAction('arrangeAll')");
  ok(h.toasts.some(t => /窗口排列/.test(t) && t.indexOf('该命令') < 0), 'runAction 占位能力给诚实文案（arrangeAll）');
}

console.log('\ncapabilities-matrix: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) { bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
