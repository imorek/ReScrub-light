# test/ · 门禁与基准

只引入 Node 标准库，**不引入任何第三方依赖作为硬前提**；Web 自动化相关的 `jsdom` 是**可选**依赖，没装也能跑（覆盖会变浅，门禁不会失效）。

| 文件 | 作用 | 依赖 |
|---|---|---|
| `smoke.js` | 加载冒烟：页面能否完整启动（模块齐全、boot 阶段、动作表规模、对话框体检） | jsdom 可选 |
| `formula.assert.js` | 公式引擎断言（178 条，含错误码、IF/IFERROR 分支、语法完整性、IS* 类型等） | jsdom |
| `security.assert.js` | 安全断言：转义、口令不落盘 / 不进分享码 | jsdom |
| `guard.assert.js` | 加载期防护断言：故障注入后必须出现可见错误卡片 | jsdom |
| `server.assert.py` | 可选后端接口断言：版本、Origin 拦截、413 上限 | python3 |
| `history.assert.js` | 撤销/重做 21 条：差分与整簿恢复等价、结构变化、样式与容量 | jsdom |
| `sort.assert.js` | 排序键与比较器：空值/数值/文本/混合/货币口径 16 条 | 无 |
| `undo-gate.assert.js` | 超限真实差异计数、基线丢弃与后续撤销 9 条 | 无 |
| `undo-gate.bench.js` | 10 万变化格新旧差分内存/耗时对照 | 无 |
| `scale.assert.js` | 视口/layout/40 步整簿撤销链 13 条 | jsdom |
| `incremental.assert.js` | 依赖图、错误恢复与易失缓存 17 条，含 2 万公式格性能探针 | 无 |
| `browser-verify.sh` | 真实浏览器验证（headless Firefox + Marionette）：能力探针 + 应用实机冒烟 | 需本机 firefox |
| `legacy-memo.assert.js` | 环路兜底记忆化：重叠区间公式不再指数爆炸 3 条 | 无 |
| `calc.assert.js` | 缓存/依赖图/撤销自愈 14 条 | jsdom |
| `stylepool.assert.js` | 样式池、冻结共享、复制-on-write 与快照 9 条 | jsdom |
| `snapshot.assert.js` | 流式快照逐字节兼容、键序、特殊字符与多表 20 条 | jsdom |
| `recalc.assert.js` | 块内窗口、数字依赖键、eachFormula 与易失依赖 16 条 | 无 |
| `stream-import.assert.js` | CSV/JSON 分块导入、Unicode、嵌套元数据与 1200 格 115 条 | 无 |
| `idb.assert.js` | IndexedDB 保存恢复、冷块 manifest 重载与双存储回退 13 条 | jsdom |
| `block-manifest.assert.js` | manifest 基线、非破坏性换入、兜底恢复与半恢复防护 19 条 | 无 |
| `manifest.bench.js` | 500 块 manifest/无清单枚举恢复纯计算基准 | 无 |
| `block-overflow.assert.js` | S4.3.3 冷块换出/换入、范围加载、扩容、字符串表与适配器 34 条 | 无 |
| `block-race.assert.js` | 换出写入/去重、双存储条件清理、跨表、撤销原子性、提交与待重算竞态 11 条 | 无 |
| `block-view.assert.js` | 真实 jsdom 视口冷块预加载、公式栏与重绘 3 条 | jsdom |
| `gridgrow.assert.js` | 容量扩容、冷启动恢复、内存诊断与故障注入 27 条 | jsdom |
| `gridgrow-io.assert.js` | 3000 行扩容及 10 万行尾块防重复端到端 9 条 | jsdom |
| `block-overflow.bench.js` | 文件适配器下 5 万格堆/ArrayBuffer 释放与恢复基准 | 无 |
| `stream-backend.assert.js` | Blob.slice 与工作表恢复 5 条 | 无 |
| `import.assert.js` | csvScanner、分块写入、清空与整体撤销 33 条 | 无 |
| `import.bench.js` | 30 万行独立导入基准（首屏、合计、峰值 RSS） | 无 |
| `fileio.assert.js` | 编码探测、ZIP/xlsx 解析、多表公式、容量、取消、区间读取与单行上限 63 条 | jsdom；部分 xlsx 需 DecompressionStream |
| `tabletools.assert.js` | 表格拆分与合并：表头检测、两种拆分/合并、预览、zip 导出与撤销 96 条 | jsdom |
| `recorder-truncate.assert.js` | 记录面板删除步骤截断与误删撤回 32 条 | jsdom |
| `singlefile-sync.assert.js` | 单文件版与工程版逐段一致（未构建时跳过） | 无 |
| `fileio.bench.js` | 5000×10 xlsx 解析耗时/内存基准 | 无 |
| `calc-worker.assert.js` | 后台分片计算通道（Worker）：内核口径、回退、超时、取消 36 条 | 无 |
| `calc-shard.assert.js` | 后台分片内核（aggregate / 分片合并） 16 条 | 无 |
| `worker-probe.assert.js` | Worker 可行性探针（file:// 下 Blob 内联通道） 49 条 | 无 |
| `worker-transfer-probe.assert.js` | ArrayBuffer 传递兼容性探针 60 条 | 无 |
| `nodecanvas-tools.assert.js` | 节点画布便捷工具：对齐/分布/多选/剪贴板/画布撤销 53 条 | 无 |
| `async-ui-wiring.assert.js` | 异步接入界面：忙碌闸门挡住编辑/撤销、入口切异步 20 条 | 无 |
| `sort-async.assert.js` | 异步分片排序：结果一致、让出、阶段、取消、撤销、公式 15 条 | 无 |
| `recalc-async.assert.js` | 异步分片重算：结果一致、让出、拓扑、取消、循环依赖 12 条 | 无 |
| `async-snapshot-differential.assert.js` | 异步/同步快照随机对拍（字节一致 + 往返保真） 9 条 | 无 |
| `recalc-differential.assert.js` | 异步/同步重算随机对拍（8 类公式/跨表/增量/循环引用，多批次） 7 条 | 无 |
| `mutator-guard.assert.js` | 写命令忙碌守卫：清除/格式/粘贴等六类在异步期间被拒 13 条 | 无 |
| `aggregate-parity.assert.js` | 区间聚合融合规约：新旧语义对拍 + 大区间 MAX 修复 12 条 | 无 |
| `calc-worker-probe.assert.js` | 后台计算通道能力探测门禁（假浏览器 Worker）14 条 | 无 |
| `save-real.assert.js` | 保存真功能：另存为/自动保存/最近文件/回退 19 条 | 无 |
| `bulk-fill-parity.assert.js` | 批量填充：新旧实现逐格逐字段对拍 + 撤销还原 15 条 | 无 |
| `live-bloat-guard.assert.js` | 「不得物化 live」门禁：排序写回 + v2 快照的 live 遍历次数 10 条 | 无 |
| `multitab-conflict.assert.js` | 多标签页写入协调：写锁、冲突判定、force 覆盖、降级 11 条 | 无 |
| `busy-gate.assert.js` | 忙碌闸门语义：计数器重叠、兼容旧接口、编辑/撤销拦截、保存先查后进 14 条 | 无 |
| `undo-writeback.assert.js` | 撤销写回/填充直写列块：新旧结果一致、live 不残留、可重做 6 条 | 无 |
| `json-stream-memory.bench.js` | JSON 流式导入峰值堆基准（验证输入未被整读） | 无（基准，非断言） |
| `live-bloat.bench.js` | 「live 活对象膨胀」累计效果基准（新旧写法同进程对照） | 无（基准，非断言） |
| `calc-nolive.assert.js` | 计算层不物化：求值正确、依赖图、live 不增长、撤销 10 条 | 无 |
| `paste-bulk.assert.js` | 粘贴直写列块：新旧结果逐格一致、live 不暴涨、可撤销 6 条 | 无 |
| `bulk-writes.assert.js` | 选区级写操作：清除/简繁/填充新旧写法结果一致且不物化 8 条 | 无 |
| `format-bulk.assert.js` | 选区级格式写入：与旧口径逐格一致、不物化活对象、可撤销 8 条 | 无 |
| `lock-range.assert.js` | 锁定区域化 + 真正生效：区域判定、拒改、解锁、O(1) 全表锁 14 条 | 无 |
| `cells-enum.assert.js` | 单元格枚举改造：countCells / eachInRange 与旧口径一致、不物化活对象 16 条 | 无 |
| `struct-differential.assert.js` | 结构操作同步/异步随机对拍（增删行列 + 撤销） 9 条 | 无 |
| `struct-async.assert.js` | 异步分片结构操作：与同步逐格一致、让出、撤销、列式存储、闸门 13 条 | 无 |
| `snapshot-diff-parity.assert.js` | 快照差分格式无关（v1/v2/混排三路径一致） 18 条 | 无 |
| `snapshot-async.assert.js` | 异步分片快照：字节一致、事件循环让出、进度、取消 15 条 | 无 |
| `block-batch.assert.js` | 批量写块：一次 putMany、回退逐条、v1/v2 记录与失败保数据 8 条 | 无 |
| `mem-watch.assert.js` | 内存水位与自动换出：触发/节流/热区保护/失败降级 11 条 | 无 |
| `snapshot-v2.assert.js` | 紧凑快照 v2：往返等价、稀疏字段、体积与解析成本、异步版逐字节一致、稀疏层与旧口径对拍 21 条 | 无 |
| `restore-bulk.assert.js` | restore() 批量直写：取值等价、容量同步、快照往返与复杂度 11 条 | 无 |
| `bench-baseline.assert.js` | S5 基线门禁机制自检（13 条，小规模，可进 --quick） | 无 |
| `verify-bench-stability.js` | 30 万行基准连续 N 次判定，汇总最小/最大/比值 | 无 |
| `rebuild-bench-baseline.sh` | 同机型重建 30 万行基线（换机/换 Node 必需） | bash |
| `bench.js` | 30 万行规模基准，支持 `--baseline` 劣化检出 | 无 |
| `ci.sh` | 一键门禁（9 步） | node；python3 可选 |
| `dialog-probe.js` | 被 `smoke.js` 复用的对话框体检探针 | 无 |
| `README.md` | 本文件 | — |

