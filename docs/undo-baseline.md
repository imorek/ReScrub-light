# S6.45 撤销差分基线改列式存储（UndoBaseline）

> 状态：**已完成**（2026-12-20）。配套断言 `test/undo-baseline.assert.js`（29 条，进 CI 第 6 步）。

## 起因

原基线是 `Map<"表名\0r_c", 单元格结构>`——**每个格子一个 JS 对象**。
30 万行 × 4 列（120 万格）实测：构建 982 ms、堆 +174.6 MB（RSS 463 MB，代码注释记录值），
而构建发生在 `pushUndo` 里 → 主线程**冻结近一秒** ✗，内存也常驻 ✗。

## 做法（js/model.js）

- `UndoBaseline`：表名 → **列式副本**（`SheetStore`），对外保持 Map 兼容 API
  （`get/set/delete/forEach/size`），调用方 `opsFromDirty / rollBase / settleTop` 零改动。
- `cloneSheetStore() / cloneStoreBlock()`：构建 = 复制列块（memcpy 级）；
  live 格写入副本后 `live.clear()`，防副本引用原表活对象（原地改样式后撤销隔离）。
- 同步 `structOfSheets()` 与异步 `structOfSheetsAsync()`（按列块让出）均改列式；
  旧 Map 实现保留为 `structOfSheetsLegacy()` 作对照与回退。

## 首版缺陷与修复（2026-12-20）

首版 `UndoBaseline.get()` 直接对副本调 `readStruct(r, c)`：脏键引用的列/块在副本里
不存在时（`cols[c]` undefined）`readBlock()` 抛 TypeError → `fileio / tabletools /
struct-async / sort-async` 4 个断言红（stash 对照证实改动前全绿）。

修复：
1. `get()`：列/块未分配 → 返回 `null`（= 操作前不存在，与 Map 版 `undefined` 分支对齐）；
   畸形键（`/^([0-9]+)_([0-9]+)$/` 不匹配）→ 同样按不存在处理；
2. `delete()`：同样守卫，未分配时空操作且**不减计数**（Map.delete 语义）；
3. `set()` / `delete()` 后 `_size = undefined`——size 惰性缓存失效，保持与 `Map.size` 一致
   （首版扩容后 size 报旧值的缺陷由断言 §3 抓住）。

## 实测（30 万行 × 4 列，i7-10750H / Node 20，`node test/bench.js --samples 3`）

| 指标 | S6.45 列式 | 对照（Map 版） |
|---|---|---|
| 基线构建耗时 | **650 ms**（中位数 3 轮） | 1637 ms（`structOfSheetsLegacy`，同轮实测） |
| 构建堆增量 | 列块类型化数组（代码注释口径约为原表 1/6） | +174.6 MB（982 ms 那轮记录值） |

构建仍占数百毫秒——**已不再是「近一秒冻结」量级**，且异步版（`structOfSheetsAsync`）
可按列块让出，排序等全表操作的 pushUndo 冻结问题另有异步路径兜底（S6.10 口径）。

## 断言（test/undo-baseline.assert.js，29 条）

1. 与 `structOfSheetsLegacy()` 逐键等价（get/size/forEach 键集，null↔undefined 归一）；
2. 越界键（未分配列/块、超容量行、不存在表、畸形键）→ get 返回 null、delete 空操作不抛错；
3. set 扩容后 get 可读、size 一致；set 到不存在的表自动建表；
4. 快照隔离：基线建立后改原表，基线值不变；
5. 端到端：`opsFromDirty` 用列式基线产出的 ops 与 Map 基线**完全一致**（同一表状态对拍）；
6. `structOfSheetsAsync` 与同步版逐键一致。

## 遗留

- 构建 650 ms 仍偏高（相对列块 memcpy 的理论值），后续可再按列块分片预热或延迟到空闲期；
- `count` 仅是 set/delete 的增量计数器，与 `size` 口径不同（有意为之，size 惰性统计为准）。
