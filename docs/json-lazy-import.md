# S6.8 JSON 流式导入的惰性交付（按行块交付，降导入峰值）

> 状态：已完成（2026-12-18）
> 相关：`docs/next-recommendation.md`、`docs/open-file-io.md`、`docs/stream-import-idb.md`

## 1. 问题

JSON 流式导入已经有 SAX 状态机（根对象、`sheets` 数组、`cells` 字典都不物化），
但**单表的 cells 仍然整表累积**：

```js
// 改造前：一张表的全部 cells 先攒进数组，表关闭时才一次性交付
var list = this.cellLists[path[1]] || (this.cellLists[path[1]] = []);
list.push({ r: r, c: c, cell: value });
// ... 直到该表对象闭合：
var cellsOut = this.cellLists[path[1]] || [];   /* 整表数组 */
```

即「流式解析」只降了*解析*峰值，没有降*交付*峰值：
40 万单元格的单表 JSON 在交付前，解析器要同时持有 40 万个 `{r,c,cell}` 包装对象。

## 2. 改动

### 2.1 解析器支持按行块交付

`js/stream-import.js` 的 `_streamImportJson` 新增两个可选参数：

```js
new _streamImportJson(onSheet, onSheetBlock, blockRows)
```

- 传入 `onSheetBlock` 即启用**分块模式**：cells 不再整表累积，
  而是按**行窗口**（`blockRows` 行，默认 1000）切块，
  每收满一块就通过 `onSheetBlock` 交付并**立即释放**该块的数组；
- **不传 `onSheetBlock` 时行为与改造前完全一致**（返回统计对象的结构也保持原样），
  既有 119 条断言零修改通过。

块的切分规则：

- 行号在窗口内 → 继续累积；
- 行号越过窗口上界，或**行号回退**（输入未按行排序）→ 先交付当前块，再开新块；
  因此未排序的输入退化为「按到达顺序切块」，块大小仍受行窗口约束。

块回调携带：`index`（表序号）、`name`（表名，若 `name` 排在 `cells` 之前则已知）、
`block`（块序号）、`rowStart`（块起始行）、`cells`（本块单元格）。

> 一处实现细节：表的 `cells` 关闭时，sheet 帧已经出栈，
> 因此**最后一次交付**直接把 sheet 对象传给 flush 函数取名；
> 其余块从调用栈里找 sheet 帧取名。两种情况下块都带正确的表名。

### 2.2 分发层透传

`importJsonTextStream(text, onSheet, chunkSize, onSheetBlock, blockRows)` 与
`importWorkbookTextStream(text, format, handlers, chunkSize)` 支持
`handlers.onSheetBlock` / `handlers.sheetBlock` 与 `handlers.blockRows`。
未启用时**返回的统计对象结构不变**（不追加新字段）。

### 2.3 导入面板改用分块模式

`js/backend.js` 的 JSON 导入改为：

- 第一个块到达时创建工作表并入 `sheets`；
- 每块到达即刻写入 `sheet.cells[r_c]`，写完即释放该块；
- 表关闭时补齐 `meta` 与（可能排在 `cells` 之后的）`name`。

## 3. 实测结果

环境：本机 i7-10750H / Node v20.20.2；
负载单表 **100 000 行 × 4 列 = 40 万单元格**，JSON 文本 28.5 MB。
峰值堆用 5 ms 采样器在导入过程中测量。

| 指标 | 整表累积（改造前） | 按行块交付（改造后） |
| --- | --- | --- |
| **导入期间峰值 heap** | **131.2 MB** | **58.3 MB** |
| 峰值降幅 | — | **−72.9 MB（−55.6%）** |
| 交付块数 | — | 100（每块 4000 格 = 1000 行 × 4 列） |
| 单块最大单元格数 | — | 4000 |
| 导入耗时 | 3005 ms | 3022 ms（**持平**） |
| GC 后堆占用 | 58.3 MB | 58.4 MB（持平） |

**结论**：分块交付把「解析器额外持有的一份整表包装对象」消掉了，
峰值降 55.6%，**没有引入耗时或常驻内存代价**。

> 口径说明：这是 **Node + JSON 文本** 的测量。浏览器里输入是 `Blob`/`File`，
> 分块读取路径（`js/file-io-stream.js` 的 CSV/xlsx）本就是按块增量解析的，
> 本阶段针对的是 **JSON 文本**这一条路径。

## 4. 验收口径与测试

`test/stream-import.assert.js` 由 119 条增至 **127 条**（既有断言零修改），
新增 8 条：

1. JSON 分块交付：cells **分多次**收到（而非一次性整表）；
2. 每块单元格数不超过行块上限；
3. 块回调带有正确的工作表名；
4. 工作表回调仍只触发一次（不多不少）；
5. 统计返回块数与最大块单元格数；
6. 合并所有块后的单元格数与原文一致；
7. 合并后内容与原文逐字节一致；
8. **分块模式与整表模式结果一致**（同一份 JSON，两种模式产出相同数据）。

完整 `bash test/ci.sh` 全部通过。

## 5. 仍未解决的部分（诚实记录）

- 本阶段降低的是**解析器的中间占用**；数据本身仍要完整驻留在工作簿里，
  这是数据模型决定的，不是导入路径的问题。
- **（S6.24 更正）** 本节原先写「JSON 文本仍需先完整读入内存才能开始 SAX 解析」——
  **该结论有误**。SAX 解析器一直是增量喂入的
  （`js/stream-import.js` 的 `_streamImportFeedMaybeAsync` 对异步 chunk 走 `for await`），
  本地流式路径（`beFileChunkStream`）本来就是按块喂的。
  实测 200 万格的 JSON 以异步 chunk 导入：**峰值堆仅 32.6 MB**（整份文本约 130 MB），
  且按 S6.8 的行块交付。见 `docs/json-stream-memory.md`。
- ~~尚未把该分块路径接到「打开 .json~~（**已解决**：js/backend.js 的 onSheetBlock / blockRows 惰性交付） 文件」的主流程
  （当前主流程只处理 CSV/XLSX，JSON 走导入面板）。
