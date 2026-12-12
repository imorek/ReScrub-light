# 公式引擎剩余缺陷 · 详细修改方案（P1-2 收尾）

> 目标：修掉 `test/formula.assert.js` 之外仍未解决的 7 项缺陷，并让**求值热路径不出现性能回归**。
> 前置阅读：`docs/optimization-plan.md` 第 1.1 节（热路径 `throw` 站点会让全表重算慢数倍，本次每步都要用 `node test/bench.js` 验证秒数）。
> 影响文件：业务代码与测试**只改 `js/05-formula.js` 与 `test/formula.assert.js` 两个文件**，不触碰其它模块。
>
> **✅ 原清单执行结果（2026-12-12）**：原 7 条用例完成，公式断言 60/60，全量 CI 通过。
> 后续双树交叉复核发现原清单之外的语义缺口及直接录入数字的 ISNUMBER 回归，见 `docs/cross-review-p1-2.md`；60/60 不代表完整 Excel 语义。
> 实际实现与 §2 的草案有一处必要差异：不能在 `expr()` 已执行后再包 thunk（错误早已抛出），
> 因此改为仅对 `IFERROR/ROW/COLUMN` 扫描实参 token 区间并生成延迟求值闭包；普通函数仍走原路径。
> 扫描逻辑内联在冷分支中，避免每个普通公式额外创建闭包。30 万行同环境对照为
> 修改前 3.535 s/轮、修改后 3.491 s/轮，未出现性能回归。

## 1. 待修缺陷清单（现状行号，`js/05-formula.js`）

| # | 公式 | 现状 | 应为 | 行号 | 根因 |
|---|---|---|---|---|---|
| 1 | `=SQRT(-4)` | `2` | `#NUM!` | 144 | 用 `Math.abs` 掩盖负数 |
| 2 | `=DAYS(a,a)` | `1` | `0` | 170 | `\|\| 1` 把合法的 0 天改成 1 |
| 3 | `=IFERROR(1/0,0)` | `0`（碰巧对） | `0` | 136 | 实现是 `a => a[0]`，根本不捕获；参数已被急切求值，错在调用方 |
| 4 | `=ROW()` / `=COLUMN()` | `0` | 当前行/列号 | 183 | 恒返回 0，等于造假 |
| 5 | `=ISTEXT("a")` | `0` | `1` | 180 | `typeof a[0]==='string'`，但引擎把字符串字面量包成 `{str:…}` |
| 6 | `=ISBLANK("")` | `0` | `1` | 178 | `a[0]===''`，字面量实际是 `{str:''}` |
| 7 | `=ISNUMBER("5")` | `0`（碰巧对） | `0` | 179 | `asNum({str:'5'})` 经 `String()` 得到 `[object Object]`→NaN。结论对但实现脆弱 |

### 1.1 统一根因与解法：加一层 `unwrap()`

缺陷 5/6/7 是同一个病根：`FN` 表里的函数把参数当裸标量用，而 `evalFormula` 的 `primary()` 会把
字符串字面量包成 `{str:…}`、区域包成 `{range:true, values:[…]}`。**逐个函数打补丁只会修表面**，
应加一个统一解包前置：

```js
/* 参数解包：{str:…} → 字符串；{range:true,values:[…]} → 首值；其余原样返回。
   所有 FN 函数在取标量前都应走它。 */
function unwrap(v) {
  if (v && v.range) return v.values[0];
  if (v && v.str !== undefined) return v.str;
  return v;
}
```

然后 `#5/#6/#7` 改为：

```js
ISBLANK: a => { const v = unwrap(a[0]); return (v === '' || v == null) ? 1 : 0; },
ISNUMBER: a => (typeof unwrap(a[0]) === 'number' ? 1 : 0),
ISTEXT:   a => (typeof unwrap(a[0]) === 'string' ? 1 : 0),
```

> `ISNUMBER` 顺带变严：`=ISNUMBER("5")` → `0`（Excel 语义：文本不是数字，哪怕内容像数字）。
> 这与现状结论一致，但不再依赖 `String({str:'5'})` 的巧合。

## 2. `IFERROR` 需要「惰性参数」，这是本次唯一有结构性的改动

`IFERROR` 不可能在「参数已经急切求值并抛错」之后补救。要让 `=IFERROR(1/0,0)` 真正工作，
必须让函数参数变成**待求值的 thunk**。

### 2.1 改法（局限在 `primary()` + `callFn()` 两处）

`primary()` 里解析函数实参时，不再立即 `expr()`，而是记录 token 区间并包成 thunk：

```js
// 现状：args.push(expr());
// 改为：
const startTok = p;
const val = expr();
args.push({ thunk: () => val, eager: true });          // 保持向后兼容的急切路径
```

但真正需要惰性的是「实参的 token 区间」，因为急切路径下 `expr()` 已经抛错了。所以要记录位置：

```js
if (peek() && peek().t === 'op' && peek().v === '(') {
  p++;
  const args = [];
  if (!(peek() && peek().t === 'op' && peek().v === ')')) {
    const from = p;
    args.push(parseArg());                 // 见下
    while (eat(',')) args.push(parseArg());
  }
  eat(')');
  return callFn(tk.v, args, { stack: stack });
}
```

其中 `parseArg()` 返回「区间的 thunk」：

