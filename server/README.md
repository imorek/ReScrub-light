# 本地服务（数据增强 + 数据库网关 · 可选组件）

这是「ReScrub-light」的可选后端。**不加它界面照样能用**——双击 HTML 就是完整的纯前端电子表格；
加上它，可以把描述统计、透视汇总、排序、去重、CSV 读写等重活交给本机 Python 处理。

## 启动

```bash
python server/server.py                  # 默认 127.0.0.1:8765
python server/server.py --port 8888      # 换端口
python server/server.py --host 0.0.0.0   # 换监听地址（默认只监听本机）
python server/server.py --log-level DEBUG # 日志级别：DEBUG/INFO/WARNING/ERROR，默认 INFO
```

启动后终端会打印接口地址与运行环境。**停止服务：在该终端按 Ctrl+C。**

Python 版本要求：3.9 及以上（已在 3.13 上验证）。**只使用标准库，无需 pip 安装任何包。**
如果本机装了 pandas，程序会自动检测到，统计与透视接口改由 pandas 计算，精度更好；没有也完全不影响功能。

## 前端怎么连

界面上打开 **数据选项卡 → 数据工具 → 数据增强**，点「检测本地服务」即可连上。
未启动服务时，面板显示「纯前端模式」，标注「（后端）」的操作会自动置灰，
导入 / 导出 CSV 这两项仍可用（由前端自己完成）。

前端默认连接 `http://127.0.0.1:8765`；换端口时请同步修改 `js/backend.js` 顶部的
`BE.url`（单文件版在文件内搜索 `const BE = {` 同样位置）。

## 接口一览

| 方法 | 路径 | 请求体 | 返回 |
| --- | --- | --- | --- |
| GET | `/api/health` | — | 服务版本、Python 版本、pandas 是否可用 |
| POST | `/api/stats` | `{"values":[...]}` | 计数/求和/平均/中位/最值/标准差/方差/四分位/去重个数 |
| POST | `/api/pivot` | `{"rows":[[...]],"keyCol":0,"valCol":-1,"agg":"sum"}` | 分组汇总表（agg 支持 sum/count/mean/min/max） |
| POST | `/api/sort` | `{"rows":[[...]],"col":0,"desc":false,"numeric":true}` | 排序后的行 |
| POST | `/api/dedup` | `{"rows":[[...]],"cols":null}` | 去重后的行与删除条数 |
| POST | `/api/csv/parse` | `{"text":"a,b\n1,2","delimiter":","}` | 二维数组 |
| POST | `/api/csv/build` | `{"rows":[[...]],"delimiter":","}` | CSV 文本 |
| POST | `/api/describe` | `{"rows":[[...]],"header":true}` | 每列描述统计 |
| POST | `/api/csv/summary` | `{"phase":"start|append|finish|cancel","id":"…","text":"…"}` | 超限 CSV 分块摘要：行数、列数、前 50 行预览、字节数与分块数 |
| GET | `/api/db/types` | — | 支持的数据库类型与驱动安装状态 |
| POST | `/api/db/test` | `{"kind":"sqlite","database":"/path/app.db"}` | 连接测试 |
| POST | `/api/db/tables` | 同上 | 库中的表 / 集合 |
| POST | `/api/db/query` | 同上 + `{"sql":"SELECT ...","limit":5000}` | 查询结果 `{headers,rows}` |
| GET | `/api/logs` | — | 服务日志尾部（`?lines=N`，默认 200、上限 2000），供前端「运行日志 → 后端日志」读取 |
| GET | `/` | — | 一张说明页，可用来确认服务是否在跑 |

请求体用 `text/plain` 发送 JSON，避免浏览器跨域预检；响应统一带
`Access-Control-Allow-Origin: *`，所以 `file://` 直接打开的页面也能连上本机服务。

### 超限 CSV 摘要

前端在估算超过 50 万格或文件超过 16 MiB 且服务在线时，按 512 KiB 分块调用
`/api/csv/summary`。每次请求仍受 16 MiB 请求体上限约束，整个文件可以大于 16 MiB；
会话最多 32 个、600 秒过期，单会话最多 512 MiB / 200 万行。

