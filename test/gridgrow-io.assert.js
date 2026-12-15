#!/usr/bin/env node
'use strict';
/* 3000 行端到端导入：默认 500 行不被截断，当前流式路径按需扩容。 */
const path = require('path');
function resolveJsdom() {
  for (const c of ['jsdom', path.join(__dirname, 'node_modules', 'jsdom'), path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')]) {
    try { return require(c); } catch (e) {}
  }
  console.error('× 需要 jsdom'); process.exit(2);
}
const { JSDOM, VirtualConsole } = resolveJsdom();
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(good, name, detail) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function waitFor(cond, ms) {
  return new Promise(function (resolve, reject) {
    const start = Date.now();
    (function tick() {
      let value = false;
      try { value = cond(); } catch (e) {}
      if (value) return resolve(value);
      if (Date.now() - start > ms) return reject(new Error('等待超时'));
      setTimeout(tick, 50);
    })();
  });
}
function mkCsv(rows, cols) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    const line = [];
    for (let c = 0; c < cols; c++) line.push(r === 0 ? '列' + (c + 1) : String(r * cols + c));
    out.push(line.join(','));
  }
  return out.join('\n') + '\n';
}
(async () => {
  const errors = [], vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e && e.message ? e.message : e)));
  const dom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  });
  const w = dom.window;
  await new Promise(resolve => {
    const done = () => setTimeout(resolve, 300);
    if (w.document.readyState === 'complete') done(); else w.addEventListener('load', done);
  });
  const countCells = () => w.eval('(function(){var n=0;CS()._store.each(function(){n++});return n})()');
  ok(w.eval('MAXR') === 500, '默认行上限 500', w.eval('MAXR'));
  w.eval('BE.on=false');
  w.__growFile = new w.File([mkCsv(3000, 4)], 'grow.csv', { type: 'text/csv' });
  w.importCsvFile(w.__growFile);
  let completed = true;
  try { await waitFor(() => w.eval('MAXR') >= 3000 && countCells() >= 12000, 25000); }
  catch (e) { completed = false; }
  ok(completed && w.eval('MAXR') === 3000, '行上限按需扩容到 3000', w.eval('MAXR'));
  const count = countCells();
  ok(count === 12000, '3000 行 × 4 列全部写入工作表', count);
  const last = w.eval('(function(){var c=getCell(2999,3);return c?String(c.v):"<null>"})()');
  ok(last === String(2999 * 4 + 3), '第 3000 行读回正确', last);
  const first = w.eval('(function(){var c=getCell(1,0);return c?String(c.v):"<null>"})()');
  ok(first === '4', '第 2 行读回正确', first);
  ok(w.eval('GRID_CELL_HARD') === 2000000, '格数硬顶常量就位', w.eval('GRID_CELL_HARD'));

  /* 超过 1 MiB 的回退路径：尾块不得与上一块重叠而重复导入。 */
  w.__largeFile = new w.File([mkCsv(100000, 4)], 'grow-large.csv', { type: 'text/csv' });
  w.importCsvFile(w.__largeFile);
  let largeDone = true;
  try { await waitFor(() => !w.eval('impBusy') && w.eval('MAXR') >= 100000, 60000); }
  catch (e) { largeDone = false; }
  ok(largeDone && countCells() === 400000, '10 万行多 MiB 文件不重复、不截断', largeDone ? countCells() : '等待超时');
  const largeLast = w.eval('(function(){var c=getCell(99999,3);return c?String(c.v):"<null>"})()');
  ok(largeLast === '399999', '回退尾块最后一行保持正确', largeLast);
  ok(errors.length === 0, '加载与导入过程无脚本错误', errors.slice(0, 2).join(' | '));
  console.log('\n=== 容量扩容端到端断言汇总 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
