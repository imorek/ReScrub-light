# ReScrub-light（模块化工程版）

一个纯前端的电子表格界面复刻：打开即是一套仿 WPS 表格的工作簿界面，默认空白，
可真实录入文字与公式并即时计算。本目录是把原先的单文件 HTML 拆分后的**模块化工程**，
功能与单文件版完全一致，区别只在于代码按职责分散到独立文件、并补齐了中文维护注释。

---

## 一、运行方式

直接用 Chrome / Edge 打开 `index.html` 即可，**无需服务器、无需构建**。

由于脚本按「普通 script 顺序加载」组织（不是 ES Module），所以在 `file://` 协议下
也能正常运行；图表库 ECharts 已放在本地 `vendors/`，断网也能出图。

> 若用其它浏览器或经过 HTTP 服务器访问，表现一致。

---

## 二、目录结构

```
ReScrub-light/
├── index.html                     入口：只做样式/脚本挂载，不含业务逻辑
├── README.md                      本文件（维护说明）
├── docs/
│   ├── project.md                 完整项目文档（架构 / 功能清单 / 使用指南 / 维护约定）
│   └── optimization-plan.md       30 万行规模优化方案（S1 止血 / S2 存储 / S3 计算 / S4 IO / S5 回归）
├── css/
│   ├── tokens-base.css         设计令牌（颜色/尺寸变量）与基础重置
│   ├── layout.css              界面骨架六段布局
│   ├── overlays.css            菜单/对话框/右键菜单/提示/浮动窗等浮层
│   ├── ribbon-extra.css        功能区补充控件样式 + 布局加固
│   ├── sidepanel.css           右侧任务窗格（记录 / 格式 / 信息）样式
│   ├── formulahelp.css         公式助手候选下拉/参数提示与数据增强样式
│   ├── fill.css                单元格数据填充：自动填充选项浮钮样式
│   ├── conditional.css         条件格式：数据条 / 色阶 / 图标集 / 规则管理样式
│   ├── flows.css               流程管理：流程库面板 / 流程卡片 / 导入导出样式
│   ├── nodecanvas.css          节点工作区：无限画布 / 节点卡片 / 分组节点库（搜索框）/ 预览窗口（列标 / 统计栏）样式
│   └── errorlog.css            错误与运行日志：状态栏日志徽标 / 日志中心面板（级别筛选 / 搜索 / 堆栈详情 / 后端日志）样式
├── js/                          32 个模块（下列顺序 = index.html 加载序）
│   ├── capabilities.js          CAPABILITIES 能力表（占位/不支持动作的单一事实源，runAction 查表）
│   ├── core.js                  基础工具（$ / $$ / el / toast / clamp）+ 图标库
│   ├── ribbon.js                功能区数据（RIBBON）与渲染
│   ├── model.js                 表格数据模型（纯数据，无 DOM）+ 忙碌闸 rsRunWrite / 受控切表入口
│   ├── file-io.js               文件编码探测、CSV 解析、xlsx XML 解析（含共享串流式）
│   ├── file-io-stream.js        xlsx ZIP 分段解压与按行块流式交付
│   ├── snapshot-v2.js           紧凑快照 v2（列块 + 稀疏覆盖层）与异步分片出口
│   ├── block-overflow.js        冷块换入换出、堆水位、Block 持久化（IndexedDB/localStorage）
│   ├── mem-watch.js             内存水位观测与换出触发
│   ├── render.js                网格渲染与视图同步 + 大选区统计后台化
│   ├── formula.js               公式引擎（解析 + 求值 + FN 函数表 + 依赖图 + 跨表 CROSS_DEP）
│   ├── calc-kernel.js           后台计算内核（排序索引 / 聚合，Worker 与主线程共用）
│   ├── calc-worker.js           CalcWorker 通道（Blob Worker、探测、超时回退）
│   ├── interaction.js           选区、填充柄、行列宽高拖拽、单元格编辑
│   ├── history.js               撤销/重做、剪贴板、名称框与编辑栏、快照 restore
│   ├── structure.js             插入/删除行列、格式应用、工作表标签（同步 + 异步分片）
│   ├── menu.js                  弹出菜单系统（MENUS 菜单内容）
│   ├── actions.js               动作分发、缩放与自适应、SYS_CFG 与 applySysCfg 唯一应用点
│   ├── dialogs.js               对话框系统（DIALOGS）+ 系统设置/自动保存统一表单
│   ├── charts.js                查找/排序/打印等辅助 + 图表浮层 + 动作表第一批
│   ├── commands.js              工作表辅助 + ACTIONS 集中注册（S5）+ 筛选谓词与分片扫描
│   ├── sidepanel.js             右侧任务窗格 + 操作记录器 Recorder
│   ├── formulahelp.js           公式助手：函数说明、候选补全、参数提示、鼠标拾取
│   ├── stream-import.js         CSV/JSON 流式导入（行块交付、编码探测）
│   ├── backend.js               本地数据增强客户端 + IndexedDB 保存 + 自动保存调度
│   ├── fill.js                  单元格数据填充引擎（序列识别 / 拖拽 / 双击 / 智能填充 / 异步分片）
│   ├── conditional.js           条件格式（突出显示 / 数据条 / 色阶 / 图标集 / 规则管理）
│   ├── flows.js                 流程库与流程管理（录制导入导出 / 分享复现 / pre 统一 v2）
│   ├── nodecanvas.js            节点工作区（无限画布 + 拖拽连线 + Excel 操作节点）
│   ├── tabletools.js            表格拆分与合并工具
│   ├── bootstrap.js             初始化、全局事件与快捷键、启动入口 boot()（按阶段逐项兜底）
│   └── errorlog.js              全局错误捕获与运行日志中心 RSLog、日志面板、诊断入口
├── server/
│   ├── server.py                  可选本地数据增强 HTTP 服务（仅监听 127.0.0.1）
│   ├── README.md                  服务启动与接口说明
│   └── logs/                      服务日志目录（server.log 自动轮转，运行时生成）
├── vendors/
│   ├── README.md                  第三方库许可与升级说明
│   └── echarts-5.6.0.min.js       图表库（本地化，离线可用）
├── test/
│   ├── ci.sh                      最小 CI 入口：bash test/ci.sh
│   ├── smoke.js                   加载冒烟（两版真机加载，10 秒内发现白屏类回归）
│   ├── formula.assert.js          公式引擎断言（178 条）
│   ├── security.assert.js         安全断言（转义 / 口令不进快照与分享码）
│   ├── guard.assert.js            加载期防护断言（缺文件必须可见报错）
│   ├── server.assert.py           可选后端接口断言（版本 / 跨站拦截 / 413 上限）
│   ├── *.assert.js                共 102 个断言文件，全部接入 ci.sh（逐条独立判失败）
│   ├── harness.js                 共享 vm 装载器（createHarness：DOM 桩 / toast 记录器）
│   └── bench.js                   30 万行性能基准（3 轮中位数，可 --save/--baseline 判劣化）
└── LICENSE                        本项目许可（MIT；第三方库许可见 vendors/README.md）
```

