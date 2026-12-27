#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * tools/gen-docs-index.js —— 生成 docs/README.md（文档索引）
 * ---------------------------------------------------------------------------
 * 为什么需要它：docs/ 下已有 80+ 个专项文档，没有索引时「找某项工作的结论」
 * 只能靠 ls + 猜文件名。手写索引必然漂移（新文档忘登记、标题改了不同步），
 * 因此**索引由脚本从各文档的首个 H1 生成**，随时可重跑。
 *
 * 用法：
 *   node tools/gen-docs-index.js           # 写入 docs/README.md
 *   node tools/gen-docs-index.js --check    # 只校验是否最新（CI 用，漂移则退出码 1）
 *
 * 分类规则：按文件名前缀/关键词归组（见 GROUPS），未命中的落入「其他专项」。
 * 每个文档的条目取自其**首个 H1 标题**；缺 H1 的文档会被单独列出（提示补标题）。
 * =========================================================================== */
const fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const OUT = path.join(DOCS, 'README.md');

/* 分类：按顺序匹配，先命中先归类 */
const GROUPS = [
  ['总览与规划', [
    'task-plan', 'project', 'arch-review', 'audit-s6', 'next-recommendation',
    'backlog-order', 'tech-plan', 'live-bloat-summary', 'bench-baseline',
    'optimization-plan', 'followup-plan', 'scale-s', 'io-plan'
  ]],
  ['工程规范', ['naming-convention']],
  ['真实浏览器验证', [
    'browser-verify', 'chrome-verify', 'browser-perf', 'browser-ui'
  ]],
  ['双树交叉互证', ['cross-review', 'cross-validate', '互证']],
  ['结构治理（arch-review F1–F7）', [
    'capabilit', 'load-order', 'write-path', 'html-escape', 'single-file'
  ]],
  ['冷存储与块机制', ['block-', 'snapshot-v2', 'rollback-v2', 'mem-watch', 'evict']],
  ['快照与存储形态', [
    'streaming-snapshot', 'stream-snapshot', 'typed-store', 'restore-bulk', 'summary-offload'
  ]],
  ['异步化与并发', [
    'async', 'busy-gate', 'mutator-guard', 'write-mutex', 'sort-async', 'recalc-async',
    'save-async', 'struct-async', 'fill-async', 'agg-async', 'json-lazy', 'ui-residual',
    'multitab'
  ]],
  ['不物化 / live 膨胀治理', [
    'nolive', 'cells-enum', 'lock-range', 'format-bulk', 'paste-bulk', 'bulk-writes',
    'bulk-fill', 'undo-writeback', 'struct-strtab', 'struct-block-move', 'undo-baseline'
  ]],
  ['撤销与历史记录', ['undo-memory', 'recorder-truncate', 'history']],
  ['对拍与差分测试', ['differential', 'parity', 'diff-parity', 'legacy-memo']],
  ['聚合与公式重算', [
    'agg-', 'aggregate', 'formula', 'recalc', 'cross-sheet-dep', 'incremental-recalc'
  ]],
  ['导入导出与文件 IO', [
    'stream-import', 'json-stream', 'open-file', 'xlsx', 'encoding', 'save-real', 'auto-save'
  ]],
  ['Worker 化计算', ['worker', 'calc-kernel', 'calc-worker']],
  ['功能专项', ['tabletools', 'node-system', 'node-canvas', 'charts', 'save-real']]
];

function firstH1(file) {
  const txt = fs.readFileSync(path.join(DOCS, file), 'utf8');
  const m = txt.split('\n').find(l => /^#\s+\S/.test(l));
  return m ? m.replace(/^#\s+/, '').trim() : '';
}

function classify(name) {
  const base = name.replace(/\.md$/, '');
  for (const [group, keys] of GROUPS) {
    for (const k of keys) if (base.includes(k)) return group;
  }
  return '其他专项';
}

function build() {
  const files = fs.readdirSync(DOCS).filter(f => f.endsWith('.md') && f !== 'README.md').sort();
  const byGroup = new Map();
  const noTitle = [];
  for (const f of files) {
    const title = firstH1(f);
    if (!title) noTitle.push(f);
    const g = classify(f);
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push({ f, title: title || '(缺 H1 标题)' });
  }
  /* 分组顺序：按 GROUPS 定义，未命中的组追加在后 */
  const order = GROUPS.map(g => g[0]).filter(g => byGroup.has(g));
  for (const g of byGroup.keys()) if (!order.includes(g)) order.push(g);

  const L = [];
  L.push('# docs 索引');
  L.push('');
  L.push('> **本文件由 `node tools/gen-docs-index.js` 生成，请勿手改**（手改会在下次生成时被覆盖）。');
  L.push('> 标题取自各文档的首个 H1；新增文档后重跑生成器即可，CI 会校验索引是否最新。');
  L.push('');
  L.push('共 ' + files.length + ' 个文档，' + order.length + ' 个分类。');
  L.push('');
  for (const g of order) {
    const items = byGroup.get(g);
    L.push('## ' + g + '（' + items.length + '）');
    L.push('');
    for (const it of items) L.push('- [`' + it.f + '`](' + it.f + ') —— ' + it.title);
    L.push('');
  }
  if (noTitle.length) {
    L.push('## ⚠️ 缺 H1 标题的文档（应补）');
    L.push('');
    for (const f of noTitle) L.push('- `' + f + '`');
    L.push('');
  }
  return L.join('\n');
}

const out = build();
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur === out) { console.log('docs/README.md 索引是最新的 ✓'); process.exit(0); }
  console.error('docs/README.md 索引已漂移 ✗ —— 请运行 node tools/gen-docs-index.js');
  process.exit(1);
}
fs.writeFileSync(OUT, out);
console.log('已生成 docs/README.md（' + out.split('\n').length + ' 行）');
