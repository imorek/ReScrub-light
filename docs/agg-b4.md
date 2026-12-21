# B4 · 块级聚合摘要缓存（S6.53，2026-12-21）

## 问题

大区间聚合（SUM/AVERAGE/MAX/MIN…）的融合规约逐格 unpack + asNum：`SUM(A1:Z1000)`
26 000 格 ~38 ms、78 000 格 ~455 ms，线性。重算风暴里多个区间重叠时（如 20 个 SUM
公式共享大块），同一批格被反复扫描。

## 方案

按 **(列, 块)** 缓存摘要 `{sum, count, min, max, nonEmpty, product, hasF, epoch}`：

- 首次聚合扫一次块建摘要（O(块内格数)），之后同块复用 O(1)——大区间 O(格数)→O(块数)；
- 整块覆盖且命中 → **不读块本体**（readBlock 都省掉）；
- 命中仍按格登记依赖（curRefs），与逐格路径同集合——依赖图语义不变。

## 失效口径（三源，全部对齐 dirtyKeys 单一事实源）

| 源 | 触发 | 机制 |
|---|---|---|
| 脏块 | 块内任一格写入/搬移/撤销 | `aggDirtyBlocks`（写入漏斗 getCell/ensureCell/markDirtyKey/storeWriteRows 同步维护，键 `sheet\x01c:b`） |
| 公式格 | 块内任一格是公式 | 摘要建时探测 `hasF`；命中但 hasF → 逐格走 cellValue（值随递归/环依赖变化） |
| 纪元 | dirtyKeys 清空（快照恢复等整簿重置） | `bumpAggEpoch()` +1，缓存条目携带 epoch |

## 一致性口径（与 B3 同级承诺）

- **仅单列区间用摘要**：多列区间保留行外层逐格遍历——浮点累加顺序与 legacy
  逐位一致（加法不可结合，顺序改变会差最后一位）；
- 摘要数值口径与融合规约完全相同（asNum / 非空判定）；
- 带谓词的聚合（SUMIF 等）不适用，仍走 B3 异步切片。

## 实测（同机，vm harness，5 万行单列）

| 口径 | 数值 |
|---|---|
| cold（首次，建摘要） | ~22 ms |
| warm（摘要命中，单次） | ~0.35 ms（**~63×**） |

## 验证

`test/agg-b4.assert.js`（29 条）：摘要 vs legacy 逐字段对拍（3 种值分布 × 7 个聚合
函数）、脏块失效、纪元失效、公式格回退、依赖登记、异步一致、warm/cold 性能。

## 落地

- `js/model.js`：`aggDirtyBlocks` + `markAggBlockDirty()`（写入漏斗同步维护）
- `js/block-overflow.js`：`aggEpoch` / `bumpAggEpoch()`（恢复时清空脏块集合）
- `js/formula.js`：`rangeValues` 融合规约块的摘要路径（`st._aggSum`）