## 快速开始

```bash
bash test/ci.sh                # 全量（含 30 万行基准，约 1–2 分钟）
bash test/ci.sh --quick        # 跳过基准

# 装 jsdom 以获得「真机加载」覆盖（可选，不装也能跑）
cd test && npm install --no-save jsdom
```

## 各脚本用法

```bash
node test/smoke.js                        # 有 jsdom 走真机，没有自动退到 vm
node test/formula.assert.js               # 178 条断言
node test/security.assert.js
node test/history.assert.js               # 21 条撤销/重做断言
node test/undo-gate.assert.js             # 9 条超限与基线恢复断言
node test/sort.assert.js                  # 16 条排序断言
node --expose-gc test/undo-gate.bench.js old  # 旧差分实现基准
node --expose-gc test/undo-gate.bench.js new  # 超限短路实现基准
node test/scale.assert.js                 # 13 条视口/layout/40 步撤销链
node test/incremental.assert.js           # 17 条依赖图、增量与易失缓存断言
node test/calc.assert.js                  # 14 条缓存、依赖图与撤销自愈断言
node test/stylepool.assert.js             # 9 条样式池断言
node test/snapshot.assert.js              # 20 条流式快照断言
node test/recalc.assert.js                # 16 条公式热数据视图断言
node test/stream-import.assert.js         # 115 条流式导入断言
node test/idb.assert.js                   # 13 条 IndexedDB 断言
node test/block-manifest.assert.js        # 19 条 manifest 恢复断言
node test/manifest.bench.js               # 500 块恢复纯计算基准
node test/block-overflow.assert.js        # 34 条冷块断言
node test/block-race.assert.js            # 11 条竞态与原子性断言
node test/block-view.assert.js            # 3 条视口预加载断言
node test/gridgrow.assert.js              # 27 条扩容/恢复/诊断断言
node test/gridgrow-io.assert.js           # 9 条扩容导入与尾块断言
node --expose-gc test/block-overflow.bench.js  # 独立 Block 内存基准
node test/stream-backend.assert.js        # 5 条导入后端断言
node test/import.assert.js                # 33 条流式 CSV 导入断言
node test/fileio.assert.js                # 63 条编码与 xlsx 断言
node test/tabletools.assert.js            # 96 条拆分/合并断言
node test/recorder-truncate.assert.js     # 32 条记录器断言
node test/singlefile-sync.assert.js       # 单文件版一致性（缺文件跳过）
node test/fileio.bench.js new             # xlsx 解析基准
node --expose-gc test/import.bench.js     # 30 万行独立导入基准
node --expose-gc --max-old-space-size=3000 test/snapshot.peak.js new  # 隔离峰值内存
node test/guard.assert.js                 # 故障注入（在临时副本上进行，不动工作树）
python3 test/server.assert.py             # 本机 PYTHONHOME 异常时：env -u PYTHONHOME -u PYTHONPATH python3 …
node test/bench.js                        # 30 万行基准（每项 3 轮取中位数）
node test/bench.js --save test/bench-baseline.json   # 重建基线
node test/bench.js --baseline test/bench-baseline.json # 与基线对比，劣化即失败
node test/bench-baseline.assert.js         # 13 条基线门禁机制自检
node test/restore-bulk.assert.js            # 11 条 restore 批量直写断言
node test/snapshot-v2.assert.js            # 21 条紧凑快照 v2 断言
node test/mem-watch.assert.js              # 12 条内存水位与自动换出断言
node test/block-batch.assert.js            # 8 条批量写块断言
node test/snapshot-async.assert.js          # 15 条异步分片快照断言
node test/snapshot-diff-parity.assert.js      # 18 条快照差分格式无关性断言
node test/struct-async.assert.js               # 13 条异步分片结构操作断言
node test/cells-enum.assert.js                # 16 条单元格枚举改造断言
node test/lock-range.assert.js               # 14 条锁定区域化断言
node test/format-bulk.assert.js              # 8 条选区级格式写入断言
node test/bulk-writes.assert.js               # 8 条选区级写操作断言
node test/paste-bulk.assert.js                # 6 条粘贴直写列块断言
node test/calc-nolive.assert.js               # 10 条计算层不物化断言
node --expose-gc test/live-bloat.bench.js  # live 膨胀累计效果基准（不进 CI，单独跑）
node --expose-gc test/json-stream-memory.bench.js  # JSON 导入峰值堆基准（不进 CI，单独跑）
node test/undo-writeback.assert.js            # 6 条撤销写回直写列块断言
node test/busy-gate.assert.js                 # 14 条忙碌闸门语义断言
node test/multitab-conflict.assert.js         # 11 条多标签页写入协调断言
node test/mutator-guard.assert.js             # 13 条写命令忙碌守卫断言
node test/recalc-differential.assert.js         # 7 条异步/同步重算随机对拍断言
node test/async-snapshot-differential.assert.js # 9 条异步/同步快照随机对拍断言
node test/recalc-async.assert.js             # 12 条异步分片重算断言
node test/sort-async.assert.js               # 15 条异步分片排序断言
node test/async-ui-wiring.assert.js           # 21 条异步接入界面层断言
node test/calc-worker.assert.js               # 36 条后台分片计算通道断言
node test/calc-shard.assert.js                # 16 条后台分片内核断言
node test/worker-probe.assert.js              # 49 条 Worker 可行性探针断言
node test/worker-transfer-probe.assert.js      # 60 条 ArrayBuffer 传递兼容性探针断言
node test/nodecanvas-tools.assert.js          # 53 条节点画布便捷工具断言
bash test/rebuild-bench-baseline.sh        # 换机后重建基线
node test/verify-bench-stability.js --runs 3 # 连续 3 次稳定性验证
node test/bench.js --save baseline.json   # 建基线
node test/bench.js --baseline baseline.json   # 对比，劣化超阈值退出 1
BENCH_ROWS=100000 BENCH_COLS=8 node test/bench.js
```

