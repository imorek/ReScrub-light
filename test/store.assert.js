#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const context = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8'), context, { filename: 'js/store.js' });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/model.js'), 'utf8'), context, { filename: 'js/model.js' });

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); throw e; }
}
function plain(value) { return JSON.parse(JSON.stringify(value)); }

test('空白不分配块，读写与包装对象缓存正常', () => {
  const cells = context.createBlockCells();
  assert.strictEqual(cells.$stats().blocks, 0);
  assert.strictEqual(cells['0_0'], undefined);
  cells['0_0'] = { v: '', f: '', s: null, cmt: '' };
  assert.strictEqual(cells.$stats().wrappers, 0);
  const ct = cells['0_0'];
  assert.strictEqual(cells.$stats().wrappers, 1);
  assert.strictEqual(ct, cells['0_0']);
  assert.strictEqual(ct.v, '');
  ct.v = 12.5;
  assert.strictEqual(ct.v, 12.5);
  ct.v = '文本';
  assert.strictEqual(ct.v, '文本');
  ct.v = null;
  assert.strictEqual(ct.v, null);
  ct.v = undefined;
  assert.strictEqual(ct.v, undefined);
  ct.v = true;
  assert.strictEqual(ct.v, true);
  assert.strictEqual(Object.getOwnPropertyDescriptor(ct, 'v').enumerable, true);
  assert.strictEqual(ct.v, true);  /* 惰性物化后保持普通对象直接读写 */
});

test('公式、错误、评论、链接、样式及下划线瞬态字段', () => {
  const cells = context.createBlockCells();
  cells['2_3'] = { v: 2, f: '=1+1', s: { col: '#c00', b: 1 }, cmt: '批注', err: '#ERROR!', link: 'https://example.test' };
  const ct = cells['2_3'];
  assert.strictEqual(ct.f, '=1+1');
  assert.strictEqual(ct.err, '#ERROR!');
  assert.strictEqual(ct.cmt, '批注');
  assert.strictEqual(ct.link, 'https://example.test');
  assert.deepStrictEqual(plain(ct.s), { b: 1, col: '#c00' });
  ct._win = { left: 10 };
  ct._done = true;
  assert.strictEqual(cells['2_3']._win.left, 10);
  assert.strictEqual(cells['2_3']._done, true);
  assert.strictEqual(ct.toJSON()._win, undefined);
  ct.err = null;
  assert.strictEqual(ct.err, null);
});

test('Object.keys、has、描述符、删除与插入顺序', () => {
  const cells = context.createBlockCells();
  cells['0_0'] = { v: 'a' };
  cells['1000_1'] = { v: 'b' };
  cells['1_0'] = { v: 'c' };
  assert.deepStrictEqual(Object.keys(cells), ['0_0', '1000_1', '1_0']);
  assert.strictEqual('0_0' in cells, true);
  assert.strictEqual('9_9' in cells, false);
  assert.strictEqual(Object.getOwnPropertyDescriptor(cells, '0_0').enumerable, true);
  assert.strictEqual(delete cells['1000_1'], true);
  assert.strictEqual(cells['1000_1'], undefined);
  cells['1000_1'] = { v: 'again' };
  assert.deepStrictEqual(Object.keys(cells), ['0_0', '1_0', '1000_1']);
});

test('浅拷贝、Object.assign、JSON 与 toJSON 排除瞬态字段', () => {
  const cells = context.createBlockCells();
  cells['0_0'] = { v: 7, f: '=3+4', s: { u: 1 }, cmt: 'c', err: null, link: 'u' };
  const ct = cells['0_0'];
  ct._win = { secret: true };
  const shallow = Object.assign({}, ct);
  assert.strictEqual(shallow.v, 7);
  assert.strictEqual(shallow.f, '=3+4');
  const copied = Object.assign({}, cells);
  assert.strictEqual(copied['0_0'].v, 7);
  const json = JSON.stringify(cells);
  const decoded = JSON.parse(json);
  assert.strictEqual(decoded['0_0'].v, 7);
  assert.strictEqual(decoded['0_0'].s.u, 1);
  assert.strictEqual(decoded['0_0']._win, undefined);
  assert.strictEqual(JSON.stringify(ct).includes('_win'), false);
});

