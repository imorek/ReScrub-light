#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'stream-import.js'), 'utf8');
const parseLengths = [];
const vmJSON = Object.create(JSON);
vmJSON.parse = function (text) {
  parseLengths.push(text.length);
  assert.ok(text.length <= 128, '禁止对整文件或大对象调用 JSON.parse');
  return JSON.parse(text);
};
const context = vm.createContext({ JSON: vmJSON });
vm.runInContext(source, context, { filename: 'js/stream-import.js' });

for (const name of ['importCsvTextStream', 'importJsonTextStream', 'importWorkbookTextStream']) {
  assert.strictEqual(typeof context[name], 'function', name + ' 必须是全局函数');
}

const sizes = [1, 2, 3, 7, 64, 1024];
const plain = value => JSON.parse(JSON.stringify(value));
const chunksOf = (text, size) => {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
};
async function* asyncChunksOf(text, size) {
  for (let i = 0; i < text.length; i += size) {
    await Promise.resolve();
    yield text.slice(i, i + size);
  }
}
let assertions = 0;
function ok(value, message) { assert.ok(value, message); assertions++; }
function equal(actual, expected, message) {
  assert.deepStrictEqual(plain(actual), expected, message);
  assertions++;
}

async function readCsv(text, size, wrapped) {
  const cells = [];
  const input = wrapped ? { chunks: chunksOf(text, size) } : text;
  const stat = await context.importCsvTextStream(input, cell => cells.push(cell), wrapped ? 1024 : size);
  return { cells: plain(cells), stat: plain(stat) };
}

async function readJson(text, size, wrapped) {
  const sheets = [];
  const input = wrapped ? { chunks: chunksOf(text, size) } : text;
  const stat = await context.importJsonTextStream(input, sheet => sheets.push(sheet), wrapped ? 1024 : size);
  return { sheets: plain(sheets), stat: plain(stat) };
}

function expectedSheets(workbook) {
  return workbook.sheets.map((sheet, index) => {
    const meta = {};
    for (const key of Object.keys(sheet)) {
      if (key !== 'name' && key !== 'cells') meta[key] = sheet[key];
    }
    return {
      index,
      name: sheet.name,
      meta,
      cells: Object.keys(sheet.cells).map(key => {
        const split = key.split('_');
        return { r: Number(split[0]), c: Number(split[1]), cell: sheet.cells[key] };
      })
    };
  });
}

async function testCsv() {
  const text = '\ufeff"姓名","a,b","say ""hello""","第一行\r\n第二行","尾部,"\r\n' +
               '0,true,文本🙂,,"",\r\n\r\n';
  const expected = [
    { r: 0, c: 0, v: '姓名' },
    { r: 0, c: 1, v: 'a,b' },
    { r: 0, c: 2, v: 'say "hello"' },
    { r: 0, c: 3, v: '第一行\r\n第二行' },
    { r: 0, c: 4, v: '尾部,' },
    { r: 1, c: 0, v: '0' },
    { r: 1, c: 1, v: 'true' },
    { r: 1, c: 2, v: '文本🙂' },
    { r: 1, c: 3, v: '' },
    { r: 1, c: 4, v: '' },
    { r: 1, c: 5, v: '' }
  ];
  for (const size of sizes) {
    for (const wrapped of [false, true]) {
      const result = await readCsv(text, size, wrapped);
      equal(result.cells, expected, 'CSV 引号/CRLF/BOM/Unicode，size=' + size + ', wrapped=' + wrapped);
      equal(result.stat, { format: 'csv', cells: expected.length, bytes: Buffer.byteLength(text) },
        'CSV bytes/cells 统计');
    }
  }

  const blankText = 'a,b\n\n1,2\n\n\n';
  const blankExpected = [
    { r: 0, c: 0, v: 'a' }, { r: 0, c: 1, v: 'b' },
    { r: 1, c: 0, v: '' },
    { r: 2, c: 0, v: '1' }, { r: 2, c: 1, v: '2' }
  ];
  equal((await readCsv(blankText, 1, true)).cells, blankExpected, '保留中间空行并忽略尾部空行');
  equal((await readCsv('', 1, false)).cells, [], '空 CSV 不生成幽灵单元格');
  equal((await readCsv('x,y\r\n', 2, false)).cells,
    [{ r: 0, c: 0, v: 'x' }, { r: 0, c: 1, v: 'y' }], 'CRLF 结束不多一行');
  const emoji = '🙂', splitCells = [];
  const splitStat = await context.importCsvTextStream({ chunks: [emoji[0], '', emoji[1]] },
    cell => splitCells.push(cell), 1);
  equal(splitCells, [{ r: 0, c: 0, v: emoji }], '空块不打断 Unicode 代理对');
  equal(plain(splitStat), { format: 'csv', cells: 1, bytes: 4 }, '代理对跨空块的 bytes 统计');
}

