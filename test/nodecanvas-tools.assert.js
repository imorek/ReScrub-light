#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/nodecanvas-tools.assert.js —— 节点工作区便捷工具专项断言
 * ---------------------------------------------------------------------------
 * 覆盖「一键整理布局」这一族便利功能的两部分：
 *   A 纯计算层（vm，不依赖 DOM）：从 js/nodecanvas.js 里抽出 ncAlignPlan /
 *     ncDistributePlan / ncSnapNum 三个自包含函数，复算对齐与等间距分布的目标位，
 *     并验证边界（少于 2 个不对齐、少于 3 个不分布、两端节点保持不动）。
 *   B 接线层（文本检查）：多选入口（Ctrl/⌘ 点选、Shift 拖框、Ctrl+A 全选）、
 *     批量拖动、删除 / 复制 / 粘贴 / 副本、画布级撤销重做的键位与撤销栈入栈点、
 *     工具条「对齐」按钮、右键菜单键位提示，以及单文件版是否同步到同一份实现。
 * 运行：node test/nodecanvas-tools.assert.js
 * 说明：B 部分只做「源码里确实接上了」的静态核对，真实点击行为由加载冒烟与人工复核兜底。
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const SRC = path.join(ROOT, 'js', 'nodecanvas.js');
const SINGLE = path.join(WORKSPACE, 'ReScrub-light.html');

let pass = 0, fail = 0;
const bad = [];
function ok(good, name, actual) {
  if (good) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; bad.push(name); console.log('  \u2717 ' + name + (actual !== undefined ? ' \u2192 ' + JSON.stringify(actual) : '')); }
}
const eq = (name, got, want) => ok(got === want, name + ' = ' + JSON.stringify(want), got);
const eqArr = (name, got, want) => ok(JSON.stringify(got) === JSON.stringify(want), name, got);

const mod = fs.readFileSync(SRC, 'utf8');

/* ---------- 从模块里抽出「自包含」函数（按大括号配平） ---------- */
function grab(name) {
  const at = mod.indexOf('function ' + name + '(');
  if (at < 0) throw new Error('找不到函数 ' + name);
  let depth = 0, started = false;
  for (let i = at; i < mod.length; i++) {
    if (mod[i] === '{') { depth++; started = true; }
    else if (mod[i] === '}') { depth--; if (started && depth === 0) return mod.slice(at, i + 1); }
  }
  throw new Error('函数体不闭合：' + name);
}

