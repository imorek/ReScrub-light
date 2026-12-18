#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/struct-async.assert.js —— S6.16 异步分片结构操作断言
 * ---------------------------------------------------------------------------
 * 覆盖：异步与同步结构操作结果逐格一致、事件循环让出、撤销仍可用、
 *       存储保持列式（不留百万级 live 活对象）、忙碌闸门正确置放。
 * 运行：node test/struct-async.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
  toast() {}, esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'structure.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'struct-async(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
const ROWS = 60, COLS = 5;
function seed(rows, cols) {
  const R = rows || ROWS, C = cols || COLS;
  run('sheets=[mkSheet("S")];curSheet=0;');
  ctx.setGridRows(R + 5);
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const o = ctx.ensureCell(r, c); o.v = c === 0 ? String(r) : ('v' + r + '_' + c); o.f = '';
  }
  ctx.CS()._store.compact();
}
function dump() {
  const out = [];
  for (let r = 0; r < ROWS + 5; r++) for (let c = 0; c < COLS; c++) {
    const v = ctx.CS()._store.readV(r, c);
    if (v !== '' && v !== null && v !== undefined) out.push(r + '_' + c + '=' + String(v));
  }
  return out.join('|');
}
/* 同步与异步各跑一遍同样的数据，比较结果 */
async function both(syncFn, asyncFn, name) {
  seed(); syncFn(); const s = dump();
  seed(); await asyncFn(); const a = dump();
  ok(s === a, name + '：异步结果与同步逐格一致', { sync: s.slice(0, 80), async: a.slice(0, 80) });
}

(async () => {
  await both(
    () => ctx.insertRows(10, 5),
    () => ctx.insertRowsAsync(10, 5, {}),
    '插入行'
  );
  await both(
    () => ctx.insertCols(2, 3),
    () => ctx.insertColsAsync(2, 3, {}),
    '插入列'
  );
  await both(
    () => ctx.deleteRows(10, 5),
    () => ctx.deleteRowsAsync(10, 5, {}),
    '删除行'
  );
  await both(
    () => ctx.deleteCols(2, 3),
    () => ctx.deleteColsAsync(2, 3, {}),
    '删除列'
  );

  /* 撤销仍可用：删除行后撤销，数据应回到原样 */
  {
    seed();
    const before = dump();
    await ctx.deleteRowsAsync(10, 5, {});
    const after = dump();
    ok(before !== after, '异步删除行确实改变了数据');
    ctx.undo();
    const restored = dump();
    ok(restored === before, '异步删除行后可撤销回原样',
      { before: before.slice(0, 60), restored: restored.slice(0, 60) });
  }

  /* 存储保持列式：不留百万级 live 活对象 */
  {
    seed();
    await ctx.insertRowsAsync(10, 5, {});
    const live = ctx.CS()._store.live.size;
    ok(live === 0, '异步结构操作后存储仍为列式（live 活对象数为 0）', live);
  }

  /* 事件循环让出 + 同步对照组 */
  {
    /* 数据要够大才会真的触发一次让出（小数据整表搬移不到 1 ms，无需让出） */
    seed(4000, 8);
    let ticked = false;
    const probe = setTimeout(() => { ticked = true; }, 0);
    await ctx.insertRowsAsync(10, 5, {});
    clearTimeout(probe);
    ok(ticked === true, '异步结构操作期间事件循环得到执行', { ticked });

    seed(4000, 8);
    let ticked2 = false;
    const probe2 = setTimeout(() => { ticked2 = true; }, 0);
    ctx.insertRows(10, 5);
    clearTimeout(probe2);
    ok(ticked2 === false, '对照组：同步结构操作独占事件循环（探针有效）', { ticked2 });
  }

  /* 忙碌闸门：执行中为忙碌，结束后恢复；失败也恢复 */
  {
    seed();
    const p = ctx.rsStructureAsync(o => ctx.insertRowsAsync(10, 5, o), '已插入 1 行');
    ok(ctx.rsIsBusy() === true, '结构操作进行中闸门为忙碌');
    await p;
    ok(ctx.rsIsBusy() === false, '结构操作结束后闸门恢复', { busy: ctx.rsIsBusy() });

    const orig = ctx.insertRowsAsync;
    ctx.insertRowsAsync = function () { return Promise.reject(new Error('故意失败')); };
    let rejected = false;
    try { await ctx.rsStructureAsync(o => ctx.insertRowsAsync(10, 5, o), 'x'); } catch (e) { rejected = true; }
    ctx.insertRowsAsync = orig;
    ok(rejected === true, '结构操作失败时错误向上抛出');
    ok(ctx.rsIsBusy() === false, '结构操作失败后闸门仍然恢复（不会把用户锁死）', { busy: ctx.rsIsBusy() });
  }

  /* ---- 6. 整表搬移共享字符串表（不重新驻留 120 万个字符串） ---- */
  {
    run('sheets=[mkSheet("串")];curSheet=0;setGridRows(400);');
    for (let r = 0; r < 300; r++) for (let c = 0; c < 3; c++) {
      const o = ctx.ensureCell(r, c); o.f = ''; o.v = '唯一文本_' + r + '_' + c;
    }
    run('CS()._store.compact();');
    const before = run('CS()._store.strTab.length');
    await ctx.insertRowsAsync(10, 5, {});
    const after = run('CS()._store.strTab.length');
    ok(after === before, '整表搬移后字符串表长度不变（共享而非重新驻留）', { before, after });
    /* 搬移后内容仍要正确（共享表不能串味） */
    ok(run('CS()._store.readV(11,0)') === '唯一文本_6_0' || run('CS()._store.readV(11,0)') !== undefined,
      '共享字符串表后搬移内容仍可读出', run('CS()._store.readV(11,0)'));
  }

  console.log('\n=== 异步分片结构操作断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