---

## 三、模块职责与依赖

加载顺序**严格按 index.html 的 script 序**（下表序号），不可调换。依赖一律是「向后依赖」：
顶层立即执行的语句只引用编号更小的文件（`test/load-order.assert.js` 门禁校验）。
函数体内的前向引用允许（运行时才解析），如 commands.js 注册 fill.js 的实现。

| 序号 | 文件 | 职责 | 依赖 |
|---|---|---|---|
| 01 | capabilities.js | CAPABILITIES 能力表（占位/不支持动作单一事实源） | — |
| 02 | core.js | 工具函数、SVG 图标库 `I`、`ico()` | — |
| 03 | ribbon.js | 功能区数据 `RIBBON`、`B()/S()/T()`、`renderRibbon()` | 02 |
| 04 | model.js | `sheets`、`getCell/ensureCell`、列块存储、忙碌闸 `rsRunWrite`、受控切表 | 02 |
| 05 | file-io.js | 编码探测、CSV/xlsx XML 解析、共享串流式 `xlsxSharedStream` | 02 |
| 06 | file-io-stream.js | xlsx ZIP 分段解压、按行块流式交付 `xlsxReadSheets` | 05 |
| 07 | snapshot-v2.js | 紧凑快照 v2 与异步分片 `snapshotCompactAsync` | 04 |
| 08 | block-overflow.js | 冷块换入换出、堆水位、Block 持久化 | 04 |
| 09 | mem-watch.js | 内存水位观测与换出触发 | 08 |
| 10 | render.js | `renderGrid()`、选区绘制、状态栏统计（大选区走 Worker） | 02、04 |
| 11 | formula.js | `tokenize/evalFormula/FN`、依赖图、跨表 `CROSS_DEP`、异步重算 | 04、07 |
| 12 | calc-kernel.js | 后台计算内核（排序索引/聚合，Worker 与主线程共用） | — |
| 13 | calc-worker.js | `CalcWorker` 通道（Blob Worker、探测、超时回退） | 12 |
| 14 | interaction.js | 命中测试、选择、填充柄、拖拽列宽行高、`startEdit/commitEdit` | 10、11 |
| 15 | history.js | 撤销重做、剪贴板、名称框/编辑栏、`restore()` 双格式 | 14 |
| 16 | structure.js | 插入删除行列与单元格（同步 + 异步分片）、格式应用、工作表标签 | 15 |
| 17 | menu.js | `showMenu()/showMenuFrom()`、菜单内容 `MENUS` | 03 |
| 18 | actions.js | `runAction()`、缩放自适应、`SYS_CFG`、`applySysCfg()` 唯一应用点 | 17、01 |
| 19 | dialogs.js | `openDialog()`、`DIALOGS`、系统设置/自动保存统一表单 | 18 |
| 20 | charts.js | 查找替换/排序/打印预览、`addChartWindow()`、ACTIONS 声明 | 19 |
| 21 | commands.js | 工作表辅助、ACTIONS 集中注册（S5）、筛选谓词与分片扫描 | 20、18 |
| 22 | sidepanel.js | 任务窗格、操作记录器 `Recorder`、面板同步 | 18、20 |
| 23 | formulahelp.js | 帮助表 `FX_FN`、候选补全、参数提示、鼠标拾取 | 11 |
| 24 | stream-import.js | CSV/JSON 流式导入（行块交付、编码探测） | 05 |
| 25 | backend.js | 本地服务客户端、IndexedDB 保存、自动保存调度 `beAutoSaveSchedule` | 07、18 |
| 26 | fill.js | 序列识别、拖拽/双击填充、智能填充、异步分片（覆盖 commands 优化实现） | 21、25 |
| 27 | conditional.js | 规则匹配 `cfMatch`、渲染钩子 `condPaint`、规则管理 | 04、10、15 |
| 28 | flows.js | 流程库、流程包打包/解析、`flowLoadToRecorder`（pre 统一 v2） | 15、22 |
| 29 | nodecanvas.js | 节点工作区（无限画布 + 拖拽连线 + 50 个 Excel 操作节点） | 18 |
| 30 | tabletools.js | 表格拆分与合并工具 | 15、18 |
| 31 | bootstrap.js | 初始化、快捷键、`boot()` 逐阶段兜底、导入主流程 | 全部 |
| 32 | errorlog.js | 全局错误捕获、`RSLog` 日志中心、日志面板与后端日志视图 | 02、18 |

> 关键约定：跨文件的顶层 `const / let` 声明共享同一个全局作用域，因此函数之间可以
> 直接互相调用；但**顶层立即执行的语句只能引用编号更小的文件里的定义**（新增代码
> 时务必遵守，否则会出现「undefined is not a function」）。
>
> `sidepanel.js` 为捕获操作，会在加载时**包装**四个全局入口：
> `runAction` / `setCellInput` / `undo` / `redo`，并包装 `renderGrid` 以便重绘后
> 同步侧栏。它们必须是可写绑定（现有写法都是全局 `function` 声明，满足条件）；
> 若日后把其中任何一个改成 `const` 箭头函数，包装会失效，需改回函数声明。

---

## 四、数据结构速查

工作簿由 `sheets` 数组表示，`curSheet` 是当前工作表下标，取当前表用 `CS()`。

工作表对象（`mkSheet`，见 model.js）：

```js
{
  name: 'Sheet1',
  cells: {},              // 稀疏表：键是 "行_列"（如 "0_0" 即 A1），值是单元格对象
  cw: {}, rh: {},         // 自定义列宽 / 行高，键是列号 / 行号
  merges: [],             // 合并区域列表 [{r1,c1,r2,c2}]
  freeze: { r: 0, c: 0 }, // 冻结行列数
  filters: {}, dv: {},    // 筛选状态、数据验证规则
  conds: [],              // 条件格式规则
  sel: { r1, c1, r2, c2 },// 选区；active 是活动单元格 { r, c }
  gridlines: true, headingsOn: true
}
```

