# docs 索引

> **本文件由 `node tools/gen-docs-index.js` 生成，请勿手改**（手改会在下次生成时被覆盖）。
> 标题取自各文档的首个 H1；新增文档后重跑生成器即可，CI 会校验索引是否最新。

共 102 个文档，15 个分类。

## 总览与规划（14）

- [`arch-review.md`](arch-review.md) —— 架构评审报告（2026-12-21）
- [`audit-s6.md`](audit-s6.md) —— S6.13 收尾审计：承诺 ↔ 证据对照（2026-12-18）
- [`backlog-order.md`](backlog-order.md) —— 剩余待办与实施顺序（2026-12-21 整理）
- [`bench-baseline.md`](bench-baseline.md) —— 5157 | 文件 | 作用 |
- [`followup-plan.md`](followup-plan.md) —— 后续任务方案与执行计划
- [`live-bloat-summary.md`](live-bloat-summary.md) —— S6.24 收尾审计：全表/选区级操作的累计效果核对
- [`next-recommendation.md`](next-recommendation.md) —— 下一步推荐（2026-12-18，基于 S6.6 实测证据）
- [`optimization-plan.md`](optimization-plan.md) —— ReScrub-light · 30 万行规模优化方案
- [`p3-s4-3-io-plan.md`](p3-s4-3-io-plan.md) —— P3-S4.3 流式导入、超限下沉与 IndexedDB 溢出
- [`project-review.md`](project-review.md) —— 项目评审与下一步推荐（2026-12-27）
- [`project.md`](project.md) —— ReScrub-light · 项目文档
- [`scale-s1-plan.md`](scale-s1-plan.md) —— 30 万行 S1 止血 · 详细修改方案（P3 第一阶段）
- [`task-plan.md`](task-plan.md) —— ReScrub-light · 任务清单与改进计划
- [`tech-plan.md`](tech-plan.md) —— 待办任务技术方案（2026-12-20）

## 工程规范（1）

- [`naming-convention.md`](naming-convention.md) —— 文件命名规范

## 真实浏览器验证（3）

- [`browser-perf-live-bloat.md`](browser-perf-live-bloat.md) —— S6.39 / S6.40 —— 真实浏览器实测揪出的两处「live 活对象膨胀」
- [`browser-verify.md`](browser-verify.md) —— 真实浏览器验证（headless Firefox 实测）
- [`chrome-verify.md`](chrome-verify.md) —— S6.43 Chrome 实机验证：补上 IndexedDB 与多标签页协调

## 双树交叉互证（17）

- [`cross-review-engineering-1bf49f9.md`](cross-review-engineering-1bf49f9.md) —— 交叉互证报告：对照树「工程版-1bf49f9」
- [`cross-review-f1-3.md`](cross-review-f1-3.md) —— F1.3 双树交叉复核与解析器合并记录
- [`cross-review-f1.md`](cross-review-f1.md) —— F1 双树交叉复核与选择性合并记录
- [`cross-review-f2-1.md`](cross-review-f2-1.md) —— F2.1 双树交叉复核与选择性合并记录
- [`cross-review-f2-2.md`](cross-review-f2-2.md) —— F2.2 双树交叉复核、合并与基准更正
- [`cross-review-p1-2.md`](cross-review-p1-2.md) —— P1-2 双树交叉复核与代码质量报告
- [`cross-review-s1.md`](cross-review-s1.md) —— P3-S1 双树交叉复核与合并记录
- [`cross-review-s2.md`](cross-review-s2.md) —— P3-S2 双树交叉复核与 SheetStore 合并记录
- [`cross-review-s3.md`](cross-review-s3.md) —— P3-S3 双树交叉复核与合并记录
- [`cross-review-s4-1.md`](cross-review-s4-1.md) —— S4.1 双树交叉复核与流式快照合并记录
- [`cross-review-s4-2.md`](cross-review-s4-2.md) —— S4.2 双树交叉复核与热数据合并记录
- [`cross-review-s4-3-3.md`](cross-review-s4-3-3.md) —— S4.3.3 双树互证报告
- [`cross-review-s4-3-4.md`](cross-review-s4-3-4.md) —— S4.3.4 / S4.4.1 双树互证报告
- [`cross-review-s4-3.md`](cross-review-s4-3.md) —— P3-S4.3 双树交叉复核与流式导入/IndexedDB 合并记录
- [`cross-review-s4-5-1.md`](cross-review-s4-5-1.md) —— S4.5.1 双树互证报告
- [`cross-review-s5-stability.md`](cross-review-s5-stability.md) —— S5 基准稳定性双树互证报告
- [`cross-review-tabletools.md`](cross-review-tabletools.md) —— 表格工具（tabletools）双树互证报告

## 冷存储与块机制（11）

