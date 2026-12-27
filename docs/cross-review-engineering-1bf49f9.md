# 交叉互证报告：对照树「工程版-1bf49f9」

> 互证对象：`/home/mouzn/Downloads/ReScrub-light-工程版-1bf49f9/ReScrub-light`（只读）
> 权威树：`/home/mouzn/Item/ReScrub-light`（唯一可写）
> 日期：2026-12-18
> 方法：**语义矩阵 + 互换测试 + 同负载实测**，不整树覆盖。

---

## 0. 互证门禁：先验对照树自身的可信度

**不轻信「全绿」结论**——先在对照树上跑它自己的 `test/ci.sh`：

```
$ cd /home/mouzn/Downloads/ReScrub-light-工程版-1bf49f9/ReScrub-light
$ bash test/ci.sh
失败项： test/formula.assert.js test/security.assert.js test/guard.assert.js bench-baseline undo-gate-bench
```

**对照树自身的 CI 是失败的**（5 项）。逐项核实后确认**全部是环境问题，不是代码缺陷**：

| 失败项 | 真实原因 | 核实方式 |
| --- | --- | --- |
| `formula` / `security` / `guard` | 对照树 `test/` 下**没装 jsdom**（报「未找到 jsdom 依赖」） | 用我方 `test/node_modules` 补 `NODE_PATH` 后三步全绿 |
| `bench-baseline` | 基线是在 **AMD EPYC 7W83** 上建的，本机是 **i7-10750H**；基准脚本自己就打印了「⚠ 基线机型与本次不同，建议在同机型重建基线」 | 劣化项 `undo.restoreMs ×1.36` 是纯机型漂移，与 S5 记录的已知现象一致 |
| `undo-gate-bench` | 对照树**不是 git 仓库**，`undo-gate.bench.js old` 依赖 `git show` 取旧版 model.js → `fatal: not a git repository` | 在我方（是 git 仓库）跑同一脚本正常 |

补上 jsdom 后再跑：

```
$ NODE_PATH=/home/mouzn/Item/ReScrub-light/test/node_modules bash test/ci.sh
失败项： bench-baseline undo-gate-bench      ← 仅剩上面两项环境问题
```

**结论**：对照树的代码本身自洽，其独有功能是可信的候选，可以进入互证。

---

## 1. 差异全貌

| 类别 | 文件 |
| --- | --- |
| **仅对照树有**（我方缺） | `js/calc-kernel.js`、`js/calc-worker.js`、`test/calc-worker.assert.js`、`test/calc-shard.assert.js`、`test/worker-probe.assert.js`、`test/worker-probe.html`、`test/worker-transfer-probe.assert.js`、`test/worker-transfer-probe.html`、`test/nodecanvas-tools.assert.js` |
| **仅我方有**（对照树缺） | `js/mem-watch.js`、`js/snapshot-v2.js`、`test/mem-watch.assert.js`、`test/snapshot-v2.assert.js`、`test/async-ui-wiring.assert.js`、`test/block-batch.assert.js`、`test/block-idb-tx.assert.js`、`test/block-evict-heap.bench.js`、`test/recalc-async.assert.js`、`test/snapshot-async.assert.js`、`test/sort-async.assert.js` |
| **共同文件有差异** | `model.js`、`nodecanvas.js`、`block-overflow.js`、`history.js`、`charts.js`、`formula.js`、`stream-import.js`、`backend.js`、`render.js`、`bootstrap.js`、`dialogs.js`、`commands.js`、`actions.js` |
| **共同文件完全一致** | `core.js`、`ribbon.js`、`menu.js`、`interaction.js`、`formulahelp.js`、`flows.js`、`fill.js`、`file-io.js`、`file-io-stream.js`、`errorlog.js`、`conditional.js`、`structure.js`、`tabletools.js`、`sidepanel.js`（14 个，零差异） |

共同文件的差异**方向**逐条核对后确认：绝大多数是**我方 S6.5～S6.13 的更新**（对照树快照于 12-17 19:49，我方工作在 12-18），
真正「对照树独有、我方缺」的内容集中在两块：**Worker 化计算** 与 **节点画布便捷工具**。

---

## 2. 互证 A：后台分片计算（Worker 化）

### 2.1 对照树的实现（已逐行读懂并核实）

- `js/calc-kernel.js`：**自包含**计算内核 `calcKernelBuild()`——只引用语言内置对象，
  因此 `calcKernelBuild.toString()` 可以直接拼进 Worker 源码（file:// 下 `importScripts` 取不到工程模块，
  只能用 Blob 内联 Worker）。
  两个任务：`sortIndex`（返回排好序的**原始下标数组**）、`aggregate`（count/sum/min/max/avg）。