## 当前状态

全部 9 个门禁步骤通过：加载冒烟（真机 + vm 双路径）、公式断言 178/178、安全断言 5/5、加载期防护 8/8、撤销断言 21/21、缓存依赖断言 14/14、增量断言 17/17、排序断言 16/16、样式池断言 9/9、流式快照断言 20/20、热数据视图断言 16/16、流式导入断言 119/119、文件 I/O 断言 67/67、IndexedDB 断言 13/13、manifest 恢复断言 19/19、Block 冷块断言 34/34、Block 竞态断言 11/11、Block 视口断言 3/3、容量扩容断言 27/27、扩容导入断言 9/9、导入后端断言 5/5、超限摘要客户端 5/5、流式 CSV 导入断言 33/33、表格工具 96/96、记录器 32/32、规模断言 13/13、后端接口 18/18、Python 编译通过、规模基准可采集。

**规模基准里有 ⚠ 标记是预期的**——它标出的是「已超过 `docs/optimization-plan.md` 第 9 节目标值」的项，正是待优化项（编辑 1 格重算 ~5.5 s vs 目标 16 ms（有效 30 万行引用）、撤销 ~1.4 s vs 目标 50 ms）。用 `--baseline` 建立基线后，这些数字的任何劣化都会被拦住。

## 基线门禁（S5）

