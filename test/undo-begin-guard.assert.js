#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/undo-begin-guard.assert.js —— 忙碌期间不得开启撤销层（空撤销缺陷）
 * ---------------------------------------------------------------------------
 * 缺陷（2026-12-22 前端评审切片实测发现）：
 *   多个 UI 入口的写法是「先 pushUndo()，再调用自带忙碌闸门的变更函数」
 *   （setCellInput / applyFormat / clearSel …）。忙碌时后者会 toast 并直接 return，
 *   **但 pushUndo 已经执行** → 撤销栈多出一条空记录。
 *
 *   实测后果：A1=111，忙碌期间提交编辑 → 数据未变、撤销栈 0→1；
 *   随后按一次 Ctrl+Z，数据仍然毫无变化（**空撤销**）——用户会以为撤销失灵，
 *   而且白白消耗一步历史。
 *
 * 为什么不在 pushUndo() 内部直接拒绝：
 *   rsRunWrite「调用即置闸」，而 structure.js / fill.js 的回调**在闸内合法地**
 *   调用 pushUndo()/pushUndoAsync()（已实测确认）。全局拒绝会打断这些正常路径。
 *   所以守卫必须放在**入口**：先判忙碌，再开撤销层 → rsUndoBegin()。
 *
 * 覆盖：
 *   1) rsUndoBegin 的语义（忙碌 false 且不开层 / 不忙碌 true 且开层）；
 *   2) 忙碌期间「pushUndo + 提交编辑」不再产生空撤销（回归原缺陷）；
 *   3) 源码级：五处入口都已改用 rsUndoBegin，且 pushUndo() 不再紧跟被守卫的变更函数；
 *   4) 自检：断言本身不是空转（故意构造一次旧写法，确认它**会**产生空撤销）。
 *
 * 运行：node test/undo-begin-guard.assert.js
 * =========================================================================== */
const vm = require('vm');
const { createHarness } = require('./harness');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

function makeCtx() {
  const h = createHarness({
    files: ['model.js', 'formula.js', 'history.js', 'block-overflow.js', 'mem-watch.js', 'snapshot-v2.js'],
    stubs: {
      renderGrid() {}, layout() {}, renderSheetTabs() {}, syncFxBar() {},
      invalidateGraph() {}, activateCell() {}, ensureGridRows() {},
      updateUndoBtns() {}, setGridRows() {}
    }
  });
  const ctx = h.ctx || h;
  const R = code => vm.runInContext(code, ctx);
  R("sheets=[mkSheet('S')];curSheet=0;");
  /* 用可控开关替换忙碌判定（core.js 的实现依赖计数器，这里只关心 true/false） */
  R('var __busy=false; rsIsBusy=function(){return __busy;};');
  return { ctx, R };
}

/* ---- 1. rsUndoBegin 语义 ---- */
console.log('-- 1. rsUndoBegin 的语义 --');
{
  const { R } = makeCtx();
  const u0 = R('undoStack.length');
  R('__busy=true;');
  ok(R('rsUndoBegin()') === false, '忙碌时返回 false（调用方应立即 return）');
  ok(R('undoStack.length') === u0, '忙碌时**不开启**撤销层（栈深不变）', { before: u0, after: R('undoStack.length') });
  R('__busy=false;');
  ok(R('rsUndoBegin()') === true, '不忙碌时返回 true');
  ok(R('undoStack.length') === u0 + 1, '不忙碌时确实开启了一层撤销', { before: u0, after: R('undoStack.length') });
}

