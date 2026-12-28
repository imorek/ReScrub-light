# S6.38 多标签页写入协调（防「最后写入者获胜」的数据丢失）

> 状态：已完成（2026-12-18）
> 相关：`docs/browser-verify.md`、`docs/busy-gate.md`、`docs/next-recommendation.md`

## 1. 问题

本项目把工作簿持久化到 IndexedDB（`snapshots/current`）。
**两个标签页打开同一个工作簿**时：

1. 标签页 A 打开 → 加载快照 X；
2. 标签页 B 打开 → 也加载快照 X；
3. A 里改了数据并保存 → 磁盘上现在是快照 Y（A 的内容）；
4. B 里改了数据并保存 → **直接覆盖**磁盘上的 Y → **A 的改动被静默丢掉**。

这是典型的「最后写入者获胜」数据丢失：用户**看不到任何提示**，
只在事后发现「我刚才改的东西怎么没了」。

## 2. 前提：Web Locks 已实测可用

S6.37 在真实 headless Firefox 162 里验证了 `navigator.locks` **可用**
（三次 `request` 的获取顺序为 `abc`，说明是真正的排他串行）✓ ——
这正是我此前反复列为「最高优先级但被浏览器环境卡住」的那一项。

## 3. 改动

### 3.1 写锁：把「读磁盘元信息 → 写盘」串起来

```js
function beWithWriteLock(fn) {
  try {
    if (navigator.locks && navigator.locks.request) {
      return navigator.locks.request('rescrub-write', { mode: 'exclusive' }, function () { return fn(); });
    }
  } catch (e) { /* 锁不可用则直接执行 */ }
  return Promise.resolve().then(fn);
}
```

**降级原则**：没有 `navigator.locks`（老浏览器 / 非安全上下文）时直接执行 ——
**宁可少保护，不可不可用**。功能不坏，只是失去互斥。

### 3.2 冲突判定：记住「本页数据派生自哪个快照」

```js
let beTabSnapshotId = '';          /* 本标签页最后见到的持久化快照 id */
```

- **加载时**（`loadWorkbookIDB`）记录磁盘上的 `snapshotId` ✓；
- **保存前**（在锁内）再读一次磁盘上的 `snapshotId`：
  - 与本页基线**不同** → **别的标签页保存过** → 判为**冲突**；
  - 相同 → 正常保存 ✓；
  - ~~**基线未知**（本页不是从已存快照加载的）→ 不判冲突~~ → **S6.66 已推翻，见 §6**：
    这条曾经让「开两个标签页各自保存」这个最典型的场景**完全不受保护**。

保存成功后本页基线推进到新的 `snapshotId` ✓。

### 3.3 冲突时**不静默覆盖**，而是问用户

面板里给出三个选择：

| 按钮 | 行为 |
| --- | --- |
| **仍然覆盖保存** | `saveWorkbookIDB({force:true})` → 明确表示「丢弃对方的改动」 |
| **放弃改动并加载已存版本** | 重新加载磁盘上的版本（保留对方的数据） |
| **取消** | 什么都不做 |

## 4. 验证

新增 `test/multitab-conflict.assert.js`（11 条，全部通过），
用**假的 IndexedDB + 假的 navigator.locks** 验证判定逻辑：

1. 没有 `navigator.locks` 时保存仍能完成（**降级不阻断功能**）；
2. 降级路径确实写入了存储；
3. 有 Web Locks 时正常写入 IndexedDB；
4. 写入记录带 `snapshotId`（冲突判定依据）；
5. **磁盘快照与本页基线不同 → 判为冲突并拒绝写入**；
6. **冲突时没有覆盖磁盘上的快照**；
7. `force=true` 时允许覆盖保存；
8. 覆盖后磁盘快照已更新；
9. 基线与磁盘一致时正常保存；
10. 保存后生成新的 `snapshotId`（本页基线随之推进）；
11. ~~本页不是从已存快照加载的（新建工作簿）→ 不判冲突~~ → **S6.66 已反转该预期**（见 §6）：
    基线未知但**磁盘已有数据**时必须判冲突；只有**磁盘为空**（首次运行）才放行。
    现断言为：`fresh-session` 判冲突且不覆盖磁盘、首次运行正常保存、`other-tab` 类型标记正确。

> 真实浏览器侧的交叉验证（`navigator.locks` 确实可用）见 `docs/browser-verify.md`。

既有门禁无回归：`busy-gate` 14、`smoke` 11、`history` 21、`undo-gate` 9，
完整 `bash test/ci.sh` **全部通过**。

## 5. 仍未解决（诚实清单）

- **冲突只覆盖「保存」这一条路径**：本项目没有「自动保存到磁盘」的定时器
  （`SYS_CFG.autoSave` 目前只是提示性设置，实际持久化只有面板里的显式保存），
  所以其余写盘路径不存在 ✗ 不构成漏洞；但若将来加自动保存，
  **必须**让它走同一套冲突判定，否则自动保存会绕过保护 ✗。
