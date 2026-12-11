# ReScrub-light · 任务清单与改进计划

> **当前分支（`~/Item/ReScrub-light`）是唯一权威源**：代码评审、验证、测试都在这里进行。
> 另一份副本 `~/Downloads/ReScrub-light-bd-202612112150` 的领先资产已全部合并进来（见「合并记录」），它不再作为开发线。
>
> 配套文档：`docs/project.md`（项目主文档）、`docs/optimization-plan.md`（30 万行规模优化）、`docs/naming-convention.md`（命名规范）。
> 详细实施：`docs/formula-fix-plan.md`（P1-2 公式收尾，6 步）、`docs/scale-s1-plan.md`（P3-S1 止血，3 天）。
> 配套测试：`test/`（`bash test/ci.sh` 一键门禁）。

## 优先级定义

| 级别 | 含义 |
|---|---|
| P0 | 阻断：不修则产品不可用 |
| P1 | 质量/安全门禁：不修则随时可能再产生 P0 |
| P2 | 工程卫生：低成本高回报 |
| P3 | 规模化：依赖 P0 完成 |

---

## P0 · 阻断级

### P0-1 恢复 `js/11-dialogs.js` ✅ 已完成

**现象**：`index.html:264` 引用了 `<script src="js/11-dialogs.js">`，但仓库中没有该文件。经典 `<script>` 顶层抛错只中止当前脚本，其后的顶层代码不执行：

```
17-fill.js:399        Object.assign(DIALOGS, …) → ReferenceError
18-conditional.js:555 Object.assign(DIALOGS, …) → ReferenceError
21-bootstrap.js:125   Object.assign(DIALOGS, …) → ReferenceError
```

`21-bootstrap.js` 在 125 行截断 → 文件末尾的 `boot()` 永不执行 → 8 个初始化阶段全部不启动；`ACTIONS` 从 351 条降至 313 条。

**修复**：实现 `js/11-dialogs.js`（对话框引擎 + 20 支基础对话框 + 系统设置表单 + 符号表），含：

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

## P1 · 质量与安全

### P1-1 最小 CI ✅ 已完成

`test/ci.sh` 一键 7 步：`node --check` → `smoke.js` → `formula.assert.js` → `security.assert.js` → `guard.assert.js` → `py_compile` → `server.assert.py`。任一环节失败整体退出 1。

### P1-2 公式引擎修正 🟡 部分完成

已修（随合并引入 6 项）：`%` 后缀运算符（`postfix()` 正确接入优先级链）、`YEAR/MONTH/DAY` 取入参、`TEXTJOIN` 分隔符与 `ignore_empty` 语义、`MOD` 除零抛 `#DIV/0!`、坏引用抛 `#REF!`、错误码沿调用链传播。

**仍未修**（已由 `test/formula.assert.js` 以 xfail 记录）：

| 公式 | 当前 | 应为 | 根因 |
|---|---|---|---|
| `=SQRT(-4)` | 2 | `#NUM!` | 用 `Math.abs` 掩盖错误 |
| `=DAYS(a,a)` | 1 | 0 | `FN.DAYS` 的 `\|\| 1` 改写合法结果 |
| `=IFERROR(1/0,0)` | 0（碰巧对） | 0 | 实现是 `a => a[0]`，并不捕获错误 |
| `=ROW()` / `=COLUMN()` | 0 | 引用行/列号 | 恒返回 0，等于造假 |
| `=ISTEXT("a")` | 0 | 1 | `FN` 用 `typeof a[0]==='string'`，引擎把字面量包成 `{str:…}` |
| `=ISBLANK("")` | 0 | 1 | 同上，`a[0]===''` 恒假 |
| `=ISNUMBER("5")` | 0（碰巧对） | 0 | `String({str:'5'})` 得 `[object Object]`，结论对但实现脆弱 |

**系统性解法**：给 `FN` 加一个 `unwrap(v)` 前置（`{str}` → 字符串、`{range}` → 首值/数组），所有函数统一走它，而不是逐个打补丁。

### P1-3 凭据泄漏封堵 ✅ 已完成（随合并引入）

