# S6.34 多格写命令的全量重算改异步（11 处）

> 状态：已完成（2026-12-18）
> 相关：`docs/recalc-async-cmds.md`、`docs/ui-residual-sync.md`、`docs/busy-gate.md`

## 1. 背景

S6.33 把「清除 / 粘贴 / 文本转换」三类命令改成了异步全量重算。
本阶段把同类改造推广到**其余多格写命令**——它们同样需要全量重算，
但不需要独占主线程（10 万公式格上每次约 **421 ms**）。

## 2. 改造的站点（逐站点判断过调用方）

| 命令 | 入口 | 可转换的理由 |
| --- | --- | --- |
| 填充 | `fillDir(dir)` | 调用方是菜单/快捷键动作，返回后不读被重算的格子 |
| 删除单元格（下移 / 左移） | `delCellUp` / `delCellLeft` | 同上 |
| 等差 / 等比数列填充 | `fillArith` / `fillGeo` | 数列本身在重算前已写入，调用方不读重算结果 |
| 不带格式填充 | `fillNoFormat` | 复制值与公式在重算前写入 |
| 重新计算 / 计算 | `calcSheetNow` / `calcNow` | 本来就是用户主动要等的操作，更该异步 |
| 粘贴为数值 / 转置粘贴 | `doPasteValues` / `doPasteTranspose` | 写入先于重算，调用方不读重算结果 |
| 对话框 foot 回调 | `js/dialogs.js` | 写入先于重算 |
| 拖拽填充落定 | `js/fill.js`（`fillHandleRelease` 落定） | 同上 |
| 后端面板的导入 / 换入 / 去重 / 透视写入 | `js/backend.js` | `beWrite` 本就是 Promise，续接回调链上去即可 |

**未转换的站点及原因**：

| 站点 | 原因 |
| --- | --- |
| `js/fill.js` 的 `fillExec` | 调用方在它返回后**立刻 `snapshot()`**（`showFillOptions({ before: snapshot(), … })`）→ 转异步会让快照拿到重算前的旧值 |
| `js/flows.js` 的流程录制/回放 | 跨步骤有值依赖 |
| `js/bootstrap.js` 的打开文件流程 | 已是 `recalcWorkbookAllAsync` 路径的兄弟调用，需单独核对 |
| `js/sidepanel.js` 的记录面板回退 | 回退后紧接着 `dirtyFromSnapshots` 与 `restore`，顺序敏感 |

## 3. 一个关键补充：**写入之前**就要查闸门

`rsRecalcThen()` 是在**命令已经改完数据之后**才检查忙碌闸门的：

```js
pushUndo();
for (...) { /* 改了 1.2 万个格 */ }
return rsRecalcThen(function () { renderGrid(); toast('…'); });   // ← 这时才查闸门
```

如果此时闸门是忙的（另一个全表操作正在跑），`rsRecalcThen` 会**拒绝重算**，
于是命令**改了数据却没重算** → 公式值停留在旧状态 ✗。

因此命令层在**动数据之前**先查一次：

```js
function rsRecalcCmdBusy() {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return true; }
  return false;
}
```

命令返回「忙」时**一个格都不改** ✓（比「改了但不重算」安全得多）。

## 4. 效果

| 场景（10 万公式格） | 改造前 | 改造后 |
| --- | --- | --- |
| 上述 11 类命令的收尾全量重算 | **独占主线程 421 ms** | 分片让出，最长独占几十毫秒 |

## 5. 验证

`test/async-ui-wiring.assert.js` 由 33 条增至 **36 条**，新增 3 条：

1. 多格写命令不再有裸的同步 `recalcAll()`（逐站点源码检查）；
2. 命令层的全量重算统一走 `rsRecalcThen`（调用点数量检查）；
3. **命令层在写入前先查忙碌闸门**（`rsRecalcCmdBusy`）。

既有门禁无回归：`smoke` 11（含 58 个对话框体检）、`history` 21、`formula` 178、
`recalc` 16、`incremental` 17、`undo-gate` 9、`recorder-truncate` 32、
`busy-gate` 14、`mutator-guard` 13、`struct-async` 15、`struct-differential` 9，
完整 `bash test/ci.sh` **全部通过**。

## 6. 仍未解决（诚实清单）

- **`fillExec`（填充）仍是同步重算**：调用方紧接着 `snapshot()`，
  要转异步必须先决定「快照取重算前还是重算后的值」这个语义问题。
- **`js/flows.js` / `js/bootstrap.js` / `js/sidepanel.js` 的三处仍是同步**（理由见 §2）。
- 异步化后**命令返回时公式值尚未重算完**（下游格的值是旧的）——
  这是异步化的固有代价；需要「重算后的值」的调用方应 `await` 命令返回的 Promise。
