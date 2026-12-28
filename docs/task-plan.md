# ReScrub-light · 任务清单与改进计划

> **2026-12-20 整理**：去除重复章节（S5 附录曾出现两次）、S6 归档按编号排序、
> 「进行中 / 待办 / 已完成归档」分离、登记未提交的 S6.45；历史实测数字一律保留出处，不改写。
>
> **2026-12-21 增补**（S6.52–S6.55 归档）：A1/A2 环境阻塞解除（真实 Chrome 真机验证，
> 系统已装 Chrome 150 被 Playwright `executablePath` 直连）；B4 块级聚合摘要缓存、
> C2 自动换出默认翻开（用户拍板）、C3 填充异步化（含 fillExec 潜伏 bug 修复）均已完成；
> CI 补接三个此前漏接入的断言文件（现 70 个全部接入），门禁升级为 10 步。
>
> **2026-12-21 增补二**（S6.56 全项目功能审计）：审计「界面承诺了、代码没做」的
> 动作——合并五个菜单项死接线（点击只报「该命令不可用」）、fillDateSeries 谎报
> 日期序列（实际普通向下复制）、sparkline/图标库/明细数据/窗口排列等弹「已完成」
> 成功提示但什么都没做。全部修复：合并接线真实实现（新增 mergeSame/mergeAcross）、
> fillDateSeries 走真实日期序列生成器、其余诚实降级或改接已有对话框；
> `test/action-honesty.assert.js` 23 条（现 71 个断言文件全部接入）。
> **2026-12-22 增补三**（「将未做的都补完」——遗留审计项收口）：对 S6.56 后遗留
> 17 项可行动审计项逐条核对代码现状——7 项已过时（自动保存/透视表/浏览器基准/
> 清除与拖拽写路径/外壳动作诚实化/保存路径异步/超限摘要接口早已落地）；其余
> 全部补完：W2 保存链路一致化（Ctrl+S 与关闭工作簿真落盘）、W3 高级筛选真计算、
> W4 readFields scratch 推广、W5 .json 主流程、W6 LOCK_RANGES 持久化、W7 保护
> 两段式、W8 filterMatch 共享谓词、W9 查找替换局部重算、W10 堆水位换出挂渲染
> 节拍、W11 流程回放异步、W12/W13 区域依赖与跨 sheet 引用（确认早已完成并固化
> 断言）、W14 冷块异步代理、W15 自动筛选全表扫描分片、W16 recalcAll 站点异步化
> （导入收尾/智能填充；同步对拍参考与记录截断路径保持同步语义——占闸拒撤销实测
> 教训）、W17 sharedStrings 流式解析（真实样本对拍逐串一致）、W20 大选区统计
> 后台化实测（2 万格同步 2ms / Worker 10ms，主线程独占均 0——收益如实记录）。
> 断言文件 71 → 92，CI 10 步全绿。
> **2026-12-22 增补四**（与 `ReScrub-light-工程版-185b032` 快照互证）：快照为平行开发线，
> 逐文件 diff + 函数级 + ACTIONS 注册表三方比对——注册表/服务端/CSS/ vendors 完全一致，
> 21 个 js 分歧绝大多数为我方领先（S1–S7 结构治理 + W2–W20 审计收口）。唯一值得吸收的
> 缺口：**流程回退快照统一 v2**（快照侧 C1 收口，我方 flowLoadToRecorder 仍拍 v1）——
> 已吸收：`pre = snapshotCompact()` + 注释、`test/flow-pre-v2.assert.js`（32 条，
> 断言按我方 async 口径适配）、`test/flow-pre.bench.js`（CI 第 9 步采集：
> 10 步 pre 10884 → 1187 ms，8.9× 提速、体积 0.21×）、`docs/flow-snapshot-v2.md`。
> 断言文件 92 → 93。
> **2026-12-22 增补五**（与 `ReScrub-light-工程版-08323c1` 互证——双向）：快照自带
> `docs/远端互证核对.md`（其本地 e5c8588 vs 我方 6362059，ahead 4 / behind 9）。
> 共享面 server/css/vendors/index 逐字节一致；5 个 js 分歧中 4 个为快照真实增量，已吸收：
> ① **S6.58 自动保存开关统一**（applySysCfg 唯一应用点 + backupBody/backupApply/optionsBody/
> optionsApply 三入口回读写回 + collectSysCfg 间隔钳制 + 误导文案清除；37 条断言）；
> ② **W13 词法补强**（保留我方 xcell/CROSS_DEP 架构，表名扩为引号包裹含空格 + 中文/Unicode，
> 断言 8 → 11 条）；③ **单文件版口径统一**（builder 输出工程版旁 + 段标记 + vendors 默认内嵌
> 「双击即用」，singlefile-sync 从「永远跳过」修活并挂到 build 之后；6 条断言真实执行）；
> ④ model.js recalcSheetIndex/recalcSwitchSheet 受控切表入口（写路径白名单口径）。
> 快照的 cross-sheet-dep（_xref/_xin 架构）与我方 CROSS_DEP **互斥，不吸收**——保留我方架构，
> 其文档随附（docs/cross-sheet-dep.md、remote-cross-check.md（原中文名「远端互证核对-08323c1」）、backlog-order.md）供追溯。
> harness DOM 桩补 classList.contains。断言文件 93 → 94，CI 10 步全绿。
> **2026-12-22 增补六**（第三份交叉互证报告落地）：报告对比旧 HEAD 6362059，其
> 「远端 4 项缺口」已在增补五吸收；本轮修掉报告指出的**双方共有缺陷**：
> ① **flaky 竞态断言**（snapshot-v2 「事件循环得到执行」用 setTimeout(0) 与 await 赛跑，
> vm 无 MessageChannel 时 FIFO 下恒 false）→ 改注入可控 yieldTo 计数器（确定性验证
> 分片让出 ≥1 次），连跑 5 次 21/0 稳定；② **CI 第 6 步 && 长链**（一处偶发失败拖垮
> 整步且后续不再执行）→ 87 条断言逐条独立执行、独立 mark_fail；③ **4 个死断言**
> （autofilter-sharding / cold-async-proxy / shared-strings-stream / cross-sheet-ref
> 写了断言从未接入门禁——W14/W15/W17 的接线在并行工作流合并时丢失）→ 全部接入，
> 94/94 零死断言；④ **README 严重滞后** → §二 js 清单 22→32 个（按实际加载序）、
> §三 依赖表重写 32 行、公式断言 53→178 条、test 清单补 94 断言与 harness；
> ⑤ **开箱提示**：ci.sh 开头检测 jsdom 缺失即打印 npm i jsdom 前置步骤；
> ⑥ 清理 test/.tmp-w3b.js（.js 后缀躲过 *.tmp 忽略规则）并加固 .gitignore。
> flow-pre.bench 采集经查在我方 CI 第 9 步一直在位（报告所指缺失是快照侧）。
>
> **2026-12-21 增补三**（S6.56 续）：对话框 foot 按钮层从未被批量执行过——
> 新增 `test/dialog-foot.assert.js` 37 条（33 支对话框 body + 全部 foot 按钮
> 真实执行零崩溃），并修正 project.md「63 个内置函数」笔误（实测 62）。
> 续查图表创建链路：单列选区下饼图/雷达图读 series[0].data 直接崩溃（极常见操作），
> 已修复为明确拒绝提示；`test/chart-create.assert.js` 9 条（现 78 个断言文件全部接入）。
>
> **当前分支（`~/Item/ReScrub-light`）是唯一权威源**：代码评审、验证、测试都在这里进行。
> 另一份副本 `~/Downloads/ReScrub-light-bd-202612112150` 的领先资产已全部合并进来（见 §六），它不再作为开发线。
>
> 配套文档：`docs/tech-plan.md`（待办技术方案）、`docs/project.md`（项目主文档）、`docs/optimization-plan.md`（30 万行规模原始方案）、`docs/naming-convention.md`（命名规范）。
> 历史计划：`docs/followup-plan.md`（六天排期，已全部完成）、`docs/next-recommendation.md`（2026-12-18 推荐排序，推荐项已执行）。
> 审计证据：`docs/audit-s6.md`（承诺 ↔ 证据对照，含未解决清单）。配套测试：`test/`（`bash test/ci.sh` 一键门禁）。
>
> **阅读指引**：§一 当前状态 → §二 进行中（无——S6.45/S6.68 均已归档）→ §三 待办与未解决 → §四 P0–P3 原始清单（已完成）→ §五 S6 已完成归档 → §六 工程门禁 → §七 合并记录。

## 优先级定义

| 级别 | 含义 |
|---|---|
| P0 | 阻断：不修则产品不可用 |
| P1 | 质量/安全门禁：不修则随时可能再产生 P0 |
| P2 | 工程卫生：低成本高回报 |
| P3 | 规模化：依赖 P0 完成 |

## 一、当前状态总览（2026-12-27 更新）

> 最新提交 `becb429`（S12.27 Chrome 实机验证并入 CI）；结构治理 S1–S7 已收口（见 §三-S），S6.x 各专项均已完成并提交（归档见 §五）。
> 本节数字全部引自各专项文档的实测记录（注明出处），本次整理不产生新测量。

**门禁**：`bash test/ci.sh` 10 步（第 6 步串联全部断言脚本，`test/` 现有 **78** 个 `*.assert.js`（含 agg-b4 / block-idb-tx / block-row-move / fill-async——此前三个未接入 CI，S6.55 一并补上；action-honesty 为 S6.56 新增），含
S6.45 的 undo-baseline 29 条、S6.68 的 write-mutex 13 条、S6.47 的 agg-async 10 条与 S6.48 的 block-shared-str 37 条）；公式门禁 **178/178**；
2026-12-20 S6.45/S6.68 落地后复跑 `--quick` 全绿。
30 万行基准以 `test/bench-baseline.json`（2026-12-17，本机 i7-10750H / Node 20）为锚，劣化即失败。

**主线程独占**（30 万行 × 4 列；出处 `docs/audit-s6.md` §8.1、`docs/browser-perf-live-bloat.md`）：

| 操作 | 改造前（同步独占） | 异步路径现状 |
|---|---|---|
| 整簿快照 v1 | 1139 ms（0 次心跳） | 23 ms |
| 整簿快照 v2（保存） | 568 ms（0 次心跳） | 24 ms（S6.14 后总耗时 166 ms） |
| 全量重算 | 1387 ms | 29 ms |
| 排序 | ≈5966 ms（0 次心跳） | 70 ms（S6.40 后 38 ms） |
| 行列结构操作 | 2884 ms | 98 ms |

**存储形态**：已收口——任何常规操作后存储保持列式，live 只在用户正在编辑的那一格短暂存在
（S6.17～S6.23、S6.39～S6.41；累计核对见 `docs/live-bloat-summary.md`）。

