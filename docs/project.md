# ReScrub-light · 项目文档

| 条目 | 说明 |
|---|---|
| 项目名称 | ReScrub-light（工程目录 `ReScrub-light/`） |
| 项目定位 | 纯前端的电子表格界面复刻，打开即是一套仿 WPS 表格的工作簿，默认空白，可真实录入与计算 |
| 交付形态 | ① 单文件版 `ReScrub-light.html`（自包含）；② 模块化工程版 `ReScrub-light/` |
| 技术栈 | 原生 HTML5 / CSS3 / JavaScript，图表用 ECharts 5.6.0（本地化至 `vendors/`） |
| 运行环境 | Chrome / Edge 等现代浏览器；**无需服务器、无需构建、可断网运行** |
| 工程规模 | 22 个 JS + 11 个 CSS + 入口 HTML，约 11215 行 |
| 版本管理 | Git 仓库（分支 `main`），当前提交 `72f7b2d` |
| 文档版本 | v1.1（与提交 `72f7b2d` 对应） |
---

## 一、项目概览

### 1.1 这个项目是什么

一套用原生前端技术实现的电子表格界面，视觉与交互对照 WPS 表格复刻：标题栏、选项卡、功能区、公式编辑栏、行列网格、工作表标签栏、状态栏，以及右侧任务窗格。

它不是"图片式的界面皮肤"，而是**带真实数据模型的可运行表格**：单元格可录入文字、数字、公式，公式会即时求值；行列可增删、格式可设置、图表可插入、操作可录制回放。

### 1.2 两种交付形态的关系

- **单文件版**：HTML / CSS / JS / 图表库全部内嵌在一个 `.html` 文件里（约 1.5 MB），拷到任意电脑双击即用，适合直接使用与转发。
- **工程版**：同一套功能按职责拆成 11 个 CSS、22 个 JS 模块，并补齐全中文维护注释，适合继续开发。两版行为一致。

### 1.3 运行方式

| 形态 | 操作 |
|---|---|
| 单文件版 | 双击 `ReScrub-light.html` |
| 工程版 | 双击 `ReScrub-light/index.html`（保持目录结构，勿改名或调序） |

脚本采用「普通 `<script>` 顺序加载」而非 ES Module，因此 `file://` 协议下可直接运行；图表库放在本地 `vendors/`，断网也能出图。

另有一个**可选**的本地 Python 数据增强服务（`server/server.py`）：不启动它界面照常使用，启动后可借助 pandas 做更重的统计、透视、排序与去重，详见 3.10 与 4.12。

### 1.4 能力边界（先说清楚）

- 不解析真实的 `.xlsx` 文件（仅演示级 XML 解析）；数据常驻浏览器内存，刷新或关闭页面即回到空白工作簿，但「保存」已真落盘 IndexedDB，「数据恢复」可取回本浏览器已存版本。
- 宏、云字体、模板库、PDF 转换、数据恢复、插件中心等命令点击后仅给出界面提示，不产生真实外部调用。
- 单元格上限 **500 行 × 100 列**（`MAXR` / `MAXC`）。
- 公式引擎为演示级实现，覆盖常见运算符与 62 个内置函数，不含动态数组、数组公式等高级特性。

---

## 二、架构与模块说明

### 2.1 分层架构

```
┌─────────────────────────────────────────────────────────┐
│  index.html        入口：挂载样式与脚本 + 界面 DOM 骨架    │
├─────────────────────────────────────────────────────────┤
│  样式层  css/01 → 02 → 03 → 04 → 05                      │
│          设计令牌 → 骨架布局 → 浮层 → 功能区加固 → 侧栏     │
├─────────────────────────────────────────────────────────┤
│  基础层  js/core      工具函数 + SVG 图标库            │
│  数据层  js/model     工作簿数据模型（纯数据，无 DOM）   │
│  渲染层  js/render    网格渲染、选区、状态栏同步         │
│  计算层  js/formula   公式词法/语法分析与求值           │
│  交互层  js/interaction  选区、拖拽、单元格编辑          │
│  历史层  js/history   快照撤销重做 + 剪贴板             │
│  结构层  js/structure 行列增删、格式、工作表标签         │
│  配置层  js/ribbon    功能区数据；js/menu 菜单数据    │
│  分发层  js/actions   runAction 统一入口 + 缩放自适应    │
│  应用层  js/dialogs 对话框；js/charts 图表与辅助      │
│          js/commands 各选项卡命令实现                   │
│  侧栏层  js/sidepanel 任务窗格 + 操作记录器              │
│  公式层  js/formulahelp 补全 / 参数提示 / 鼠标拾取       │
│  后端层  js/backend   可选本地数据增强服务客户端         │
│  填充层  js/fill     单元格数据填充引擎                 │
│  规则层  js/conditional 条件格式规则匹配与渲染           │
│  流程层  js/flows    流程库与流程管理（导入导出/复现）   │
│  节点层  js/nodecanvas 节点工作区（画布+预览+分隔条）    │
│  启动层  js/bootstrap 初始化、全局事件、快捷键、boot()   │
└─────────────────────────────────────────────────────────┘
```

### 2.2 界面骨架（index.html）

`body` 内的 `.wps` 容器按六个横段自上而下排列：

| 顺序 | 元素 | 关键 id | 说明 |
|---|---|---|---|
| 1 | `header.tbar` | `#btnSave` `#btnUndoTop` `#btnRedoTop` `#fileName` `#globalSearch` `#btnRecord` `#btnShare` `#btnSetting` `#btnHelp` | 标题栏：保存/撤销/重做、工作簿名、功能搜索框、开始记录、分享、设置、帮助、窗口控制 |
| 2 | `nav.tabbar` | `#tabbar` | 选项卡（由 `TAB_LIST` 渲染） |
| 3 | `div.rbwrap` | `#ribbon` `#rbToggle` | 功能区与折叠按钮 |
| 4 | `div.fbar` | `#nameBox` `#fxBtn` `#fxInput` `#fxSuggest` `#fxTip` | 名称框 + `ƒx` 插入函数 + 编辑栏；`#fxSuggest` 为函数候选下拉、`#fxTip` 为参数提示浮层（见 3.9） |
| 5 | `div.sheet-area` | `#gwrap` `#sidePanel` | 左侧网格（含 `#colHeads` `#rowHeads` `#gscroll` `#gcanvas`）与右侧任务窗格 |
| 6 | `div.stabs` + `footer.sbar` | `#stabsList` `#addSheet` `#statInfo` `#zoomRange` `#adaptBtn` | 工作表标签栏与状态栏 |

右侧任务窗格（`aside#sidePanel`）内含三个面板：`data-pane="record"`（记录）、`format"`（格式）、`info"`（信息），面板 id 前缀分别为 `rec*` / `sp*` / `info*`。

### 2.3 样式模块（css/，按序加载）

| 文件 | 行数 | 职责 |
|---|---|---|
| `tokens-base.css` | 38 | 设计令牌（`:root` 变量：`--brand` 主绿、`--line` 边框、`--ribbon-h` 功能区高度等）与基础重置 |
| `layout.css` | 138 | 界面骨架六段布局、网格区、表头、状态栏 |
| `overlays.css` | 74 | 菜单、对话框、右键菜单、气泡提示、浮动窗等浮层 |
| `ribbon-extra.css` | 33 | 功能区补充控件样式 + **布局加固**（见 5.4） |
| `sidepanel.css` | 79 | 右侧任务窗格（记录 / 格式 / 信息）样式 |
| `formulahelp.css` | 49 | 公式助手候选下拉 / 参数提示浮层 / 数据增强面板样式 |
| `fill.css` | 25 | 单元格数据填充：自动填充选项浮钮（`.fillopts`）样式 |
| `conditional.css` | 27 | 条件格式：数据条 / 色阶 / 图标集 / 规则管理面板样式 |
| `flows.css` | 65 | 流程管理：流程库面板 / 流程卡片 / 导入导出区样式 |
| `nodecanvas.css` | 152 | 节点工作区：无限画布 / 节点卡片与连线端口 / 分组节点库（搜索框 / 分组标题）/ 预览窗口（列标行 / 行号 / 数值列 / 统计栏）/ 布局工具条（整理 / 网格 / 吸附 / 重置）/ 右键菜单 / 分隔条 / 文件来源样式 |
| `errorlog.css` | 60 | 错误与运行日志：状态栏日志徽标（`.lg-badge` / `.has-err`）/ 日志中心面板（`.lg-win` 级别筛选 `.lg-lv`、搜索 `.lg-sp`、行 `.lg-row` 与 `.lg-det` 堆栈、后端视图 `.lg-back`）样式 |

### 2.4 脚本模块（js/，按序加载）

