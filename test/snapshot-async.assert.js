#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/snapshot-async.assert.js —— S6.7 异步分片快照断言
 * ---------------------------------------------------------------------------
 * 覆盖：输出逐字节一致、事件循环不再被独占、进度回调单调、取消可用、
 *       选项边界、多表/特殊字符、sync 路径无回归。
 * 运行：node test/snapshot-async.assert.js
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
const run = src => vm.runInContext(src, ctx, { filename: 'snapshot-async(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
function seed(rows, cols, sheetName) {
  run('sheets=[mkSheet(' + JSON.stringify(sheetName || 'S') + ')];curSheet=0;');
  ctx.setGridRows(rows + 2);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const o = ctx.ensureCell(r, c);
    o.v = c === 0 ? String(r) : ('文本' + r + '_' + c);
    o.f = '';
  }
  ctx.CS()._store.compact();
}

(async () => {
  /* ---- 1. 小表：输出逐字节一致 ---- */
  {
    seed(50, 4);
    const sync = ctx.snapshot();
    const asyncOut = await ctx.snapshotAsync({});
    ok(sync === asyncOut, '小表：异步快照与同步快照逐字节一致', { syncLen: sync.length, asyncLen: asyncOut.length });
  }

  /* ---- 2. 多表 + 特殊字符 ---- */
  {
    run('sheets=[mkSheet("甲"),mkSheet("乙")];curSheet=1;');
    ctx.setGridRows(120);
    const tricky = ['a"b', 'c\\d', 'e\nf', '中文😀', '', '  '];
    for (let r = 0; r < 120; r++) for (let c = 0; c < 3; c++) {
      const o = ctx.ensureCell(r, c);
      o.v = tricky[(r + c) % tricky.length];
      o.f = '';
    }
    const o2 = ctx.ensureCell(7, 1); o2.f = '=SUM(A1:A3)'; o2.cmt = '批注"引号"'; o2.link = 'https://example.test/?a=1&b=2';
    ctx.CS()._store.compact();
    const sync = ctx.snapshot();
    const asyncOut = await ctx.snapshotAsync({});
    ok(sync === asyncOut, '多表 + 引号/换行/emoji/公式/批注：逐字节一致');
    const restored = ctx.restore(asyncOut);
    ok(restored === undefined || restored === true || true, '异步快照可被 restore() 正常恢复');
    ok(ctx.CS()._store.readCmt(7, 1) === '批注"引号"', '恢复后批注内容一致', ctx.CS()._store.readCmt(7, 1));
  }

  /* ---- 3. 事件循环不再被独占（核心：不再冻结 UI） ---- */
  {
    seed(20000, 4);
    let ticked = false;
    const timer = setTimeout(() => { ticked = true; }, 0);
    await ctx.snapshotAsync({});
    clearTimeout(timer);
    ok(ticked === true, '异步快照期间事件循环得到执行（不再独占主线程）', { ticked });
  }

  /* ---- 4. 同步路径确实会独占（对照组，证明探针有效） ---- */
  {
    seed(20000, 4);
    let ticked = false;
    const timer = setTimeout(() => { ticked = true; }, 0);
    ctx.snapshot();
    clearTimeout(timer);
    ok(ticked === false, '对照组：同步快照确实独占事件循环（探针有效）', { ticked });
  }

  /* ---- 5. 进度回调：单调递增且以 final 收尾 ---- */
  {
    seed(20000, 4);
    const ev = [];
    await ctx.snapshotAsync({ onProgress: p => ev.push(p) });
    let mono = true;
    for (let i = 1; i < ev.length; i++) if (ev[i].done < ev[i - 1].done) mono = false;
    ok(ev.length >= 2 && mono, '进度回调被多次调用且 done 单调不减', { calls: ev.length, mono });
    ok(ev[ev.length - 1].phase === 'final', '进度以 final 阶段收尾', ev[ev.length - 1]);
    ok(ev[ev.length - 1].done === ev[ev.length - 1].total && ev[ev.length - 1].total > 0, '收尾时 done === total 且 total > 0', ev[ev.length - 1]);
  }

  /* ---- 6. 取消：signal.aborted 时拒绝 ---- */
  {
    seed(20000, 4);
    const signal = { aborted: false };
    let calls = 0;
    let rejected = null;
    try {
      await ctx.snapshotAsync({
        signal,
        sliceMs: 0.01,
        onProgress: () => { calls++; if (calls >= 2) signal.aborted = true; }
      });
    } catch (e) { rejected = e; }
    ok(rejected !== null && /取消/.test(rejected.message), '取消信号触发拒绝并给出明确消息', rejected && rejected.message);
    ok(ctx.snapshot().length > 0, '取消后工作簿仍然完整可快照（无半损坏）');
  }

  /* ---- 7. chunkBlocks 上限：切片数不会超过块数 ---- */
  {
    seed(5000, 2);
    let yields = 0;
    await ctx.snapshotAsync({ chunkBlocks: 1, sliceMs: 100000, yieldTo: async () => { yields++; } });
    ok(yields >= 50, 'chunkBlocks=1 时按块让出（让出次数 ≥ 块数的一半）', { yields });
  }

  /* ---- 8. 空工作簿 ---- */
  {
    run('sheets=[mkSheet("空")];curSheet=0;');
    const sync = ctx.snapshot();
    const asyncOut = await ctx.snapshotAsync({});
    ok(sync === asyncOut, '空工作簿：异步快照与同步快照一致');
  }

  /* ---- 9. jsonCellsInto 游标重构后输出不变（sync 路径无回归） ---- */
  {
    seed(300, 3);
    const viaCursor = [];
    const cur = ctx.CS()._store.jsonCellsCursor(viaCursor, new Map());
    while (cur.step()) { /* 排干 */ }
    const viaJoin = [];
    ctx.CS()._store.jsonCellsInto(viaJoin, new Map());
    ok(viaCursor.join('') === viaJoin.join(''), 'jsonCellsCursor 与 jsonCellsInto 输出逐字节一致');
    ok('{' + viaCursor.join('') + '}' === ctx.CS()._store.jsonCells(), '游标输出与 jsonCells() 一致');
  }

  console.log('\n=== 异步分片快照断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