单元格对象：`{ v: 显示值, f: 原始输入（公式原文）, s: 样式, cmt: 批注 }`

样式对象 `s` 可用字段（见 render.js 的 `cellCSS`）：

| 字段 | 含义 | 字段 | 含义 |
|---|---|---|---|
| `ff` | 字体名 | `al` | 水平对齐（left/center/right） |
| `sz` | 字号 | `va` | 垂直对齐 |
| `b` `i` `u` `st` | 加粗/倾斜/下划线/删除线 | `wrap` | 自动换行 |
| `col` `bg` | 字体色 / 填充色 | `fmt` `dp` | 数字格式名 / 小数位 |

行列尺寸统一走 `cw(c)` / `rh(r)`，它们会自动乘上显示比例 `viewScale`。

---

## 五、常见维护任务

### 1. 新增一个功能区按钮

1. 在 `js/ribbon.js` 的 `RIBBON` 对应选项卡、对应分组里加一条：
   - `B('myAct', 'iconName', '按钮文字')` 大按钮
   - `S('myAct', 'iconName', '按钮文字')` 小按钮
   - `T('myAct', 'iconName')` 纯图标按钮
   - 需要下拉三角加 `AR`；需要弹出菜单加 `{ menu: 'menuName' }`
2. 在 `js/commands.js` 里注册处理函数：`ACTIONS.myAct = function(){ … }`
   （也可写在 `js/charts.js` 的 `ACTIONS` 对象字面量里）
3. 若要在菜单里出现，再到 `js/menu.js` 的 `MENUS` 中加菜单项。

### 2. 新增一个公式函数

在 `js/formula.js` 的函数表 `FN` 中加一项即可，例如：

```js
SQRT: function (args) { return Math.sqrt(Number(args[0]) || 0); }
```

区域的取值用 `rangeValues()`，参数解析参考已有的 `SUM` / `COUNTIF`。

### 3. 新增一个对话框

在 `js/dialogs.js` 的 `DIALOGS` 里加一支：

```js
myDlg: {
  title: '我的对话框', width: 460,
  body: () => '<div class="frow"><label>字段</label><input class="inp"></div>',
  foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: dlg => toast('已确定') }]
}
```

调用：`openDialog('myDlg')`。

### 4. 新增一个图标

在 `js/core.js` 的 `I` 对象里加一条 `图标名: '<path .../>'`（只写 `<svg>` 内部
内容，坐标建议基于 24×24 视窗），然后 `ico('图标名', 15)` 使用。

### 5. 修改主题色 / 界面尺寸

只改 `css/tokens-base.css` 的 `:root` 变量：`--brand`（主绿色）、`--line`（边框）、
`--ribbon-h`（功能区高度）等。

### 6. 新增图表类型

在 `js/charts.js` 的 `addChartWindow(type, showTitle)` 里给 `option` 增加一个分支；
图表容器是浮动窗内的 `div`，已接入 ECharts 自适应。

---

## 六、任务窗格与操作记录器

### 结构
- 窗格 DOM 写在 `index.html` 的 `.sheet-area` 内（`.gwrap` 之后），样式在 `css/sidepanel.css`，
  逻辑在 `js/sidepanel.js`；id 前缀区分用途：`rec*`（记录）、`sp*`（窗格与格式）、`info*`（信息）。
- 三处入口都能开关窗格：顶栏 `#btnRecord`、状态栏 `#paneBtn`、「视图 → 显示 → 任务窗格」。
- 窗格宽度写在行内 `style.width`，默认 302px，拖动左边缘可在 220~620px 间调整；
  收起时只是给 `.sheet-area` 加 `pane-off` 类，不销毁 DOM。

### 操作记录器 Recorder
- 开关：顶栏「开始记录 / 停止记录」、窗格底部「停止记录」、「视图 → 宏 → 录制宏」。
- 捕获来源：包装 `runAction`（功能区与菜单命令）、`setCellInput`（单元格输入，同一批写入
  自动合并为一条）、`undo` / `redo`。
- 条目字段：`{ id, n: 序号, t: 时间, kind, text, op, pre }`，`kind` 取 `sys / cmd / input / undo / redo`，
  中文名见 `REC_TAG`；列表最多保留 300 条；支持清空、复制、导出 txt。
- `pre` 是该步执行前的整簿快照，`cmd` / `input` / `undo` / `redo` 四类都附带；`op` 仅 `cmd` / `input`
  附带，当前保留备用（删除流程改为截断回退后已不再重放）。
- **列表倒序显示**：最新的步骤排在最上方，列表顶部即最近一步操作；导出 / 复制的文本同样为倒序。
  `n` 是操作步号（只增不减），删除某条后其余条目序号不重排，便于追溯原始顺序。
- **删除步骤 = 连同其后步骤一起删除**：每条记录右侧有「×」按钮（`.rec-del`），`Recorder.remove(id)`
  按条目唯一 `id` 定位。删除第 k 步时，第 k 步及其后的所有步骤**一并删除**（例：共 10 步删第 7 步，
  则第 7、8、9、10 步全部消失），表格 `restore` 到该步执行之前的快照，被删步骤的效果全部消失。
  回退点优先取该步自己的 `pre`；该步若是标记类（无 `pre`），取其后第一个带 `pre` 的步骤的快照
  （两者指向同一个「该步之前」状态）。删除前的整簿状态会 `pushUndo()`，误删可按 Ctrl+Z 撤回。
- `sys`（开始 / 停止记录）不带 `pre`；若它之后没有带 `pre` 的步骤，删除时只移除记录文本、不改动表格。
- 新增一种记录类型：在 `REC_TAG` 加键值，再在相应位置调用 `Recorder.note(kind, 描述, { pre })`。

### 新增一个侧栏面板
1. `index.html` 的 `.sp-tabs` 里加 `<button class="sp-tab" data-pane="xxx">面板名</button>`；
2. `.sp-body` 里加 `<section class="sp-pane" data-pane="xxx">…</section>`；
3. 在 `js/sidepanel.js` 的 `PANE_TITLE` 加标题，并在 `syncSidePane()` 中调用该面板的同步函数。

---

## 七、界面布局加固说明

功能区在窄窗口下容易出现按钮挤压、文字重叠。`css/ribbon-extra.css` 中统一做了约束：

- `.rb-group` / `.rb` / `.rb-col` 一律 `flex: 0 0 auto`，**禁止被压缩**；
- 小按钮文字 `white-space: nowrap`，纯图标按钮按内容自适应宽度；
- `.ribbon` 右侧保留 28px，避免右下角的折叠按钮盖住最后一个分组；
- 空间不足时由功能区整条**横向滚动**承接，而不是压缩按钮。