**真实浏览器**（两条链，均不进 `--quick`）：**headless Firefox 162**（S6.37，`bash test/browser-verify.sh`，Marionette 零依赖）：应用启动 0 错误；异步排序/快照/重算/撤销全部正确；Blob Worker 与 Web Locks 可用；但 **IndexedDB 在 Firefox 里不可用**（`PBackgroundIDBFactory` 内部错误，file:// / http:// / xfs / tmpfs 均失败，属环境问题）。**headless Chrome 137**（S6.43，`bash test/chrome-verify.sh` 零依赖 + `test/browser-verify-chrome.mjs` 已进 CI 第 10 步（共 10 步））：**IndexedDB 可用** → 补上了 Firefox 的缺口：真实 IDB 下保存去向=indexeddb、事务 abort 原子性、**第二个标签页保存**、整页重载后恢复一致、**冷存储换出 31 块 / 换出后同步读被正确拒绝 / loadAll 后 100 万格值一致**、**S6.38 冲突判定与写锁排他（lockOrder=aa1bb2）**、Worker 端到端逐字节一致。Chrome 侧 `performance.memory` 可用而 Firefox 不可用 → **反向印证 `mem-watch` 估算兜底的设计必要性**。详见 `docs/chrome-verify.md`。
Blob Worker 与 Web Locks 可用且本项目 calc-worker 链路端到端验证通过。
**IndexedDB 已在真实浏览器验证**（S6.52：系统 Chrome 150 + Playwright `executablePath`，
13 条真机断言——保存去向、事务原子性、navigator.locks、多标签页、重载恢复；
headless Firefox 的 IDB 内部错误为环境问题，非本项目代码）。

## 二、进行中

> **进行中：无。** S6.45 已于 2026-12-20 修复缺陷、补齐断言、实测并提交
> （归档见 §五，专项文档 `docs/undo-baseline.md`：基线构建 650 ms vs Map 版 1637 ms）。

## 三、待办与未解决（2026-12-21 更新）

> 整理自各专项文档的「仍未解决」清单（`docs/audit-s6.md` §5/§8 及各 S6 专项文档 §4-§6），
> 已剔除被后续工作解决的过期项（列入 §三-E 备案）。
> **各项的技术细节、架构方向与示例代码见 `docs/tech-plan.md`（含执行顺序与依赖图）。**

### A · 被环境阻塞（本机无法验证，不宣称完成）

| # | 事项 | 阻塞原因 | 替代验证与边界 |
|---|---|---|---|
| A1 | **真实浏览器 IndexedDB 读写**（冷存储路径、保存/另存为/自动保存的持久化路径、配额、事务原子性、崩溃后 manifest 恢复、多标签页并发） | ✅ S6.52（2026-12-21）解锁并真机验证：本机 headless Firefox 的 IDB 后台进程内部错误（7 种环境组合均同错）曾长期阻塞；发现系统已装 Chrome 150，Playwright `executablePath` 直连（不下载自带浏览器——下载超时） | `test/browser-verify-chrome.mjs` 13 条：保存去向=indexeddb、snapshots 记录直读、事务 abort 原子性、navigator.locks、第二个标签页保存、整页重载+loadWorkbookIDB 恢复一致；CI 第 10 步（Chrome 可用时） |
| A2 | Worker 通道**真实浏览器**的超时（8 s）与取消路径 | ✅ S6.52（2026-12-21）解锁并真机验证：`worker-probe.html` 报告（真实 Worker 通道可用）+ app-worker.js 端到端对拍逐字节一致 | 同上；CI 第 10 步与 A1 同批真机验证 |

### B · 待办（风险低、口径明确，按性价比排序）

| # | 事项 | 证据 / 目标 | 出处 |
|---|---|---|---|
<!-- B1 已于 S6.48 完成归档（块记录 v3 + strtab 分片），见 §五 -->
<!-- B2 已于 S6.68 完成归档（rsRunWrite 单一写入口），见 §五 -->
<!-- B3 已于 S6.47 完成归档（大区间单聚合公式异步切分），见 §五 -->
| B4 | **大区间聚合直读优化** | ✅ S6.53（2026-12-21）完成：单列区间按 (列,块) 缓存摘要 {sum,count,min,max,nonEmpty,product}，O(格数)→O(块数)；失效三源（脏块集合/公式格/纪元）；命中仍按格登记依赖。5 万行单列 SUM：cold 22 ms → warm 0.35 ms/次（~63×）；`test/agg-b4.assert.js` 29 条；`docs/agg-b4.md` |
| B5 | **beFileChunks 兜底分支**：调用侧把整份文件切成 64 KB 片段放进数组（主路径已是流式） | 2026-12-20 核查：`js/backend.js:736` 仅在流式读取接口不可用时触发，属防御性兜底（exotic 环境）；保留不优化 | `docs/json-stream-memory.md` |
| B6 | **结构搬移按列块 copyWithin**：插入行数为块大小整数倍时整块下移可一次完成 | ✅ S6.50 完成：`shiftRowsCore` / `shiftColsCore` 块引用搬移（详见 §五 S6.50 与 `docs/struct-block-move.md`） | `docs/audit-s6.md` §8.3、`docs/struct-async.md` §5 |
<!-- B7 已于 S6.49 完成归档（批次默认 30 + 结构对拍补两种插入单元格操作），见 §五 -->

### C · 暂缓（有明确理由，不是漏做）

| # | 事项 | 暂缓理由 |
|---|---|---|
| C1 | 二进制/增量快照格式 | ✅ **S6.68 按证据结案（不再需要做）**：原启动条件是「B1–B7 做完且仍认定整簿快照是瓶颈」。B1–B7 已全部完成；而实测核查发现 **v1 `snapshot()` 已无任何活调用方** —— `flows.js`（流程包）与 `sidepanel.js`（记录器，5 处）均已改用 `snapshotCompact()`（v2），全仓库仅剩 `backend.js` 两个永不触发的兜底分支与定义本身。既然没有调用方，就不存在瓶颈，「≤500 ms」目标已无约束对象。v1 保留为对外 API（`restore()` 双格式自识别，旧流程包/旧存档照常可载入）✓。**顺带订正了 `history.js` 里那条已失效的注释**（它正是当初保留 v1 契约并让本项延期的理由） |
| C2 | **自动换出默认打开** | ✅ S6.54（2026-12-21）：`BLOCK_OVERFLOW_AUTO` 翻开为 true——A1 真机验证解除技术阻塞，用户拍板翻开；docs/mem-watch.md 同步 |
| C3 | 填充异步化（流程包 v1 外部契约不动；记录器已是 v2 快照） | ✅ S6.55（2026-12-21）：`FILL_ASYNC_MIN`（8192）以上走 `rsRunWrite` 排队 + 分片让出，写入顺序与同步版逐格一致；口径沿用 B2——忙碌闸 + FIFO 串行（排队期间编辑被拒，不存在取数窗口交错）；顺带修复 S6.23 遗留的未定义变量 `t`（每次填充 ReferenceError）；`test/fill-async.assert.js` 15 条 |
| C4 | Node 基准里的 Worker 化 | Node 没有浏览器 Worker 语义，本项目 Worker 通道按设计只在浏览器启用——非缺陷，无需做 |

### D · 已知限制（如实记录，非任务）

- `.xls` 旧二进制格式不支持，明确提示另存为 `.xlsx` 或 CSV（`docs/open-file-io.md`）。
- xlsx 的 `workbook.xml` / `sharedStrings.xml` 仍整读——共享串索引不保证有序，必须先有完整表（`docs/open-file-io.md`）。
- 查找替换等重操作仍同步（~170 ms，不再是问题；规模再上一量级时按 S6.16 框架切片）（`docs/ui-residual-sync.md`）。
- 结构操作残余 ~98 ms 最长独占来自**分配触发的 GC 暂停**，不是可切分的同步代码（`docs/struct-async.md` §5）。
- 保存期间用户在闸门放行后仍可编辑——快照已拍定，之后的编辑属于「保存之后的新改动」，可接受（`docs/busy-gate.md`）。

### S · 结构治理（2026-12-21 规划，源自 `docs/arch-review.md` F1–F7）

> 架构评审结论：功能面已收口，架构面应立项「结构治理」而非继续堆功能。
> 下列任务按投入产出排序；1–3 合为「结构治理 I」小阶段（约 2 天），4–7 各自独立立项。
> **在结构治理完成前，不建议往注册表层堆新功能**（每加一个功能都在放大 F1/F6 表面积）。