console.log('\n[A] 对齐 / 分布的目标位计算');
{
  const c = vm.createContext({ Math, JSON, console });
  vm.runInContext('var NC_GRID = 24;', c);
  ['ncSnapNum', 'ncAlignPlan', 'ncDistributePlan'].forEach(fn => {
    vm.runInContext(grab(fn), c);
  });
  const plan = (fn, boxes, arg) => JSON.parse(vm.runInContext(
    'JSON.stringify(' + fn + '(' + JSON.stringify(boxes) + (arg ? ',' + JSON.stringify(arg) : '') + '))', c));
  const snap = v => vm.runInContext('ncSnapNum(' + JSON.stringify(v) + ')', c);

  /* 三个大小不一的节点：x 跨度 0~260，y 跨度 0~220 */
  const boxes = [
    { id: 'a', x: 0, y: 0, w: 100, h: 40 },
    { id: 'b', x: 200, y: 100, w: 60, h: 80 },
    { id: 'c', x: 50, y: 200, w: 200, h: 20 },
  ];
  const xy = arr => arr.map(p => [p.id, p.x, p.y]);
  eqArr('左对齐：三节点左边都收到 0', xy(plan('ncAlignPlan', boxes, 'left')),
    [['a', 0, 0], ['b', 0, 100], ['c', 0, 200]]);
  eqArr('右对齐：右边都收到 260', xy(plan('ncAlignPlan', boxes, 'right')),
    [['a', 160, 0], ['b', 200, 100], ['c', 60, 200]]);
  eqArr('水平居中：中心都落在 130', xy(plan('ncAlignPlan', boxes, 'hcenter')),
    [['a', 80, 0], ['b', 100, 100], ['c', 30, 200]]);
  eqArr('顶对齐：三节点顶边都收到 0', xy(plan('ncAlignPlan', boxes, 'top')),
    [['a', 0, 0], ['b', 200, 0], ['c', 50, 0]]);
  eqArr('底对齐：底边都收到 220', xy(plan('ncAlignPlan', boxes, 'bottom')),
    [['a', 0, 180], ['b', 200, 140], ['c', 50, 200]]);
  eqArr('垂直居中：中心都落在 110', xy(plan('ncAlignPlan', boxes, 'vcenter')),
    [['a', 0, 90], ['b', 200, 70], ['c', 50, 100]]);

  ok(plan('ncAlignPlan', boxes.slice(0, 1), 'left').length === 0, '只有一个节点时不对齐（返回空）');
  ok(plan('ncAlignPlan', [], 'left').length === 0, '没有选中节点时返回空');
  ok(plan('ncAlignPlan', boxes, 'unknown').every((p, i) => p.x === boxes[i].x && p.y === boxes[i].y),
    '未知对齐方式时坐标原样返回（不改动）');

  /* 等间距：三节点，中间那个应落在两端之间且两侧间隙相等 */
  const hBoxes = [{ id: 'a', x: 0, y: 0, w: 100, h: 40 }, { id: 'b', x: 400, y: 10, w: 60, h: 40 }, { id: 'c', x: 900, y: 20, w: 100, h: 40 }];
  eqArr('水平等间距：中间节点落到 470（两侧各留 370 间隙）', xy(plan('ncDistributePlan', hBoxes, 'h')),
    [['b', 470, 10]]);
  const vBoxes = [{ id: 'a', x: 0, y: 0, w: 100, h: 40 }, { id: 'b', x: 10, y: 300, w: 100, h: 100 }, { id: 'c', x: 20, y: 800, w: 100, h: 20 }];
  eqArr('垂直等间距：中间节点落到 370（两侧各留 330 间隙）', xy(plan('ncDistributePlan', vBoxes, 'v')),
    [['b', 10, 370]]);

  /* 四节点：两端不动，两个中间项均分 */
  const four = [{ id: 'a', x: 0, y: 0, w: 100, h: 40 }, { id: 'b', x: 300, y: 0, w: 50, h: 40 },
                { id: 'c', x: 500, y: 0, w: 50, h: 40 }, { id: 'd', x: 1000, y: 0, w: 100, h: 40 }];
  eqArr('水平等间距（四个节点）：只挪中间两项', xy(plan('ncDistributePlan', four, 'h')),
    [['b', 367, 0], ['c', 683, 0]]);
  ok(plan('ncDistributePlan', four, 'h').every(p => p.id !== 'a' && p.id !== 'd'), '等间距分布时两端节点保持不动');
  ok(plan('ncDistributePlan', hBoxes.slice(0, 2), 'h').length === 0, '只有两个节点时不做等间距分布');

  /* 对齐 / 分布的结果会先按 24px 网格取整再落位（网格吸附开启时） */
  eq('ncSnapNum 把 25 吸到 24', snap(25), 24);
  eq('ncSnapNum 把 37 吸到 48', snap(37), 48);

  /* 分布后的间隙应当一致（容差 1px，来自逐项取整） */
  const mid = plan('ncDistributePlan', hBoxes, 'h')[0];
  const used = 60;
  const free = (900 - 100) - used;
  ok(Math.abs((mid.x - 100) - free / 2) <= 1 && Math.abs((900 - (mid.x + used)) - free / 2) <= 1,
    '水平等间距：两侧间隙相等（容差 1px）', mid.x);
}

