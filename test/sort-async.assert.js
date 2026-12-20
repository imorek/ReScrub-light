#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/sort-async.assert.js —— S6.10 异步分片排序断言
 * ---------------------------------------------------------------------------
 * 覆盖：结果与同步排序一致、事件循环让出、进度阶段、取消可用、
 *       表头处理、撤销可用、公式格保留并重算。
 * 运行：node test/sort-async.assert.js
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
for (const f of ['model.js', 'formula.js', 'history.js', 'charts.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'sort-async(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
function seed(rows, cols, header) {
  run('sheets=[mkSheet("S")];curSheet=0;');
  ctx.setGridRows(rows + 2);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const o = ctx.ensureCell(r, c);
      o.v = c === 0 ? String((rows - r) * 3 % 97) : ('v' + r + '_' + c);
      o.f = '';
    }
  }
  if (header) { const h = ctx.ensureCell(0, 0); h.v = '键'; h.f = ''; }
  ctx.CS()._store.compact();
}
function readCol(n) {
  const out = [];
  for (let r = 0; r < n; r++) out.push(ctx.CS()._store.readV(r, 0));
  return out;
}

(async () => {
  /* ---- 1. 结果与同步排序一致 ---- */
  {
    seed(200, 3, false);
    const ns = { r1: 0, r2: 199, c1: 0, c2: 2 };
    ctx.doSort(0, false, false, ns);
    const syncOut = readCol(200);
    seed(200, 3, false);
    await ctx.doSortAsync(0, false, false, ns, {});
    const asyncOut = readCol(200);
    ok(JSON.stringify(syncOut) === JSON.stringify(asyncOut), '异步排序结果与同步排序逐格一致',
      { sync: syncOut.slice(0, 5), async: asyncOut.slice(0, 5) });
    const nums = asyncOut.map(Number);
    ok(nums.every((v, i) => i === 0 || nums[i - 1] <= v), '异步排序后首列确实有序', nums.slice(0, 8));
  }

  /* ---- 2. 降序 ---- */
  {
    seed(120, 2, false);
    const ns = { r1: 0, r2: 119, c1: 0, c2: 1 };
    await ctx.doSortAsync(0, true, false, ns, {});
    const nums = readCol(120).map(Number);
    ok(nums.every((v, i) => i === 0 || nums[i - 1] >= v), '异步降序结果正确', nums.slice(0, 8));
  }

  /* ---- 3. 表头行不被参与排序 ---- */
  {
    seed(120, 2, true);
    const ns = { r1: 0, r2: 119, c1: 0, c2: 1 };
    await ctx.doSortAsync(0, false, true, ns, {});
    ok(ctx.CS()._store.readV(0, 0) === '键', '异步排序保留表头行（原位不动）', ctx.CS()._store.readV(0, 0));
    const nums = readCol(120).slice(1).map(Number);
    ok(nums.every((v, i) => i === 0 || nums[i - 1] <= v), '表头以下的数据有序', nums.slice(0, 6));
  }

  /* ---- 4. 事件循环让出 + 同步对照组 ---- */
  {
    seed(4000, 4, false);
    const ns = { r1: 0, r2: 3999, c1: 0, c2: 3 };
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 1);
    await ctx.doSortAsync(0, false, false, ns, {});
    clearInterval(timer);
    ok(ticks > 0, '异步排序期间事件循环得到执行（不再独占主线程）', { ticks });

    seed(4000, 4, false);
    let ticks2 = 0;
    const timer2 = setInterval(() => { ticks2++; }, 1);
    ctx.doSort(0, false, false, ns);
    clearInterval(timer2);
    ok(ticks2 === 0, '对照组：同步排序确实独占事件循环（探针有效）', { ticks2 });
  }

  /* ---- 5. 进度阶段顺序 ---- */
  {
    seed(3000, 3, false);
    const ns = { r1: 0, r2: 2999, c1: 0, c2: 2 };
    const phases = [];
    await ctx.doSortAsync(0, false, false, ns, { onProgress: p => phases.push(p.phase) });
    const firstExtract = phases.indexOf('extract');
    const sorted = phases.indexOf('sorted');
    const firstClear = phases.indexOf('clear');
    const firstWrite = phases.indexOf('write');
    ok(firstExtract === 0, '进度以 extract 阶段开始', phases.slice(0, 3));
    ok(sorted > firstExtract && firstClear > sorted && firstWrite > firstClear,
      '进度阶段顺序正确（extract → sorted → clear → write）', phases);
  }

  /* ---- 6. 取消 ---- */
  {
    seed(3000, 3, false);
    const ns = { r1: 0, r2: 2999, c1: 0, c2: 2 };
    const signal = { aborted: false };
    let calls = 0, rejected = null;
    try {
      await ctx.doSortAsync(0, false, false, ns, {
        signal, rowChunk: 100,
        onProgress: () => { calls++; if (calls >= 2) signal.aborted = true; }
      });
    } catch (e) { rejected = e; }
    ok(rejected !== null && /取消/.test(rejected.message), '取消信号触发拒绝并给出明确消息', rejected && rejected.message);
    /* 取消发生在清空之前，数据仍完好 */
    ok(ctx.CS()._store.readV(0, 0) !== undefined && ctx.CS()._store.readV(0, 0) !== '',
      '取消发生在破坏性阶段之前，原数据仍在', ctx.CS()._store.readV(0, 0));
  }

  /* ---- 7. 撤销可用（pushUndoAsync 集成） ---- */
  {
    seed(200, 2, false);
    const ns = { r1: 0, r2: 199, c1: 0, c2: 1 };
    const before = readCol(200).join(',');
    await ctx.doSortAsync(0, false, false, ns, {});
    const after = readCol(200).join(',');
    ok(before !== after, '排序确实改变了数据');
    ctx.undo();
    const restored = readCol(200).join(',');
    ok(restored === before, '异步排序后可正常撤销回原顺序',
      { before: before.slice(0, 30), restored: restored.slice(0, 30) });
  }

  /* ---- 8. 公式格随行搬移并被重算 ---- */
  {
    run('sheets=[mkSheet("F")];curSheet=0;');
    ctx.setGridRows(50);
    for (let r = 0; r < 50; r++) {
      const a = ctx.ensureCell(r, 0); a.v = String(50 - r); a.f = '';
      const b = ctx.ensureCell(r, 1); b.f = '=A' + (r + 1) + '*2'; b.v = '';
    }
    ctx.CS()._store.compact();
    const ns = { r1: 0, r2: 49, c1: 0, c2: 1 };
    /* 先跑同步排序取基准（公式文本不随行平移，这是既有行为，故以同步结果为准） */
    ctx.doSort(0, false, false, ns);
    const syncVals = [], syncFs = [];
    for (let r = 0; r < 50; r++) { syncVals.push(ctx.CS()._store.readV(r, 1)); syncFs.push(ctx.CS()._store.readF(r, 1)); }
    run('sheets=[mkSheet("F2")];curSheet=0;');
    ctx.setGridRows(50);
    for (let r = 0; r < 50; r++) {
      const a = ctx.ensureCell(r, 0); a.v = String(50 - r); a.f = '';
      const b = ctx.ensureCell(r, 1); b.f = '=A' + (r + 1) + '*2'; b.v = '';
    }
    ctx.CS()._store.compact();
    await ctx.doSortAsync(0, false, false, ns, {});
    const asyncVals = [], asyncFs = [];
    for (let r = 0; r < 50; r++) { asyncVals.push(ctx.CS()._store.readV(r, 1)); asyncFs.push(ctx.CS()._store.readF(r, 1)); }
    ok(JSON.stringify(syncVals) === JSON.stringify(asyncVals) && JSON.stringify(syncFs) === JSON.stringify(asyncFs),
      '异步排序后公式随行搬移且重算结果与同步排序一致', { sync: syncVals.slice(0, 4), async: asyncVals.slice(0, 4) });
    ok(asyncFs.filter(Boolean).length === 50, '异步排序后 50 个公式全部保留', asyncFs.filter(Boolean).length);
  }

  /* ---- 6. 随机工作簿：同步排序与异步排序结果逐格一致 ---- */
  {
    let seed = 20261218;
    const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const COL = n => { let s2 = ''; n = n + 1; while (n > 0) { const r = (n - 1) % 26; s2 = String.fromCharCode(65 + r) + s2; n = Math.floor((n - 1) / 26); } return s2; };
    let same = 0;
    const BATCHES = Number(process.env.RS_DIFF_BATCHES || 30);
    for (let b = 0; b < BATCHES; b++) {
      const sd = 77000 + b * 7919;
      const build = function () {
        seed = sd;
        run('sheets=[mkSheet("S")];curSheet=0;');
        ctx.setGridRows(120);
        for (let r = 0; r < 60; r++) for (let c = 0; c < 4; c++) {
          const k = R();
          if (k < 0.2) continue;
          const o = ctx.ensureCell(r, c); o.f = '';
          const t = R();
          o.v = t < 0.35 ? String((R() * 1000) | 0) : (t < 0.5 ? ('文本' + r + '_' + c) : (t < 0.6 ? '' : 'v' + r + '_' + c));
          if (R() < 0.2) o.f = '=SUM(A1:B' + (r + 1) + ')';
          if (R() < 0.15) o.s = ctx.internStyle({ b: 1 });
          if (R() < 0.12) o.cmt = '注' + r;
        }
        ctx.CS()._store.compact();
        run('CS().sel = { r1: 0, c1: 0, r2: 59, c2: 3 };');
      };
      const dumpState = function () {
        const st = ctx.CS()._store, out = [];
        for (let r = 0; r < 60; r++) for (let c = 0; c < 4; c++) {
          out.push(r + '_' + c + '|' + String(st.readV(r, c)) + '|' + String(st.readF(r, c)) +
            '|' + JSON.stringify(st.readS(r, c)) + '|' + st.readCmt(r, c));
        }
        return out.join('\n');
      };
      const desc = b % 2 === 1;
      const ns = { r1: 0, c1: 0, r2: 59, c2: 3 };
      build(); ctx.doSort(0, desc, false, ns);
      const syncState = dumpState();
      build(); await ctx.doSortAsync(0, desc, false, ns, {});
      const asyncState = dumpState();
      if (syncState === asyncState) same++;
    }
    ok(same === BATCHES, '随机工作簿：' + BATCHES + ' 批上同步排序与异步排序逐格一致（含值/公式/样式/批注）',
      { same: same, batches: BATCHES });
  }

  console.log('\n=== 异步分片排序断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
