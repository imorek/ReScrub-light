# S6.42 —— 把「保存 / 另存为 / 自动保存 / 最近文件 / 数据恢复」从假功能变成真功能

> 状态：已完成（2026-12-19）
> 相关：`docs/multitab-conflict.md`、`docs/browser-verify.md`、`docs/browser-perf-live-bloat.md`

## 0. 起因

S6.38 做好了多标签页写入协调（`saveWorkbookIDB` 真能落盘 ✓），
但**文件菜单里的「保存」根本没用它** —— 它只弹了一句「工作簿已保存」。

于是顺手把整条「持久化入口」审了一遍，发现**五个假功能**：

| 入口 | 原实现 | 问题 |
| --- | --- | --- |
| 文件菜单「保存」 | `toast('工作簿已保存')` | **谎报**：什么都没存 |
| 文件菜单「另存为」 | `toast('已另存为新工作簿')` | **谎报** |
| 文件菜单「最近使用」 | `toast('最近使用：工作簿1、销售统计表、季度报表')` | **硬编码漂移数据** |
| 「数据恢复」对话框 | 硬编码三条备份记录 | **硬编码漂移数据** |
| `SYS_CFG.autoSave` | 只被存下来，从不生效 | **摆设设置** |
| 「备份中心」的备份路径 | `C:\Users\WPS\Backup` | 浏览器根本写不了任意磁盘路径 |

## 1. 改动

### 1.1 保存：走真落盘

```js
fileSave: function () {
  if (typeof beSaveWorkbookUI === 'function') return beSaveWorkbookUI();
  toast('当前环境不支持本地保存，请用「导出」保存为文件。');
  return Promise.resolve('unavailable');
}
```

`beSaveWorkbookUI()` 统一处理四种结果：
`indexeddb` / `localStorage` / `conflict`（弹冲突对话框 ✓）/ `busy` / `failed`。

### 1.2 另存为：写一条**命名快照**

新增 `saveWorkbookNamed(name)` ✓：写入 `id = 'named:<名称>'` 的快照记录，
**不覆盖 `current`** ✓（自动保存版本不受影响 ✓）。
配套 `loadWorkbookNamed(id)` ✓ 可恢复 ✓。
界面：`saveAsDlg`（输入名称）✓。

### 1.3 最近使用 / 数据恢复：列真实数据

新增 `beListSnapshots()` ✓：读 IndexedDB 的 `snapshots` 存储，
返回 `{ id, at, name }` 列表（按时间倒序 ✓）。
- 「最近使用」→ `recentDlg` ✓，每个条目有「打开」按钮 ✓；
- 「数据恢复」→ `recoveryDlg` ✓，列出真实版本 ✓，每个条目有「恢复」按钮 ✓；
- **一个都没有时如实说没有** ✓（不编造 ✓）。

### 1.4 自动保存：从摆设变成真功能

```js
let beAutoSaveTimer = null, beAutoSaveDirty = false;
function beAutoSaveMarkDirty() { beAutoSaveDirty = true; beAutoSaveSchedule(); }
```

- 每次改动都会调 `autoSaveHint()` ✓ → 它转调 `beAutoSaveMarkDirty()` ✓
  → 标记「有未保存改动」并**重排**计时 ✓（改动频繁时不会堆积保存 ✓）；
- 到期后若**没有新改动**就不存 ✓；
- 忙（`busy`）则稍后重试 ✓；
- **冲突时绝不自动覆盖** ✓ —— 提示用户手动处理 ✓
  （自动保存覆盖别人是更隐蔽的数据丢失 ✗✗）；
- `SYS_CFG.autoSave=false` 时完全不写盘 ✓。

「备份中心」对话框改为如实描述（备份位置 = 浏览器本地存储 ✓），
「确定」按钮**真的接上自动保存设置** ✓。

### 1.5 真实浏览器测试揪出的一个「谎报」

把保存路径放进真实浏览器冒烟后，结果是：

```
saveWhere: "memory"   ← 旧实现：两种存储都写不进去，却叫「memory」
```

探针查明：**本机 headless Firefox 的 IndexedDB 与 localStorage 同时不可用**
（`NS_ERROR_FAILURE` ✗）—— 整个存储后端在这个环境里是坏的 ✗。

而旧界面在这种情况下会说「已回退到 localStorage 保存」 ✗✗ —— **谎报**。

修法：
- `saveWorkbookIDB` 在两种存储都失败时返回 **`'failed'`**（旧名 `'memory'` 含义误导 ✗）；
- 界面如实提示：
  > 保存失败：浏览器拒绝了本地存储写入（可能是隐私模式或磁盘受限）。请改用「导出」保存为文件。

## 2. 验证

新增 `test/save-real.assert.js`（19 条，用**假 IndexedDB**）：

1. 另存为写入了 IndexedDB ✓；
2. 命名快照记录确实落库（键 `named:8月报表`）✓；
3. 命名快照带有工作簿内容 ✓；
4. **另存为不会覆盖 `current`** ✓；
5. 空名称被拒绝（不写库）✓；
6. 空名称时没有产生任何记录 ✓；
7. 快照列表包含全部真实记录 ✓；
8. 按时间倒序 ✓；
9. 命名快照的显示名去掉了前缀 ✓；
10. `current` 有可读显示名 ✓；
11. **没有保存过任何工作簿时返回空数组（不编造假数据）** ✓；
12. 自动保存到期后真的写入了 `current` ✓；
13. 自动保存写入的是完整工作簿内容 ✓；
14. **自动保存关闭时不会写盘** ✓；
15. 保存统一出口返回 `indexeddb` ✓；
16. **「保存」真的写入了 `current`（不再是假功能）** ✓；
17. 保存后有明确的成功提示 ✓；
18. IndexedDB 不可用时有明确回退结果 ✓；
19. **不会谎报「已保存到 IndexedDB」** ✓。

真实浏览器冒烟（`test/browser/app-smoke.js` 增补）：

```
saveWhere: "failed"   ← 本机存储后端坏了 → 如实报告
saveLStorageHas: false
saveFailedMeansNothingStored: true   ← 报告「失败」时确实什么都没存 ✓
```

## 3. 仍未解决（诚实清单）

- ~~本机浏览器没有任何可用持久化存储~~（**已解决**：Chrome 下 saveWhere === "indexeddb" 已实测（S6.43）） ✗（IndexedDB 与 localStorage 同时坏 ✗），
  所以「另存为 / 自动保存 / 最近文件」的**浏览器端真机链路仍未经真实存储验证** ⚠️
  —— 逻辑层由假 IndexedDB 覆盖 ✓，真机路径待换环境复验。
- 「数据恢复」目前只能恢复**本浏览器本地**的版本 ✗，
  跨设备/跨浏览器的备份不在本项目能力范围内 ✓（对话框里已如实说明 ✓）。
- 文件菜单里还有一批**演示性外壳动作**（视图切换、窗口排列、冻结等）——
  其中冻结/隐藏行列是**真的** ✓，纯装饰性的窗口类动作仍只弹提示 ✗；
  本阶段只清理了**硬编码数据**与**谎报已保存**的两类 ✗，
  其余外壳动作未逐一改造 ⚠️。