| 序号 | 文件 | 行数 | 职责 | 关键对外符号 | 依赖 |
|---|---|---|---|---|---|
| 01 | `core.js` | 197 | 基础工具与图标库 | `$` `$$` `el` `toast` `clamp` `I` `ico` | — |
| 02 | `ribbon.js` | 272 | 功能区数据与渲染 | `RIBBON` `TAB_LIST` `B/S/T` `renderRibbon` | 01 |
| 03 | `model.js` | 71 | 表格数据模型（纯数据） | `sheets` `curSheet` `CS` `getCell` `cw` `rh` `layout` `colName` `refOf` | — |
| 04 | `render.js` | 247 | 网格渲染与视图同步 | `renderGrid` `fmtValue` `cellCSS` `updateStatusStat` `syncFxBar` | 01、03 |
| 05 | `formula.js` | 334 | 公式引擎 | `tokenize` `evalFormula` `FN` `recalcAll` `setCellInput` | 03 |
| 06 | `interaction.js` | 309 | 选区、填充手柄（含双击判定）、单元格编辑 | `hitFromEvent` `setSel` `startEdit` `commitEdit` `doFill` | 01、03、04、05 |
| 07 | `history.js` | 202 | 撤销重做与剪贴板 | `snapshot` `restore` `pushUndo` `undo` `redo` `copySel` `pasteClip` | 03、04、06 |
| 08 | `structure.js` | 133 | 行列结构、格式、工作表标签 | `insertRows` `deleteCols` `applyFormat` `renderSheetTabs` | 01、03、04、07 |
| 09 | `menu.js` | 429 | 弹出菜单系统 | `showMenu` `showMenuFrom` `MENUS` | 01、02 |
| 10 | `actions.js` | 178 | 动作分发、缩放与自适应 | `runAction` `zoomTo` `applyAdaptiveScale` `SYS_CFG` `applySysCfg` | 01、03、04、09 |
| 11 | `dialogs.js` | 623 | 对话框系统与系统设置 | `openDialog` `infoDlg` `DIALOGS` `sysCfgBody` `collectSysCfg` | 01、02、03、10 |
| 12 | `charts.js` | 410 | 查找/排序/打印辅助 + 图表浮层 + 动作表第一批 | `doFind` `doSort` `addChartWindow` `addFloatBox` `ACTIONS`（42 项） | 11 |
| 13 | `commands.js` | 295 | 各选项卡命令实现（动作表续篇） | `ACTIONS`（`Object.assign` 追加约 190 项）、`addNewSheet` | 12 |
| 14 | `sidepanel.js` | 473 | 任务窗格与操作记录器 | `setPaneVisible` `switchPane` `syncSidePane` `Recorder` | 10、12 |
| 15 | `formulahelp.js` | 395 | 公式助手：函数说明、候选补全、参数提示、鼠标拾取 | `FX_FN` `FX_DEFAULT` `fxMatch` `fxWordAt` `fxFnCtx` `fxHelpKey` `fxHelpInput` `fxHelpHide` `fxPickDown` `fxPickUp` `fxEditingBar` | 05、06、07 |
| 16 | `backend.js` | 434 | 可选本地数据增强服务客户端 | `BE` `beCall` `beParseCsv` `beCsv` `openDataBoostDlg` `initBackend` | 01、10 |
| 17 | `fill.js` | 531 | 单元格数据填充引擎 | `fillGenSeries` `fillSeriesRun` `fillHandleStart` `fillHandleRelease` `fillAutoInfo` `fillCmd` `flashFillRun` `fillRerunMode` `showFillOptions` `hideFillOptions` `initFill` | 03、05、06 |
| 18 | `conditional.js` | 665 | 条件格式（突出显示 / 数据条 / 色阶 / 图标集 / 规则管理） | `cfMatch` `condPaint` `openCondRulesDlg` `initConditional` | 03、04、07、09、11 |
| 19 | `flows.js` | 522 | 流程库与流程管理（步骤导入导出 / 分享复现 / 流程包） | `flowsLoad` `flowsWrite` `flowPackFromRecorder` `flowParseText` `flowLoadToRecorder` `flowShareCode` `openFlowsMgr` `initFlows` | 03、05、07、09、11、14 |
| 20 | `nodecanvas.js` | 2483 | 节点工作区（42 个 Excel 操作节点 / 分组节点库 + 拖拽连线 + 拓扑执行 + 数据源接文件 + 表头行数 + 节点自适应 + 布局便捷工具 + 上 60% 预览窗口 + 预览列标） | `NC` `NC_CATS` `NC_TYPES` `NC_MULTI` `ncRenderPalette` `ncPalGroups` `ncRenderPalGroups` `ncApplyNode` `ncApplyMulti` `openNodeWorkspace` `closeNodeWorkspace` `ncAddNode` `ncRun` `ncAddEdge` `ncDelEdge` `ncTopo` `ncPickFile` `ncUnzipXlsx` `ncHeadRows` `ncFieldShow` `ncRenderPreview` `ncZoomFit` `ncAutoLayout` `ncSnapAllToGrid` `ncResetView` `ncToggleSnap` `ncShowMenu` `initNodeCanvas` | 01、03、04、19 |
| 21 | `bootstrap.js` | 499 | 初始化、全局事件与快捷键、启动入口（每个阶段独立兜底） | `initTabs` `initRibbon` `initSidePanel` `initFormulaHelp` `initFill` `initConditional` `initFlows` `initNodeCanvas` `initBackend` `boot` `S2T/T2S` | 其余全部 |
| 22 | `errorlog.js` | 446 | 全局错误捕获、控制台镜像与运行日志中心（`RSLog` / 日志面板 / 后端日志视图） | `RSLog` `initErrorLog` `ACTIONS.runLog` `ACTIONS.clearLog` `ACTIONS.uploadLog` | 01、10 |

### 2.5 加载顺序与依赖约定（重要）

1. **编号即加载顺序**，不可调换；依赖一律「向后依赖」，只引用编号更小的文件。
2. 跨文件的顶层 `const / let` 共享同一个全局作用域，因此**函数之间可以互相调用**；但**顶层立即执行的语句只能引用编号更小的文件里的定义**，否则报 `undefined is not a function`。
3. `sidepanel.js` 在加载时**包装**四个全局入口以捕获操作：`runAction` / `setCellInput` / `undo` / `redo`，并包装 `renderGrid` 以便重绘后同步侧栏。它们必须是**可写绑定**（现有写法都是全局 `function` 声明，满足条件）；若把其中任何一个改成 `const` 箭头函数，包装会失效。
4. 新增文件取下一个未占用编号，当前最大为 `errorlog.js`。

### 2.6 核心数据结构

工作簿 = `sheets` 数组 + `curSheet` 下标，取当前表用 `CS()`。

**工作表对象**（`mkSheet`，见 `model.js`）：

```js
{
  name: 'Sheet1',
  cells: {},               // 稀疏表：键 "行_列"（"0_0" 即 A1），值为单元格对象
  cw: {}, rh: {},          // 自定义列宽 / 行高，键为列号 / 行号
  merges: [],              // 合并区域 [{r1,c1,r2,c2}]
  freeze: { r: 0, c: 0 },  // 冻结行列数
  filters: {}, dv: {},     // 筛选状态、数据验证规则
  conds: [],               // 条件格式规则
  sel: { r1, c1, r2, c2 }, // 选区
  active: { r, c },        // 活动单元格
  gridlines: true, headingsOn: true
}
```

**单元格对象**：`{ v: 显示值, f: 原始输入（公式原文）, s: 样式, cmt: 批注 }`

**样式对象 `s` 字段**（见 `render.js` 的 `cellCSS`）：

| 字段 | 含义 | 字段 | 含义 |
|---|---|---|---|
| `ff` | 字体名 | `al` | 水平对齐（left/center/right） |
| `sz` | 字号 | `va` | 垂直对齐 |
| `b` `i` `u` `st` | 加粗 / 倾斜 / 下划线 / 删除线 | `wrap` | 自动换行 |
| `col` `bg` | 字体色 / 填充色 | `fmt` `dp` | 数字格式名 / 小数位 |

**关键常量**（`model.js`）：`MAXR = 500`、`MAXC = 100`、`ROW_H = 22`、`COL_W = 72`、`HEAD_W = 46`、`HEAD_H = 23`。行列尺寸统一走 `cw(c)` / `rh(r)`，会自动乘显示比例 `viewScale`。

**系统配置 `SYS_CFG`**（`actions.js`）默认值：

```js
{
  zoomMode: 'shrink',        // 自适应缩放策略：shrink / full / off
  gridlines: true, editbar: true, headings: true, statusbar: true, ribbon: true, tabs: true,
  defaultFont: '微软雅黑', defaultSize: '11',
  enterMove: 'down', wrapText: false, showZero: true, warnOverwrite: true,
  autoSave: false, autoSaveMin: 10, backupPath: 'C:\\Users\\WPS\\Backup',
  lang: '中文（简体）', startup: '开始页', anim: true
}
```

### 2.7 关键机制

**渲染管线**：数据改动 → `scheduleRender()` 合并请求 → `renderGrid()` 重绘可视区（`visCols()` / `visRows()` 只画视口内的单元格）+ `syncHeads()` 同步表头 + `renderSelection()` 画选区与填充柄 + `updateStatusStat()` 更新状态栏统计 + `syncFxBar()` 同步编辑栏 → 侧栏 `syncSidePane()`。

