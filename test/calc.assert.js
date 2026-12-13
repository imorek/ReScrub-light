#!/usr/bin/env node
/* ===========================================================================
 * test/calc.assert.js —— P3-S3 依赖图与增量重算断言
 * ---------------------------------------------------------------------------
 * 在 jsdom 里真机加载工程版，在页面上下文里操作真实的 setCellInput / recalcAll，
 * 验证 S3「依赖图 + 值缓存 + 增量重算」的语义：
 *   · 链式 / 区域 / 深链依赖：改一个上游，下游自动更新，无需显式 recalcAll；
 *   · 上游错误沿引用链传播；环（自引用 / 相互引用）返回 0 且不卡死；
 *   · 随机编辑后的增量结果，与一次 recalcAll 全量重算逐格一致；
 *   · 把公式改回普通值会解除依赖；撤销后再编辑依赖图能自愈；
 *   · 依赖图落在下划线字段上，不污染外部 snapshot。
 * 运行：node test/calc.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');

function resolveJsdom() {
  for (const c of ['jsdom', path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')]) {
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

const SRC = `(function () {
  var out = {};
  function fresh() { sheets = [mkSheet('T')]; curSheet = 0; }
  function val(r, c) { var ct = getCell(r, c); return ct ? ct.v : undefined; }
  function err(r, c) { var ct = getCell(r, c); return ct ? ct.err : undefined; }

  /* 1. 链式依赖：改 A1 → B1、C1 自动更新 */
  fresh();
  setCellInput(0, 0, '1');
  setCellInput(0, 1, '=A1*2');
  setCellInput(0, 2, '=B1+A1');
  out.chain0 = [val(0, 1), val(0, 2)];
  setCellInput(0, 0, '5');
  out.chain1 = [val(0, 1), val(0, 2)];

  /* 2. 区域依赖：SUM 区域内的格子变化会触发重算 */
  fresh();
  setCellInput(0, 0, '1'); setCellInput(1, 0, '2'); setCellInput(2, 0, '3');
  setCellInput(0, 3, '=SUM(A1:A3)');
  out.sum0 = val(0, 3);
  setCellInput(1, 0, '20');
  out.sum1 = val(0, 3);

  /* 3. 深链（6 级）：一次编辑后末端同步到位 */
  fresh();
  setCellInput(0, 0, '1');
  setCellInput(0, 1, '=A1+1');
  setCellInput(0, 2, '=B1+1');
  setCellInput(0, 3, '=C1+1');
  setCellInput(0, 4, '=D1+1');
  setCellInput(0, 5, '=E1+1');
  out.deep0 = val(0, 5);
  setCellInput(0, 0, '10');
  out.deep1 = val(0, 5);

  /* 4. 上游错误沿引用链传播，且错误格值清空 */
  fresh();
  setCellInput(0, 0, '=1/0');
  setCellInput(0, 1, '=A1+1');
  out.err0 = [val(0, 0), err(0, 0)];
  out.err1 = [val(0, 1), err(0, 1)];

  /* 5. 自引用返回 0，不死循环 */
  fresh();
  setCellInput(0, 2, '=C1');
  out.self = val(0, 2);

  /* 6. 相互引用不死循环；recalcAll 也不卡死 */
  fresh();
  setCellInput(0, 0, '=B1');
  setCellInput(0, 1, '=A1');
  out.mutual = [val(0, 0), val(0, 1)];
  recalcAll();
  out.mutualRecalc = [val(0, 0), val(0, 1)];

  /* 7. 增量结果 vs 全量重算逐格一致 */
  fresh();
  var r;
  for (r = 0; r < 30; r++) setCellInput(r, 0, String(r + 1));
  for (r = 0; r < 30; r++) {
    setCellInput(r, 1, r === 0 ? '=A1*2' : '=A' + (r + 1) + '+B' + r);
    setCellInput(r, 2, '=SUM(A1:B' + (r + 1) + ')');
  }
  setCellInput(5, 0, '100');
  setCellInput(10, 0, '200');
  setCellInput(20, 0, '=A1+1');
  setCellInput(3, 1, '=A1*7');
  var snapA = {};
  for (r = 0; r < 30; r++) for (var c = 0; c < 3; c++) snapA[r + '_' + c] = [val(r, c), err(r, c)];
  recalcAll();
  var diff = 0;
  for (var k in snapA) {
    var p = k.split('_'), rr = +p[0], cc = +p[1];
    if (String(snapA[k][0]) !== String(val(rr, cc)) || String(snapA[k][1]) !== String(err(rr, cc))) diff++;
  }
  out.equivDiff = diff;

  /* 8. 公式改回普通值会解除依赖 */
  fresh();
  setCellInput(0, 0, '1');
  setCellInput(0, 1, '=A1*2');
  setCellInput(0, 0, '9');
  out.relink0 = val(0, 1);
  setCellInput(0, 1, '777');
  setCellInput(0, 0, '10');
  out.relink1 = val(0, 1);

  /* 9. 撤销后依赖图自愈（撤销会直接改 cells，图作废；下一次编辑自动重建） */
  fresh();
  setCellInput(0, 0, '1');
  setCellInput(0, 1, '=A1*2');
  pushUndo();
  setCellInput(0, 0, '5');
  undo();
  out.undo0 = [val(0, 0), val(0, 1)];
  setCellInput(0, 0, '7');
  out.undo1 = val(0, 1);

  /* 10. 依赖图落在下划线字段，不污染外部快照 */
  fresh();
  setCellInput(0, 0, '1');
  setCellInput(0, 1, '=A1*2');
  var str = snapshot();
  out.snapClean = (str.indexOf('_win') < 0 && str.indexOf('_done') < 0 &&
                   str.indexOf('_ref') < 0 && str.indexOf('_dep') < 0);

  return out;
})()`;

JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    const r = w.eval(SRC);
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    ok(eq(r.chain0, [2, 3]), '链式依赖：写入时下游即时算出', JSON.stringify(r.chain0));
    ok(eq(r.chain1, [10, 15]), '链式依赖：改上游后下游增量更新', JSON.stringify(r.chain1));
    ok(r.sum0 === 6 && r.sum1 === 24, '区域依赖：SUM 区域变化触发重算', r.sum0 + '/' + r.sum1);
    ok(r.deep0 === 6 && r.deep1 === 15, '深链（6 级）一次编辑同步到位', r.deep0 + '/' + r.deep1);
    ok(r.err0[0] === '' && r.err0[1] === '#DIV/0!', '#DIV/0! 在原格被记为空值 + 错误码', JSON.stringify(r.err0));
    ok(r.err1[0] === '' && r.err1[1] === '#DIV/0!', '上游错误沿引用链传播到下游', JSON.stringify(r.err1));
    ok(Number(r.self) === 0, '自引用返回 0 且不死循环', String(r.self));
    ok(Number(r.mutual[0]) === 0 && Number(r.mutual[1]) === 0, '相互引用不死循环（写入即时）', JSON.stringify(r.mutual));
    ok(Number(r.mutualRecalc[0]) === 0 && Number(r.mutualRecalc[1]) === 0, 'recalcAll 遇到环不卡死', JSON.stringify(r.mutualRecalc));
    ok(r.equivDiff === 0, '增量结果与全量重算逐格一致', '差异格数 ' + r.equivDiff);
    ok(r.relink0 === 18 && r.relink1 === '777', '公式改回普通值即解除依赖', r.relink0 + '/' + r.relink1);
    ok(eq(r.undo0, ['1', 2]), '撤销把表格与依赖状态一并回退', JSON.stringify(r.undo0));
    ok(Number(r.undo1) === 14, '撤销后再编辑依赖图自愈', String(r.undo1));
    ok(r.snapClean === true, '依赖图不污染外部 snapshot 序列化', String(r.snapClean));
    console.log('\n=== 依赖图与增量重算断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 500);
  if (w.document.readyState === 'complete') run(); else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
