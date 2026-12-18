# S6.32 界面层残留：同步结构操作 + 冗余全量重算

> 状态：已完成（2026-12-18）
> 相关：`docs/struct-async.md`、`docs/async-ui-wiring.md`、`docs/recalc-async.md`

## 1. 起因

S6.30 之后我回头**审计界面层还有哪些路径没走异步化**，逐个 grep：

```
$ grep -rn '\bdoSort(\|\binsertRows(\|\bdeleteRows(\|\binsertCols(\|\bdeleteCols(' js/*.js
js/bootstrap.js:228:  subtotalDlg: ... pushUndo(); insertRows(ns.r2 + 1, 1); ...
js/charts.js:77:function doSort(...)          ← 定义
js/structure.js:129/136/143/155:              ← 定义
```

结论：**只剩「分类汇总」一个界面入口还在用同步 `insertRows`**。
（`doSort` 同步版已无调用方 —— 命令层与排序对话框在 S6.10 都改成了 `rsSortAsync`。）

## 2. 缺陷一：分类汇总 = 整表重建（同步）

分类汇总的流程是「先按分类字段排序，再插入汇总行」，其中 `insertRows` 会
**把整张表重建成一张新表**（S6.16 优化后仍是 O(全部格数)）：

| 操作 | 同步路径 | 异步路径 |
| --- | --- | --- |
| 30 万行 × 4 列插入 1 行 | **约 2.9 s 独占** | 最长独占 **98 ms** |

**修法**：改走 `rsStructureAsync(() => insertRowsAsync(...))`，并把后续的
`setCellInput` + 重算放进同一条 Promise 链；提示由 `rsStructureAsync` 统一发
（避免两次 toast）。

## 3. 缺陷二：合并计算在单格编辑后**冗余全量重算**

```js
setCellInput(ns.r1, ns.c1, '=SUM(...)');
recalcAll();          // ← 冗余
renderGrid();
```

`setCellInput()` 内部**已经**做了「该格 + 依赖闭包」的增量重算
（`js/interaction.js` 里甚至有同样的注释：`setCellInput 已做「该格 + 依赖闭包」的增量重算，无需再全量 recalcAll`）。
外层的 `recalcAll()` 是**纯浪费**：

| 场景（10 万个公式格） | 耗时 |
| --- | --- |
| `setCellInput`（自带增量重算） | **0 ms** |
| 之后的显式 `recalcAll()` | **421 ms** |
| 用户实际等待 | **421 ms** |

**修法**：删掉这一处冗余的全量重算。

## 4. 为什么只改了这两处

我把全部 **47 处** `recalcAll()` 调用逐个分类，结论是：

| 类型 | 处数 | 是否需要全量重算 |
| --- | --- | --- |
| 单格编辑后（`setCellInput` 一次） | **1 处** | ❌ 冗余 → 已删 |
| 多格改动后（填充 / 清除 / 格式 / 文本转换 / 排序 / 粘贴…） | 46 处 | ✅ 需要，保留 |

只有那 1 处是冗余的，其余 46 处都改了多个格，**必须**全量重算
（增量重算只覆盖被编辑格及其下游闭包）。

## 5. 验证

`test/async-ui-wiring.assert.js` 由 21 条增至 **24 条**，新增 3 条：

1. 界面层不再有同步的插入/删除行调用（分类汇总已改异步）；
2. 分类汇总改走 `insertRowsAsync`；
3. 合并计算不再在单格编辑后冗余全量重算。

既有门禁无回归：`smoke` 11（含 58 个对话框的 body/onOpen 体检）、
`formula` 178、`recalc` 16，完整 `bash test/ci.sh` **全部通过**。

## 6. 仍未解决（诚实清单）

- **大区间聚合**（`SUM(A1:Z1000)`）仍是逐格调 `cellValue`：
  实测 26 000 格约 38 ms、78 000 格约 455 ms（**线性**，不爆炸）。
  本次未优化：收益是常数倍，而异步化已经让它不阻塞界面。
- **多格改动后的全量重算仍是同步的**（46 处）：
  它们现在会独占主线程（10 万公式格约 421 ms）。
  改成异步需要逐个改调用点为 Promise 链（对话框的 foot 回调可以异步化 ✓），
  属独立任务。
- **真实浏览器验证**仍被沙箱审批拦截（第 4 次）。
