#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * test/doc-staleness.assert.js —— 文档「仍未解决」结论的时效性门禁
 * ---------------------------------------------------------------------------
 * 为什么需要它（2026-12-22 评审实测）：
 *   抽样核查各专项文档「仍未解决 / 诚实清单」段落里的开口项，**7 条抽样全部
 *   已被后续工作解决**，而文档没跟着更新。例如 cross-review-s2-3.md 仍写着
 *   「S2.3 非视口 Block 换出尚未实施」，而 js/block-overflow.js 早已落地。
 *   这类漂移比缺功能更危险：它误导下一个读者（包括未来的自己）去做已完成的事，
 *   或据此得出「这条路走不通」的错误判断。
 *
 *   根因是**结构性的**：每完成一个 S6.x，旧文档里的「仍未解决」就过时一次，
 *   而此前没有任何机制能发现这件事。
 *
 * 做法（棘轮式，与 test/bench-baseline.json 的思路一致）：
 *   每条 CLAIM = 「文档里的陈旧断言」+「对应实现是否已存在的探针」。
 *   若断言仍在文中 **且** 探针证明实现已存在 → 记为一次违规（stale）。
 *   - 违规数 > 基线：说明有人新写了一条注定过时的断言 → 失败；
 *   - 违规数 < 基线：说明清理有进展 → 提示可收紧基线（不失败）；
 *   - 断言已被清理（文中不再有该句）：自动跳过，无需改本文件 ✓。
 *
 *   每条 CLAIM 都带 **selfCheck**：验证探针本身确实能检出实现。
 *   若探针写错（永远返回 false），门禁会变成「永远通过」的假绿灯 ——
 *   这正是本项目多次踩过的坑，所以自检是强制的。
 *
 * 运行：node test/doc-staleness.assert.js          # 按基线判定
 *       node test/doc-staleness.assert.js --report  # 只报告当前违规，不判定
 * =========================================================================== */
const fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const JS = path.join(ROOT, 'js');
const TEST = path.join(ROOT, 'test');

const read = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { return ''; } };

/* ---- 探针工具：在指定文件里找实现证据 ---- */
function inJs(file, re) { return re.test(read(JS, file)); }
function inTest(file, re) { return re.test(read(TEST, file)); }
function fileExists(rel) { return fs.existsSync(path.join(ROOT, rel)); }

/* 判断正则命中的位置是否落在 ~~删除线~~ 之内。
   订正约定是「~~原结论~~ → 已于 Sx.x 解决（证据）」——保留原文以便追溯，
   但删除线内的断言**已失效**，不应再记为违规。
   若不处理这一层，清理动作反而会让门禁一直红（假阳性），
   于是「订正」与「门禁」互相打架。 */
function claimedAndLive(txt, re) {
  const m = txt.match(re);
  if (!m) return false;
  const at = m.index;
  /* 统计命中点之前出现的 ~~ 个数：奇数个 = 正处于删除线内 */
  const before = txt.slice(0, at);
  const strikes = (before.match(/~~/g) || []).length;
  return strikes % 2 === 0;
}

/* ===========================================================================
 * CLAIM 表：文档里的陈旧断言 ↔ 实现已存在的证据
 * ---------------------------------------------------------------------------
 * phrase：匹配「陈旧断言」的正则（命中即认为文中仍有该断言）
 * probe ：返回 true 表示「对应实现已存在」→ 该断言已过时
 * selfCheck：验证 probe 不是恒假的假绿灯
 * =========================================================================== */
