#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/bulk-fill-parity.assert.js —— S6.41 批量填充写法的等价性对拍
 * ---------------------------------------------------------------------------
 * S6.41 把「数列填充 / 仅填格式 / 不带格式填充 / 拖拽填充」从
 *   「逐格 getCell + ensureCell」改成「readFields + patchCell（直写列块）」，
 *   目的是**不再把整个目标范围物化成 live 活对象**。
 *
 * 换了写法就必须证明**语义没变**：本测试把**旧实现逐字抄成参考函数**，
 * 在两张内容相同的表上分别跑「新实现」与「旧实现」，逐格逐字段比对
 * （值/公式/样式/批注/链接/错误），同时统计 live 活对象数。
 * 运行：node test/bulk-fill-parity.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
  toast() {},
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js', 'interaction.js', 'snapshot-v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'bulk-fill-parity(vm)' });

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 两张内容相同的表：A 跑新实现，B 跑旧实现（参考） */
function seedTwo() {
  run('sheets=[mkSheet("A"),mkSheet("B")];curSheet=0;');
  ctx.setGridRows(30);
  /* 两张表分别播种（当前表不同，ensureCell 落在不同的表上），播完立刻 compact：
     live 里不留播种对象，才能测出「填充本身」有没有物化 live */
  for (const sheetIdx of [0, 1]) {
    run('curSheet=' + sheetIdx + ';');
    for (let r = 0; r < 12; r++) {
      for (let c = 0; c < 3; c++) {
        const o = ctx.ensureCell(r, c);
        o.v = c === 0 ? String(r * 5) : (c === 1 ? '文本' + r : '');
        o.f = c === 2 && r % 3 === 0 ? '=A' + (r + 1) : '';
        o.s = r % 2 === 0 ? { col: '#ff0000' } : null;
        o.cmt = r % 4 === 0 ? '批注' + r : '';
        o.link = r % 5 === 0 ? 'https://example.com/' + r : '';
      }
    }
    run('CS()._store.compact();');
  }
  run('curSheet=0;');
}

/* 逐格比对两张表（字段：v/f/s/cmt/link/err） */
function compareSheets(label, r1, r2, c1, c2) {
  const a = run('CS()._store');
  run('curSheet=1;');
  const b = run('CS()._store');
  run('curSheet=0;');
  const diffs = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const x = a.readFields(r, c), y = b.readFields(r, c);
      for (const k of ['v', 'f', 's', 'cmt', 'link', 'err']) {
        const xv = x[k] === null || x[k] === undefined ? '' : (typeof x[k] === 'object' ? JSON.stringify(x[k]) : String(x[k]));
        const yv = y[k] === null || y[k] === undefined ? '' : (typeof y[k] === 'object' ? JSON.stringify(y[k]) : String(y[k]));
        if (xv !== yv) diffs.push({ r, c, k, new: xv, old: yv });
      }
    }
  }
  ok(diffs.length === 0, label + '：新实现与旧实现逐格逐字段一致', diffs.slice(0, 4));
  return diffs;
}

/* 旧实现（逐字抄自 S6.41 之前的代码），在当前表（B 表）上执行。
   注意：每段必须作为**一个脚本**整体执行（拆成多次 vm.runInContext 会语法不完整）。 */
function oldFillArith(ns) {
  run(`(function(){ const ns=${JSON.stringify(ns)};
    for (let r = ns.r1 + 1; r <= ns.r2; r++) {
      const a = asNum((getCell(r - 1, ns.c1) || {}).v) || 0;
      ensureCell(r, ns.c1).v = String(a + 1);
    } })();`);
}
function oldFillGeo(ns) {
  run(`(function(){ const ns=${JSON.stringify(ns)};
    for (let r = ns.r1 + 1; r <= ns.r2; r++) {
      const a = asNum((getCell(r - 1, ns.c1) || {}).v) || 1;
      ensureCell(r, ns.c1).v = String(a * 2);
    } })();`);
}
function oldFillFormatOnly(ns) {
  run(`(function(){ const ns=${JSON.stringify(ns)};
    for (let r = ns.r1 + 1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
      const src = getCell(ns.r1, c); const t = ensureCell(r, c);
      t.s = internStyle(src && src.s ? src.s : null); } })();`);
}
function oldFillNoFormat(ns) {
  run(`(function(){ const ns=${JSON.stringify(ns)};
    for (let r = ns.r1 + 1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
      const src = getCell(ns.r1, c); const t = ensureCell(r, c);
      t.v = src ? src.v : ''; t.f = src ? src.f : ''; if (t.f) computeCell(r, c); } })();`);
}

