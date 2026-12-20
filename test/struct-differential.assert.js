#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/struct-differential.assert.js —— 结构操作同步/异步的随机对拍
 * ---------------------------------------------------------------------------
 * 背景：S6.16 把插入/删除行列改成了异步分片版本，但此前只在**固定数据集**上
 *       比过结果。结构操作是本项目里最"重"的变换——它会把整张表重建成一张新表，
 *       任何一个坐标换算错误都会让数据错位（而且往往不报错，只是内容对不上）。
 * 本测试用**随机工作簿**逐个对拍四种结构操作的同步/异步结果：
 *       插入行 / 删除行 / 插入列 / 删除列。
 * 运行：node test/struct-differential.assert.js
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  toast() {}, esc(s) { return String(s == null ? '' : s); },
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'structure.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx, { filename: 'struct-differential(vm)' });
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const ROWS = 40, COLS = 6;
let seed = 1;
const R = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

/* 造随机工作簿：两张表，字段尽量多样 */
function buildRandom() {
  run(`sheets=[mkSheet("甲"),mkSheet("乙")];curSheet=0;setGridRows(${ROWS + 10});`);
  for (let si = 0; si < 2; si++) {
    run('curSheet=' + si + ';');
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const k = R();
      if (k < 0.25) continue;
      const o = ctx.ensureCell(r, c); o.f = '';
      o.v = (R() < 0.4) ? String((R() * 1000) | 0) : ('文本' + r + '_' + c);
      if (R() < 0.18) o.f = '=SUM(A1:B' + (r + 1) + ')';
      if (R() < 0.15) o.s = ctx.internStyle({ b: 1, bg: '#ff0' });
      if (R() < 0.12) o.cmt = '注' + r;
      if (R() < 0.10) o.link = 'https://x.test/' + r;
    }
    run('CS()._store.compact();');
  }
}
/* 抓取整簿所有非空格的完整内容（按坐标排序）——结构操作会改变表尺寸，
   所以不能用固定网格去比。 */
function dumpAll() {
  const out = [];
  const n = run('sheets.length');
  for (let si = 0; si < n; si++) {
    run('curSheet=' + si + ';');
    const st = ctx.CS()._store;
    const rows = [];
    st.each(function (r, c, o) {
      rows.push(r + '_' + c + '|' + String(st.readV(r, c)) + '|' + String(st.readF(r, c)) +
        '|' + JSON.stringify(st.readS(r, c)) + '|' + st.readCmt(r, c) + '|' + st.readLink(r, c));
    });
    rows.sort();
    out.push('表' + si + '|' + rows.join(';'));
  }
  return out.join('\n');
}

const OPS = [
  { name: '插入行', sync: (at, n) => run(`insertRows(${at},${n})`), async: (at, n) => ctx.insertRowsAsync(at, n, {}) },
  { name: '删除行', sync: (at, n) => run(`deleteRows(${at},${n})`), async: (at, n) => ctx.deleteRowsAsync(at, n, {}) },
  { name: '插入列', sync: (at, n) => run(`insertCols(${at},${n})`), async: (at, n) => ctx.insertColsAsync(at, n, {}) },
  { name: '删除列', sync: (at, n) => run(`deleteCols(${at},${n})`), async: (at, n) => ctx.deleteColsAsync(at, n, {}) },
  /* B7：插入单元格右移/下移（作用于选区）此前无随机对拍 */
  { name: '插入单元格右移', sync: () => { run('sel={r1:2,c1:1,r2:5,c2:3};'); run('insertCellsShiftRight()'); },
    async: () => { run('sel={r1:2,c1:1,r2:5,c2:3};'); return ctx.insertCellsShiftRightAsync({}); } },
  { name: '插入单元格下移', sync: () => { run('sel={r1:2,c1:1,r2:5,c2:3};'); run('insertCellsShiftDown()'); },
    async: () => { run('sel={r1:2,c1:1,r2:5,c2:3};'); return ctx.insertCellsShiftDownAsync({}); } }
];