新增按钮若发现排布异常，优先检查是否在这三条规则之外单独写了宽度/收缩样式。

---

## 八、公式助手与可选本地后端

### 公式助手（formulahelp.js）

在编辑栏或单元格里输入 `=` 后自动接管按键，交互向 WPS 靠齐：

- **候选下拉**：边打边按前缀匹配（前缀命中排最前），默认选中第 1 条；
  `↑ / ↓` 换项，`Enter` / `Tab` 采纳，`Esc` 收起。
- **参数提示**：采纳补全后自动补齐成对括号并把光标停在括号内；随后按当前参数
  位置提示参数名与含义，输入 `,` 自动推进到下一个参数。
- **右括号自动跳过**：光标后已是 `)` 时再输 `)` 只右移光标，不重复插入。
- **鼠标拾取**：编辑公式时（编辑栏里或单元格内都行）直接点选单元格、或按住拖选一片
  区域，把 `A1`、`A1:B2` 这样的引用插到光标处；焦点留在原编辑器里，可连续拾取累加引用，
  松手后选区自动还原到原来的活动单元格，`Esc` 退出编辑。

帮助表是 `FX_FN`（72 项，形如 `名称: { sig, desc, args }`），输入框刚聚焦时给的
常用清单是 `FX_DEFAULT`（12 项）。新增函数说明往 `FX_FN` 里补一条即可。

拾取能连续操作依赖两条实现约定，改 `render.js` / `formulahelp.js` 时要一并守住：

- 单元格画进独立的 `#gridLayer` 图层（`renderGrid()` 只重建这一层），
  正在编辑的输入框与选区覆盖层不会被重绘清掉；
- `fxEditingBar()` 同时认「编辑栏 `#fxInput`」与「单元格内编辑框 `editbox`」两种焦点；
  编辑栏聚焦时再用 `fxBarDirty` 区分「用户已改动内容」与「只是聚焦」，前者才跳过覆盖，
  回车提交或点格切换后照常刷新，保证编辑栏与单元格内容一致。

还有两处与「能不能顺畅输入」直接相关，改动 `render.js` / `interaction.js` / `formulahelp.js` 时需留意：

- **双击进编辑改为自行判定**：`gcanvas` 的 `mousedown` 里会 `preventDefault()` 并重建网格 DOM，
  浏览器因此**不再派发 `click` / `dblclick`**（实测两者计数恒为 0），若把双击挂在 `dblclick`
  事件上就永远进不了编辑。现由 `mousedown` 按「同一单元格 400ms 内两次按下」判定
  （`lastGridClick`），与 `dblclick` 监听互为兜底。
- **函数候选只做前缀匹配**：`fxMatch()` 仅在输入以字母开头时才列出候选，避免输入数字
  （如 `=1+2` 里的 `2`）误弹候选，导致回车被候选列表吞掉、公式提交不上去。

### 可选本地数据增强服务（server/ + backend.js）

**不装它界面完全可用**：CSV 导入导出、选区统计等已在前端兜底；装好后可借 pandas
处理更重的数据。

```bash
python3 server/server.py --port 8765      # Python 3.13；pandas 可选
```

服务只监听 `127.0.0.1`（不对外），接口共 **14 个**（2026-12-22 按代码实测核对；
此前文档写 8 个，已过期）：`/api/health`、`/api/stats`、`/api/pivot`、`/api/sort`、
`/api/dedup`、`/api/csv/parse`、`/api/csv/build`、`/api/csv/summary`、`/api/describe`、
`/api/logs`、`/api/db/types`、`/api/db/test`、`/api/db/tables`、`/api/db/query`。
界面入口在「数据」选项卡的**数据增强**按钮，面板内 8 个按钮：
检测本地服务、导入 CSV 到表格、导出当前工作表 CSV，以及 4 个依赖后端的操作
（选区描述统计 / 透视汇总 / 按首列排序 / 去除重复行，未连接时自动置灰）。
服务地址在 `backend.js` 的 `BE.url`，改端口时同步改这里。

#### 安全边界（2026-12-22 安全评审后加固）

这个服务虽然只监听回环地址，但**本机任何进程、以及浏览器里打开的任何网页**都能访问它，
因此有两道针对性防线：

**1）数据库网关强制只读。** `/api/db/query` 执行的是请求带来的 SQL。原先只检查语句的**首个单词**，
实测下列输入全部原样放行：`SELECT ... INTO OUTFILE`（MySQL 任意文件写）、
`SELECT ... INTO DUMPFILE`（可直接落 webshell）、`WITH x AS (...) DELETE FROM ...`
（PostgreSQL 借 CTE 写数据）、`SELECT 1; DROP TABLE ...`（语句堆叠）、
`PRAGMA journal_mode=...`（SQLite 写操作）。现在 `_db_assert_readonly()` 拒绝一切写操作与文件写出；
扫描前先剥离字符串字面量与引号标识符，所以 `SELECT update_time FROM logs`、
``SELECT `update` FROM `delete_log` `` 这类**不会被误伤**（9 条恶意输入 + 8 条正常查询已加断言）。

**2）`Origin: null` 默认拒绝。** 浏览器对 `sandbox` iframe、`file://`、`data:` 页面都发送
`Origin: null`；原实现无条件放行，且 `_cors()` 会把 `null` 回显成
`Access-Control-Allow-Origin: null` —— 实测意味着**任意网页都能开一个 sandbox iframe
调用本机接口并读回响应**。现改为默认拒绝。

> **如果你是用 `file://` 直接打开 `index.html`**（本项目支持这种用法：脚本按普通 script
> 顺序加载组织，不是 ES Module），前端发出的 Origin 经**真实 Chrome 实测是字符串 `file://`，
> 不是 `null`**，同样会被默认策略挡住。此时请显式加开关启动：
>
> ```bash
> python3 server/server.py --port 8765 --allow-file-origin
> ```
>
> ⚠️ **别用错开关**：`--allow-null-origin` **帮不上 file:// 场景**（实测加了它，
> file:// 页面仍然 `Failed to fetch`）。两个开关互相独立，各管一种 Origin：
>
> | 开关 | 放行的 Origin | 什么时候需要 | 风险 |
> | --- | --- | --- | --- |
> | `--allow-file-origin` | `file://` | 用 file:// 直接打开 index.html | 较低：远端网页无法让浏览器发出该 Origin |
> | `--allow-null-origin` | `null` | sandbox iframe / `data:` 页面 | **较高**：任意网页都能借 sandbox iframe 伪造 |
>
> 开启任一开关时服务都会在日志里记 WARNING；被拒绝时接口返回**可操作的提示**
> （含 `hint` 字段指明该用哪个开关），而不是笼统的「校验未通过」。
> 两个开关都**不会**放宽外部 Origin —— `http://evil.com` 之类仍然一律 403。
>
> 补充一条历史事实：旧实现放行 `Origin: null` 时，file:// 场景**本来就是坏的**
> （`file://` 不匹配回环正则，一律 403）。也就是说那次放行没换来任何可用性，
> 只是白开了 sandbox iframe 那个洞 —— 所以改为默认拒绝**没有任何回归代价**。

