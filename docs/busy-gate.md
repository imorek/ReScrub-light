# S6.26 忙碌闸门改为计数器 + 保存路径先查后进（修掉两个并发缺陷）

> 状态：已完成（2026-12-18）
> 相关：`docs/async-ui-wiring.md`、`docs/struct-async.md`、`docs/save-async.md`

## 1. 背景

S6.11 引入「忙碌闸门」：全表异步操作（排序 / 结构操作 / 保存）执行期间，
禁止用户编辑与撤销，避免异步写回覆盖用户改动。

随着异步入口越来越多（排序、结构操作、保存、粘贴、重算），
闸门本身的语义开始成为风险点。**自查时发现两个真实缺陷。**

## 2. 缺陷一：闸门是布尔量，重叠操作会互相「放行」

```js
let rsBusy = false;
function rsSetBusy(v) { rsBusy = !!v; }
```

场景：**保存与排序重叠**（保存期间用户又点了排序，或反之）：

1. 保存进入闸门 → `rsBusy = true`；
2. 排序也进入闸门 → `rsBusy = true`（布尔量无法区分「两个都在跑」）；
3. 排序先结束 → `rsSetBusy(false)` → **`rsBusy = false`**；
4. 但**保存还在跑** → 用户此时可以编辑 → 存下来的快照与用户看到的不一致。

即：**布尔量无法表达「有多个操作在跑」**。

### 修法：改为计数器

```js
let rsBusyCount = 0;
function rsBusyEnter() { rsBusyCount++; }
function rsBusyLeave() { if (rsBusyCount > 0) rsBusyCount--; }
/* 兼容旧调用点：true = 进入，false = 离开 */
function rsSetBusy(v) { if (v) rsBusyEnter(); else rsBusyLeave(); }
function rsIsBusy() { return rsBusyCount > 0; }
```

旧调用点（`rsSetBusy(true/false)`）语义不变 ✓，
新的调用点改用语义明确的 `rsBusyEnter/rsBusyLeave`。

## 3. 缺陷二：保存路径**只置闸门、不查闸门**

```js
function saveWorkbookIDB() {
  ...
  if (typeof rsSetBusy === 'function') rsSetBusy(true);   // ← 只置，不查
  const takeSnapshot = function () { ... };
```

场景：**排序进行到一半时用户点保存** → 保存不检查闸门，直接开始拍快照 →
存下来的是**操作进行到一半**的工作簿（漏排一半 / 半结构），
与用户看到的不一致，而且**没有任何提示**。

### 修法：先查后进

```js
if (typeof rsIsBusy === 'function' && rsIsBusy()) {
  if (typeof toast === 'function') toast('正在处理，请稍候');
  return Promise.resolve('busy');
}
```

与其它入口（排序、结构操作）行为一致：**忙碌时拒绝执行并明确提示**，
而不是默默拍下一张不一致的快照。

## 4. 验证

新增 `test/busy-gate.assert.js`（14 条，全部通过）：

1. 初始为不忙碌；
2. 进入一次后为忙碌；
3. **两次进入、一次离开后仍为忙碌**（重叠操作不会被提前放行）；
4. 全部离开后为不忙碌；
5. `rsSetBusy` 兼容语义：两次置位一次复位后仍忙碌；
6. `rsSetBusy` 兼容语义：全部复位后不忙碌；
7. 多余的 leave 不会导致异常状态（计数不会变负）；
8. 计数仍可正常进入；
9. 忙碌期间的编辑被拒绝；
10. 忙碌期间的撤销被拒绝；
11. 离开忙碌后编辑恢复正常；
12. 保存路径在开始前**检查了**忙碌闸门；
13. 保存路径使用了进入闸门的接口；
14. **保存路径是「先查后进」的顺序**（查在进之前）。

第 12–14 条是**源码级**检查（读 `js/backend.js` 的函数体确认顺序），
因为「保存路径拒绝执行」需要整个后端面板环境，纯 vm 里不便完整复现。

既有门禁无回归：`async-ui-wiring` 21、`sort-async` 15、`struct-async` 13、
`history` 21、`smoke` 11，完整 `bash test/ci.sh` **全部通过**。

## 5. 仍未解决（诚实清单）

- **各异步入口之间仍可能重叠**（计数器只是让闸门不被提前放行，
  并**没有**阻止两个操作同时跑）。例如排序与保存重叠时，
  排序的写回与保存的快照可能交错。
  彻底解决需要给每个操作一把**互斥锁**（同一时刻只允许一个全表操作），
  属独立任务。
- 保存期间**用户在闸门放行后**仍可编辑（闸门只覆盖到快照拍完，
  不覆盖 IndexedDB 写入阶段）——这是可接受的：快照已经拍定，
  之后的编辑属于「保存之后的新改动」。