**公式引擎**（`formula.js`）：`tokenize()` 词法分析（数字、字符串、区域引用、运算符、函数名、括号）→ `evalFormula()` 递归下降求值，运算符优先级 `&` < 比较 < `+ -` < `* /` < `^`；取值经 `refValue` / `rangeValues` / `cellValue`，用 `stack` 做循环引用保护；`recalcAll()` 迭代 4 次处理依赖链。

**历史快照**（`history.js`）：`snapshot()` 把整簿序列化为 JSON（下划线开头的临时字段不入快照），`pushUndo()` 压栈，`undo()` / `redo()` 通过 `restore()` 整体还原。撤销栈、重做栈为模块级数组。

**动作分发**（`actions.js`）：所有功能区按钮与菜单项都带 `data-act`，点击后统一走 `runAction(id, ctx)`——先匹配 `zoom:` / `fnPick:` / `ts_` / `cs` 前缀，再查 `ACTIONS` 表；找不到则用 `labelOfAction(id)` 反查中文名给出「不可用」提示。

**自适应缩放**（`actions.js`）：基准设计尺寸 `ADAPT_BASE = { w: 1366, h: 768 }`，`applyAdaptiveScale()` 按窗口尺寸换算整体缩放 `uiScale`；`adaptMode` 三种策略——`shrink`（仅缩小，默认）、`full`（完全自适应，可放大）、`off`（关闭）。

**操作记录器**（`sidepanel.js`）：包装四个入口捕获操作，详见第三章 3.8。

---

## 三、功能清单与操作记录

### 3.1 选项卡与功能区分组

共 **10 个选项卡**（`TAB_LIST`）。「文件」为特殊入口（弹出文件菜单，无功能区内容），其余 9 个选项卡的功能区分组如下：

| 选项卡 | 分组 | 主要命令 |
|---|---|---|
| 文件 | 文件菜单 | 新建、打开、保存、另存为、输出 PDF/图片、导出 CSV、文件加密、打印、备份与恢复、选项设置、系统设置、退出 |
| 开始 | 剪贴板 | 粘贴（下拉变体）、剪切、复制、格式刷 |
| 开始 | 字体 | 字体/字号下拉、加粗、倾斜、下划线、删除线、字体颜色、填充颜色、拼音指南、增大/缩小字号、清除格式 |
| 开始 | 对齐 | 左/中/右对齐、自动换行、合并居中（下拉）、顶端/垂直居中/底端对齐、增加/减少缩进、文字方向、旋转文字、缩小字体填充 |
| 开始 | 数字 | 数字格式下拉（12 种）、货币、百分比、千位分隔、增加/减少小数位、日期、时间 |
| 开始 | 样式 | 条件格式、套用表格样式、单元格样式（均为下拉） |
| 开始 | 单元格 | 插入、删除、格式（均为下拉） |
| 开始 | 编辑 | 自动求和、填充、清除、排序、查找（后四者为下拉） |
| 插入 | 插入对象 | 数据透视表、表格、图片、形状、图标、图表、文本框、艺术字、符号、公式 |
| 插入 | 页眉页脚 | 页眉页脚、页眉、页脚、页码 |
| 插入 | 链接与对象 | 超链接、批注、对象、屏幕截图、迷你图 |
| 页面布局 | 页面设置 | 纸张大小、纸张方向、页边距、打印区域、打印标题、背景 |
| 页面布局 | 打印与视图 | 打印预览、打印、分页预览、页面视图、网格线、标题、缩放 |
| 页面布局 | 工作表选项 | 显示网格线、显示标题、显示编辑栏 |
| 公式 | 函数库 | 插入函数、自动求和、最近使用、财务、逻辑、文本、日期与时间、查找与引用、数学与三角函数、统计、其他函数 |
| 公式 | 定义的名称 | 名称管理器、定义名称、用于公式、粘贴名称、根据所选内容创建 |
| 公式 | 公式审核 | 追踪引用单元格、追踪从属单元格、移去箭头、显示公式、错误检查、公式求值、监视窗口、重新计算 |
| 公式 | 计算 | 计算选项、开始计算 |
| 数据 | 排序与筛选 | 排序、筛选、升序、降序、清除、重新应用、高级筛选 |
| 数据 | 数据工具 | 分列、智能填充、数据验证、合并计算、模拟分析、数据透视表 |
| 数据 | 分级显示 | 组合、取消组合、分类汇总、显示/隐藏明细数据 |
| 审阅 | 校对 | 拼写检查、信息检索、翻译、中文简繁转换 |
| 审阅 | 批注 | 新建批注、删除批注、上一条、下一条、显示所有批注 |
| 审阅 | 保护 | 保护工作表、保护工作簿、允许编辑区域、保护并共享工作簿 |
| 审阅 | 更改 | 共享工作簿、突出显示修订、接受修订、拒绝修订、工作簿统计信息 |
| 视图 | 工作簿视图 | 普通、分页预览、页面视图、自定义视图 |
| 视图 | 显示 | 编辑栏、网格线、标题、显示比例、任务窗格、全屏显示 |
| 视图 | 窗口 | 新建窗口、全部重排、并排比较、同步滚动、拆分、冻结窗格、隐藏/取消隐藏/切换窗口 |
| 视图 | 宏 | 宏、录制宏、查看宏、宏安全性 |
| 工具 | 效率工具 | 数据恢复、备份中心、PDF 工具、表格工具 |
| 工具 | 扩展 | 插件中心、加载项、宏编辑器 |
| 工具 | 设置 | 选项设置、系统设置、检查更新、反馈、上传日志 |
| 帮助 | 帮助与支持 | 帮助中心、快捷键指南、在线客服、意见反馈、关于 |

### 3.2 内置公式函数（62 个）

| 分类 | 函数 |
|---|---|
| 数学与三角 | `SUM` `PRODUCT` `SUMPRODUCT` `ABS` `INT` `ROUND` `ROUNDUP` `ROUNDDOWN` `MOD` `POWER` `SQRT` `SIGN` |
| 统计 | `AVERAGE` `AVG` `MAX` `MIN` `COUNT` `COUNTA` `COUNTBLANK` `MEDIAN` `LARGE` `SMALL` `RANK` `STDEV` |
| 条件统计 | `SUMIF` `COUNTIF` `AVERAGEIF` |
| 逻辑 | `IF` `AND` `OR` `NOT` `IFERROR` |
| 文本 | `LEN` `LEFT` `RIGHT` `MID` `UPPER` `LOWER` `PROPER` `TRIM` `CONCATENATE` `CONCAT` `TEXTJOIN` `REPT` `SUBSTITUTE` `FIND` `VALUE` `TEXT` |
| 日期与时间 | `TODAY` `NOW` `YEAR` `MONTH` `DAY` `DAYS` |
| 查找与引用 | `VLOOKUP` `ROW` |
| 信息 | `ISBLANK` `ISNUMBER` `ISTEXT` |

「插入函数」对话框另按财务、逻辑、文本、日期与时间、查找与引用、数学与三角函数、统计、工程、信息、兼容性、Web 等 12 个分类展示函数名与说明（说明表见 `charts.js` 的 `fnDescOf`）。编辑栏里的即时提示另有一份更全的帮助表 `FX_FN`（72 项，含参数个数与逐参说明），见 3.9。

### 3.3 对话框清单（`DIALOGS` 共 57 支）

`dialogs.js` 的 `DIALOGS` 注册表当前共 **57 支**对话框，按用途分三组：

- **主入口 22 支**：关闭工作簿、设置单元格格式、查找、替换、自定义排序、自动筛选、数据验证、新建格式规则、插入函数、名称管理器、插入图表、页面设置、显示比例、重命名工作表、插入超链接、批注、定位、符号、分列向导、关于 WPS 表格、快捷键指南、保护工作表。
- **条件格式分支 11 支**：大于、小于、介于、等于、文本包含、发生日期、重复值、10 个最大的项、10 个最小的项、图标集、管理规则。
- **工具与系统 24 支**：序列、选择性粘贴、插入单元格区域、标准列宽、移动或复制工作表、高级筛选、页眉页脚设置、打印标题、插入图片、公式编辑器、新建名称、公式求值、合并计算、方案管理器、单变量求解、模拟运算表、分类汇总、翻译、数据恢复、备份中心、系统设置、选项设置、意见反馈、功能说明。

每支对话框结构：`{ title, width, body() → HTML, foot[] → 按钮 }`，通过 `openDialog(name, ctx)` 弹出。

### 3.4 下拉菜单清单

`menu.js` 的 `MENUS` 覆盖：粘贴、合并、插入单元格、删除单元格、单元格格式、填充、清除、排序、查找、条件格式、表格样式、单元格样式、插入函数、其他函数、自动求和、计算选项、用于公式、粘贴名称、错误检查、模拟分析、数据透视表、组合、取消组合、翻译、简繁转换、保护工作簿、允许编辑、修订、显示比例、冻结窗格、全部重排、切换窗口、宏、PDF 工具、表格工具、加载项、页眉页脚、图片、形状、图表、文本框、艺术字、符号、公式、插入表格、图标库等。