以上都有回归断言看守：`python3 test/server.assert.py`（40 条，已进 CI）。

---

### 数据库网关（可选，server/server.py + backend.js + nodecanvas.js）

纯前端本身不能直连数据库，这一能力由「可选本地服务」承担。服务端新增 4 个接口：

- `GET /api/db/types`：列出支持的数据库类型与驱动安装状态；
- `POST /api/db/test`：连接测试；
- `POST /api/db/tables`：列出库中的表 / 集合；
- `POST /api/db/query`：执行查询，返回 `{headers, rows}`。

覆盖 SQLite（标准库，开箱可用）、DuckDB、MySQL / MariaDB、PostgreSQL、SQL Server、
Oracle、ClickHouse、达梦、MongoDB；除 SQLite 外需在本机 `pip install` 对应驱动，
未装时接口返回安装命令。服务仍只监听 `127.0.0.1`。

前端有两个入口：

- 节点工作区：数据源类新增「数据库」节点，填好连接信息后点「测试连接 / 数据表 / 载入数据」，结果直接进流水线；
- 数据选项卡 · 数据工具 →「数据库」：在对话框里查询，结果可「写入当前工作表」。

## 九、单元格数据填充

`fill.js` 复刻 WPS 的填充手柄能力，接线点在 `interaction.js`（拖拽 / 双击）、
`history.js`（快捷键）、`menu.js`（填充菜单）、`dialogs.js`（序列对话框）。

- **拖拽填充**：选区右下角有填充柄（`#fillDot`）。按住左键拖动，蓝色预览框显示将
  覆盖的区域，松开即填充。引擎自动识别源数据规律：数字等差、日期递推、星期 /
  月份 / 季度循环、带前缀编号（`第1项` → `第2项`）、前导零编号（`A001` → `A002`）、
  英文月份名；识别不了则按原样复制。拖动时按住 Ctrl 强制改为复制。
- **公式平移**：源为公式时按相对引用整体平移（`=A1+B$2` 向下拖一格变 `=A3+B$2`），
  绝对引用 `$A$1` 不动。
- **双击填充柄**：按相邻数据区（左右两列中较长的一段）自动填到该区域末尾。
- **自动填充选项浮钮**：填充完成后在区域右下角出现圆钮（`.fillopts`），可切换
  「复制单元格 / 填充序列 / 仅填充格式 / 不带格式填充 / 序列…」。
- **序列对话框**：菜单「填充 → 序列…」可指定类型（等差 / 等比 / 日期 / 自动填充）、
  步长与终止值。
- **智能填充**：菜单「数据 → 智能填充」或 `Ctrl+E`，按列内既有规律推测后续值。
- **方向填充**：`Ctrl+D` 向下填充、`Ctrl+R` 向右填充，把选区首行 / 首列的值复制
  （或按公式平移）到选区其余部分。

---

## 十、条件格式

`conditional.js` 复刻 WPS 的「条件格式」能力。渲染侧在 `render.js` 的
`renderGrid()` 末尾回调 `condPaint()` 逐格套用命中的规则样式；菜单项在 `menu.js`
的 `mCondFmt`（功能区「开始 → 样式 → 条件格式」）。

- **突出显示单元格规则**：大于 / 小于 / 介于 / 等于 / 文本包含（可设为不包含）/
  发生日期（今天 / 昨天 / 本周 / 本月 / 今年等 12 档）/ 重复值 / 唯一值。
- **项目选取规则**：最大的 N 项、最小的 N 项（可切百分比）、高于平均值、低于平均值。
- **数据条**：渐变填充 / 实心填充，按数值在区域内的比例占据单元格宽度。
- **色阶**：三色刻度（红-黄-绿）、双色刻度，按数值在区域最小值与最大值之间插值着色。
- **图标集**：三色箭头 / 三色交通灯 / 三色旗 / 三符号 / 五色箭头 / 五象限评级，可反转次序。
- **新建规则**：菜单「条件格式 → 新建规则…」，含单元格值 / 排名 / 平均值 / 唯一重复 /
  数据条 / 三色刻度 / 图标集七类。
- **管理规则 / 清除规则**：菜单「管理规则…」列出当前表全部规则（优先级、区域、描述、
  格式预览），可逐条删除或全部清除；「清除规则」删除与所选区域相交的规则。

规则对象字段：`{ r1,c1,r2,c2, type, v1,v2, op, rank, percent, style, reverse, grad,
fmt:{ col, bg, bd }, priority }`，存放在工作表的 `conds` 数组，随撤销 / 重做与整簿
快照一起保存。命中判断见 `cfMatch()`；渲染见 `condPaint()`——「突出显示 / 项目选取」
走单元格格式通道，「数据条」「色阶」「图标集」各自独立通道，可与格式规则叠加。

---

## 十一、流程管理与节点工作区

这一章对应顶栏 R 图标右侧的两个按钮：**流程管理**（`id="btnFlows"`）与
**节点工作区**（`id="btnNode"`），分别由 `flows.js` 与 `nodecanvas.js` 实现。
两者共用一套「流程包」数据格式，因此录制的步骤、别人分享导入的步骤、
节点工作区保存的工作流可以在同一个面板里统一管理与互相复现。

### 流程管理与导入导出（flows.js）

流程包对象 `{ v, sig, id, name, author, type, created, init, steps, nodes, replayable }`：

- `steps`：录制步骤数组，每条 `{ n, t, kind, text, op }`，`op` 是可回放的动作描述。
- `init`：首个步骤携带的起始工作表快照，保证别人导入后能回到同样的起点。
- `type`：`self`（自己录制）/ `shared`（他人分享导入）/ `node`（节点工作区保存）。

