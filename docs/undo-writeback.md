# S6.23 撤销写回 / 填充 直写列块（live 活对象 75 → 0）

> 状态：已完成（2026-12-18）
> 相关：`docs/calc-nolive.md`、`docs/paste-bulk.md`、`docs/bulk-writes.md`

## 1. 问题

S6.22 之后，计算层本身不再物化。剩下两处写路径仍会把整片格塞进 live：

### 1.1 撤销/重做的写回（`js/model.js` `applyCellOps`）

```js
sh._store.putObj(+key.slice(0, u), +key.slice(u + 1), copyStruct(t));
```

`putObj` **虽也写列块**，但末尾还有一句 `this.live.set(idx, o)` ——
所以撤销一步涉及上万个格时，那一步就把上万个格塞进了 live。

### 1.2 填充（`js/fill.js`）

填充的三处写入（普通填充、格式填充、序列填充）都逐格 `ensureCell`。

## 2. 改动

### 2.1 `applyCellOps` → `putBulkOverride`

```js
sh._store.putBulkOverride(+key.slice(0, u), +key.slice(u + 1), copyStruct(t));
```

`putBulkOverride` = `live.delete(idx)` + `putBulk(...)`：直写列块，并清掉该格的
live 覆盖（读路径 live 优先，不清就会「写进去却读不出来」）。

**不依赖 live 状态**：`undo()` 在写回之后会 `invalidateGraph()`，
依赖图本来就要重建，因此写回落在 live 还是列块都不影响撤销的正确性。

### 2.2 `fill.js` 三处写入 → `putBulkOverride`

语义**逐条照搬旧实现**：

| 分支 | 旧 | 新 |
| --- | --- | --- |
| 格式填充 | `t.s = internStyle(src.s)` | 写 `s`，其余字段取**目标自己的** |
| 普通/公式填充 | 写 v/f/s/err | 同（`err: null`） |
| 序列填充 | `t.f=''; t.err=null; t.v=...` | 同（**`s` 取目标自己的**，旧实现不动 s） |

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；撤销一次「改 35 行 × 3 列并新增一批格」。

| 指标 | 旧（putObj） | 新（putBulkOverride） |
| --- | --- | --- |
| 撤销后内容 | 基准 | **逐格一致**（dump 3833 字符完全相同） |
| 撤销后 live 活对象 | **75** | **0** |

## 4. 正确性验证

新增 `test/undo-writeback.assert.js`（6 条，全部通过）：

1. 撤销写回：新旧写法结果完全一致（含新增格被删除、批注/链接保留）；
2. 撤销写回：live 活对象显著少于旧写法；
3. 撤销后重做结果与改动前一致；
4. **撤销后 live 活对象为 0**（存储保持列式）；
5. `putBulkOverride` 写入后读回是新值（live 覆盖已清）；
6. `putBulkOverride` 后再取活对象也是新值。

既有门禁无回归：`history` 21、`undo-gate` 9、`smoke` 11、
`calc-nolive` 10，完整 `bash test/ci.sh` **全部通过**。

## 5. 过程中修正的测试脚本问题（两处，都不是产品缺陷）

1. **旧路径复刻漏了 `rollBase(L.ops, -1)`**：真实 `undo()` 会滚增量基线，
   复刻时漏掉 → 第二个变体拿到**错基线** → 撤销结果不一致。
   与 S6.20 遇到的问题同源：**复刻旧实现做对拍时必须连同连带动作一起复刻**。
2. **用例之间状态未隔离**：前一个用例留下的撤销层与基线会影响后一个用例的
   差分基准；第三个用例已显式清空撤销栈与基线后独立测量。

## 6. 仍未解决（诚实清单）

- **`js/interaction.js` 的拖拽填充兜底路径**仍逐格 `ensureCell`。
  它只在 `fill.js` 的 `fillHandleRelease` 缺失时才走（当前不会走），优先级低。
- **填充的公式格**仍会物化：`computeCell` 虽然不再物化，
  但填充本身要把公式写进目标格 → `putBulkOverride` 写块 ✓，
  随后 `computeCell` 重算 → `evalWindow` 用 `readF`/`writeV` ✓ → 也不物化 ✓
  （这一条已由 S6.22 的改造顺带解决）。
- **撤销/重做**的 `restoreMeta` 会重建工作表元数据，但**复用同一个 cells 视图**，
  不重建存储 ✓。
