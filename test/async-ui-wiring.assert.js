#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/async-ui-wiring.assert.js —— S6.11 异步能力接入界面层断言
 * ---------------------------------------------------------------------------
 * 覆盖：忙碌闸门挡住编辑与撤销、闸门在成功/失败后都恢复、
 *       排序入口走异步路径、导入后重算走异步路径。
 * 运行：node test/async-ui-wiring.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const toasts = [];
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
  toast(msg) { toasts.push(String(msg)); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'actions.js', 'charts.js', 'commands.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'async-ui-wiring(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}
function seed(rows, cols) {
  run('sheets=[mkSheet("S")];curSheet=0;');
  ctx.setGridRows(rows + 2);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const o = ctx.ensureCell(r, c); o.v = c === 0 ? String((rows - r) % 53) : ('v' + r + '_' + c); o.f = '';
  }
  ctx.CS()._store.compact();
}

(async () => {
  /* ---- 1. 忙碌闸门存在且可读写 ---- */
  {
    ok(typeof ctx.rsIsBusy === 'function' && typeof ctx.rsSetBusy === 'function', '忙碌闸门接口已就绪');
    ok(ctx.rsIsBusy() === false, '初始状态为不忙碌');
    ctx.rsSetBusy(true);
    ok(ctx.rsIsBusy() === true, '闸门可置为忙碌');
    ctx.rsSetBusy(false);
    ok(ctx.rsIsBusy() === false, '闸门可复位');
  }

  /* ---- 2. 忙碌期间拒绝编辑 ---- */
  {
    seed(50, 2);
    const before = ctx.CS()._store.readV(0, 0);
    ctx.rsSetBusy(true);
    ctx.setCellInput(0, 0, '被拒绝的写入');
    const after = ctx.CS()._store.readV(0, 0);
    ctx.rsSetBusy(false);
    ok(String(after) === String(before), '忙碌期间的编辑被拒绝（数据未变）', { before, after });
    ok(toasts.some(t => /处理|稍候/.test(t)), '忙碌期间的编辑给出明确提示', toasts.slice(-2));
  }

  /* ---- 3. 忙碌期间拒绝撤销 ---- */
  {
    seed(50, 2);
    ctx.setCellInput(0, 1, 'x');
    const before = ctx.CS()._store.readV(0, 1);
    ctx.rsSetBusy(true);
    ctx.undo();
    const after = ctx.CS()._store.readV(0, 1);
    ctx.rsSetBusy(false);
    ok(String(after) === String(before), '忙碌期间的撤销被拒绝（数据未变）', { before, after });
  }

  /* ---- 4. 不忙碌时编辑与撤销正常 ---- */
  {
    seed(50, 2);
    ctx.pushUndo();                     /* 先开一层，撤销才有对应操作 */
    ctx.setCellInput(0, 1, '正常写入');
    ok(ctx.CS()._store.readV(0, 1) === '正常写入', '不忙碌时编辑正常生效');
    ctx.undo();
    ok(String(ctx.CS()._store.readV(0, 1)) !== '正常写入', '不忙碌时撤销正常生效');
  }

  /* ---- 5. 排序入口走异步路径，结束后闸门恢复 ---- */
  {
    seed(500, 3);
    const ns = { r1: 0, r2: 499, c1: 0, c2: 2 };
    const p = ctx.rsSortAsync(0, false, false, ns, '排序完成');
    ok(ctx.rsIsBusy() === true, '排序进行中闸门为忙碌');
    let busyDuring = true;
    await p.then(() => { busyDuring = ctx.rsIsBusy(); });
    ok(busyDuring === false, '排序结束后闸门恢复', { busyDuring });
    ok(toasts.some(t => /排序完成/.test(t)), '排序完成后给出提示', toasts.slice(-3));
    const nums = [];
    for (let r = 0; r < 500; r++) nums.push(Number(ctx.CS()._store.readV(r, 0)));
    ok(nums.every((v, i) => i === 0 || nums[i - 1] <= v), '异步排序入口的结果确实有序', nums.slice(0, 6));
  }

  /* ---- 6. 排序失败时闸门也恢复 ---- */
  {
    seed(200, 2);
    const ns = { r1: 0, r2: 199, c1: 0, c2: 1 };
    const orig = ctx.doSortAsync;
    ctx.doSortAsync = function () { return Promise.reject(new Error('故意失败')); };
    let rejected = false;
    try { await ctx.rsSortAsync(0, false, false, ns, 'x'); } catch (e) { rejected = true; }
    ctx.doSortAsync = orig;
    ok(rejected === true, '排序失败时错误向上抛出');
    ok(ctx.rsIsBusy() === false, '排序失败后闸门仍然恢复（不会把用户锁死）', { busy: ctx.rsIsBusy() });
    ok(toasts.some(t => /排序失败/.test(t)), '排序失败给出明确提示', toasts.slice(-2));
  }

  /* ---- 7. 命令层已指向异步入口 ---- */
  {
    const src = fs.readFileSync(path.join(ROOT, 'js', 'commands.js'), 'utf8');
    ok(/sortAsc:[\s\S]{0,200}rsSortAsync\(/.test(src), '命令层 sortAsc 已切到异步入口');
    ok(/sortDesc:[\s\S]{0,200}rsSortAsync\(/.test(src), '命令层 sortDesc 已切到异步入口');
    const dlg = fs.readFileSync(path.join(ROOT, 'js', 'dialogs.js'), 'utf8');
    ok(/rsSortAsync\(/.test(dlg), '排序对话框已切到异步入口');
  }

  /* ---- 8. 导入后重算已切到异步 ---- */
  {
    const bs = fs.readFileSync(path.join(ROOT, 'js', 'bootstrap.js'), 'utf8');
    ok(/recalcWorkbookAllAsync/.test(bs), '导入完成后的整簿重算已切到异步版本');
    const be = fs.readFileSync(path.join(ROOT, 'js', 'backend.js'), 'utf8');
    ok(/recalcAllAsync/.test(be), 'JSON 导入后的重算已切到异步版本');
  }

  /* ---- 6. 界面层不再有「同步的重操作 + 冗余全量重算」残留 ---- */
  {
    const bs = fs.readFileSync(path.join(ROOT, 'js', 'bootstrap.js'), 'utf8');
    /* 分类汇总原本调同步 insertRows（整表重建，30 万行时约 2.9 s 独占）→ 改异步 */
    ok(!/\binsertRows\(/.test(bs) && !/\bdeleteRows\(/.test(bs),
      '界面层不再有同步的插入/删除行调用（分类汇总已改异步）');
    ok(/insertRowsAsync\(/.test(bs), '分类汇总改走 insertRowsAsync');
    /* 合并计算原本 setCellInput 之后又全量重算：
       setCellInput 内部已做「该格 + 依赖闭包」的增量重算，全量重算是多余的
       （10 万公式格实测多等 421 ms）。 */
    const sub = bs.slice(bs.indexOf('consolidateDlg'), bs.indexOf('subtotalDlg'));
    ok(sub.indexOf('setCellInput') >= 0 && sub.indexOf('recalcAll()') < 0,
      '合并计算不再在单格编辑后冗余全量重算');
  }

  /* ---- 7. 多格改动后的全量重算改异步 ---- */
  {
    /* 源码级检查：三个命令不再直接调同步 recalcAll() */
    const hs = fs.readFileSync(path.join(ROOT, 'js', 'history.js'), 'utf8');
    /* S5：bootstrap.js 的注册已集中到 commands.js，源码断言随之改指 */
    const bs2 = fs.readFileSync(path.join(ROOT, 'js', 'commands.js'), 'utf8');
    const clearSel = hs.slice(hs.indexOf('function clearSel'), hs.indexOf('function pasteClip'));
    ok(clearSel.indexOf('rsRecalcThen(') >= 0 && clearSel.indexOf('recalcAll();') < 0,
      '「清除内容/格式」的全量重算已改异步');
    const paste = hs.slice(hs.indexOf('function pasteClip'), hs.indexOf('function pasteClip') + 2000);
    ok(paste.indexOf('rsRecalcThen(') >= 0, '「粘贴」后的全量重算已改异步');
    ok(bs2.indexOf('文本已转换为表格') >= 0 && /rsRecalcThen\(/.test(bs2),
      '「文本↔表格转换」的全量重算已改异步');
    /* 封装本身：闸门在重算期间为忙碌，结束后恢复 */
    let during = false;
    const p = ctx.rsRecalcThen(function () { during = ctx.rsIsBusy(); });
    ok(ctx.rsIsBusy() === true, 'rsRecalcThen 执行期间闸门为忙碌');
    await p;
    ok(ctx.rsIsBusy() === false, 'rsRecalcThen 结束后闸门恢复', { during });
  }

  /* ---- 8. 注定被丢弃的回退快照不再重复拍 ---- */
  {
    const sp = fs.readFileSync(path.join(ROOT, 'js', 'sidepanel.js'), 'utf8');
    const fl = fs.readFileSync(path.join(ROOT, 'js', 'flows.js'), 'utf8');
    /* 记录器：上一条 pre 已超 REC_PRE_MAX 时，后续编辑直接跳过拍摄
       （30 万行时每步约 150 ms，白拍 10 步就是 1.4 s） */
    ok(/recPreTooBig/.test(sp), '记录器有「回退快照已超限」标记');
    ok(/recPreTooBig\s*\?\s*null\s*:\s*snapshotCompact\(\)/.test(sp),
      '记录器在已超限时跳过拍摄回退快照');
    /* 流程回放：同样的跳过逻辑 */
    ok(/flowPreTooBig/.test(fl), '流程回放有「回退快照已超限」标记');
    ok(/if \(!flowPreTooBig\)/.test(fl), '流程回放跳过注定被丢弃的快照');
  }

  /* ---- 9. 多格写命令的全量重算已改异步（S6.34） ---- */
  {
    /* 逐站点做源码级检查：这些命令里不应再有裸的同步 recalcAll(); */
    const checks = [
      ['js/commands.js', 'fillDir'], ['js/commands.js', 'delCellUp'], ['js/commands.js', 'delCellLeft'],
      ['js/commands.js', 'fillArith'], ['js/commands.js', 'fillGeo'], ['js/commands.js', 'fillNoFormat'],
      ['js/commands.js', 'calcSheetNow'], ['js/commands.js', 'calcNow'],
      ['js/charts.js', 'doPasteValues'], ['js/charts.js', 'doPasteTranspose'],
      ['js/dialogs.js', 'dlg'], ['js/interaction.js', 'fillHandleRelease'],
      ['js/backend.js', 'beRun']
    ];
    let remaining = [];
    for (const [file, fn] of checks) {
      const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const at = src.indexOf('function ' + fn);
      if (at < 0) continue;
      const body = src.slice(at, at + 1200);
      if (/recalcAll\(\);/.test(body) && !/recalcAllAsync/.test(body)) remaining.push(file + ':' + fn);
    }
    ok(remaining.length === 0, '多格写命令不再有裸的同步 recalcAll()', remaining);
    /* 转换后的命令统一走 rsRecalcThen（异步重算 + 续接回调） */
    const cmds = fs.readFileSync(path.join(ROOT, 'js', 'commands.js'), 'utf8');
    ok((cmds.match(/rsRecalcThen\(/g) || []).length >= 7, '命令层的全量重算统一走 rsRecalcThen',
      (cmds.match(/rsRecalcThen\(/g) || []).length);
    /* 写命令在动数据之前就要查闸门：rsRecalcThen 是「写完之后」才查，
       若那时才发现忙，命令已经改了数据却没重算 → 状态不一致。 */
    ok(/rsRecalcCmdBusy/.test(cmds), '命令层在写入前先查忙碌闸门');
  }

  console.log('\n=== 异步能力接入界面层断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
