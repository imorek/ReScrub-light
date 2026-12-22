/* ===========================================================================
 * dialog-anchor.assert.js —— S6.59 功能区命令弹窗锚点定位修复
 * ---------------------------------------------------------------------------
 * 问题：commands.js 约 31 个命令写死 document.querySelector('[data-menu="mXxx"]')，
 * 但 index.html 里这些按钮不存在（ribbon 按钮只有 data-act），于是回退锚定整个
 * .rb 功能区 → 菜单甩到功能区左下角。
 * 修复：showMenuFor(name, ctx) 三级锚点解析：
 *   ① ctx.src 真实元素（ribbon 按钮/上级菜单，须可见 width/height>0）
 *   ② .rb 内同名 data-menu 按钮（隐藏标签页的按钮 0×0 → 跳过）
 *   ③ .rb 功能区兜底
 * 覆盖：锚点三级解析、隐藏元素跳过、commands 全部命名菜单命令走 showMenuFor、
 *       bootstrap 把按钮穿进 runAction、menu.js 把菜单元素穿进下级 runAction。
 * 运行：node test/dialog-anchor.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');
const { createHarness, el: h0el } = require('./harness');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

/* ---------- 1. 源码级 ---------- */
console.log('\n[1] 源码级');
{
  const menu = fs.readFileSync(path.join(ROOT, 'js/menu.js'), 'utf8');
  const cmd = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
  const boot = fs.readFileSync(path.join(ROOT, 'js/bootstrap.js'), 'utf8');
  ok(menu.includes('function showMenuFor(name, ctx)'), 'menu.js 提供 showMenuFor 锚点解析');
  ok(menu.includes('function menuAnchorVisible(a)'), '可见性判定（隐藏元素 width/height=0 跳过）');
  ok(!cmd.includes("showMenuFrom(document.querySelector('[data-menu="), 'commands.js 无残留的坏锚点写法');
  const n = (cmd.match(/showMenuFor\('/g) || []).length;
  ok(n >= 31, 'commands.js 命名菜单命令全部走 showMenuFor（≥31 处）', n);
  ok(boot.includes("runAction(act, { src: btn })"), 'bootstrap ribbon 点击把真实按钮穿进 runAction');
  ok(menu.includes("runAction(act, { from: 'menu', src: m })"), 'menu 项点击把菜单元素穿进下级 runAction（嵌套菜单锚点）');
  /* 任务清单里的每个命令都已接入 */
  const want = ['autoSum', 'wordartMenu', 'tboxMenu', 'shapeMenu',
    'hightlightRevisions', 'allowEditRanges', 'protectBook', 'zhConvert', 'translateMenu',
    'simulateMenu', 'groupMenu', 'ungroupMenu', 'useInFormula', 'pasteName', 'errCheck', 'calcOptions',
    'zoomMenu', 'freezeMenu', 'switchWindow', 'macroMenu', 'pdfTool', 'tableTool', 'addinMenu'];
  const missing = want.filter(id => !new RegExp('\\b' + id + ':\\s*\\(ctx\\)').test(cmd));
  ok(missing.length === 0, '任务清单命令全部 (ctx) 签名接入', missing);
}

/* ---------- 2. 锚点解析行为 ---------- */
console.log('\n[2] 锚点解析');
function rect(w, h, left, bottom) {
  return { getBoundingClientRect: function () { return { width: w, height: h, left: left, bottom: bottom, top: bottom - h, right: left + w }; } };
}
const menuBtn = Object.assign(rect(80, 24, 400, 120), { getAttribute: () => 'mShape', dataset: {} });
const hiddenBtn = Object.assign(rect(0, 0, 0, 0), { getAttribute: () => 'mShape', dataset: {} });
const ribbon = Object.assign(rect(1200, 110, 0, 130), {});
let menuEl = null;   /* 捕获真实 showMenu 产出的菜单元素（style 在 appendChild 之后才设置） */
const layerStub = { appendChild: function (m) { menuEl = m; }, querySelectorAll: () => [], style: {} };
function shownPos() { return menuEl ? { left: menuEl.style.left, top: menuEl.style.top } : null; }
const docStub = {
  getElementById: function (id) { return id === 'menuLayer' ? layerStub : h0el(); },
  addEventListener() {},
  createElement: function () { const d = h0el(); d.offsetWidth = 0; d.offsetHeight = 0; return d; },
  querySelector: function (sel) {
    if (sel === '.rb [data-menu="mShape"]') return docStub._btn || null;
    if (sel === '.rb') return ribbon;
    return null;
  }
};
const h = createHarness({
  files: ['core.js', 'menu.js'],
  stubs: {
    document: docStub,
    window: { innerWidth: 1400, innerHeight: 900 },
    resolveMenu: function (name) { return [{ label: name }]; },
    runAction: function () {}, toast: function () {}
  }
});
const run = h.run;

/* ① ctx.src 优先 */
menuEl = null;
h.ctx.__btn = menuBtn;
run('showMenuFor("mShape", { src: __btn })');
var __p = shownPos(); ok(__p && __p.left === '400px' && __p.top === '122px', '① ctx.src 真实按钮：菜单锚在按钮正下方 (left, bottom+2)', __p);

/* ① src 不可见 → 落到 ② */
docStub._btn = menuBtn;
menuEl = null;
h.ctx.__hidden = hiddenBtn;
run('showMenuFor("mShape", { src: __hidden })');
var __p = shownPos(); ok(__p && __p.left === '400px' && __p.top === '122px', '① src 隐藏(0×0) → 跳过，落到 ② data-menu 按钮', __p);

/* ② data-menu 按钮可见 */
menuEl = null;
run('showMenuFor("mShape", {})');
var __p = shownPos(); ok(__p && __p.left === '400px' && __p.top === '122px', '② .rb 内 data-menu 按钮可见 → 锚定它', __p);

/* ② 按钮隐藏 → ③ .rb 兜底 */
docStub._btn = hiddenBtn;
menuEl = null;
run('showMenuFor("mShape", {})');
var __p = shownPos(); ok(__p && __p.left === '4px' && __p.top === '132px', '② data-menu 按钮隐藏 → ③ .rb 兜底（bottom+2）', __p);

/* ③ 无按钮无 data-menu → .rb */
docStub._btn = null;
menuEl = null;
run('showMenuFor("mShape")');
var __p3 = shownPos(); ok(__p3 && __p3.top === '132px', '③ 无任何按钮 → .rb 兜底', __p3);

/* ---------- 3. 端到端：commands 命令经 ctx.src 锚定 ---------- */
console.log('\n[3] 端到端');
{
  menuEl = null;
  docStub._btn = null;
  const h2 = createHarness({
    files: ['core.js', 'ribbon.js', 'model.js', 'menu.js', 'actions.js', 'commands.js'],
    stubs: {
      document: docStub,
      window: { innerWidth: 1400, innerHeight: 900 },
      resolveMenu: function (name) { return [{ label: name }]; },
      layout() {}, renderGrid() {}, renderSheetTabs() {}, invalidateGraph() {}, syncFxBar() {}
    }
  });
  h2.run('sheets = [mkSheet("Sheet1")]; curSheet = 0;');
  h2.ctx.__btn = menuBtn;
  h2.run('runAction("shapeMenu", { src: __btn })');
  var __p = shownPos(); ok(__p && __p.left === '400px' && __p.top === '122px', 'runAction("shapeMenu", {src}) → 菜单锚在按钮下（不再甩到功能区左下）', __p);
  /* 无 src 且无 data-menu → 兜底 .rb（旧 bug 场景，但现在至少不崩且位置可预期） */
  menuEl = null;
  h2.run('runAction("autoSum")');
  var __p4 = shownPos(); ok(__p4 && __p4.top === '132px', 'runAction("autoSum") 无 src → .rb 兜底（位置可预期）', __p4);
}

console.log('\ndialog-anchor: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