- `20-nodecanvas.js` 数据库节点密码字段改为 `t:'password'` → 渲染为 `type="password"` 且 `autocomplete="new-password"`
- 新增 `ncStripSecrets(f)`：保存 / 导出 / 生成分享码时剔除所有匹配 `/pass|pwd|secret|token|credential/i` 的字段

**验收**：`node test/security.assert.js` 第 3 项。

### P1-4 本地服务加固 ✅ 已完成（随合并引入）

`server/server.py`：Origin 白名单（仅放行无 Origin、`Origin: null` 与本机回环来源，跨站请求返回 403 并记警告日志）+ 请求体上限 16 MB 返回 413。

**验收**：`python3 test/server.assert.py`（4 项：跨站 403 / 回环 200 / 超限 413 / 版本）。

### P1-5 XSS 点清理 ✅ 已完成（随合并引入）

`04-render.js` 与 `22-errorlog.js` 的 `esc()` 均已转义 `"` 与 `'`；`21-bootstrap.js` 的 `translateDlg` 改为 `esc(infoText())` 后才进 `value="…"` 属性。

**验收**：`node test/security.assert.js` 第 1、2 项。

---

## P2 · 工程卫生

| # | 任务 | 状态 |
|---|---|---|
| P2-1 | 文档对齐：删除虚构 e2e 声明、修正规模/分支/提交号 | ✅ 随 `docs/project.md` 一并落地 |
| P2-2 | `LICENSE`（MIT）+ `vendors/README.md`（ECharts Apache-2.0 归属）+ `.gitignore` 补 `__pycache__/`、`*.pyc`、`*.pyo` | ✅ 已合并 |
| P2-3 | `项目文档.md` → `docs/project.md`（消除中文文件名） | ✅ 已完成 |

---

## P3 · 规模化（30 万行）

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

## 合并记录（2026-12-11）

从 `~/Downloads/ReScrub-light-bd-202612112150` 合并进当前分支的领先资产：

**代码改进**：`04-render.js` / `22-errorlog.js` 的 `esc()` 转义引号；`21-bootstrap.js` 的 `translateDlg` 转义单元格原文；`05-formula.js` 的 6 项公式修正；`20-nodecanvas.js` 的密码遮蔽与 `ncStripSecrets()`；`server/server.py` 的 Origin 白名单与 16 MB 上限；`index.html` 的加载期自检与可见错误卡片。

**资产**：`LICENSE`、`vendors/README.md`、`docs/project.md`（取代根目录中文名文档）。

**测试体系**：`test/smoke.js`（jsdom 真机加载）、`guard.assert.js`（故障注入）、`security.assert.js`、`server.assert.py`、`formula.assert.js`、`bench.js`、`ci.sh`。

**合并时处理掉的备份自身缺陷**：

1. `05-formula.js` 中 `throwErr`/`toDate`/`datePart` 整块粘贴了两遍（各声明两次）——已删除重复块；这类问题 `node --check` 查不出来，因为 `function` 声明在非严格模式下允许重复。
2. 备份的 `pivotDlg` 被 `13-commands.js` 三处引用却未定义（点「数据透视表」只会提示「对话框不存在」）——当前分支的 `11-dialogs.js` 已实现该对话框，合并后断链消失。
3. 备份的 `renameSheetDlg` / `zoomDlg` 是死代码（全树无 `openDialog` 调用，实际走 `13-commands.js` 的 `openRenameDialog()`）——**未引入**。
4. 备份的 `condFmtDlg` 在 `11-dialogs.js` 与 `18-conditional.js` 重复注册——**未引入**（当前分支仅由 `18-conditional.js` 注册一次）。

**保留的当前分支独有能力**：`pivotDlg` 与 `dlgEscAttr()`；`test/bench.js` 的目标值与 `--baseline` 劣化检出；`test/dialog-probe.js` 对话框体检探针；`docs/task-plan.md` 与 `docs/naming-convention.md`。

---

## 下一步建议

按性价比排序：**P1-2 剩余的 7 项公式缺陷**（`unwrap()` 一次性解决大部分，已有 xfail 当验收表）→ **P3-S1 止血**（差分撤销 + 视口二分，三天内让 30 万行从「不能用」变「敢用」）→ 其余。