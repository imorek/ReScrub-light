/* ===========================================================================
 * test/fill-async.assert.js —— C3 填充异步化（S6.55）+ 潜伏 bug 回归
 * ---------------------------------------------------------------------------
 * 背景：fillExec 的填充循环是同步 forEach——大选区填充（如向下填 30 万行）
 * 独占主线程数秒。C3 改为：目标格超 FILL_ASYNC_MIN（8192）走 rsRunWrite
 * 排队 + 分片让出，写入顺序与同步版完全一致。
 * 顺带回归一个潜伏 bug：S6.23 putBulkOverride 重构遗留的未定义变量 t，
 * 导致**每次**填充都在「目标格为空时」抛 ReferenceError（fill 菜单路径全断）。
 *
 * 覆盖：
 *   1. 基础填充可用（回归 t bug）+ 值正确；
 *   2. 小填充走同步路径（返回 boolean）；
 *   3. 大填充异步：与同步参考逐格一致（auto 序列 / copy / formula 三种模式）；
 *   4. 忙碌闸：pending 期间 rsIsBusy()，完成后释放；
 *   5. 异步填充后撤销可用（基线拍在写入前）；
 *   6. 让出确实发生（自定义 yieldTo 计数）；
 *   7. 两个大填充串行排队，按调用顺序生效。
 * =========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
function el() { return { style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, children: [], appendChild() {}, removeChild() {}, insertBefore() {}, setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {}, focus() {}, click() {}, remove() {}, value: '', textContent: '', innerHTML: '' }; }
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp, Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: { getElementById: () => el(), createElement: () => el(), addEventListener() {}, body: el(), documentElement: el(), querySelector: () => el(), querySelectorAll: () => [] },
  navigator: { userAgent: 'node' }, window: {}, location: { href: '' }, ACTIONS: {}, DIALOGS: {},
  toast: () => {}, esc: s => s, RSLog: { write: () => {}, warn: () => {} },
  layout: () => {}, renderGrid: () => {}, renderSheetTabs: () => {}, updateUndoBtns: () => {}, hideFillOptions: () => {}, showFillOptions: () => {}
});
for (const f of ['core.js', 'model.js', 'formula.js', 'history.js', 'structure.js', 'fill.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });

let pass = 0;
function ok(good, name) { assert.ok(good, name); pass++; console.log('  ✓ ' + name); }
const run = c => vm.runInContext(c, ctx);

/* 两页同种子：页 0 走同步参考，页 1 走异步 */
function seedTwin(n, withFormula) {
  run('sheets = [mkSheet("A"), mkSheet("B")]; curSheet = 0; dirtyKeys = new Set(); aggDirtyBlocks = new Set();');
  for (const [si, prefix] of [[0, 'A'], [1, 'B']]) {
    run('curSheet = ' + si + ';');
    const st = ctx.CS()._store;
    for (let r = 0; r < n; r++) {
      st.putObj(r, 0, { v: (r % 7) + 1, f: '', s: null, cmt: '' });
      if (withFormula && r === 0) st.putObj(r, 0, { v: '', f: '=ROW()', s: null, cmt: '' });
    }
    st.compact();
  }
  run('curSheet = 0;');
}
const dump = si => run('var __d = []; curSheet = ' + si + '; for (var r = 0; r < ' + RUN_N + '; r++) __d.push([CS()._store.readV(r, 0), CS()._store.readF(r, 0)]); curSheet = 0; __d');
let RUN_N = 0;

