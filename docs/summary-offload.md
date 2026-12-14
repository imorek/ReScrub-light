# S4.3.2：超限 CSV 下沉到 Python 摘要接口

## 目标与边界

当 CSV 超过前端交互容量时，优先把**统计和前 50 行预览**交给本机 Python 服务，避免把整份文件解析成前端单元格对象。摘要接口不是全量工作表导入接口：它不会把数十万行重新写回 `sheets`，也不会改变当前表格内容。需要保留全部数据时，摘要失败或服务不可用会回退到本地分块导入；当前工作表仍受 `MAXR` 等既有容量限制。

## 参数如何确定

基准文件为约 30 万行、10.8 MB 的 CSV，在本机 Node 环境测量（不是跨设备保证）：

| 上传块 | 首块 | 合计 | 峰值 RSS 增量 |
| --- | ---: | ---: | ---: |
| 256 KB | 29 ms | — | 76.5 MB |
| 512 KB | 36 ms | 996 ms | 113.5 MB |
| 1 MB | 85 ms | 964 ms | 122.4 MB |

选择 **512 KB** 作为上传块，在首块延迟、总耗时和峰值之间取平衡。pandas 分支每次处理 **5000 行**；标准库回退也按输入分块逐行统计，不保存整份文件。

另一次真实 HTTP 试跑（本机、标准库回退、无 pandas）使用 300,001 行含表头、10 列、7,688,922 字节的 CSV，15 个 512 KiB 分块，摘要耗时 **954.9 ms**，返回 50 行预览；这只是该环境的一次实测，不作为跨设备性能承诺。

前端下沉条件为：后端在线，且估算单元格数 **> 500,000** 或文件大小 **> 16 MiB**。估算只读取前 4096 字节，根据首行列数、样本非空行数和文件大小外推，属于保守近似，不是精确计数。16 MiB 是单次请求体限制，不是整个文件的上限：大文件通过多次请求上传。

## 接口契约

`POST /api/csv/summary`，请求体仍是 UTF-8 JSON 文本；每个 `text` 分块建议不超过 512 KB。

```json
{"phase":"start","text":"a,b\n1,2\n","delimiter":","}
{"phase":"append","id":"<session-id>","text":"3,4\n"}
{"phase":"finish","id":"<session-id>"}
{"phase":"cancel","id":"<session-id>"}
```

`start`/`append` 返回 `ok`、`id` 和当前 `chunks`；`finish` 返回：

- `rows`、`totalRows`：有效 CSV 行数（首行也计入，不默认丢表头）；
- `cols`：观察到的最大列数；
- `preview`：最多前 50 行原始字段；
- `bytes`、`chunks`、`encoding`、`delimiter`。

会话最多保留 32 个，600 秒无更新过期；单会话文件上限 512 MiB、行数上限 200 万行，超限返回可读错误。服务端仍执行既有 Origin 白名单和单请求 16 MiB/413 防护。pandas 可用时使用 `read_csv(..., chunksize=5000, header=None, keep_default_na=False)`；未安装时使用标准库 `csv.reader`，两者均支持自定义单字符分隔符和跨块引号内换行。

## 前端策略

1. 文件选择后先做轻量估算；在线且超限则调用 `beUploadSummary()`。
2. 上传按 `Blob.slice(…)` **逐块读取、逐块上传**，优先用流式 `TextDecoder` 保持跨块 UTF‑8 字符完整，不先调用收集所有文本的 `beFileChunks()`。
3. `start`、任意 `append`、`finish` 任一步失败都会取消会话并返回失败；随后进入本地流式导入，不再次调用整文件 `/api/csv/parse`。
4. 本地回退使用异步分块源：CSV 进入原生 `csvScanner`，JSON 进入 SAX 解析器；数组输入仍保留原同步行为。
5. 摘要成功只展示统计和预览，不创建工作表数据；服务离线时维持原有纯前端路径。

## 验证

- `test/server.assert.py`：18 项，含分块会话、首行/分隔符、跨块完整记录/引号、大小/行数上限、Origin 和 413；
- `test/summary-client.assert.js`：5 项，含 20 MiB 文件 40 块上传、估算、失败回退和文件选择路由；
- `test/stream-import.assert.js`：119 项，新增异步分块 CSV/JSON 等价性与统计；
- `test/stream-backend.assert.js`：5 项，含异步 Blob 分块、原生 CSV 回退和跨块 UTF‑8 解码；
- 全部通过 `bash test/ci.sh` 门禁。