(async () => {
  const BATCHES = Number(process.env.RS_DIFF_BATCHES || 30);
  for (const op of OPS) {
    let same = 0, undoOk = 0;
    for (let b = 0; b < BATCHES; b++) {
      const sd = 5000 + b * 104729 + op.name.length;
      seed = sd; buildRandom();
      const at = 2 + ((R() * 10) | 0);
      const n = 1 + ((R() * 4) | 0);
      const before = dumpAll();
      op.sync(at, n);
      const syncState = dumpAll();
      seed = sd; buildRandom();
      await op.async(at, n);
      const asyncState = dumpAll();
      if (syncState === asyncState) same++;
      ctx.undo();
      if (dumpAll() === before) undoOk++;
    }
    ok(same === BATCHES, op.name + '：' + BATCHES + ' 批随机工作簿上同步与异步结果逐格一致',
      { same: same, batches: BATCHES });
    ok(undoOk === BATCHES, op.name + '：异步执行后撤销能回到操作前',
      { undoOk: undoOk, batches: BATCHES });
  }

  /* B6（S6.50）：块对齐零拷贝搬移路径 —— 100 行对齐 + live 活对象覆盖。
     与上面的普通对拍互补：那里 at/n 非对齐且 compact 后无 live，走的是逐格路径；
     这里强制对齐块并保留 live 活对象，块引用 splice 与 live 重映射才真正被执行。 */
  {
    const B6 = Number(process.env.RS_DIFF_BATCHES || 30);
    const B6OPS = [
      { name: '插入行（块对齐）', at: 100, n: 100, fn: (at, n) => run(`insertRows(${at},${n})`), afn: (at, n) => ctx.insertRowsAsync(at, n, {}) },
      { name: '插入行（块对齐，末尾）', at: 200, n: 100, fn: (at, n) => run(`insertRows(${at},${n})`), afn: (at, n) => ctx.insertRowsAsync(at, n, {}) },
      { name: '删除行（块对齐）', at: 100, n: 100, fn: (at, n) => run(`deleteRows(${at},${n})`), afn: (at, n) => ctx.deleteRowsAsync(at, n, {}) },
      { name: '删除行（块对齐，开头）', at: 0, n: 100, fn: (at, n) => run(`deleteRows(${at},${n})`), afn: (at, n) => ctx.deleteRowsAsync(at, n, {}) },
      { name: '插入列（整块搬移）', at: 3, n: 2, fn: (at, n) => run(`insertCols(${at},${n})`), afn: (at, n) => ctx.insertColsAsync(at, n, {}) },
      { name: '删除列（整块搬移）', at: 2, n: 3, fn: (at, n) => run(`deleteCols(${at},${n})`), afn: (at, n) => ctx.deleteColsAsync(at, n, {}) }
    ];
    for (const op of B6OPS) {
      let same = 0, undoOk = 0, liveSeen = 0;
      for (let b = 0; b < B6; b++) {
        const sd = 7000 + b * 104729 + op.name.length;
        seed = sd;
        run(`sheets=[mkSheet("甲"),mkSheet("乙")];curSheet=0;setGridRows(260);`);
        for (let si = 0; si < 2; si++) {
          run('curSheet=' + si + ';');
          for (let r = 0; r < 260; r++) for (let c = 0; c < 6; c++) {
            if (R() < 0.5) continue;
            const o = ctx.ensureCell(r, c); o.f = '';
            o.v = (R() < 0.4) ? String((R() * 1000) | 0) : ('文本' + r + '_' + c);
            if (R() < 0.15) o.f = '=SUM(A1:B' + (r + 1) + ')';
            if (R() < 0.1) o.s = ctx.internStyle({ b: 1 });
          }
          /* 不 compact：保留 live 活对象，重映射路径才被执行 */
        }
        if (run('sheets[0]._store.live.size') > 0 || run('sheets[1]._store.live.size') > 0) liveSeen++;
        const before = dumpAll();
        op.fn(op.at, op.n);
        const syncState = dumpAll();
        seed = sd;
        run(`sheets=[mkSheet("甲"),mkSheet("乙")];curSheet=0;setGridRows(260);`);
        for (let si = 0; si < 2; si++) {
          run('curSheet=' + si + ';');
          for (let r = 0; r < 260; r++) for (let c = 0; c < 6; c++) {
            if (R() < 0.5) continue;
            const o = ctx.ensureCell(r, c); o.f = '';
            o.v = (R() < 0.4) ? String((R() * 1000) | 0) : ('文本' + r + '_' + c);
            if (R() < 0.15) o.f = '=SUM(A1:B' + (r + 1) + ')';
            if (R() < 0.1) o.s = ctx.internStyle({ b: 1 });
          }
        }
        await op.afn(op.at, op.n);
        const asyncState = dumpAll();
        if (syncState === asyncState) same++;
        ctx.undo();
        if (dumpAll() === before) undoOk++;
      }
      ok(same === B6, op.name + '：' + B6 + ' 批随机工作簿上同步与异步结果逐格一致',
        { same: same, batches: B6 });
      ok(undoOk === B6, op.name + '：异步执行后撤销能回到操作前', { undoOk: undoOk, batches: B6 });
      ok(liveSeen === B6, op.name + '：（自检）批内确实存在 live 活对象', { liveSeen: liveSeen, batches: B6 });
    }
  }

  /* 自检：随机工作簿确实有内容（否则「都等于空」也会一致） */
  {
    seed = 5000; buildRandom();
    const d = dumpAll();
    ok(d.split(';').length > 20, '（自检）随机工作簿确实有大量内容');
  }

  console.log('\n=== 结构操作同步/异步随机对拍断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