30 万行基准的每个**时间**指标跑 3 轮取中位数（`--samples` 可调），与 `test/bench-baseline.json` 逐项对比：比值超 35% **且**绝对增量 ≥2 ms 才判劣化；内存 / 字节量与元数据只记录、不判定。基线随机器锚定（`meta` 记 platform / cpu / node / 轮数），换机、换 Node 大版本或改轮数后必须 `bash test/rebuild-bench-baseline.sh` 重建，不要拿别台机器的绝对值判劣化。

CI 第 9 步跑单次判定；想拿「同一份代码连续判定稳定全绿」的证据，用 `node test/verify-bench-stability.js --runs 3`（每次约 2 分钟，不进 CI）。阈值可调：`BENCH_TOLERANCE` / `BENCH_MIN_DELTA` 或同名 CLI 参数，放宽即放行一次误报（不必回滚代码），收紧即更高门槛；`BENCH_SKIP_BASELINE=1` 整段跳过判定。基线缺失时门禁自动退化为「只采集、不判定」。

## 三条使用约定

1. **改 `js/` 后必须跑 `bash test/ci.sh`**。门禁每一步都管道到 `tail`，因此脚本开头设了 `set -o pipefail`——
   没有它，测试失败会被 `tail` 的退出码掩盖、门禁假绿（历史上真实踩到过）。`smoke.js` 是 P0 探测器：本项目曾因 `js/dialogs.js` 缺失，
   导致 3 个文件顶层 `Object.assign(DIALOGS, …)` 抛错、`bootstrap.js` 在 125 行后被截断、`boot()` 永不执行——
   表现为**整个界面不初始化**而不是「少一个功能」。这类问题只有加载冒烟能稳定抓住。
2. **动到公式求值热路径时，必须跑 `node test/bench.js` 看秒数并核对负载路径。** 旧基准曾把大量越界异常误判为
  「throw 站点导致 V8 去内联」；有效引用下直接校验反而更快。应避免高频异常控制流，而非机械禁止冷路径 throw。
   详见 `docs/optimization-plan.md` 第 1.1 节与 `docs/cross-review-f2-2.md`。
3. **不要在本目录引入测试框架依赖。** 保持零硬依赖，`node test/xxx.js` 直接跑就是最高门槛最低的验证方式。

## 不在本目录放什么

- 业务代码（放 `js/`、`css/`、`server/`）
- 需要真实 DOM 交互的浏览器端测试（当前桩环境按「加载期 + 纯逻辑」切分，交互仍需人工验收）
- 任何第三方测试框架