菜单项支持字段：`label` 文本、`icon` 图标、`act` 动作 id、`key` 快捷键提示、`sep` 分隔线、`title` 分组标题、`menu` 子菜单、`disabled` 禁用。

### 3.5 图标与工具栏

- 标题栏：保存、撤销、重做、工作簿名（点击重命名）、功能搜索框、**开始记录**、分享、设置、帮助、窗口控制。
- 状态栏：选区统计（`#statInfo`）、普通视图 / 分页预览 / 页面视图切换、任务窗格开关、**自适应**按钮、缩放滑杆（50%–200%）与比例显示。

### 3.6 任务窗格三个面板

| 面板 | 内容 |
|---|---|
| 记录 | 记录开关状态灯、步数统计、步骤列表（**倒序**）、停止记录 / 清空 / 复制 / 导出 |
| 格式 | 字体、字号、加粗/倾斜/下划线/删除线、字体色/填充色、六向对齐、数字格式、清除格式、自动换行（可直接改选区格式） |
| 信息 | 活动单元格（地址/内容/公式/数据类型）、当前选区（范围/行列数/求和/平均值/计数/最值）、工作表（名称/已用单元格/行列上限） |

三处入口可开关窗格：顶栏 `#btnRecord`、状态栏 `#paneBtn`、「视图 → 显示 → 任务窗格」。窗格宽度默认 302px，拖左边缘可在 **220~620px** 间调整；收起时只给 `.sheet-area` 加 `pane-off` 类，不销毁 DOM。

### 3.7 图表与浮动对象

选中数据区后可插入**柱形图、折线图、饼图、条形图、散点图、雷达图**，以可拖动、可缩放的浮层呈现（`addChartWindow`）。另有文本框、形状、图片、艺术字、符号、超链接、页眉页脚、迷你图等入口。

### 3.8 操作记录器（重点：记录格式与删除规则）

**开启方式**：顶栏「开始记录 / 停止记录」、窗格底部「停止记录」、「视图 → 宏 → 录制宏」。

**捕获来源**：包装四个全局入口——`runAction`（功能区与菜单命令）、`setCellInput`（单元格输入，同一批写入自动合并为一条）、`undo` / `redo`。

**记录条目字段**：

```js
{ id, n: 序号, t: 时间, kind, text, op, pre }
```

| 字段 | 说明 |
|---|---|
| `id` | 条目唯一标识（删除时按 id 定位） |
| `n` | 操作步号，**只增不减**，删除某条后其余序号不重排 |
| `t` | 时间戳 `HH:MM:SS` |
| `kind` | 类型：`sys` / `cmd` / `input` / `undo` / `redo` |
| `text` | 该步的中文描述 |
| `op` | 仅 `cmd` / `input` 附带（当前保留备用） |
| `pre` | 该步执行前的整簿快照，`cmd` / `input` / `undo` / `redo` 四类都附带 |

**五种记录类型**（`REC_TAG`）：`sys` 记录、`cmd` 命令、`input` 输入、`undo` 撤销、`redo` 重做。

**显示与导出**：列表**倒序显示**——最新一步固定在最上方；「复制」与「导出 txt」的内容同样为倒序，格式为 `#步号 时间 [类型] 描述`（`\r\n` 换行）。

**删除规则（截断式）**：每条记录右侧有「×」按钮（`.rec-del`），调用 `Recorder.remove(id)`。删除第 k 步时，**第 k 步及其后的所有步骤一并删除**——例如共 10 步删第 7 步，则第 7、8、9、10 步全部消失；表格 `restore` 到该步执行之前的快照，被删步骤的效果全部消失，后续步骤**不再重放**。

- 回退点优先取该步自己的 `pre`；该步若是标记类（`sys`，无 `pre`），取其后第一个带 `pre` 的步骤的快照（两者指向同一个「该步之前」状态）。
- 删除前的整簿状态会 `pushUndo()`，误删可按 **Ctrl+Z** 撤回（但记录列表里的条目不会恢复）。
- 若该 `sys` 步骤之后没有带 `pre` 的步骤，删除时只移除记录文本、不改动表格。

**上限与持久化**：列表最多保留 **300 条**；单条回退快照超过 **400000 字节**（`REC_PRE_MAX`）时该步只保留记录、不再具备回退能力；记录面板里的当前步骤保存在内存中，刷新即清空，需要留存请用「导出」；但已存进**流程库**的流程会持久保存在浏览器本地（`localStorage`，键名见 flows.js），刷新与重开都还在。

**新增一种记录类型**：在 `REC_TAG` 加键值，再在相应位置调用 `Recorder.note(kind, 描述, { pre })`。

---

### 3.9 公式助手（函数提示、自动补全与鼠标拾取）

`formulahelp.js` 接管编辑栏（`#fxInput`）与单元格内编辑框的按键，只要内容以
`=` 开头就生效：

| 能力 | 触发 | 行为 |
|---|---|---|
| 函数候选下拉 | 输入函数名字母 | `#fxSuggest` 弹出，前缀命中的排最前，默认选中第 1 条；`↑ / ↓` 换项、`Enter` / `Tab` 采纳、`Esc` 收起 |
| 自动补全 | 采纳候选 | 补成 `=SUM()` 并把光标停在括号内，随后立刻给出参数提示 |
| 参数提示 | 光标处于函数括号内 | `#fxTip` 显示当前参数名与函数说明，当前参数高亮，输入 `,` 自动推进到下一个参数 |
| 右括号跳过 | 光标后已是 `)` | 再输 `)` 只把光标右移一位，不重复插入 |
| 鼠标拾取 | 编辑公式时点选或拖选单元格 | 把 `A1`、`A1:B2` 形式的引用插到光标处；编辑栏与单元格内编辑均可拾取，焦点不丢失，松手后选区还原 |

对外符号：`FX_FN`（帮助表，72 项）、`FX_DEFAULT`（默认常用清单，12 项）、
`fxMatch`、`fxWordAt`、`fxFnCtx`、`fxHelpKey`、`fxHelpInput`、`fxHelpHide`、
`fxPickDown`、`fxPickUp`、`fxEditingBar`。

> 拾取要真正可用，依赖两条实现约定：① 单元格渲染进独立的 `#gridLayer` 图层
> （`renderGrid()` 只重建这一层），正在编辑的输入框不会被 `innerHTML` 重绘清掉，
> 焦点与光标位置得以保留；② `fxEditingBar()` 同时判定编辑栏 `#fxInput` 与单元格内
> 编辑框 `editbox` 两种焦点，命中时 `syncFxBar()` 跳过覆盖、不写入活动单元格内容。
> 另外 `fxPickDown` 会先存下拾取前的选区，`fxPickUp` 插入引用后还原，编辑上下文不跳走。
>
> 参数提示气泡 `.fx-tip` 设了 `pointer-events:none`，只作提示、不拦截鼠标，
> 否则它会挡住编辑栏下方那几行网格，让点选拾取失效。

### 3.10 数据增强与本地后端服务（可选）

「数据」选项卡的**数据增强**按钮打开面板（`openDataBoostDlg()`），共 8 个按钮：
检测本地服务、导入 CSV 到表格、导出当前工作表 CSV，以及 4 个依赖后端的操作
——选区描述统计、选区透视汇总、选区按首列排序、选区去除重复行。

- 服务地址 `BE.url`，默认 `http://127.0.0.1:8765`。
- 未连接时 4 个后端操作自动置灰；CSV 解析与拼装等前端兜底能力不受影响
  （`beParseCsv` / `beCsv`）。
- 后端本体是 `server/server.py`（Python 3.13，pandas 可选），只监听回环地址，
  接口 8 个：`/api/health`、`/api/stats`、`/api/pivot`、`/api/sort`、`/api/dedup`、
  `/api/csv/parse`、`/api/csv/build`、`/api/describe`。

---

### 3.10.1 数据库网关与数据库节点（可选）

- 服务端（`server/server.py`）：新增 `GET /api/db/types` 与 `POST /api/db/test`、`/api/db/tables`、`/api/db/query`。
- 支持的数据库：SQLite（标准库开箱可用）、DuckDB、MySQL / MariaDB、PostgreSQL、SQL Server、Oracle、ClickHouse、达梦、MongoDB；其余需本机 `pip install` 对应驱动。
- 前端入口一：节点工作区的「数据库」节点（`nodecanvas.js`），连接参数 + 测试连接 / 数据表 / 载入数据，结果进流水线。
- 前端入口二：数据选项卡 · 数据工具 →「数据库」对话框（`backend.js`），查询结果可写入当前工作表。
- 查询只返回列名与数据；SQL 只填一个表名时会自动补成 `SELECT * FROM 表名`。
- 验收脚本：`_verify/dbnode.e2e.js`（节点）与 `_verify/dbdialog.e2e.js`（对话框），位于开发辅助目录、按需手动运行；日常回归门禁以 `test/ci.sh` 为准。

### 3.11 单元格数据填充（fill.js）

复刻 WPS 填充手柄的完整能力，接线点：`interaction.js`（拖拽与双击）、
`history.js`（快捷键）、`menu.js`（填充菜单）、`dialogs.js`（序列对话框）。