摘要只返回统计和前 50 行预览，**不会把整份大文件写回工作表**。上传或摘要失败时，
前端回退到本地异步分块导入。pandas 可用时使用 `chunksize=5000`，未安装时使用标准库
`csv.reader`；两者都不需要把整个文件保存在服务端。详细契约与基准见
`docs/summary-offload.md`。

## 日志

服务用标准库 `logging` 记录运行情况，同时输出到**终端**与 `server/logs/server.log`，只保留最近若干份。

- **级别**：`--log-level` 可调（DEBUG / INFO / WARNING / ERROR，默认 INFO）。
- **访问日志**：每个请求记一条，形如 `127.0.0.1 GET /api/health → 200`。
- **异常**：接口内部出错会记完整堆栈（`logger.exception`），但返回给前端的仍是一句话错误说明。
- **轮转**：单文件超过约 1 MB 自动切分并保留若干份历史，长期运行不会把磁盘写满。
- **读取**：`GET /api/logs?lines=N` 返回尾部 N 行；前端「视图 → 诊断 → 运行日志 → 后端日志」用的就是它。

## 支持的数据库

| kind | 数据库 | 默认端口 | 驱动 | 安装 |
| --- | --- | --- | --- | --- |
| sqlite | SQLite 文件 | — | 标准库 sqlite3 | 无需安装 |
| duckdb | DuckDB | — | duckdb | `pip install duckdb` |
| mysql | MySQL / MariaDB | 3306 | pymysql | `pip install pymysql` |
| postgresql | PostgreSQL | 5432 | psycopg / psycopg2 / pg8000 | `pip install psycopg[binary]` |
| sqlserver | SQL Server | 1433 | pymssql / pyodbc | `pip install pymssql` |
| oracle | Oracle | 1521 | oracledb / cx_Oracle | `pip install oracledb` |
| clickhouse | ClickHouse | 9000 | clickhouse-driver / clickhouse-connect | `pip install clickhouse-driver` |
| dameng | 达梦 DM | 5236 | dmPython | `pip install dmPython` |
| mongodb | MongoDB | 27017 | pymongo | `pip install pymongo` |

除 SQLite（标准库自带）外，其余数据库需在本机安装对应驱动；未安装时接口会直接返回
可读的安装命令，不会让服务崩溃。数据库连接参数完全由使用者自己填写，服务只负责转发。

## 安全说明

服务默认只绑定 `127.0.0.1`，只能被本机访问，不做任何外部网络请求。除非你明确改成 `--host 0.0.0.0`，
否则局域网内其它机器连不上。

**关于写文件**：除日志外，服务不写任何本地文件——所有计算都在内存里完成后原样返回。
日志固定写在 `server/logs/server.log`（按大小轮转，另有内存缓冲供接口读取），
格式为「时间 · 级别 · 消息」，内容只有请求行、状态码与异常堆栈，不含任何表数据。

## 快速自检

```bash
curl http://127.0.0.1:8765/api/health
curl -X POST http://127.0.0.1:8765/api/stats -H 'Content-Type: text/plain' --data '{"values":[1,2,3,4,5,100]}'
curl -X POST http://127.0.0.1:8765/api/db/types
curl -X POST http://127.0.0.1:8765/api/db/query -H 'Content-Type: text/plain' \
  --data '{"kind":"sqlite","database":"/path/app.db","sql":"SELECT * FROM 表名"}'
curl -X POST http://127.0.0.1:8765/api/pivot -H 'Content-Type: text/plain' \
  --data '{"rows":[["A",10],["B",20],["A",5]],"keyCol":0,"valCol":-1,"agg":"sum"}'
curl 'http://127.0.0.1:8765/api/logs?lines=20'
```

## 后续可以怎么扩

- 加 `/api/xlsx/read`、`/api/xlsx/write`：装 `openpyxl` 后即可读写真实的 `.xlsx`。
- 加 `/api/merge`：多工作表合并、按主键关联。
- 加 `/api/chart`：把聚合结果直接映射成 ECharts 配置返回。
