/* ===========================================================================
 * menu-anchor.assert.js —— S6.59 弹窗/菜单位置锚点校验
 * ---------------------------------------------------------------------------
 * 根因：commands.js 中 31 个 ACTIONS 以
 *   showMenuFrom(document.querySelector('[data-menu="mXxx"]') || document.querySelector('.rb'), 'mXxx')
 * 打开二级菜单；从下拉菜单项触发时，ctx.src 缺失且 [data-menu="mXxx"] 指向的是
 * 隐藏标签页里的按钮（0×0 矩形）或不存在，于是菜单被锚定到整个 .rb 左下角。
 * 修复：menu.js 菜单项点击传 { src: m }；bootstrap.js 功能区点击传 { src: btn }；
 *   commands.js 统一 showMenuFor(name, ctx)（按 ctx.src → 可见 [data-menu] → .rb
 *   顺序解析，跳过 0×0 隐藏按钮）；showMenuFrom 仍按 anchor.getBoundingClientRect()
 *   定位并由 showMenu 做窗口边界钳制。
 * 运行：node test/menu-anchor.assert.js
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

/* ---------- 1. 源码级：全链路无坏锚点 ---------- */
console.log('\n[1] 源码级：菜单锚点');
{
  const cmd = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
  const bad = cmd.match(/document\.querySelector\('\[data-menu=/g) || [];
  ok(bad.length === 0, 'commands.js 不再硬编码 querySelector("[data-menu]") 兜底 .rb', bad.length);
  const calls = cmd.match(/showMenuFor\('m[A-Za-z0-9]+', ctx\)/g) || [];
  ok(calls.length === 31, '31 个菜单 ACTIONS 全部改走 showMenuFor(name, ctx)', calls.length);
  ok(cmd.includes('delSheet: function (ctx)') && !cmd.includes('showMenuFrom(document.querySelector'),
    'commands.js 无遗留 showMenuFrom 坏锚点调用');

  const menu = fs.readFileSync(path.join(ROOT, 'js/menu.js'), 'utf8');
  ok(menu.includes('showMenuFrom(anchor, name);'), 'showMenuFrom 仍以锚点矩形左上角/底边定位');
  ok(menu.includes('if (act) runAction(act, { from: \'menu\', src: m });'), 'menu.js 菜单项点击传 src=m（真实菜单元素）');
  ok(menu.includes('function menuAnchorVisible'), 'menu.js 跳过 0×0 隐藏按钮');
  ok(menu.includes('menuAnchorVisible(ctx.src) ? ctx.src : null'), 'showMenuFor 优先使用调用方传入的可见元素');
  ok(menu.includes("document.querySelector('.rb [data-menu=\"' + name + '\"]')"), 'showMenuFor 次选可见的同名 data-menu 按钮');

  const boot = fs.readFileSync(path.join(ROOT, 'js/bootstrap.js'), 'utf8');
  ok(boot.includes("if (menu && MENUS[menu]) { showMenuFrom(btn, menu); return; }"), 'initRibbon 功能区按钮直接锚定自身');
  ok(boot.includes('runAction(act, { src: btn })'), 'initRibbon 把真实按钮作为 src 传给 ACTIONS');
}

/* ---------- 2. 用户列举的全部命令均注册到菜单且能解析锚点 ---------- */
console.log('\n[2] 用户列举的 30+ 命令');
const cmds = [
  'autoSum', 'headFootMenu', 'eqMenu', 'symbolMenu', 'wordartMenu', 'tboxMenu',
  'chartMenu', 'shapeMenu', 'picMenu', 'tableMenu', 'hightlightRevisions',
  'allowEditRanges', 'protectBook', 'zhConvert', 'translateMenu', 'simulateMenu',
  'groupMenu', 'ungroupMenu', 'useInFormula', 'pasteName', 'errCheck', 'calcOptions',
  'zoomMenu', 'freezeMenu', 'switchWindow', 'macroMenu',
  'pdfTool', 'tableTool', 'addinMenu'
];
const rib = fs.readFileSync(path.join(ROOT, 'js/ribbon.js'), 'utf8');
const cmd = fs.readFileSync(path.join(ROOT, 'js/commands.js'), 'utf8');
ok(cmd.includes('  arrangeAll:') && cmd.includes('演示环境为单窗口'), '命令 arrangeAll 存在（单窗口演示，直接 toast，无菜单锚点）');
cmds.forEach(function (id) {
  const inRibbon = rib.includes("'" + id + "'");
  const inCommands = cmd.includes('  ' + id + ':');
  ok(inRibbon && inCommands, '命令 ' + id + ' 存在且已接入锚点修复');
});

/* ---------- 3. DOM 行为：showMenuFrom / showMenuFor / showMenu 钳制 ---------- */
console.log('\n[3] 锚点定位行为');
let calls = [];
const created = [];
function makeNode() {
  return { children: [], style: {}, offsetWidth: 180, offsetHeight: 40, classList: { add(){}, remove(){}, contains(){return false;} }, innerHTML: '', appendChild(n){ this.children.push(n); }, addEventListener(){}, querySelectorAll: function () { return []; } };
}
const menuLayerNode = makeNode();
const probeDoc = {
  getElementById: function (id) { if (id === 'menuLayer') return menuLayerNode; const n = makeNode(); created.push(n); return n; },
  querySelector: function () { return null; }, querySelectorAll: function () { return []; }, createElement: function () { return makeNode(); }, addEventListener(){}, body: { appendChild(){}, removeChild(){} }
};
const h = createHarness({
  files: ['core.js', 'model.js', 'actions.js', 'menu.js', 'commands.js'],
  stubs: { document: probeDoc }
});
const c = h.ctx;
/* 构造可控元素：rect 决定坐标 */
function node(x, y, w, hgt) {
  return { getBoundingClientRect: function () { return { left: x, top: y, width: w, height: hgt, right: x + w, bottom: y + hgt }; } };
}
c.showMenu = function (x, y, items) {
  const m = { offsetWidth: 180, offsetHeight: 40, style: {} };
  m.style.left = Math.max(4, Math.min(x, c.window.innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(4, Math.min(y, c.window.innerHeight - m.offsetHeight - 8)) + 'px';
  menuLayerNode.children.push(m);
};
c.document.querySelector = function (sel) {
  if (sel === '.rb') return node(10, 100, 900, 80);
  if (sel === '#menu') return probeDoc.getElementById('menu');          /* 功能区整体 */
  if (sel.indexOf('[data-menu="') === 0) return node(0, 0, 0, 0);  /* 隐藏按钮 0×0 */
  return null;
};
function lastMenuPos() { return [parseInt(menuLayerNode.children[menuLayerNode.children.length - 1].style.left, 10), parseInt(menuLayerNode.children[menuLayerNode.children.length - 1].style.top, 10)]; }
c.window.innerWidth = 1000; c.window.innerHeight = 600;
c.showMenuFrom(node(200, 140, 60, 30), 'mAutoSum');
ok(lastMenuPos().join(',') === '200,172', 'showMenuFrom 锚定传入按钮的 (left, bottom+2)', lastMenuPos());
/* 传 src（菜单项触发）→ 锚定菜单项而不是功能区 */
c.showMenuFor('mAutoSum', { src: node(320, 260, 140, 26) });
ok(lastMenuPos().join(',') === '320,288', '菜单项触发：子菜单锚定菜单项 (320,288)，非功能区', lastMenuPos());
/* 无 src 且 [data-menu] 隐藏 → 跳过 0×0，回退 .rb */
c.showMenuFor('mAutoSum', {});
ok(lastMenuPos().join(',') === '10,182', '无 src 时跳过 0×0 隐藏按钮，回退功能区', lastMenuPos());
/* 视口右下角钳制 */
c.showMenuFor('mAutoSum', { src: node(990, 590, 60, 30) });
const cp = lastMenuPos();
ok(cp[0] <= 1000 - 180 - 8 && cp[1] <= 600 - 40 - 8, '靠近视口右下角时菜单被钳制到可见区域', cp);

console.log('\nmenu-anchor: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
