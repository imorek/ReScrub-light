#!/usr/bin/env node
'use strict';
/* ===========================================================================
 * tools/fix-stale-claims.js —— 按门禁登记表订正文档里的陈旧结论
 * ---------------------------------------------------------------------------
 * 与 test/doc-staleness.assert.js 共用同一张 CLAIMS 表（单一事实源）：
 * 门禁负责**发现**「文档说没做、实现其实已存在」，本工具负责**订正**。
 *
 * 订正约定（与门禁的删除线语义配套）：
 *   ~~原结论~~（**已解决**：实现证据）
 * —— 保留原文以便追溯，删除线让门禁自动视其为已失效，违规数随之下降。
 *
 * 用法：
 *   node tools/fix-stale-claims.js --dry    # 只预览将改哪些地方（默认）
 *   node tools/fix-stale-claims.js --apply   # 实际写入
 *
 * 注意：本工具**只处理已登记且探针证明实现存在**的断言。
 *       真开口项（探针为 false）不会被触碰 —— 那是门禁的判定，不是清理对象。
 * =========================================================================== */
const fs = require('fs'), path = require('path');
const { CLAIMS } = require('../test/doc-staleness.assert.js');

const APPLY = process.argv.includes('--apply');
const DOCS = path.resolve(__dirname, '..', 'docs');

/* 给一段文本加删除线：跨行时逐行加（Markdown 的 ~~ 不跨行生效）；
   并清掉区间内残留的 ** —— 加粗与删除线嵌套会产生畸形语法。 */
function strike(txt) {
  const clean = txt.replace(/\*\*/g, '');
  if (!clean.includes('\n')) return '~~' + clean + '~~';
  return clean.split('\n').map(l => (l.trim() ? '~~' + l + '~~' : l)).join('\n');
}

/* 把匹配区间扩展到完整的 **粗体** 边界（**只在所在行内**分析）。
   为什么必须做：陈旧断言常写成「**其余选区级写操作**仍未转换」，正则只命中其中一部分，
   直接包删除线会得到 `**~~其余…**仍未转换~~` 这种加粗/删除线交错的畸形语法。
   为什么只在行内：从文件开头累计 `**` 会被代码块、其他段落的标记带偏，
   实测会一路吞掉数百字（把无关句子也划掉）。行内计数才与 Markdown 的实际配对一致。 */
function expandToBold(txt, start, end) {
  const ls = txt.lastIndexOf('\n', start - 1) + 1;          /* 行首 */
  let le = txt.indexOf('\n', end); if (le < 0) le = txt.length;  /* 行尾 */
  const line = txt.slice(ls, le);
  const relS = start - ls, relE = end - ls;
  const opens = (line.slice(0, relS).match(/\*\*/g) || []).length;
  if (opens % 2 === 0) return [start, end];                  /* 不在粗体内 */
  const lb = line.lastIndexOf('**', relS - 1);
  if (lb < 0) return [start, end];
  /* 左扩到粗体起点后，先看区间内 `**` 是否已配平：
     · 已配平（偶数）—— 说明匹配的文本本身就跨越了闭合标记，无需再向右扩；
     · 未配平（奇数）—— 闭合标记在匹配之后，向右扩到它。
     初版无条件向右找 `**`，在「闭合标记已被匹配吞掉」的情形下会找不到（或找到下一个
     无关的标记），于是左扩后留下一个悬空 `**` → 被差分自校验拦下。 */
  const inner = (line.slice(lb, relE).match(/\*\*/g) || []).length;
  if (inner % 2 === 0) return [ls + lb, end];
  const rb = line.indexOf('**', relE);
  if (rb < 0) return [start, end];                           /* 本行没有配对 → 保守放弃扩展 */
  return [ls + lb, ls + rb + 2];
}

/* 统计不配平处数（按行看 ~~ 与 ** 的奇偶）。 */
function countUnbalanced(txt) {
  let n = 0;
  for (const l of txt.split('\n')) {
    if ((l.match(/~~/g) || []).length % 2) n++;
    if ((l.match(/\*\*/g) || []).length % 2) n++;
  }
  return n;
}

/* 自校验用**差分**口径：只在订正使不配平处数**增加**时才拦。
   为什么不能要求「订正后必须全配平」：部分文档**原文就有**不配平的 `**`
   （实测 aggregate-fused.md / live-bloat-summary.md 各若干处），
   用绝对口径会把它们误判为「工具弄坏的」而拒绝订正。 */
let changed = 0, skipped = 0, already = 0;
const report = [];

for (const c of CLAIMS) {
  const file = path.join(DOCS, c.doc);
  if (!fs.existsSync(file)) { report.push('? 文档不存在: ' + c.doc); skipped++; continue; }
  let txt = fs.readFileSync(file, 'utf8');
  const m = txt.match(c.phrase);
  if (!m) { report.push('= 已清理/未命中: ' + c.id + ' (' + c.doc + ')'); already++; continue; }

  /* 已经在删除线里 → 不重复处理 */
  const before = txt.slice(0, m.index);   /* 判定是否已在删除线内 */
  if ((before.match(/~~/g) || []).length % 2 === 1) {
    report.push('= 已在删除线内: ' + c.id); already++; continue;
  }

  const [bs, be] = expandToBold(txt, m.index, m.index + m[0].length);
  const note = strike(txt.slice(bs, be)) + '（**已解决**：' + c.impl + '）';
  txt = txt.slice(0, bs) + note + txt.slice(be);
  const orig = fs.readFileSync(file, 'utf8');
  const d0 = countUnbalanced(orig), d1 = countUnbalanced(txt);
  if (d1 > d0) {
    report.push('✗ 订正会新增 Markdown 不配平（' + d0 + ' → ' + d1 + '），已跳过: ' + c.id);
    skipped++; continue;
  }
  if (APPLY) fs.writeFileSync(file, txt);
  report.push((APPLY ? '✓ 已订正: ' : '· 待订正: ') + c.id + '  →  docs/' + c.doc);
  changed++;
}

console.log(report.join('\n'));
console.log('\n' + (APPLY ? '已写入' : '预览（未写入）') + '：订正 ' + changed + ' 条，已清理/跳过 ' + already + ' 条，缺失 ' + skipped + ' 条');
if (!APPLY && changed) console.log('→ 确认无误后加 --apply 实际写入');
