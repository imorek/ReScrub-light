#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/recalc-async.assert.js —— S6.9 异步分片重算断言
 * ---------------------------------------------------------------------------
 * 覆盖：结果与同步重算一致、事件循环让出、进度单调、取消可用、
 *       依赖拓扑顺序不被切片破坏、循环依赖回退一致、多表逐表重算一致。
 * 运行：node test/recalc-async.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'recalc-async(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

(async () => {
  /* ---- 1. 小表：异步重算结果与同步一致 ---- */
  {
    run('sheets=[mkSheet("S")];curSheet=0;');
    ctx.setGridRows(50);
    for (let r = 0; r < 50; r++) {
      const a = ctx.ensureCell(r, 0); a.v = String(r); a.f = '';
      const b = ctx.ensureCell(r, 1); b.f = '=A' + (r + 1) + '*2'; b.v = '';
      const c = ctx.ensureCell(r, 2); c.f = '=SUM(A1:B' + (r + 1) + ')'; c.v = '';
    }
    ctx.CS()._store.compact();
    await ctx.recalcAllAsync({});
    const vals = [];
    for (let r = 0; r < 50; r++) vals.push(ctx.CS()._store.readV(r, 1) + '/' + ctx.CS()._store.readV(r, 2));
    ok(vals[0] === '0/0' && vals[10] === '20/165', '异步重算：基础公式结果正确', vals.slice(0, 2));
    ok(vals.every(v => v.indexOf('undefined') < 0 && v.indexOf('#') < 0), '异步重算：无 undefined / 错误码');
  }

  /* ---- 2. 依赖拓扑顺序：链式公式 ---- */
  {
    run('sheets=[mkSheet("链")];curSheet=0;');
    ctx.setGridRows(300);
    const a = ctx.ensureCell(0, 0); a.v = '1'; a.f = '';
    for (let r = 1; r < 300; r++) { const c = ctx.ensureCell(r, 0); c.f = '=A' + r + '+1'; c.v = ''; }
    ctx.CS()._store.compact();
    await ctx.recalcAllAsync({ chunkUnits: 1, sliceMs: 0.001 });
    ok(String(ctx.CS()._store.readV(0, 0)) === '1' && ctx.CS()._store.readV(299, 0) === 300,
      '链式依赖：分片后拓扑顺序未被打乱（首=1、末=300）',
      { first: ctx.CS()._store.readV(0, 0), last: ctx.CS()._store.readV(299, 0) });
  }

  /* ---- 3. 事件循环让出（核心）+ 同步对照组 ---- */
  {
    run('sheets=[mkSheet("大")];curSheet=0;');
    ctx.setGridRows(8000);
    for (let r = 0; r < 8000; r++) {
      const a = ctx.ensureCell(r, 0); a.v = String(r); a.f = '';
      const b = ctx.ensureCell(r, 1); b.f = '=A' + (r + 1) + '*2'; b.v = '';
    }
    ctx.CS()._store.compact();
    let ticked = false;
    const timer = setTimeout(() => { ticked = true; }, 0);
    await ctx.recalcAllAsync({});
    clearTimeout(timer);
    ok(ticked === true, '异步重算期间事件循环得到执行（不再独占主线程）', { ticked });

    let ticked2 = false;
    const timer2 = setTimeout(() => { ticked2 = true; }, 0);
    ctx.recalcAll();
    clearTimeout(timer2);
    ok(ticked2 === false, '对照组：同步重算确实独占事件循环（探针有效）', { ticked2 });
  }

  /* ---- 4. 进度回调单调 ---- */
  {
    const ev = [];
    await ctx.recalcAllAsync({ onProgress: p => ev.push(p) });
    let mono = true;
    for (let i = 1; i < ev.length; i++) if (ev[i].done < ev[i - 1].done) mono = false;
    ok(ev.length >= 1 && mono, '进度回调被调用且 done 单调不减', { calls: ev.length, mono });
  }

  /* ---- 5. 取消 ---- */
  {
    const signal = { aborted: false };
    let calls = 0, rejected = null;
    try {
      await ctx.recalcAllAsync({
        signal, sliceMs: 0.001,
        onProgress: () => { calls++; if (calls >= 1) signal.aborted = true; }
      });
    } catch (e) { rejected = e; }
    ok(rejected !== null && /取消/.test(rejected.message), '取消信号触发拒绝并给出明确消息', rejected && rejected.message);
    /* 取消后重算仍可正常跑完（状态未损坏） */
    await ctx.recalcAllAsync({});
    ok(typeof ctx.CS()._store.readV(7999, 1) === 'number' || ctx.CS()._store.readV(7999, 1) !== '',
      '取消后仍可重新完整重算（状态未损坏）', ctx.CS()._store.readV(7999, 1));
  }

  /* ---- 6. eachFormulaCursor 顺序与 eachFormula 一致 ---- */
  {
    const a = [], b = [];
    ctx.CS()._store.eachFormula(function (r, c) { a.push(r + '_' + c); });
    const cur = ctx.CS()._store.eachFormulaCursor(function (r, c) { b.push(r + '_' + c); });
    while (cur.step()) { /* 排干 */ }
    ok(a.length === b.length && a.join(',') === b.join(','), 'eachFormulaCursor 顺序与 eachFormula 完全一致',
      { sync: a.length, cursor: b.length });
  }

  /* ---- 7. 循环依赖：回退旧版后结果与同步一致 ---- */
  {
    run('sheets=[mkSheet("环")];curSheet=0;');
    ctx.setGridRows(20);
    const a = ctx.ensureCell(0, 0); a.f = '=B1+1'; a.v = '';
    const b = ctx.ensureCell(0, 1); b.f = '=A1+1'; b.v = '';
    ctx.CS()._store.compact();
    ctx.recalcAll();
    const syncA = ctx.CS()._store.readV(0, 0), syncB = ctx.CS()._store.readV(0, 1);
    await ctx.recalcAllAsync({});
    ok(ctx.CS()._store.readV(0, 0) === syncA && ctx.CS()._store.readV(0, 1) === syncB,
      '循环依赖：异步路径回退旧版后结果与同步一致', { syncA, syncB, asyncA: ctx.CS()._store.readV(0, 0) });
  }

  /* ---- 8. 多表逐表重算一致 ---- */
  {
    run('sheets=[mkSheet("T1"),mkSheet("T2")];curSheet=0;');
    ctx.setGridRows(30);
    for (let si = 0; si < 2; si++) {
      run('curSheet=' + si + ';');
      for (let r = 0; r < 30; r++) {
        const a = ctx.ensureCell(r, 0); a.v = String(si * 100 + r); a.f = '';
        const b = ctx.ensureCell(r, 1); b.f = '=A' + (r + 1) + '+' + si; b.v = '';
      }
      ctx.CS()._store.compact();
    }
    await ctx.recalcWorkbookAllAsync({});
    const t1v = run('sheets[0]._store.readV(10,1)'), t2v = run('sheets[1]._store.readV(10,1)');
    ok(t1v === 10 && t2v === 111, '多表异步重算：逐表结果正确', { t1v, t2v });
    ok(run('curSheet') === 1, '多表异步重算结束后恢复原活动表（回到调用前的当前表）', run('curSheet'));
  }

  /* ---- 9. 并发重算不互相污染（互证发现的真实缺陷回归锁定） ---- */
  {
    run('sheets=[mkSheet("A"),mkSheet("B")];curSheet=0;setGridRows(400);');
    for (let si = 0; si < 2; si++) {
      run('curSheet=' + si + ';');
      for (let r = 0; r < 300; r++) {
        const a0 = ctx.ensureCell(r, 0); a0.v = String(r); a0.f = '';
        const f = ctx.ensureCell(r, 1); f.f = '=A' + (r + 1) + '*2'; f.v = '';
      }
      ctx.CS()._store.compact();
    }
    run('curSheet=0;');
    const seen = [];
    const bsName = () => run('buildingSheet===null?"null":buildingSheet.name');
    const p1 = ctx.recalcAllAsync({ sliceMs: 0.001, onProgress: () => { seen.push('A:' + bsName()); } });
    await new Promise(res => setTimeout(res, 2));
    run('curSheet=1;');
    const p2 = ctx.recalcAllAsync({ sliceMs: 0.001, onProgress: () => { seen.push('B:' + bsName()); } });
    await p1; await p2;
    ok(!seen.some(x => x.indexOf('null') >= 0), '并发重算期间 buildingSheet 始终有效（不为 null）', seen.slice(0, 4));
    ok(seen.filter(x => x[0] === 'A').every(x => x.endsWith('A')), 'A 轮重算全程以 A 表为 buildingSheet', seen.filter(x => x[0] === 'A').slice(0, 3));
    ok(seen.filter(x => x[0] === 'B').every(x => x.endsWith('B')), 'B 轮重算全程以 B 表为 buildingSheet', seen.filter(x => x[0] === 'B').slice(0, 3));
    const aRefs = run('sheets[0]._ref ? sheets[0]._ref.size : -1');
    const bRefs = run('sheets[1]._ref ? sheets[1]._ref.size : -1');
    ok(aRefs === 300, 'A 表依赖图完整（300 条引用全部记在 A 表上）', aRefs);
    ok(bRefs === 300, 'B 表依赖图完整（300 条引用全部记在 B 表上）', bRefs);
  }

  console.log('\n=== 异步分片重算断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