const workbook = {
  sheets: [
    {
      name: '表"一🙂',
      freeze: { r: 1, c: 2, nested: [{ ok: true }, null, [1, 2, 3]] },
      cells: {
        '0_0': {
          v: '文本\n" quoted " \\ slash \t 🙂', f: '=SUM(A1:A2)',
          s: { col: '#fff', flags: [true, false, null, { deep: '值' }] },
          cmt: '批注\r\n第二行', err: '#DIV/0!', link: 'https://example.test/?a=1&b=值'
        },
        '1_2': { v: -1250, f: '', s: null, cmt: '', err: null },
        '2_1': { v: true },
        '3_1': { v: null }
      },
      views: [{ name: '默认', columns: [80, null, { width: 120 }] }],
      nullable: null,
      active: false
    },
    {
      name: '第二张',
      cells: {
        '0_0': { v: 0.00000125, f: '=A1*2' },
        '9_8': { v: '错误与链接', err: '#VALUE!', link: 'https://例子.test/路径' }
      },
      options: { nested: { array: [[1, 2], [3, 4]], flag: true } }
    }
  ],
  cur: 1
};
const jsonText = '\ufeff' + JSON.stringify(workbook, null, 2);

async function testJson() {
  const expected = expectedSheets(workbook);
  for (const size of sizes) {
    for (const wrapped of [false, true]) {
      const result = await readJson(jsonText, size, wrapped);
      equal(result.sheets, expected, 'JSON 转义/嵌套元数据/多表，size=' + size + ', wrapped=' + wrapped);
      equal(result.stat, { format: 'json', cells: 6, sheets: 2, bytes: Buffer.byteLength(jsonText) },
        'JSON bytes/cells/sheets 统计');
      ok(!Object.prototype.hasOwnProperty.call(result.sheets[0].meta, 'cells'), 'meta 不含 cells 容器');
      ok(result.sheets[0].cells[0].cell.s.flags[3].deep === '值', '单元格嵌套样式保留');
      ok(result.sheets[1].cells[1].cell.link.includes('例子'), 'Unicode 链接保留');
    }
  }
}

const largeWorkbook = { sheets: [{ name: '大批量', cells: {} }], cur: 0 };
for (let i = 0; i < 1200; i++) {
  const cell = { v: i % 3 === 0 ? '格' + i + '🙂' : i * 1.25 };
  if (i % 11 === 0) cell.f = '=SUM(A1:A' + (i + 1) + ')';
  if (i % 37 === 0) cell.err = '#N/A';
  if (i % 53 === 0) cell.link = 'https://example.test/' + i;
  largeWorkbook.sheets[0].cells[i + '_' + (i % 17)] = cell;
}
const largeText = JSON.stringify(largeWorkbook);

async function testLarge() {
  const expected = expectedSheets(largeWorkbook);
  for (const size of sizes) {
    const result = await readJson(largeText, size, size === 7);
    equal(result.sheets, expected, '1200 格逐工作表输出，size=' + size);
    equal(result.stat, { format: 'json', cells: 1200, sheets: 1, bytes: Buffer.byteLength(largeText) },
      '大批量统计');
    ok(result.sheets[0].cells.length === 1200, 'cells 数组长度至少 1000');
  }
  const defaultSheets = [];
  const defaultStat = await context.importJsonTextStream(largeText, sheet => defaultSheets.push(sheet));
  equal(defaultSheets, expected, '大输入使用默认 64KB 分块可完整解析');
  equal(defaultStat, { format: 'json', cells: 1200, sheets: 1, bytes: Buffer.byteLength(largeText) },
    '默认分块统计');
}

async function testAsyncSources() {
  const csvText = 'a,"b,c"\n文本🙂,z\n';
  const expectedCsv = (await readCsv(csvText, 1, true)).cells;
  const cells = [];
  const csvStat = await context.importCsvTextStream({ chunks: asyncChunksOf(csvText, 2) }, cell => cells.push(cell), 3);
  equal(cells, expectedCsv, '异步分块 CSV 与数组分块语义一致');
  equal(plain(csvStat), { format: 'csv', cells: expectedCsv.length, bytes: Buffer.byteLength(csvText) }, '异步 CSV bytes/cells 统计');

  const sheets = [];
  const jsonStat = await context.importJsonTextStream({ chunks: asyncChunksOf(jsonText, 7) }, sheet => sheets.push(sheet), 11);
  equal(sheets, expectedSheets(workbook), '异步分块 JSON 与数组分块语义一致');
  equal(plain(jsonStat), { format: 'json', cells: 6, sheets: 2, bytes: Buffer.byteLength(jsonText) }, '异步 JSON bytes/cells/sheets 统计');
}