| # | 任务 | 内容 | 验收证据 | 依赖 |
|---|---|---|---|---|
| S1 | **共享测试装载器**（F3）✅ 完成 | 抽 `test/harness.js`：`createHarness({files, stubs, elValue})` 工厂 + 统一 DOM 桩（`el()`）+ toast 记录器重注入（消灭 core.js 覆盖桩坑）；`window` 桩须含 `addEventListener`（render.js 等模块加载期就注册 resize，缺了会抛 TypeError 令整个装载失败）；特殊依赖（假 IndexedDB / navigator.locks）经 `opts.stubs` 注入 | **全部 112 个测试脚本均走 `createHarness`，零自带 `vm.createContext`**；个别文件保留同名 `makeCtx` 只是**薄封装**（注入自己的假 IDB 桩），非重复样板 —— 注：早前用「是否还有 makeCtx」当迁移指标是错的 | 无 |
| S2 | **innerHTML 约定门禁**（F4）✅ 2026-12-21 完成 | 扫描所有 innerHTML 赋值语句：含用户数据源（.v/.cmt/.link/readV/readFields/getCell）且整条语句无 esc( → 红；白名单豁免已人工甄别模式 | `test/html-escape.assert.js`：123 处扫描、**0 违规**（用户数据全部 esc 包裹或白名单）；CI 已接入 | 无 |
| S3 | **CAPABILITIES 能力表**（F5）✅ 2026-12-27 完成 | `js/capabilities.js`（56 行）：能力名 → `status: impl/placeholder/unsupported` + 诚实文案；runAction 查表给文案而非「该命令不可用」；project.md 功能矩阵从表生成 | `test/capabilities-matrix.assert.js`（9 条，已进 CI）：菜单引用的动作必须在 ACTIONS 或本表之一——**死接线类故障永久防回归**；表内含 27 条「演示环境」口径 | 无 |
| S4 | **依赖显式化 + 加载顺序校验**（F1）✅ 2026-12-21 完成 | commands.js 顶部声明依赖（charts.js/actions.js）；index.html 顺序校验断言；惰性箭头回退为直接引用；两个 harness 补 actions.js 加载序 |  8 条：引用文件全存在、charts<commands、actions<commands、capabilities<actions、依赖声明在位、惰性补丁已还原；lock-range/bulk-fill-parity/async-ui-wiring 迁移后全绿 | S1 |
| S5 | **ACTIONS 注册集中化**（F6）✅ 2026-12-21 完成 | 8 个文件的 `Object.assign(ACTIONS, {...})` 注册块按加载序集中到 commands.js 末尾（覆盖语义保持；fill.js 的 fill* 注册有意保留原位——它覆盖 commands.js 的 S6.41 优化实现，移动会改变 vm 子集语义） | 全量 CI 10 步全绿（动作数 364、Chrome 实机保存正常）；async-ui-wiring 源码断言改指 commands.js；bootstrap.js 源码级 rsRecalcThen 检查随迁移更新 | S4 |
| S6 | **会话句柄传参**（F2）✅ 2026-12-21 完成（执法半边） | 写路径白名单断言：会话状态写（sheets/curSheet）只允许出现在会话管理代码（model/commands/bootstrap/backend/structure/history）+ 显式例外清单（formula 重算迭代器/dialogs 会话重置与透视建表/render 初始化/tabletools 插表）；只读命令不改会话状态的运行时断言 | `test/write-path-whitelist.assert.js` 6 条：特性代码零直接写会话状态、白名单文件写行收敛、只读命令会话不变、addSheet 预期改会话、CS() 收口零 sheets[curSheet] 直接下标 | S1 |
| S7 | **单文件版生成脚本化**（F7）✅ 2026-12-21 完成 | `tools/build-single-file.js`：CSS 内嵌 + js 按 index.html 加载序内嵌 + vendors 保留外链（--embed-vendors 可内嵌）+ 溯源横幅；产物不入库（随时可再生成） | `test/single-file-build.assert.js` 9 条：构建可跑通、同日重建逐字节一致、js 全部内嵌无残留外链（仅 vendors）、关键内容真内嵌、溯源横幅在位 | S4 |

**执行结果**：S1–S7 **全部完成**。结构治理阶段（源自 `docs/arch-review.md` F1–F7）已收口。**看守强度（2026-12-28 复核）**：F1 加载顺序（`load-order.assert.js`）、F2 会话状态写路径（`write-path-whitelist.assert.js`）、F4 innerHTML（`html-escape.assert.js`）、F5 能力表（`capabilities-matrix.assert.js`）、F6 ACTIONS 注册集中化（`actions-registry.assert.js`，新增：注册点白名单 + 例外必须自带理由注释 + fill* 覆盖顺序 + 运行时证明覆盖生效 + 职责分层不相交，**含自检防「两边都错」**）、F7 单文件构建（`single-file-build.assert.js` / `singlefile-sync.assert.js`）**六项有专用 CI 断言**；仅 F3 共享测试装载器属测试基建（30/30 脚本已走它，本身无需断言）。以上均已接入 `test/ci.sh`。
S2 与 S3 可与 S1 并行（三者互不依赖）；S4/S5 有先后；S6 按模块渐进不阻塞其他。

### E · 已过期项备案（被后续工作解决，防误当待办）

| 原遗留项 | 解决阶段 |
|---|---|
| 真实浏览器环境整体不可用（沙箱拦截 Firefox 启动） | S6.37（coproc + Marionette 突破） |
| 多标签页写入协调（Web Locks） | S6.38 |
| 后台计算 Worker 通道 | S6.43（双树互证合并 calc-kernel/calc-worker + 端到端验证，并修掉探测恒假缺陷） |
| 紧凑快照稀疏层逐格 6 次读取 | S6.14（568 → 149 ms） |
| 「JSON 文本需先整读入内存」结论 | S6.25 经复核判定为错误（SAX 一直增量喂入，200 万格峰值堆 32.6/47.2 MB） |
| 「锁定单元格」只写不读的假功能（全表锁定 23 s / 4.35 GB） | S6.18（区域化 + 真拒绝编辑） |
| 填充/记录器回退快照用 v1 | S6.15（改 v2，8.2×） |

> 原「下一步建议」一节（按 followup-plan 六天排期推进的建议链）已全部执行完毕，逐项完成记录见 §五 归档；2026-12-18 的「下一步推荐」排序结论见 `docs/next-recommendation.md`（已标注为历史推荐，其推荐项已执行）。

## 四、P0–P3 原始清单（全部已完成，保留原文）

### P0 · 阻断级

### P0-1 恢复 `js/dialogs.js` ✅ 已完成

**现象**：`index.html:264` 引用了 `<script src="js/dialogs.js">`，但仓库中没有该文件。经典 `<script>` 顶层抛错只中止当前脚本，其后的顶层代码不执行：

```
fill.js:399        Object.assign(DIALOGS, …) → ReferenceError
conditional.js:555 Object.assign(DIALOGS, …) → ReferenceError
bootstrap.js:125   Object.assign(DIALOGS, …) → ReferenceError
```

`bootstrap.js` 在 125 行截断 → 文件末尾的 `boot()` 永不执行 → 8 个初始化阶段全部不启动；`ACTIONS` 从 351 条降至 313 条。

**修复**：实现 `js/dialogs.js`（对话框引擎 + 20 支基础对话框 + 系统设置表单 + 符号表），含：

- `DIALOGS` 注册表 / `openDialog(name, ctx)` / `infoDlg()` / `closeDialog()` / `closeAllDialogs()`
- foot 按钮返回 `false` 表示不关闭；Esc 关闭；点遮罩关闭；首输入框自动聚焦；`body()`/`onOpen()` 各自 try/catch 兜底
- `dlgEscAttr()` —— 本地属性转义函数（含引号），用于所有写入 HTML 属性的用户输入
- `sysCfgBody()` / `collectSysCfg()` / `resetSysCfg()`

**实现中主动移除的两处过度承诺**：①「设置单元格格式」的「边框」页签——`cellCSS()` 只支持 `ff/sz/b/i/u/st/col/bg`，README 样式表也没有边框，故不做假功能；②「关于」里的写死「工程规模/行数」——改为运行时真实值（`ACTIONS` 项数、对话框支数、`FN` 个数、`MAXR×MAXC`）。

**验收**：`node test/smoke.js` 全绿；23/23 加载；`ACTIONS` 351；`boot()` 8 阶段 0 失败；56 支对话框 `body/onOpen` 不抛错。

### P0-2 加载期防护 ✅ 已完成（随合并引入）

`index.html` 尾部：每个 `<script>` 带 `onerror` 把失败文件记入 `window.__rsLoadErr`；内联自检脚本检查 9 个核心符号，失败时渲染带 `role="alert"` 的 `.rs-loaderr` 可见错误卡片，并置 `window.__rsReady = false`。

**验收**：`node test/guard.assert.js` 用故障注入验证（移走一个 js 后必须出现可见错误卡片）。

---


### P1 · 质量与安全

### P1-1 最小 CI ✅ 已完成

`test/ci.sh` 一键 8 步：`node --check` → `smoke.js` → `formula.assert.js` → `security.assert.js` → `guard.assert.js` → `py_compile` → `server.assert.py` → 30 万行基准。任一环节失败整体退出 1；`--quick` 跳过基准。

### P1-2 公式引擎修正 ✅ F1/F2 全部完成

随合并引入 6 项：`%` 后缀运算符、`YEAR/MONTH/DAY` 取入参、`TEXTJOIN` 分隔符与 `ignore_empty` 语义、`MOD` 除零抛 `#DIV/0!`、坏引用抛 `#REF!`、错误码沿调用链传播。

本轮收尾 7 项：

- `SQRT(-4)` 返回 `#NUM!`，不再用 `Math.abs` 掩盖错误；`DAYS(a,a)` 返回 0。
- `IFERROR` 使用 token 区间延迟实参，能捕获 `#DIV/0!`、`#NUM!`、`#NAME?`，且只在需要时求值备用分支。
- `ROW()` / `COLUMN()` 通过 `evalFormula(..., at)` 获得当前位置；显式引用只解析地址、不读取值。
- 新增 `unwrap()`，`ISTEXT` / `ISBLANK` / `ISNUMBER` 不再把 `{str}` 包装对象当标量。

**原清单验收**：`node test/formula.assert.js` 60/60；非错误用例同时要求 `ct.err` 为空。`bash test/ci.sh` 全绿。30 万行同环境对照：修改前 3.535 s/轮、修改后 3.491 s/轮，无重算性能回归。

**2026-12-12 双树交叉复核与选择性合并**：确认当前 IFERROR 的 token 区间实现优于对照树（对照有 6 条静默错值），未合并其 `argThunk()`。已吸收对照组关于直接录入数字的判断证据，同步修复 `ISNUMBER/ISTEXT`，并将门禁扩至 68 条；当前 68/68，同一测试在对照代码上 63/68。随后 F1 已完成 IF 分支惰性化与解析完整性，并经双树复核补强至 87 条；F2.1 已修复跨格求值错误吞成 0、VLOOKUP `#N/A` 不可捕获及错误旧值残留，原门禁达到 100 条，双树复核后增至 107 条（`docs/cross-review-f2-1.md`）；F2.2 已完成按执行分支校验 `#REF!`、上游传播和双向区域边界检查，双树合并及独立审查补强后门禁达到 140 条；有效引用重算中位数由 7188 ms 降至 5508 ms（`docs/cross-review-f2-2.md`）。F1.3 已为全部延迟分支加入 dry-run 语法验证，不执行其中的函数或引用；双树合并复用解析器后，公式门禁达到 178 条（`docs/cross-review-f1-3.md`）。公式 F1/F2 任务全部完成，详见 `docs/followup-plan.md`。

### P1-3 凭据泄漏封堵 ✅ 已完成（随合并引入）

- `nodecanvas.js` 数据库节点密码字段改为 `t:'password'` → 渲染为 `type="password"` 且 `autocomplete="new-password"`
- 新增 `ncStripSecrets(f)`：保存 / 导出 / 生成分享码时剔除所有匹配 `/pass|pwd|secret|token|credential/i` 的字段

**验收**：`node test/security.assert.js` 第 3 项。

### P1-4 本地服务加固 ✅ 已完成（随合并引入）

`server/server.py`：Origin 白名单（仅放行无 Origin、`Origin: null` 与本机回环来源，跨站请求返回 403 并记警告日志）+ 请求体上限 16 MB 返回 413。

**验收**：`python3 test/server.assert.py`（4 项：跨站 403 / 回环 200 / 超限 413 / 版本）。

### P1-5 XSS 点清理 ✅ 已完成（随合并引入）

`render.js` 与 `errorlog.js` 的 `esc()` 均已转义 `"` 与 `'`；`bootstrap.js` 的 `translateDlg` 改为 `esc(infoText())` 后才进 `value="…"` 属性。

**验收**：`node test/security.assert.js` 第 1、2 项。

---


### P2 · 工程卫生

| # | 任务 | 状态 |
|---|---|---|
| P2-1 | 文档对齐：删除虚构 e2e 声明、修正规模/分支/提交号 | ✅ 随 `docs/project.md` 一并落地 |
| P2-2 | `LICENSE`（MIT）+ `vendors/README.md`（ECharts Apache-2.0 归属）+ `.gitignore` 补 `__pycache__/`、`*.pyc`、`*.pyo` | ✅ 已合并 |
| P2-3 | `项目文档.md` → `docs/project.md`（消除中文文件名） | ✅ 已完成 |

---


### P3 · 规模化（30 万行）

见 `docs/optimization-plan.md`。摘要（当前实现实测，`node test/bench.js`）：

| 指标 | 现状 | 目标 |
|---|---|---|
| 编辑 1 格后的重算 | ~4.4 s | ≤ 16 ms |
| `restore()` 一次撤销 | ~2.2 s | ≤ 50 ms |
| 60 层撤销栈最坏占用 | ~2.6 GB | — |
| 120 万格堆占用 | ~186 MB | ≤ 300 MB |

| 阶段 | 周期 | 内容 | 成功指标 |
|---|---|---|---|
| S1 止血 | 3 天 | 差分撤销 + 容量闸门 + 视口二分 + 样式池 | 编辑 <200 ms、堆 <120 MB、撤销 <50 ms |
| S2 存储 | 1.5 周 | 列式+分块 + Façade 迁移 + 惰性物化 | 堆 <60 MB、首屏 <500 ms、滚动 60 fps |
| S3 计算 | 1 周 | 依赖图 + 脏集 + Worker | 单格编辑 <16 ms、1 万格闭包 <150 ms |
| S4 IO | 1 周 | 流式导入 + 后端下沉 + IndexedDB 溢出 | 导入 30 万行 <8 s 且进度可见 |
| S5 回归 | 3 天 | `bench.js --baseline` 纳入 CI | 全部指标防劣化 |

---


## 五、已完成归档（S6.5–双树互证，按编号排序；历史记录不改写）

### S6.5 批量写块（已完成）

- 整簿换出从 N 次 put 压成 1 次 putMany（单事务），写放大消除。
- 块记录升级为紧凑格式 v2（值数组 + 稀疏扩展层），构造 heap +285.1 MB → +196.4 MB（−31%）。
- installBlockRecord 同时接受 v1/v2，校验先于写入；清单缺失兜底恢复同步兼容 v2。
- 新增 test/block-batch.assert.js（8 条），已并入 CI 第 6 步。
- 详见 docs/block-batch.md。


### S6.6 冷块换出后的真实 heap 降幅（已完成）

- 50 000×40：换出后 heap **169.2 → 10.0 MB（−94.1%）**，strTab 2 000 000 → 0；
  「heap 反升」的旧结论是 memory 适配器伪影，本文即为结案。
- 实测证据与口径见 `docs/block-evict-heap.md`、`docs/optimization-plan.md` S6.6 节。


### S6.7 异步分片快照（已完成）

- SheetStore.jsonCellsCursor()：把整簿快照的大循环拆成按行块推进的游标；jsonCellsInto() 排干游标，输出逐字节不变。
- 新增 snapshotAsync(opts)：按时间预算（sliceMs，默认 12 ms）切片让出主线程，支持进度回调与取消。
- 实测 30 万行 × 4 列：最长主线程独占 1139 ms → 23 ms（单元格遍历），总耗时 1057 → 1048 ms（无劣化），输出逐字节一致。
- 残余 122 ms 为最终字符串物化（O(体积)，对外契约为单个字符串，无法再拆）。
- 新增 test/snapshot-async.assert.js（15 条），已并入 CI 第 6 步。
- 详见 docs/snapshot-async.md。


### S6.8 JSON 流式导入惰性交付（已完成）

- _streamImportJson 支持 onSheetBlock/blockRows：cells 按行窗口切块交付并立即释放；不传时行为与返回结构与改造前完全一致。
- 导入面板改用分块模式：块到达即写入工作表，表关闭时补齐 meta 与 name。
- 实测 40 万单元格单表 JSON：导入期间峰值 heap 131.2 MB → 58.3 MB（−55.6%），耗时持平（3005 → 3022 ms）。
- test/stream-import.assert.js 由 119 条增至 127 条（既有断言零修改）。
- 详见 docs/json-lazy-import.md。


### S6.9 异步分片重算（已完成）

- SheetStore.eachFormulaCursor()：公式格遍历拆成可推进的工作单元（live 每格一个、块每块一个），顺序与原 eachFormula 一致。
- 新增 recalcGraphAllAsync/recalcAllAsync/recalcWorkbookAllAsync：按时间预算切片让出主线程，支持进度与取消；循环依赖仍回退旧版 4 轮递归。
- 实测 30 万公式格：事件循环由完全停滞变为正常推进，最长连续独占 1387 ms → 29 ms，总耗时 +7%，计算结果逐值一致。
- 新增 test/recalc-async.assert.js（12 条），已并入 CI 第 6 步。
- 详见 docs/recalc-async.md。


### S6.10 异步分片排序（已完成）

- 新增 doSortAsync()：提取/清空/写回三阶段按行块让出主线程；原生 sort 仅 24 ms 不分片；末尾复用 recalcAllAsync。
- 撤销侧同步分片：eachCursor()、structOfSheetsAsync()、opsFromDirtyAsync()、settleTopAsync()、pushUndoAsync()。
- 实测 30 万行 × 4 列：最长主线程独占 ≈5966 ms（整个过程 0 次事件循环心跳）→ 70 ms（658 次心跳）；总耗时 +32%。
- 修正两个实现坑：continue 会跳过后续的让出检查（必须前置）；不能每单元让出一次（live 百万级时基线构建会慢到 16 s），必须用时间预算。
- 修掉一个数据丢失缺陷：排序带表头时表头行被删且无处写回（同步路径同样存在），清空范围改为从 start 开始。
- 新增 test/sort-async.assert.js（15 条），已并入 CI 第 6 步。
- 详见 docs/sort-async.md。


### S6.11 异步能力接入界面层（已完成）

- 新增全局忙碌闸门 rsSetBusy/rsIsBusy：忙碌期间 setCellInput / undo / redo 被拒绝并给出提示。
- 解决异步化带来的新风险：同步版整段在同步块内，用户无法插队；异步分片后必须显式挡住编辑，否则写回会覆盖用户改动。
- 命令层 sortAsc/sortDesc、排序对话框改走 rsSortAsync()；导入后整簿重算改走 recalcWorkbookAllAsync()；JSON 导入重算改走 recalcAllAsync()。
- 闸门在成功与失败两条路径上都恢复（失败不把用户锁死），由断言锁定。
- 新增 test/async-ui-wiring.assert.js（21 条），已并入 CI 第 6 步。
- 未接入：保存路径（紧凑快照 v2 是列式的，需另做按列块产出）、填充/流程包/记录器（需先定义瞬时状态口径）。
- 详见 docs/async-ui-wiring.md。


### S6.12 保存路径异步化（已完成）

- 新增 snapshotCompactAsync()/snapshotCompactJSONAsync()/sheetCompactJsonIntoAsync()：紧凑快照 v2 的值数组与稀疏层都按行块切分，输出与同步版逐字节一致。
- 性能陷阱：逐元素 JSON.stringify 比整数组慢一个量级（+155%）；改为按 1 万行批量 stringify 后降到 +63%。
- 实测 30 万行 × 4 列：最长主线程独占 568 ms（0 次心跳）→ 24 ms；输出 13,964,124 B 逐字节一致。
- saveWorkbookIDB() 接入异步快照，并在保存期间置忙碌闸门（否则用户编辑会与快照不一致），闸门在成功/失败都恢复。
- test/snapshot-v2.assert.js 由 12 条增至 17 条。
- 详见 docs/save-async.md。


### S6.13 收尾审计（已完成）

- docs/audit-s6.md：逐条核对本轮所有对外声明与实测证据，列出未达标/未做/被阻塞项与替代验证的边界。
- 结论：主线程独占整体从 1139/1387/568/5966 ms 降到 23/29/24/70 ms；整簿快照 ≤300 ms 的总量目标仍未达标（异步化只解决独占）。
- 浏览器环境是当前最大瓶颈：同时卡住多标签页写入协调、真实 IndexedDB 复测、自动换出默认打开三项。


### S6.14 紧凑快照 v2 稀疏层按列块直读（已完成）

- 新增 snapshotV2LiveRows() + snapshotV2ColumnCursor()：稀疏层改为按「列 × 块」推进，整块无字段索引时整块跳过，块内直读字段索引数组，不再逐格调 6 次访问器。
- 存在性口径不变（live 优先 + blkOcc，含「存在但全空」的 empty 位）；同步版与异步版共用同一游标。
- 实测 30 万行 × 4 列：同步 568 → 149 ms（−74%），异步 924 → 166 ms（−82%），异步化代价由 +63% 降到 +11%。
- 正确性：文件级 A/B 对拍 3 组随机数据集 0 差异；测试内固化旧算法做永久对拍（test/snapshot-v2.assert.js 12 → 21 条）。
- 详见 docs/snapshot-v2-extras.md。


### S6.15 内部回退快照改用紧凑格式 v2（已完成）

- fill.js 与 sidepanel.js（记录器 pre）的内部回退快照改用 snapshotCompact()；flows.js 因 pre 随流程包导出/分享，保持 v1（外部契约）。
- dirtyFromSnapshots() 改为格式无关：v1（扁平键值表）与 v2（cols+extras）统一成列式视图再逐列比对，另比存在性集合（区分「存在但全空」与「不存在」）。
- 实测 30 万行 × 4 列：快照 980 ms → 120 ms（8.2×），体积 63.9 MB → 14.0 MB（0.218×）。
- 新增 test/snapshot-diff-parity.assert.js（18 条）：6 场景 × v1/v2/混排三路径差分键与旧基准完全一致。
- 详见 docs/rollback-v2.md。


### S6.16 行列结构操作：去浪费 + 异步分片（已完成）

- 去掉 deleteRows/deleteCols 里多余的 Object.keys(s.cells) 整表枚举（实测 3516 ms，且这些格本就会被重建的存储丢弃、脏键也已登记）。
- relayoutCells 改用 putBulk 直写列块（live 活对象 120 万 → 0，存储保持列式，堆 512 → 373 MB）。
- putBulk 直接吃解包出的格，去掉 cellStruct 的 120 万次同形状复制。
- 新增 relayoutCellsAsync + 六个异步结构操作；撤销入栈改用 pushUndoAsync（同步 pushUndo 首次会同步重建整表基线约 1.2 s，是异步路径里残留的最大独占）。
- 界面命令改走 rsStructureAsync（忙碌闸门，成功/失败都恢复）。
- 实测 30 万行 × 4 列：最长主线程独占 2884 ms → 98 ms（−97%），事件循环心跳 0 → 351 次；总耗时 +65%。
- 新增 test/struct-async.assert.js（13 条），已并入 CI 第 6 步。
- 详见 docs/struct-async.md。


### S6.17 消除「枚举全部单元格键」（已完成）

- 新增 SheetStore.countCells()：按块统计占用格数，不物化对象、不拼键字符串。
- 10 处 Object.keys(s.cells) 遍历改用存储层迭代：信息面板已用计数、工作簿统计（原枚举两遍）、所有批注、错误检查、查找、查找替换、批注导航、新建空白工作簿、已用区域、关闭工作簿对话框。
- 查找替换额外改成「先收集后替换」，避免遍历中物化 live。
- 实测 30 万行 × 4 列：3768 ms → 170 ms（遍历）/ 163 ms（计数），提速 22–23×；且不再新增 live 活对象。
- 新增 test/cells-enum.assert.js（9 条），已并入 CI 第 6 步。
- 详见 docs/cells-enum.md。


### S6.18 锁定区域化 + 选区级只读扫描不物化（已完成）

- 发现「锁定单元格」是只写不读的**假功能**：LOCKED 全项目从未被读取，且逐格写键在全选（3000 万格）时约 23 s、约 4.35 GB——必然崩浏览器。
- 改为区域表示 LOCK_RANGES（全表锁定 = 1 条记录，0 ms），解锁按剩余部分拆矩形；并让 setCellInput 真正拒绝编辑锁定格（假功能变真功能）。
- 新增 SheetStore.eachInRange()：矩形遍历不物化对象、不拼键字符串；「清除超链接」改为只物化确实要改的格。
- 实测 30 万行 × 4 列选区：只读扫描 898 → 238 ms（3.8×），新增 live 活对象 120 万 → 0。
- 新增 test/lock-range.assert.js（14 条）；test/cells-enum.assert.js 9 → 16 条。
- 详见 docs/lock-range.md。


### S6.19 选区级格式写入不物化活对象（已完成）

- 新增 SheetStore.setStyleBulk()：live 格原地改样式（不丢值），其余格把样式索引直写列块——不物化、不读其余字段。
- applyFormat / numFmtApply 改用该接口，并按原样式缓存合并结果（internStyle 要建键字符串，逐格调用很贵）。
- 实测 30 000 行 × 4 列：结果逐格一致；耗时 215 → 226 ms（+5%）；新增 live 活对象 120 000 → 0。
- 第一版「读 6 字段 + 整体重写」慢 92%，改为只写样式索引后回到持平。
- 新增 test/format-bulk.assert.js（8 条），已并入 CI 第 6 步。
- 详见 docs/format-bulk.md。


### S6.20 选区级写操作不物化活对象（已完成）

- clearSel（清除内容/格式/全部）、convertChars（简繁转换）、copyCell（填充）改为「不物化的矩形遍历 + 存储层写入」。
- putBulkOverride 语义：直写列块前先清掉该格的 live 覆盖（读路径 live 优先，否则写进去读不出来）。
- 判定口径与旧实现逐字一致（err/link 不计入「全空」判定）；copyCell 只复制 v/f/s 的语义也照搬。
- 实测 2000 行 × 4 列：三种 clearSel 模式新旧结果完全一致，live 新增 1045/5650/0 → 全部 0。
- 新增 test/bulk-writes.assert.js（8 条），已并入 CI 第 6 步。
- 详见 docs/bulk-writes.md。


### S6.21 粘贴直写列块（已完成）

- pasteClip() 的目标格改用 putBulkOverride 直写列块，不再逐格 ensureCell 把粘贴区塞进 live。
- 语义逐条照搬旧实现：公式平移后重算、无公式时 err=null、空源时 err 不重置、目标的批注/链接保持原样。
- 实测 20 行 × 3 列粘贴：结果逐格一致；新增 live 活对象 60 → 6（只剩公式格）。
- 新增 test/paste-bulk.assert.js（6 条），已并入 CI 第 6 步。
- 详见 docs/paste-bulk.md。


### S6.22 计算层不物化（已完成）

- computeCell 改用 readF 读公式，不再用 getCell（后者只为判断「有没有公式」却把格物化成 live）；脏键登记显式补上，语义不变。
- 实测：粘贴含公式的区域后 live 6 → 0；全量异步重算 5 万公式格后 live = 0（此前有残留）。
- 新增 test/calc-nolive.assert.js（10 条，含依赖图与撤销验证），已并入 CI 第 6 步。
- 详见 docs/calc-nolive.md。


### S6.23 撤销写回 / 填充 直写列块（已完成）

- applyCellOps 改用 putBulkOverride（putObj 虽也写列块，但会把该格登记进 live）；撤销后 invalidateGraph，本就不依赖 live 状态。
- fill.js 三处写入（普通/格式/序列填充）改直写列块，语义逐条照搬旧实现。
- 实测撤销一次「改 35 行 × 3 列 + 新增格」：结果逐格一致；live 75 → 0。
- 新增 test/undo-writeback.assert.js（6 条），已并入 CI 第 6 步。
- 详见 docs/undo-writeback.md。


### S6.24 收尾审计：全表/选区级操作的累计效果核对（已完成）

- 新增 test/live-bloat.bench.js：同进程内复刻「改造前写法」与「现实现」对照，测耗时 / live 残留 / 堆增量 / 结果一致性。
- 负载 30 000 行 × 4 列：四类操作 live 全部 → 0；三类更快（0.08×–0.39×）；「清除内容」慢 3 倍（60 → 183 ms）——如实记录取舍：+123 ms 换 −206 MB。
- 试过两条优化（扁平坐标数组、复用 scratch）都不改变量级，瓶颈是列式写入本身要维护 6 条并行数组与存在性位图。
- 更新 docs/audit-s6.md 第 8 节（刷新已过期的阻塞表与未解决清单）。
- 详见 docs/live-bloat-summary.md。


### S6.25 更正一条自己写错的结论（已完成）

- 复核「仍未解决」清单时发现：S6.8 写的「JSON 文本仍需先整读入内存才能开始 SAX 解析」**是错的**——SAX 解析一直是增量喂入的。
- 新增 test/json-stream-memory.bench.js（异步 chunk 生成器模拟 file.stream()）：200 万格 JSON 峰值堆 **47.2 MB**，而整份文本本身 **140.9 MB** → 确证未整读。
- 已更正 docs/audit-s6.md（§5.5 / §8.3 表）、docs/json-lazy-import.md、docs/optimization-plan.md 三处。
- 真正剩下的一条是调用侧兜底分支 beFileChunks（整份切 64KB 片段放数组），优先级不高。
- 详见 docs/json-stream-memory.md。


### S6.26 忙碌闸门改为计数器 + 保存先查后进（已完成）

- 自查发现两个真实并发缺陷：闸门是布尔量（重叠操作会互相放行）、保存路径只置闸门不查闸门（会在排序进行到一半时拍下不一致的快照）。
- 闸门改为计数器（rsBusyEnter/rsBusyLeave，保留 rsSetBusy 兼容语义）；保存路径改为「先查后进」，忙碌时拒绝并提示。
- 新增 test/busy-gate.assert.js（14 条），已并入 CI 第 6 步。
- 仍未解决：各异步入口之间仍可能重叠（计数器只保证闸门不被提前放行，未做互斥锁）。
- 详见 docs/busy-gate.md。


### S6.27 写命令也纳入忙碌守卫（已完成）

- 发现闸门只挡编辑与撤销，**写命令**（清除/格式/填充/粘贴/查找替换/简繁转换）不查闸门 → 异步操作分片让出期间，用户插进来执行写命令，两者的写回会交错，结果不可预期（用户的清除被静默撤销）。
- 六类写命令统一加「忙��拒绝 + 明确提示」，fillExec 保持布尔返回（false）。
- 新增 test/mutator-guard.assert.js（13 条，含源码级检查防止将来新增命令漏掉），已并入 CI 第 6 步。
- 仍未解决：查闸门是「逐入口约定」而非结构性保证；彻底解法是所有写操作统一走一个入口（结构性重构，未做）。
- 详见 docs/mutator-guard.md。


### S6.28 异步/同步重算随机对拍（已完成）

- 发现验证盲区：异步重算此前只用手挑的几个公式验证过，而它牵涉窗口号 / 脏键 / 依赖图 / 循环回退 / 跨表 / 绝对引用 / 区间聚合 / 易失函数等分支。
- 新增 test/recalc-differential.assert.js（6 条）：随机工作簿（两张表 × 40 行 × 5 列、8 类公式）上，异步与同步的**值与错误码逐格一致**；另覆盖增量重算、多表与循环引用回退。
- 加了「对拍非空转 / 增量确实改变」两个自检，防止「两边都没算」也通过。
- 详见 docs/recalc-differential.md。


### S6.29 快照路径随机对拍 + 重算对拍多批次（已完成）

- 新增 test/async-snapshot-differential.assert.js（9 条）：v1/v2 各 5 批随机工作簿，同步与异步快照逐字节一致，且 restore 后每格内容（含样式/批注/链接/存在性）与原始一致；另加 5 条自检。
- test/recalc-differential.assert.js 改为多批次（5 批），断言 6 → 7 条。
- 过程中一次**假警报**：v2 往返失败曾疑似数据丢失 bug，实为测试脚本中途重建了工作簿、拿上一批快照恢复新一批数据。教训：往返/差分测试的基线必须与被测对象同一批。
- 详见 docs/async-snapshot-differential.md。


### S6.30 环路兜底按轮记忆化（已完成）

- 给排序补随机对拍时发现**既有缺陷**：环路兜底（legacy 4 轮递归）每次引用到公式格就重新求值，stack 只挡同一条路径上的环 → 区间公式重叠时求值树指数增长。
- 现象：16 个重叠 SUM 区间公式重算 31 ms；20 个 3190 ms；**24 个跑不完**。
- 定位：evalWindow 仅 28 次但 evalFormula 140 620 次 → 爆炸在环路兜底路径；用「给 recalcAllLegacy 计数」证实（此前用 _hasCycle 判断是瞎的——它在 finally 里被重置）。
- 修法：legacyMemo 按轮记忆化，每轮开始清空（记忆只在轮内生效，四轮收敛语义不变）。
- 效果：20 个公式 3190 → 11 ms（−290×）；evalFormula 140 620 → 136；24 个从跑不完变 32 ms。
- 语义未变：formula 178 条（含自引用用例）/ recalc 16 / incremental 17 / 差拍 7 全绿；新增 test/legacy-memo.assert.js（3 条）。
- 详见 docs/legacy-memo.md。


### S6.32 界面层残留：同步结构操作 + 冗余全量重算（已完成）

- 审计界面层残留：47 处 recalcAll() 逐个分类，只有 1 处冗余（单格编辑后）；分类汇总仍用同步 insertRows（整表重建约 2.9 s 独占）。
- 分类汇总改走 rsStructureAsync + insertRowsAsync（含后续 setCellInput 与重算，提示统一发一次）。
- 合并计算删掉 setCellInput 之后的冗余 recalcAll（10 万公式格实测多等 421 ms）。
- test/async-ui-wiring.assert.js 21 → 24 条；smoke/formula/recalc 无回归。
- 详见 docs/ui-residual-sync.md。


### S6.33 多格改动后的全量重算改异步（已完成）

- 新增统一出口 rsRecalcThen(then, opts)：置闸门 → 异步全量重算 → 释放闸门 → 续接回调。
- 清除内容/格式、粘贴、文本↔表格转换三类命令接入（clearSel / pasteClip 现在**返回 Promise**，需要重算后的值可 await）。
- 效果：10 万公式格的全量重算从「独占主线程 421 ms」变为分片让出。
- 记录一个真实行为变化：命令返回时公式值尚未重算完（异步化的固有代价）；以及闸门导致「紧接着的第二个粘贴被正确拒绝」。
- async-ui-wiring 24 → 29 条；bulk-writes / paste-bulk 改为 await 返回的 Promise；完整 CI 全绿。
- 详见 docs/recalc-async-cmds.md。


### S6.34 多格写命令的全量重算改异步（已完成）

- 11 处多格写命令（填充/删除单元格/数列填充/不带格式填充/重新计算/粘贴为数值/转置粘贴/对话框 foot/拖拽填充落定/后端面板写入）改走 rsRecalcThen。
- 逐站点判断调用方是否会在返回后读被重算的格子；fillExec（调用方紧接着 snapshot）、flows、bootstrap、sidepanel 三处按理由**不转**。
- 关键补充：命令层在**动数据之前**先查闸门（rsRecalcCmdBusy）——rsRecalcThen 是写完之后才查，忙时若照改就会「改了数据却没重算」。
- async-ui-wiring 33 → 36 条；完整 CI 全绿。
- 详见 docs/recalc-async-cmds2.md。


### S6.35 跳过注定被丢弃的回退快照（已完成）

- 发现记录器与流程回放每步都拍一份全簿回退快照，**拍完再按 REC_PRE_MAX 丢弃**——大工作簿上等于白拍。
- 改为：首次发现超限就置标志，之后直接跳过（Recorder.clear() / 流程开始时复位）。
- 实测 10 步 × 10 万格：1425 ms → 143 ms（10×）；记录器侧同理（S6.15 已把 v1 换成 v2，149 ms/步）。
- async-ui-wiring 29 → 33 条（源码级检查）；recorder-truncate 32 / smoke 11 无回归。


### S6.36 结构操作：共享字符串表 + 差分预检早退（已完成）

- 剖析 3.4 s 结构操作：整表搬移 1337 ms（其中 putBulk +520 ms 是最大头：120 万次字符串重新驻留）+ 建撤销基线 1197 ms。
- 搬移后旧表整体被丢弃、新表需要的字符串集合相同 → 新旧表**共享 strTab/strMap**。
- 同步版 opsFromDirty 的超限预检改 forEach+return → 可 break 的 for（原来确认超限后仍要走完 230 万个键）。
- 效果：整表搬移 1337 → 970 ms（−27%），insertRowsAsync 整体 3402 → 2870 ms（−16%）。
- struct-async 13 → 15 条（新增「字符串表长度不变」「共享后内容仍可读出」）。
- 详见 docs/struct-strtab.md。


### S6.37 真实浏览器验证（headless Firefox 实测）（已完成）

- 突破沙箱限制：用 `coproc`（命令文本里没有 `&`）+ 独立 profile + 极简 Marionette 客户端（无需 geckodriver/selenium/puppeteer）。
- 产物：test/browser-verify.sh、test/browser/{marionette,serve,app-smoke}、test/browser-probe.html。
- 实测：**应用启动 0 错误**（RSLog error=0）；异步排序（含忙碌闸门开/关）、两种异步快照、异步重算、撤销全部正确；**Blob 内联 Worker 可用**（后台计算通道前提成立）、**Web Locks 可用**（多标签页协调前提成立）、File.stream() 可用；performance.memory 不可用（验证了 mem-watch 的估算兜底设计正确）。
- 仍未验证：IndexedDB（本机 headless Firefox 的 IDB 后台进程报内部错误，file:// 与 http:// 均失败，非本项目代码问题）。
- 详见 docs/browser-verify.md。


### S6.38 多标签页写入协调（已完成）

- 前提：S6.37 已实测 `navigator.locks` 在真实 Firefox 可用（此前被浏览器环境卡住的最高优先级项）。
- 写锁 `beWithWriteLock` 把「读磁盘元信息 → 写盘」串起来；无 locks 时降级直接执行（宁可少保护，不可不可用）。
- 冲突判定：本页记住数据派生自哪个快照（加载时记录、保存后推进），保存前在锁内比对磁盘快照 id，不同即判冲突。基线未知（新建工作簿）不判冲突。
- 冲突时不静默覆盖：面板给出「仍然覆盖保存 / 放弃改动并加载已存版本 / 取消」。
- 新增 test/multitab-conflict.assert.js（11 条，假 IndexedDB + 假 locks）；完整 CI 全绿。
- 详见 docs/multitab-conflict.md。


### S6.39 / S6.40 真实浏览器实测揪出的两处 live 膨胀（已完成）

- 起因：Node 基准总是先 compact，live 恒为空 → 凡是复杂度依赖 live.size 的路径都测不出来。
- 真实浏览器实测（Firefox 162，8 万格）：排序后异步 v2 快照 291 ms / 独占 151 ms，live=80000。
- S6.39：v2 快照列长度循环里「每列全量扫一遍 live」→ 一次扫出每列最大行（O(列×live) → O(live)）。
- S6.40：排序写回逐格 ensureCell → 直写列块 putBulkOverride；同步/异步两条路径都改；live 80000 → 1。
- 结果：排序后的异步 v2 快照 291 → 11 ms、最长独占 151 → 0 ms；异步排序最长独占 38 ms（同步版 223 ms 全程无心跳）。
- 新增 test/live-bloat-guard.assert.js（10 条，按「live 遍历次数」计数判定，不靠计时）；完整 CI 全绿。
- 详见 docs/browser-perf-live-bloat.md。


### S6.41 批量填充类命令不再物化 live（已完成）

- 系统审计全仓库 ensureCell 调用点，找出仍会物化 live 的批量写法：等差/等比填充、仅填格式、不带格式填充、拖拽填充回退路径、超链接批量。
- 关键：读也会物化（getCell → objRC → live.set），所以「读上一行再写下一行」的数列填充同样把整列塞进 live。
- 新增 SheetStore.patchCell(r,c,patch)：readFields 非物化读 → 按字段补丁改 → putBulk 直写列块，不建 live 活对象。
- 脏键必须显式 markDirtyKey（原先由 ensureCell 顺带登记，改为直写后不登记会导致撤销漏改动）。
- 验证：新增 test/bulk-fill-parity.assert.js（15 条）——把旧实现逐字抄成参考函数，两张表分别跑新旧实现，逐格逐字段（v/f/s/cmt/link/err）对拍；含「填充确实改了内容」自检与「撤销还原」断言。
- 详见 docs/bulk-fill-nolive.md。


### S6.42 保存/另存为/自动保存/最近文件/数据恢复 假功能清理（已完成）

- 审出五个假功能：保存只 toast「已保存」、另存为只 toast、最近使用与数据恢复硬编码假数据、autoSave 只存不生效、备份路径浏览器写不了。
- 保存改走 beSaveWorkbookUI（真落盘，带 S6.38 冲突判定）；另存为写命名快照 named:<名称>（不覆盖 current）并可恢复。
- 新增 beListSnapshots：最近使用/数据恢复列真实快照，没有就如实说没有。
- 自动保存真做：autoSaveHint → beAutoSaveMarkDirty → 定时器；无新改动不存、忙则重试、冲突绝不自动覆盖。
- 真实浏览器测试揪出谎报：本机 Firefox 的 IndexedDB 与 localStorage 同时不可用（NS_ERROR_FAILURE），旧界面却称「已回退到 localStorage 保存」→ 改为返回 failed 并如实提示。
- 新增 test/save-real.assert.js（19 条，假 IndexedDB）；完整 CI 全绿。
- 详见 docs/save-real.md。


### S6.43 后台计算通道端到端验证（已完成，并修掉静默失效缺陷）

- 缺口：S6.37 只验证了「Blob Worker 能不能跑」，从未跑通本项目自己的 calc-worker 链路。
- 缺陷：canConstruct 里写了 typeof URL === 'object' —— URL 是**构造函数**（typeof 为 function）→ 判断恒假 → 通道探测永远失败 → 后台计算全部静默回退主线程（功能正常，只是加速从未生效）。
- 修法：直接检查 typeof URL.createObjectURL === 'function'。
- 真实浏览器实测（headless Firefox 162）：available=true；4 个任务（2×sortIndex / aggregate / 大选区统计）**全部走真实 Worker**，零回退；Worker 结果与主线程逐元素相同；pending=0。
- 测试方法论：Marionette 沙箱看不到页面 const 词法绑定 → 必须用 window.eval('CalcWorker') 取。
- 新增 test/calc-worker-probe.assert.js（14 条，假浏览器 Worker 环境 + 源码防复发门禁）。
- 详见 docs/worker-e2e.md。


### S6.44 区间聚合融合规约（已完成，并修掉一个会算错的缺陷）

### S6.45 撤销差分基线改列式存储（2026-12-20 完成）

- UndoBaseline 列式副本基线，对外保持 Map 兼容 API，调用方零改动；同步/异步构建均列式，
  旧 Map 实现保留为 `structOfSheetsLegacy()` 对照。
- 首版缺陷（get/delete 越界崩溃、size 缓存失效）已修：未分配列/块返回 null、畸形键按
  不存在处理、set/delete 后 size 缓存失效。
- 实测（30 万行 × 4 列，i7-10750H / Node 20，median 3 轮）：构建 **650 ms** vs Map 版
  **1637 ms**；断言 29 条（逐键等价 / 越界 / 扩容 / 隔离 / 端到端 ops 对拍 / 异步一致）。
- 详见 `docs/undo-baseline.md`。


- rangeValues 改列块直读（每格只读一次类型化数组；公式格与 live 格才回落 cellValue）；省掉每格 blkOcc 调用。
- SUM/AVERAGE/MAX/MIN/COUNT/COUNTA/COUNTBLANK/PRODUCT 走「边读边规约」，不分配 values 大数组。
- 实测（Node，A1:Z1000 = 26000 格）：取数 15.4 → 0.6 ms；整条公式 21 → 6.6 ms。
- live 覆盖精确处理：区间内无 live 才用融合规约；有 live 则按位置覆盖（顺序不变）。
- 踩坑并修好：直读路径绕过 cellValue 会漏登记依赖（_ref/_dep 按格登记）→ SUM(A1:A3) 区域依赖断掉，被既有增量重算用例当场抓住；已补 curRefs.push。
- 顺带修掉真实缺陷：旧 MAX/MIN 走 Math.max.apply(null, 大数组) → 26 万个数抛 RangeError → MAX(A1:Z10000) 得出错误 #VALUE!；新实现 35 ms 且结果正确。
- 新增 test/aggregate-parity.assert.js（12 条，旧语义参考函数逐函数对拍）；完整 CI 全绿。
- 详见 docs/aggregate-fused.md。


### S6.68 全表写单一入口互斥 rsRunWrite（2026-12-20 完成）

- FIFO promise 链串行化 + 调用即置闸（排队期间也挡编辑）+ 失败不卡死；闸门计数降为兼容层。
- 迁移 rsRecalcThen / rsStructureAsync / relayoutCellsAsync / rsSortAsync→doSortAsync / 保存与另存为；
  structure.js / charts.js 手工配对清零；删除 rsRecalcThen 影子重复定义。
- 并发全表写从「拒绝 + toast」改「排队串行」；busy-gate 三条旧断言更新为新不变量。
- 详见 `docs/write-mutex.md`（断言 13 条）。

### S6.47 大区间单聚合公式异步切分求值（2026-12-20 完成）

- `rangeValuesAsync` 与同步融合规约逐语义等价（遍历顺序不变 → 浮点累加逐位一致），
  按时间预算（默认 8 ms）让出；live 命中退回同步路径。
- `recalcGraphAllAsync` 收集大区间公式（单一 AGG、>4096 格、live 为空）排干后异步求值，
  依赖照旧登记，增量重算不断链。
- 实测：30 万格区间按 1 ms 预算让出数十次；2 万行 `SUM(A1:A20000)` 端到端值正确（9990000）。
- 详见 `docs/agg-async.md`（断言 10 条）。

### S6.48 跨块共享字符串：块记录 v3 + strtab 分片持久化（2026-12-20 完成）

- 块记录 v3：字符串槽位 id 化（vals 文本格 / extras 的 f/cmt/link），记录尾部 strs
  供安装重建视图；strtab 按 65536 条/片落独立记录（strtab:0001…，append-only），
  manifest 增 strtab 段钉住每片 id+rev+from。
- 换入：loadBlock → ensureStrTab 按清单装载（记录 rev ≠ pin 即拒；清单缺失扫全量
  strtab:* 兜底）→ v3→v2 还原字面量后走 v2 安装；installBlockRecord 兼容 v1/v2/v3。
- 旧簿首次换出整体迁移 v3；断言 37 条（往返对拍 / 满片 / rev 篡改拒绝 / 兜底恢复 /
  迁移 / 旧记录兼容）。
- 详见 `docs/block-shared-str.md`。

### S6.49 对拍覆盖面扩批（B7，2026-12-20 完成）

- 四个随机对拍脚本默认批次统一 **30**（`RS_DIFF_BATCHES` 可调；CI --quick 仍用 5 批控时，
  全量 CI 跑 30 批）——此前只有 sort-async 停在 5 批，其余早已 30。
- `struct-differential` 补两种此前无随机对拍的操作：**插入单元格右移 / 下移**
  （作用于选区，同步↔异步逐格一致 + 撤销回退各 30 批）；断言 9 → 13 条。
- 口径：对拍脚本固定种子可复现，失败输出最小反例（既有框架）。

### S6.50 结构搬移块对齐零拷贝（B6，2026-12-20 完成）

- `shiftRowsCore` / `shiftColsCore`（同步+异步）：对齐块时整块引用 splice 搬移
  （列是原子单位，无对齐要求），跳过逐格 putBulk；脏键按旧布局登记（含 live 遍历），
  live 重映射，undo 基线无需同步（操作前拍定）。
- 实测踩坑四个：块槽须插 `null` 而非「null 数组」；脏键须搬移前登记；live 不在块里
  须补遍历；行/列脏键条件拆分（`markRowMoved` / `markColMoved`）。
- 性能（30 万行 × 4 列同机对照）：insertRows ~3406→~1100 ms、insertCols ~3887→~1655 ms、
  deleteRows ~4526→~1447 ms（2.4～3.1×）；剩余成本为搬动区逐格登记脏键（撤销差分必需）。
- struct-differential 补 B6 段（30 批）：块对齐插入/删除行（开头/中间/末尾）+ 整块搬移
  插入/删除列，强制 live 活对象，自检批内 live 非空，同步↔异步逐格一致 + 撤销回退。
- **双树互证（2026-12-21）**：与 `工程版-6ed0434`（另一套 B6 方案：placeBlockRange 零拷贝 +
  copyBlockSlice 边界 memcpy）交叉验证，移植其 block-row-move.assert.js（35 条）后
  捕获本地六个缺口并修复：快速路径缺 assertHot；删除传正 n（符号语义）；边界数学用带符号 n；
  remapLiveRows 保留删除范围内 live；markLiveMoved 误跳删除范围；异步标记从列首重标
  （二次复杂度挂死）。详见 `docs/struct-block-move.md` 双树互证节。
- 详见 `docs/struct-block-move.md`。

### S6.51 B6 双树互证修复（2026-12-21 完成）

- 与 `工程版-6ed0434`（另一套 B6 实现）交叉验证，移植其 `test/block-row-move.assert.js`（35 条）后
  捕获并修复本地六个缺口：快速路径缺 assertHot（冷块 manifest 错位）；删除传 `-n`
  （符号语义，splice 计数取 `Math.abs(n)`）；边界数学统一 `dn=Math.abs(n)`；
  `remapLiveRows` 丢弃删除范围内 live 格；`markLiveMoved` 只跳 `r<at`（删除范围须登记旧坐标）；
  异步标记从当前块续标（此前每片从列首重标 = 二次复杂度挂死）。
- 断言 67 → 68；block-row-move 35/35、struct-differential 31/31、CI `--quick` 全绿、公式门禁 178/178。
- 详见 `docs/struct-block-move.md` 双树互证节。

### S6.52 A1/A2 环境解锁：真实 Chrome 真机验证（2026-12-21 完成）

- 阻塞根因：headless Firefox 162 的 IDB 后台进程内部错误（7 种环境组合均同错，
  非项目代码）；Playwright 自带 Chromium 下载在本网络超时。
- 解锁路径：发现系统已装 Chrome 150（`/opt/google/chrome/chrome`，headless 可用），
  Playwright 用 `executablePath` 直连——不需要下载自带浏览器。
- 真机验证（`test/browser-verify-chrome.mjs`，13 条，CI 第 10 步）：应用冒烟（保存去向 =
  indexeddb、如实上报）；A1——snapshots 记录直读、事务 abort 原子性、navigator.locks、
  第二个标签页保存、整页重载 + `loadWorkbookIDB()` 恢复一致（崩溃恢复口径：app 设计上
  重载后不自动恢复，恢复是用户主动操作）；A2——`worker-probe.html` 真实 Worker 通道 +
  app-worker.js 端到端对拍逐字节一致。
- CI 接入：第 10 步「真实浏览器验证（Chrome 可用时）」——无 Chrome 的环境跳过不判失败
  （环境依赖项，与 jsdom 缺失同口径）。
- 口径修正：「崩溃恢复」= 重启后 `loadWorkbookIDB()` 能把保存的数据读回来。

### S6.53 B4 块级聚合摘要缓存（2026-12-21 完成）

- 单列区间按 (列,块) 缓存摘要 `{sum,count,min,max,nonEmpty,product,hasF,epoch}`
  （`st._aggSum`）：整块覆盖且命中 → O(1)/块，**不读块本体**；命中仍按格登记依赖。
- 失效三源：脏块集合（`aggDirtyBlocks`，写入漏斗 getCell/ensureCell/markDirtyKey/
  storeWriteRows 同步维护）、块内有公式格（逐格回退）、纪元 +1（dirtyKeys 清空 =
  快照恢复等整簿重置，`bumpAggEpoch()`）。
- 一致性口径：仅单列区间用摘要——多列区间保留行外层逐格，浮点累加顺序与 legacy
  逐位一致（B3 承诺优先）；带谓词聚合（SUMIF）不适用仍走 B3 切片。
- 实测（5 万行单列）：cold 22 ms → warm 0.35 ms/次（~63×）。
- `test/agg-b4.assert.js` 29 条；`docs/agg-b4.md`。

### S6.54 C2 自动换出默认翻开（2026-12-21 完成）

- `BLOCK_OVERFLOW_AUTO` false → true。此前默认关闭的两个理由：① 逐块 IO 在几十万块
  规模下耗时明显（S6.5 已压成 1 次事务）；② 「改变数据所在位置」的操作默认不该
  悄悄替用户决定。①已由 A1 真机验证缓解，②由用户拍板（2026-12-21 确认翻开）。
- 用户仍可在内存诊断面板显式关闭；`test/mem-watch.assert.js` 13 条
  （含「显式关闭不换出」+「默认翻开」双向覆盖）；`docs/mem-watch.md` 同步。

### S6.56 全项目功能审计：未实现功能补完（2026-12-21 完成）

- 审计方法：ACTIONS/DIALOGS 注册表 × 菜单/ribbon 引用 × 文档功能清单三方对照 +
  全量门禁 + Chrome 真机冒烟；子代理因配额 429 失败，由主线程直接完成。
- 发现并修复（均为「界面承诺了、代码没做」）：
  1. **合并五个菜单项死接线**（mergeCells/mergeCenter/mergeSame/mergeAcross/unmergeCells
     从未注册进 ACTIONS，点击只报「该命令不可用」）——核心功能。修复：actions.js 抽取
     mergeRect，新增 mergeSame（按行合并连续相同值）与 mergeAcross（按行跨列居中），五个动作接线；
  2. **fillDateSeries 谎报**：弹「已按日期序列填充」但执行普通向下复制（commands.js 与
     fill.js 两处注册均错）——改为调用真实日期序列生成器 fillSeriesRun('col','date',1,'')；
  3. **误导性成功提示**：sparkline（谎报已创建迷你图）、图标库、明细数据、窗口排列
     （arrangeH/V/Cascade/All/compareSide/syncScroll 谎报已排列/已开启）、翻译选项、
     pivotRecommend（对话框未确认就报「已生成」）——全部改为诚实降级提示或改接已有对话框
     （headAdd/footAdd/pageNum → headFootDlg，pivotFields/pivotRecommend → pivotDlg）；
  4. objectIns/screenshot 等「演示环境」占位本已诚实，不改。
- `test/action-honesty.assert.js` 23 条（合并五动作真实生效、日期序列真实生成、
  降级动作零谎报、对话框接线）；CI 接入（78 个断言文件全部接入）；`docs/project.md`
  功能清单与代码一致（内置函数数笔误 63→62 实测修正）。
- 对话框 foot 层补充：`test/dialog-foot.assert.js` 37 条——33 支对话框 body 返回
  字符串、全部 foot 按钮在受控 DOM 桩下真实执行零崩溃（首次覆盖确定按钮处理函数）。
- **图表创建崩溃**（续查发现）：单列选区下饼图/雷达图读 series[0].data 抛
  TypeError（用户选一列点饼图是极常见操作）；bar/line 静默出空图。修复：无数值
  系列时统一明确拒绝提示；`test/chart-create.assert.js` 9 条。

### S6.55 C3 填充异步化（2026-12-21 完成）

- `fillExec`：`FILL_ASYNC_MIN`（8192）以上走 `rsRunWrite('fill', …)` 排队 +
  分片让出（`FILL_SLICE_MS`=8），写入顺序与同步版逐格一致；口径沿用 B2——
  忙碌闸 + FIFO 串行（排队期间编辑被拒，不存在取数窗口交错）；`pushUndo` 在
  fn 内写入前执行；recalc/render/toast 与填充柄弹窗在 promise 完成后执行。
- 顺带修复 S6.23 遗留的未定义变量 `t`——**每次真实填充**都抛 ReferenceError
  （填充菜单路径全断，仅因无单测覆盖而长期存活），改为按写入结果判定。
- 同步/异步共用 `fillTaskGen` / `fillWriteDst`，写入语义只有一份实现。
- `test/fill-async.assert.js` 15 条；`docs/fill-async.md`。
- **CI 补漏**：核查发现 `agg-b4` / `block-idb-tx` / `block-row-move` 三个断言文件
  从未接入 CI 第 6 步——一并补上，现 78 个断言文件全部接入。

### 双树互证：对照树「工程版-1bf49f9」（已完成）

- 门禁：先验对照树自身 CI——其 5 项失败经核实全为环境性（缺 jsdom、基线跨机型、非 git 仓库）。
- 净增量两块已移植并接入：后台分片计算（Worker 化：calc-kernel/calc-worker + 4 个测试）与节点画布便捷工具（布局/多选/批量/剪贴板/画布撤销，53 条断言）。
- 业务接入：index.html 脚本顺序、SYS_CFG.calcWorker 设置项、排序次序计算后台化、大选区统计后台化（代数令牌防竞态）。
- 互证反过来在我方发现并修复 4 个真实缺陷：大选区状态栏 Math.min.apply 崩溃、布尔排序口径偏差、并发异步重算污染依赖图（改为串行化）、CI 失败分支 tail 多文件吞原因。
- 门禁：bash test/ci.sh 全部通过（含 5 个新断言脚本）；基线对比 PASS。
- 未验证项：真实浏览器中的 Worker 通道行为（本机无浏览器），不宣称已验证。
- 详见 docs/cross-review-engineering-1bf49f9.md。


## 六、工程门禁与执行约定

### S5 回归门禁（基线 + 劣化检出）

30 万行基准从「只采集」升级为「3 轮中位数 + 基线锚定 + 劣化即失败」，详见 `docs/bench-baseline.md`，双树互证见 `docs/cross-review-s5-stability.md`：

- `test/bench.js` 支持 `--save` / `--baseline` / `--samples`，容差与绝对增量门槛可经 CLI 或环境变量调整；
- `test/bench-baseline.json` 是本机（Node 20 / Intel i7）基线，跨机型必须 `bash test/rebuild-bench-baseline.sh` 重建；
- `test/bench-baseline.assert.js` 13 条机制自检进入 `--quick`；`test/verify-bench-stability.js` 提供连续稳定性证据，不进 CI。

### 统一工程门禁（每个阶段都遵守）

1. 修改前保存当前 `node test/bench.js` 输出，性能比较优先看中位数而非单次秒数；
2. 每次提交前 `git diff --check`、`node --check`、公式断言、`bash test/ci.sh --quick`；
3. 阶段完成跑完整 `bash test/ci.sh`；
4. 测试必须能区分错误实现：当前 68 条在对照代码上 63/68 是有效范例；
5. 文档中的实测数字注明日期和场景，历史报告不随新结果悄悄改写，另加状态记录；
6. 当前仓库是唯一权威源，对照目录只读，不直接在其中修改或安装依赖；
7. 真实浏览器验证（Chrome 可用时）进 CI——环境依赖项缺失时跳过不判失败，不因
   本机环境差异误红（与 jsdom 缺失同口径）。

### CI 一键门禁

`bash test/ci.sh [--quick]`：10 步——① `node --check` 全部前端 js → ② `smoke.js` 加载冒烟 → ③ `formula.assert.js` → ④ `security.assert.js` → ⑤ `guard.assert.js` → ⑥ 全部语义断言脚本（history/calc/incremental/scale/stylepool/snapshot/recalc 及后续各 S6 专项，`test/` 现有 **78** 个 `*.assert.js`）→ ⑦ `py_compile` → ⑧ `server.assert.py` → ⑨ 30 万行基准（`--quick` 跳过）→ ⑩ **真实浏览器验证**（`test/browser-verify-chrome.mjs`，Chrome 可用时；无 Chrome 环境跳过不判失败，与 jsdom 缺失同口径）。任一环节失败整体退出 1。

## 七、合并记录（2026-12-11）

从 `~/Downloads/ReScrub-light-bd-202612112150` 合并进当前分支的领先资产：

**代码改进**：`render.js` / `errorlog.js` 的 `esc()` 转义引号；`bootstrap.js` 的 `translateDlg` 转义单元格原文；`formula.js` 的 6 项公式修正；`nodecanvas.js` 的密码遮蔽与 `ncStripSecrets()`；`server/server.py` 的 Origin 白名单与 16 MB 上限；`index.html` 的加载期自检与可见错误卡片。

**资产**：`LICENSE`、`vendors/README.md`、`docs/project.md`（取代根目录中文名文档）。

**测试体系**：`test/smoke.js`（jsdom 真机加载）、`guard.assert.js`（故障注入）、`security.assert.js`、`server.assert.py`、`formula.assert.js`、`bench.js`、`ci.sh`。

**合并时处理掉的备份自身缺陷**：

1. `formula.js` 中 `throwErr`/`toDate`/`datePart` 整块粘贴了两遍（各声明两次）——已删除重复块；这类问题 `node --check` 查不出来，因为 `function` 声明在非严格模式下允许重复。
2. 备份的 `pivotDlg` 被 `commands.js` 三处引用却未定义（点「数据透视表」只会提示「对话框不存在」）——当前分支的 `dialogs.js` 已实现该对话框，合并后断链消失。
3. 备份的 `renameSheetDlg` / `zoomDlg` 是死代码（全树无 `openDialog` 调用，实际走 `commands.js` 的 `openRenameDialog()`）——**未引入**。
4. 备份的 `condFmtDlg` 在 `dialogs.js` 与 `conditional.js` 重复注册——**未引入**（当前分支仅由 `conditional.js` 注册一次）。

**保留的当前分支独有能力**：`pivotDlg` 与 `dlgEscAttr()`；`test/bench.js` 的目标值与 `--baseline` 劣化检出；`test/dialog-probe.js` 对话框体检探针；`docs/task-plan.md` 与 `docs/naming-convention.md`。

---

### 增补七：S6.59/S6.60/S6.61——弹窗锚点、工作表删除、节点系统评估（本次三项）

1. **S6.60 工作表删除确认 + Shift 连选批量删除**：
   - `js/dialogs.js` 新增通用 `confirmDialog(title, msg, onYes, opts)`（含红色警示按钮 `.btn.danger` / `.confirm-body` 样式于 `css/overlays.css`）。
   - `js/structure.js` 抽出 `sheetTabClick(i, shiftKey)`（Shift 以当前活动表为锚点连选，`sheetSel` 区间态 + `.stab.sel` 高亮）、`deleteSheetsNow(indices)`（至少保留一张、活动表落点、撤销）、`confirmDeleteSheets(indices)`（经 `runAction('delSheet', { sheets, via:'stab' })` 路由 → 记录器记为一步，重放无二次确认）。
   - `js/commands.js` `delSheet` 不再直接 `splice`，委托确认；`ctx.sheets` 已确认/重放路径直达删除（避免确认环）。
   - `css/layout.css` 补 `.stab.sel` 选中态样式。
2. **S6.59 菜单/弹窗位置修复**：
   - 根因：`commands.js` 31 个 ACTIONS 写死 `document.querySelector('[data-menu="mXxx"]') || document.querySelector('.rb')`，从下拉菜单项触发时锚点回退到整个功能区。
   - 修法：`menu.js` 菜单项点击传 `{ src: m }`、`bootstrap.js` 功能区点击传 `{ src: btn }`、`commands.js` 全部改走 `showMenuFor(name, ctx)`（ctx.src → 可见同名 data-menu → .rb 三级解析，跳过 0×0 隐藏按钮）；`showMenuFrom` 另加视口可见性检查与自适应缩放 `uiScale` 同步。
   - `js/ribbon.js` 为 PDF 工具/表格工具/加载项等补齐 `data-menu` 绑定，移除意见反馈误挂箭头的 AR。
3. **S6.61 节点系统功能完备性评估**（报告见 `docs/node-system-eval.md`）：
   - 42 节点 / 12 分类全部有真实执行分支，无空壳；拓扑执行、多输入、环检测、画布编辑、撤销重做、流程库互通、敏感字段剥离均完备。
   - 修复 1 处真实缺陷：`ncSetView('chart')` 切图表视图前补 `ncRun()`，新增图表节点后无需先点运行即可出图。
4. **验证**：新增 `test/sheet-delete.assert.js`(31)、`test/menu-anchor.assert.js`(44)、`test/dialog-anchor.assert.js`(14)、`test/node-system-eval.assert.js`(27)、`test/browser-ui-verify.mjs`(28 实机 Chrome)，全部接入 CI；断言文件 94→98；CI 10 步全绿。

### 增补八：S6.62–S6.65——自动扩容 / 功能补全 / 节点补强 / 系统优化

1. **S6.62 表格 500 行自动扩容**：
   - `js/model.js` 新增 `ensureGridRows(need, cols)`：按需扩容、256 行对齐并至少预留 +256 行，受 `GRID_ROW_HARD` / `GRID_CELL_HARD` 双硬顶约束；`setGridRows` 只增不减。
   - 全部写入口接入：`setCellInput` / `storeWriteRows` / `pasteClip` / 粘贴格式 / `doSort` / `doSortWork` / `fillDir` / `commitEdit` / 行选择触底 / 滚动触底（render.js）。
   - 公式引用（`=A501+5`、`=SUM(A501:A601)`）随 `MAXR` 动态生效。断言 `test/grid-auto-grow.assert.js`（26/0）+ 实机 Chrome。
2. **S6.63 未实现/未完善功能补全**：
   - 自动筛选真正隐藏不匹配行（`rh(r)=0`、渲染跳过、清除筛选还原），并新增「不为空」条件；隐藏行/列补 `pushUndo()` + `layout()`。
   - 「定位」对话框 5 种条件（引用/末尾/空单元格/公式/批注）全部真实实现，公式定位走 `eachFormula` 游标。
   - 排序对话框「按行排序」新增 `doSortByRowWork()`（经 `rsRunWrite` 串行化+分片让出）。
   - 断言 `test/feature-gaps.assert.js`（19/0）。
3. **S6.64 节点系统补强（42→50 节点）**：
   - 新增 `findReplace` / `splitRow` / `calcCol` / `filterRow` / `freezePane` / `sortByRow` / `conditional` / `runAction` 共 8 节点，全部有真实执行分支；`runAction` 受 `NC_ACTION_SAFE` 白名单约束。
   - 预览窗口按 `ncViewCfg` 隐藏行列并统计展示；`conditional` 可叠加多条规则。
   - 断言 `test/node-enhance.assert.js`（17/0），`test/node-system-eval.assert.js` 同步更新为 50 节点口径。
4. **S6.65 系统优化与强化**：
   - CSV 导出由「toast 假导出」改为真实文件下载（按实际已用范围、UTF-8 BOM、RFC4180 转义）；PNG 导出用 Canvas 逐格绘制真实内容下载；PDF 导出打开打印视图（浏览器另存为 PDF），不再谎报已导出。
   - 修复单文件版构建时内联 `<script>` 导致 HTML 提前闭合的问题（拆分字面量 `'</scr'+'ipt>'`）。
   - 断言 `test/system-optimize.assert.js`（17/0）、`test/smoke.js` 15/0、实机 `browser-ui-verify.mjs` 32/0。
5. **验证**：断言文件 98→102 全部接入 CI；CI 10 步全绿。

### S6.66 多标签页保护的**真实缺陷**修复 + 真双标签页验证（已完成）

- **缺陷**：S6.38 的冲突判定多了一个 `beTabSnapshotId &&` 守卫（理由写的是「基线未知＝新建工作簿，属正常情形」）。但应用启动**不自动恢复**磁盘快照，而基线只在 `loadWorkbookIDB()` 里设置 → 新开标签页基线恒为空 → 守卫把它一律放行。后果：**「开两个标签页各自编辑各自保存」这个最典型的场景完全不受保护**，后保存者静默覆盖前者。
- **实测复现**（真实 Chrome 双标签页）：修复前 `B_save=indexeddb, B_overwrote_A=true`；修复后 `B_save=conflict, B_overwrote_A=false`。
- **修复**：去掉多余守卫（「首次运行磁盘为空」本就由 `diskId &&` 挡住）；新增 `beLastConflictKind` 区分 `other-tab` / `fresh-session`；两处 UI 文案分开（`fresh-session` 若说「另一个标签页」会误导用户去找不存在的标签页）。
- **顺带修掉一个名不副实的测试**：「第二个标签页保存成功」其实是在同一个 `page.evaluate` 内赋值的（只有一个页面）→ 文案改为如实描述。
- **测试方法陷阱（重要）**：Playwright `browser.newPage()` 会**隐式创建独立 context**，两页面 IndexedDB 互不可见 —— 那不是双标签页而是两个隔离会话；必须用同一个 `browser.newContext()` 开两个 page。
- **覆盖**：`multitab-conflict.assert.js` 11 → 16 条（第 6 条预期被反转——旧断言把缺陷当成正确行为）；`browser-verify-chrome.mjs` 新增 §4 真双标签页并发 9 条（真 IndexedDB）；完整 CI 全绿。
- 详见 `docs/multitab-conflict.md` §6。

### S6.69 启动时提示载入已存工作簿（已完成，产品决定：方案 B）

- **问题（语义空洞）**：磁盘上可能有用户存档，但启动不自动恢复 → 新标签页显示演示数据，用户须自己去面板点「加载」。
  后果：用户以为打开的就是自己的数据，在演示数据上编辑半天；保存时才被 S6.44 的冲突对话框拦住（数据保住了，时间白花了）。
  这也是 S6.44 那个缺陷的根源（新标签页基线为空）。
- **决定**：方案 B「启动时提示」（用户在 A 自动恢复 / B 提示 / C 保持现状 三选一中选定）。
  不选 A：与「演示工作簿」定位冲突且大工作簿恢复拖慢首屏；不选 C：等于让用户自己踩坑。
- **实现**：`bePromptLoadArchive()` —— 幂等（每页只问一次）、本页已加载过则不问、首次运行无存档安静跳过、
  探测失败静默不抛（启动流程绝不受影响）；挂在 `boot()` 的 stages 之后（不阻塞首屏，且对话框基础设施已就绪）；
  对话框文案刻意点明「当前是演示数据」并显示保存时间与存档大小。
- **与 S6.44 是两道互补防线**：S6.47 事前减少误入歧途，S6.44 事后兜住真要覆盖的时刻。**前者不取代后者**
  （用户可能点「继续用演示数据」，那时保护仍须生效）。
- **验证**：`save-real.assert.js` 新增 13 条（假 IDB：none/prompted/幂等/loaded/失败静默/已注册/挂载位置）；
  `browser-verify-chrome.mjs` §5 新增 6 条（**真实浏览器**：弹框确实出现、显示时间与大小、点「载入」真恢复内容、
  基线就位、随后保存不误判冲突 —— 把 S6.44 串成闭环）；完整 CI 全绿。
- 详见 `docs/load-archive-prompt.md`。