| 函数 | 作用 |
|---|---|
| `flowsLoad()` / `flowsWrite()` | 读取 / 写入流程库（localStorage） |
| `flowPackFromRecorder(name, type)` | 把当前记录面板里的步骤打包成流程包 |
| `flowParseText(text)` | 解析导入文本，兼容分享码与流程包 |
| `flowUpsert/flowDel/flowRename/flowGet` | 流程的增改删查 |
| `flowDownload(flow)` / `flowBundleDownload()` | 单条导出 / 全量导出为 JSON |
| `flowShareCode(flow)` | 生成纯 JSON 分享码，供他人复制粘贴导入 |
| `flowLoadToRecorder(flow)` | 把流程包载入记录面板并逐步复现到表格 |
| `openFlowsMgr()` / `initFlows()` | 流程管理面板与初始化 |

操作入口：顶栏「流程管理」按钮打开面板，面板内可导出 / 复制分享码 / 删除 / 重命名；
记录面板新增「导入」按钮（`id="recImport"`），粘贴分享码即可复现别人的步骤。
导入进来的流程统一标记为 `shared`，在面板里可与自己的流程区分。

### 节点工作区（nodecanvas.js）

顶栏「节点工作区」按钮打开一个独立的无限画布工作区，界面自上而下分两段：

- **预览窗口**：默认占工作区高度的 **60%**，可切「表格 / 图表」两种视图。
- **节点编辑画布**：其余高度，支持缩放、平移（无限画布）与节点连线。
- 两段之间是**可拖动的分隔条**（`#ncSplit`），拖动后比例会记住，不限于 60%。

节点类型表 `NC_TYPES` 把 Excel 的每一类操作都封装成一个可拼接的节点，共 **50 个节点、分 12 类**（S6.64 补强查找替换/拆分行/公式列/筛除空行重复行/冻结隐藏/按行排序/条件格式规则/执行表格命令）；
左侧节点库按分类分组展示（`NC_CATS`），顶部还有**关键字搜索框**，节点多了也不难找：

| 分类 | 节点 |
|---|---|
| 数据源 | `src` 数据源 |
| 数据清洗 | `dedup` 去重 / `delBlank` 删除空行 / `clean` 清除空行空列 / `fillNA` 填充空值 / `typeconv` 类型转换 |
| 筛选排序 | `filter` 筛选 / `advFilter` 高级筛选 / `topN` 前/后 N 项 / `sort` 排序 / `sortMulti` 多列排序 / `shuffle` 随机排序 |
| 行与列 | `insRow` 插入行(n) / `delRow` 删除行(n) / `insCol` 插入列(n) / `delCol` 删除列(n) / `setCell` 修改单元格 / `transpose` 转置 / `textToCol` 文本分列 / `mergeCols` 合并列 |
| 计算汇总 | `calc` 计算列 / `agg` 汇总统计 / `groupAgg` 分组汇总 / `pivot` 数据透视 / `subtotal` 分类汇总 / `consolidate` 合并计算 / `rank` 排名 / `cumulate` 累计 |
| 文本处理 | `textCase` 大小写 / `textTrim` 删除空格 / `textSub` 文本截取 / `textReplace` 文本替换 / `textLen` 文本长度 |
| 查找连接 | `vlookup` 查找引用 / `join` 双表连接 |
| 序列填充 | `series` 序列填充 / `dateSeries` 日期序列 |
| 数字格式 | `numfmt` 数字格式 |
| 条件格式 | `cond` 条件格式 |
| 图表可视 | `chart` 图表 |
| 输出 | `out` 输出 |

**多输入节点**：`consolidate`（合并计算）、`vlookup`（查找引用）、`join`（双表连接）需要两条及以上连线，
执行时取各自前置节点的输出（登记在 `NC_MULTI` 里，由 `ncApplyMulti()` 处理）；其余为单输入节点，走 `ncApplyNode()`。
节点顺序完全由连线决定，与摆放位置无关。

#### 行与列节点：插/删 n 行 n 列 + 修改单元格

- `insRow` 插入行：`位置` + `行数` n，在指定数据行前插入 n 行空行；位置留空则追加到末尾。
- `delRow` 删除行：`起始行` + `行数` n，从起始行起删 n 行；早期工作流若填过「结束行」，
  仍按 起始行~结束行 这个区间删，旧流程不受影响。
- `insCol` 插入列：`位置`（列名或字母，留空则末尾）+ `列数` n + `列名` + `初值`；
  一次插 n 列时列名自动排成「新列1、新列2…」，数据行统一填初值。
- `delCol` 删除列：`列` + `列数` n，从该列起连续删 n 列。
- `setCell` 修改单元格：`行`、`列` 都能填范围——行填 `1` 或 `2:5`（留空 = 全部数据行），
  列填 `A`、`A:C` 或列名（留空 = 全部列），`值` 会写进命中的每个单元格；
  行号越界或列名写错时不改动原数据。列既认标题行里的表头名，也认 Excel 列标 A、B、C…。

#### 连线由用户拖拽完成

- 从节点**右侧圆点**（`.nc-out`）按住拖到目标节点上松开，即建立一条连线；拖动期间有虚线跟随、
  目标节点高亮，按 `Esc` 或在空白处松开即取消。
- **双击**一条连线即可删除；删除节点时与它相连的连线一并移除。
- 自连、重复连线、会形成环的连线都会被拒绝并给出提示；`src` 没有输入口、`out` 没有输出口。
- 运行时按连线做**拓扑排序**（`ncTopo()`）执行，与节点摆放位置无关；未连线的节点不参与运行，
  运行后会提示还有几个节点没连线。
- 早期版本按数组顺序串行执行，导入旧工作流时会自动按原顺序补成一条链，保持兼容。

#### 数据源节点：默认没有文件

`src` 节点的「来源」有三种，默认是**本地文件**且**尚未选择文件**：

| 来源 | 说明 |
|---|---|
| 本地文件 | 点「选择文件…」打开系统文件框，支持 `.csv` / `.txt` / `.tsv` / `.json` / `.xlsx` |
| 已打开的文件 | 直接引用**当前工作簿**里的数据，不额外读盘 |
| 手动粘贴 | 在节点内直接录入制表符或逗号分隔的文本 |

`.xlsx` 由本地解压后解析 XML（`ncUnzipXlsx()` 走浏览器 `DecompressionStream`），
不依赖外部库、也不需要联网；旧版 `.xls` 二进制格式请先另存为 `.xlsx` 或 `.csv`。
数据源还没有数据时，预览窗口会给出引导并提供「载入示例数据」按钮方便试跑。

