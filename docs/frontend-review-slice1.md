# 前端评审（第一轮切片）：一个真实泄漏 + 一个空撤销缺陷

> 状态：已完成本轮切片（2026-12-22）
> 范围：假功能/只写不读、成功提示与实际不符、监听器泄漏、忙碌闸门漏网入口
> 相关：`docs/undo-begin-guard.md`、`docs/mutator-guard.md`、`docs/action-honesty.md`（若有）

## 0. 为什么是我自己做

`frontend-review` 委派给本地小模型子代理**两次**都因 provider 400 超时失败、零产出；
第三次改用云端 strong 层（`frontend-review-cloud`）仍在跑。为了不干等，我先自己做了
评审清单里**可实测、判据明确**的四项。本文记录结果，包括**排除掉的虚警** ——
负面结论同样有价值，能防止后人重复排查。

## 1. 监听器泄漏：图表 resize（真实缺陷，已修）

### 1.1 缺陷

`js/charts.js` 的 `addChartWindow()` 每渲染一个图表就执行：

```js
window.addEventListener('resize', () => chart.resize());
```

用的是**匿名箭头函数** → 永远无法 `removeEventListener`。而 `addChartWindow()` 是
「**每次插入图表**」都会走的路径（`commands.js`、`dialogs.js` 均有调用）。

后果：
- 反复插入图表 → window 上的 resize 监听器**无限累积**；
- 每个监听器都持有 `chart` 实例（连带 canvas 与 DOM 子树）→ **无法被回收**；
- 每次窗口 resize 还要对一堆**已脱离文档**的图表做无用 `resize()`。

### 1.2 修复

改为「全局只装一个监听器 + 登记表」：

```js
const chartResizeList = [];
let chartResizeBound = false;
function chartRegisterResize(host, chart) {
  chartResizeList.push({ host, chart });
  if (chartResizeBound) return;
  chartResizeBound = true;
  window.addEventListener('resize', function () {
    for (let i = chartResizeList.length - 1; i >= 0; i--) {
      const it = chartResizeList[i];
      /* 宿主已脱离文档 → 剔除，释放对 chart 的引用（这是泄漏的关键收口） */
      if (!it.host || !it.chart || !document.contains(it.host)) { chartResizeList.splice(i, 1); continue; }
      try { it.chart.resize(); } catch (e) { chartResizeList.splice(i, 1); }
    }
  });
}
```

建图后那句一次性的 `setTimeout(() => chart.resize(), 200)` 是**合法**的，保留不动 ✓

### 1.3 验证

`test/chart-resize-leak.assert.js`（**12 条**，已进 CI）。用「会记录 `addEventListener`
调用次数的假 window」直接验证判据：

- 注册 12 个图表 → window 上的 resize 监听器**只有 1 个** ✓
- 登记表条数 = 注册数 ✓；触发一次 resize，12 个在册图表各被 resize 一次 ✓
- 宿主全部脱离文档后 → **登记表被清空**（引用已释放）✓
- 剔除后再触发不会重复调用已脱离文档的图表 ✓
- **自检 3 条**：
  - 旧写法确实每图一个监听器（5 图 → 5 个），证明判据有意义；
  - 带注释的原文会命中旧写法、剥注释后不命中 → **剥注释这步必要**；
  - 一次性的 `setTimeout` resize 仍在（没被误删）。

> 写这条断言时我自己先踩了一次坑：判定用了宽泛的 `() => chart.resize()`，
> 结果把**合法的** `setTimeout(() => chart.resize(), 200)` 也算进去了；
> 而剥注释前的原文又因为**修复说明里引用了旧代码作对照**而命中。
> 两处都靠自检暴露 —— 这也是为什么每条源码级断言都要配自检。

## 2. 忙碌期间的「空撤销」（真实缺陷，已修）

详见 `docs/undo-begin-guard.md`。摘要：入口「先 `pushUndo()` 再调用自带闸门的变更函数」，
忙碌时后者被拒但撤销层已开 → 撤销栈多一条空记录 → 用户按 Ctrl+Z 发现「撤销失灵」。
波及 5 处 / 4 文件；已用 `rsUndoBegin()` 收口，15 条断言进 CI。