- [`block-batch.md`](block-batch.md) —— S6.5 批量写块（一次事务写全部冷块）
- [`block-evict-heap.md`](block-evict-heap.md) —— S6.6 冷块换出后的真实 heap 降幅（S6.4 阻塞项的结案）
- [`block-manifest.md`](block-manifest.md) —— S4.3.4：冷块 manifest 与崩溃恢复
- [`block-overflow.md`](block-overflow.md) —— S4.3.3：按 Block 溢出与按需换入
- [`block-shared-str.md`](block-shared-str.md) —— S6.48 跨块共享字符串（块记录 v3 + strtab 分片持久化，B1）
- [`flow-snapshot-v2.md`](flow-snapshot-v2.md) —— S6.56 · 流程回退快照统一为紧凑 v2（任务清单 §三 C1 收口）
- [`mem-watch.md`](mem-watch.md) —— S6.4：内存水位监测与自动换出
- [`rollback-v2.md`](rollback-v2.md) —— S6.15 内部回退快照改用紧凑格式 v2（填充/记录器提速 8.2×）
- [`snapshot-v2-extras.md`](snapshot-v2-extras.md) —— S6.14 紧凑快照 v2 稀疏层改为按列块直读（保存总耗时 −74%）
- [`snapshot-v2.md`](snapshot-v2.md) —— S6.3：紧凑快照格式 v2
- [`struct-block-move.md`](struct-block-move.md) —— S6.50 结构搬移块对齐零拷贝（B6）

## 快照与存储形态（5）

- [`p3-s2-typed-store.md`](p3-s2-typed-store.md) —— P3-S2 · 列式/类型化存储与样式池（落地记录）
- [`p3-s4-stream-snapshot.md`](p3-s4-stream-snapshot.md) —— P3-S4.1 · 整簿快照流式生成（落地记录）
- [`restore-bulk.md`](restore-bulk.md) —— S6.2：restore() 批量直写路径
- [`streaming-snapshot.md`](streaming-snapshot.md) —— S4.1 · 流式快照实施与双树合并记录
- [`summary-offload.md`](summary-offload.md) —— S4.3.2：超限 CSV 下沉到 Python 摘要接口

## 异步化与并发（17）

- [`agg-async.md`](agg-async.md) —— S6.47 大区间单聚合公式异步切分求值（B3）
- [`async-snapshot-differential.md`](async-snapshot-differential.md) —— S6.29 快照路径的随机对拍 + 重算对拍多批次
- [`async-ui-wiring.md`](async-ui-wiring.md) —— S6.11 把异步能力接入界面层（忙碌闸门 + 排序/重算切异步）
- [`busy-gate.md`](busy-gate.md) —— S6.26 忙碌闸门改为计数器 + 保存路径先查后进（修掉两个并发缺陷）
- [`fill-async.md`](fill-async.md) —— C3 · 填充异步化（S6.55，2026-12-21）
- [`json-lazy-import.md`](json-lazy-import.md) —— S6.8 JSON 流式导入的惰性交付（按行块交付，降导入峰值）
- [`multitab-conflict.md`](multitab-conflict.md) —— S6.38 多标签页写入协调（防「最后写入者获胜」的数据丢失）
- [`mutator-guard.md`](mutator-guard.md) —— S6.27 写命令也纳入忙碌守卫（堵住「异步期间插队改数据」的口子）
- [`recalc-async-cmds.md`](recalc-async-cmds.md) —— S6.33 多格改动后的全量重算改异步（清除 / 粘贴 / 文本转换）
- [`recalc-async-cmds2.md`](recalc-async-cmds2.md) —— S6.34 多格写命令的全量重算改异步（11 处）
- [`recalc-async.md`](recalc-async.md) —— S6.9 异步分片重算（消除重算时的 UI 冻结）
- [`save-async.md`](save-async.md) —— S6.12 保存路径异步化（紧凑快照 v2 按行块产出）
- [`snapshot-async.md`](snapshot-async.md) —— S6.7 异步分片快照（消除保存时的 UI 冻结）
- [`sort-async.md`](sort-async.md) —— S6.10 异步分片排序（消除排序时的 UI 冻结，并修掉一个数据丢失缺陷）
- [`struct-async.md`](struct-async.md) —— S6.16 行列结构操作：去掉两笔纯浪费 + 异步分片（最长独占 2884 ms → 98 ms）
- [`ui-residual-sync.md`](ui-residual-sync.md) —— S6.32 界面层残留：同步结构操作 + 冗余全量重算
- [`write-mutex.md`](write-mutex.md) —— S6.46 全表写操作单一入口互斥（rsRunWrite）

## 不物化 / live 膨胀治理（10）

