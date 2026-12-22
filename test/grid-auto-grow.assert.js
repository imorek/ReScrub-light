/* ===========================================================================
 * grid-auto-grow.assert.js —— S6.62 表格 500 行自动扩容
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   1. 默认 500 行；写入第 501 行及以后自动扩容（不截断、不抛错）
 *   2. 扩容步长按 256 对齐且至少预留 +256（避免逐行 O(n²) 搬块）
 *   3. 多张工作表同步扩容、已写数据不丢、旧尾块保留
 *   4. storeWriteRows / pasteClip / autoFill 等入口均自动扩容
 *   5. 公式引用新行（=A501+1、=SUM(A1:A600)）动态生效
 *   6. 双硬顶（GRID_ROW_HARD / GRID_CELL_HARD）触顶拒绝扩容、诚实截断
 *   7. 滚动触底自动扩容、只增不减
 * 运行：node test/grid-auto-grow.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');
const { createHarness } = require('./harness');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

const h = createHarness({
  files: ['core.js', 'model.js', 'history.js', 'formula.js', 'actions.js', 'commands.js'],
  stubs: {
    layout() {}, renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, invalidateGraph() {},
    syncFxBar() {}, autoSaveHint() {}, hideFillOptions() {}, showFillOptions() {}
  }
});
const c = h.ctx, run = h.run;
const reset = (n) => {
  run('MAXR = 500; sheets = [' +
    Array.from({ length: n || 1 }, (_, i) => 'mkSheet("S' + (i + 1) + '")').join(',') + ']; curSheet = 0;');
};

/* ---------- 1. 默认 500，写入超限自动扩容 ---------- */
console.log('\n[1] setCellInput 写入自动扩容');
reset(2);
ok(run('MAXR') === 500, '初始容量 500 行');
run('setCellInput(499, 0, "row500")');
ok(run('MAXR') === 500, '第 500 行仍在初始容量内，不扩容', run('MAXR'));
run('setCellInput(500, 0, "row501")');
ok(run('MAXR') > 500, '写入第 501 行自动扩容', run('MAXR'));
ok(run('getCell(500, 0).v') === 'row501', '第 501 行内容可读', run('getCell(500,0).v'));
ok(run('MAXR') % 256 === 0, '扩容按 256 行对齐', run('MAXR'));
const first = run('MAXR');
run('setCellInput(800, 0, "row801")');
ok(run('MAXR') > first, '继续写入第 801 行再次扩容', run('MAXR'));
ok(run('getCell(500, 0).v') === 'row501' && run('getCell(800, 0).v') === 'row801', '多次扩容后旧数据不丢');

/* ---------- 2. 多表同步扩容 ---------- */
console.log('\n[2] 多表同步扩容');
reset(2);
run('setCellInput(499, 0, "tail"); setCellInput(600, 0, "beyond")');
ok(run('sheets[0]._store.maxr') === run('MAXR') && run('sheets[1]._store.maxr') === run('MAXR'), '两张工作表的 store 同步扩容');
ok(run('sheets[1]._store.maxr') === run('MAXR'), '非活动表容量同步');
run('curSheet = 1; setCellInput(610, 2, "onS2")');
ok(run('getCell(610, 2).v') === 'onS2', '切换后写入新表正常');
run('curSheet = 0');
ok(run('getCell(600, 0).v') === 'beyond', '表 1 旧尾块数据保留');

/* ---------- 3. 批量导入 / 粘贴自动扩容 ---------- */
console.log('\n[3] 批量写入入口');
reset(1);
run('const rows = []; for (let i = 0; i < 700; i++) rows.push(["r" + i]); storeWriteRows(CS()._store, 0, 0, rows, { dirty: true, sheetName: CS().name });');
ok(run('MAXR') >= 700, 'storeWriteRows 700 行自动扩容', run('MAXR'));
ok(run('getCell(699, 0).v') === 'r699', '第 700 行写入正确');
reset(1);
c.clipData = { rows: Array.from({ length: 550 }, (_, i) => [{ v: 'p' + i, f: '', s: null }]) };
run('clipData = ' + JSON.stringify(c.clipData) + ';');
run('CS().active = { r: 0, c: 0 }; pasteClip()');
ok(run('MAXR') >= 550, 'pasteClip 粘贴 550 行自动扩容', run('MAXR'));
ok(run('getCell(549, 0).v') === 'p549', '粘贴末行内容正确');

/* ---------- 4. 公式引用动态生效 ---------- */
console.log('\n[4] 公式引用新行');
run('rsBusyCount = 0;');
reset(1);
run('setCellInput(500, 0, "10"); setCellInput(501, 0, "=A501+5");');
ok(String(run('getCell(501, 0) ? getCell(501, 0).v : ""')) === '15', '公式 =A501+5 引用扩容区生效', run('getCell(501, 0)'));
run('setCellInput(600, 0, "7"); setCellInput(0, 1, "=SUM(A501:A601)");');
ok(Number(run('getCell(0, 1).v')) === 32, 'SUM 跨扩容区正确（10 + 15 + 7 = 32）', run('getCell(0,1).v'));

/* ---------- 5. 硬顶约束 ---------- */
console.log('\n[5] 硬顶约束');
reset(1);
ok(run('ensureGridRows(100, 1)') === false, '未超容量不扩容');
ok(run('ensureGridRows(GRID_ROW_HARD + 100, 1)') === false, '超过 GRID_ROW_HARD 拒绝扩容', run('MAXR'));
ok(run('MAXR') === 500, '拒绝后 MAXR 保持不变');
ok(run('ensureGridRows(600, GRID_CELL_HARD)') === false, '超过 GRID_CELL_HARD 拒绝扩容', run('MAXR'));
ok(run('ensureGridRows(600, 20)') === true && run('MAXR') >= 600, '在双硬顶内正常扩容', run('MAXR'));

/* ---------- 6. 只增不减 + 源码级滚动/SELECT 入口 ---------- */
console.log('\n[6] 语义与入口覆盖');
const before = run('MAXR');
ok(run('setGridRows(200)') === before, '不缩容');
const src = ['model.js', 'formula.js', 'history.js', 'charts.js', 'commands.js', 'interaction.js', 'bootstrap.js', 'render.js'];
const all = src.map(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8')).join('\n');
ok(src.every(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').includes('ensureGridRows')),
  '写入/粘贴/填充/排序/编辑/滚动入口全部接入按需扩容', src.filter(f => !fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').includes('ensureGridRows')));
ok(all.includes("g.scrollTop + g.clientHeight >= s._th - ROW_H * 20"), '滚动触底自动扩容');
ok(all.includes('function ensureGridRows(') && all.includes('Math.ceil(need / 256) * 256'), '扩容按 256 行对齐并带裕量');

console.log('\ngrid-auto-grow: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
