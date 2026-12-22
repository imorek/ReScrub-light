# W13 跨表公式引用纳入依赖图

> 状态：已完成（2026-12-21）
> 相关：`docs/recalc-differential.md`（随机对拍）、`docs/p3-s4-2-recalc.md` §8（缺口出处）、
> `docs/recalc-async.md`、`docs/task-plan.md` §五

## 1. 待办项的表述与事实不符（先说这件事）

待办清单里的原文是：

> **跨 sheet 公式引用纳入依赖图**：现依赖键是本表下标，改别的表不触发本表重算。

按这句话读，问题是「依赖图漏记了跨表引用」。实测（本轮开工前，30 万格与 50 行两种规模的
最小用例都试过）得到的是另一个结论：

| 探针 | 改前实测结果 |
| --- | --- |
| `=乙!A1*2` | `v=''`、`err='#ERROR!'` |
| `=乙!A1` | `v=''`、`err='#ERROR!'` |
| `=SUM(乙!A1:A3)` | `v=''`、`err='#ERROR!'` |
| `tokenize("乙!A1")` | `[{t:'bad',v:'乙'},{t:'bad',v:'!'},{t:'ref',v:'A1'}]` |

也就是说：引擎**根本没有跨表引用语法**——`甲!A1` 里的中文表名与 `!` 在词法阶段就落成
bad token，整条公式报语法错误。既然引用语法不存在，依赖图自然无从登记，「漏记」这个
前提不成立。相关文档的说法也彼此矛盾：

- `docs/recalc-differential.md` §2 把「跨表引用 `=甲!B4`」列为**已覆盖的公式形态**；
- `docs/open-file-io.md` §4 却写明「本引擎暂不支持跨表引用」，因此导入 xlsx 时跨表公式
  一律退化为文件缓存值；
- `docs/followup-plan.md` §7 更把它列为**有意排除**的非目标。

随机对拍此前之所以"通过"，是因为它只要求**同步与异步一致**：跨表公式两边一致地
`#ERROR!` 也算一致。本轮把这个盲区一并堵上（见 §5 断言）。

## 2. 改动：词法 → 求值 → 依赖 → 传播

### 2.1 词法层（`js/formula.js` `tokenize`）

在单元格引用识别之前插入跨表识别：`表名!单元格` / `表名!区域`，表名可加单引号
（含空格等特殊字符时必须加）。生成的 token 除 `t/v` 外多带 `snm`（目标表名）：

```js
t.push({ t: 'ref',   v: csM[1] + '!' + xRefM[0],            snm: xnm });
t.push({ t: 'range', v: csM[1] + '!' + xRefM[0] + xRngM[0], snm: xnm });
```

放在引用识别之前的必要性：否则 `甲!` 会先落成 bad token。单引号表名用 `'([^']*)'`
捕获，引号内的内容不受 `!` 影响。

### 2.2 求值层（`refValue` / `rangeValues` / `crossCellValue`）

- `refValue`：先 `splitSheetRef` 拆表名，`sheetByName` 查表；**表名不存在 → `#REF!`**
  （不再退化为语法错误）。命中则走 `crossCellValue`。
- `rangeValues`：跨表区域**逐格**取值。跨表区域不走融合规约与块级直读（目标表列块布局与
  本表无关，逐格是唯一稳妥口径）；返回形状仍是 `{range, values, rows, cols}`，
  因此 `SUM`/`AVERAGE` 等聚合照常可用。
- `crossCellValue(si, sh, r, c, stack)`：目标格是公式且本窗口未求值 → 就地递归
  `evalWindow(idx, st, si)`；**正在求值中**（`winOf === recalcWin && doneOf !== recalcWin`）
  → 环，返回 0，并置 `sh._xCycle = true`。
- `refIsBad` / `refPosition`：先剥表名再校验坐标（`ROW`/`COLUMN` 的冷路径用它）。

### 2.3 求值窗口可重入（`evalWindow(idx, st, si)`）

