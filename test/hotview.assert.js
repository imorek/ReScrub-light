#!/usr/bin/env node
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, document: { getElementById: () => ({ classList: { toggle() {} }, addEventListener() {} }), addEventListener() {} } });
for (const f of ['model.js', 'history.js', 'formula.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
const ev = s => vm.runInContext(s, ctx);
let pass = 0, fail = 0;
function ok(good, name, detail) {
  if (good) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' → ' + JSON.stringify(detail) : '')); }
}
ev(`var st = new SheetStore(500, 4);
sheets = [{ name: 'S', cells: makeCellsView(st), _store: st }]; curSheet = 0;
st.putObj(0, 0, { v: '1', f: '', s: null, cmt: '' });
st.putObj(0, 1, { v: 0, f: '=A1+1', s: null, cmt: '' });
st.putObj(0, 2, { v: 0, f: '=B1+1', s: null, cmt: '' });
st.compact();`);
ok(ev('st.hotReady && st.live.size === 0 && st.hotKeys.length === 2'), 'compact 预建公式热视图');
ev('recalcAll()');
ok(ev('getCell(0,1).v === 2 && getCell(0,2).v === 3'), '热视图全量重算结果正确');
ev('st.writeV(0, 0, "3"); recalcFrom(["0_0"]);');
ok(ev('getCell(0,1).v === 4 && getCell(0,2).v === 5'), '热视图下增量依赖传播正确');
ev('st.putObj(0, 3, { v: 0, f: "=C1+1", s: null, cmt: "" }); recalcAll();');
ok(ev('getCell(0,3).v === 6 && st.hotKeys.length === 3'), '新增公式增量维护热键集合');
ev('st.objRC(4, 0).f = "=A1*3"; recalcAll();');
ok(ev('getCell(4,0).v === 9'), 'live 直接新增公式时回退遍历且结果正确');
const snap = ev('snapshot()');
ok(ev('JSON.parse(snapshot()).sheets[0].cells["4_0"].v === 9'), '热视图不改变快照语义');
console.log('\n=== 热视图断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
