# ReScrub-light 远端互证核对

> 核对时间：2026-12-22。本地 `master` = `e5c8588`；远端 `origin/master` = `6362059`；共同基点 `363f8b3`。
> `git fetch --all --prune` 后状态：`## master...origin/master [ahead 4, behind 9]`。

## 一、拉取结果

本次拉取把远端从 `363f8b3` 推进到 `6362059`，新增 9 笔；本地相对基点保留 4 笔。两侧在 W13（跨 sheet 引用）与快照 v2 两个主题上**各自独立做过一遍**。

### 远端领先的 9 笔

| 提交 | 主题 |
| --- | --- |
| `4cf8c7a` | W13 跨 sheet 引用（xcell token + CROSS_DEP 全局依赖图） |
| `dcdbb33` | W14 rangeValuesAsync 冷块异步代理 |
| `b2bb405` | W15 自动筛选全表扫描分片 |
| `4fd5b46` | W16 recalcAll 站点异步化 |
| `4b823df` | W17 sharedStrings.xml 分块流式解析 |
| `035696e` | W20 app-perf 大选区统计后台化实测 |
| `ed87839` | docs：task-plan 增补三（审计项 17 项收口 W2–W20） |
| `fe1eebc` | docs：断言文件计数修正 84→92 |
| `6362059` | 吸收 `185b032` 快照——流程回退快照统一紧凑 v2 |

### 本地领先的 4 笔

| 提交 | 主题 |
| --- | --- |
| `3ebdb6a` | 单文件版段标记与同步断言口径统一 |
| `6251ce7` | W13 跨表公式引用纳入依赖图（`_xref`/`_xin` 逐表边表） |
| `c053bb6` | docs：订正待办第 6 项 S4.3.2 超限下沉为「已完成」 |
| `e5c8588` | S6.58 自动保存开关统一（三处入口联动 + applySysCfg 唯一定时应用点） |

## 二、远端对本机（185b032 快照）的互证结论

远端 `docs/task-plan.md` 增补四已记录它对本地 `ReScrub-light-工程版-185b032` 快照的对照：**逐文件 diff + 函数级 + ACTIONS 注册表三方比对**，结论为「注册表 / 服务端 / CSS / vendors 完全一致，21 个 js 分歧绝大多数为我方（远端）领先；唯一值得吸收的缺口是流程回退快照统一 v2」。

已吸收的落地物：`pre = snapshotCompact()` 接线、`test/flow-pre-v2.assert.js`、`test/flow-pre.bench.js`、`docs/flow-snapshot-v2.md`。

结论：**本机 `185b032` 的成果已被远端权威线以更完整形态覆盖**（32 条断言 → 远端 169 行断言 + 基准采集），本机该笔只剩 `backup-local-185b032` 备份分支，无需再推。

## 三、W13 跨 sheet 引用：两套互不兼容的实现

同一需求两侧各做一套，**架构不兼容、无法机械合并**。

| 维度 | 本机 `6251ce7` | 远端 `4cf8c7a` |
| --- | --- | --- |
| 词法 token | `ref`/`range` + `snm` 字段 | `xcell`/`xrange` 独立类型 |
| 表名识别 | 引号表名 / 中文表名 / 点号下划线均可 | 仅 `[A-Za-z_]` 起头的 ASCII 表名 |
| 依赖存储 | 逐表 `_xref`/`_xin` 边表 | 单一全局 `CROSS_DEP` Map |
| 编码键 | `xkeyOf(si,idx)=si*XKEY_SPAN+idx`（可逆 `xkeySplit`） | `(sh+1)*1e7+idx` |
| `evalWindow` 签名 | `(idx, st, si)` 携带表号 | `(idx, st)`，表号靠上下文变量 |
| 跨表环 | 显式 `_xCycle` 标记，`_hasCycle && !_xCycle` 才回退 legacy | 无跨表环区分，`_hasCycle` 即回退 legacy |
| 传播入口 | 独立 `xSpread(si, idxs)` 闭包 BFS | `recalcFrom` 尾部分流切换 `buildingSheet` |
| 行数 | 1465 | 1189 |
| 专项断言 | `cross-sheet-dep.assert.js` 161 行 / 37 条 | `cross-sheet-ref.assert.js` 60 行 / 6 条 |

### 源码级断言互斥（决定只能二选一）