| 能力 | 触发方式 | 行为 |
|---|---|---|
| 拖拽填充 | 按住选区右下角填充柄拖动 | 按源数据自动识别规律并填充，蓝色预览框显示覆盖区域 |
| 公式平移 | 同上（源为公式） | 按相对引用平移，绝对引用不动 |
| 强制复制 | 拖拽时按住 Ctrl | 忽略规律，按原值复制 |
| 双击填充柄 | 双击选区右下角填充柄 | 按相邻数据区长度自动填到该区末尾 |
| 自动填充选项 | 填充后点区域右下角圆钮 | 切换复制 / 序列 / 仅格式 / 不带格式 / 序列… |
| 序列对话框 | 菜单「填充 → 序列…」 | 指定类型（等差 / 等比 / 日期 / 自动填充）、步长、终止值 |
| 智能填充 | 菜单「数据 → 智能填充」或 `Ctrl+E` | 按列内既有规律推测后续值 |
| 方向填充 | `Ctrl+D` 向下、`Ctrl+R` 向右 | 选区首行 / 首列填充到其余部分 |

序列识别覆盖：数字等差、日期递推（含间隔天数）、星期 / 月份 / 季度循环、带前后缀编号
（`第1项` → `第2项`）、前导零编号（`A001` → `A002`）、英文月份名；无法识别时按原样复制。

### 3.12 条件格式（conditional.js）

渲染侧在 `render.js` 的 `renderGrid()` 末尾回调 `condPaint()` 逐格套用命中的规则样式；
菜单项在 `menu.js` 的 `mCondFmt`（「开始 → 样式 → 条件格式」）。规则对象字段：
`{ r1,c1,r2,c2, type, v1,v2, op, rank, percent, style, reverse, grad, fmt:{col,bg,bd}, priority }`，
存放在工作表的 `conds` 数组，随撤销 / 重做与整簿快照一起保存。

| 类别 | 内容 |
|---|---|
| 突出显示单元格规则 | 大于 / 小于 / 介于 / 等于 / 文本包含（可不包含）/ 发生日期（12 档）/ 重复值 / 唯一值 |
| 项目选取规则 | 最大的 N 项、最小的 N 项（可切百分比）、高于平均值、低于平均值 |
| 数据条 | 渐变填充 / 实心填充，按数值在区域内比例占据单元格宽度 |
| 色阶 | 三色刻度（红-黄-绿）、双色刻度，按数值在区域最值间插值着色 |
| 图标集 | 三色箭头 / 三色交通灯 / 三色旗 / 三符号 / 五色箭头 / 五象限评级，可反转次序 |
| 管理 | 「新建规则…」含七类规则；「管理规则…」列出优先级 / 区域 / 描述 / 格式预览，可逐条删除或全部清除 |

命中判断见 `cfMatch()`；「突出显示 / 项目选取」走单元格格式通道，数据条、色阶、
图标集各自独立通道，可与格式规则叠加。

### 3.13 流程管理与节点工作区（flows.js / nodecanvas.js）

顶栏 R 图标右侧新增两个按钮：**流程管理**（`id="btnFlows"`）与**节点工作区**
（`id="btnNode"`）。两者共用同一套「流程包」数据格式，因此自己录制的步骤、
他人分享导入的步骤、节点工作区保存的工作流程能在同一个面板里统一管理并互相复现。

**流程包结构**：`{ v, sig, id, name, author, type, created, init, steps, nodes, replayable }`。
`steps` 每条为 `{ n, t, kind, text, op }`，`op` 是可回放的动作描述；`init` 是首个步骤
携带的起始工作表快照，保证别人导入后回到同样起点；`type` 取 `self`（自己录制）/
`shared`（他人分享导入）/ `node`（节点工作区保存）三类。

| 函数 | 作用 |
|---|---|
| `flowsLoad()` / `flowsWrite()` | 读取 / 写入流程库（localStorage） |
| `flowPackFromRecorder(name, type)` | 把记录面板当前步骤打包成流程包 |
| `flowParseText(text)` | 解析导入文本，兼容分享码与流程包 |
| `flowUpsert/flowDel/flowRename/flowGet` | 流程的增改删查 |
| `flowDownload(flow)` / `flowBundleDownload()` | 单条导出 / 全量导出为 JSON |
| `flowShareCode(flow)` | 生成纯 JSON 分享码，供他人复制粘贴导入 |
| `flowLoadToRecorder(flow)` | 载入流程包并逐步复现到表格 |
| `openFlowsMgr()` / `initFlows()` | 流程管理面板与初始化 |

**节点工作区**：打开后一个独立工作区自上而下分两段——**预览窗口**默认占工作区高度
的 **60%**（可切「表格 / 图表」视图），其余是**节点编辑画布**（无限画布，支持缩放平移
与连线）；两段之间是**可拖动的分隔条** `#ncSplit`，拖动后比例被记住，不限于 60%。
「保存」把当前流水线存为 `type:'node'` 的流程包，于是节点工作流也能导出分享再导入。

节点类型表 `NC_TYPES` 把 Excel 的每一类操作都节点化，共 **42 个节点、分 12 类**（`NC_CATS`）：
数据源 `src`；数据清洗 `dedup/delBlank/clean/fillNA/typeconv`；筛选排序 `filter/advFilter/topN/sort/sortMulti/shuffle`；
行与列 `insRow/delRow/insCol/delCol`（均支持 n，即一次插/删 n 行、n 列）/ `setCell`（修改单元格，行列可填范围）`/transpose/textToCol/mergeCols`；计算汇总 `calc/agg/groupAgg/pivot/subtotal/consolidate/rank/cumulate`；
文本处理 `textCase/textTrim/textSub/textReplace/textLen`；查找连接 `vlookup/join`；序列填充 `series/dateSeries`；
数字格式 `numfmt`；条件格式 `cond`；图表可视 `chart`；输出 `out`。左侧节点库按分类分组渲染
（`ncRenderPalette()` / `ncPalGroups()` / `ncRenderPalGroups()`），顶部带关键字搜索框。

单输入节点由 `ncApplyNode()` 执行；`consolidate`（合并计算）、`vlookup`（查找引用）、`join`（双表连接）
是**多输入节点**（登记在 `NC_MULTI`），由 `ncApplyMulti()` 取各自前置节点的输出执行。点「运行」按
**连线拓扑**（`ncTopo()`）执行整条流水线，结果落进预览窗口；含 `chart` 节点时图表视图会出图。

**连线由用户拖拽完成**：从节点右侧圆点 `.nc-out` 拖到目标节点松开即连上（`ncStartLinkDrag()`
→ `ncMoveLinkDrag()` → `ncEndLinkDrag()`），双击连线删除（`ncDelEdge()`）；自连、重复连线、
成环均被拒绝；`src` 无输入口、`out` 无输出口；未连线的节点不参与运行。早期按数组顺序串行，
导入旧工作流时自动补链兼容。

**数据源节点默认没有文件**：`src` 的「来源」有「本地文件」（点「选择文件…」打开系统文件框，
读 `.csv/.txt/.tsv/.json/.xlsx`）、「已打开的文件」（引用当前工作簿）、「手动粘贴」三种。
`.xlsx` 由 `ncUnzipXlsx()` 解压（浏览器 `DecompressionStream`）后解析 sharedStrings 与 sheet XML，
纯前端、无外部库、不联网。

**首行标题与标题行数**：`src` 的「首行标题」选「是」时按 1 行表头解析；选「否」时节点里展开
「标题行数」输入框（`t:'num'`，默认 1），由用户填 1、2、3… 决定跳过几行标题，填 0 表示整张表都是数据。

**行与列的 n 能力与修改单元格**：`insRow`/`delRow` 通过 `行数` 参数一次性插入/删除 n 行，
`insCol`/`delCol` 通过 `列数` 参数一次性插入/删除 n 列；插入多列时列名自动排成「新列1、新列2…」。
`delRow` 若旧流程里存有「结束行」字段，会自动改按 起始行~结束行 区间删除，旧工作流不受影响。
新增的 `setCell`（修改单元格）节点由行列范围解析函数 `ncRowSpan()` / `ncColSpan()` 支撑：
行可填 `1` 或 `2:5`（留空 = 全部数据行），列可填 `A`、`A:C`、列名或留空（= 全部列），
命中的单元格统一写入「值」；越界或列名无效时原样返回，不破坏数据。
列名取标题区最后一行。`ncHeadRows()` 是唯一解析入口（上限 20 行，非法输入回落 1），
`ncApplyNode()` / `ncBuildCond()` / `ncColIdx()` / `ncRenderPreview()` / 图表都按 `headN` 跳过标题；
`ncFieldShow()` 负责该字段的条件显示（`when` 钩子），切换「首行标题」会即时重排节点字段。

**预览表格增强**：表头两行——第一行列标 `A`、`B`、`C`…（`colName()`），第二行列名（取自标题行末行）；
左侧行号与主表一致；数值列（非空值六成为数字）自动右对齐，空值淡显，隔行浅底，表头两行 sticky 吸顶；
预览统计栏给出「共 N 行 × M 列 · 标题 K 行 · 来源 · 条件格式条数」，数据源节点内另有 `.nc-srcinfo` 状态条。