/* ---- 2. 回归原缺陷：忙碌期间提交编辑不再产生空撤销 ---- */
console.log('-- 2. 回归：忙碌期间提交编辑 --');
{
  const { R } = makeCtx();
  R('ensureCell(0,0).v = 111;');
  const v0 = String(R('CS()._store.readV(0,0)'));
  const u0 = R('undoStack.length');

  R('__busy=true;');
  /* 走修复后的入口写法 */
  R('if (rsUndoBegin()) setCellInput(0,0,"999");');
  const v1 = String(R('CS()._store.readV(0,0)'));
  const u1 = R('undoStack.length');
  ok(v1 === v0, '忙碌期间数据未被改动', { before: v0, after: v1 });
  ok(u1 === u0, '忙碌期间撤销栈未增长（不再产生空记录）', { before: u0, after: u1 });

  /* 关键：随后按 Ctrl+Z 必须有实际效果（不是空撤销） */
  R('__busy=false;');
  R('ensureCell(0,0).v = 222;');           /* 制造一次真实改动 */
  R('rsUndoBegin(); setCellInput(0,0,"333");');
  const beforeUndo = String(R('CS()._store.readV(0,0)'));
  R('undo();');
  const afterUndo = String(R('CS()._store.readV(0,0)'));
  ok(afterUndo !== beforeUndo, '撤销一次确实改变了数据（非空撤销）', { beforeUndo, afterUndo });
}

/* ---- 3. 自检：旧写法**会**产生空撤销（证明上面的断言不是空转） ---- */
console.log('-- 3. 自检：旧写法确实会产生空撤销 --');
{
  const { R } = makeCtx();
  R('ensureCell(0,0).v = 111;');
  const u0 = R('undoStack.length');
  R('__busy=true;');
  R('pushUndo(); setCellInput(0,0,"999");');     /* 旧写法：先开撤销层再调用被守卫的函数 */
  const u1 = R('undoStack.length');
  const v1 = String(R('CS()._store.readV(0,0)'));
  ok(u1 > u0, '（自检）旧写法确实让撤销栈增长 → 本组断言有意义', { before: u0, after: u1 });
  ok(v1 === '111', '（自检）旧写法下数据未变 → 那条撤销确实是空的', v1);
}

/* ---- 4. 源码级：五处入口都已改用 rsUndoBegin ---- */
console.log('-- 4. 源码级检查 --');
{
  const GUARDED = ['setCellInput', 'applyFormat', 'clearSel', 'pasteClip', 'fillExec',
    'doReplace', 'convertChars', 'numFmtApply'];
  /* pushUndo() 之后 260 字符内紧跟被守卫的变更函数 = 旧病灶形态 */
  const badSiteRe = new RegExp('pushUndo\\(\\)\\s*;?\\s*\\n?\\s*(?:[A-Za-z_$][\\w$]*\\s*=\\s*)?(' +
    GUARDED.join('|') + ')\\s*\\(');
  const offenders = [];
  const users = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'js')).filter(x => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    let i = -1;
    while ((i = src.indexOf('pushUndo()', i + 1)) >= 0) {
      const win = src.slice(i, i + 260);
      if (badSiteRe.test(win)) offenders.push(f + ':' + (src.slice(0, i).split('\n').length));
    }
    if (/rsUndoBegin\(\)/.test(src)) users.push(f);
  }
  ok(offenders.length === 0, '不再有「pushUndo() 紧跟被守卫变更函数」的入口', offenders);
  ok(users.length >= 4, '入口已改用 rsUndoBegin（actions/bootstrap/charts/interaction）', users);
  /* rsUndoBegin 必须定义在 history.js（加载序早于这些入口文件） */
  const hist = fs.readFileSync(path.join(ROOT, 'js', 'history.js'), 'utf8');
  ok(/function rsUndoBegin\s*\(/.test(hist), 'rsUndoBegin 定义在 history.js');
  ok(/rsIsBusy\(\)/.test(hist.slice(hist.indexOf('function rsUndoBegin'))), 'rsUndoBegin 内部确实查了忙碌闸门');
  /* 守卫不得放进 pushUndo 本体（会打断 rsRunWrite 闸内的合法调用） */
  const pu = hist.slice(hist.indexOf('function pushUndo()'));
  const puBody = pu.slice(0, pu.indexOf('\nfunction ') > 0 ? pu.indexOf('\nfunction ') : 1200);
  ok(!/rsIsBusy\(\)/.test(puBody), 'pushUndo() 本体**没有**忙碌守卫（否则会打断 rsRunWrite 闸内的合法调用）');
}

console.log('\n=== 忙碌期间撤销层守卫断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
