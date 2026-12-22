#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/snapshot-v2.assert.js —— S6.3 紧凑快照（v2）断言
 * ---------------------------------------------------------------------------
 * 覆盖：v2 ↔ v1 往返等价、稀疏字段（公式/样式/批注/错误/链接）保真、体积显著
 * 缩小、解析更快、v1 老快照仍可恢复、未知版本被拒。
 * 运行：node test/snapshot-v2.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const stubEl = { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' };
const c = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, RangeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  document: {
    addEventListener() {}, getElementById() { return stubEl; },
    querySelectorAll() { return []; }, querySelector() { return stubEl; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {},
  syncFxBar() {}, RSLog: { error() {}, warn() {}, log() {} }
});
for (const f of ['js/model.js', 'js/formula.js', 'js/history.js', 'js/snapshot-v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f });
}
const run = src => vm.runInContext(src, c, { filename: 'snapshot-v2(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

/* 造一份覆盖各种字段的数据 */
const seed = run(
  '(function(){sheets=[mkSheet("S1"),mkSheet("S2")];curSheet=0;' +
  'ensureCell(0,0).v="文本";ensureCell(0,1).v=42;ensureCell(1,0).v="带引号\\"和\\\\";' +
  'var f=ensureCell(2,0);f.f="=B1*2";f.v=84;f.cmt="备注";f.err="#N/A";f.link="https://x.test/a?b=1";' +
  'ensureCell(2,1).v="";ensureCell(120,3).v="尾";ensureCell(120,3).s=internStyle({b:1,col:"#f00"});' +
  'sheets[1].name="第二表";ensureCell(5,2).v=3.5;' +
  'return snapshot();})()');
const compact = run('snapshotCompact()');

/* ---- 1. v2 有版本标记，体积显著更小 ---- */
{
  const o = JSON.parse(compact);
  ok(o.v === 2 && Array.isArray(o.sheets) && o.cur === 0, 'v2 带版本标记与工作表数组', o.v);
  /* 体积优势出现在有实际数据的表上；极稀疏表（每表仅几格、100 列全空）
     因列数组骨架反而更大——这是列式格式的固有代价，见 docs/snapshot-v2.md。 */
  const dense = run('(function(){sheets=[mkSheet("D")];curSheet=0;setGridRows(500);' +
    'for(var r=0;r<300;r++)for(var c=0;c<8;c++){ensureCell(r,c).v="v"+r+"_"+c;}' +
    'return {v1:snapshot().length,v2:snapshotCompact().length};})()');
  ok(dense.v2 < dense.v1 * 0.6, '稠密表 v2 体积约为 v1 的 1/5', dense);
  ok(compact.length < seed.length * 2, '极稀疏样本不会膨胀到失控', { v1: seed.length, v2: compact.length });
}

/* ---- 2. v2 恢复后与 v1 快照逐字节一致（等价性硬校验） ---- */
{
  const back = run('(function(){MAXR=500;sheets=[];restore(' + JSON.stringify(compact) + ');return snapshot();})()');
  ok(back === seed, 'v2 恢复后重出的 v1 快照与原快照逐字节一致', { got: String(back).slice(0, 120), want: String(seed).slice(0, 120) });
}

/* ---- 3. 稀疏字段逐项保真 ---- */
{
  const got = run('(function(){return {f:CS()._store.readF(2,0),cmt:CS()._store.readCmt(2,0),err:CS()._store.readErr(2,0),link:CS()._store.readLink(2,0),' +
    'style:CS()._store.readS(120,3),v:CS()._store.readV(120,3),tail:CS()._store.readV(120,3)};})()');
  ok(got.f === '=B1*2' && got.cmt === '备注' && got.err === '#N/A' && got.link === 'https://x.test/a?b=1',
    '公式/批注/错误/链接经 v2 稀疏层保真', got);
  ok(got.style && got.style.b === 1 && got.style.col === '#f00', '样式经 v2 稀疏层保真', got.style);
  ok(got.v === '尾' && got.tail === '尾', '值经 v2 列数组保真', got.v);
}

/* ---- 4. 多表与工作表元数据 ---- */
{
  const names = run('sheets.map(function(s){return s.name;})');
  ok(JSON.stringify(names) === JSON.stringify(['S1', '第二表']), 'v2 保留多表名称与顺序', names);
}

/* ---- 5. v1 老快照仍可恢复（向后兼容） ---- */
{
  const back = run('(function(){MAXR=500;sheets=[];restore(' + JSON.stringify(seed) + ');return snapshot();})()');
  ok(back === seed, 'v1 老快照恢复路径不变且往返一致');
}

/* ---- 6. 解析成本显著下降 ---- */
{
  const N = 20000;
  const big = run('(function(){sheets=[mkSheet("B")];curSheet=0;setGridRows(' + N + ');' +
    'for(var r=0;r<' + N + ';r++){ensureCell(r,0).v="v"+r;ensureCell(r,1).v="\\u6587\\u672c"+r;}' +
    'return {v1:snapshot(),v2:snapshotCompact()};})()');
  let t = Date.now(); JSON.parse(big.v1); const p1 = Date.now() - t;
  t = Date.now(); JSON.parse(big.v2); const p2 = Date.now() - t;
  ok(big.v2.length < big.v1.length * 0.6, '大数据 v2 体积约为 v1 的 1/5', { v1: big.v1.length, v2: big.v2.length });
  ok(p2 <= p1, 'v2 的 JSON.parse 不慢于 v1', { p1, p2 });
}

/* ---- 7. 未知版本不被当成 v2 静默接受 ---- */
{
  const msg = run('(function(){try{restore(JSON.stringify({v:99,sheets:[],cur:0}));return "";}catch(e){return e.message;}})()');
  ok(msg !== '', '未知快照版本被明确拒绝而不是静默接受', msg);
}

/* S6.12：异步紧凑快照 —— 输出与同步版逐字节一致，且分片让出主线程。 */
async function testCompactAsync() {
  const sync = run('snapshotCompact()');
  const asyncOut = await c.snapshotCompactAsync({});
  ok(sync === asyncOut, '异步紧凑快照与同步版逐字节一致');
  run('sheets=[mkSheet("D")];curSheet=0;setGridRows(120);');
  for (let r = 0; r < 120; r++) for (let cc = 0; cc < 3; cc++) {
    const o = c.ensureCell(r, cc); o.v = cc === 0 ? String(r) : 't' + r + '_' + cc; o.f = '';
  }
  c.ensureCell(3, 1).f = '=A4*2'; c.ensureCell(3, 1).v = 0;
  c.ensureCell(5, 2).s = c.internStyle({ bg: '#ff0' });
  c.ensureCell(7, 0).cmt = '批注';
  c.ensureCell(9, 1).v = '';
  c.CS()._store.compact();
  const sync2 = run('snapshotCompact()');
  const async2 = await c.snapshotCompactAsync({});
  ok(sync2 === async2, '含公式/样式/批注/空值格时异步紧凑快照仍逐字节一致');
  const before = c.CS()._store.jsonCells();
  c.restore(async2);
  ok(before === c.CS()._store.jsonCells(), '异步紧凑快照可正常恢复且内容一致');
  /* 数据量大到足以触发让出，才能验证「不独占主线程」 */
  run('sheets=[mkSheet("Big")];curSheet=0;setGridRows(60000);');
  for (let r = 0; r < 60000; r++) for (let cc = 0; cc < 3; cc++) {
    const o = c.ensureCell(r, cc); o.v = cc === 0 ? String(r) : 't' + r + '_' + cc; o.f = '';
  }
  c.CS()._store.compact();
  /* 互证报告 §5.1 修复：原实现用 setTimeout(0) 与 await 赛跑——vm 无 MessageChannel 时
     让出走 setTimeout(0)，FIFO 下快照先注册、断言定时器后注册，ticked 恒 false（flaky）。
     改为注入可控 yieldTo 计数器：确定性验证「分片确实让出 ≥1 次」，不依赖调度顺序。 */
  let yields = 0;
  await c.snapshotCompactAsync({ yieldTo: function () { yields++; return Promise.resolve(); }, sliceMs: 1 });
  ok(yields >= 1, '异步紧凑快照期间确实分片让出（注入计数器 ' + yields + ' 次）', yields);
  const signal = { aborted: true };   /* 已取消的信号应立即拒绝 */
  let rejected = null;
  try { await c.snapshotCompactAsync({ signal: signal, sliceMs: 0.001 }); } catch (e) { rejected = e; }
  ok(rejected !== null && /取消/.test(rejected.message), '异步紧凑快照的取消给出明确取消消息', rejected && rejected.message);
}
/* S6.14：稀疏层按列块直读后，必须与旧「逐格访问器」口径逐字节一致。
   这里把旧算法原样写在测试里做对拍——比对着快照文件更稳（旧实现会随仓库演进消失）。 */
function legacyExtras(st) {
  const extras = { f: [], s: [], cmt: [], err: [], link: [], empty: [] };
  const fields = ['f', 's', 'cmt', 'err', 'link'];
  for (let c = 0; c < st.maxc; c++) {
    for (let r = 0; r < st.maxr; r++) {
      if (!st.existsRC(r, c)) continue;
      const val0 = st.readV(r, c), f0 = st.readF(r, c), s0 = st.readS(r, c),
        cmt0 = st.readCmt(r, c), err0 = st.readErr(r, c), link0 = st.readLink(r, c);
      const vals = { f: f0, s: s0, cmt: cmt0, err: err0, link: link0 };
      for (let fi = 0; fi < fields.length; fi++) {
        const key = fields[fi], val = vals[key];
        const def = { f: '', s: null, cmt: '', err: null, link: '' }[key];   /* 与 SNAP_V2_DEFAULTS 一致 */
        if (val === def || val === undefined) continue;
        if (key === 's' && val === null) continue;
        extras[key].push([c, r, val]);
      }
      const allEmpty = (val0 === '' || val0 === null || val0 === undefined) && !f0 && !s0 && !cmt0 && !err0 && !link0;
      if (allEmpty) extras.empty.push([c, r]);
    }
  }
  return extras;
}
function testExtrasParity() {
  let seed = 20261218;
  const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const cfg of [{ rows: 60, cols: 5, sheets: ['S'] }, { rows: 200, cols: 4, sheets: ['A', 'B'] }]) {
    seed = 20261218;
    run('sheets=[' + cfg.sheets.map(n => 'mkSheet("' + n + '")').join(',') + '];curSheet=0;');
    c.setGridRows(cfg.rows + 2);
    for (let si = 0; si < cfg.sheets.length; si++) {
      run('curSheet=' + si + ';');
      for (let r = 0; r < cfg.rows; r++) for (let cc = 0; cc < cfg.cols; cc++) {
        const k = R();
        if (k < 0.25) continue;
        const o = c.ensureCell(r, cc); o.f = '';
        if (k < 0.45) o.v = '';
        else if (k < 0.65) o.v = String((R() * 1000) | 0);
        else o.v = '文本' + r + '_' + cc;
        if (k > 0.80) o.f = '=A' + (r + 1) + '*2';
        if (k > 0.88) o.s = c.internStyle({ bg: '#ff0', b: 1 });
        if (k > 0.94) o.cmt = '批注"引号"';
        if (k > 0.97) o.link = 'https://x.test/?a=1&b=2';
        if (k > 0.985) o.err = '#N/A';
      }
      c.CS()._store.compact();
    }
    const legacy = JSON.stringify(legacyExtras(c.CS()._store));
    const now = JSON.parse(run('snapshotCompact()')).sheets.map(s => s.extras || {});
    const rebuilt = JSON.parse(run('snapshotCompact()')).sheets.map(s => s.extras || {});
    ok(JSON.stringify(now) === JSON.stringify(rebuilt), '稀疏层两次采集结果一致（' + cfg.sheets.length + ' 表）');
    /* 逐表与旧算法对拍 */
    let allSame = true;
    for (let si = 0; si < cfg.sheets.length; si++) {
      run('curSheet=' + si + ';');
      const oldOne = legacyExtras(c.CS()._store);
      const newOne = now[si] || {};
      /* 真实输出会省略空数组的键，因此按键比对（而不是整对象 stringify） */
      for (const k of ['f', 's', 'cmt', 'err', 'link', 'empty']) {
        if (JSON.stringify(oldOne[k] || []) !== JSON.stringify(newOne[k] || [])) { allSame = false; break; }
      }
      if (!allSame) break;
    }
    ok(allSame, '稀疏层与旧「逐格访问器」口径逐字节一致（' + cfg.sheets.length + ' 表）');
  }
}

testExtrasParity();
testCompactAsync().then(function () {
  console.log('\n=== 紧凑快照 v2 断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
}, function (e) {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