**节点自适应**：`ncNodeWidth()` 让节点宽度随内容在 200~340px 之间伸缩，高度随内容自适应；
打开工作区、拖动分隔条、窗口尺寸变化后 `ncZoomFit()` 自动重新适应；图表随尺寸 `resize()`。

**布局便捷工具**：顶栏「整理布局」按钮与画布右下角工具条提供一键整理（`ncAutoLayout()`，按 `ncLayoutLevels()` 的拓扑分层从左到右排列，再对齐网格并适应窗口）、对齐网格（`ncSnapAllToGrid()`，吸附到 `24px` 网格）、网格吸附开关（`ncToggleSnap()` / `NC.snap`，拖动松手自动对齐）、重置视图（`ncResetView()`）；画布空白处或节点上右键弹出菜单（`ncShowMenu()` / `ncHideMenu()`），节点上右键可直接删除该节点；快捷键 `Ctrl+Shift+L` 整理、`Ctrl+Shift+G` 对齐网格、`Ctrl+0` 重置视图。`ncZoomFit()` 会为左侧节点库面板留出宽度，避免节点被面板遮挡。

关键函数：`openNodeWorkspace()` / `closeNodeWorkspace()`、`ncAddNode()`、`ncRun()`、
`ncHeadRows()`、`ncFieldShow()`、`ncSetView('table'|'chart')`、`ncRenderPreview()`、`ncRenderLinks()`、
`ncAddEdge()` / `ncDelEdge()`、`ncPickFile()` / `ncOnFilePicked()`、`ncZoomFit()`、`initNodeCanvas()`；
状态集中在全局对象 `NC`（`nodes / edges / linkDrag / split / viewMode / out / sel`）。

### 3.14 错误处理与运行日志（errorlog.js）

这是最后加载的模块（编号最大），职责是「兜住错误」与「把发生的事记下来」，它不参与业务逻辑，
只提供能力接口；即使它自己出问题，也不允许影响主界面。

**一、全局错误捕获**（`installGlobal()`）

- `window.addEventListener('error', …, true)`：捕获脚本运行时错误（带 `filename:line:col` 与 `error.stack`），
  以及资源加载失败（`img/script/link` 的 `src`/`href`），后者记为**警告**级、来源标签为「资源」。
- `window.addEventListener('unhandledrejection', …)`：未处理的 Promise 拒绝，来源标签「Promise」。
- 两个监听器内部各自 `try/catch`，**捕获器自身绝不允许再抛异常**，避免二次报错。

**二、控制台镜像**（`installConsole()`）

包装 `console.error` / `console.warn`：原行为保留（仍打印到开发者工具），同时镜像进日志；
由面板底部的「镜像控制台」开关控制（默认开启）。日志自身的输出一律走原始 `console`，不会递归。

**三、日志中心 `RSLog`**

| 方法 | 说明 |
|---|---|
| `log(level, tag, msg, detail)` | 写一条日志（`level` 非法时按 `info` 处理） |
| `debug/info/warn/error(tag, msg, detail)` | 便捷写法；`error` 按配置顺带弹一条提示（内容截断 56 字） |
| `safe(fn, tag, fallback)` | 执行 `fn`，异常记入日志并返回 `fallback` |
| `wrap(fn, tag)` | 返回包装后的函数（保留 `this` 与参数），异常自动记录 |
| `list() / counts() / clear() / subscribe(fn)` | 读取条目、取各级计数、清空、订阅变更 |
| `text(onlyLevel) / download(fmt)` | 导出为文本 / 下载 `.txt` 或 `.json` |
| `backend(cb)` | 读取本机服务日志尾部（`GET /api/logs`），失败时回调错误文本 |
| `open() / close() / toggle()` | 打开 / 关闭 / 切换日志面板 |

日志条目结构：`{ id, level, tag, msg, detail, t, ts, n, key, tms }`——`t`/`ts` 是时刻（短 / 长格式），
`n` 是合并计数，`detail` 存堆栈或补充说明，`key`/`tms` 供重复合并使用（不进面板显示）。

**四、重复合并规则**

`push()` 在写入前回看**最近 8 条**，若存在同 `level|tag|msg` 且在 3 秒内的条目，则把它的 `n` 加一并刷新时刻，
不再新建条目。之所以回看多条而不是只看最后一条：`RSLog.error()` 会顺带调用 `toast()` 弹提示，
这条提示本身也是一条日志，若只看最后一条，错误日志永远无法合并。

**五、启动阶段汇总**

`bootstrap.js` 的 `boot()` 在脚本加载时就执行，那时本模块还没加载，`window.RSLog` 尚不存在。
因此 `boot()` 只把结果暂存到 `window.__bootFail`（失败阶段的名称数组）与 `window.__bootTotal`（阶段总数），
本模块 `setup()` 末尾再用 `setTimeout(…, 0)` 等同步代码跑完后补记一条汇总：
全部成功记**信息**级「界面初始化完成，共 N 个阶段全部成功」，有失败则记**警告**级并列出失败阶段名。

**六、日志面板**

状态栏右下角徽标（`installStatusBadge()`，插入到 `.sbar .right`）在有错误时显示「错误 N」并加 `.has-err`；
`Ctrl+Alt+L`（`installHotkey()`）开 / 关面板；面板与「视图 → 诊断 → 运行日志」（`ACTIONS.runLog`）是同一个。
「后端日志」按钮把列表区切到后端视图（`UI.view = 'back'`），此时 `renderList()` 直接返回，
不会被后续到来的前端日志冲掉内容。`clearLog` / `uploadLog` 也注册进了 `ACTIONS`。

---

## 四、使用操作指南

### 4.1 打开与上手三步

1. 用 Chrome 或 Edge 打开（单文件版双击 `.html`，工程版双击 `index.html`），进入**空白工作簿**（Sheet1–Sheet3）。
2. 在 A1 输入 `1`、A2 输入 `2`，A3 输入 `=SUM(A1:A2)` 回车，A3 立即显示 `3`。
3. 选中区域后到「开始」改字体、颜色、对齐，或到「插入」加图表。

### 4.2 单元格录入与编辑

| 操作 | 方式 |
|---|---|
| 选中单元格 | 单击；拖拽框选区域；点列标选整列、点行号选整行；点左上角块全选 |
| 进入编辑 | **双击**单元格，或选中后按 **F2**，文字直接输入即可覆盖重录 |
| 编辑栏编辑 | 在 `ƒx` 右侧输入框编辑，回车确认、Esc 取消 |
| 跳转定位 | 名称框输入 `B3` 或 `B3:D20` 回车即跳转选中 |
| 移动活动格 | 方向键；Enter 下移（Shift+Enter 上移）；Tab 右移（Shift+Tab 左移）；PageUp/PageDown 翻页；Home 行首、Ctrl+Home 回 A1、End 行尾、Ctrl+End 到最右下 |
| 扩展选区 | 按住 Shift 配合方向键 |
| 清除内容 | Delete 或 Backspace |

> 双击进编辑不依赖浏览器的 `dblclick` 事件，而是按「同一单元格 400ms 内两次按下」自行判定：
> 网格重绘会替换单元格节点，浏览器不会再派发 `dblclick`。在编辑栏里输入内容后回车，
> 内容写入当前活动单元格，编辑栏随即刷新为该单元格的内容。

### 4.3 公式与函数

- 以 `=` 开头即视为公式；支持 `+ - * / ^ %`、比较运算、括号、`&` 文本连接。
- 引用写法：相对 `A1`、绝对 `$A$1`、区域 `A1:C9`；**F4** 可切换引用方式（当前为提示）。
- 62 个内置函数见 3.2；「公式 → 插入函数」按分类挑选，`charts.js` 内有函数说明。
- **功能支持矩阵**（单一事实源 = `js/capabilities.js` 的 `CAPABILITIES` 表）：明确不支持（sparkline 迷你图 / 图标库 / 明细数据展开 / 翻译选项）与演示环境占位（VBA 编辑器 / PDF 转换 / 导出 PDF·PNG / 加密 / 模板库 / 图片素材库 / 窗口排列 / 并排比较 / 同步滚动等 25 项）均在此表登记——菜单接线、`runAction` 报错文案与本文功能清单同源，不再可能漂移（`test/capabilities-matrix.assert.js` 门禁：菜单引用的每个动作必须可解析，死接线类故障永久防回归）。
- 「自动求和」对当前选区上/左侧数值快速求和；区域取值用 `rangeValues()`。
- 循环引用会被 `stack` 拦截并提示。

### 4.4 格式设置

- 字体：字体名、字号、加粗/倾斜/下划线/删除线、字体色、填充色、增大/缩小字号、清除格式。
- 对齐：六向对齐 + 自动换行、缩进、文字方向、旋转文字、缩小字体填充、合并居中与取消合并。
- 数字格式：常规、数值、货币、会计专用、短日期、长日期、时间、百分比、分数、科学记数、文本、特殊；可增减小数位。
- 条件格式：突出显示规则、数据条、色阶、图标集；另有套用表格样式、单元格样式、边框绘制。