- **冲突粒度是整本工作簿**：没有做单元格级的三方合并（那需要版本向量或 CRDT，
  远超本项目规模）。当前的选择是「整体覆盖 / 整体加载」，语义明确 ✓。
- ~~IndexedDB 仍未经真实浏览器验证~~（**已解决**：Chrome 真 IDB 下已验证冲突判定（S6.43））（本机 headless Firefox 的 IDB 后台进程报内部错误），
  所以这套协调逻辑目前只有**假 IndexedDB** 的覆盖 ⚠️。
- **Ctrl+S 仍然只弹提示不落盘**（`fileSave` 只 `toast('工作簿已保存')`）——
  这是既有行为，本阶段未改；真要落盘应改走 `saveWorkbookIDB()`（自带冲突判定）✓。

## 6. S6.66 结案：这个保护曾经**根本不覆盖最典型的场景**

### 6.1 缺陷

§3.2 里我写的第三条判定 —— 「基线未知 → 不判冲突，否则每次新建保存都会误报」—— **推理是错的**。

错在忽略了一个事实：**应用启动时并不自动恢复磁盘快照**（`loadWorkbookIDB()` 只在面板的显式按钮里调用），
而 `beTabSnapshotId` **只在 `loadWorkbookIDB()` 里被设置**。于是：

- 任何**新开的标签页**，基线恒为空字符串；
- 旧条件 `if (!force && beTabSnapshotId && diskId && diskId !== beTabSnapshotId)` 里的
  `beTabSnapshotId &&` 把这种情况**一律放行**；
- 结论：**「用户开两个标签页、各自编辑、各自保存」这个最典型的场景完全不受保护**，
  后保存的一方静默覆盖前者 —— 正是这个功能本该防住的事。

我当初担心的「新建工作簿会误报」其实由 `diskId &&` 挡着：**首次运行磁盘为空**，不会判冲突 ✓。
那个守卫纯属多余，而且有害。

### 6.2 实测复现（真实 Chrome，两个标签页）

修复前：

```json
{"A_save":"indexeddb","B_baseline_on_open":"","B_save_result":"indexeddb","B_overwrote_A":true}
```

修复后（同一脚本）：

```
A_save=indexeddb  B_save=conflict  B_overwrote_A=false
```

### 6.3 修复

1. **去掉多余守卫**：`if (!force && diskId && diskId !== beTabSnapshotId)`。
   语义变为「磁盘上有快照、而本页数据不是从它派生的 → 冲突」，涵盖新会话与别的标签页两种情形 ✓。
2. **区分冲突类型**（新增 `beLastConflictKind`）：
   - `other-tab`：本页加载过、之后别的标签页又保存了；
   - `fresh-session`：本页从未加载磁盘快照（新开标签页 / 新建工作簿），但磁盘上已有数据。
3. **UI 文案随之分开**（`backend.js` 面板内提示 + `bootstrap.js` 保存冲突对话框）：
   `fresh-session` 若仍说「检测到另一个标签页已经保存过」，会**误导用户去找一个并不存在的标签页** ✓。

### 6.4 同时修掉一个**名不副实的测试**

排查过程中发现 `test/browser-verify-chrome.mjs` 里那条「第二个标签页保存成功」是假的：
`out.saveFromTab2` 是在**同一个 `page.evaluate` 内部**赋值的 —— 从头到尾只有一个页面，
它测的其实是「同一页面第二次保存」。已把文案改为如实描述 ✓。

更关键的是踩到一个**测试方法陷阱**：Playwright 的 `browser.newPage()` 会**隐式创建独立 context**，
两个页面的 IndexedDB / localStorage **互不可见** —— 那样开出来的不是「双标签页」而是「两个隔离会话」，
用它测多标签页协调会得出完全错误的结论（实测：B 里读 A 写的记录得到 `null`）。
**必须用同一个 `browser.newContext()` 开两个 page** ✓。

### 6.5 现在的验证覆盖

- `test/multitab-conflict.assert.js`：11 → **16 条**（假 IndexedDB + 假 locks）；
  其中第 6 条的预期被**反转**（旧断言把缺陷当成了正确行为），新增首次运行放行、两种冲突类型标记；
- `test/browser-verify-chrome.mjs`：新增 **§4 真双标签页并发**（同一 context 两个页面，真实 IndexedDB）：
  A 加载→改→存成功；B 新开（基线空）→能读到 A 的记录→改→存被判 `conflict`；
  **磁盘上仍是 A 的数据**；B `force` 后可覆盖且磁盘变为 B 的数据（保护不阻断用户意图）。
- 完整 `bash test/ci.sh` 全部通过 ✓。