- 本机断言要求 `formula.js` 含 `t.push({ t: 'ref', v: csM[1] + '!' + xRefM[0], snm: xnm })`、`function xSetCellRefs(`、`s._xref = null; s._xin = null;`。
- 远端断言要求 `formula.js` 含 `t.push({ t: 'xcell', sheet: xM[1]`、`function xcellValue(`、`const CROSS_DEP = new Map();`。

两者互斥，**不可能同时通过**：保留一套 W13，另一套的断言文件必须删除。

## 四、自动保存开关统一：本机的真实增量，远端未覆盖

远端**已有** `beAutoSaveSchedule` 基础设施，其 `backupDlg`（备份中心）foot 也已调用它；但远端仍缺：

- `applySysCfg()` 末尾不调用 `beAutoSaveSchedule()`——系统设置改完需刷新才生效。
- 备份中心 body 为固定 HTML，**不回读现值**（`<option value="0">关闭</option>` 无 selected）。
- 选项设置的「自动保存」复选框未接到同一份配置。
- `autoSaveMin` 写入**无正数校验**（本机为 `m > 0`）。

本机 `e5c8588` 把三处入口统一到 `applySysCfg()` 唯一应用点，并抽出 `backupBody()`/`backupApply()`/`optionsBody()`/`optionsApply()`。远端文档「自动保存…早已落地」指的是基础机制，与本机增量并不矛盾——**本机是对该机制的统一补强，属远端没有的增量**。

## 五、write-path-whitelist：两侧方向相反

| | 本机 | 远端 |
| --- | --- | --- |
| formula.js 例外 | **删除**（会话级逐表重算已改走 model.js 受控入口 `recalcSheetIndex`/`recalcSwitchSheet`） | **加宽**行号窗口到 `9[6-9][0-9]|1[01][0-9][0-9]|12[0-6][0-9]` |
| 取向 | 收敛（消除行号漂移脆弱性） | 妥协（保留例外、窗口随代码增长漂移） |

本机方向更健康；但若采纳远端 W13，其 `formula.js` 的会话级迭代器是否仍直写 `sheets`/`curSheet` 需重新核验，行号窗口要按合并后实际行数重算。

## 六、试合并冲突面

在临时分支试合并 `origin/master`，退出码 1，冲突文件仅 3 个：

- `js/formula.js`：`evalWindow` 签名（冲突块 832–895）与 `recalcFrom` 尾部（冲突块 1030–1061）——两套 W13 硬冲突。
- `test/ci.sh`：同一条长断言链两侧各追加——本机加 `auto-save-unify`/`cross-sheet-dep`，远端加 `flow-pre-v2`，**取并集即可**。
- `test/write-path-whitelist.assert.js`：本机删例外 vs 远端加宽窗口，**需人工裁决**。

其余 22 文件自动合并成功，含 `js/dialogs.js`（本机 S6.58 与远端 W15 属不同区域）、`js/bootstrap.js`（本机备份入口与远端 W16 `rsRecalcThen` 不重叠）、`docs/task-plan.md`（远端增补三/四与本机订正合并）。

## 七、两侧独有增量清单

### 本机独有（远端没有）

- `test/auto-save-unify.assert.js`（37 条）、`test/cross-sheet-dep.assert.js`（37 条）两个断言文件。
- `test/harness.js`（`classList.contains` 兼容）、`test/nodecanvas-tools.assert.js`、`test/recalc-differential.assert.js`、`test/singlefile-sync.assert.js`、`test/write-path-whitelist.assert.js` 改动。
- `js/actions.js`/`js/dialogs.js`/`js/bootstrap.js` 的 S6.58 改动。

### 远端独有（本机没有）

- W14/W15/W16/W17/W20 五笔功能及其断言：`test/cold-async-proxy.assert.js`、`test/autofilter-sharding.assert.js`、`test/shared-strings-stream.assert.js`、`test/flow-pre-v2.assert.js`、`test/flow-pre.bench.js`。
- `docs/flow-snapshot-v2.md`、`docs/task-plan.md` 增补三/四；`test/filter-match.assert.js`、`test/browser/app-perf.js`。

## 八、本机基线自洽性复核

本轮在本机复跑与本次核对相关的断言，全部通过：

- `test/formula.assert.js` 178 / 0
- `test/range-dep.assert.js` 5 / 0
- `test/cross-sheet-dep.assert.js` 37 / 0
- `test/auto-save-unify.assert.js` 37 / 0
- `test/write-path-whitelist.assert.js` 6 / 0
- `test/singlefile-sync.assert.js` 6 / 0（单文件版 32 段与工程版逐字节一致）

