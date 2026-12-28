# P3-S4.3 双树交叉复核与流式导入/IndexedDB 合并记录

> 日期：2026-12-14
> 权威源：`/home/mouzn/Item/ReScrub-light`（基线 `d71c0fb`）
> 对照树：`/home/mouzn/Downloads/ReScrub-light-s4-3`（无 `.git`，只读）

## 1. 结论

- 对照的 `csvScanner/storeWriteRows`、原生文件打开流程和独立基准明显优于当前仅后端分块回调的路径，已合并。
- 保留当前 JSON SAX 解析与 IndexedDB 保存恢复，形成「文件分块读取 → CSV/JSON 导入 → 分批重算 → IndexedDB 优先、localStorage 回退」的完整路径。

## 2. 合并内容

### 流式导入 UI 与数据层

- `csvScanner()`：引号、转义、CRLF、单独 CR、跨块残留 CR、BOM、分隔符嗅探；
- `storeWriteRows()`：按原样写文本、公式写 f、空字段不建格、越界截断、可登记撤销脏键；
- `resetSheetCells()`：导入前清空旧格并登记脏键，支持整体撤销；
- `fileOpen()` / `dataImport`：Blob.stream 分块读取、进度遮罩、取消、读够 `MAXR` 即停、末尾统一重算；
- 不支持流式 Blob 时退回 FileReader，但解析和写入仍逐行流式。

### 保留当前能力

- JSON SAX 流式解析、嵌套元数据和工作表恢复；
- IndexedDB 保存/恢复以及 localStorage 回退；
- 分块类型化存储、依赖图、快照、样式池和全部已有语义。

## 3. 验证

- `test/import.assert.js`：**33/33**，包括分隔符、引号、CR、BOM、空字段、公式、脏键、截断与整串路径逐字节等价；
- `test/stream-import.assert.js`：115/115；
- `test/idb.assert.js`：7/7；
- `test/stream-backend.assert.js`：2/2；
- 公式、撤销、增量、规模、样式池及完整 CI 全部通过。

## 4. 独立导入基准（30 万行 × 4 列）

| 指标 | 整串路径 | 流式路径 | 判定 |
|---|---:|---:|---|
| 合计耗时 | 3475 ms | **1332 ms** | < 8 s，达标 |
| 首块处理完 | 整串跑完才能首屏 | **29 ms** | < 500 ms，达标 |
| 峰值 RSS 增量 | 427.2 MB | **76.5 MB** | ≤300 MB，达标 |
| 写入行数 | 300,001 行 | 300,001 行 | 语义一致 |

对照旧路径的空字段会创建空单元格，流式路径不建空单元格，既减少内存膨胀，也保持与有效数据一致。

## 5. 仍未完成

- `S4.3.2` 超限下沉到 Python/pandas 摘要接口尚未实施，需要先定块大小与断层阈值；
- `S4.3.3` ~~非视口 Block 换出到 IndexedDB 尚未实施~~（**已解决**：js/block-overflow.js（按 Block 溢出与换出/换入）），当前 MAXR=500 的产品容量下不会触发，需先明确是否扩容；
- 流式 JSON 回调仍保留单表 cells 数组，尚未做到按行块惰性加载；
- 后续可将 IndexedDB 从整簿快照记录升级为按 Block 存储和按需换回。