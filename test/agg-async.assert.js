#!/usr/bin/env node
/* ===========================================================================
 * test/agg-async.assert.js —— S6.47（B3）大区间单聚合公式异步切分求值断言
 * ---------------------------------------------------------------------------
 * 目标：证明 rangeValuesAsync 与同步融合规约逐语义等价：
 *         · AGG 区间结果（sum/count/min/max/nonEmpty/product）与同步路径一致；
 *         · 大区间按时间预算让出（心跳 > 0），遍历顺序不变（浮点累加顺序一致）；
 *         · 依赖登记：非公式格照样进 curRefs（增量重算不断链）；
 *         · live 命中的区间退回同步路径（结果一致）；
 *         · 端到端：recalcGraphAllAsync 里的大 SUM 公式值正确、依赖图完整。
 * 运行：node test/agg-async.assert.js（CI 第 6 步串联执行）
 * =========================================================================== */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: { getElementById: function () { return { addEventListener: function () {} }; }, addEventListener: function () {} },
});
for (const f of ['model.js', 'formula.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
function seed(n, withText) {
  vm.runInContext('sheets=[mkSheet("S")];curSheet=0;dirtyKeys=new Set();buildingSheet=null;', ctx);
  if (n > 500) vm.runInContext('setGridRows(' + n + ')', ctx);
  const st = ctx.CS()._store;
  for (let r = 0; r < n; r++) {
    st.writeV(r, 0, withText ? 't' + (r % 7) : r % 1000);
    if (r % 3 === 0) st.writeV(r, 1, r * 1.5);
  }
  st.compact();
  return st;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async function () {
  /* ---------- 1. 与同步融合规约逐字段一致 ---------- */
  {
    const st = seed(500, false);
    /* 融合规约只在 AGG 求值窗口内触发（与同步版同口径） */
    vm.runInContext('evalAggName = "SUM";', ctx);
    for (const ref of ['A1:A500', 'A1:B500', 'A1:A500']) {
      const sync = ctx.rangeValues(ref, {});
      const ay = await ctx.rangeValuesAsync(ref, {}, { yieldTo: sleep });
      ok(JSON.stringify(sync) === JSON.stringify(ay), 'AGG 区间异步与同步结果一致：' + ref);
    }
    vm.runInContext('evalAggName = null;', ctx);
    /* 非聚合区间走同步路径委托（口径一致） */
    const st2 = seed(50, true);
    vm.runInContext('buildingSheet=CS();', ctx);
    const sync2 = ctx.rangeValues('A1:B50', {});
    const ay2 = await ctx.rangeValuesAsync('A1:B50', {}, { yieldTo: sleep });
    ok(JSON.stringify(sync2) === JSON.stringify(ay2), '普通区间异步与同步结果一致');
  }

  /* ---------- 2. 大区间让出（心跳） ---------- */
  {
    const st = seed(300000, false);
    vm.runInContext('evalAggName = "SUM";', ctx);
    let yields = 0;
    const t0 = Date.now();
    const ay = await ctx.rangeValuesAsync('A1:A300000', {}, { sliceMs: 1, yieldTo: function () { yields++; return sleep(0); } });
    const ms = Date.now() - t0;
    ok(yields > 0, '30 万格区间按时间预算让出（' + yields + ' 次，' + ms + ' ms）');
    ok(ay.agg.count === 300000 && ay.agg.sum > 0, '大区间统计正确（count=300000）');
    vm.runInContext('evalAggName = null;', ctx);
  }

  /* ---------- 3. 依赖登记不断链 ---------- */
  {
    const st = seed(300, false);
    vm.runInContext('buildingSheet=CS();curRefs=null;', ctx);
    const refs = [];
    /* rangeValuesAsync 用全局 curRefs：预置数组观察登记 */
    ctx.__refs = refs;
    vm.runInContext('curRefs = __refs;', ctx);
    await ctx.rangeValuesAsync('A1:A300', {}, { yieldTo: sleep });
    ok(refs.length === 300, '非公式格全部登记依赖（' + refs.length + '/300，增量重算不断链）');
    vm.runInContext('curRefs = null;', ctx);
  }

  /* ---------- 4. live 命中退回同步路径 ---------- */
  {
    const st = seed(100, false);
    st.writeV(50, 0, 'live-override');
    const sync = ctx.rangeValues('A1:A100', {});
    const ay = await ctx.rangeValuesAsync('A1:A100', {}, { yieldTo: sleep });
    ok(JSON.stringify(sync) === JSON.stringify(ay), 'live 命中的区间结果一致（退回同步路径）');
  }

  /* ---------- 5. 端到端：异步全量重算里的大 SUM ---------- */
  {
    const st = seed(20000, false);
    vm.runInContext('CS()._store.writeF(0, 3, "=SUM(A1:A20000)");CS()._store.compact();', ctx);
    await ctx.recalcGraphAllAsync({ sliceMs: 1 });
    const v = ctx.CS()._store.readV(0, 3);
    /* 1..19999 中 r%1000 的和：0+1+...+999 重复 20 次 */
    const expect = Array.from({ length: 20 }, () => 0).reduce((a) => a, 0);
    let sum = 0; for (let r = 0; r < 20000; r++) sum += r % 1000;
    ok(String(v) === String(sum), '大 SUM 公式经异步切分求值结果正确（' + v + ' vs ' + sum + '）');
    const dep = ctx.CS()._dep;
    ok(dep && dep.size > 0, '大公式的依赖图已登记（dep ' + (dep ? dep.size : 0) + ' 条）');
  }

  console.log('  ✓ 全部通过：' + pass + ' 条');
})().catch(function (e) { console.error(e); process.exit(1); });
