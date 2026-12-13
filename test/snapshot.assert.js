#!/usr/bin/env node
/* ===========================================================================
 * test/snapshot.assert.js —— S4.1 流式快照断言
 * ---------------------------------------------------------------------------
 * 目标：证明「按行块流式生成 JSON」（SheetStore.jsonCells / snapshotJSON）
 *       与原先「toPlain() 物化整簿对象 + JSON.stringify」的输出逐字节一致，
 *       从而保证 snapshot() / restore() 的外部 JSON 契约（字段顺序、空值、错误、
 *       样式、键序）在提速的同时完全不变。
 *
 * 覆盖易翻车的几类边界：
 *   · 文本含逗号 / 双引号 / 反斜杠（转义必须与 JSON.stringify 一致）；
 *   · 数值与浮点、公式格、批注、错误码、超链接、共享冻结样式；
 *   · 「活对象」与「分块缓冲」混合（compact 前后）都要并入同一遍遍历；
 *   · 值为空的活对象仍算一个键（与旧实现一致）；
 *   · 键按 (行,列) 升序、cells 恒为工作表对象最后字段、单元格恒为 6 个字段；
 *   · 快照 → restore → 快照 往返字符串稳定。
 *
 * 运行：node test/snapshot.assert.js
 * 依赖：jsdom（装在同级或 _verify/node_modules 下；不可用时明确跳过，不判失败）
 * =========================================================================== */
'use strict';
const path = require('path');

let jsdom = null;
(function resolveJsdom() {
  const cands = [
    'jsdom',
    path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom'),
  ];
  for (const c of cands) { try { jsdom = require(c); return; } catch (e) { /* 继续找 */ } }
})();
if (!jsdom) { console.log('流式快照断言：未安装 jsdom，跳过（不判失败）'); process.exit(0); }
const { JSDOM, VirtualConsole } = jsdom;

const ROOT = path.resolve(__dirname, '..');
const PROJECT = path.join(ROOT, 'index.html');

/* 在页面里执行：造数据 → 三条路径互证。
   含引号/反斜杠的文本用 String.fromCharCode 拼出，避免多层字符串转义带来的歧义。 */