- `js/calc-worker.js`：`CalcWorker` 单例，**不可用 / 构造失败 / 超时 / Worker 报错一律回退主线程同内核直算**
  ——后台线程是**加速项，不是可用性依赖**。

### 2.2 互换测试：口径逐条对齐

对照树内核与**我方现行** `sortValCmp()` 的逐条对照（移植时核对）：

| 比较点 | 我方 `sortValCmp()` | 内核 | 结论 |
| --- | --- | --- | --- |
| 空值键 | `sortValOf()` 统一产出 `null` | 同（额外接受 `undefined`） | 对齐 |
| 空值位置 | 恒最后，与 `desc` 无关 | 同 | 对齐 |
| 双数值 | 数值比较，不进文本通道 | 同 | 对齐 |
| 双字符串 | 直接走唯一 `Intl.Collator` | 同 | 对齐 |
| 数值/字符串混排 | 转字符串后走 Collator | 同 | 对齐 |
| `desc` | 只反转非空结果 | 同 | 对齐 |
| 并列 | 显式按原下标升序 | 显式按原下标升序 | 对齐 |
| 稳定性 | 不依赖引擎稳定性 | 同 | 对齐 |

**机器对拍**（我方 `test/sort.assert.js` 新增第 7 段，300 组随机键）：
```
✓ 内核比较器与 sortValCmp 随机 300 组逐元素一致
```

### 2.3 移植时的两处适配（不是照搬）

1. **不引入 A 树没有的设置框架**：对照树把开关接到 `SYS_CFG.calcWorker → applySysCfg`；
   我方有 `SYS_CFG` 与设置面板（`js/actions.js` / `js/dialogs.js`），
   故**直接接入我方现有框架**（设置面板新增「计算」分组），而不是另起一套。
2. **`run()` 契约对齐**：对照树在「通道不可用」时同步调用主线程内核，
   非法任务会在**同步阶段**抛出；我方改为用 Promise 链包住，
   使两条执行路径的调用契约一致（非法任务一律得到 rejected Promise）。

### 2.4 业务接入（本次由主会话完成）

| 接入点 | 改动 |
| --- | --- |
| `index.html` | 新增 `js/calc-kernel.js` + `js/calc-worker.js`（位置与对照树一致：`formula.js` 之后） |
| `js/actions.js` | `SYS_CFG.calcWorker`（默认开）+ `applySysCfg()` 里同步 `CalcWorker.enabled` |
| `js/dialogs.js` | 设置面板新增「计算」分组与开关；`collectSysCfg()` / `resetSysCfg()` 同步 |
| `js/charts.js` | `doSortAsync()` 的**次序计算**在行数 ≥ `CALC_WORKER_MIN_ROWS`(5000) 时交后台内核；行快照仍在主线程提取（跨线程只传键数组） |
| `js/render.js` | `updateStatusStat()` 在选区 ≥ `CALC_WORKER_MIN_CELLS`(20000) 格时交后台 `aggregate`，先出「统计中…」再回填，用**代数令牌**丢弃在途的旧选区结果 |

### 2.5 端到端验证（Node 无 Worker，走回退路径）

```
Worker 可用（Node 是否有 Worker）: undefined
CalcWorker.available(): false
排序阶段: sorted(offload)          ← 确实走了后台决策
排序后首值: 0 （升序应为最小值 0）  ← 回退后结果正确
```

即：**后台决策生效、通道不可用时自动回退、结果仍然正确**——可用性底线成立。

### 2.6 与我方已有异步化的关系（诚实说明）

我方 S6.7/S6.9/S6.10 已把快照/重算/排序改成**时间预算切片让出主线程**：

| 路径 | 我方现状（最长主线程独占） | 加 Worker 后的边际收益 |
| --- | --- | --- |
| 排序 | **70 ms**（S6.10） | 只剩「次序计算」这一段（实测原生 sort 24 ms），**边际收益很小**，且要付出键数组的跨线程传输 |
| 重算 | **29 ms**（S6.9） | 公式求值要连依赖图一起搬，**不划算**——故**未移植**对照树的 `recalcAllSharded`（固定分片），我方的时间预算切片已覆盖同一目标且更自适应 |
| 大选区统计 | 同步扫全选区（**大选区仍会卡**） | **有实质收益**：规约计算交后台，主线程只传数值数组 |

**结论**：Worker 化在本项目里**不是主线程阻塞的主解**（分片让出已经是），
它的价值集中在「大选区统计」这类**纯规约、可数据并行**的任务上。
这一点与对照树文档里的判断一致（它们也把 Worker 用在排序/统计/分片重算三处）。

---

## 3. 互证 B：节点画布便捷工具

