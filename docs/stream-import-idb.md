# P3-S4.3 · 流式导入与 IndexedDB 溢出存储

> 日期：2026-12-14
> 实现：`js/stream-import.js`、`js/backend.js`、`js/model.js` 与 IndexedDB/localStorage 回退。

## 1. 流式导入

### 原生文件打开路径（双树合并新增）

- `fileOpen()` / `dataImport` 支持 Blob.stream 分块读取、进度遮罩、取消、读够 `MAXR` 即停和末尾统一重算；
- `csvScanner()` 处理引号、CRLF、单独 CR、跨块残留 CR、BOM 和分隔符嗅探；
- `storeWriteRows()` 空字段不建格、越界截断、可登记撤销脏键；
- `resetSheetCells()` 导入前清空并登记旧格，支持整体撤销；
- 不支持 Blob.stream 时退回 FileReader，但仍逐行流式写入。

### CSV

- 分块状态机，不保存整表；支持 1 字节到 64KB 的任意分块边界。
- 支持引号内逗号、双引号转义、CRLF、引号内换行、UTF-8 BOM 和 Unicode。
- 按单元格回调 `{r,c,v}`，后端每 1000 行分批回写，避免一次性保存整表。

### snapshot JSON

- 增量 SAX 解析，不调用整文件 `JSON.parse`。
- 支持字符串转义、数字、布尔/null、嵌套元数据对象和数组、空格换行和任意分块位置。
- 按工作表回调 `{index,name,meta,cells}`，当前每张表的 cells 以数组返回供恢复使用。
- 工作表恢复时写入 SheetStore，保留公式、样式、批注、错误和链接。

### 文件读取

`beFileChunks()` 使用 `Blob.slice()` 分块读取，只有调用 Python 后端时才拼接文本。避免 FileReader 一次性读出整份大文件。

## 2. IndexedDB 溢出存储

- 数据库 `rescrub-light-store`，对象仓库 `snapshots`，当前快照键为 `current`。
- 优先 `saveWorkbookIDB()` 写入 IndexedDB，保存完整 snapshot JSON；
- 不支持、打开失败、事务失败或配额失败时回退 localStorage；
- `loadWorkbookIDB()` 优先从 IndexedDB 恢复，随后尝试 localStorage；
- “数据增强”对话框新增“保存工作簿到 IndexedDB”和“从 IndexedDB 恢复”入口。

这不是内存映射数据库：JSON 仍是整簿快照格式，主要价值是利用 IndexedDB 的容量和持久化能力，而不是消除快照本身的生成成本。

S4.3.3 另增 `rescrub-light-blocks` / `blocks` 按块缓存，支持显式非视口换出和按需换入；它与 `current` 整簿快照分离。保存整簿快照前会先换入所有冷块，详见 `docs/block-overflow.md`。

## 3. 验证

- `test/stream-import.assert.js`：119 条，覆盖 chunkSize=1/2/3/7/64/1024、异步分块、Unicode、嵌套元数据和 1200 格；
- `test/idb.assert.js`：9 条，覆盖优先保存、恢复、冷块保存、无 IndexedDB 回退、事务/配额失败回退；
- `test/block-overflow.assert.js`：34 条，`test/block-race.assert.js`：9 条，`test/block-view.assert.js`：3 条；容量扩容 27 条、扩容导入 9 条；
- `test/stream-backend.assert.js`：5 条，覆盖 Blob.slice 顺序、异步 CSV 和跨块 UTF-8；
- 全部已加入 `test/ci.sh` 第 6 步，完整 CI 通过。

## 4. 独立导入基准（双树合并后）

30 万行 × 4 列：

| 指标 | 结果 |
|---|---:|
| 流式合计 | **1332 ms**（目标 <8 s） |
| 首块处理完 | **29 ms**（目标 <500 ms） |
| 峰值 RSS 增量 | **76.5 MB**（目标 ≤300 MB） |
| 整串对照 | 3475 ms / 427.2 MB |

`test/import.assert.js` 33 条与 `test/import.bench.js` 已纳入门禁。

## 5. 限制与后续

- 当前输入接口为字符串、 `{chunks:[...]}` 或异步分块源；后端已接入 `Blob.slice()` 分块文件读取，尚未直接接入网络 `ReadableStream`。
- JSON 为避免整簿物化按工作表处理，但回调时仍保留该表的 cells 数组；后续可继续按行块分批交付。
- 异步回调会被等待，但解析阶段没有逐单元格背压暂停。
- 容量按需扩容与冷块 manifest 恢复已落地（`docs/block-manifest.md`）；后续可进一步实现分块快照导出和自动 Block 水位。