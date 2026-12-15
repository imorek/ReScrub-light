# S4.3.4：冷块 manifest 与崩溃恢复

## 目标

在 S4.3.3 的显式 Block 换出基础上，持久化“哪些块覆盖哪一份完整快照”，使页面重载后能够恢复最后提交的冷块，而不是只剩旧快照或无法识别的外部记录。

本阶段不引入自动换出水位，也不宣称支持多标签页并发写同一工作簿。

## 核心不变式

1. **精确基线**：manifest 记录 `baseSnapshotId`，只在它与当前快照 ID 完全一致时应用。
2. **非破坏性换入**：`loadBlock()` 读取并安装内存块后，保留外部记录与覆盖项。换入后再次崩溃仍恢复最后换出的值，而不是更旧的快照值。
3. **整块替换**：恢复块时替换整个 `(c,b)` 范围，记录里不存在的单元格不会从基线快照复活。
4. **先验证后应用**：先验证全部工作表、坐标、槽数、记录 ID 和 live 状态，再修改任何运行时冷标记，避免半恢复。
5. **快照提交优先**：新完整快照先提交，随后清空覆盖清单，最后按 `at/rev` 条件清理旧记录。清理失败只留下隔离副本，不影响新快照。

没有基线快照、ID 不同、工作表不符、版本未知或 manifest 损坏时，不做自动合并，也不把冷块附着到默认工作表。

## manifest 格式

数据库仍使用 `rescrub-light-blocks` / `blocks`，清单记录 ID 为 `manifest:current`，版本为 2：

```js
{
  id: 'manifest:current',
  version: 2,
  at: Number,
  rev: Number,
  baseSnapshotId: String,
  baseLoaded: true,
  sheets: [
    {
      name: 'Sheet1',
      blocks: [
        { id: 'block:Sheet1:0:4', c: 0, b: 4, n: 100,
          count: 100, at: Number, rev: Number, where: 'indexeddb' }
      ]
    }
  ]
}
```

`at/rev` 只用于同一记录 ID 的版本裁决和条件删除，**不用时间戳决定两份快照谁更新**。快照本身增加独立 `snapshotId`；旧快照没有该 ID 时可以照常恢复，但不会与 manifest 自动合并。

## 提交流程

### 换出

1. 块写入外部存储成功；
2. 设置运行时 `cold`；
3. 更新持久化覆盖项并批写 manifest；
4. 写失败不建立冷块；取消换出只删除同版本记录。

### 换入

1. 读取并校验记录；
2. 安装内存块并清除运行时 `cold`；
3. 保留外部记录和 manifest 覆盖项；
4. 热块之后若发生未保存修改，崩溃恢复仍只保证到最后一次换出/完整快照状态，符合“未保存热数据不保证恢复”的边界。

### 完整快照保存

1. 非破坏性换入所有运行时冷块；
2. 生成完整 JSON 和新的 `snapshotId` 并提交；
3. 以新 ID 写入空覆盖 manifest；
4. 按版本清理旧块记录。

manifest 写队列使用页面内 `epoch` 使旧调度失效，避免旧覆盖清单在新快照后回写。IDB 与 localStorage 仍按 `at/rev` 选择同一记录的较新副本。

## 恢复入口

`loadWorkbookIDB()` 恢复完整快照后自动调用 `blockOverflowRecoverWorkbook()`。恢复仅设置冷标记，不预先物化全部块；视口、单格异步读取和全量重算继续沿用原有预加载路径。

```js
const result = await blockOverflowRecoverWorkbook();
// recovered / empty / stale / no-snapshot / invalid
```

## 验证

- `test/block-manifest.assert.js`：13 条，覆盖基线、重复崩溃、整块删除语义、版本冲突、无快照、未知版本及半恢复防护；
- `test/idb.assert.js`：12 条，新增真实双窗口“保存基线 → 换出 → 新页面恢复 → 新快照清理”；
- 既有 Block 34 条、竞态 9 条、视口 3 条继续通过；
- 全部纳入 `bash test/ci.sh`。

## 边界

- 当前是**单页面写队列 + 崩溃恢复**，没有 Web Lock 或多标签页 fencing；多标签页同时写同一工作簿不属于本阶段承诺。
- 没有基线快照时，不从冷块拼凑一个热区和元数据残缺的“工作簿”。
- 外部 `restore(str)` 会清除当前基线状态；只有随后由受控加载流程重新建立精确 ID 后才允许 manifest 合并。
- 自动换出水位、全表操作全面异步化和跨设备同步仍是独立后续工作。