## 九、结论与建议

1. **两处重复**：W13（必须二选一）、快照 v2（本机那笔已被远端覆盖，作废）。
2. **本机真正可推的增量**：`e5c8588`（自动保存统一）、`3ebdb6a`（单文件段标记口径）、`c053bb6`（文档订正）。
3. **W13 裁决建议**：
   - 若采本机版：远端 `test/cross-sheet-ref.assert.js` 须删；`ci.sh` 取并集；`write-path-whitelist` 行号窗口按合并后 `formula.js` 重算。
   - 若采远端版：本机 `test/cross-sheet-dep.assert.js` 须删；建议把本机的**中文/引号表名识别**与 **`_xCycle` 跨表环语义**补进远端版，再决定 `write-path-whitelist` 方向（推荐本机的删例外方向）。
4. **未合并、未推送**：本机 4 笔仍在本地分支；`git push` 需仓库凭据，本机取不到，需用户侧推一次。

---

## 合并结果（合并提交 `914989c` / 文档 `9231eb6`）

本节记录按上文核对结论实际执行的合并（"挑选最佳"）。

### W13 取本机版（实测择优）
- **实测依据**：远端 tokenizer 表名正则 `[A-Za-z_][A-Za-z0-9_.]*` 不收中文——远端版 `=乙!A1` / `=SUM(乙!A1:A2)` 实测均 `#ERROR!`，仅 `=Sheet2!A1` 正常；本机版 `=乙!A1` → 5、`=SUM(乙!A1:A3)` → 21。
- 本机版另具**可逆编码 `xkeyOf`/`xkeySplit`**（无远端 `(sh+1)*1e7+idx` 的 `idx < 1e7` 隐式假设）与 **`_xCycle` 跨表环标记**（不回退不支持跨表的 legacy 路径）。
- 处理：`js/formula.js` 取本机版（W13 三批 patch），删除远端 `test/cross-sheet-ref.assert.js`（该断言在远端 `ci.sh` 中亦未接入），保留本机 `test/cross-sheet-dep.assert.js` 37 条。

### 保留远端的真实增量
- 移植远端 **W14 冷块异步代理 5 行**（`rangeValuesAsync` 区间跨冷块先 `await` 换入）到本机 `formula.js`；远端除 W13 外对 `formula.js` 仅此 5 行，无其它耦合。
- 远端 **W2–W20** 其余文件（`bootstrap/charts/commands/dialogs/file-io*/fill/flows/sidepanel/structure` + `docs/test`）自动并入。
- 远端**快照 v2**（`flow-pre-v2.assert.js` / `flow-pre.bench.js` / `docs/flow-snapshot-v2.md`）自动并入。
- 本机 **S6.58 自动保存开关统一**、单文件版段标记口径、`docs/backlog-order.md` 保留。

### CI 与白名单
- `test/ci.sh` 取并集：并入 `flow-pre-v2`、`range-dep`，并接入此前**双方都漏接**的 `autofilter-sharding` / `cold-async-proxy` / `shared-strings-stream`——`test/` **94** 个 `*.assert.js` 全部进第 6 步。
- `test/write-path-whitelist.assert.js` 取**本机口径**（删 `formula.js` 行号例外，两处会话级迭代器改走 `model.js` 受控入口 `recalcSheetIndex`/`recalcSwitchSheet`）；行号例外会随代码增删漂移，方向更健康。

### 门禁复跑（合并后，`--quick`）
- 步骤 1：`node --check` 141 文件 0 失败；步骤 2–5 全绿（smoke 15/0、公式 178/0、安全 5/0、加载防护 10/0）。
- 步骤 6：91 条命令**退出码全部 0**（跨表 37/0、自动保存 37/0、白名单 6/0、单文件一致性 6/0、单文件构建 9/0）。
- 步骤 7 `py_compile` 通过；步骤 8 后端 **18/0**；步骤 9 按 `--quick` 跳过；步骤 10 无 Chrome/Playwright，按环境依赖跳过。
- 单文件版重建 **2156 KB / 32 段**逐字节一致 / vendors 已内嵌 / 零外部引用。

### 结果
- `master` 相对 `origin/master`：**ahead 6 / behind 0**（远端已全部纳入）。
- 合并前本地状态存为分支 `backup-pre-merge-e5c8588`，便于回退。