```js
/* 惰性实参：先算一次得到值（急切语义不变），同时保留 token 区间供惰性函数重放 */
function parseArg() {
  const from = p;
  const v = expr();                        // 急切求值，行为与现状完全一致
  const to = p;
  return { thunk: () => v, from: from, to: to };
}
```

`callFn()` 里区分「惰性函数」与普通函数：

```js
const LAZY = { IFERROR: 1, AND: 1, OR: 1 };   // 需要自己决定是否求值下游参数的函数
function callFn(name, args, ctx) {
  const f = FN[name];
  if (!f) { const e = new Error('未知函数'); e.fnErr = '#NAME?'; throw e; }
  try {
    const r = LAZY[name] ? f(args, ctx) : f(args.map(a => a.thunk()), ctx);
    return r === undefined ? 0 : r;
  } catch (err) { if (err && err.fnErr) throw err; const e = new Error('函数错误'); e.fnErr = '#VALUE!'; throw e; }
}
```

`IFERROR` 本体：

```js
IFERROR: a => {
  try { return a[0].thunk(); }
  catch (e) { return a.length > 1 ? a[1].thunk() : 0; }
},
```

> **兼容性说明**：普通函数收到的仍是「急切求值后的值数组」（`args.map(a => a.thunk())`），
> 因此其余 62 个函数与全部现有断言**行为不变**。`AND`/`OR` 暂不改写，只登记为惰性函数名单成员，
> 留待后续按同样方式支持短路求值。

### 2.2 风险与止血

- 若 thunk 方案在压测中掉速，回退为「`IFERROR` 仅捕获上游已转成错误码的情形」（即保持 `a => a[0]`），
  并把该缺陷降级为「文档明示不支持」。**回退成本 = 一个函数的 diff。**

## 3. `ROW` / `COLUMN`

需要知道「当前格子」。`computeCell(r,c)` 已经知道，只是没往下传。

```js
// computeCell 里把位置传进去
const v = evalFormula(ct.f, [r + ',' + c], { r: r, c: c });

// evalFormula 签名增加 at，并透传给 primary() 闭包
function evalFormula(text, stack, at) { … primary() 里可用 at … }

// FN
ROW:    (a, ctx) => a.length ? refRowOf(a[0]) : (ctx && ctx.at ? ctx.at.r + 1 : 0),
COLUMN: (a, ctx) => a.length ? refColOf(a[0]) : (ctx && ctx.at ? ctx.at.c + 1 : 0),
```

`ROW(A5)` 需要的是**引用本身**而非值。复用 2.1 的惰性实参：给 thunk 附带 `ref` 字段
（`primary()` 里若该实参只有一个 ref token，就记下 `tk.v`），`ROW` 从 `a[0].ref` 解析行号；
无 `ref` 时退回 `at`。这样不新增全局状态。

**兼容性**：`evalFormula(text, stack)` 的两参调用点全部保持可用（`at` 可选）。
现存调用点：`cellValue`、`computeCell`、`test/formula.assert.js`、`05-formula.js` 自身。

## 4. `SQRT` 与 `DAYS`

```js
SQRT: a => { const n = numOf(a[0]); if (n < 0) throwErr('#NUM!'); return Math.sqrt(n); },
DAYS: a => Math.round(numOf(a[0]) - numOf(a[1])),
```

> `throwErr('#NUM!')` 是**低频路径**（只有负数开平方才走），且 §1.1 已证「低频 throw 站点几乎免费」
> （`#DIV/0!` 的 throw 就几乎无代价）。改完必须用 `node test/bench.js` 复核秒数。

## 5. 实施顺序（每步独立可验证、可回退）

| 步骤 | 内容 | 验证 | 预计 |
|---|---|---|---|
| A1 | 加 `unwrap()`，修 `#5/#6/#7` | `node test/formula.assert.js` | 20 min |
| A2 | 修 `SQRT`/`DAYS`（`#1/#2`） | 同上 + `node test/bench.js`（确认秒数未涨） | 20 min |
| A3 | 惰性实参 + `IFERROR`（`#3`） | 同上 | 1.5 h |
| A4 | `at` 透传 + `ROW/COLUMN`（`#4`） | 同上 | 1 h |
| A5 | 在 `test/formula.assert.js` 补 7 条断言（当前只有 53 条、无 xfail） | `node test/formula.assert.js` 全绿 | 30 min |
| A6 | `bash test/ci.sh --quick` 全量回归 | 8 步中前 7 步全绿 | 10 min |

> 注意：合并后 `test/formula.assert.js` 是备份版本，**没有** xfail 机制（我早期的
> `02-formula-spec.js` 已被 `formula.assert.js` 取代）。A5 直接把 7 条写成正式断言即可。

## 6. 完成定义（DoD）

1. `node test/formula.assert.js` → 60/60 通过（53 现有 + 7 新增）；
2. `node test/bench.js` 的 `recalcAll() 一轮` **不慢于 3.4 s**（当前基线），慢了即回滚当步；
3. `bash test/ci.sh --quick` 前 7 步全绿；
4. 改动文件仅 `js/05-formula.js`、`test/formula.assert.js`；
5. `docs/task-plan.md` 的 P1-2 状态改为「已完成」并把「仍未修」表清空。

## 7. 明确不做

- 不动 `FN` 里其余 55 个函数的语义（避免与既有 53 条断言冲突）；
- 不引入数组公式 / 动态数组（README 已声明为演示级范围）；
- 不改 `tokenize()`（本次无此需要，改了必须重跑基准）。