console.log('\n[B] 界面接线');
{
  const has = (s, name) => ok(mod.indexOf(s) >= 0, name);
  has('八、布局与批量便捷工具', '模块头注释补了「布局与批量便捷工具」一节');
  has('selIds: []', '状态里新增多选集合 selIds');
  has('clip: null, clipAt: 0, undo: [], redo: [], marquee: null', '状态里新增剪贴板 / 撤销栈 / 框选');
  has('function ncAlignMenuItems()', '对齐与分布菜单条目集中定义（工具条与右键共用）');
  has('\u5de6\u5bf9\u9f50', '对齐菜单含「左对齐」');
  has('\u6c34\u5e73\u7b49\u95f4\u8ddd', '对齐菜单含「水平等间距」');
  has("ncNodeEl('ncAlignBtn').innerHTML = ico('alignL', 14)", '右下角工具条挂了「对齐」按钮');
  has("id=\"ncMarq\"", '画布世界层里准备了框选矩形层');
  has('function ncMoveDrag(e)', '拖动支持多选整体位移');
  has('if (NC.drag) ncMoveDrag(e)', '拖动在 document 上处理（鼠标移出画布也能收尾）');
  has('if (NC.marquee) ncEndMarquee()', '框选在 document 上收尾');
  has('input,textarea,select', 'Ctrl 点选不抢节点里输入框的焦点');
  has("e.key === 'Delete' || e.key === 'Backspace'", 'Delete / Backspace 删除选中节点');
  has("e.key === 'a' || e.key === 'A'", 'Ctrl+A 全选');
  has("e.key === 'c' || e.key === 'C'", 'Ctrl+C 复制');
  has("e.key === 'v' || e.key === 'V'", 'Ctrl+V 粘贴');
  has("e.key === 'd' || e.key === 'D'", 'Ctrl+D 创建副本');
  has("e.key === 'z' || e.key === 'Z'", 'Ctrl+Z 撤销');
  has("e.key === 'y' || e.key === 'Y'", 'Ctrl+Y 重做');
  has("e.shiftKey && (e.key === 'Z' || e.key === 'z')", 'Ctrl+Shift+Z 也能重做');
  has("it.key ? '<em class=\"nc-mk\" style=", '右键菜单右侧显示快捷键提示');
  const pushes = (mod.match(/ncPushUndo\(\)/g) || []).length;
  ok(pushes >= 8, '撤销栈入栈点覆盖添加 / 删除 / 粘贴 / 鼠标拖动 / 连线 / 布局 / 对齐 / 清空（' + pushes + ' 处）');
  ok(/ncPushState\(d\.snap\)/.test(mod), '鼠标拖动结束后把起点快照入撤销栈');
  const moveDragBody = grab('ncMoveDrag');
  const endDragBody = grab('ncEndDrag');
  ok(!/ncPush(?:Undo|State)\(/.test(moveDragBody), '高频拖动过程不逐帧压撤销栈');
  eq('一次拖动仅在结束时压入一次撤销快照', (endDragBody.match(/ncPushState\(/g) || []).length, 1);
}

console.log('\n[C] 单文件版同步');
{
  if (!fs.existsSync(SINGLE)) {
    console.log('  单文件版不在工作区根，跳过（不判失败）');
  } else {
    const single = fs.readFileSync(SINGLE, 'utf8');
    const MARK = '/* ===== js/nodecanvas.js ===== */';
    const at = single.indexOf(MARK);
    let s = at + MARK.length;
    if (single[s] === '\n') s += 1;
    const body = single.slice(s, single.indexOf('\n</script>', s));
    ok(body.replace(/\n+$/, '') === mod.replace(/\n+$/, ''), '单文件版 nodecanvas 段与工程版逐字节一致');
    ok(single.indexOf('ncAlignPlan') >= 0, '单文件版含对齐计算函数');
    ok(single.indexOf('nc-marq') >= 0, '单文件版含框选样式');
  }
}

console.log('\n[D] DOM 行为：快捷键隔离、撤销栈隔离与截断');
(async function domBehavior() {
  const { JSDOM, VirtualConsole } = require('jsdom');
  const vc = new VirtualConsole();
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  });
  const w = dom.window;
  if (w.document.readyState !== 'complete') {
    await new Promise(resolve => w.addEventListener('load', resolve, { once: true }));
  }
  /* 用替身观察“画布快捷键被谁接走”，不依赖真实节点渲染。 */
  w.eval(`
    NC.nodes = []; NC.edges = []; NC.selIds = []; NC.sel = null;
    NC.undo = []; NC.redo = [];
    if (!NC.mask) ncBuild();
    NC.mask.style.display = 'flex';
    undoStack.length = 0; redoStack.length = 0;
    pushUndo();                         /* 给表格全局栈放一个可观察的层 */
    window.__ncUndoCalls = 0;
    ncUndo = function () { window.__ncUndoCalls++; };
  `);
  const zEvt = new w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
  w.document.body.dispatchEvent(zEvt);
  let probe = w.eval('({ undo: undoStack.length, redo: redoStack.length, nc: window.__ncUndoCalls })');
  eq('画布打开时 Ctrl+Z 由画布接管', probe.nc, 1);
  eq('画布打开时 Ctrl+Z 不污染表格全局撤销栈', probe.undo, 1);
  eq('画布打开时 Ctrl+Z 不写表格全局重做栈', probe.redo, 0);

  /* 关掉节点工作区后，同一键必须回到表格全局历史。 */
  w.eval('NC.mask.style.display = "none"; window.__ncUndoCalls = 0;');
  w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  probe = w.eval('({ undo: undoStack.length, redo: redoStack.length, nc: window.__ncUndoCalls })');
  eq('画布关闭时 Ctrl+Z 不被画布接管', probe.nc, 0);
  eq('画布关闭时 Ctrl+Z 仍由表格全局撤销栈处理', probe.undo, 0);
  eq('画布关闭时表格 Ctrl+Z 正常写全局重做栈', probe.redo, 1);

  /* NC_UNDO_MAX 的实际截断，并同时确认 NC 栈操作不触碰表格栈。 */
  probe = w.eval(`(function () {
    undoStack.length = 0; redoStack.length = 0; pushUndo();
    NC.undo = []; NC.redo = [];
    for (var i = 0; i < 100; i++) ncPushState({ mark: i });
    return { ncLen: NC.undo.length, first: NC.undo[0].mark, last: NC.undo[NC.undo.length - 1].mark,
             globalUndo: undoStack.length, globalRedo: redoStack.length };
  })()`);
  eq('画布撤销栈超过上限后截断到 60', probe.ncLen, 60);
  eq('画布撤销栈截断时丢弃最早快照', probe.first, 40);
  eq('画布撤销栈截断后保留最新快照', probe.last, 99);
  eq('画布撤销栈入栈不污染表格全局撤销栈', probe.globalUndo, 1);
  eq('画布撤销栈入栈不污染表格全局重做栈', probe.globalRedo, 0);

  dom.window.close();
  console.log('\n=== 节点工作区便捷工具断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) { console.log('失败项：' + bad.join('；')); process.exit(1); }
})().catch(err => {
  console.error('DOM 行为断言异常：', err && err.stack ? err.stack : err);
  console.log('PASS ' + pass + ' / FAIL ' + (fail + 1));
  process.exit(1);
});
