/* ===========================================================================
 * sheet-delete.assert.js —— S6.60 工作表删除确认 + Shift 多选批量删除
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   1. 源码级：structure.js 有二次确认入口且经 runAction 路由（记录器记一步）；
 *      commands.js delSheet 不再直接 splice。
 *   2. 行为：Shift 连选区间语义（sheetSelRange/sheetSelHas/sheetTabClick）；
 *      普通点击清除多选；deleteSheetsNow 批量删除 + 至少保留一张守卫 +
 *      活动表落点；confirmDeleteSheets 文案与确认回调；
 *      delSheet 菜单路径（无 ctx）→ 确认当前表；ctx.sheets（重放路径）→ 直达删除。
 * 运行：node test/sheet-delete.assert.js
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

/* confirmDialog 桩：捕获 (title, msg, onYes) */
let confirmCalls = [];
const h = createHarness({
  files: ['core.js', 'ribbon.js', 'model.js', 'history.js', 'structure.js', 'actions.js', 'commands.js', 'dialogs.js'],
  stubs: {
    confirmDialog: function (title, msg, onYes, opts) { confirmCalls.push({ title: title, msg: msg, onYes: onYes, opts: opts }); return { closed: false }; },
    layout() {}, renderGrid() {}, renderSheetTabs() {}, invalidateGraph() {}, syncFxBar() {}
  }
});
const c = h.ctx;
const run = h.run;
/* dialogs.js 的 function confirmDialog 会覆盖桩 → 加载后重注入（同 core.js toast 坑） */
c.confirmDialog = function (title, msg, onYes, opts) { confirmCalls.push({ title: title, msg: msg, onYes: onYes, opts: opts }); return { closed: false }; };

function setupSheets(n) {
  run('sheets = []; for (let i = 0; i < ' + n + '; i++) sheets.push(mkSheet("S" + (i + 1))); curSheet = 0;');
}

/* ---------- 1. 源码级 ---------- */
console.log('\n[1] 源码级');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/structure.js'), 'utf8');
  const dlg = fs.readFileSync(path.join(ROOT, 'js/dialogs.js'), 'utf8');
  ok(dlg.includes('function confirmDialog'), 'dialogs.js 提供通用 confirmDialog（删除确认入口）');
  ok(src.includes("runAction('delSheet', { sheets: indices, via: 'stab' })"), 'confirmDeleteSheets 经 runAction 路由——记录器把整批删除记为一步');
  ok(src.includes('function deleteSheetsNow(indices)'), 'deleteSheetsNow 批量删除核心（含守卫）');
  ok(src.includes('function sheetTabClick(i, shiftKey)'), 'sheetTabClick 点击语义抽出（Shift 连选可测）');
  const cmd = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
  ok(!/delSheet[\s\S]{0,220}sheets\.splice\(curSheet/.test(cmd), 'commands.js delSheet 不再直接 splice（走确认流程）');
  ok(cmd.includes('confirmDeleteSheets(targets)'), 'commands.js delSheet 委托 confirmDeleteSheets');
}

/* ---------- 2. Shift 连选区间 ---------- */
console.log('\n[2] Shift 连选');
setupSheets(5);
run('sheetTabClick(3, false)');            /* 普通点击：锚点清除、切换 */
ok(run('sheetSel') === null, '普通点击后多选态清空', run('sheetSel'));
run('sheetTabClick(1, false)');            /* 普通点击：活动表 = 1 */
run('sheetTabClick(4, true)');             /* Shift 以活动表 1 为锚扩展到 4 */
const rg = run('JSON.stringify(sheetSelRange())');
ok(rg === '{"a":1,"b":4}', 'Shift 连选区间 = 1..4', rg);
ok(run('sheetSelHas(2)') === true && run('sheetSelHas(0)') === false && run('sheetSelHas(4)') === true, '区间判定含端点');
ok(run('curSheet') === 4, 'Shift 点击后活动表 = 末点 4', run('curSheet'));
run('sheetTabClick(0, false)');
ok(run('sheetSel') === null, '普通点击清除多选并切到 0', run('sheetSel') + ' curSheet=' + run('curSheet'));