- [`bulk-fill-nolive.md`](bulk-fill-nolive.md) —— S6.41 —— 批量填充类命令不再物化 live 活对象（附新旧实现逐格对拍）
- [`bulk-writes.md`](bulk-writes.md) —— S6.20 选区级写操作不再物化活对象（清除 / 简繁转换 / 填充）
- [`calc-nolive.md`](calc-nolive.md) —— S6.22 计算层不物化（公式格不再进 live）
- [`cells-enum.md`](cells-enum.md) —— S6.17 消除「枚举全部单元格键」（10 处操作提速 22–23×）
- [`format-bulk.md`](format-bulk.md) —— S6.19 选区级格式写入不再物化活对象（applyFormat / numFmtApply）
- [`lock-range.md`](lock-range.md) —— S6.18 锁定区域化（消除 3000 万条目的内存炸弹）+ 选区级只读扫描不物化活对象
- [`paste-bulk.md`](paste-bulk.md) —— S6.21 粘贴直写列块（live 活对象 60 → 6）
- [`struct-strtab.md`](struct-strtab.md) —— S6.36 结构操作：共享字符串表 + 差分预检早退（整表搬移再快 16%）
- [`undo-baseline.md`](undo-baseline.md) —— S6.45 撤销差分基线改列式存储（UndoBaseline）
- [`undo-writeback.md`](undo-writeback.md) —— S6.23 撤销写回 / 填充 直写列块（live 活对象 75 → 0）

## 撤销与历史记录（2）

- [`recorder-truncate.md`](recorder-truncate.md) —— 记录面板：删除某步即截断其后所有步骤，且误删可撤回
- [`undo-memory.md`](undo-memory.md) —— S4.4.1：大容量撤销差分内存优化

## 对拍与差分测试（2）

- [`legacy-memo.md`](legacy-memo.md) —— S6.30 环路兜底求值按轮记忆化（重叠区间公式从跑不完到 17 ms）
- [`recalc-differential.md`](recalc-differential.md) —— S6.28 异步/同步重算的**随机对拍**（补上验证盲区）

## 聚合与公式重算（6）

- [`agg-b4.md`](agg-b4.md) —— B4 · 块级聚合摘要缓存（S6.53，2026-12-21）
- [`aggregate-fused.md`](aggregate-fused.md) —— S6.44 —— 区间聚合「融合规约」：省掉大数组，并修掉一个会算错的缺陷
- [`cross-sheet-dep.md`](cross-sheet-dep.md) —— W13 跨表公式引用纳入依赖图
- [`formula-fix-plan.md`](formula-fix-plan.md) —— 公式引擎剩余缺陷 · 详细修改方案（P1-2 收尾）
- [`incremental-recalc.md`](incremental-recalc.md) —— P3-S3 · 依赖图、值缓存与增量重算实施记录
- [`p3-s4-2-recalc.md`](p3-s4-2-recalc.md) —— P3-S4.2 · 公式热数据视图与批量重算优化（落地记录）

## 导入导出与文件 IO（5）

- [`auto-save-unify.md`](auto-save-unify.md) —— S6.58 · 自动保存开关统一
- [`json-stream-memory.md`](json-stream-memory.md) —— S6.25 更正一条自己写错的结论：JSON 导入**并没有**整读入内存
- [`open-file-io.md`](open-file-io.md) —— S4.5.1：打开文件——文本编码探测与 .xlsx 导入
- [`save-real.md`](save-real.md) —— S6.42 —— 把「保存 / 另存为 / 自动保存 / 最近文件 / 数据恢复」从假功能变成真功能
- [`stream-import-idb.md`](stream-import-idb.md) —— P3-S4.3 · 流式导入与 IndexedDB 溢出存储

## Worker 化计算（1）

- [`worker-e2e.md`](worker-e2e.md) —— S6.43 —— 后台计算通道端到端验证，并修掉一个「静默失效」的缺陷

## 功能专项（2）

- [`node-system-eval.md`](node-system-eval.md) —— 节点系统功能完备性评估（S6.61）
- [`tabletools.md`](tabletools.md) —— 表格拆分与合并（tabletools.js）

## 其他专项（6）

- [`dialog-focus-trap.md`](dialog-focus-trap.md) —— 对话框焦点陷阱（可访问性硬伤）
- [`frontend-review-slice1.md`](frontend-review-slice1.md) —— 前端评审（第一轮切片）：一个真实泄漏 + 一个空撤销缺陷
- [`load-archive-prompt.md`](load-archive-prompt.md) —— S6.47 启动时提示载入已存工作簿（产品决定：方案 B）
- [`remote-cross-check.md`](remote-cross-check.md) —— ReScrub-light 远端互证核对
- [`security-review-backend.md`](security-review-backend.md) —— 后端安全评审与加固（2026-12-22）
- [`undo-begin-guard.md`](undo-begin-guard.md) —— 忙碌期间的空撤销缺陷（rsUndoBegin）
