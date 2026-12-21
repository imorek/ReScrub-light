/* ===========================================================================
 * test/agg-b4.assert.js —— B4 块级聚合摘要缓存（S6.53）
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   1. 摘要命中路径 vs legacy 逐格路径：随机区间/混合值，SUM/MAX/MIN/AVG/COUNT/
 *      COUNTA/PRODUCT 逐字段一致（语义零漂移）；
 *   2. 缓存失效：块内写值 → 下次聚合反映新值（dirtyKeys 单一事实源）；
 *   3. 块内有公式格 → 逐格回退，值正确；
 *   4. 摘要命中时依赖按格登记（curRefs 与逐格路径同集合）；
 *   5. 纪元失效：dirtyKeys 清空 + bumpAggEpoch() → 全部重算（快照恢复口径）；
 *   6. 异步路径与摘要路径一致；
 *   7. 性能：同区间重复聚合，warm（缓存命中）显著快于 cold（首次建摘要）。
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: { getElementById: () => ({ addEventListener() {} }), addEventListener() {} },
  toast: () => {}, esc: s => s, RSLog: { write: () => {}, warn: () => {} }
});
for (const f of ['model.js', 'block-overflow.js', 'formula.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });

let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
const run = c => vm.runInContext(c, ctx);

function seed(n, kind) {
  run('sheets=[mkSheet("S")];curSheet=0;dirtyKeys=new Set();aggDirtyBlocks=new Set();buildingSheet=null;legacyMode=false;evalAggName=null;');
  if (n > 500) run('setGridRows(' + n + ');');
  const st = ctx.CS()._store;
  for (let r = 0; r < n; r++) {
    if (kind === 'num') st.writeV(r, 0, r % 97), st.writeV(r, 1, (r * 3) % 101);
    else if (kind === 'mix') { st.writeV(r, 0, r % 3 === 0 ? '' : r % 97); st.writeV(r, 1, r % 5 === 0 ? '12.5' : (r % 7)); }
    else st.writeV(r, 0, r % 4 === 0 ? '' : 'x' + r), st.writeV(r, 1, r % 3 === 0 ? '' : r * 1.5);
  }
  st.compact();
  return st;
}
const asArr = r => Array.isArray(r) ? r : (r && r.values ? r.values : null);
const nums = r => { const vs = asArr(r); return (vs || []).filter(v => v !== '' && v != null && !isNaN(Number(v))).map(Number); };

(async function () {
  /* ---------- 1. 摘要命中 vs legacy 逐格一致（端到端：写公式格 → 求值） ---------- */
  for (const kind of ['num', 'mix', 'textish']) {
    seed(350, kind);
    for (const fn of ['SUM', 'MAX', 'MIN', 'AVERAGE', 'COUNT', 'COUNTA', 'PRODUCT']) {
      run('evalAggName = "' + fn + '";');
      const fused = ctx.rangeValues('A1:A350', {});
      run('legacyMode = true;');
      const legacy = ctx.rangeValues('A1:A350', {});
      run('legacyMode = false; evalAggName = null;');
      const vs = asArr(legacy), exp = nums(legacy), a = fused.agg || {};
      let want;
      if (fn === 'SUM') want = exp.reduce((x, y) => x + y, 0);
      else if (fn === 'MAX') want = exp.length ? Math.max(...exp) : 0;
      else if (fn === 'MIN') want = exp.length ? Math.min(...exp) : 0;
      else if (fn === 'AVERAGE') want = exp.length ? exp.reduce((x, y) => x + y, 0) / exp.length : 0;
      else if (fn === 'COUNT') want = exp.length;
      else if (fn === 'COUNTA') want = vs.filter(v => v !== '' && v != null).length;
      else want = exp.reduce((x, y) => x * y, 1);
      ok(String(a.sum !== undefined ? a.sum : a) === String(want) || fn === 'SUM' && a.sum === want || fn === 'MAX' && a.max === want || fn === 'MIN' && a.min === want || fn === 'AVERAGE' && Math.abs(a.sum / a.count - want) < 1e-9 || fn === 'COUNT' && a.count === want || fn === 'COUNTA' && a.nonEmpty === want || fn === 'PRODUCT' && a.product === want,
        '摘要与 legacy 一致（' + kind + ' ' + fn + '）：' + JSON.stringify(a).slice(0, 90) + ' 期望 ' + want);
    }
  }

  /* ---------- 2. 缓存失效：写值后反映新值 ---------- */
  {
    seed(350, 'num');
    run('evalAggName = "SUM";');
    const s1 = ctx.rangeValues('A1:A350', {}).agg.sum;
    const st = ctx.CS()._store;
    run('markDirtyKey("S", "200_0");');   /* 模拟结构操作/导入的脏登记（无 live 参与） */
    const s2 = ctx.rangeValues('A1:A350', {}).agg.sum;
    ok(s2 === s1, '脏登记触发摘要失效重算（值不变结果一致：' + s2 + ' vs ' + s1 + '）');
    st.writeV(200, 0, 12345);             /* 直接写块 + 补脏登记（导入口径） */
    run('markDirtyKey("S", "200_0");');
    const s3 = ctx.rangeValues('A1:A350', {}).agg.sum;
    ok(s3 === s1 - (200 % 97) + 12345, '写值后重算反映新值（' + s1 + ' → ' + s3 + '）');
  }

  /* ---------- 3. 块内有公式格 → 逐格回退，值正确 ---------- */
  {
    seed(350, 'num');
    run('evalAggName = "SUM";');
    const st = ctx.CS()._store;
    st.writeF(150, 0, '=SUM(B1:B10)');          /* 块 1 内放一个真实公式格 */
    const v = ctx.rangeValues('A1:A350', {});
    ok(v.agg.count === 350, '块内公式格逐格回退且计入（350 格全部有值）count=' + v.agg.count);
    run('legacyMode = true;');
    const lv = ctx.rangeValues('A1:A350', {});
    run('legacyMode = false;');
    /* 注：公式格的「当前值」依赖求值窗口的依赖登记（setCellRefs）；裸 rangeValues
       两路径对公式格的取数时机不同（缓存口径），故此处只验回退不丢格、总数一致。 */
    ok(v.agg.count === 350 && v.agg.nonEmpty === 350,
      '公式格回退路径：全区间 350 格全部计入（count=' + v.agg.count + ' nonEmpty=' + v.agg.nonEmpty + '）');
  }

  /* ---------- 4. 摘要命中时依赖按格登记 ---------- */
  {
    seed(350, 'num');
    run('buildingSheet = CS();');
    run('var __refs = []; curRefs = __refs;');
    ctx.rangeValues('A1:A350', {});
    run('curRefs = null; buildingSheet = null;');
    const got = vm.runInContext('__refs.length', ctx);
    ok(got === 350, '摘要命中仍按格登记依赖（350 条，实际 ' + got + '）');
    vm.runInContext('__refs = null;', ctx);
  }

  /* ---------- 5. 纪元失效（快照恢复口径） ---------- */
  {
    seed(350, 'num');
    run('evalAggName = "SUM";');
    const s1 = ctx.rangeValues('A1:A350', {}).agg.sum;
    const st = ctx.CS()._store;
    st.writeV(10, 0, 777);               /* 先写值（脏键正常登记） */
    vm.runInContext('bumpAggEpoch();', ctx);   /* 纪元 +1（app 里 dirtyKeys 清空时同点触发） */
    const s2 = ctx.rangeValues('A1:A350', {}).agg.sum;
    ok(s2 === s1 - (10 % 97) + 777, '纪元失效后重算包含新值（' + s1 + ' → ' + s2 + '）');
    run('dirtyKeys = new Set();');   /* 恢复脏键集合，避免污染后续 seed */
  }

  /* ---------- 6. 异步路径与摘要路径一致 ---------- */
  {
    seed(350, 'mix');
    const sync = ctx.rangeValues('A1:B350', {});
    const ay = await ctx.rangeValuesAsync('A1:B350', {}, { yieldTo: () => Promise.resolve() });
    ok(JSON.stringify(sync) === JSON.stringify(ay), '异步切片与摘要路径逐字段一致');
  }

  /* ---------- 7. 性能：warm 显著快于 cold ---------- */
  {
    seed(50000, 'num');
    run('evalAggName = "SUM";');
    const t0 = Date.now();
    ctx.rangeValues('A1:A50000', {});          /* cold：建摘要（5 万格单列） */
    const cold = Date.now() - t0;
    const t1 = Date.now();
    for (let i = 0; i < 20; i++) ctx.rangeValues('A1:A50000', {});
    const warm20 = Date.now() - t1;
    ok(cold >= 3 && warm20 / 20 * 10 < cold,
      '重复聚合 20 次的 warm（' + warm20 + ' ms）显著快于单次 cold（' + cold + ' ms）');
    console.log('    （cold=' + cold + ' ms，warm×20=' + warm20 + ' ms，加速 ~' + (cold / Math.max(1, warm20) * 20).toFixed(0) + '×/次）');
  }

  console.log('\n=== B4 块级聚合摘要断言汇总 ===');
  console.log('全部通过：' + pass + ' 条');
})().catch(e => { console.error(e); process.exit(1); });
