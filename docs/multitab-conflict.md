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
  - **基线未知**（本页不是从已存快照加载的，即「新建工作簿」）→ **不判冲突** ——
    否则每次新建保存都会误报。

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
11. 本页不是从已存快照加载的（新建工作簿）→ **不判冲突**。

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
- **IndexedDB 仍未经真实浏览器验证**（本机 headless Firefox 的 IDB 后台进程报内部错误），
  所以这套协调逻辑目前只有**假 IndexedDB** 的覆盖 ⚠️。
- **Ctrl+S 仍然只弹提示不落盘**（`fileSave` 只 `toast('工作簿已保存')`）——
  这是既有行为，本阶段未改；真要落盘应改走 `saveWorkbookIDB()`（自带冲突判定）✓。