(async () => {
  /* ============ ① 等差数列填充 ============ */
  {
    seedTwo();
    const ns = { r1: 0, c1: 0, r2: 9, c2: 0 };
    run('curSheet=0;');
    run('CS().sel = ' + JSON.stringify(ns) + ';');
    await run('ACTIONS.fillArith()');   /* 必须 await：命令返回 Promise，闸门未释放时后续命令会被拒 */
    run('curSheet=1;'); oldFillArith(ns); run('curSheet=0;');
    compareSheets('等差数列填充', 0, 9, 0, 0);
    const liveA = run('CS()._store.live.size');
    ok(liveA <= 2, '等差填充后 live 几乎不剩活对象', { liveA });
  }

  /* ============ ② 等比数列填充 ============ */
  {
    seedTwo();
    const ns = { r1: 0, c1: 0, r2: 9, c2: 0 };
    run('curSheet=0;');
    run('CS().sel = ' + JSON.stringify(ns) + ';');
    await run('ACTIONS.fillGeo()');
    run('curSheet=1;'); oldFillGeo(ns); run('curSheet=0;');
    compareSheets('等比数列填充', 0, 9, 0, 0);
  }

  /* ============ ③ 仅填充格式（目标格的值必须保留！） ============ */
  {
    seedTwo();
    const ns = { r1: 0, c1: 0, r2: 9, c2: 2 };
    run('curSheet=0;');
    run('CS().sel = ' + JSON.stringify(ns) + ';');
    await run('ACTIONS.fillFormatOnly()');
    run('curSheet=1;'); oldFillFormatOnly(ns); run('curSheet=0;');
    compareSheets('仅填充格式', 0, 9, 0, 2);
    const liveA = run('CS()._store.live.size');
    ok(liveA <= 2, '仅填格式后 live 几乎不剩活对象', { liveA });
  }

  /* ============ ④ 不带格式填充（目标格的样式必须保留！） ============ */
  {
    seedTwo();
    const ns = { r1: 0, c1: 0, r2: 9, c2: 2 };
    run('curSheet=0;');
    run('CS().sel = ' + JSON.stringify(ns) + ';');
    run('CS().sel = ' + JSON.stringify(ns) + ';');
    await run('ACTIONS.fillNoFormat()');
    run('curSheet=1;'); oldFillNoFormat(ns); run('curSheet=0;');
    compareSheets('不带格式填充', 0, 9, 0, 2);
    /* 自检：填充必须真的改了内容（否则「两实现都没动」也会一致 = 假通过） */
    const filled = run('CS()._store.readV(5, 1)');
    const src = run('CS()._store.readV(0, 1)');
    ok(filled === src && filled !== '文本5', '填充确实改了目标行（自检：不是两实现都没动）', { filled, src });
    /* 撤销必须能还原（S6.41 改了写入方式，脏键要显式登记，否则撤销会漏） */
    await run('undo()');
    const restored = run('CS()._store.readV(5, 1)');
    ok(restored === '文本5', '撤销后目标行恢复原值（脏键登记正确）', { restored });
  }

  /* ============ ⑤ patchCell 的字段语义（未提及的字段保持原值） ============ */
  {
    seedTwo();
    const before = run('CS()._store.readFields(3, 1)');
    run('CS()._store.patchCell(3, 1, { v: "新值" })');
    const after = run('CS()._store.readFields(3, 1)');
    ok(after.v === '新值', 'patchCell 改了 v', { v: after.v });
    ok(JSON.stringify(after.s) === JSON.stringify(before.s), 'patchCell 未提及的样式保持不变', { before: before.s, after: after.s });
    ok(after.cmt === before.cmt, 'patchCell 未提及的批注保持不变');
    ok(after.link === before.link, 'patchCell 未提及的链接保持不变');
    ok(after.f === before.f, 'patchCell 未提及的公式保持不变');
  }

  /* ============ ⑥ 大范围填充不物化 live（1000 行 × 4 列） ============ */
  {
    run('sheets=[mkSheet("A")];curSheet=0;');
    ctx.setGridRows(1100);
    for (let r = 0; r < 1000; r++) {
      for (let c = 0; c < 4; c++) {
        const o = ctx.ensureCell(r, c);
        o.v = c === 0 ? String(r) : ('v' + r + '_' + c);
        o.f = '';
      }
    }
    run('CS()._store.compact();');
    const ns = { r1: 0, c1: 0, r2: 999, c2: 3 };
    run('CS().sel = ' + JSON.stringify(ns) + ';');
    await run('ACTIONS.fillNoFormat()');
    const live = run('CS()._store.live.size');
    ok(live <= 4, '1000×4 不带格式填充后 live 几乎不剩活对象', { live });
    const v = run('CS()._store.readV(500, 2)');
    ok(v === 'v0_2', '填充结果正确（值取自源行）', { v });
  }

  console.log('\n=== 批量填充等价性对拍汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
