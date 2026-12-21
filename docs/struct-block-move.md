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

## 与工程版-6ed0434 双树互证（2026-12-21，移植其专项断言后捕获的六个 bug）

副本的 B6 是另一套方案（`placeBlockRange`：对齐块 `adoptBlockRef` 零拷贝、
边界块 `copyBlockSlice` 类型化数组 memcpy，列操作仍走逐格）。把它的
`test/block-row-move.assert.js`（35 条：redo 往返 / 零拷贝身份校验 / 逐字段
保真 / 冷块报错 / 让出探针）移植到本地后，一次性暴露本地快速路径的六个缺口：

5. **快速路径缺 `assertHot`** —— 回退路径经 `each` 自带，冷块存在时块引用搬移
   会让 manifest 错位。四个核心开头补 `st.assertHot()`（冷块显式报错，与副本一致）。
6. **删除传了正 `n`** —— `shiftRowsCore` 按符号判 insert/delete，`deleteRows`
   传正计数导致「反向插入」。改为传 `-n`，splice 计数取绝对值。
7. **边界数学用了带符号 `n`** —— `at + n`（删除边界应为 `at + 删除量`）。
   `remapLiveRows` / `markRowMoved` / `markColMoved` / `markLiveMoved` 统一
   `dn = Math.abs(n)` 做边界、符号只做方向。
8. **`remapLiveRows` 保留删除范围内的 live 格** —— 应随行一起丢弃（旧路径
   `fn` 返回 `null` 同样丢弃），否则删掉的行还留在 live 里。
9. **`markLiveMoved` 的「跳过原地」过滤误跳删除范围** —— `[at, at+dn)` 内的格
   是「被删」不是「原地不动」，必须登记旧坐标（after=null），否则撤销无法恢复。
10. **异步标记从列首重标** —— 每片让出后重启整列，前缀被反复重标（二次复杂度），
    2 万行实测列永远标不完（挂死）。改为从当前块续标（`b` 随递归推进）；
    列搬移的 `markColsDirtyAsync` 同样问题，一并修复。

两树方案差异（均正确，性能侧重不同）：副本对**非对齐**行操作用块片段 memcpy
（快），本地回退逐格（慢但正确）；本地对**列操作**走快速路径（副本仍逐格）；
副本 `adoptBlockRef` 清搬移块的 winW/winD，本地保留——经查无害（窗口号单调
递增，旧状态天然失效，求值时覆写）。

## 性能（30 万行 × 4 列，同机对照）

| 操作 | 旧逐格路径 | B6 快速路径 |
| --- | --- | --- |
| `insertRows(200000,100)` | ~3406 ms | ~1100 ms（3.1×） |
| `insertCols(2,1)` | ~3887 ms | ~1655 ms（2.4×） |
| `deleteRows(100000,100)` | ~4526 ms | ~1447 ms（3.1×） |

剩余成本是搬动区逐格登记脏键（撤销差分必需），与搬动比例成正比；列操作
搬动比例高（4 列里搬 2 列），增益相对小。

## 断言

- `test/block-row-move.assert.js`（移植自工程版-6ed0434，35 条）：块级搬移 vs
  逐格 oracle（插入/删除 × 8 组 × 含/不含 live）、全字段保真（值/公式/样式/批注/
  链接/错误/存在但全空）、对齐零拷贝身份校验（源块对象被新表直接复用）、非对齐块
  拆分重写、越界丢弃、撤销/重做往返、存储保持列式、异步与同步一致且确实让出、
  冷块显式报错 + 换入后与从未换出一致。
- `test/struct-differential.assert.js` B6 段（30 批随机工作簿）：块对齐插入/删除行
  （开头/中间/末尾）、整块搬移插入/删除列，强制保留 live 活对象，同步/异步逐格
  一致 + 撤销回退 + live 自检。
