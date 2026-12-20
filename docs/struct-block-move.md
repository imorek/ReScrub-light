# S6.50 结构搬移块对齐零拷贝（B6）

## 背景

结构操作（插入/删除行列）此前走 `relayoutCells`：新建一张 SheetStore，逐格
`putBulk` 把全表搬进新表。30 万行 × 4 列实测整段 3.2～4.5 s（其中逐格写回
约 500 ms + 120 万个临时对象）。tech-plan §7 B6 要求按 `STORE_BLK`（100 行/块）
对齐时整块移动块引用，跳过逐格复制。

## 实现

`js/structure.js` 新增四个核心（同步/异步 × 行/列）：

| 函数 | 职责 |
| --- | --- |
| `shiftRowsCore` / `shiftRowsCoreAsync` | 行搬移：`cols[c]` 块数组 `splice`（对齐时整块引用移动），`nblk` 增减，live 重映射，脏键登记 |
| `shiftColsCore` / `shiftColsCoreAsync` | 列搬移：列是原子单位（无对齐要求），整块引用在列数组间移动 |

触发条件：

- 行操作：`at % STORE_BLK === 0 && n % STORE_BLK === 0`（否则回退逐格路径）；
- 列操作：始终走快速路径。

tech-plan 列出的两个风险经核查不存在：结构操作前 `eachCursor` 的 `assertHot`
保证全表热（无冷块、manifest 无需改名）；undo 基线在 `pushUndo` 时拍定
（操作前），搬移后格子内容不变、只是坐标变了，差分基线按坐标查，天然正确。

## 四个实测踩坑（回归均由 struct-differential 捕获）

1. **块槽插的是「null 数组」而不是 `null`** —— `!blk` 守卫被数组骗过，
   `blkOcc` 读它的 `.tag` 直接崩。splice 必须插入 nBlk 个 `null`。
2. **脏键必须在搬移前按旧布局登记** —— 搬移后旧坐标已无块，遍历新布局会
   漏掉全部旧坐标，撤销无法还原。
3. **live 活对象不在块里** —— 只遍历块时 1170 个 live 格的脏键为 0，
   撤销完全失效。`markLiveMoved` 补 live 遍历。
4. **`markMoved` 行/列语义混用** —— 列搬移误用 `r >= at`（行条件），
   `c < at` 的格全漏；拆分为 `markRowMoved` / `markColMoved`。
   另：`store.maxc` 是容量常量（MAXC），不随插入列变化——改它会破坏
   `keyToIdx` 的 idx 基数，撤销的 `remove(keyToIdx)` 写错格。

## 性能（30 万行 × 4 列，同机对照）

| 操作 | 旧逐格路径 | B6 快速路径 |
| --- | --- | --- |
| `insertRows(200000,100)` | ~3406 ms | ~1100 ms（3.1×） |
| `insertCols(2,1)` | ~3887 ms | ~1655 ms（2.4×） |
| `deleteRows(100000,100)` | ~4526 ms | ~1447 ms（3.1×） |

剩余成本是搬动区逐格登记脏键（撤销差分必需），与搬动比例成正比；列操作
搬动比例高（4 列里搬 2 列），增益相对小。

## 断言

`test/struct-differential.assert.js` 新增 B6 段（30 批随机工作簿）：
块对齐插入/删除行（开头/中间/末尾）、整块搬移插入/删除列，强制保留 live
活对象（自检批内确实存在 live），同步/异步逐格一致 + 撤销回到操作前。