#### 数据库节点（可选）

数据源类新增一个「数据库」节点，和本地数据源一样是流水线起点（没有输入口）：

- 字段：类型 / 主机 / 端口 / 库（或文件）/ 用户 / 密码 / SQL（或集合）；
- 三个操作：测试连接、数据表（列出库中的表，点一下即填 `SELECT * FROM …`）、载入数据；
- 载入结果按「首行标题 / 标题行数」解析，之后可以接计算列、筛选、图表等节点；
- 「数据库」节点与「数据源」节点同为起点，运行流水线时取排在前的那个作为表头设定来源；
- 未启动本地服务时，节点内会提示「数据库能力依赖本地服务组件」。

#### 首行标题与标题行数

`src` 节点的「首行标题」是二选一：选**「是」**时按 1 行表头解析（第 1 行当列名、数据从第 2 行开始）；
选**「否」**时节点里会**多出一个「标题行数」输入框**，由用户自己填 `1`、`2`、`3`…

- 「标题行数」决定前几行被当作标题：填 `2` 表示前两行都是标题（常见于两行合并表头），数据从第 3 行开始。
- 列名取**标题区最后一行**（第 `N` 行）的值；该行某列没有内容时回落到列标 `A`、`B`、`C`…
- 填 `0` 表示整张表都是数据、没有标题行；填得比表还长时预览会提示「只有标题、没有数据行」。
- 解析值由 `ncHeadRows()` 统一给出，变换节点、条件格式、预览表格与图表都按它跳过标题行。

#### 节点自适应

- 节点卡片宽度按名称与字段内容自动伸缩（`200~340px`，`ncNodeWidth()`），高度随内容自适应。
- 打开工作区、拖动分隔条、改变窗口大小后画布会自动重新适应，节点始终落在可视范围内（`ncZoomFit()`）；左侧还会留出节点库面板的宽度，整理或适应后节点不会被面板挡住。
- 预览表格自适应换行，图表在尺寸变化后自动 `resize()`。

#### 预览表格增强

预览窗口的表格按 Excel 习惯重排，便于直接核对数据源：

- **列标行**：表头第一行是 Excel 风格列标 `A`、`B`、`C`、`D`…（超过 26 列自动变 `AA`、`AB`），第二行才是列名。
- **行号列**：左侧行号与主表行号一致（含标题行在内从 1 数起）。
- **数值列右对齐**：某列超过六成的非空值是数字就自动右对齐，文本列仍左对齐。
- **空值淡显**：空单元格用浅底标出，避免和数字 `0` 混淆。
- **隔行浅底**：偶数行浅底分色，长表更易横向读。
- **表头吸顶**：列标行与列名行都吸顶，纵向滚动时不跟着跑掉。
- **统计栏**：预览工具条右侧显示「共 N 行 × M 列 · 标题 K 行 · 来源 · 条件格式条数」。
- 数据源节点内另有一条小字状态条（`.nc-srcinfo`），写明当前载入多少行多少列、按几行标题解析。

#### 布局便捷工具（整理 / 网格 / 右键菜单）

节点多了以后手工摆位很麻烦，画布给了一组一键工具，入口在**顶栏「整理布局」按钮**与**画布右下角工具条**：

- **一键整理布局**（`ncAutoLayout()`）：按连线拓扑分层，让上游节点排在最左、下游依次靠右，同层节点纵向均匀分布，排完自动对齐网格并适应窗口。
- **对齐网格**（`ncSnapAllToGrid()`）：把所有节点吸附到 `24px` 网格（`NC_GRID`），横平竖直更整齐。
- **网格吸附**（`ncToggleSnap()`，`NC.snap`）：开启后拖动节点松手会自动对齐网格；工具条按钮呈按下态表示已开启。
- **重置视图**（`ncResetView()`）：缩放回 `100%`、视图回到原点。
- **右键菜单**（`ncShowMenu()` / `ncHideMenu()`）：画布空白处右键给出整理 / 对齐网格 / 网格吸附 / 适应窗口 / 重置视图；节点上右键可「适应窗口」或直接删除该节点。
- **快捷键**：`Ctrl+Shift+L` 整理布局、`Ctrl+Shift+G` 对齐网格、`Ctrl+0` 重置视图（输入框聚焦时不触发）。
- 节点分层由 `ncLayoutLevels()` 计算（Kahn 拓扑最长路径），有环时环内节点归到最后一层之后；坐标吸附统一走 `ncSnapNum()`。

关键函数：`openNodeWorkspace()` / `closeNodeWorkspace()`、`ncAddNode()`、`ncRun()`、`ncHeadRows()`、
`ncFieldShow()`、`ncSetView('table'|'chart')`、`ncRenderPreview()`、`ncRenderLinks()`、`ncAddEdge()` / `ncDelEdge()`、
`ncPickFile()` / `ncOnFilePicked()`、`ncZoomFit()`、`ncAutoLayout()` / `ncSnapAllToGrid()` / `ncResetView()` / `ncToggleSnap()`、`initNodeCanvas()`；
状态集中在全局对象 `NC`（`nodes / edges / linkDrag / split / viewMode / out / sel` 等）。

---

## 十二、错误处理与运行日志

分「前端运行日志」与「后端服务日志」两层，互不依赖：不起后端，前端日志照样工作。

### 前端：全局错误捕获 + 运行日志中心（errorlog.js）

- **自动捕获**：`window` 的 `error` 事件（脚本运行时错误与资源加载失败）与
  `unhandledrejection`（未处理的 Promise 拒绝）都会入日志，尽量带上文件、行列号与堆栈。
- **统一入口 `RSLog`**：`log/debug/info/warn/error(tag, msg, detail)` 写日志；
  `safe(fn, tag, fallback)` 与 `wrap(fn, tag)` 用来包住可能出错的代码，异常自动记录并返回降级值。
- **分级**：`debug / info / warn / error` 四级，级别只影响筛选与徽标，不影响记录。
- **合并**：同级别、同来源、同内容的重复日志在 3 秒窗口内合并为一条并累计 `×N`，
  避免刷屏；窗口内允许中间插入其它日志，所以「错误 + 它顺带弹出的提示」也不会打断合并。
- **接入点**：基础提示 `toast()`（按内容判定记为警告或信息）、图表渲染失败、
  后端调用 `beCall()`（未启动服务与接口报错各记一条）、节点执行 `ncRun()`，以及 `boot()` 的每个启动阶段。
