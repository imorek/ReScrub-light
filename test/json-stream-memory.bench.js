#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/json-stream-memory.bench.js —— JSON 流式导入的峰值堆基准
 * ---------------------------------------------------------------------------
 * 用途：把「JSON 导入是否需要把整份文本读进内存」这一结论做成**可重复的产物**。
 *       项目里曾长期写着「JSON 文本仍需先整读入内存才能开始 SAX 解析」——
 *       S6.24 复核后判定该结论**错误**：SAX 解析器一直是增量喂入的
 *       （js/stream-import.js 的 _streamImportFeedMaybeAsync 对异步 chunk 走 for await）。
 *       本基准用「异步 chunk 生成器」模拟 file.stream()，测峰值堆，
 *       若峰值远小于「整份 JSON 文本 + 全部解析结果」，即证明未整读。
 * 用法：node --expose-gc test/json-stream-memory.bench.js
 * 说明：峰值堆随机器与数据而变，结论只看**相对量级**（与整份文本大小比）。
 * =========================================================================== */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ctx = vm.createContext({
  console, Math, Number, String, Boolean, Date, JSON, Object, Array, Map, Set, RegExp,
  Error, TypeError, isNaN, parseInt, parseFloat, setTimeout, clearTimeout, toast() {},
  document: {
    addEventListener() {}, getElementById() { return { addEventListener() {}, classList: { toggle() {} }, style: {}, value: '', innerHTML: '' }; },
    querySelectorAll() { return []; }, querySelector() { return null; }
  },
  renderGrid() {}, renderSheetTabs() {}, updateUndoBtns() {}, layout() {}, invalidateGraph() {}, syncFxBar() {}
});
for (const f of ['model.js', 'formula.js', 'history.js', 'stream-import.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx, { filename: f });
}
const ROWS = Number(process.env.RS_BENCH_ROWS || 200000);
const COLS = Number(process.env.RS_BENCH_COLS || 10);

(async () => {
  let textBytes = 0;
  /* 异步 chunk 生成器：模拟 file.stream()，**不**把整份文本拼成一个大字符串 */
  async function* gen() {
    const head = '{"sheets":[{"name":"大","cells":{';
    textBytes += head.length; yield head;
    let first = true;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const piece = (first ? '' : ',') + '"' + r + '_' + c + '":{"v":"值' + r + '_' + c +
          '","f":"","s":null,"cmt":"","err":null,"link":""}';
        first = false;
        textBytes += piece.length;
        yield piece;
      }
    }
    const tail = '}}],"cur":0}';
    textBytes += tail.length; yield tail;
  }
  let peak = 0;
  const timer = setInterval(() => { const h = process.memoryUsage().heapUsed; if (h > peak) peak = h; }, 5);
  let delivered = 0, blocks = 0;
  const t = Date.now();
  const stat = await ctx.importWorkbookTextStream({ chunks: gen() }, 'json', {
    blockRows: 1000,
    onSheetBlock(b) { blocks++; delivered += b.cells.length; },
    onSheet() { }
  }, 65536);
  clearInterval(timer);
  const h = process.memoryUsage().heapUsed;
  if (h > peak) peak = h;
  const textMB = Math.round(textBytes / 1048576 * 10) / 10;
  const peakMB = Math.round(peak / 1048576 * 10) / 10;
  console.log(JSON.stringify({
    workload: { rows: ROWS, cols: COLS, cells: ROWS * COLS },
    jsonTextMB_ifHeldWhole: textMB,
    peakHeapMB: peakMB,
    peakVsTextRatio: textMB ? +(peakMB / textMB).toFixed(2) : null,
    statCells: stat.cells, statBlocks: stat.blocks,
    deliveredCells: delivered, deliveredBlocks: blocks,
    ms: Date.now() - t,
    verdict: peakMB < textMB * 0.6
      ? '峰值堆远小于整份文本 → 输入确为增量喂入（未整读）'
      : '峰值堆与整份文本同量级 → 输入可能被整读，请复核'
  }, null, 2));
})();