### 4.5 行列表格结构

- 插入/删除行、列、单元格；拖拽列标或行号边界调整宽高，**双击边界自适应**。
- 隐藏/取消隐藏行与列；冻结首行/首列/冻结窗格；拆分窗口。
- 工作表标签可**双击重命名**、右键增删与换色；标签栏左侧有首/前/后/末导航。

### 4.6 数据整理与审阅

- 排序（升序/降序/自定义多关键字）、自动筛选与高级筛选、清除与重新应用。
- 分列、快速填充、数据验证、合并计算、模拟分析、数据透视表入口、组合与分类汇总。
- 填充手柄：拖拽 / 双击填充柄按规律自动填充，详见 3.11，快捷键见 4.10 的 Ctrl+D / Ctrl+R / Ctrl+E。
- 批注新建/删除与上下条定位、保护工作表与工作簿、允许编辑区域、中文简繁转换、拼写检查。

### 4.7 任务窗格与操作记录器

1. 点顶栏「**开始记录**」，按钮变为「停止记录」，右侧「记录」面板出现状态灯。
2. 正常操作表格（录入、改格式、插入行列等），每一步会实时进入列表，**最新一步在最上方**。
3. 想撤销某一步及其之后的全部改动，点该条右侧「**×**」；表格同步回退，其后步骤一并消失。
4. 需要留存记录，用面板底部「复制」或「导出」；「清空」清空列表。

### 4.8 自适应缩放与显示比例

- 状态栏「**自适应**」按钮：界面随窗口尺寸按比例缩放，按钮上显示当前比例；鼠标悬停可看策略说明。
- 默认策略 **仅缩小以适应窗口**：窗口不小于 1366×768 时保持 100%，更小时自动缩小到刚好放下。
- 想让大窗口也随比例放大，去「系统设置 → 缩放与视图」改为「完全自适应（可放大）」，或改为「关闭自适应」。
- 缩放时鼠标点选、行列宽高拖拽、图表与浮动框拖动均按比例换算，操作精度不受影响。
- 状态栏右侧滑杆可单独调整网格显示比例（50%–200%），「视图 → 显示 → 显示比例」亦同。

### 4.9 系统设置

入口有三处：顶栏齿轮按钮、「文件」菜单「系统设置…」、「工具 → 设置 → 系统设置」。设置分六组，修改后即时生效（`applySysCfg()` 写回 `SYS_CFG`）：

| 分组 | 可配置项 |
|---|---|
| 常规 | 界面语言、默认字体、默认字号、启动时打开 |
| 界面显示 | 功能区、选项卡、编辑栏、状态栏、网格线、行列标题、零值显示、自动换行 |
| 缩放与视图 | 仅缩小以适应窗口 / 完全自适应（可放大）/ 关闭自适应 |
| 编辑 | 回车后移动方向、覆盖提示、界面动效 |
| 保存与备份 | 自动保存开关、保存间隔（分钟）、备份路径 |
| 高级 | 一键恢复默认设置（`resetSysCfg()`） |

### 4.10 快捷键一览

| 快捷键 | 功能 | 快捷键 | 功能 |
|---|---|---|---|
| `Ctrl+C` | 复制 | `Ctrl+A` | 全选 |
| `Ctrl+X` | 剪切 | `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | 加粗 / 倾斜 / 下划线 |
| `Ctrl+V` | 粘贴 | `Ctrl+F` | 聚焦功能搜索框 |
| `Ctrl+Z` | 撤销 | `Ctrl+S` | 保存（IndexedDB 真落盘） |
| `Ctrl+Y` / `Ctrl+Shift+Z` | 重做 | `Ctrl+K` | 插入超链接 |
| `Ctrl+1` | 设置单元格格式 | `F2` | 进入编辑 |
| `F4` | 切换引用方式 | `F5` | 跳到本列第 1 行 |
| `Delete` / `Backspace` | 清除内容 | `Esc` | 取消编辑 / 关闭菜单 |
| `Ctrl+D` | 向下填充 | `Ctrl+R` | 向右填充 |
| `Ctrl+E` | 智能填充 | `Ctrl+0` | 重置视图（节点画布） |
| `Ctrl+Shift+L` | 整理节点布局 | `Ctrl+Shift+G` | 节点对齐网格 |
| `Ctrl+Alt+L` | 打开 / 关闭运行日志面板 | — | — |

> 输入框、下拉框聚焦或有对话框打开时，表格快捷键不生效，避免误触。

---

### 4.11 用公式提示快速写公式

1. 选中单元格或点到编辑栏，输入 `=`，接着打函数前几个字母（例如 `su`）。
2. 候选里用 `↑ / ↓` 选（前缀命中的在最上面，默认已选中第 1 条），`Enter` 或
   `Tab` 采纳，自动补成 `=SUM()` 且光标停在括号里。
3. 括号内的浮动提示显示当前参数名与函数用途；打 `,` 自动跳到下一个参数。
4. 需要引用别的单元格：直接用鼠标点它；要引用一片区域就拖选，引用会自动写进公式。
5. 想放弃候选按 `Esc` 收起提示，已输入的内容不受影响。

### 4.12 启用本地数据增强（可选）

1. 确认本机 Python 为 3.13，按需 `pip install pandas`。
2. 在工程目录执行 `python3 server/server.py --port 8765`，看到监听提示即成功。
3. 回到界面：「数据」选项卡 → 数据增强 → 「检测本地服务」，状态转为已连接，
   4 个后端操作解除置灰。
4. 选好数据区域后点相应操作：描述统计、透视汇总、按首列排序、去除重复行。
5. 不用时在终端 `Ctrl+C` 停止；服务未启动也不影响界面其它功能。

### 4.13 录制步骤的导入导出与分享复现

1. 点顶栏「开始记录」，在表格里正常操作，步骤会实时落到右侧「记录」面板。
2. 点「停止记录」结束录制；点面板里的「导出」把当前步骤存成 JSON 流程包。
3. 要分享给别人：点「复制」得到纯 JSON 分享码，对方在「记录」面板点「导入」把它粘进去即可。
4. 导入后界面会切到「记录」面板，并逐步把每个步骤复现到表格，起点由流程包的 `init` 快照还原。
5. 想统一管理这些流程，点顶栏 R 图标右侧的「流程管理」按钮，在面板里查看 / 重命名 / 删除 / 再次导出。

### 4.14 使用节点工作区

1. 点顶栏 R 图标右侧的「节点工作区」按钮，打开工作区：上面约六成是**预览窗口**，下面是**节点编辑画布**。
2. 两个区域之间的横条就是**分隔条**，按住上下拖动即可调整预览窗口所占比例，拖完会记住。
3. 左侧「节点库」按 12 个分类分组列出 **42 个节点**（覆盖数据接入、清洗、筛选排序、行列增删、计算汇总、文本、查找连接、序列、数字格式、条件格式、图表与输出），顶部搜索框可按名称快速筛选；点选某个节点即可落到画布上。
4. 节点之间的先后顺序由**连线**决定：从节点右侧圆点拖到目标节点松开即连上，双击连线可删除它；没有连线的节点不参与运行。
5. 「数据源」节点默认没有文件：点节点里的**「选择文件…」**挑一个 CSV / Excel 文件，或把「来源」切成**「已打开的文件」**直接引用当前工作簿，也可以切成**「手动粘贴」**自己录入。
   如果表格有**多行表头**，把节点里的**「首行标题」**切成**「否」**，下方会展开**「标题行数」**输入框，填 1、2、3…即可（填 0 表示整张表都是数据）。
6. 双击节点卡片可编辑它的参数；拖节点卡片可移动位置，画布空白处拖动可平移、滚轮可缩放。
7. 点顶栏「运行」按**连线**执行整条流水线，结果出现在预览窗口；预览表格第一行是列标 A、B、C…、第二行是列名，数值列自动右对齐；点「图表 / 表格」可切换视图，含图表节点时图表视图会出图。
8. 点「保存」把当前流水线存进流程库（与录制步骤共用一套流程包），也能像录制流程一样导出、分享、再导入。
9. 画布右下角工具条与顶栏「整理布局」可**一键整理布局**（按连线分层自动排列）、**对齐网格**、**重置视图**，并切换**网格吸附**（开启后拖动节点自动对齐网格）；画布空白处或节点上**右键**可唤出同样的快捷菜单（节点上还能直接删除该节点），快捷键为 `Ctrl+Shift+L` / `Ctrl+Shift+G` / `Ctrl+0`。

---

## 五、开发维护与约定

### 5.1 编码约定

- 一个模块只做一类事；**文件头顶部必须写职责注释块**（现有 22 个 JS 文件都是这个格式），说明职责、对外符号与依赖。
- 顶层立即执行语句只引用编号更小的模块（见 2.5）。
- 全局符号命名沿用现有风格：数据用大写（`RIBBON` / `MENUS` / `DIALOGS` / `SYS_CFG` / `FN`），动作表用 `ACTIONS`，DOM id 用 camelCase（`#btnSave` `#fxInput`）。
- 样式改动优先改 `tokens-base.css` 的 `:root` 变量，不要在业务 CSS 里硬编码颜色。