const SRC = `(function(){
  var pass = 0, fail = 0, bad = [];
  function ok(good, name, detail) { if (good) pass++; else { fail++; bad.push(name + (detail ? ' → ' + detail : '')); } }

  /* 参考实现：S4.1 之前 snapshot() 的原样写法（整簿物化 + JSON.stringify） */
  function legacySnapshot(){
    var arr = [], i, k, sh, o;
    for (i = 0; i < sheets.length; i++) {
      sh = sheets[i]; o = {};
      for (k in sh) if (k !== 'cells' && k.charAt(0) !== '_') o[k] = sh[k];
      o.cells = sh._store.toPlain();
      arr.push(o);
    }
    return JSON.stringify({ sheets: arr, cur: curSheet });
  }

  var BS = String.fromCharCode(92), Q = String.fromCharCode(34);
  var WEIRD = '文本,含' + Q + '引号' + Q + '与' + BS + '反斜杠';

  /* --- 造数据：文本 / 数值 / 浮点 / 公式 / 样式 / 批注 / 错误 / 链接 --- */
  sheets = [mkSheet('Sheet1')]; curSheet = 0;
  var s = CS();
  s.cw = { 2: 120 }; s.rh = { 3: 40 }; s.freeze = { r: 1, c: 1 };
  s.merges = [{ r1: 0, c1: 0, r2: 0, c2: 1 }];
  ensureCell(0,0).v = WEIRD;
  ensureCell(0,1).v = 12345;
  ensureCell(0,2).v = 3.1415926;
  ensureCell(1,0).v = 2; ensureCell(1,0).f = '=A2*2';
  ensureCell(1,1).s = internStyle({ col: '#ff0000', b: 1 });
  ensureCell(1,2).cmt = '批注:含,逗号';
  ensureCell(2,0).err = '#DIV/0!';
  ensureCell(2,1).link = 'https://a.example/b?x=1&y=2';
  ensureCell(4,4).s = internStyle({ i: 1 });
  s._store.compact();                                     /* 以上格子落进分块缓冲 */
  ensureCell(6,0).v = '缓冲区之后的活对象';                    /* 这些留在 live 里 */
  ensureCell(6,1).f = '=A7';

  /* --- 1. cells 级：流式拼接与 JSON.stringify(toPlain()) 逐字节一致 --- */
  var cellStream = s._store.jsonCells();
  var cellLegacy = JSON.stringify(s._store.toPlain());
  ok(cellStream === cellLegacy, 'jsonCells 与 JSON.stringify(toPlain()) 逐字节一致',
     'stream=' + cellStream.length + ' legacy=' + cellLegacy.length);

  /* --- 2. 单表整簿：流式与旧实现逐字节一致 --- */
  var liveSnap = snapshot();
  ok(liveSnap === legacySnapshot(), '单表现存状态：流式快照与旧实现逐字节一致');
  ok(snapshot() === liveSnap, '同一状态两次快照完全一致');
  ok(JSON.stringify(JSON.parse(liveSnap)) === liveSnap, '单表规范化自洽（parse→stringify 与原文一致）');

  /* --- 3. 多工作表 --- */
  sheets.push(mkSheet('Sheet2')); curSheet = 1;
  ensureCell(0,0).v = '工作表二';
  ensureCell(0,1).s = internStyle({ i: 1 });              /* 跨表复用同款冻结样式 */
  var multi = snapshot();
  ok(multi === legacySnapshot(), '多工作表：流式快照与旧实现逐字节一致');
  ok(JSON.stringify(JSON.parse(multi)) === multi, '规范化自洽：parse→stringify 与原文一致');

  /* --- 4. 键序 / 字段序 / cells 位置 --- */
  var p = JSON.parse(multi);
  var ks = Object.keys(p.sheets[0].cells);
  var ordered = ks.length > 0, pr = -1, pc = -1;
  for (var i = 0; i < ks.length; i++) {
    var u = ks[i].indexOf('_'), r = +ks[i].slice(0, u), c = +ks[i].slice(u + 1);
    if (r < pr || (r === pr && c <= pc)) ordered = false;
    pr = r; pc = c;
  }
  ok(ordered, 'cells 键按 (行,列) 升序', ks.slice(0, 8).join(' '));
  var shKeys = Object.keys(p.sheets[0]);
  ok(shKeys[shKeys.length - 1] === 'cells', 'cells 恒为工作表对象最后一个字段', shKeys.join(','));
  function fieldsOf(k) { var o = p.sheets[0].cells[k]; return o ? Object.keys(o).join(',') : '(缺)'; }
  ok(fieldsOf(ks[0]) === 'v,f,s,cmt', '普通单元格省略空 err/link，字段顺序保持 v,f,s,cmt', fieldsOf(ks[0]));
  ok(fieldsOf('1_0') === 'v,f,s,cmt' && fieldsOf('1_1') === 'v,f,s,cmt' &&
     fieldsOf('1_2') === 'v,f,s,cmt' && fieldsOf('2_0') === 'v,f,s,cmt,err' &&
     fieldsOf('2_1') === 'v,f,s,cmt,link' && fieldsOf('6_1') === 'v,f,s,cmt',
     '公式/样式/批注/错误/链接/活公式格字段齐全');

  /* --- 5. 取值等价（转义 / 样式 / 链接 / 错误码） --- */
  ok(p.sheets[0].cells['0_0'].v === WEIRD, '含双引号与反斜杠的文本转义正确');
  ok(p.sheets[0].cells['0_1'].v === 12345 && p.sheets[0].cells['0_2'].v === 3.1415926,
     '数值与浮点原样序列化');
  var sty = p.sheets[0].cells['1_1'];
  ok(sty.s && sty.s.col === '#ff0000' && sty.s.b === 1, '冻结样式随快照完整序列化');
  ok(p.sheets[0].cells['1_0'].f === '=A2*2', '公式原文保留');
  ok(p.sheets[0].cells['2_1'].link === 'https://a.example/b?x=1&y=2', '超链接字段原样保留');
  ok(p.sheets[0].cells['2_0'].err === '#DIV/0!', '错误码字段原样保留');
  ok(p.sheets[0].cw['2'] === 120 && p.sheets[0].rh['3'] === 40 &&
     p.sheets[0].freeze.r === 1 && p.sheets[0].freeze.c === 1, '工作表元数据完整保留');

  /* --- 6. 快照 → restore → 快照 往返稳定 --- */
  restore(multi);
  ok(snapshot() === multi, 'restore 后重新快照与原文一致（键序稳定）');

  /* --- 7. 值为空的活对象仍算一个键（与旧实现一致） ---
     注：既有行为（非 S4.1 引入）——全空对象写进分块缓冲后不再算键，
     所以它不会在 restore 往返后保留；这里只断言「当前状态的快照」把它算作一个键。 */
  curSheet = 0;
  ensureCell(7,7);
  var withEmpty = snapshot();
  ok(withEmpty === legacySnapshot(), '含空活对象时：流式与旧实现仍逐字节一致');
  var e = JSON.parse(withEmpty).sheets[0].cells['7_7'];
  ok(e && e.v === '' && e.f === '' && e.s === null && e.cmt === '' && e.err == null && !e.link,
     '空活对象字段为默认空值且省略空 err/link', e ? Object.keys(e).join(',') : '(缺)');

  return { pass: pass, fail: fail, bad: bad };
})()`;

JSDOM.fromFile(PROJECT, {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    let r;
    try { r = w.eval(SRC); }
    catch (e) { console.error('流式快照断言执行异常：' + (e && e.message ? e.message : e)); process.exit(1); }
    console.log('\n=== S4.1 流式快照断言 ===');
    console.log('PASS ' + r.pass + ' / FAIL ' + r.fail);
    if (r.fail) { console.log('失败项：'); r.bad.forEach(b => console.log('  · ' + b)); }
    process.exit(r.fail ? 1 : 0);
  }, 600);
  if (w.document.readyState === 'complete') run(); else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
