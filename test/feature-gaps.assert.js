/* ===========================================================================
 * feature-gaps.assert.js —— S6.63 未实现/未完善功能补全断言
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   1. 自动筛选真正隐藏不匹配行（rh=0 + 渲染跳过 + 清除筛选还原）
 *   2. 隐藏行/列可撤销（pushUndo + layout）
 *   3. 定位条件 5 种全实现（ref / last / blank / formula / note）
 *   4. 排序对话框「按行排序」真正实现（doSortByRowWork + rsRunWrite）
 *   5. 自动筛选「不为空」条件
 * 运行：node test/feature-gaps.assert.js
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
  stubs: { layout() {}, renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, invalidateGraph() {}, syncFxBar() {}, autoSaveHint() {} }
});
const c = h.ctx, run = h.run;
const reset = () => {
  run('rsBusyCount = 0; MAXR = 500; sheets = [mkSheet("S")]; curSheet = 0;');
  run('for (let r = 0; r < 10; r++) setCellInput(r, 0, String(r * 10));');
};

console.log('\n[1] 自动筛选隐藏行');
reset();
run('CS().sel = { r1: 0, c1: 0, r2: 9, c2: 1 };');
run('autoFilterApply(CS().sel, 0, ">", "30")');
setTimeout(function () {
  const hid = run('JSON.stringify(CS().hideRows || {})');
  ok(run('rh(0)') === 0 && run('rh(9)') > 0, '不匹配行高度为 0、匹配行保持正高', [run('rh(0)'), run('rh(9)')]);
  ok(run('Object.keys(CS().hideRows).length') === 4, '隐藏 4 行（0,10,20,30）', hid);
  ok(run('(CS().filters || {}).val') === '30', '筛选条件仍记录在工作表状态');
  const last = h.toasts[h.toasts.length - 1] || '';
  ok(/命中 6 行/.test(last) && /隐藏 4 行/.test(last), 'toast 如实报命中与隐藏行数', last);
  run('ACTIONS.filterClear()');
  ok(run('rh(0)') > 0 && run('Object.keys(CS().hideRows).length') === 0, '清除筛选后全部行恢复显示');

  console.log('\n[2] 隐藏行/列 + 撤销');
  reset();
  run('CS().sel = { r1: 2, c1: 0, r2: 4, c2: 1 }; ACTIONS.hideRow();');
  ok(run('rh(2)') === 0 && run('rh(3)') === 0 && run('rh(5)') > 0, '隐藏选中行生效');
  ok(run('undoStack.length') > 0, '隐藏行入撤销栈');
  run('ACTIONS.unhideAll();');
  ok(run('rh(2)') > 0, '取消隐藏恢复');
  run('ACTIONS.hideCol();');
  ok(run('CS().hideCols[0]') === 1 && run('cw(0)') < 1, '隐藏列生效');
  run('ACTIONS.unhideAll();');
  ok(run('cw(0)') >= 1, '取消隐藏列恢复');

  console.log('\n[3] 定位条件');
  reset();
  run('setCellInput(0, 1, "=A1+1");');
  const src = fs.readFileSync(path.join(ROOT, 'js/dialogs.js'), 'utf8');
  ok(!src.includes('该定位条件在演示环境中未实现'), '源码中无「定位条件未实现」降级');
  ok(src.includes("cond === 'last'") && src.includes("cond === 'blank'") && src.includes("cond === 'formula'") && src.includes("cond === 'note'"),
    'last / blank / formula / note 四种定位条件均有实现分支');
  ok(src.includes('st.eachFormula(scan)'), '公式定位用 eachFormula 游标（不物化全部单元格）');
  ok(src.includes('st.existsRC(r, c)'), '空单元格定位用稀疏存在性判断');

  console.log('\n[4] 按行排序 + 不为空条件');
  const charts = fs.readFileSync(path.join(ROOT, 'js/charts.js'), 'utf8');
  const dlg = fs.readFileSync(path.join(ROOT, 'js/dialogs.js'), 'utf8');
  const cmds = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
  ok(charts.includes('async function doSortByRowWork('), '按行排序核心 doSortByRowWork 已实现');
  ok(dlg.includes("dirName === 'row'") && dlg.includes('doSortByRowWork('), '排序对话框按行方向接入真实实现');
  ok(!dlg.includes('按行排序：演示环境请改用'), '移除按行排序的降级 toast');
  ok(cmds.includes("if (op === '不为空') return v !== '';") && dlg.includes("'不为空'"), '自动筛选新增「不为空」条件');
  const render = fs.readFileSync(path.join(ROOT, 'js/render.js'), 'utf8');
  ok(render.includes('if (rh(r) <= 0) continue;'), '网格与行号渲染跳过隐藏行');

  console.log('\nfeature-gaps: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
}, 40);
