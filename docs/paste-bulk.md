# S6.21 粘贴直写列块（live 活对象 60 → 6）

> 状态：已完成（2026-12-18）
> 相关：`docs/bulk-writes.md`、`docs/format-bulk.md`

## 1. 问题

S6.20 把「清除 / 简繁转换 / 填充」都改成了直写列块，
但**粘贴**（`pasteClip()`，`js/history.js`）仍逐格 `ensureCell`：

```js
const t = ensureCell(r, c);            // ← 物化一个 live 活对象
if (src) {
  if (src.f) { ...; t.f = f; t.v = src.v; t.s = src.s; computeCell(r, c); }
  else { t.f = ''; t.v = src.v; t.err = null; t.s = src.s; }
} else { t.v = ''; t.f = ''; t.s = null; }
```

粘贴一个大区域 → 整个区域被塞进 live，存储从列式退化成非列式。

## 2. 改动

目标格改用 `putBulkOverride()` 直写列块，**语义逐条照搬旧实现**：

| 分支 | 旧实现 | 新实现 |
| --- | --- | --- |
| 有公式 | `t.f=平移后的公式; t.v=src.v; t.s=src.s;` 再 `computeCell` | 同（先写块，再 `computeCell`） |
| 无公式 | `t.f=''; t.v=src.v; t.err=null; t.s=src.s;` | 同（`err: null`） |
| 空源 | `t.v=''; t.f=''; t.s=null;` | 同（**`err` 不重置**，与旧行为一致） |

**目标的批注与链接保持原样**（旧实现不动 `t.cmt` / `t.link`）——
写回时读的是目标自己的 cmt/link，而不是源的。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；粘贴 20 行 × 3 列（含普通值、空值、
公式、空源四类），目标区预置批注/链接/错误码。

| 指标 | 旧写法 | 新写法 |
| --- | --- | --- |
| 粘贴结果 | 基准 | **逐格一致**（dump 长度 2678，完全相同） |
| 新增 live 活对象 | **60** | **6**（只剩公式格） |

## 4. 正确性验证

新增 `test/paste-bulk.assert.js`（6 条，全部通过）：

1. 粘贴：新旧写法结果**逐格一致**（含公式平移、样式、批注/链接保留、错误重置）；
2. 粘贴：live 活对象显著少于旧写法（只有公式格需要物化）；
3. 粘贴区首格的值为粘贴内容；
4. 粘贴区公式已写入；
5. 粘贴确实改变了内容；
6. **粘贴可撤销回原样**。

既有门禁无回归：`history` 21、`smoke` 11、`undo-gate` 9，
完整 `bash test/ci.sh` **全部通过**。

## 5. 仍未解决（诚实清单）

- **公式格仍会物化**：`computeCell()` → `evalWindow()` → `getCell()`
  会把该格登记进 live。要彻底消除，需要改计算层的取格方式
  （让 `evalWindow` 直接从列块读公式而不物化），属独立任务。
- 本阶段只覆盖**工作簿内粘贴**（`clipData` 路径）；
  从系统剪贴板读文本的分支最终也走同一个 `apply()`，因此一并受益。
