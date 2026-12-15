#!/usr/bin/env node
/* ===========================================================================
 * test/stylepool.assert.js —— 样式池断言（P3-S2 · 第一步）
 * ---------------------------------------------------------------------------
 * 目标：证明「样式对象归并成同一冻结对象」在语义上与原「一格一份」等价，并覆盖
 *       最容易翻车的几类边界：
 *         · 内容相同 → 同一引用；null/undefined 直接透传；
 *         · 池内对象已冻结，任何原地写都不会污染其他格；
 *         · 统一格式（applyFormat）后同款格子共享引用，池只入一次；
 *         · 清除超链接改为复制式，不污染其他共享同款样式的格子；
 *         · 复制式样式变更仍能被差分撤销捕获；
 *         · 快照/还原后样式内容一致；
 *         · 大量同款样式只占一个池条目，cloneStyle 返回可改副本。
 * 运行：node test/stylepool.assert.js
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
if (!jsdom) { console.log('样式池断言：未安装 jsdom，跳过（不判失败）'); process.exit(0); }
const { JSDOM, VirtualConsole } = jsdom;
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(good, name, detail) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}

JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    const r = w.eval(`(function(){
      const res = {};
      /* 1. 内容相同 → 同一引用（键顺序无关） */
      const a1 = internStyle({ b: 1, col: 'red' });
      const a2 = internStyle({ col: 'red', b: 1 });
      res.sameRef = a1 === a2 && !!a1;

      /* 2. null / undefined 直接透传 */
      res.nullOk = internStyle(null) === null && internStyle(undefined) === null;

      /* 3. 池内对象已冻结，原地写不生效（非严格环境静默失败） */
      try { a1.b = 2; } catch (e) { /* 严格模式下会抛，同样算通过 */ }
      res.frozenOk = Object.isFrozen(a1) && a1.b === 1;

      /* 4. applyFormat 后同款格子共享引用，且池只增 1 条 */
      sheets = [mkSheet('S1')]; curSheet = 0;
      layout();
      const poolBefore = STYLE_POOL.size;
      ensureCell(0, 0); ensureCell(0, 1);
      CS().sel = { r1: 0, c1: 0, r2: 0, c2: 1 };
      applyFormat({ b: 1 });
      const s0 = getCell(0, 0), s1 = getCell(0, 1);
      res.formatShared = s0.s === s1.s && STYLE_POOL.size === poolBefore + 1;

      /* 5. 清除超链接改为复制式：只改本格，不污染其他共享同款样式的格子 */
      sheets = [mkSheet('S1')]; curSheet = 0; layout();
      baseStruct = null; baseSheets = ''; dirtyKeys = null; undoStack.length = 0; redoStack.length = 0;
      const g1 = ensureCell(0, 0), g2 = ensureCell(0, 1);
      g1.s = internStyle({ col: '#0563c1', u: 1, b: 1 });
      g2.s = internStyle({ col: '#0563c1', u: 1, b: 1 });
      const sharedBefore = g1.s === g2.s;
      g1.link = 'https://x.test';
      CS().sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
      ACTIONS.clearLink();
      const c1 = getCell(0, 0), c2 = getCell(0, 1);
      res.clearIsolated = sharedBefore &&
        (!c1.s || (!c1.s.col && !c1.s.u)) && c1.s && c1.s.b === 1 && c1.link === '' &&
        c2.s && c2.s.col === '#0563c1' && c2.s.u === 1 && c2.s.b === 1;

      /* 6. 复制式样式变更仍能被差分撤销捕获 */
      undo();
      const c1u = getCell(0, 0);
      res.clearUndoable = c1u && c1u.s && c1u.s.col === '#0563c1' && c1u.s.u === 1 && c1u.link === 'https://x.test';

      /* 7. 快照 / 还原后样式内容一致 */
      sheets = [mkSheet('S1')]; curSheet = 0; layout();
      ensureCell(0, 0).s = internStyle({ bg: '#ff0', b: 1 });
      ensureCell(0, 0).v = 'x';
      const snapStr = snapshot();
      restore(snapStr);
      const sc = getCell(0, 0);
      res.snapOk = sc && sc.s && sc.s.bg === '#ff0' && sc.s.b === 1 && sc.v === 'x';

      /* 8. 1000 格同款样式只占 1 个池条目 */
      sheets = [mkSheet('S1')]; curSheet = 0; layout();
      const pb = STYLE_POOL.size;
      for (let i = 0; i < 1000; i++) ensureCell(i % MAXR, (i / MAXR) | 0).s = internStyle({ fmt: '0.00' });
      let allSame = true;
      const ref = getCell(0, 0).s;
      for (let i = 1; i < 1000; i++) if (getCell(i % MAXR, (i / MAXR) | 0).s !== ref) { allSame = false; break; }
      res.poolSmall = STYLE_POOL.size === pb + 1 && allSame;

      /* 9. cloneStyle 返回可改副本，隔离池内对象 */
      const cl = cloneStyle(internStyle({ b: 1 }));
      cl.b = 2;
      res.cloneOk = cl.b === 2 && !Object.isFrozen(cl) && internStyle({ b: 1 }).b === 1;

      return res;
    })()`);
    ok(r.sameRef, '内容相同的样式归并为同一对象（键顺序无关）');
    ok(r.nullOk, 'null / undefined 样式直接透传');
    ok(r.frozenOk, '池内样式已冻结，原地写不会污染其他格');
    ok(r.formatShared, 'applyFormat 同款格式共享同一引用且只入池一次');
    ok(r.clearIsolated, '清除超链接为复制式，不污染其他共享样式');
    ok(r.clearUndoable, '复制式样式变更仍可被差分撤销捕获');
    ok(r.snapOk, '快照 / 还原后样式内容一致');
    ok(r.poolSmall, '1000 格同款样式只占 1 个池条目');
    ok(r.cloneOk, 'cloneStyle 返回可改副本且不污染池');
    console.log('\n=== 样式池断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 500);
  if (w.document.readyState === 'complete') run(); else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