test('$read 不创建包装对象，$raw/readCellFast 惰性物化且普通 cells 有回退', () => {
  const cells = context.createBlockCells({ '0_0': { v: 9, f: '=8+1', s: null, cmt: '', err: '#E', link: '' } });
  assert.strictEqual(cells.$stats().wrappers, 1);  /* 公式对象在写入时直接保留 */
  const fast = cells.$read('0_0');
  assert.strictEqual(fast.v, 9);
  assert.strictEqual(fast.err, '#E');
  assert.strictEqual(cells.$stats().wrappers, 1);
  assert.strictEqual(cells.$read('8_8'), null);
  assert.strictEqual(context.readCellFast({ cells }, '0_0').f, '=8+1');
  assert.strictEqual(cells.$stats().wrappers, 1);  /* $raw 首次读取时才物化普通对象 */
  const ordinary = { v: 3 };
  assert.strictEqual(context.readCellFast({ cells: { x: ordinary } }, 'x'), ordinary);
  assert.strictEqual(context.readCellFast({ cells: {} }, 'x'), null);
});

test('普通 cells 导入、字符串/样式去重及序列化后再导入', () => {
  const source = {
    '0_0': { v: 'same', f: '=A1', s: { b: 1, col: '#c00' }, cmt: 'note', err: '#E', link: 'url' },
    '0_1': { v: 'same', f: '=A1', s: { col: '#c00', b: 1 }, cmt: 'note', err: '#E', link: 'url' }
  };
  const cells = context.createBlockCells(source);
  assert.strictEqual(cells.$stats().cells, 2);
  assert.strictEqual(cells['0_0'].v, 'same');
  assert.deepStrictEqual(plain(cells['0_1'].s), { b: 1, col: '#c00' });
  assert.strictEqual(cells['0_0'].s, cells['0_1'].s);
  assert.strictEqual(cells.$stats().strings, 6); // 5 个普通字符串 + 1 个样式 JSON
  assert.strictEqual(cells.$stats().styles, 1);
  const restored = context.createBlockCells(JSON.parse(JSON.stringify(cells)));
  assert.strictEqual(restored.$read('0_1').link, 'url');
});

test('1000 行分块、数组字节统计与空块释放', () => {
  const cells = context.createBlockCells({ '0_0': { v: 1 } });
  const one = cells.$stats().arrayBytes;
  const expected = 1000 * 100 * (1 + 8 + 6 * 2 + 1 + 4) + 4096;  /* 索引、present、全局顺序及键表初始容量 */
  assert.strictEqual(one, expected);
  assert.strictEqual(cells.$stats().bytes, one);
  cells['1000_0'] = { v: 2 };
  assert.strictEqual(cells.$stats().blocks, 2);
  assert.strictEqual(cells.$stats().arrayBytes, one * 2);
  delete cells['1000_0'];
  assert.strictEqual(cells.$stats().blocks, 1);
  assert.strictEqual(cells.$stats().arrayBytes, one);
  delete cells['0_0'];
  assert.strictEqual(cells.$stats().blocks, 0);
  assert.strictEqual(cells.$stats().arrayBytes, 0);
});

test('ensureBlockCells/Workbook 与 model.js ensureCell 协作', () => {
  vm.runInContext(`
    sheets = [mkSheet('S'), mkSheet('T')];
    sheets[0].cells['4_2'] = { v: 'old', f: '', s: null, cmt: '' };
    curSheet = 0;
    ensureBlockWorkbook();
  `, context);
  const sheet = vm.runInContext('sheets[0]', context);
  assert.strictEqual(sheet.cells['4_2'].v, 'old');
  const ct = context.ensureCell(5, 2);
  assert.strictEqual(ct.v, '');
  ct.v = 88;
  ct._win = 'ok';
  assert.strictEqual(context.ensureCell(5, 2)._win, 'ok');
  assert.strictEqual(sheet.cells.$read('5_2').v, 88);
  assert.strictEqual(context.ensureBlockCells(sheet), sheet.cells);
  const second = vm.runInContext('sheets[1]', context);
  assert.strictEqual(typeof second.cells.$read, 'function');
  vm.runInContext(`ensureCell(0, 0).s = { b: 1 };`, context);
  assert.strictEqual(sheet.cells['0_0'].s.b, 1);
});

console.log(`\nstore.assert.js: ${passed} 项全部通过`);