## 3. 成功提示与实际不符

- **发现 1 处**：`bootstrap.js` 合并计算对话框 —— 忙碌时数据没变却仍 toast「已完成合并计算」。
  已随第 2 节一并修复（守卫前置后不会走到 toast）✓
- **排除**：`rsRecalcThen(then)` 的成功 toast 是**续接回调**
  （实现为 `.then(function () { if (then) then(); })`），只在成功时执行 ✓ ——
  我最初的静态扫描把它误报为「toast 不在 then 内」，读了实现后排除。
- **排除**：这条链没有 `.catch`，失败会变成 unhandled rejection —— 但 `errorlog.js`
  有全局 `unhandledrejection` 处理器，且 `DEF_CFG.popup = true`（默认开），
  会 toast「出错了：…」并进日志中心。**不存在静默失败** ✓

## 4. 假功能 / 只写不读

扫描口径：收集所有被写入的 `SYS_CFG.*` 字段，统计其「读取」次数（含 `cfg.x` 形式的间接读取）。

- 被写入的字段共若干，**只有 `backupPath` 是只写不读**（仅出现在默认值与重置里）。
- 但它**不是用户可见的假功能**：备份对话框里的「备份位置」输入框已经是
  `disabled` + 只读说明文案「浏览器本地存储（IndexedDB / localStorage）」，
  且代码注释明确写了「不再写回配置」✓ —— 属于**已诚实处理**的残留死配置，
  不是「界面承诺了、代码没做」。
- 结论：本轮**未发现新的假功能**。历史上那批（锁定单元格只写不读、保存谎报成功、
  合并单元格死接线、`fillDateSeries` 名不副实）已由此前的 `action-honesty` /
  `capabilities-matrix` 两道门禁看守 ✓

## 5. 排除掉的虚警（防止后人重复排查）

| 疑点 | 排除依据 |
| --- | --- |
| `nodecanvas.js` 的 `ncBuild()` 里有两处**匿名** `document.addEventListener('mousemove'/'mouseup')` 且无解绑 | `ncBuild()` 开头即 `if (NC.mask) return;` **防重入**，唯一调用点也先判 `!NC.mask` → 实际只执行一次，不累积 ✓ |
| `nodecanvas.js` 的 `window.addEventListener('keydown', ncOnKeyDown, true)` / `('resize', ncOnResize)` | 都是**具名模块级函数**；同引用 + 同 capture 标志的重复 `addEventListener` 会被浏览器**自动去重** ✓ |
| `menu.js` 的 `document.addEventListener('mousedown', ...)` | 位于**模块顶层**，只在加载时执行一次 ✓ |
| 各文件绑定在 `dlg.` / `box.` 等局部元素上的监听器（bootstrap.js 全文无 `removeEventListener`） | 绑定对象是**每次新建、关闭即弃**的对话框元素；元素被 GC 时监听器一起消失，不构成泄漏 ✓ |
| 全局 `keydown` 分发器（`history.js`）在 switch 之前**没有**忙碌闸门 | 闸门在**变更入口**自身（如 `clearSel`），这是正确的设计层次；`mutator-guard` 已断言「忙碌期间清除内容被拒绝」✓ |

## 6. 仍未做（诚实清单）

- **可访问性/可用性硬伤**（评审清单第 5 项）本轮**未查**：焦点丢失、Tab 顺序断裂、
  Esc 不关闭、输入框无 label 等 ⚠️。
- `backupPath` 这个死配置**未清理**：它参与 `SYS_CFG` 的持久化结构，删除属于
  低风险但无收益的改动，本轮只做记录不动手 ⚠️。
- 扫描口径都是**启发式**的：
  - 泄漏扫描只覆盖 `document`/`window` 上的绑定，**常驻容器**（如某个长期存在的
    `#panel`）上的重复绑定不在覆盖范围 ⚠️；
  - 「只写不读」扫描只覆盖 `SYS_CFG.*`，其它全局状态（`LOCK_RANGES`、`BE.*`、
    模块级 `let`）未纳入 ⚠️。
- 与 `frontend-review-cloud` 代理的结果**尚未去重**：它回来后需要核对是否重复、
  是否有我漏掉的项。
