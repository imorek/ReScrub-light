#!/usr/bin/env node
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({ console, ACTIONS: {}, document: { getElementById: () => ({ classList: { toggle() {} }, addEventListener() {} }), addEventListener() {} } });
for (const f of ['model.js', 'formula.js', 'history.js', 'stream-import.js', 'backend.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
(async () => {
  const file = {
    size: 11,
    slice(a, b) { return { text: async () => 'abcdefghijk'.slice(a, b) }; }
  };
  ctx.file = file;
  const chunks = await vm.runInContext('beFileChunks(file, 4)', ctx);
  assert.strictEqual(JSON.stringify(chunks), JSON.stringify(['abcd', 'efgh', 'ijk']));
  console.log('  ✓ Blob.slice 按 4 字节分块并保持文本顺序');
  ctx.outSheets = [];
  ctx.jsonText = { chunks: ['{"sheets":[{"name":"S","cells":{"0_0":{"v":"流式","f":"","s":null,"cmt":"","err":null,"link":""}}}],"cur":0}'] };
  await vm.runInContext(`(async function(){
    sheets=[mkSheet('S')];curSheet=0;
    await importJsonTextStream(jsonText, function(sh){ outSheets.push(sh); });
  })()`, ctx);
  assert.strictEqual(ctx.outSheets.length, 1);
  assert.strictEqual(ctx.outSheets[0].cells.length, 1);
  assert.strictEqual(ctx.outSheets[0].cells[0].cell.v, '流式');
  console.log('  ✓ JSON 分块解析可直接用于工作表恢复');
  console.log('\n=== 流式导入后端断言汇总 ===');
  console.log('PASS 2 / FAIL 0');
})().catch(e => { console.error(e); process.exit(1); });
