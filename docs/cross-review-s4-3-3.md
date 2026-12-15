# S4.3.3 双树互证报告

## 1. 范围与口径

- 当前权威基线：`/home/mouzn/Item/ReScrub-light`，提交 `3af401c`。
- 只读对照：`/home/mouzn/Downloads/ReScrub-light-s4-3-3`。
- 对照树不整树覆盖；容量扩容、内存诊断、故障矩阵和大文件 IO 分开验证。
- 性能数字均来自本机单次运行；正确性未通过的运行不用于证明性能优劣。

## 2. 双方原有能力实测

| 项目 | 实测结果 |
| --- | --- |
| 当前树原 Block 断言 | 30/30 |
| 当前树原视口断言 | 2/2 |
| 当前树原 IndexedDB 断言 | 9/9 |
| 对照树 `gridgrow.assert.js` | 25/25 |
| 对照树 `gridgrow-io.assert.js` | 7/7 |
| 对照树完整 `--quick` | **未全绿**：`summary-sink`、`summary.assert.py` 因 8796 端口/摘要路径失败 |

对照树的优势是按需行扩容、内存估算和主动 compact；其“块级换出不可做”的结论不能直接覆盖当前树，因为当前树已经实现冷读保护、预加载、保存前全量换入和复合操作保护。但对照审查确实发现了当前树原有测试未覆盖的竞态。

## 3. 选择性合并

已合并并适配：

1. `MAXR` 默认 500、只增不减的 `setGridRows()`，行硬顶 1,048,576、实际导入格数硬顶 2,000,000；
2. `blkResize()/growRows()` 搬运全部单元格字段与求值窗口；
3. `memEstimate()/sheetMemBytes()/usedCellsOf()/memReclaim()` 与内存诊断面板；
4. 对照的扩容与端到端测试，但按当前 `STORE_BLK=100` 改写，不沿用 1000 行块假设。

未照搬：

- 不删除当前 Block 溢出实现；
- 不采用“先完整预扫描、再完整导入”的双 IO 路线，当前原生导入在收到每个完整行块后按需扩容；
- 不合并对照树另一套 S4.3.2 摘要协议和原始文件上传路径。

## 4. 互证发现与修复矩阵

| 发现 | 实测缺陷 | 当前修复与证据 |
| --- | --- | --- |
| put 等待期间写入同一 Block | 旧记录覆盖新值；live 变体也可丢值 | `StoreBlock.rev` + 等待后 live 复查；取消换出并撤回外部记录；同块 `evicting` 去重 |
| IDB 与 localStorage 同时有记录 | 旧 IDB 覆盖较新的回退记录；旧清理也可能误删新副本 | `at/rev` 双版本裁决，不能盲选 IDB；按版本条件删除 |
| `getCellAsync/ensureCellAsync` 等待期间切表 | 读写落到新工作表 | 捕获原 sheet/store，await 后仍操作原表 |
| 冷块重算等待期间切表 | 新表误算或原表 stale | 不切新表误算；原表登记 `_recalcPending`，返回时由 `recalcPendingIfNeeded()` 补算 |
| 复合撤销遇到冷目标 | 热格已改后冷格才抛错，形成部分操作 | `assertCellOpsLoaded()` 在元数据/单元格变更前预检整批 |
| 公式栏在视口预加载期间同步 | `coldBlock` 异常 | 复用同一块 loading Promise，完成后同步公式栏 |
| 扩容快照在默认 500 行新页面恢复 | 负长度 TypedArray / 恢复失败 | `restore()` 在任何 `mkSheet/putObj` 前扫描最高有效行并扩容 |
| 旧冷尾块扩容 | 50 槽旧记录换入后无法写扩容区域 | 冷元数据更新范围，安装时按当前容量分配 `want` 并补空槽 |
| FileReader 最后不足 1 MiB 的分块 | `end-IMP_CHUNK` 造成与上一块重叠、重复导入 | 改为显式 `start=bytes`；10 万行端到端防重复回归 |

旧提交 `3af401c` 在临时 worktree 中运行新的 `test/block-race.assert.js`，首项“换出等待期间写入”即失败；当前修复后 9/9，通过证明该矩阵不是恒真测试。

## 5. 大文件互测与性能

同一 300,000 行 × 4 列脚本、同一 jsdom/FileReader 回退环境：

- **当前树**：2935 ms，MAXR=300,000、已用格=1,200,000、最后值 `1199999`，全部校验通过。
- **对照树**：3072 ms，虽然 MAXR/格数达到目标，但最后值错误（读到 `1081463`），原因是同样的 FileReader 尾块重叠。该运行不视为成功，也不用于性能优劣结论。
- 当前运行 before/after heap 85.0 → 392.6 MB、RSS 233.5 → 979.4 MB，包含 JSDOM、输入文本、撤销基线和运行时开销；不宣称 ≤300 MB 内存达标。

独立文件适配器的 5 万格 Block 基准仍用于常驻释放验证，多次复测约释放 4.0–4.2 MB heap 与 0.6 MB ArrayBuffer，恢复成功。

## 6. 合并后门禁

- Block 语义：**34/34**；
- Block 竞态与原子性：**9/9**；
- Block 视口与公式栏：**3/3**；
- 容量扩容：**27/27**；
- 扩容及大文件端到端：**9/9**；
- `bash test/ci.sh --quick`：全部通过；
- `bash test/ci.sh`：**全部通过**；既有 30 万行流式基准首块 25 ms、合计 882 ms、峰值 RSS 增量 81.3 MB；Block 基准恢复成功，约释放 4.2 MB heap / 0.6 MB ArrayBuffer。