跨表递归必须切上下文，但**只在校表时切**：

```js
const sh = si === undefined ? (buildingSheet || CS()) : sheets[si];
const sameSheet = (sh === buildingSheet);
if (!sameSheet) { buildingSheet = sh; pendingSet = null; }
/* …求值… 返回前还原 buildingSheet / pendingSet / curRefs / curXRefs */
```

`si` 与本表相同（含未传的同表路径）时**完全不切**，因此既有同表行为逐位不变；
只有跨表才「保存 → 切换 → 还原」。跨表递归时 `pendingSet = null`：跨表上游不在本表闭包里，
必须按需算准，不能受本表闭包限制。

### 2.4 依赖分两层

| 层 | 存哪 | 键 | 含义 |
| --- | --- | --- | --- |
| 表内边 | 沿用 `sheet._ref` / `sheet._dep` | 本表下标 `r*maxc+c` | 与改前完全一致 |
| 跨表边 | 新增 `sheet._xref` / `sheet._xin` | `xkeyOf(si, idx)` | 见下 |

- `_xref`（挂在**公式格所在表**）：`本表公式格 idx → [跨表格坐标]`
- `_xin`（挂在**被引用格所在表**）：`被引用格 xkey → [{si, idx} 引用它的公式格]`

跨表坐标可逆编码（避免引入字符串键）：

```js
const XKEY_SPAN = 134217728;            /* 2^27 > GRID_ROW_HARD × MAXC */
function xkeyOf(si, idx) { return si * XKEY_SPAN + idx; }
function xkeySplit(gk) { const si = Math.floor(gk / XKEY_SPAN); return { si, idx: gk - si * XKEY_SPAN }; }
```

取表号用 `Math.floor` 而不是 `| 0`：`si` 稍大时 `si * XKEY_SPAN` 会越过 int32 边界。

### 2.5 增量传播（`recalcFrom` → `xSpread`）

`recalcFrom` 先照旧算本表闭包，末尾把「本表这一批被改动的格」交给 `xSpread`：
沿 `_xin` 找「跨表引用这些格的公式格」，按表分组后对每张表各做一次闭包重算
（`recomputeClosureIn`），把重算到的格继续入队 → 传播可以传递（甲 → 乙 → 丙）。
队列去重 + 单次上限 256，防表间相互引用时扩增。

### 2.6 全量建图与环的回退条件

- `recalcGraphAll()` 改为走 `recalcTableGraph(sh, si)`：重建本表的表内边与跨表边
  （重建前 `xDropAllRefs` 摘干净旧边，避免 `_xin` 悬空），跨表上游按需递归建图。
  `_buildingGraph` 标记防重入（表间互相引用时沿用「不死循环」语义）。
- 异步版（`recalcGraphAllAsync`）初始化同样清跨表边，并把 `si` 传给 `evalWindow`。
- 环的回退条件收窄为 **`_hasCycle && !_xCycle`**：跨表环由图模式给出确定结果，
  不回退 legacy（legacy 路径不支持跨表，回退反而会得出不一致的值）。纯本表环的
  legacy 回退**保持原样**（`test/cross-sheet-dep.assert.js` E3 专门守这一条）。
- `invalidateGraph()` 一并作废 `_xref/_xin/_xCycle`。

## 3. 契约与边界（不改动的部分）

- **快照 / 外部契约不变**：`_xref`、`_xin`、`_xCycle`、`_buildingGraph` 都以下划线开头，
  与 `_ref`/`_dep`/`_volatile` 同一约定，不进快照、不进外部契约。
- **导入 xlsx 仍按文件缓存值落地**（`xlsxHasSheetRef` 判断保留）：Excel 里出现
  `[工作簿]表!A1` 这类**外部工作簿**引用时，本引擎没有可映射的目标，硬转公式会从
  「有缓存值」退化为「`#REF!`」，属功能倒退。用户可在表内改写成 `表名!A1` 走本引擎求值。