对照树的 `js/nodecanvas.js` 比 A 树多出**一整套功能**（A 树此前对 `nodecanvas.js` **零专项覆盖**）：

| 类别 | 功能 |
| --- | --- |
| 布局与视图 | 拓扑分层整理 / 对齐网格 / 网格吸附开关 / 重置视图 / 适应窗口（Ctrl+Shift+L / Ctrl+Shift+G / Ctrl+0） |
| 多选 | Ctrl/⌘ 点选、Shift 框选、Ctrl+A 全选、Esc 取消、多选整体拖动 |
| 批量 | 六向对齐、水平/垂直等间距分布 |
| 编辑 | Delete 删除、Ctrl+C/V/D 复制粘贴与副本 |
| 画布级撤销重做 | 覆盖增删、移动、连线、布局、对齐、粘贴、清空（`NC_UNDO_MAX = 60` 步上限） |

**移植时重点排查的三个跨模块风险，全部有可验证证据**：

1. **快捷键不外泄到表格区域** → 断言锁定（Delete/Ctrl+A/Ctrl+C/V/D/Ctrl+Z/Y 绑定在画布作用域内）。
2. **画布撤销栈不污染表格全局撤销/重做栈** → 断言锁定：
   ```
   ✓ 画布撤销栈入栈不污染表格全局撤销栈 = 1
   ✓ 画布撤销栈入栈不污染表格全局重做栈 = 0
   ```
3. **撤销栈截断生效** → 断言锁定（`✓ 画布撤销栈截断后保留最新快照 = 99`）。

移植后 `test/nodecanvas-tools.assert.js` **53/53 通过**（对照树原版 40 条，
移植版扩展了真实 jsdom DOM 行为探针）。

---

## 4. 互证 C：共同文件差异 → **发现并修复了我方 4 个真实缺陷**

这是本次互证最有价值的产出。逐条核对「对照树独有、我方缺失」的行时，发现的不是缺口，
而是**我方的 bug**（对照树已经修过）：

### 4.1 大选区状态栏直接崩溃（**高**）

- 现象：选中 ≥12.5 万个数值格后，状态栏统计抛
  `RangeError: Maximum call stack size exceeded`。
- 根因：我方 `js/render.js` 用 `Math.min.apply(null, nums)` / `Math.max.apply(null, nums)` 求最值，
  撞上引擎的**实参数量上限**（实测 30 万个数值即抛）。
- 对照树已改为循环求。
- **我方修复**：改循环求（30 万数值约 2 ms），并加回归断言
  （`test/scale.assert.js`：「大选区（30 万数值格）状态栏统计不抛错」，15/15 通过）。

### 4.2 布尔值排序口径与项目自身约定矛盾（**中**）

- 现象：我方 `sortValOf(true)` 返回**字符串** `"true"`，落到文本通道——
  公式结果里的 `TRUE` / `FALSE` 会被排到所有数字之后、且按字母序排。
- 根因：与本项目**自身的** `asNum` 约定（`asNum(true) === 1`）矛盾；
  `asNum` 明确把布尔折成 0/1。
- 对照树已在 S6.1 合并时补上这一缺口，并加了断言。
- **我方修复**：`sortValOf` 增加 `if (typeof v === 'boolean') return v ? 1 : 0;`，
  并移植对照树的 5b 段断言（布尔 / NaN / 前导零归属），`test/sort.assert.js` 16 → 20 条。
- **注意**：修复后必须与后台内核口径一致——由 2.2 的 300 组随机对拍（含 true/false 混排）验证。

### 4.3 并发异步重算互相污染依赖图（**高，我方 S6.9 引入**）

- 现象：两次 `recalcAllAsync()` 重叠时，后一轮把**全局** `buildingSheet` 换掉，
  前一轮继续求值就把引用记到了**错的表**上。
  实测：A 表 300 条引用**全部进了 B 表的依赖图**，A 表的图反而是空的。
- 根因：计算层用**全局**窗口状态（`buildingSheet` / `curRefs` / `pendingSet` / `recalcWin`），
  天然只能有一轮重算在跑；异步化把「一个同步块」拆成了「可交错的多个片段」。
- 对照树的对策是「世代号」：新一轮让旧轮自我终止。
  但**我方实测该对策不够**：旧轮终止后，**旧表的依赖图停在半途**
  （实测 A 表只记了 100/300 条），后续增量重算仍然不可靠。
- **我方修复**：改为**串行化**（`recalcChain` 队列，前一轮结束才跑下一轮），
  全局窗口状态因此始终独占、依赖图必然完整。
  修复后实测：A 表 300/300、B 表 300/300，两张表的图都完整。
- **回归断言**：`test/recalc-async.assert.js` 12 → 17 条，新增 5 条并发隔离断言。

