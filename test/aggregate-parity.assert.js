#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/aggregate-parity.assert.js —— S6.44 区间聚合「融合规约」的等价性对拍
 * ---------------------------------------------------------------------------
 * S6.44 给 SUM / AVERAGE / MAX / MIN / COUNT / COUNTA / COUNTBLANK / PRODUCT
 * 加了「边读边规约」的融合路径：区间取值不再分配 values 数组。
 *
 * 换实现就必须证明**语义没变**：本测试把**旧语义逐字抄成参考函数**
 * （asNum / toNums / toArr 的口径），对随机工作簿逐个函数比对。
 *
 * 另外覆盖两个真实缺陷：
 *   ① MAX/MIN 旧实现走 Math.max.apply(null, 大数组) → 26 万个数会抛 RangeError
 *      → MAX(A1:Z10000) 得出错误的 #VALUE!（本测试验证现在结果正确）；
 *   ② 区间内有 live 活对象时（用户刚编辑过），列块直读必须被 live 覆盖。
 * 运行：node test/aggregate-parity.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
  Promise, Intl,
  toast() {},
  document: {
    addEventListener() { }, getElementById() { return { addEventListener() { }, classList: { toggle() { } }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() { }, renderSheetTabs() { }, updateUndoBtns() { }, layout() { }, invalidateGraph() { }, syncFxBar() { }
});
for (const f of ['model.js', 'formula.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'aggregate-parity(vm)' });

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* ---- 旧语义的参考实现（逐字抄自 S6.44 之前的 formula.js） ---- */
function refAsNum(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(String(v).replace(/[￥,，%]/g, ''));
  return isNaN(n) ? null : n;
}
function refToNums(args) {
  const arr = [];
  args.forEach(a => {
    if (a && a.range) { a.values.forEach(v => { const n = refAsNum(v); if (n != null) arr.push(n); }); }
    else { const n = refAsNum(a && a.str !== undefined ? a.str : a); if (n != null) arr.push(n); }
  });
  return arr;
}
function refToArr(args, skipEmpty) {
  const arr = [];
  args.forEach(a => {
    if (a && a.range) { a.values.forEach(v => { if (!skipEmpty || (v !== '' && v != null)) arr.push(v); }); }
    else if (!skipEmpty || (a !== '' && a != null)) arr.push(a && a.str !== undefined ? a.str : a);
  });
  return arr;
}
const REF = {
  SUM: a => refToNums(a).reduce((x, y) => x + y, 0),
  AVERAGE: a => { const n = refToNums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
  AVG: a => { const n = refToNums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0; },
  MAX: a => { const n = refToNums(a); return n.length ? Math.max.apply(null, n) : 0; },
  MIN: a => { const n = refToNums(a); return n.length ? Math.min.apply(null, n) : 0; },
  COUNT: a => refToNums(a).length,
  COUNTA: a => refToArr(a, true).length,
  COUNTBLANK: a => { const all = a[0] && a[0].range ? a[0].values.length : 0; return all - refToArr(a, true).length; },
  PRODUCT: a => refToNums(a).reduce((x, y) => x * y, 1)
};

/* 随机工作簿：数值 / 数字文本 / 普通文本 / 空 / 公式 混合 */
function seed(seedNo) {
  let s = seedNo >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  run('sheets=[mkSheet("S")];curSheet=0;');
  ctx.setGridRows(60);
  for (let r = 0; r < 40; r++) {
    for (let c = 0; c < 5; c++) {
      const t = rnd();
      const o = ctx.ensureCell(r, c);
      o.f = '';
      if (t < 0.30) o.v = Math.round(rnd() * 1000 - 500) / 10;         /* 数值 */
      else if (t < 0.40) o.v = String(Math.round(rnd() * 100));            /* 数字文本 */
      else if (t < 0.50) o.v = '文本' + r + '_' + c;                       /* 普通文本 */
      else if (t < 0.60) o.v = '';                                         /* 空串 */
      else if (t < 0.65) o.v = '1,234.5';                                  /* 带千分位 */
      else if (t < 0.70) o.v = true;                                       /* 布尔 */
      else if (t < 0.80) { o.v = ''; o.f = '=A' + (r + 1); }               /* 公式格 */
      else { o.v = (rnd() * 10) | 0; }
    }
  }
  /* 公式格要先算出来（区间里的公式格参与统计） */
  run('recalcAll();');
  run('CS()._store.compact();');
  return { rnd: rnd };
}

/* 取区间的原始值（参考用的「旧语义」输入） */
function rangeValuesOf(ref) {
  const [a, b] = ref.split(':');
  const c1 = ctx.colIndex(a.match(/^[A-Za-z]+/)[0]), r1 = parseInt(a.match(/[0-9]+/)[0], 10) - 1;
  const c2 = ctx.colIndex(b.match(/^[A-Za-z]+/)[0]), r2 = parseInt(b.match(/[0-9]+/)[0], 10) - 1;
  const vals = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
      const o = ctx.getCell(r, c);
      vals.push(o ? o.v : '');
    }
  }
  return vals;
}

(async () => {
  /* ============ ① 随机工作簿逐函数对拍 ============ */
  {
    const RANGES = ['A1:E40', 'B2:D30', 'A1:A20', 'C5:E25'];
    let mismatches = [];
    for (let batch = 0; batch < 5; batch++) {
      seed(1234 + batch * 77);
      for (const rng of RANGES) {
        const vals = rangeValuesOf(rng);
        for (const fn of Object.keys(REF)) {
          const formula = '=' + fn + '(' + rng + ')';
          let got;
          try { got = run('evalFormula(' + JSON.stringify(formula) + ', [], {r:0,c:0})'); }
          catch (e) { got = 'ERR:' + (e && e.fnErr ? e.fnErr : e.message); }
          const want = REF[fn]([{ range: true, values: vals }]);
          const same = (typeof got === 'number' && typeof want === 'number')
            ? Math.abs(got - want) < 1e-9
            : String(got) === String(want);
          if (!same) mismatches.push({ batch, rng, fn, got, want });
        }
      }
    }
    ok(mismatches.length === 0, '随机工作簿 × 4 个区间 × 9 个聚合函数：新旧语义完全一致',
      mismatches.slice(0, 4));
  }

  /* ============ ② 混合实参（区间 + 标量）也一致 ============ */
  {
    seed(999);
    const vals = rangeValuesOf('A1:E20');
    const cases = [
      ['=SUM(A1:E20, 5)', 'SUM', [{ range: true, values: vals }, 5]],
      ['=AVERAGE(A1:E20, 3)', 'AVERAGE', [{ range: true, values: vals }, 3]],
      ['=MAX(A1:E20, 7)', 'MAX', [{ range: true, values: vals }, 7]],
      ['=MIN(A1:E20, -2)', 'MIN', [{ range: true, values: vals }, -2]],
      ['=COUNT(A1:E20, 1)', 'COUNT', [{ range: true, values: vals }, 1]]
    ];
    let bad2 = [];
    for (const [formula, fn, args] of cases) {
      const got = run('evalFormula(' + JSON.stringify(formula) + ', [], {r:0,c:0})');
      const want = REF[fn](args);
      if (Math.abs(got - want) > 1e-9) bad2.push({ formula, got, want });
    }
    ok(bad2.length === 0, '区间 + 标量的混合实参结果一致', bad2);
  }

  /* ============ ③ 区间内有 live 活对象时，结果仍正确（live 覆盖列块） ============ */
  {
    seed(4242);
    const before = run('evalFormula("=SUM(A1:E40)", [], {r:0,c:0})');
    const oldVal = run('CS()._store.readV(3, 2)');   /* 改之前的值（列块里的） */
    /* 改一格（这格会进 live，列块里的旧值还在） */
    run('ensureCell(3, 2).v = 1000;');
    const liveSize = run('CS()._store.live.size');
    ok(liveSize > 0, '前置条件：确实有 live 活对象', { liveSize });
    const after = run('evalFormula("=SUM(A1:E40)", [], {r:0,c:0})');
    const vals = rangeValuesOf('A1:E40');
    const want = REF.SUM([{ range: true, values: vals }]);
    ok(Math.abs(after - want) < 1e-9, 'live 覆盖生效：区间求和用的是新值', { after, want });
    ok(Math.abs((after - before) - (1000 - oldVal)) < 1e-9,
      'live 改动的增量正确反映在结果里', { before, after });
  }

  /* ============ ④ 大区间 MAX/MIN 不再撞实参上限（旧实现会 RangeError） ============ */
  {
    run('sheets=[mkSheet("S")];curSheet=0;');
    ctx.setGridRows(10050);
    for (let r = 0; r < 10000; r++) {
      for (let c = 0; c < 26; c++) {
        const o = ctx.ensureCell(r, c);
        o.v = (r * 31 + c * 7) % 1000;
        o.f = '';
      }
    }
    run('CS()._store.compact();');
    let maxErr = null, minErr = null;
    try { run('evalFormula("=MAX(A1:Z10000)", [], {r:0,c:0})'); } catch (e) { maxErr = e; }
    try { run('evalFormula("=MIN(A1:Z10000)", [], {r:0,c:0})'); } catch (e) { minErr = e; }
    ok(!maxErr, 'MAX(A1:Z10000)（26 万格）不再抛 RangeError', maxErr && maxErr.message);
    ok(!minErr, 'MIN(A1:Z10000) 不再抛 RangeError', minErr && minErr.message);
    const mx = run('evalFormula("=MAX(A1:Z10000)", [], {r:0,c:0})');
    const mn = run('evalFormula("=MIN(A1:Z10000)", [], {r:0,c:0})');
    ok(mx === 999, 'MAX 结果正确（999）', { mx });
    ok(mn === 0, 'MIN 结果正确（0）', { mn });
  }

  /* ============ ⑤ 融合路径确实被走到（不分配 values 数组） ============ */
  {
    run('sheets=[mkSheet("S")];curSheet=0;');
    ctx.setGridRows(60);
    for (let r = 0; r < 40; r++) for (let c = 0; c < 5; c++) { const o = ctx.ensureCell(r, c); o.v = r + c; o.f = ''; }
    run('CS()._store.compact();');
    const rv = run('(function(){ var s=evalAggName; evalAggName="SUM"; var r=rangeValues("A1:E40",{}); evalAggName=s; return r; })()');
    ok(!!rv.agg, 'SUM 的区间走融合规约（带 agg 摘要）', Object.keys(rv));
    ok(rv.values === undefined, '融合路径不分配 values 数组（省掉大数组与 GC）', typeof rv.values);
    const rv2 = run('rangeValues("A1:E40", {})');
    ok(!!rv2.values && !rv2.agg, '非聚合调用仍返回 values（语义不变）', Object.keys(rv2));
  }

  console.log('\n=== 区间聚合等价性对拍汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
