# S6.47 启动时提示载入已存工作簿（产品决定：方案 B）

> 状态：已完成（真实 Chrome 端到端验证）
> 相关：`docs/multitab-conflict.md` §6、`docs/project-review.md` §5 推荐 1、`docs/save-real.md`

## 1. 问题：一个语义空洞

磁盘上可能有用户保存的工作簿，但**应用启动时不自动恢复** ——
新开的标签页显示的是**演示数据**，用户必须自己去面板点「加载」才拿得回来。

后果有两层：

1. 用户很可能**以为**打开的就是自己的数据，在演示数据上编辑半天；
2. 保存时才发现要覆盖存档。S6.44 之后这一步会被冲突对话框拦住 ✓，
   但**白干的时间已经花了** —— 拦得住数据丢失，拦不住时间浪费。

这也是 S6.44 那个数据丢失缺陷的**根源**：新标签页基线为空。

## 2. 三个方案与选择

| 方案 | 行为 | 代价 | 决定 |
| --- | --- | --- | --- |
| A. 启动自动恢复 | 有存档就直接载入并设好基线 | 与「演示工作簿」定位冲突；大工作簿恢复会拖慢首屏 | ✗ |
| **B. 启动时提示** | 检测到存档 → 询问「是否载入」 | 改动小，两头都照顾到 | **✓ 采纳（用户决定）** |
| C. 保持现状 | 只在保存时用冲突对话框兜底 | 用户仍可能在演示数据上白干 | ✗ |

## 3. 实现

### 3.1 检测（`js/backend.js`）

```js
let beArchivePrompted = false;
function bePromptLoadArchive() {
  if (beArchivePrompted) return Promise.resolve('already');   // 幂等：每页只问一次
  if (beTabSnapshotId) { beArchivePrompted = true; return Promise.resolve('loaded'); }  // 已加载过 → 不问
  return bePersistedMeta().then(function (meta) {
    if (!meta || !meta.json) return 'none';                   // 首次运行：安静跳过
    beArchivePrompted = true;
    openDialog('loadArchiveDlg', { at: meta.at, bytes: meta.json.length, snapshotId: meta.snapshotId });
    return 'prompted';
  }).catch(function () { return 'error'; });                  // 探测失败不打扰用户
}
```

四条设计约束：

- **幂等**：一页只问一次（`beArchivePrompted`）；
- **不重复问**：本页已从存档加载过（基线非空）就直接返回 `loaded`；
- **首次运行安静**：没有存档返回 `none`，不弹窗；
- **失败静默**：IDB 探测异常返回 `error`，**不抛、不弹窗** —— 启动流程绝不能被它影响。

### 3.2 挂载点（`js/bootstrap.js`）

放在 `boot()` 的 **stages 循环之后**：

```js
window.__bootFail = failed;
window.__bootTotal = stages.length;
try {
  if (typeof bePromptLoadArchive === 'function') {
    Promise.resolve(bePromptLoadArchive()).catch(function () {});
  }
} catch (e) { /* 只记日志 */ }
```

为什么在这里：既不阻塞首屏（异步），又保证对话框基础设施已就绪（stages 之后）。

### 3.3 对话框文案（诚实为先）

```
本地存有上次保存的工作簿：
　保存时间：<本地化时间>
　存档大小：<KB>

当前界面显示的是**演示数据**，不是你的存档。
若不载入就直接编辑并保存，会覆盖那份存档（保存时会再次提醒你）。
```

按钮：**载入已存工作簿**（主）/ **继续用演示数据**。

> 文案刻意点明「当前是演示数据」—— 这是整个功能的核心价值：
> 消除用户「以为打开的就是我的数据」这个误解。

## 4. 验证

### 4.1 单元（假 IndexedDB，`test/save-real.assert.js` 新增 13 条）

- 没有存档 → 返回 `none` 且**不弹对话框**；
- 有存档且未加载 → 返回 `prompted`，弹的是 `loadArchiveDlg`，
  上下文带**保存时间与存档大小**（供 body 显示，不是空壳）；
- **幂等**：重复调用不再弹第二次；
- 本页已加载过存档 → 返回 `loaded`，**不再询问**；
- IDB 探测失败 → **不抛异常**、静默跳过、不弹对话框；
- `loadArchiveDlg` 已注册进 `DIALOGS`（否则 `openDialog` 会 toast「对话框不存在」）；
- `boot()` 确实挂载了检测，且**挂在 stages 之后**。

### 4.2 真实浏览器（headless Chrome，`test/browser-verify-chrome.mjs` §5 新增 6 条）

假 IDB 证明不了对话框**真能渲染、按钮真能点**，所以实机验证：

- 有存档时启动后**确实弹出**「发现已保存的工作簿」✓；
- 对话框**显示了保存时间与存档大小**（不是空壳）✓；
- **明确告知当前是演示数据** ✓；
- 点「载入已存工作簿」后**真的恢复了存档内容**（读到前一个标签页写入的值）✓；
- 载入后**本页基线已设置** ✓；
- 基线就位后**保存成功、不误判冲突** ✓ —— 这条把 S6.44 的修复串成了闭环。

完整 `bash test/ci.sh` 全部通过 ✓。

## 5. 与 S6.44 的关系（两道防线）

| | 时机 | 作用 |
| --- | --- | --- |
| **S6.47（本阶段）** | 启动时 | **事前**：让用户知道自己面对的是演示数据，避免白干 |
| **S6.44** | 保存时 | **事后**：真要覆盖存档时拦住，让用户明确选择 |

两者互补：S6.47 减少「误入歧途」，S6.44 兜住「已经走到悬崖边」。
**注意 S6.47 并不取代 S6.44** —— 用户完全可能点「继续用演示数据」，那时保护仍须生效 ✓。

## 6. 仍未解决（诚实清单）

- **只在启动时问一次**：若用户在启动后才产生存档（例如另一个标签页保存），
  本页不会重新提示 —— 那种情形由 S6.44 的保存冲突对话框兜住 ✓；
- **没有「不再提示」选项**：每次都问。若日后觉得打扰，可加一个偏好开关
  （存 `SYS_CFG`），但**不要**默认关掉 —— 那等于回到方案 C ⚠️；
- **`bePersistedMeta()` 会读一次完整 JSON 只为拿大小**：存档很大时这是一次不必要的读取。
  目前只在启动时发生一次，代价可接受；若日后要优化，应在写入时把 `bytes` 一并存进记录 ✓；
- **Firefox 侧未实机验证**：本机 Firefox 的 IndexedDB 不可用（环境问题），
  所以这条路径在 Firefox 里会走 `error` 分支静默跳过 —— 行为正确（不打扰用户），
  但**功能在 Firefox 上等于没有** ⚠️。