- **本表内引用、聚合、易失函数、循环回退的既有语义逐位不变**（既有断言全绿，见 §5）。
- 跨表区域逐格取值，未做块级直读 / 融合规约：跨表大区间会比同表慢，属已知边界。

## 4. 实测

在 50 行小表上的行为探针（`node test/cross-sheet-dep.assert.js` 的覆盖范围）：

| 场景 | 结果 |
| --- | --- |
| `=乙!A1`、`=乙!A1*2`、`=SUM(乙!A1:A3)` | 5 / 10 / 21（改前一律 `#ERROR!`） |
| `='表 1'!A1`（引号表名） | 42 |
| `=乙!$A$1+甲!A1`（绝对 + 跨表与本表混用） | 10 |
| `=不存在!A1` | `#REF!` |
| `=ROW(乙!A5)` / `=COLUMN(乙!C1)` | 5 / 3 |
| 改上游 `乙!A1` → 下游 `甲!A1` | 同步更新（增量传播） |
| 甲 → 乙 → 丙 链 | 改源头后两级都更新 |
| 下游改回普通值 | 边被摘除，不再被上游带动 |
| 跨表环 `甲!F1 ↔ 乙!F1` | 两侧 0、无错误码、`_xCycle = true` |
| 纯本表环 | 仍 0（legacy 回退语义不变） |
| `invalidateGraph()` 后重建 | 引用与传播都恢复正确 |

随机对拍（`test/recalc-differential.assert.js`，两张表 40×5、8 类公式形态）：

| 批次 | 结果 |
| --- | --- |
| `RS_DIFF_BATCHES=5` | PASS 8 / FAIL 0 |
| `RS_DIFF_BATCHES=30` | PASS 8 / FAIL 0 |

新增第 4 条断言专门统计跨表公式格：**跨表公式全部求值成功、`#REF!`/`#ERROR!` 计数为 0**
——这条正是用来堵「两边一致地失败也能通过」的盲区。

## 5. 门禁

- 新增 `test/cross-sheet-dep.assert.js`：**37 条**（A 源码接线 6 条 / B 求值 10 条 /
  C 依赖登记 4 条 / D 增量传播 8 条 / E 环 3 条 / F 失效与重建 4 条 / G 异步一致与快照 2 条）。
- `test/recalc-differential.assert.js` 由 7 条增至 **8 条**（补跨表真求值断言）。
- 两者均已并入 `test/ci.sh` 第 6 步。
- 既有断言回归全绿：公式 178、依赖图与增量 14、增量重算 17、热数据视图 16、
  撤销 21、range-dep 5、撤销基线 29、环路记忆化 3、计算层不物化 10、
  单元格枚举 16、流式快照 20。

## 6. 仍未解决（诚实清单）

- **跨表区域逐格取值**：未做块级直读与融合规约，跨表大区间相对同表慢；
  常被引用的跨表大区间可考虑加一层摘要缓存（与本表 `_aggSum` 同级，但键要带表号）。
- **`legacyMode` 下跨表只读缓存值**：循环引用回退路径按「整表 4 轮」收敛，
  跨表再递归会与它的口径打架。跨表 + 纯本表环的组合场景因此不做二次迭代，
  结果与「不死循环」的既有近似语义一致，但不保证与 Excel 的迭代计算等价。
- **导入侧未放开**：xlsx 里的跨表公式仍按文件缓存值落地（外部工作簿引用无法映射），
  可另立一项：识别同工作簿内的跨表公式并改写为 `表名!A1`。
- **表间循环引用不做迭代计算**：`甲!A1` ↔ `乙!A1` 直接返回 0，与项目既有的环语义一致，
  不是 Excel 的「迭代求解」。
- **单引号表名的转义**：表名内含单引号时无法表达（`'a''b'!A1` 不支持），
  当前用例不涉及，未做。
- 本轮未做浏览器端真机验证（改为 Node 侧断言 + 对拍），与 C1 之后的既有口径一致。