const CLAIMS = [
  {
    id: 'block-overflow-impl',
    doc: "cross-review-s4-3.md",
    phrase: /Block\s*换出到\s*IndexedDB\s*尚未实施|非视口\s*Block\s*换出[^\n]{0,20}尚未实施/,
    impl: 'js/block-overflow.js（按 Block 溢出与换出/换入）',
    probe: () => fileExists('js/block-overflow.js') && inJs('block-overflow.js', /blockOverflowEvict|blockOverflowLoadAll/),
    selfCheck: () => fileExists('js/block-overflow.js')
  },
  {
    id: 'json-lazy-wired',
    doc: 'json-lazy-import.md',
    phrase: /尚未把该分块路径接到[^\n]{0,20}打开\s*\.json|尚未接到[^\n]{0,10}主流程/,
    impl: 'js/backend.js 的 onSheetBlock / blockRows 惰性交付',
    probe: () => inJs('backend.js', /onSheetBlock|blockRows/),
    selfCheck: () => inJs('stream-import.js', /onSheetBlock|blockRows/) || inJs('backend.js', /onSheetBlock|blockRows/)
  },
  {
    id: 'bulk-writes-converted',
    doc: 'format-bulk.md',
    phrase: /其余选区级写操作[^\n]{0,10}仍未转换/,
    impl: 'putBulkOverride 已接入清除/简繁/填充（S6.20 bulk-writes）',
    /* 探针要匹配**定义**而非 mere 提及：定义在 SheetStore.prototype 上，调用方是 st.putBulkOverride(...)。
       （初版自检写的是 /function putBulkOverride/，恒假 → 被自检当场抓出，这正是自检存在的意义。） */
    probe: () => inJs('model.js', /SheetStore\.prototype\.putBulkOverride/) && inJs('commands.js', /putBulkOverride/),
    selfCheck: () => inJs('model.js', /SheetStore\.prototype\.putBulkOverride/)
  },
  {
    id: 'recalc-async-cmds-done',
    doc: 'recalc-async-cmds.md',
    phrase: /其余约\s*\d+\s*处[^\n]{0,20}同步\s*`?recalcAll\(\)`?\s*仍未转换/,
    impl: 'rsRecalcThen 统一出口（S6.34 批量转换）',
    probe: () => (read(JS, 'commands.js').match(/rsRecalcThen\(/g) || []).length >= 8,
    selfCheck: () => (read(JS, 'commands.js').match(/rsRecalcThen\(/g) || []).length >= 1
  },
  {
    id: 'agg-single-formula-split',
    doc: 'aggregate-fused.md',
    phrase: /要彻底消除，需要把\*\*单个区间公式\*\*也切开异步求值/,
    impl: '大区间单聚合公式异步切分求值（S6.33 agg-async）',
    probe: () => fileExists('test/agg-async.assert.js') || inJs('formula.js', /aggAsync|AGG_SHARD|shardAgg/i),
    selfCheck: () => fileExists('test/agg-async.assert.js') || inJs('formula.js', /aggregate/)
  },
  {
    id: 'idb-verified-chrome',
    doc: 'multitab-conflict.md',
    phrase: /IndexedDB\s*仍未经真实浏览器验证/,
    impl: 'Chrome 真 IDB 下已验证冲突判定（S6.43）',
    probe: () => inTest('browser-verify-chrome.mjs', /conflictDetected/) && inTest('browser-verify-chrome.mjs', /rawIDB|hasIDB/),
    selfCheck: () => fileExists('test/browser-verify-chrome.mjs')
  },
  {
    id: 'save-real-idb',
    doc: 'save-real.md',
    phrase: /本机浏览器没有任何可用持久化存储|IndexedDB\s*与\s*localStorage\s*同时坏/,
    impl: 'Chrome 下 saveWhere === "indexeddb" 已实测（S6.43）',
    probe: () => inTest('browser-verify-chrome.mjs', /saveWhere === 'indexeddb'/),
    selfCheck: () => fileExists('test/browser-verify-chrome.mjs')
  },
  /* 下面两条是 2026-12-22 追加：核查「v1 快照还剩谁在用」时发现两处文档互相矛盾。
     事实（已实测）：js/flows.js 用的是 snapshotCompact()（v2），全仓 snapshot() v1 只剩
     js/backend.js 两个永不触发的兜底分支；js/history.js 里也已有一条 S6.x 订正说明此事。
     因此「只剩流程包导出在用」是错的 —— task-plan.md 的 C3「已无任何活调用方」才是对的。 */
  {
    id: 'v1-flow-export-caller',
    doc: 'audit-s6.md',
    phrase: /v\{?1\}?\s*外部契约仍约[^\n]{0,40}只剩流程包导出在用|v1 外部契约仍约[^\n]{0,40}只剩流程包导出在用/,
    impl: 'js/flows.js 用 snapshotCompact()（v2）；v1 snapshot() 已无活调用方',
    probe: () => inJs('flows.js', /snapshotCompact\(/) && !/[^A-Za-z]snapshot\(\)/.test(
      read(JS, 'flows.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\*.*$/gm, '')),
    selfCheck: () => inJs('flows.js', /snapshotCompact\(/)
  },
  {
    id: 'v1-livebloat-caller',
    doc: 'live-bloat-summary.md',
    phrase: /紧凑快照\s*v\{?1\}?\s*外部契约[\s\S]{0,40}只剩流程包导出在用|v1 外部契约[^\n]{0,40}只剩流程包导出在用/,
    impl: '同上：v1 snapshot() 已无活调用方（flows.js 走 v2）',
    probe: () => inJs('flows.js', /snapshotCompact\(/),
    selfCheck: () => fileExists('js/flows.js')
  },
  {
    id: 'worker-e2e-idb',
    doc: 'worker-e2e.md',
    phrase: /IndexedDB\s*与\s*localStorage\s*都不可用/,
    impl: 'Chrome 下 IndexedDB 可用已实测（S6.43）',
    probe: () => inTest('browser-verify-chrome.mjs', /rawIDB|hasIDB/),
    selfCheck: () => fileExists('test/browser-verify-chrome.mjs')
  }
];

/* 棘轮基线：当前已知仍存在的陈旧断言数。清理完成后应逐步收紧到 0。 */
const BASELINE = Number(process.env.DOC_STALENESS_BASELINE !== undefined
  ? process.env.DOC_STALENESS_BASELINE
  : fs.existsSync(path.join(__dirname, 'doc-staleness-baseline.json'))
    ? JSON.parse(fs.readFileSync(path.join(__dirname, 'doc-staleness-baseline.json'), 'utf8')).stale
    : CLAIMS.length);

/* 导出纯函数供自检验证（不影响 CLI 行为） */
module.exports = { claimedAndLive, CLAIMS, DOCS, JS, TEST, ROOT };

let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

if (require.main === module) {
console.log('=== 文档陈旧结论门禁（棘轮基线 = ' + BASELINE + '）===');

/* ---- 0a. 删除线语义自检（订正约定依赖它，写错会让「订正」与「门禁」互相打架） ---- */
console.log('-- 删除线语义自检 --');
{
  const re = /尚未实施/;
  const cases = [
    ['普通陈述仍算有效断言', 'Block 换出尚未实施', true],
    ['删除线内的断言视为已失效', '~~Block 换出尚未实施~~ → 已于 S6.2 解决', false],
    ['删除线之后的新陈述仍有效', '~~旧话~~ 另有一句尚未实施', true],
    ['整段被划掉则失效', '前言 ~~结论：尚未实施~~ 后记', false]
  ];
  for (const [name, txt, want] of cases) {
    ok(claimedAndLive(txt, re) === want, name, { want: want, got: claimedAndLive(txt, re) });
  }
}

/* ---- 0b. 自检：探针不得恒假（否则门禁是假绿灯） ---- */
console.log('-- 探针自检 --');
for (const c of CLAIMS) {
  ok(c.selfCheck() === true, '探针自检 ' + c.id + '（' + c.impl + '）');
}

/* ---- 1. 逐条判定 ---- */
console.log('-- 陈旧断言扫描 --');
const stale = [];
const cleaned = [];
const missingDoc = [];
for (const c of CLAIMS) {
  const txt = read(DOCS, c.doc);
  if (!txt) { missingDoc.push(c.doc); continue; }
  const stillClaimed = claimedAndLive(txt, c.phrase);   /* 删除线内的断言视为已失效 */
  if (!stillClaimed) { cleaned.push(c.id); continue; }        /* 已清理 → 跳过 */
  if (c.probe()) stale.push({ id: c.id, doc: c.doc, impl: c.impl });
}

for (const s of stale) {
  console.log('  ⚠ 陈旧：docs/' + s.doc + ' 仍称未完成，但实现已存在 → ' + s.impl);
}
for (const id of cleaned) console.log('  ✓ 已清理：' + id);
for (const d of missingDoc) console.log('  ? 文档不存在（跳过）：' + d);

console.log('\n当前陈旧断言 ' + stale.length + ' 条 / 基线 ' + BASELINE + ' 条（已清理 ' + cleaned.length + ' 条）');

if (process.argv.includes('--report')) {
  /* 报告模式：输出可供写入基线的 JSON */
  console.log(JSON.stringify({ stale: stale.length, ids: stale.map(s => s.id) }, null, 2));
  process.exit(0);
}

ok(stale.length <= BASELINE, '陈旧断言未超过棘轮基线（新增陈旧断言即失败）',
  { now: stale.length, baseline: BASELINE, ids: stale.map(s => s.id) });
if (stale.length < BASELINE) {
  console.log('  ℹ 清理有进展：可把基线收紧到 ' + stale.length +
    '（test/doc-staleness-baseline.json 或 DOC_STALENESS_BASELINE）');
}

console.log('\n=== 文档陈旧结论门禁断言汇总 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
process.exit(fail ? 1 : 0);
}