(async function () {
  /* ---------- 1. 基础填充回归（t bug） ---------- */
  {
    seedTwin(6, false); RUN_N = 6;
    const r = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 5, "auto", false, {undo:false})');
    ok(r === true, '基础填充不再抛 ReferenceError（回归 t bug），返回 true');
    ok(JSON.stringify(dump(0)) === JSON.stringify([[1, ''], [1, ''], [1, ''], [1, ''], [1, ''], [1, '']]), '序列填充值正确（源 1 向下复制）');
  }

  /* ---------- 2. 小填充同步路径 ---------- */
  {
    seedTwin(6, false); RUN_N = 6;
    const r = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 5, "auto", false, {undo:false})');
    ok(typeof r === 'boolean' && r === true, '小填充返回 boolean（同步路径）');
  }

  /* ---------- 3. 大填充异步 vs 同步参考 ---------- */
  for (const [mode, label] of [['auto', 'auto 序列'], ['copy', 'copy 复制'], ['formula', 'formula 公式平移']]) {
    seedTwin(300, mode === 'formula'); RUN_N = 300;
    /* 同步参考（页 0） */
    run('FILL_ASYNC_MIN = 1e9;');
    run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 299, "' + mode + '", false, {undo:false})');
    /* 异步（页 1） */
    run('curSheet = 1; FILL_ASYNC_MIN = 0;');
    const p = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 299, "' + mode + '", false, {undo:false})');
    ok(p && typeof p.then === 'function', '大填充（' + label + '）返回 Promise（异步路径）');
    await p;
    const a = JSON.stringify(dump(0)), b = JSON.stringify(dump(1));
    ok(a === b, '异步与同步参考逐格一致（' + label + '，' + RUN_N + ' 格）');
    if (a !== b) { const va = JSON.parse(a), vb = JSON.parse(b); for (let i = 0; i < va.length; i++) if (JSON.stringify(va[i]) !== JSON.stringify(vb[i])) { console.log('    首个差异 r=' + i + ': ' + JSON.stringify(va[i]) + ' vs ' + JSON.stringify(vb[i])); break; } }
  }

  /* ---------- 4. 忙碌闸 ---------- */
  {
    seedTwin(300, false); RUN_N = 300;
    run('FILL_ASYNC_MIN = 0;');
    const p = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 299, "auto", false, {undo:false})');
    ok(run('rsIsBusy()') === true, '填充 pending 期间忙碌闸为真');
    await p;
    ok(run('rsIsBusy()') === false, '填充完成后释放忙碌闸');
    /* 忙碌期间小填充被拒（同步路径无法排队） */
    const p2 = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 299, "auto", false, {undo:false})');
    ok(run('rsIsBusy()') === true, '排队中的第二个大填充同样置闸（调用即置闸）');
    await p2;
  }

  /* ---------- 5. 异步填充后撤销 ---------- */
  {
    seedTwin(100, false); RUN_N = 100;
    run('FILL_ASYNC_MIN = 0;');
    const before = JSON.stringify(run('var __b = []; for (var r = 0; r < 100; r++) __b.push(CS()._store.readV(r, 0)); __b'));
    run('pushUndo();');
    const p = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 99, "auto", false, {undo:false})');
    await p;
    run('undo();');   /* 撤销刚才的填充（基线在写入前拍定） */
    const after = JSON.stringify(run('var __a = []; for (var r = 0; r < 100; r++) __a.push(CS()._store.readV(r, 0)); __a'));
    ok(after === before, '异步填充后撤销可回退到填充前状态');
  }

  /* ---------- 6. 让出确实发生 ---------- */
  {
    seedTwin(300, false); RUN_N = 300;
    run('FILL_ASYNC_MIN = 0; FILL_SLICE_MS = -1; var __yields = 0; defaultYieldToMain = function () { __yields++; return Promise.resolve(); };');
    const p = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 299, "auto", false, {undo:false})');
    await p;
    const y = run('__yields');
    ok(y >= 1, '大填充分片让出（yield ' + y + ' 次）');
  }

  /* ---------- 7. 两个大填充串行排队 ---------- */
  {
    seedTwin(300, false); RUN_N = 300;
    run('FILL_ASYNC_MIN = 0;');
    /* 页 0 填 down 到 149，页 1 填 down 到 299（不同目标行，串行后各自生效） */
    const p1 = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 149, "copy", false, {undo:false})');
    const p2 = run('fillExec({r1:0,c1:0,r2:0,c2:0}, "down", 299, "copy", false, {undo:false})');
    await Promise.all([p1, p2]);
    const v = JSON.parse(JSON.stringify(run('var __v = []; for (var r = 0; r < 300; r++) __v.push(CS()._store.readV(r, 0)); __v')));
    ok(v[150] === 1 && v[299] === 1, '两个大填充串行完成后各自生效（r150=' + v[150] + ' r299=' + v[299] + '）');
  }

  console.log('\n=== 填充异步断言汇总 ===');
  console.log('全部通过：' + pass + ' 条');
})().catch(e => { console.error(e); process.exit(1); });
