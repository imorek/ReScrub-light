# S6.25 更正一条自己写错的结论：JSON 导入**并没有**整读入内存

> 状态：已完成（2026-12-18）
> 相关：`docs/audit-s6.md`、`docs/json-lazy-import.md`、`docs/optimization-plan.md`

## 1. 起因

S6.24 的收尾审计要核对「仍未解决」清单，逐条去查证，
其中一条是我自己在 **S6.8** 写的：

> 「JSON 文本仍需先整读入内存（`File.text()`）才能开始 SAX 解析——
> 真正的「按字节流喂给 SAX」还需要 `File.stream()` 的 chunk 接入，
> 属于后续独立任务。本阶段**不宣称**已做到端到端零整读。」

这条被抄进了 `docs/audit-s6.md` 的未解决清单、`docs/optimization-plan.md`
与 `docs/task-plan.md`。**复核后判定：它是错的。**

## 2. 复核过程

### 2.1 读代码

`js/stream-import.js` 的喂入函数本来就区分三种输入：

```js
function _streamImportFeedMaybeAsync(text, chunkSize, push) {
  if (text && text.chunks && typeof Symbol !== 'undefined' && Symbol.asyncIterator &&
      typeof text.chunks[Symbol.asyncIterator] === 'function') {
    return _streamImportFeedAsync(text, chunkSize, push);   // ← for await 逐块喂
  }
  return Promise.resolve(_streamImportFeed(text, chunkSize, push));
}
```

`importJsonTextStream()` 用的正是它 —— SAX 解析器**一直是增量喂入**的，
从来不需要「先拿到整份文本」。

调用侧（`js/backend.js`）的本地路径也确实是流式的：

```js
const text = localStream
  ? { chunks: beFileChunkStream(f, 65536, firstText, Math.min(f.size, 65536)) }   // 异步生成器
  : { chunks: await beFileChunks(f, 65536) };                                       // 兜底：整份切成 64KB 片段
```

### 2.2 实测（把结论做成可重复的产物）

新增 `test/json-stream-memory.bench.js`：用**异步 chunk 生成器**模拟
`file.stream()`（**不**把整份文本拼成大字符串），测导入过程的峰值堆：

```
$ node --expose-gc test/json-stream-memory.bench.js
{
  "workload": { "rows": 200000, "cols": 10, "cells": 2000000 },
  "jsonTextMB_ifHeldWhole": 140.9,      ← 整份 JSON 文本若整读需要这么多
  "peakHeapMB": 47.2,                    ← 实际峰值
  "peakVsTextRatio": 0.33,
  "statCells": 2000000, "statBlocks": 200,
  "deliveredCells": 2000000, "deliveredBlocks": 200,
  "verdict": "峰值堆远小于整份文本 → 输入确为增量喂入（未整读）"
}
```

**200 万格的 JSON，峰值堆 47.2 MB，而整份文本本身就有 140.9 MB。**
若输入被整读，峰值不可能只有文本的 1/3。

（200 个交付块来自 S6.8 的行块惰性交付 —— 解析器的中间状态也是有界的。）

## 3. 更正内容

三处文档已改：

| 文件 | 原表述 | 现表述 |
| --- | --- | --- |
| `docs/audit-s6.md` §5.5 | 「JSON 文本仍需先整读入内存才能开始 SAX 解析（端到端零整读未做）」 | 划掉并标注**经 S6.24 复核判定为错误**，附实测数据 |
| `docs/audit-s6.md` §8.3 表 | 「5.6 JSON 端到端零整读：未做」 | 「原结论有误，已更正；实测峰值堆 32.6/47.2 MB / 200 万格」 |
| `docs/json-lazy-import.md` §5 | 同上 | 加「（S6.24 更正）」段 |
| `docs/optimization-plan.md` | 同上 | 加「（S6.24 更正）」行 |

## 4. 为什么会写错（方法论）

S6.8 做的是「**交付**侧的行块惰性交付」，我在写「仍未解决」时，
把「交付侧的整表累积」与「**输入侧**的整读」混为一谈，
又没去读 `_streamImportFeedMaybeAsync` 的实现就下了结论。

**教训**：写「仍未解决 / 未做」的清单时，每一条都应该**先查证再落笔**；
否则未解决的清单会越滚越长，而且会误导后续排期
（它让人以为「JSON 整读」是一个待办任务，实际上它早就是增量的了）。

**收尾审计的价值正在于此**：它把「声明」重新变成了「可核对的结论」。

## 5. 真正剩下的那一条（更正后）

输入侧已经不是问题（S6.25 已证），但**调用侧有一个兜底分支**仍会整份驻留：

```js
: { chunks: await beFileChunks(f, 65536) }    // 兜底路径：整份文件切成 64KB 片段放在数组里
```

它是**分段**而非单个大字符串（总内存量级相同，但碎片更少、可增量消费），
且只在 `localStream` 不可用时走。**这才是剩下的那一条**，且优先级不高。

## 6. 门禁

- `test/json-stream-memory.bench.js` 为**基准**（非断言），不进 CI 断言链，
  在 `test/README.md` 中登记了单独运行方式；
- 完整 `bash test/ci.sh` **全部通过**（本次只改文档 + 新增基准，无产品代码变更）。