### 5.2 常见维护任务

**① 新增一个功能区按钮**

1. 在 `js/ribbon.js` 的对应选项卡、对应分组里加一条：`B(id, icon, label, opt)` 大按钮 / `S(...)` 小按钮 / `T(...)` 纯图标；需要下拉三角加 `AR`，需要弹菜单加 `{ menu: 'menuName' }`。
2. 在 `js/commands.js` 注册处理函数：`ACTIONS.myAct = function () { … }`（也可写在 `charts.js` 的 `ACTIONS` 字面量里）。
3. 需要菜单项则到 `js/menu.js` 的 `MENUS` 里加。

**② 新增一个公式函数**

在 `js/formula.js` 的函数表 `FN` 中加一项：

```js
SQRT2: function (args) { return Math.sqrt(Number(args[0]) || 0); }
```

区域取值用 `rangeValues()`，参数解析参考 `SUM` / `COUNTIF`。

**③ 新增一个对话框**

在 `js/dialogs.js` 的 `DIALOGS` 里加一支：

```js
myDlg: {
  title: '我的对话框', width: 460,
  body: () => '<div class="frow"><label>字段</label><input class="inp"></div>',
  foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: dlg => toast('已确定') }]
}
```

调用 `openDialog('myDlg')`。

**④ 新增一个图标**

在 `js/core.js` 的 `I` 对象里加 `图标名: '<path .../>'`（只写 `<svg>` 内部内容，坐标基于 24×24 视窗），用 `ico('图标名', 15)` 引用。

**⑤ 修改主题色 / 界面尺寸**

只改 `css/tokens-base.css` 的 `:root` 变量：`--brand`（主绿色）、`--line`（边框）、`--ribbon-h`（功能区高度）等。

**⑥ 新增图表类型**

在 `js/charts.js` 的 `addChartWindow(type, showTitle)` 里给 `option` 增加分支；图表容器是浮动窗内的 `div`，已接入 ECharts 自适应。

**⑦ 新增一个侧栏面板**

1. `index.html` 的 `.sp-tabs` 加 `<button class="sp-tab" data-pane="xxx">面板名</button>`；
2. `.sp-body` 加 `<section class="sp-pane" data-pane="xxx">…</section>`；
3. `js/sidepanel.js` 的 `PANE_TITLE` 加标题，并在 `syncSidePane()` 中调用该面板的同步函数。

### 5.3 布局加固规则（窄窗口不挤压）

功能区在窄窗口下容易按钮挤压、文字重叠，`css/ribbon-extra.css` 统一做了约束：

- `.rb-group` / `.rb` / `.rb-col` 一律 `flex: 0 0 auto`，**禁止被压缩**；
- 小按钮文字 `white-space: nowrap`，纯图标按钮按内容自适应宽度；
- `.ribbon` 右侧保留 28px，避免右下角折叠按钮盖住最后一个分组；
- 空间不足时由功能区整条**横向滚动**承接，而不是压缩按钮。

新增按钮若排布异常，优先检查是否在这三条规则之外单独写了宽度/收缩样式。

### 5.4 质量门禁与测试

改完代码先跑门禁，再提交：

```bash
bash test/ci.sh
```

十步依次为：语法检查（`node --check` 全部 js）→ 加载冒烟（`test/smoke.js`，真机或 vm 加载、
`boot()` 八阶段全成功、动作表达标）→ 公式断言（`test/formula.assert.js`，178 条）→
安全断言（`test/security.assert.js`）→ 加载期防护断言（`test/guard.assert.js`，缺文件时必须
出现可见错误卡片）→ 撤销、增量与规模断言（77 个断言文件，详见 `test/ci.sh` 第 6 步）→ 后端语法
（`py_compile`）→ 后端接口断言（`test/server.assert.py`，版本 / 跨站拦截 / 413）→ 30 万行规模
基准 → 真实浏览器验证（`test/browser-verify-chrome.mjs`，Chrome 可用时：应用冒烟、IndexedDB
事务原子性与恢复、真实 Worker 通道；无 Chrome 的环境跳过不判失败）。任一步失败即整体失败；


规模基准也可单独跑：

```bash
node --expose-gc test/bench.js
```

基线数字与优化路线见 `docs/optimization-plan.md`。

### 5.5 Git 版本管理

仓库位于 `ReScrub-light/`，分支 `main`。

```bash
# 查看状态与历史
git status
git log --oneline --graph --decorate

# 提交一次改动
git add -A
git commit -m "说明本次改了什么"
```

约定：

- `.gitignore` 排除编辑器文件（`.idea/` `.vscode/` `*.swp`）、系统文件（`.DS_Store` `Thumbs.db`）、临时与打包产物（`*.log` `*.tmp` `*.bak` `*.zip`）。
- `vendors/` 下的 ECharts 是离线运行必需依赖，**必须入库**，不要加进忽略规则。
- `.gitattributes` 将所有文本按 `LF` 归一化，`vendors/*.min.js` 按二进制处理，避免跨平台出现「整个文件全行改动」的假 diff。
- 提交信息建议写明模块与目的，例如 `feat(sidepanel): 删除记录步骤时连同其后步骤一起截断`。
- 若本机没有全局 Git 身份，可在仓库内单独设置：`git config user.name "你的名字"`、`git config user.email "you@example.com"`。

**提交历史**：

| 提交 | 说明 |
|---|---|
| `72f7b2d` | feat(errorlog): 新增全局错误捕获与运行日志中心——onerror/unhandledrejection/资源加…（当前 HEAD） |
| `01b54ff` | feat(nodecanvas): 节点工作区新增布局便捷工具——一键整理布局（按连线拓扑分层自动排列）/ 对齐网格 / 网格… |
| `f7c0cd5` | feat(db): 新增「可连接常用数据库」能力——本机 Python 服务做数据库网关（/api/db/types|test|ta… |

### 5.6 交付与打包

- 工程目录内在改动后重新打包为 `ReScrub-light.zip`；压缩包**不含 `.git` 仓库**，需要连版本历史一起备份请直接拷贝整个 `ReScrub-light/` 目录。
- 单文件版与工程版必须保持行为一致：改用 `node tools/build-single-file.js` 重新生成（自动按 index.html 加载序内嵌 js/CSS，替换手工拼接；产物不入库，`test/single-file-build.assert.js` 验证同日重建逐字节一致）。
- 交付包内含 `server/`（可选后端，不启动不影响使用）与 `vendors/`（图表库，必需）。

---

## 六、已知限制与后续可做

**当前限制**：

- 数据不读写真实 `.xlsx` 文件：自研解析器仅支持 CSV 与内存态 xlsx；主「保存」真落盘
  IndexedDB（S6.42），刷新回空白但可经「数据恢复」取回本浏览器已存版本（跨设备不在范围）；
  Ctrl+S / 「关闭工作簿」保存选项已对齐（2026-12-21 补齐）。
- 宏、云字体、PDF 转换、数据恢复等命令为界面提示。
- 记录器只记录命令 / 输入 / 撤销 / 重做四类，不记录鼠标移动、滚动与单纯换选区。
- 单条快照超 400000 字节的步骤不具备回退能力。
- 公式引擎不含动态数组、数组公式；区域引用为一般区域，不支持整列整行引用。
- 本地数据增强服务需手动启动（`python3 server/server.py`），未启动时面板里 4 个后端操作置灰。

**后续可做的方向**：

- 记录面板的当前步骤仍是内存存储（已存进流程库的流程已用 `localStorage` 持久化）。
- 接入 SheetJS 等库实现真实 `.xlsx` 导入导出。
- 扩充公式函数表与数组公式支持。
- 数据透视表做成真实计算面板，而非入口。

---

## 附录：文件速查

| 想改什么 | 去哪个文件 |
|---|---|
| 界面配色、尺寸变量 | `css/tokens-base.css` |
| 功能区按钮与分组 | `js/ribbon.js` |
| 按钮的点击行为 | `js/commands.js`（或 `charts.js` 的 `ACTIONS`） |
| 下拉菜单内容 | `js/menu.js` |
| 对话框内容 | `js/dialogs.js` |
| 公式函数 | `js/formula.js` 的 `FN` |
| 单元格样式渲染规则 | `js/render.js` 的 `cellCSS` |
| 图标 | `js/core.js` 的 `I` |
| 操作记录器行为 | `js/sidepanel.js` 的 `Recorder` |
| 公式助手（补全 / 参数提示 / 拾取） | `js/formulahelp.js` |
| 本地后端客户端 | `js/backend.js` |
| 本地后端服务（可选） | `server/server.py` |
| 条件格式规则 | `js/conditional.js` 的 `cfMatch` / `condPaint` |
| 流程库与流程管理 | `js/flows.js` |
| 节点工作区 | `js/nodecanvas.js` |
| 启动流程与快捷键 | `js/bootstrap.js` |
| 错误捕获与运行日志 | `js/errorlog.js` 的 `RSLog` |
| 日志面板样式 | `css/errorlog.css` |
| 窄窗口布局加固 | `css/ribbon-extra.css` |