async function testDispatchAndCallbacks() {
  const csvCells = [];
  const csvStat = await context.importWorkbookTextStream('a,b', 'csv', { onCell: c => csvCells.push(c) }, 1);
  equal(csvCells, [{ r: 0, c: 0, v: 'a' }, { r: 0, c: 1, v: 'b' }], '统一 CSV 分发');
  equal(plain(csvStat), { format: 'csv', cells: 2, bytes: 3 }, '统一 CSV 统计');

  let jsonCount = 0;
  const jsonStat = await context.importWorkbookTextStream(jsonText, 'json', {
    onSheet: async sheet => { await Promise.resolve(); jsonCount += sheet.cells.length; }
  }, 3);
  equal(plain(jsonStat), { format: 'json', cells: 6, sheets: 2, bytes: Buffer.byteLength(jsonText) },
    '统一 JSON 分发');
  ok(jsonCount === 6, '等待异步工作表回调');
  await assert.rejects(() => context.importWorkbookTextStream('', 'xml', {}, 1), /format/);
  assertions++;
}

/* S6.8：JSON 按行块惰性交付 —— 分多次收到 cells，而非一次性整表。 */
async function testJsonBlockDelivery() {
  const rows = 500, cols = 4;
  const cells = {};
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells[r + '_' + c] = { v: 'v' + r + '_' + c, f: '', s: null, cmt: '', err: null, link: '' };
  const text = JSON.stringify({ sheets: [{ name: '块', cells }], cur: 0 });
  const blocks = [];
  let sheetCalls = 0;
  const stat = await context.importWorkbookTextStream(text, 'json', {
    blockRows: 100,
    onSheetBlock: async blk => { await Promise.resolve(); blocks.push(blk); },
    onSheet: async sh => { await Promise.resolve(); sheetCalls++; }
  }, 64);
  ok(blocks.length >= 5, 'JSON 分块交付：cells 分多次收到（而非一次性整表）', { blocks: blocks.length });
  ok(blocks.every(b => b.cells.length <= 100 * cols), 'JSON 分块交付：每块单元格数不超过行块上限', blocks.map(b => b.cells.length).slice(0, 5));
  ok(blocks.every(b => b.name === '块'), 'JSON 分块交付：块回调带有工作表名');
  ok(sheetCalls === 1, 'JSON 分块交付：工作表回调仍只触发一次', { sheetCalls });
  ok(stat.blocks === blocks.length && stat.maxBlockCells > 0, 'JSON 分块交付：统计返回块数与最大块单元格数', { blocks: stat.blocks, maxBlockCells: stat.maxBlockCells });
  /* 合并所有块后的单元格必须与原文完全一致 */
  const merged = {};
  for (const b of blocks) for (const x of b.cells) merged[x.r + '_' + x.c] = x.cell;
  ok(Object.keys(merged).length === rows * cols, 'JSON 分块交付：合并后单元格数与原文一致', { got: Object.keys(merged).length, want: rows * cols });
  ok(JSON.stringify(merged) === JSON.stringify(cells), 'JSON 分块交付：合并后内容与原文逐字节一致');
  /* 分块与整表模式结果一致 */
  const whole = [];
  await context.importWorkbookTextStream(text, 'json', { onSheet: async sh => { await Promise.resolve(); whole.push(sh); } }, 64);
  const wholeCells = {};
  for (const x of whole[0].cells) wholeCells[x.r + '_' + x.c] = x.cell;
  ok(JSON.stringify(wholeCells) === JSON.stringify(merged), 'JSON 分块模式与整表模式结果一致');
}

(async () => {
  await testCsv();
  await testJson();
  await testLarge();
  await testAsyncSources();
  await testDispatchAndCallbacks();
  await testJsonBlockDelivery();
  ok(parseLengths.every(n => n <= 128), 'VM 内没有整文件 JSON.parse');
  console.log('stream-import.assert.js: PASS (' + assertions + ' assertions, chunkSizes=' + sizes.join(',') + ')');
})().catch(error => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