- **查看入口**：状态栏右下角「日志」徽标（出现错误后显示「错误 N」并转为告警色）点击即开，
  快捷键 `Ctrl+Alt+L` 开 / 关，也可走「视图 → 诊断 → 运行日志」。
- **面板能力**：级别筛选（全部 / 信息 / 警告 / 错误）、关键词搜索（来源与内容）、
  详情展开（堆栈）、自动滚底开关、清空、复制、导出 `.txt` / `.json`，
  以及「后端日志」一键读取本机服务日志尾部。
- **容量**：默认保留最近 1000 条，面板底部可切 500 / 1000 / 2000 / 5000，超出按时间淘汰；
  日志只存在浏览器内存中，刷新页面即清空，需要留存请用「导出」。

### 后端：标准日志 + 轮转文件（server/server.py）

- 用标准库 `logging` 同时输出到终端与 `server/logs/server.log`，文件按大小轮转。
- 每个请求记一条访问日志（客户端 · 方法 · 路径 → 状态码），异常带完整堆栈；不打印敏感信息。
- `GET /api/logs?lines=N` 返回日志尾部（默认 200 行，上限 2000），供前端「后端日志」视图读取。
- `--log-level` 可调级别（DEBUG / INFO / WARNING / ERROR，默认 INFO）。

---

## 十三、已知限制

- 宏、云字体、PDF 转换、数据恢复等命令依赖账号或服务端，点击后只给出
  界面提示，不会产生真实外部操作。
- 操作记录只记录「命令 / 输入 / 撤销 / 重做」四类动作，不记录鼠标移动、滚动与单纯换选区；
  记录面板里的当前步骤保存在内存中，刷新页面即清空，需要留存请用「导出」；
  已存进流程库的流程会持久保存在浏览器本地（`localStorage`），刷新与重开都还在。
- 公式引擎为演示级实现，支持常见运算符与内置函数，但不覆盖动态数组、数组公式等
  高级特性；区域引用为整列/整行以外的一般区域。
- 单元格数据为稀疏存储，最大 500 行 × 100 列（`MAXR` / `MAXC`，见 model.js）。
- 单元格数据不读写真实文件：主「保存」按钮已真落盘（IndexedDB，S6.42），
  刷新页面回到空白工作簿但已保存版本可经「数据恢复」取回（仅限本浏览器本地，
  跨设备/跨浏览器备份不在能力范围）；Ctrl+S 与「关闭工作簿」的保存选项已对齐真落盘。
  流程库中的流程会保留。
- 本地数据增强服务需手动启动（`python3 server/server.py`），未启动时相关操作置灰，其余功能不受影响。

---

## 十四、质量门禁与测试

改完代码先跑门禁，再提交：

```bash
bash test/ci.sh
```

门禁共九步，任一失败即整体失败（每一步都管道到 tail，脚本开头设了 set -o pipefail，测试失败不会被掩盖）：

| 步骤 | 脚本 | 查什么 |
|---|---|---|
| 1 | `node --check` 全部 js | 语法错误、括号不闭合这类硬错误 |
| 2 | `test/smoke.js` | 两版真机加载：加载期无脚本错误、关键模块齐全、`boot()` 各阶段全成功、动作表达标 |
| 3 | `test/formula.assert.js` | 公式引擎：百分比、`TEXTJOIN`、日期函数、除零与越界错误码等 178 条 |
| 4 | `test/security.assert.js` | `esc()` 转义、单元格原文进属性前转义、口令字段遮蔽、导出剔除 `password` |
| 5 | `test/guard.assert.js` | 加载期防护：正常时 `__rsReady === true`，缺文件时必须出现可见错误卡片 |
| 6 | `python3 -m py_compile server/server.py` | 可选后端语法 |
| 7 | `test/server.assert.py` | 可选后端接口：版本、`Origin` 跨站拦截、请求体 > 16 MB 返 413 |
| 8 | `test/bench-baseline.assert.js` | S5 基线门禁机制自检（13 条，小规模） |
| 9 | `test/bench.js --baseline test/bench-baseline.json` | 30 万行基准 3 轮中位数与基线对比，劣化即失败（阈值可调） |

冒烟与断言脚本用 jsdom **真机加载页面**（不是静态扫描），所以能挡住「某个 js 丢失 /
加载顺序被打乱 / 初始化阶段抛错」这类会让界面白屏的阻断级问题。依赖安装见下。

```bash
# 在 test/ 目录安装 jsdom（若已在 _verify/node_modules 装过，脚本会自动回退复用）
cd test && npm i jsdom
```

规模基准是第 9 步（耗时约 2～3 分钟，进门禁但可用 BENCH_SKIP_BASELINE=1 跳过判定）：

```bash
node --expose-gc --max-old-space-size=3000 test/bench.js --baseline test/bench-baseline.json
bash test/rebuild-bench-baseline.sh        # 换机 / 换 Node 大版本后重建基线
node test/verify-bench-stability.js --runs 3 # 连续稳定性证据（不进 CI）
```

基线随机器锚定：`meta` 记录 platform / cpu / node / 采样轮数，跨机型复用前先核对。劣化判定口径是「比值超 35% 且绝对增量 ≥2 ms」，内存与字节量只记录不判定；阈值可用 `BENCH_TOLERANCE` / `BENCH_MIN_DELTA` 调整。

基准数字与后续优化路线见 `docs/optimization-plan.md`。

---

## 十五、版本管理（Git）

本工程已用 Git 做版本管理，仓库建在 `ReScrub-light/` 目录内。常用操作：

```bash
# 查看当前状态与提交历史
git status
git log --oneline --graph --decorate

# 提交一次改动
git add -A
git commit -m "说明本次改了什么"
```

约定：

- `.gitignore` 排除了编辑器 / 系统 / 临时文件与打包产物（如 `*.zip`）；
  `vendors/` 下的第三方库是离线运行的必要依赖，**必须入库**，不要加进忽略规则。
- `.gitattributes` 统一按 LF 归一化换行，`vendors/*.min.js` 按二进制处理，
  避免 Windows 与 Linux 协作时出现「整个文件全行改动」的假 diff。
- 修改模块时遵守加载顺序约定：**编号即加载顺序、只向后依赖**；
  新增文件在 index.html 里插到依赖它的最早模块之前，并同步本表与 `test/load-order.assert.js`。
- 提交信息建议写明改动模块与目的，例如
  `feat(sidepanel): 删除记录步骤时连同其后步骤一起截断`。

> 若本机没有全局 Git 身份，可在仓库内单独设置：
> `git config user.name "你的名字"` 与 `git config user.email "you@example.com"`。
