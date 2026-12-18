# S6.22 计算层不物化（公式格不再进 live）

> 状态：已完成（2026-12-18）
> 相关：`docs/paste-bulk.md`、`docs/bulk-writes.md`、`docs/format-bulk.md`

## 1. 问题

S6.21 把粘贴改成了直写列块，但粘贴区里的**公式格**仍会进 live。
根因在计算层：

```js
function computeCell(r, c) {
  const ct = getCell(r, c);      // ← 只为了判断「有没有公式」
  if (!ct || !ct.f) return;
  const st = CS()._store;
  recalcFrom([r * st.maxc + c]);
}
```

`getCell(r, c)` 会**物化**该格（`store.objRC` → `obj()` → `live.set`）。
所以：

- 粘贴一整片公式 → 每个公式格都进 live；
- 全量重算虽然走的是不物化路径（`evalWindow` 用 `st.readF` / `st.writeV`），
  但被 `computeCell` 带偏后仍会留下 live 残留。

## 2. 改动

```js
function computeCell(r, c) {
  const s = CS(), st = s._store;
  const fml = st.readF(r, c);      // 直读列块，不物化
  if (!fml) return;
  markDirtyKey(s.name, r + '_' + c);   // 旧实现由 getCell 顺带登记，这里显式补上
  recalcFrom([r * st.maxc + c]);
}
```

**语义保持不变**：

- 「有没有公式」的判断口径一致：`getCell` 对不存在的格返回 `null`，
  `readF` 对不存在的格返回 `''`，都判为「无公式」；
- **脏键登记照旧**：旧实现靠 `getCell` 顺带登记脏键，现显式补上
  （否则撤销差分会漏掉这一格）。

## 3. 实测结果

| 场景 | 改造前 | 改造后 |
| --- | --- | --- |
| 粘贴 20 行 × 3 列（含公式）后的 live 活对象 | 6 | **0** |
| 粘贴 20 行 × 3 列（旧写法对照） | 60 | — |
| **全量异步重算 5 万个公式格后的 live 活对象** | 有残留 | **0** |

即：公式格现在**完全不再进入 live**，存储始终保持列式。

## 4. 正确性验证

新增 `test/calc-nolive.assert.js`（10 条，全部通过）：

1. `computeCell` 不物化 live 活对象；
2. `computeCell` 求值结果正确；
3. 全量异步重算后 live 活对象为 0；
4. 全量异步重算的值全部正确（B=A*2、C=B+1）；
5. 改上游后下游公式 B 正确更新；
6. 改上游后下游公式 C 正确更新；
7. 增量重算只物化被改的格；
8. **公式格的编辑与撤销照常工作**（脏键登记没丢）；
9. 对无公式格调用 `computeCell` 不物化；
10. 对无公式格调用 `computeCell` 不改值。

数据覆盖：纯值格、公式格、**依赖公式格**（C 依赖 B，B 依赖 A），
验证依赖图与增量重算都照常工作。

既有门禁无回归：`recalc` 16、`incremental` 17、`formula` 178、
`paste-bulk` 6，完整 `bash test/ci.sh` **全部通过**。

## 5. 仍未解决（诚实清单）

- **拖拽填充**（`js/interaction.js` 的两条路径）仍逐格 `ensureCell`，
  它是「写一整片」的路径，物化在所难免；可复用 S6.19/S6.20 的直写写法转换。
- **撤销/重做**路径（`applyCellOps`）写回时用 `ensureCell`，同理。
- 公式求值本身（`evalWindow` → `evalFormula` → `cellValue`）**本来就不物化** ✓，
  本阶段确认了这一点并锁进断言。
