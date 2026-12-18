#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/live-bloat.bench.js —— 「live 活对象膨胀」累计效果的基准
 * ---------------------------------------------------------------------------
 * 背景：S6.17～S6.23 把全表/选区级操作从「逐格物化」改成了「不物化遍历 + 存储层写入」。
 *        本基准把这条主线的效果做成**可重复的产物**：对每类操作测量
 *          · 耗时
 *          · 操作后 live 活对象数（存储是否仍是列式）
 *          · 堆增量
 *        并与「旧口径」逐项对照（同一进程内复刻旧写法做对拍）。
 * 用法：node --expose-gc test/live-bloat.bench.js
 * 说明：本基准测的是**同一台机器上的相对效果**，不是绝对性能承诺；
 *       绝对数字随机器与数据集变化，结论只看「相对倍数」与「live 数」。
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');

function makeCtx() {
  const ctx = vm.createContext({
    console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
    Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
    toast() {}, esc(s) { return String(s == null ? '' : s); }, navigator: { clipboard: null },
    document: {
      addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
      querySelectorAll() { return []; }, querySelector() { return null; }
    },
    renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
  });
  for (const f of ['model.js', 'formula.js', 'history.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}
const ROWS = Number(process.env.RS_BENCH_ROWS || 30000);
const COLS = Number(process.env.RS_BENCH_COLS || 4);
const mb = n => Math.round(n / 1048576 * 10) / 10;

function seed(ctx) {
  vm.runInContext("sheets=[mkSheet('S')];curSheet=0;", ctx);
  ctx.setGridRows(ROWS + 5);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const o = ctx.ensureCell(r, c); o.f = '';
    o.v = '值' + r + '_' + c;
    if (r % 7 === 0) o.cmt = '注';
    if (r % 11 === 0) o.link = 'https://x.test/';
    if (r % 13 === 0) o.f = '=A' + (r + 1);
  }
  ctx.CS()._store.compact();
  vm.runInContext('CS().sel = { r1: 0, c1: 0, r2: ' + (ROWS - 1) + ', c2: ' + (COLS - 1) + ' };', ctx);
}
function liveOf(ctx) { return ctx.CS()._store.live.size; }
function heapOf() { if (global.gc) global.gc(); return process.memoryUsage().heapUsed; }

/* 每一项：old = 复刻旧写法，now = 现实现 */
const cases = [
  {
    name: '选区级只读扫描（清超链接前的筛选）',
    old(ctx, ns) {
      let n = 0;
      for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
        const ct = ctx.getCell(r, c);
        if (ct && ct.link) n++;
      }
      return n;
    },
    now(ctx, ns) {
      let n = 0;
      ctx.CS()._store.eachInRange(ns.r1, ns.c1, ns.r2, ns.c2, function (r, c, ct) { if (ct.link) n++; });
      return n;
    }
  },
  {
    name: '选区级格式套用',
    old(ctx, ns) {
      for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
        const ct = ctx.ensureCell(r, c);
        ct.s = ctx.internStyle(Object.assign({}, ct.s || {}, { b: 1 }));
      }
    },
    now(ctx, ns) {
      ctx.applyFormat({ b: 1 });
    }
  },
  {
    name: '选区级清除内容',
    old(ctx, ns) {
      for (let r = ns.r1; r <= ns.r2; r++) for (let c = ns.c1; c <= ns.c2; c++) {
        const ct = ctx.getCell(r, c);
        if (!ct) continue;
        ct.v = ''; ct.f = ''; ct.err = null;
      }
      recalcAll();   /* 真实 clearSel() 末尾会重算，复刻时必须一并带上 */
    },
    now(ctx, ns) {
      ctx.clearSel('content');
    }
  },
  {
    name: '整表键枚举（Object.keys(cells)）',
    old(ctx) { return Object.keys(ctx.CS().cells).length; },
    now(ctx) { return ctx.CS()._store.countCells(); }
  }
];

(async () => {
  const results = [];
  for (const cs of cases) {
    const row = { name: cs.name };
    for (const variant of ['old', 'now']) {
      const ctx = makeCtx();
      seed(ctx);
      const ns = { r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 };
      const h0 = heapOf();
      const t = Date.now();
      let result = null;
      try { result = cs[variant](ctx, ns); } catch (e) { result = 'ERR:' + e.message; }
      const ms = Date.now() - t;
      const h1 = heapOf();
      row[variant] = {
        ms: ms,
        live: liveOf(ctx),
        heapDeltaMB: mb(h1 - h0),
        result: typeof result === 'number' ? result : null
      };
    }
    row.liveRatio = row.old.live ? Math.round(row.now.live / row.old.live * 100) : null;
    row.timeRatio = row.old.ms ? +(row.now.ms / row.old.ms).toFixed(2) : null;
    row.sameResult = row.old.result === null || row.old.result === row.now.result;
    results.push(row);
  }
  console.log(JSON.stringify({
    workload: { rows: ROWS, cols: COLS, cells: ROWS * COLS },
    note: '本机相对对照；old = 复刻改造前写法，now = 现实现。live 为操作后残留的活对象数。',
    results: results
  }, null, 2));
})();
