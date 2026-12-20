#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/async-snapshot-differential.assert.js —— 异步快照与同步快照的随机对拍
 * ---------------------------------------------------------------------------
 * 背景：S6.7 / S6.12 给 v1 / v2 两种快照都加了异步分片版本，
 *       但此前只用**固定数据集**比过字节是否一致。
 *       快照的真实用户价值是「能原样恢复」，所以本测试更看重**往返**：
 *       随机工作簿 → 异步快照 → restore → 每个格的内容（含样式/批注/链接/
 *       存在性）必须与原始逐格一致。
 *       固定种子保证可复现；多批次覆盖更多随机组合。
 * 运行：node test/async-snapshot-differential.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast() {}, esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'snapshot-v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'async-snapshot-differential(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const ROWS = 30, COLS = 5;
let seed = 1;
const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

/* 造随机工作簿：两张表，覆盖各类字段与特殊字符 */
function buildRandom() {
  run(`sheets=[mkSheet("甲"),mkSheet("乙")];curSheet=0;setGridRows(${ROWS + 5});`);
  const tricky = ['a"b', 'c\\d', 'e\nf', '中文😀', '', '  ', 'tab\there'];
  for (let si = 0; si < 2; si++) {
    run('curSheet=' + si + ';');
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const k = R();
      if (k < 0.18) continue;                       // 不存在的格
      const o = ctx.ensureCell(r, c); o.f = '';
      const t = (R() * tricky.length) | 0;
      o.v = (R() < 0.3) ? String((R() * 1000) | 0) : tricky[t];
      if (R() < 0.22) o.f = '=SUM(A1:B' + (r + 1) + ')';
      if (R() < 0.18) o.s = ctx.internStyle({ b: 1, bg: '#ff0', sz: 12 });
      if (R() < 0.12) o.cmt = '批注"引号"';
      if (R() < 0.10) o.err = '#N/A';
      if (R() < 0.10) o.link = 'https://x.test/?a=1&b=2';
    }
    run('CS()._store.compact();');
  }
}
/* 抓取整簿每个格的完整内容（含存在性） */
function dumpAll() {
  const out = [];
  const n = run('sheets.length');
  for (let si = 0; si < n; si++) {
    run('curSheet=' + si + ';');
    const st = ctx.CS()._store;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const exists = st.existsRC(r, c);
      if (!exists) { out.push(si + ':' + r + '_' + c + '|ABSENT'); continue; }
      out.push(si + ':' + r + '_' + c + '|' + String(st.readV(r, c)) + '|' + String(st.readF(r, c)) +
        '|' + JSON.stringify(st.readS(r, c)) + '|' + st.readCmt(r, c) + '|' + String(st.readErr(r, c)) +
        '|' + st.readLink(r, c));
    }
  }
  return out.join('\n');
}

(async () => {
  const BATCHES = Number(process.env.RS_DIFF_BATCHES || 30);
  let byteSameV1 = 0, byteSameV2 = 0, roundTripV1 = 0, roundTripV2 = 0;
  for (let b = 0; b < BATCHES; b++) {
    seed = 1000 + b * 7919;

    /* v1：同步 vs 异步字节一致 + 往返一致 */
    buildRandom();
    const syncV1 = run('snapshot()');
    const asyncV1 = await ctx.snapshotAsync({});
    if (syncV1 === asyncV1) byteSameV1++;
    const original = dumpAll();
    run('restore(' + JSON.stringify(asyncV1) + ');');
    if (dumpAll() === original) roundTripV1++;

    /* v2：同上（注意：原始状态必须在**同一批**工作簿上取，不能中途重建） */
    buildRandom();
    const original2 = dumpAll();
    const syncV2 = run('snapshotCompact()');
    const asyncV2 = await ctx.snapshotCompactAsync({});
    if (syncV2 === asyncV2) byteSameV2++;
    run('restore(' + JSON.stringify(asyncV2) + ');');
    if (dumpAll() === original2) roundTripV2++;
  }

  ok(byteSameV1 === BATCHES, 'v1 快照：' + BATCHES + ' 批随机工作簿上同步与异步逐字节一致',
    { same: byteSameV1, batches: BATCHES });
  ok(roundTripV1 === BATCHES, 'v1 快照：异步快照 restore 后每个格的内容与原始一致（含样式/批注/链接/存在性）',
    { same: roundTripV1, batches: BATCHES });
  ok(byteSameV2 === BATCHES, 'v2 快照：' + BATCHES + ' 批随机工作簿上同步与异步逐字节一致',
    { same: byteSameV2, batches: BATCHES });
  ok(roundTripV2 === BATCHES, 'v2 快照：异步快照 restore 后每个格的内容与原始一致（含样式/批注/链接/存在性）',
    { same: roundTripV2, batches: BATCHES });

  /* 自检：随机工作簿确实有各种字段（否则「都等于空」也会通过往返断言） */
  {
    seed = 1000;
    buildRandom();
    const d = dumpAll();
    ok(d.indexOf('ABSENT') >= 0, '（自检）随机工作簿里存在「不存在的格」');
    ok(/"b":1|bg/.test(d) || d.indexOf('"bg"') >= 0, '（自检）随机工作簿里存在带样式的格');
    ok(d.indexOf('批注') >= 0, '（自检）随机工作簿里存在带批注的格');
    ok(d.indexOf('https://x.test') >= 0, '（自检）随机工作簿里存在带链接的格');
    ok(d.indexOf('#N/A') >= 0, '（自检）随机工作簿里存在错误码');
  }

  console.log('\n=== 异步/同步快照随机对拍断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
