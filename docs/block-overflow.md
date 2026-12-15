# S4.3.3：按 Block 溢出与按需换入

## 交付范围

本阶段落地了可显式触发的冷块机制，而不是在当前 500×100 容量下虚构一个永远达不到的 400 MB 自动水位。

- `STORE_BLK` 从 1000 行调整为 **100 行**，当前 500 行容量形成 5 个真实纵向块。
- `SheetStore` 新增 `cold` 元数据和 `loading` 换入 Promise 表。
- 非视口块通过 **IndexedDB 优先、localStorage 回退** 写入外部存储。
- 支持按块、按视口范围和整簿换入；同一块的并发换入只发起一次 IO。
- 默认不自动换出；数据增强面板的「大数据模式：换出非视口 Block」显式触发，热区保留视口行列各 ±2 屏。
- 默认仍为 `MAXR=500`；互证合并后支持 `setGridRows()` 只增扩容、行数/实际格数硬顶、内存诊断和主动 compact。
- 30 万行 × 4 列已做真实导入验证；仍没有把 400 MB 自动触发写成已完成。

## 同步读取的安全边界

IndexedDB 是异步 API，而现有 `getCell/readV/recalcAll` 大部分是同步接口，因此不能在 getter 中隐式等待 IO。

- 冷块的 `exists()` 仍返回存在，避免被误判为空格。
- 未加载的 `readV/readF/readS/obj` 等读取抛出带 `coldBlock=true` 的明确错误。
- `each/eachFormula/jsonCellsInto` 遇到冷块会拒绝生成不完整结果。
- `renderGrid()` 发现视口、活动格或条件格式范围含冷块时，保留上一帧并启动预加载，完成后重绘，不把冷块画成空白。
- `recalcAll()` 发现冷块时返回可等待的 Promise，先全量换入再重算；`recalcFrom()` 在冷块存在时转入该路径。
- 选区统计遇到未加载块显示提示，不伪造统计值。
- 其它全表同步命令需要先执行 `blockOverflowLoadAll()`，否则会受到明确保护，而不是静默产生部分结果。

## 外部记录与内存释放

数据库为 `rescrub-light-blocks`，对象仓库为 `blocks`，记录 ID 形如：

```text
block:<encodeURIComponent(sheetName)>:<column>:<blockIndex>
```

记录包含 `version/rev/at/c/b/n/cells`，只保存占用单元格的 `v/f/s/cmt/err/link`；`winW/winD` 等求值临时状态不写入。

写入成功后才断开内存块；写入失败保留原块。`StoreBlock.rev` 会检测 put 等待期间的写入或新增 live，使旧序列化失效并取消换出。IDB 与 localStorage 同时有记录时按 `at/rev` 选择较新副本，避免旧 IDB 覆盖新回退记录。记录安装前完整校验，损坏记录不会造成半安装。

异步单格 API 绑定调用时的原工作表；重算等待期间切表会登记 `_recalcPending`，返回原表时补算。复合撤销在改任何格或元数据前预检所有冷目标，避免部分修改。

字符串去重表是表级资源，不能随 `cols[c][b]=null` 自动释放。换出批次结束后 `pruneStrings()` 重建字符串表，仅保留常驻块和 live 对象仍引用的字符串；冷块文本由外部记录自持，换入时重新入表。样式仍使用既有全局样式池。

## 常用 API

```js
// 数据增强面板内部使用默认 IndexedDB/localStorage 适配器
await blockOverflowEvictWorkbook();
await blockOverflowLoadRange(CS(), 100, 199, 0, 9);
await blockOverflowLoadAll();
const cell = await getCellAsync(100, 0);       // 单格按需换入后复用 getCell
const editable = await ensureCellAsync(100, 0); // 写路径同样保留 dirty/live 契约

// 测试或嵌入方可注入适配器；memory 仅用于语义测试，不用于内存收益结论
const adapter = blockOverflowMemoryAdapter();
blockOverflowSetAdapter(adapter);
```

`saveWorkbookIDB()` 在生成完整整簿 JSON 前自动执行 `blockOverflowLoadAll()`，因此不会只保存热区。直接调用同步 `snapshot()` 时仍有冷块保护。

冷块缓存不是工作簿持久化替代品：未保存的页面关闭仍遵循既有未保存数据语义；正式保存会先换入并写入完整快照。

## 实测

独立文件适配器基准：`node --expose-gc test/block-overflow.bench.js`。负载为 50,000 格（500 行 × 100 列），文件内容在进程外保存，避免 memory adapter 继续占用 JS 堆。

| 指标 | 实测 |
| --- | ---: |
| 换出 Block | 500 |
| 换出前 heap | 7.4 MB |
| 换出后 heap | 3.2 MB |
| heap 释放 | **约 4.0–4.2 MB（多次运行）** |
| ArrayBuffer 释放 | **0.6 MB** |
| 冷读保护 | 通过 |
| 全部换入恢复 | 通过 |

这是默认容量、单机和单次运行的实测，不外推为 400 MB 水位收益。

互证后另以 jsdom/FileReader 回退路径实测 **300,000 行 × 4 列**：1,200,000 格全部写入、最后值 `1199999`，耗时 **2935 ms**。该运行 before/after heap 为 85.0 → 392.6 MB、RSS 为 233.5 → 979.4 MB，包含测试文件、JSDOM、撤销基线及运行时开销，**不把这次结果宣称为 ≤300 MB 内存达标**。

## 验证

- `test/block-overflow.assert.js`：34 条；
- `test/block-race.assert.js`：9 条竞态与原子性断言，含同块换出去重和条件清理；旧提交 `3af401c` 跑同一脚本会在首项失败；
- `test/block-view.assert.js`：3 条真实 jsdom 视口/公式栏断言；
- `test/gridgrow.assert.js`：27 条，含冷启动恢复与扩容故障注入；
- `test/gridgrow-io.assert.js`：9 条，含 10 万行多 MiB 尾块防重复；
- `test/idb.assert.js`：新增冷块保存 2 条，合计 9 条；
- `test/block-overflow.bench.js`：独立内存与恢复基准；
- 全部纳入 `bash test/ci.sh`（完整档同时采集 Block 基准）。

## 尚未扩展的边界

- 当前没有根据堆水位自动触发换出；容量按需扩容已落地，但自动水位和全操作异步调度仍未完成。
- 全表排序、结构搬移、撤销基线等同步操作仍需先加载全部冷块；本阶段选择明确保护，不引入全表异步代理。
- 崩溃后的 manifest 恢复已在 S4.3.4 落地，见 `docs/block-manifest.md`；跨 sheet 公式依赖和按 Block 的撤销增量持久化不在本切片内。