/* ---------- 3. 批量删除 ---------- */
console.log('\n[3] 批量删除');
setupSheets(5);
run('sheetTabClick(0, false); sheetTabClick(3, true);');   /* 选中 0..3 */
run('deleteSheetsNow(sheetIndicesRange(sheetSelRange().a, sheetSelRange().b))');
ok(run('sheets.length') === 1, '删除区间 0..3 后剩 1 张', run('sheets.length'));
ok(run('sheets.map(s=>s.name).join("," )') === 'S5', '幸存表 = S5', run('sheets.map(s=>s.name).join("," )'));
ok(run('curSheet') === 0, '活动表（原 3 已删）落在最近的幸存表 S4', run('curSheet'));
setupSheets(3);
run('deleteSheetsNow([0,1,2])');
ok(run('sheets.length') === 3, '守卫：不能删到 0 张（拒绝执行）', run('sheets.length'));
setupSheets(2);
run('deleteSheetsNow([0])');
ok(run('sheets.length') === 1 && run('curSheet') === 0, '删到只剩一张时允许且活动表合法', run('sheets.length') + '/' + run('curSheet'));

/* ---------- 4. 确认对话框 ---------- */
console.log('\n[4] 二次确认');
setupSheets(4);
run('sheetTabClick(2, true); sheetTabClick(3, true);');   /* 选中 2..3 */
run('sheetTabClick(3, false);');                          /* 清选 */
confirmCalls = [];
run('runAction("delSheet")');                                        /* 菜单路径：确认当前表 */
ok(confirmCalls.length === 1, 'delSheet（无 ctx）弹出一次确认', confirmCalls.length);
ok(confirmCalls[0].title === '删除工作表', '确认框标题', confirmCalls[0] && confirmCalls[0].title);
ok(confirmCalls[0].msg.indexOf('1 个工作表') >= 0 && confirmCalls[0].msg.indexOf('S4') >= 0, '确认框文案含数量与表名', confirmCalls[0] && confirmCalls[0].msg);
ok(confirmCalls[0].opts && confirmCalls[0].opts.danger === true, '删除类操作确认按钮为红色警示样式');
confirmCalls[0].onYes();                                  /* 确认回调 → runAction('delSheet', {sheets}) */
ok(run('sheets.length') === 3, '确认后删除当前表', run('sheets.length'));
ok(run('sheets[0].name') === 'S1', '删的是当前表 S4（幸存首表仍是 S1）', run('sheets[0].name'));

/* 多选批量确认：文案含区间全部表名 */
setupSheets(4);
confirmCalls = [];
run('sheetTabClick(0, false); sheetTabClick(2, true);');   /* 选中 0..2 */
run('runAction("delSheet")');
ok(confirmCalls.length === 1 && confirmCalls[0].msg.indexOf('3 个工作表') >= 0, '多选时确认框报「3 个工作表」', confirmCalls[0] && confirmCalls[0].msg);
const namesInMsg = ['S1', 'S2', 'S3'].every(n => confirmCalls[0].msg.indexOf(n) >= 0);
ok(namesInMsg, '确认框列出全部选中表名', confirmCalls[0].msg);
confirmCalls[0].onYes();
ok(run('sheets.length') === 1 && run('sheets[0].name') === 'S4', '批量确认后只剩 S4', run('sheets.length') + '/' + run('sheets[0].name'));

/* 取消：什么都不删 */
setupSheets(4);
confirmCalls = [];
run('runAction("delSheet")');
confirmCalls[0].onYes = null;                              /* 模拟点取消：直接不调用 onYes */
ok(run('sheets.length') === 4, '取消确认则不删除', run('sheets.length'));

/* ---------- 5. 重放路径（记录器重放不二次确认） ---------- */
console.log('\n[5] 重放路径');
setupSheets(4);
run('deleteSheetsNow([1,2])');                             /* 模拟重放：ctx.sheets 直达 */
ok(run('sheets.length') === 2 && run('sheets.map(s=>s.name).join(",")') === 'S1,S4', '重放路径直达删除且保留顺序', run('sheets.map(s=>s.name).join(",")'));
confirmCalls = [];
run('runAction("delSheet", { sheets: [0], via: "replay" })');
ok(confirmCalls.length === 0, 'ctx.sheets 存在时不弹确认（重放/程序化路径）', confirmCalls.length);
ok(run('sheets.length') === 1, '直达删除生效', run('sheets.length'));

/* ---------- 6. 记录器一步语义 ---------- */
console.log('\n[6] 记录器一步');
{
  /* confirmDeleteSheets → runAction('delSheet', {sheets})：sidepanel 的 runAction
     包装器把整批删除记为一条 cmd 记录（op.t=run, id=delSheet），批量删除不拆步。 */
  const sp = fs.readFileSync(path.join(ROOT, 'js/sidepanel.js'), 'utf8');
  ok(sp.includes("Recorder.note('cmd', actionLabel(id)"), 'sidepanel runAction 包装器记 cmd 步（delSheet 走此入口）');
  ok(sp.includes('op: { t: \'run\', id: id, ctx: ctx'), '记录的 op 携带 ctx（含 sheets 批量目标，可重放）');
}

console.log('\nsheet-delete: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