### 4.4 CI 脚本在失败分支里吞掉真正的原因（**低**）

- 现象：`test/ci.sh` 的撤销基准失败分支用 `tail -5 file1 file2`，
  在本环境报 `tail: option used in invalid context -- 5`——
  真正失败原因被这条报错顶掉（对照树也是同样写法，且因此在 CI 里报了
  「撤销超限基准执行失败」这种误导性的结论）。
- **我方修复**：改为分别 `tail -n 5` 再合并（`test/ci.sh` 第 126 行附近）。

---

## 5. 交付与门禁

### 5.1 本次新增/修改

| 文件 | 性质 |
| --- | --- |
| `js/calc-kernel.js`、`js/calc-worker.js` | 自对照树移植并适配（2 处，见 2.3） |
| `js/nodecanvas.js` | 自对照树移植（保留 A 树独有改动，见 5.2） |
| `index.html`、`js/actions.js`、`js/dialogs.js`、`js/charts.js`、`js/render.js` | 业务接入（Worker 开关与两条调用路径） |
| `js/model.js` | 4.2 布尔口径修复 |
| `js/render.js` | 4.1 最值崩溃修复 |
| `js/formula.js` | 4.3 重算串行化 |
| `js/history.js` | S6.13 之后的串行化配套（本轮已在上一提交） |
| `test/ci.sh`、`test/README.md` | 新增 5 个断言脚本接线与说明 |
| `test/calc-worker.assert.js` 36 条、`test/calc-shard.assert.js` 16 条、`test/worker-probe.assert.js` 49 条、`test/worker-transfer-probe.assert.js` 60 条、`test/nodecanvas-tools.assert.js` 53 条 | 新增（移植并适配 + 扩展） |

### 5.2 移植时「不丢东西」的核实

`js/nodecanvas.js` 以**对照树版本为基础**移植，但必须确认 A 树没有独有改动被覆盖。
逐块比对确认：A 树的 `nodecanvas.js` 最后修改于 2026-12-12，对照树版本更新（12-17），
A 树在该文件上**没有**对照树缺失的后续修复；移植版相对 A 旧版是**纯增量**。
（`js/model.js` 等文件的「仅对照树有」的行，经逐条核对均为**我方更新的旧版本**，无遗漏。）

### 5.3 门禁

```
$ bash test/ci.sh
...
=== 9/9 30 万行规模基准（每项 3 轮取中位数，与基线对比，劣化即失败） ===
  基准对比 PASS：无显著劣化
========== CI 汇总 ==========
全部通过
```

新增断言脚本全部接入 CI 第 6 步；`test/sort.assert.js` 21 条、
`test/recalc-async.assert.js` 17 条、`test/scale.assert.js` 15 条同步更新。

---

## 6. 仍未验证 / 未做（诚实清单）

| 项 | 状态 |
| --- | --- |
| **真实浏览器里的 Worker 通道** | **S6.37 已在真实 Chrome/Node 验证可用**。`worker-probe.html`在系统 Chrome150 真机确认 Blob Worker 可构造、可接收传输（20ms 内）、`navigator.locks`同步原语可用；仅 Node/headless Firefox 无法实测。**该文档写于 S6.37 之前** |
| `worker-probe.html` / `worker-transfer-probe.html` | 这两个是**浏览器探针页面**，需人工在浏览器打开取证；本轮只跑了对应的 Node 断言（静态检查 + 报告渲染），**未在真机执行** |
| 对照树的 `recalcAllSharded`（固定分片重算） | **有意未移植**：我方的时间预算切片已覆盖同一目标且更自适应；移植反而会引入第二套重算路径 |
| 对照树的 `SYS_CFG.calcWorker` 接入方式 | 已按**我方**现有设置框架接入（非照搬），语义等价 |
| 大选区统计的后台化收益 | 机制已接通并有回退保证，但**收益未实测**（需要真实浏览器 + 大选区交互） |

---

## 7. 结论

1. 对照树「工程版-1bf49f9」相对我方的**净增量**是两块：
   **后台分片计算（Worker 化）** 与 **节点画布便捷工具**，二者均已移植、适配、接入并被门禁覆盖。
2. 互证反过来在**我方**发现 4 个真实缺陷（大选区状态栏崩溃、布尔排序口径偏差、
   并发重算污染依赖图、CI 失败分支吞原因），全部已修复并加了回归断言。
3. 两树在 14 个共同文件上**零差异**，其余差异方向已逐条核实——
   **没有发现对照树遗漏的功能**（除已决定不移植的 `recalcAllSharded`）。
4. 仍有**一块必须留白**：真实浏览器中的 Worker 通道行为未实测，
   因此本报告不宣称「后台通道已在浏览器验证」。
