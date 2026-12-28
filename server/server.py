#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ReScrub-light · 本地数据增强服务（可选组件）

用途
    为纯前端界面提供可选的重数据处理能力：描述统计、透视汇总、排序、去重、
    CSV 解析与生成等。服务默认只监听本机回环地址，不对外提供任何服务。

运行
    python server/server.py                   # 默认 127.0.0.1:8765
    python server/server.py --port 8888       # 自定义端口
    python server/server.py --host 127.0.0.1 --port 8765

依赖
    仅使用 Python 标准库，Python 3.9+ 均可运行（已在 3.13 上验证）。
    若本机装有 pandas，则 /api/health 会报告其可用，统计与透视接口优先走
    pandas 实现；没有 pandas 时自动退回纯标准库实现，功能保持一致。

接口一览
    GET  /api/health          服务与运行环境信息（含日志状态）
    GET  /api/logs            读取服务日志尾部 {lines}
    POST /api/stats           {values:[...]}                描述统计
    POST /api/pivot           {rows:[[...]],keyCol,valCol,agg}  分组汇总
    POST /api/sort            {rows:[[...]],col,desc,numeric}   排序
    POST /api/dedup           {rows:[[...]],cols}           去重
    POST /api/csv/parse       {text,delimiter}              CSV 文本 → 二维数组
    POST /api/csv/build       {rows,delimiter}              二维数组 → CSV 文本
    POST /api/describe        {rows,header}                 按列描述统计

    —— 数据库网关（可选能力，需本机装有对应驱动）——
    GET  /api/db/types        支持的数据库类型与驱动安装状态
    POST /api/db/test         {kind,host,port,database,user,password}   连接测试
    POST /api/db/tables       同上                          列出库中的表 / 集合
    POST /api/db/query        同上 + {sql,limit}            执行查询，返回 {headers,rows}
"""
from __future__ import annotations

import argparse
import collections
import json
import logging
import os
import re
import statistics
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from urllib.parse import urlparse

# ---------------------------------------------------------------- 日志
# 统一日志：控制台 + 轮转文件（默认 server/logs/server.log）+ 内存环形缓冲。
#   - 控制台便于在本终端直接观察；
#   - 轮转文件便于事后排障，单文件 1MB、保留 3 份历史；
#   - 内存缓冲供前端「视图 → 诊断 → 运行日志 → 后端日志」直接读取。
# 日志级别可用 --log-level 调整（DEBUG/INFO/WARNING/ERROR）。
LOG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logs")
# Origin: null 是否放行（默认**不放行**）。
# 浏览器对 sandbox iframe / file:// / data: 都发 Origin: null，而 _cors() 又会把它回显成
# Access-Control-Allow-Origin: null —— 于是恶意网页可以开一个 sandbox iframe 驱动本机 API
# 并**读回响应**（2026-12-22 实测确认）。但本项目支持 file:// 直接打开 index.html，
# 那种情况下前端自己发的也是 Origin: null，一刀切禁掉会让 file:// 用户的数据增强功能失效。
# 取舍：安全默认（拒绝），需要 file:// 场景时用 --allow-null-origin 显式开启并记 WARNING。
ALLOW_NULL_ORIGIN = False
# Origin: file:// 是否放行（默认**不放行**）。
# 实测（Chrome 137 + 真实 file:// 页面）：以 file:// 打开 index.html 时，浏览器发出的
# Origin 是字符串 "file://"，**不是** "null"。所以「放行 null 就能支持 file://」是错的 ——
# 旧实现放行 null 对 file:// 毫无帮助，只是白开了 sandbox iframe 那个洞；
# 而 file:// 场景在旧实现下也一直是 403（正则不匹配 "file://"）。
# file:// 比 null 安全得多：远端网页无法让浏览器发出 Origin: file://（跨协议导航与
# file:// iframe 都被浏览器拦），要伪造它得先在用户本机落地一个 HTML 文件并让其被打开。
# 因此单独给一个开关，默认仍拒绝。
ALLOW_FILE_ORIGIN = False
LOG_BUF_LIMIT = 500
MAX_BODY = 16 * 1024 * 1024   # 单个请求体上限（16 MB），超出返回 413
LOG_FILE = ""          # 由 setup_logging() 填充，供 /api/logs 与 /api/health 展示
LOG_LEVEL = "INFO"
LOG_BUF = collections.deque(maxlen=LOG_BUF_LIMIT)
LOG_LOCK = threading.Lock()


class MemoryLogHandler(logging.Handler):
    """把日志同时写入内存环形缓冲，便于前端直接查看。"""

    def emit(self, record):
        try:
            line = self.format(record)
        except Exception:  # pragma: no cover
            return
        with LOG_LOCK:
            LOG_BUF.append(line)


def setup_logging(level="INFO", log_file=None):
    """配置日志器：控制台 + 内存缓冲 +（可选）轮转文件。返回实际日志文件路径。"""
    global LOG_FILE, LOG_LEVEL
    LOG_LEVEL = str(level).upper()
    logger = logging.getLogger("rescrub-light")
    logger.setLevel(getattr(logging, LOG_LEVEL, logging.INFO))
    logger.handlers[:] = []
    logger.propagate = False
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")

    con = logging.StreamHandler(sys.stdout)
    con.setFormatter(fmt)
    logger.addHandler(con)

    mem = MemoryLogHandler()
    mem.setFormatter(fmt)
    logger.addHandler(mem)

    LOG_FILE = ""
    if log_file:
        try:
            d = os.path.dirname(os.path.abspath(log_file))
            if d:
                os.makedirs(d, exist_ok=True)
            fh = RotatingFileHandler(log_file, maxBytes=1024 * 1024, backupCount=3, encoding="utf-8")
            fh.setFormatter(fmt)
            logger.addHandler(fh)
            LOG_FILE = os.path.abspath(log_file)
        except Exception as e:  # 文件不可写时降级为仅控制台，不影响服务
            logger.warning("日志文件不可用（%s），已降级为仅控制台输出", e)
    return LOG_FILE


log = logging.getLogger("rescrub-light")


def _log_lines_arg(path):
    """从 /api/logs?lines=N 解析要返回的行数（1~2000，默认 200）。"""
    lines = 200
    query = urlparse(path).query
    for kv in query.split("&"):
        if kv.startswith("lines="):
            try:
                lines = max(1, min(2000, int(kv.split("=", 1)[1])))
            except ValueError:
                pass
    return lines


def _log_tail(lines):
    with LOG_LOCK:
        return list(LOG_BUF)[-lines:]

try:  # 可选依赖：有则用 pandas 实现，无则走标准库
    import pandas as pd
except Exception:  # pragma: no cover
    pd = None

# ---------------------------------------------------------------- 数据库网关
# 支持的数据库类型（kind → 显示名 / 默认端口 / 驱动候选 / 是否需要账号）
# 说明：本网关是「可选后端」的一部分，服务默认只监听本机回环地址；
#   前端在「节点工作区 · 数据库节点」与「数据选项卡 · 数据库连接」中调用它。
DB_KINDS = {
    "sqlite":     {"label": "SQLite 文件",     "port": 0,     "drivers": ("sqlite3",),  "user": False, "mode": "sql"},
    "duckdb":     {"label": "DuckDB",          "port": 0,     "drivers": ("duckdb",),   "user": False, "mode": "sql"},
    "mysql":      {"label": "MySQL / MariaDB", "port": 3306,  "drivers": ("pymysql", "MySQLdb"),                 "user": True, "mode": "sql"},
    "postgresql": {"label": "PostgreSQL",      "port": 5432,  "drivers": ("psycopg", "psycopg2", "pg8000"),      "user": True, "mode": "sql"},
    "sqlserver":  {"label": "SQL Server",      "port": 1433,  "drivers": ("pymssql", "pyodbc"),                  "user": True, "mode": "sql"},
    "oracle":     {"label": "Oracle",          "port": 1521,  "drivers": ("oracledb", "cx_Oracle"),              "user": True, "mode": "sql"},
    "clickhouse": {"label": "ClickHouse",      "port": 9000,  "drivers": ("clickhouse_driver", "clickhouse_connect"), "user": True, "mode": "sql"},
    "dameng":     {"label": "达梦 DM",          "port": 5236,  "drivers": ("dmPython",),                          "user": True, "mode": "sql"},
    "mongodb":    {"label": "MongoDB",         "port": 27017, "drivers": ("pymongo",),                           "user": True, "mode": "doc"},
}
DB_INSTALL = {
    "sqlite": "标准库自带，无需安装", "duckdb": "pip install duckdb", "mysql": "pip install pymysql",
    "postgresql": "pip install psycopg[binary]", "sqlserver": "pip install pymssql",
    "oracle": "pip install oracledb", "clickhouse": "pip install clickhouse-driver",
    "dameng": "pip install dmPython", "mongodb": "pip install pymongo",
}

import importlib as _importlib
import datetime as _dt
import decimal as _dec


def _db_driver(kind):
    """返回 (驱动模块名, 模块对象)；候选驱动都没装时返回 (None, None)。"""
    for name in DB_KINDS.get(kind, {}).get("drivers", ()):
        try:
            return name, _importlib.import_module(name)
        except Exception:
            continue
    return None, None


def db_drivers_info():
    """每种数据库类型一条：是否已装驱动、默认端口、安装命令。"""
    out = []
    for k, v in DB_KINDS.items():
        name, mod = _db_driver(k)
        out.append({"kind": k, "label": v["label"], "port": v["port"], "mode": v["mode"],
                    "needUser": v["user"], "ready": mod is not None, "driver": name or "",
                    "install": DB_INSTALL.get(k, "")})
    return out


def jval(v):
    """把数据库返回的各类值转成 JSON 能表达的形式。"""
    if v is None or isinstance(v, (str, bool)):
        return v
    if isinstance(v, int):
        return v
    if isinstance(v, float):
        return r6(v)
    if isinstance(v, _dec.Decimal):
        try:
            return r6(float(v))
        except Exception:
            return str(v)
    if isinstance(v, (_dt.date, _dt.time)):
        return v.isoformat()
    if isinstance(v, (bytes, bytearray)):
        return bytes(v).decode("utf-8", "replace")
    return str(v)


def _db_cfg(p):
    kind = str(p.get("kind") or "sqlite").lower()
    if kind not in DB_KINDS:
        raise ValueError("不支持的数据库类型：" + kind)
    return {"kind": kind, "host": str(p.get("host") or "127.0.0.1"),
            "port": int(p.get("port") or DB_KINDS[kind]["port"] or 0),
            "database": str(p.get("database") or ""), "user": str(p.get("user") or ""),
            "password": str(p.get("password") or "")}


def _db_prepare(p):
    cfg = _db_cfg(p)
    limit = int(p.get("limit") or 5000)
    if limit < 1:
        limit = 5000
    if limit > 200000:
        limit = 200000
    return cfg, limit


# 只读 SQL 守卫（2026-12-22 安全评审）
# ---------------------------------------------------------------------------
# 原实现只检查**首个 token**：在白名单内就原样放行。实测下列输入全部原样通过：
#   SELECT 1 INTO OUTFILE '/tmp/pwned'                   -> MySQL 任意文件写
#   SELECT '<?php ... ?>' INTO DUMPFILE '/var/www/x.php'  -> 直接落 webshell
#   WITH x AS (SELECT 1) DELETE FROM users               -> PostgreSQL 借 CTE 写数据
#   SELECT 1; DROP TABLE users                           -> 语句堆叠（视驱动而定）
#   PRAGMA journal_mode=DELETE                           -> SQLite 写操作
# 该端点定位是「查询工具」，因此强制只读；写操作一律拒绝并给出可读原因。
_SQL_WRITE_RE = re.compile(
    r"\b(insert|update|delete|drop|create|alter|truncate|replace|merge|grant|revoke|"
    r"rename|attach|detach|vacuum|reindex|copy|call|exec|execute)\b",
    re.IGNORECASE)
_SQL_LITERAL_RE = re.compile(r"'(?:[^']|'')*'" + r'|"(?:[^"]|"")*"' + r"|`[^`]*`|\[[^\]]*\]")
# SQL 注释（2026-12-22 红队测试补）：`SELECT 1 /**/ INTO /**/ OUTFILE '/tmp/x'`
# 实测能绕过 —— 注释插在词之间就打穿了 `\binto\s+outfile\b` 里的 `\s+`。
# 因此扫描前必须先把注释换成一个空格（换成空串会把两侧的词粘成新标识符）。
# MySQL 的条件注释 /*!...*/ 里的内容**会被执行**，所以只脱掉标记、保留内容。
_SQL_COND_COMMENT_RE = re.compile(r"/\*![0-9]*\s*")
_SQL_BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_SQL_LINE_COMMENT_RE = re.compile(r"--[^\n]*|#[^\n]*")

# 危险函数 / 语法黑名单：这些都以白名单首词（select 等）开头，靠首词检查拦不住。
# 红队实测放行的 10 条几乎全在这一类：
#   load_extension            SQLite 加载 .so -> 任意代码执行
#   lo_import / lo_export     PostgreSQL 大对象读写 -> 任意文件读 / 写
#   pg_read_file / pg_read_binary_file / pg_write_file / pg_ls_dir   PG 文件读写与目录枚举
#   xp_cmdshell / OPENROWSET / OPENQUERY / xp_dirtree   MSSQL 命令执行与文件读
#   sys_exec / sys_eval / lib_mysqludf   MySQL UDF 命令执行
#   dblink / dblink_exec      PG 外连（数据外泄 / SSRF）
#   writefile / readfile      SQLite fileio 扩展
#   load_file                 MySQL 读文件
# 说明：黑名单**永远不可能完备**（各方言、扩展、UDF 层出不穷），所以它只是第一层；
#       真正的兜底是只读连接（见 _db_apply_readonly）。
_SQL_DANGER_RE = re.compile(
    r"\b(load_extension|lo_import|lo_export|pg_read_file|pg_read_binary_file|pg_write_file|"
    r"pg_ls_dir|xp_cmdshell|xp_dirtree|xp_regread|openrowset|openquery|opendatasource|"
    r"sys_exec|sys_eval|lib_mysqludf|dblink|dblink_exec|dblink_connect|writefile|readfile|"
    r"load_file|utl_file|utl_http|utl_tcp|dbms_java|sp_oacreate|sp_execute_external_script)\b",
    re.IGNORECASE)


def _db_strip_comments(sql):
    """把注释替换成空格；MySQL 条件注释 /*!...*/ 的内容保留（它会被执行）。"""
    t = _SQL_COND_COMMENT_RE.sub(" ", str(sql or ""))
    t = _SQL_BLOCK_COMMENT_RE.sub(" ", t)
    t = _SQL_LINE_COMMENT_RE.sub(" ", t)
    return t
# PRAGMA 里确有只读用法（如 table_info），单独放行这批
_PRAGMA_RO = {"table_info", "table_list", "database_list", "index_list", "index_info",
              "foreign_key_list", "page_count", "page_size", "schema_version", "encoding"}


def _db_assert_readonly(sql):
    """拒绝任何可能写数据 / 写文件的 SQL；通过则返回 None，否则抛 ValueError。

    先把字符串字面量与引号标识符替换成空格再扫描 —— 否则 update_time 这类列名、
    或字面量里出现的单词会被误判为写操作（假阳性的主要来源）。
    """
    t = str(sql or "")
    # 0) 先剥注释：否则 `/**/` 插在词之间能打穿下面所有基于 \s+ / \b 的检查；
    #    而 `-- 尾注释` 又会让堆叠检查误伤合法查询（两种情形都实测过）。
    core = _db_strip_comments(t).strip().rstrip(";").strip()
    # 1) 语句堆叠：去掉末尾分号后，中间仍有分号且后面还有内容 -> 拒绝
    if ";" in core and core.split(";", 1)[1].strip():
        raise ValueError("仅允许单条只读查询：检测到语句堆叠（分号后还有内容）")
    scan = _SQL_LITERAL_RE.sub(" ", core)
    # 1b) 危险函数 / 语法（都以白名单首词开头，首词检查拦不住）
    md = _SQL_DANGER_RE.search(scan)
    if md:
        raise ValueError("仅允许只读查询：检测到高危函数/语法 " + md.group(1).lower()
                         + "（可读写服务器文件或执行命令）")
    # 2) MySQL 的文件写出
    if re.search(r"\binto\s+(outfile|dumpfile)\b", scan, re.IGNORECASE):
        raise ValueError("仅允许只读查询：INTO OUTFILE/DUMPFILE 会写服务器文件，已拒绝")
    # 3) PRAGMA 只放行只读子集
    mp = re.match(r"\s*pragma\s+([a-z_]+)", scan, re.IGNORECASE)
    if mp:
        name = mp.group(1).lower()
        if name not in _PRAGMA_RO:
            raise ValueError("仅允许只读 PRAGMA（如 table_info）；已拒绝 pragma " + name)
        return
    # 4) 其余写关键字
    m = _SQL_WRITE_RE.search(scan)
    if m:
        raise ValueError("仅允许只读查询：检测到写操作关键字 " + m.group(1).upper())


def _db_norm_sql(sql):
    """SQL 里只有一个表名时自动补成 SELECT；写了完整语句则先过只读守卫再原样使用。"""
    t = str(sql or "").strip().rstrip(";")
    if not t:
        raise ValueError("请填写 SQL 查询或数据表名")
    first = t.split()[0].lower()
    if first in ("select", "show", "with", "describe", "desc", "pragma", "explain", "values", "table") or "(" in first:
        _db_assert_readonly(t)      # 白名单首词也可能是写操作（如 WITH ... DELETE）
        return t
    _db_assert_readonly(t)          # 兜底：非白名单首词同样先过守卫
    return "SELECT * FROM " + t


def _db_ch_exec(name, mod, host, port, user, pwd, db, sql, limit):
    if name == "clickhouse_connect":
        client = mod.get_client(host=host, port=port or 8123, username=user or "default",
                                password=pwd or "", database=db or "default")
        res = client.query(sql)
        headers = [str(c) for c in res.column_names]
        rows = [list(r) for r in res.result_rows][:limit]
        return {"headers": headers, "rows": [[jval(c) for c in r] for r in rows]}
    client = mod.Client(host=host, port=port or 9000, user=user or "default",
                        password=pwd or "", database=db or "default")
    rows, cols = client.execute(sql, with_column_types=True)
    headers = [str(c[0]) for c in cols]
    return {"headers": headers, "rows": [[jval(c) for c in r] for r in rows[:limit]]}


def _db_connect_local(kind, mod, db):
    """sqlite / duckdb 以**只读模式**打开（2026-12-22 安全加固，第二层防线）。

    为什么不能只靠关键字守卫：黑名单永远不可能完备（各方言、扩展、UDF 层出不穷）。
    连接层只读是**驱动强制**的，绕过 SQL 文本检查也没用 —— 实测 sqlite 下
    即使守卫被绕过，写操作仍会被驱动以 "attempt to write a readonly database" 拒绝。

    `:memory:` 没有落盘数据可保护，且不支持 mode=ro 的 URI 形式，故保持原样。
    """
    path = db or ":memory:"
    if path == ":memory:":
        return mod.connect(path)
    if kind == "duckdb":
        try:
            return mod.connect(path, read_only=True)
        except TypeError:
            return mod.connect(path)          # 老版本 duckdb 无 read_only 参数
    # sqlite3：URI 形式的 mode=ro。路径里的 ? 和 # 必须转义，否则会被当成参数分隔符
    from urllib.request import pathname2url
    uri = "file:" + pathname2url(os.path.abspath(path)) + "?mode=ro"
    return mod.connect(uri, uri=True)


def _db_apply_readonly(kind, name, conn):
    """对客户端/服务器型数据库尽力设置**会话级只读**（第二层防线，best-effort）。

    各家方言语法不同，且并非所有驱动都支持；失败时记 WARNING 并继续 ——
    此时仍有关键字守卫作为第一层。返回 True 表示已成功置为只读。

    ⚠️ 实测边界：本机只装了 sqlite3（标准库），因此**只有 sqlite 的只读路径经过真库验证**；
       其余方言的语句取自各数据库文档，未在真实实例上验证（见 docs/security-review-backend.md §6）。
    """
    stmts = {
        "mysql": ["SET SESSION TRANSACTION READ ONLY"],
        "postgresql": (["SET default_transaction_read_only = on"] if name != "psycopg2" else None),
        "sqlserver": ["SET TRANSACTION ISOLATION LEVEL READ COMMITTED"],
        "oracle": ["SET TRANSACTION READ ONLY"],
        "dameng": ["SET TRANSACTION READ ONLY"],
    }
    try:
        if kind == "postgresql" and name == "psycopg2" and hasattr(conn, "set_session"):
            conn.set_session(readonly=True)
            return True
        for st in (stmts.get(kind) or []):
            cur = conn.cursor()
            try:
                cur.execute(st)
            finally:
                try:
                    cur.close()
                except Exception:
                    pass
        return bool(stmts.get(kind))
    except Exception as e:
        log.warning("无法为 %s 设置会话级只读（%s: %s）；本次仅依赖 SQL 关键字守卫",
                    kind, type(e).__name__, e)
        return False


def _db_sql_exec(cfg, sql, limit):
    kind = cfg["kind"]
    name, mod = _db_driver(kind)
    if mod is None:
        raise ValueError("本机未安装 %s 驱动，请先执行：%s" % (DB_KINDS[kind]["label"], DB_INSTALL.get(kind, "")))
    host, port, db = cfg["host"], cfg["port"], cfg["database"]
    user, pwd = cfg["user"], cfg["password"]
    conn = None
    try:
        if kind in ("sqlite", "duckdb"):
            conn = _db_connect_local(kind, mod, db)
        elif kind == "mysql":
            conn = mod.connect(host=host, port=port or 3306, user=user, password=pwd, database=db or None, charset="utf8mb4")
        elif kind == "postgresql":
            if name == "pg8000":
                conn = mod.connect(user=user, password=pwd, host=host, port=port or 5432, database=db or None)
            else:
                conn = mod.connect(host=host, port=port or 5432, dbname=db or None, user=user, password=pwd)
        elif kind == "sqlserver":
            if name == "pymssql":
                conn = mod.connect(server=host, port=port or 1433, user=user, password=pwd, database=db or None)
            else:
                # 用关键字传参代替手拼连接串，避免密码 / 库名里的特殊字符破坏连接串
                conn = mod.connect(driver="ODBC Driver 18 for SQL Server",
                                   server="%s,%d" % (host, port or 1433),
                                   database=db or None, uid=user, pwd=pwd,
                                   TrustServerCertificate="yes")
        elif kind == "oracle":
            conn = mod.connect(user=user, password=pwd, dsn="%s:%d/%s" % (host, port or 1521, db))
        elif kind == "dameng":
            conn = mod.connect(user=user, password=pwd, server=host, port=port or 5236)
        elif kind == "clickhouse":
            return _db_ch_exec(name, mod, host, port, user, pwd, db, sql, limit)
        else:
            raise ValueError("暂不支持的数据库类型：" + kind)
        # 第二层防线：会话级只读（sqlite/duckdb 已在连接层只读，这里对其余方言生效）
        if kind not in ("sqlite", "duckdb"):
            _db_apply_readonly(kind, name, conn)
        cur = conn.cursor()
        cur.execute(sql)
        headers = [str(d[0]) for d in (cur.description or [])]
        rows = cur.fetchmany(limit) or []
        return {"headers": headers, "rows": [[jval(c) for c in r] for r in rows]}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _db_mongo(cfg, spec, limit):
    kind = cfg["kind"]
    name, mod = _db_driver(kind)
    if mod is None:
        raise ValueError("本机未安装 MongoDB 驱动，请先执行：pip install pymongo")
    kw = {"host": cfg["host"], "port": cfg["port"] or 27017, "serverSelectionTimeoutMS": 4000}
    if cfg["user"]:
        kw["username"] = cfg["user"]
        kw["password"] = cfg["password"]
    client = mod.MongoClient(**kw)
    try:
        coll = str(spec or "").strip()
        flt = {}
        if "|" in coll:
            coll, _, fjson = coll.partition("|")
            coll = coll.strip()
            if fjson.strip():
                try:
                    flt = json.loads(fjson)
                except Exception:
                    raise ValueError("筛选条件不是合法 JSON")
        if not coll:
            return {"headers": [], "rows": []}
        docs = list(client[cfg["database"] or "test"][coll].find(flt).limit(limit))
        headers, seen = [], {}
        for d in docs:
            for k in d:
                if k not in seen:
                    seen[k] = len(headers)
                    headers.append(k)
        rows = [[jval(d.get(h)) for h in headers] for d in docs]
        return {"headers": headers, "rows": rows}
    finally:
        try:
            client.close()
        except Exception:
            pass


def db_test(p):
    cfg, limit = _db_prepare(p)
    kind, t0 = cfg["kind"], time.time()
    name, mod = _db_driver(kind)
    if mod is None:
        return {"ok": False, "message": "本机未安装 %s 驱动，请先执行：%s" % (DB_KINDS[kind]["label"], DB_INSTALL.get(kind, ""))}
    probe = "SELECT 1 FROM DUAL" if kind in ("oracle", "dameng") else "SELECT 1"
    try:
        if DB_KINDS[kind]["mode"] == "doc":
            _db_mongo(cfg, "", 1)
        else:
            _db_sql_exec(cfg, probe, 1)
        return {"ok": True, "driver": name, "ms": int((time.time() - t0) * 1000),
                "message": "连接成功：%s（驱动 %s）" % (DB_KINDS[kind]["label"], name)}
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}


def db_tables(p):
    cfg, limit = _db_prepare(p)
    kind = cfg["kind"]
    if DB_KINDS[kind]["mode"] == "doc":
        name, mod = _db_driver(kind)
        if mod is None:
            raise ValueError("本机未安装 MongoDB 驱动，请先执行：pip install pymongo")
        kw = {"host": cfg["host"], "port": cfg["port"] or 27017, "serverSelectionTimeoutMS": 4000}
        if cfg["user"]:
            kw["username"] = cfg["user"]
            kw["password"] = cfg["password"]
        client = mod.MongoClient(**kw)
        try:
            return {"tables": client[cfg["database"] or "test"].list_collection_names()}
        finally:
            client.close()
    if kind == "sqlite":
        sql = "SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
    elif kind == "duckdb":
        sql = "SELECT table_name FROM information_schema.tables WHERE table_schema='main' ORDER BY table_name"
    elif kind == "mysql":
        sql = "SHOW TABLES"
    elif kind == "postgresql":
        sql = "SELECT table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY table_name"
    elif kind == "sqlserver":
        sql = "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES ORDER BY TABLE_NAME"
    elif kind in ("oracle", "dameng"):
        sql = "SELECT table_name FROM user_tables ORDER BY table_name"
    else:
        sql = "SHOW TABLES"
    res = _db_sql_exec(cfg, sql, 100000)
    tables = [str(r[0]) for r in res["rows"] if r and r[0] is not None]
    return {"tables": tables}


def db_query(p):
    cfg, limit = _db_prepare(p)
    sql = str(p.get("sql") or "")
    t0 = time.time()
    if DB_KINDS[cfg["kind"]]["mode"] == "doc":
        res = _db_mongo(cfg, sql, limit)
    else:
        res = _db_sql_exec(cfg, _db_norm_sql(sql), limit)
    rows = res["rows"]
    return {"headers": res["headers"], "rows": rows, "count": len(rows),
            "truncated": len(rows) >= limit, "ms": int((time.time() - t0) * 1000)}



SERVICE = "rescrub-light-backend"
VERSION = "1.3"

INDEX_HTML = """<!DOCTYPE html>
<html lang="zh-CN"><meta charset="utf-8"><title>ReScrub-light · 本地数据增强服务</title>
<body style="font-family:'Microsoft YaHei',sans-serif;max-width:720px;margin:40px auto;line-height:1.8">
<h2>本地数据增强服务已运行</h2>
<p>这是「ReScrub-light」的可选后端，仅监听本机地址。回到界面里的
<b>数据选项卡 → 数据工具 → 数据增强</b>，点「检测本地服务」即可连上。</p>
<p>可用接口：</p>
<ul>
<li>GET&nbsp;&nbsp;<code>/api/health</code></li>
<li>POST <code>/api/stats</code>、<code>/api/pivot</code>、<code>/api/sort</code>、<code>/api/dedup</code></li>
<li>POST <code>/api/csv/parse</code>、<code>/api/csv/build</code>、<code>/api/describe</code></li>
<li>GET&nbsp;&nbsp;<code>/api/logs</code>（服务日志尾部）</li>
<li>GET&nbsp;&nbsp;<code>/api/db/types</code>（数据库网关）</li>
<li>POST <code>/api/db/test</code>、<code>/api/db/tables</code>、<code>/api/db/query</code></li>
</ul>
<p>停止服务：在启动它的终端里按 Ctrl+C。</p>
</body></html>"""


def r6(x):
    """保留 6 位小数并去掉多余尾零，避免 JSON 里出现冗长浮点。"""
    try:
        return round(float(x), 6) + 0
    except Exception:
        return x


def to_num(v):
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(",", "")
    if s == "":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def numbers(values):
    out = []
    for v in values or []:
        n = to_num(v)
        if n is not None:
            out.append(n)
    return out


# ---------------------------------------------------------------- 统计
def calc_stats(values):
    vals = numbers(values)
    if not vals:
        return {"count": 0, "sum": 0, "mean": 0, "median": 0, "min": 0, "max": 0,
                "stdev": 0, "variance": 0, "q1": 0, "q3": 0, "distinct": 0}
    n = len(vals)
    if pd is not None and n >= 3:
        import math
        s = pd.Series(vals)
        q1, q3 = s.quantile(0.25), s.quantile(0.75)
        stdev = s.std(ddof=1) if n >= 2 else 0.0
        variance = s.var(ddof=1) if n >= 2 else 0.0
        if not isinstance(stdev, float) or math.isnan(stdev):
            stdev = 0.0
        if not isinstance(variance, float) or math.isnan(variance):
            variance = 0.0
    else:
        qs = statistics.quantiles(vals, n=4, method="inclusive") if n >= 2 else [min(vals), max(vals)]
        q1, q3 = qs[0], qs[2]
        stdev = statistics.stdev(vals) if n >= 2 else 0.0
        variance = statistics.variance(vals) if n >= 2 else 0.0
    return {
        "count": n,
        "sum": r6(sum(vals)),
        "mean": r6(statistics.fmean(vals)),
        "median": r6(statistics.median(vals)),
        "min": r6(min(vals)),
        "max": r6(max(vals)),
        "stdev": r6(stdev),
        "variance": r6(variance),
        "q1": r6(q1),
        "q3": r6(q3),
        "distinct": len(set(vals)),
    }


# ---------------------------------------------------------------- 透视
AGG_NAMES = {"sum": "求和", "count": "计数", "mean": "平均值", "min": "最小值", "max": "最大值"}


def calc_pivot(rows, key_col=0, val_col=-1, agg="sum"):
    rows = rows or []
    if not rows:
        return {"headers": ["分组", AGG_NAMES.get(agg, agg)], "rows": []}
    keys = {}
    for r in rows:
        if not r:
            continue
        k = r[key_col] if key_col < len(r) else ""
        if val_col is None:
            v = 1
        else:
            idx = val_col if val_col >= 0 else len(r) + val_col
            v = r[idx] if 0 <= idx < len(r) else ""
        keys.setdefault(str(k), []).append(v)
    out = []
    for k, vs in keys.items():
        if agg == "count":
            res = len(vs)
        else:
            ns = numbers(vs)
            if not ns:
                res = 0
            elif agg == "mean":
                res = statistics.fmean(ns)
            elif agg == "min":
                res = min(ns)
            elif agg == "max":
                res = max(ns)
            else:
                res = sum(ns)
        out.append([k, r6(res)])
    out.sort(key=lambda x: x[0])
    return {"headers": ["分组", AGG_NAMES.get(agg, agg)], "rows": out}


# ---------------------------------------------------------------- 排序 / 去重
def calc_sort(rows, col=0, desc=False, numeric=True):
    rows = list(rows or [])

    def k(r):
        v = r[col] if col < len(r) else ""
        if numeric:
            n = to_num(v)
            if n is not None:
                return (0, n, "")
            return (1, 0, str(v))
        return (0, 0, str(v))

    rows.sort(key=k, reverse=bool(desc))
    return {"rows": rows}


def calc_dedup(rows, cols=None):
    rows = list(rows or [])
    seen, out = set(), []
    for r in rows:
        key = tuple(r[i] if i < len(r) else "" for i in cols) if cols else tuple(r)
        if key in seen:
            continue
        seen.add(key)
        out.append(r)
    return {"rows": out, "removed": len(rows) - len(out)}


# ---------------------------------------------------------------- CSV
def calc_csv_parse(text, delimiter=","):
    import csv as _csv
    buf = []
    for i, line in enumerate(str(text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")):
        if i == 0 or line != "":
            buf.append(line)
    if not buf:
        return {"rows": []}
    reader = _csv.reader(buf, delimiter=delimiter or ",")
    return {"rows": [list(r) for r in reader]}


def calc_csv_build(rows, delimiter=","):
    import csv as _csv
    sio = __import__("io").StringIO()
    w = _csv.writer(sio, delimiter=delimiter or ",", lineterminator="\r\n")
    for r in rows or []:
        w.writerow(["" if v is None else v for v in r])
    return {"text": sio.getvalue()}


def calc_describe(rows, header=True):
    rows = list(rows or [])
    if not rows:
        return {"headers": [], "rows": []}
    body = rows[1:] if header else rows
    ncol = max((len(r) for r in body), default=0)
    names = rows[0] if header else ["列%d" % (i + 1) for i in range(ncol)]
    out = []
    for c in range(ncol):
        col = [r[c] if c < len(r) else "" for r in body]
        s = calc_stats(col)
        out.append([str(names[c]) if c < len(names) else "列%d" % (c + 1),
                    s["count"], s["sum"], s["mean"], s["median"], s["min"], s["max"], s["stdev"]])
    return {"headers": ["列", "计数", "求和", "平均", "中位", "最小", "最大", "标准差"], "rows": out}


# ---------------------------------------------------------------- CSV 超限摘要
SUMMARY_CHUNK_ROWS = 5000
SUMMARY_MAX_BYTES = 512 * 1024 * 1024
SUMMARY_MAX_ROWS = 2000000
SUMMARY_SESSIONS = {}


def _summary_records(buf, delimiter):
    """只切出完整 CSV 记录；引号内换行和跨块转义引号留在 tail。"""
    records = []
    start = 0
    i = 0
    in_quotes = False
    field_start = True
    n = len(buf)
    while i < n:
        ch = buf[i]
        if in_quotes:
            if ch == '"':
                if i + 1 >= n:
                    break
                if buf[i + 1] == '"':
                    i += 2
                    continue
                in_quotes = False
            i += 1
            continue
        if ch == '"' and field_start:
            in_quotes = True
            field_start = False
            i += 1
            continue
        if ch == delimiter:
            field_start = True
            i += 1
            continue
        if ch == '\r' or ch == '\n':
            end = i + 1
            if ch == '\r' and end < n and buf[end] == '\n':
                end += 1
            records.append(buf[start:end])
            start = end
            i = end
            field_start = True
            continue
        field_start = False
        i += 1
    return records, buf[start:]


def summary_text_rows(session, lines):
    if not lines:
        return
    if pd is not None:
        import io
        # 输入是完整 CSV 记录，不在记录之间额外插入换行
        for frame in pd.read_csv(io.StringIO(''.join(lines)), sep=session.delimiter,
                                 header=None, dtype=str, keep_default_na=False,
                                 chunksize=SUMMARY_CHUNK_ROWS):
            frame = frame.fillna('')
            for row in frame.itertuples(index=False, name=None):
                summary_row(session, list(row))
    else:
        import csv as _csv
        for row in _csv.reader(lines, delimiter=session.delimiter):
            if not row:
                continue
            summary_row(session, row)


def summary_row(session, row):
    session.rows += 1
    if session.rows > SUMMARY_MAX_ROWS:
        raise ValueError('摘要行数超过服务端 200 万行上限')
    session.cols = max(session.cols, len(row))
    if len(session.preview) < 50:
        session.preview.append(row)


class CsvSummarySession:
    def __init__(self, delimiter):
        import uuid
        self.id = uuid.uuid4().hex
        self.delimiter = delimiter or ','
        if len(self.delimiter) != 1:
            raise ValueError('CSV 分隔符必须是单字符')
        self.rows = 0
        self.cols = 0
        self.preview = []
        self.bytes = 0
        self.chunks = 0
        self.tail = ''
        self.at = time.time()

    def feed(self, text):
        if not text:
            return
        self.chunks += 1
        self.bytes += len(text.encode('utf-8'))
        if self.bytes > SUMMARY_MAX_BYTES:
            raise ValueError('摘要文件超过服务端 512MB 上限')
        buf = self.tail + text
        records, self.tail = _summary_records(buf, self.delimiter)
        summary_text_rows(self, records)

    def finish(self):
        if self.tail:
            summary_text_rows(self, [self.tail])
            self.tail = ''
        return {'ok': True, 'rows': self.rows, 'cols': self.cols, 'totalRows': self.rows,
                'preview': self.preview, 'encoding': 'utf-8', 'delimiter': self.delimiter,
                'chunks': self.chunks, 'bytes': self.bytes}


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "WpsCloneBackend/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        # BaseHTTPRequestHandler 的兜底消息走调试级，避免刷屏
        log.debug("HTTP %s", fmt % args)

    def log_request(self, code='-', size='-'):
        # 每个响应记一条访问日志：客户端 · 方法 · 路径 · 状态码
        try:
            log.info("%s %s %s → %s", self.client_address[0], self.command, self.path, code)
        except Exception:  # pragma: no cover
            pass

    def log_error(self, fmt, *args):
        log.warning("HTTP %s", fmt % args)

    def _origin_ok(self):
        # 放行：无 Origin（本机非浏览器调用，如 CLI / 测试脚本）；
        #       127.0.0.1 / localhost / ::1 回环页面；
        #       Origin: null **仅在 --allow-null-origin 显式开启时**放行（见模块级注释）。
        org = self.headers.get("Origin")
        if not org:
            return True
        if org in ("file://", "file:"):
            if ALLOW_FILE_ORIGIN:
                return True
            log.warning("已拒绝 Origin: %s 请求（路径=%s）。若你确实在用 file:// 直接打开界面，"
                        " 需要以 --allow-file-origin 启动本服务（注意：不是 --allow-null-origin，"
                        " 实测 file:// 页面发的是 Origin: file:// 而非 null）", org, self.path)
            return False
        if org in ("file://", "file:"):
            msg = ("请求来源为 Origin: file://，默认已拒绝。若你是用 file:// 直接打开 index.html，"
                   "请改用 --allow-file-origin 启动本服务（不是 --allow-null-origin）。")
            self._json({"ok": False, "error": msg, "hint": "--allow-file-origin"}, 403)
            return
        if org == "null":
            if ALLOW_NULL_ORIGIN:
                return True
            log.warning("已拒绝 Origin: null 请求（路径=%s）。若你确实在用 file:// 直接打开界面，"
                        " 需要以 --allow-null-origin 启动本服务；否则该请求很可能来自网页里的 sandbox iframe。", self.path)
            return False
        return bool(re.match(r"^https?://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$", org))

    def _reject_origin(self):
        org = self.headers.get("Origin")
        log.warning("已拒绝跨站请求：Origin=%s 路径=%s", org, self.path)
        # Origin: null 有两种来源，用户无法自行区分，所以响应里必须给出**可操作**的指引：
        #   · 合法：用 file:// 直接打开 index.html（本项目支持这种用法）；
        #   · 非法：网页里的 sandbox iframe / data: 页面（正是默认要拦的）。
        # 只回一句「校验未通过」会让 file:// 用户以为功能坏了、无从下手。
        if org == "null":
            msg = ("请求来源为 Origin: null，默认已拒绝。若你是用 file:// 直接打开 index.html，"
                   "请改用 --allow-null-origin 启动本服务；否则这很可能来自网页里的 sandbox iframe。")
            self._json({"ok": False, "error": msg, "hint": "--allow-null-origin"}, 403)
            return
        self._json({"ok": False, "error": "跨站请求已被拒绝：仅允许本机页面访问（Origin 校验未通过）"}, 403)

    def _cors(self):
        org = self.headers.get("Origin")
        if org and self._origin_ok():
            self.send_header("Access-Control-Allow-Origin", org)
            self.send_header("Vary", "Origin")
        elif not org:
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def _html(self, html):
        data = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def _body(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if n > MAX_BODY:
            log.warning("请求体过大已拒绝：%d 字节（上限 %d）", n, MAX_BODY)
            self._json({"ok": False, "error": "请求体过大：单次上限 16 MB"}, 413)
            return None
        raw = self.rfile.read(n) if n > 0 else b""
        if not raw:
            return {}
        try:
            obj = json.loads(raw.decode("utf-8"))
            return obj if isinstance(obj, dict) else {}
        except Exception:
            return {}

    def do_OPTIONS(self):
        if not self._origin_ok():
            self._reject_origin()
            return
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if not self._origin_ok():
            self._reject_origin()
            return
        path = urlparse(self.path).path
        if path == "/api/health":
            self._json({
                "ok": True, "service": SERVICE, "version": VERSION,
                "python": sys.version.split()[0],
                "pandas": pd is not None,
                "pandas_version": getattr(pd, "__version__", "") if pd is not None else "",
                "features": ["stats", "pivot", "sort", "dedup", "csv", "describe", "summary", "db", "log"],
                "db_kinds": [k for k in DB_KINDS],
                "log": {"file": LOG_FILE, "level": LOG_LEVEL, "buffer": len(LOG_BUF)},
            })
        elif path == "/api/logs":
            n = _log_lines_arg(self.path)
            self._json({"ok": True, "file": LOG_FILE, "level": LOG_LEVEL,
                        "total": len(LOG_BUF), "lines": _log_tail(n)})
        elif path == "/api/db/types":
            self._json({"ok": True, "kinds": db_drivers_info(), "install": DB_INSTALL})
        elif path in ("/", "/index.html"):
            self._html(INDEX_HTML)
        else:
            self._json({"ok": False, "error": "未知路径 " + path}, 404)

    def do_POST(self):
        if not self._origin_ok():
            self._reject_origin()
            return
        t0 = time.time()
        path = urlparse(self.path).path
        p = self._body()
        if p is None:
            return
        try:
            if path == "/api/csv/summary":
                phase = str(p.get('phase', 'start'))
                now = time.time()
                for sid, sess in list(SUMMARY_SESSIONS.items()):
                    if now - sess.at > 600:
                        del SUMMARY_SESSIONS[sid]
                if phase == 'start':
                    if len(SUMMARY_SESSIONS) >= 32:
                        oldest = min(SUMMARY_SESSIONS, key=lambda x: SUMMARY_SESSIONS[x].at)
                        del SUMMARY_SESSIONS[oldest]
                    sess = CsvSummarySession(str(p.get('delimiter') or ','))
                    sess.feed(str(p.get('text') or ''))
                    SUMMARY_SESSIONS[sess.id] = sess
                    self._json({'ok': True, 'id': sess.id, 'chunks': sess.chunks})
                elif phase == 'append':
                    sess = SUMMARY_SESSIONS.get(str(p.get('id') or ''))
                    if not sess:
                        self._json({'ok': False, 'error': '摘要会话不存在或已过期'}, 404)
                    else:
                        sess.feed(str(p.get('text') or ''))
                        sess.at = now
                        self._json({'ok': True, 'id': sess.id, 'chunks': sess.chunks})
                elif phase == 'finish':
                    sess = SUMMARY_SESSIONS.pop(str(p.get('id') or ''), None)
                    if not sess:
                        self._json({'ok': False, 'error': '摘要会话不存在或已过期'}, 404)
                    else:
                        self._json(sess.finish())
                elif phase == 'cancel':
                    SUMMARY_SESSIONS.pop(str(p.get('id') or ''), None)
                    self._json({'ok': True})
                else:
                    self._json({'ok': False, 'error': '未知摘要阶段'}, 400)
            elif path == "/api/stats":
                self._json({"ok": True, "stats": calc_stats(p.get("values") or [])})
            elif path == "/api/pivot":
                self._json({"ok": True, **calc_pivot(p.get("rows") or [], int(p.get("keyCol", 0)),
                                                     p.get("valCol", -1), str(p.get("agg", "sum")))})
            elif path == "/api/sort":
                self._json({"ok": True, **calc_sort(p.get("rows") or [], int(p.get("col", 0)),
                                                    bool(p.get("desc", False)), bool(p.get("numeric", True)))})
            elif path == "/api/dedup":
                self._json({"ok": True, **calc_dedup(p.get("rows") or [], p.get("cols"))})
            elif path == "/api/csv/parse":
                self._json({"ok": True, **calc_csv_parse(p.get("text"), str(p.get("delimiter", ",")))})
            elif path == "/api/csv/build":
                self._json({"ok": True, **calc_csv_build(p.get("rows") or [], str(p.get("delimiter", ",")))})
            elif path == "/api/describe":
                self._json({"ok": True, **calc_describe(p.get("rows") or [], bool(p.get("header", True)))})
            elif path == "/api/db/test":
                self._json({"ok": True, **db_test(p)})
            elif path == "/api/db/tables":
                self._json({"ok": True, **db_tables(p)})
            elif path == "/api/db/query":
                self._json({"ok": True, **db_query(p)})
            else:
                self._json({"ok": False, "error": "未知接口 " + path}, 404)
        except Exception as e:  # 任何计算异常都返回可读错误，不让服务崩掉
            log.exception("接口 %s 处理失败", path)
            self._json({"ok": False, "error": "%s: %s" % (type(e).__name__, e)}, 400)
        finally:
            log.debug("POST %s 用时 %d ms", path, int((time.time() - t0) * 1000))


def main(argv=None):
    ap = argparse.ArgumentParser(description="ReScrub-light · 本地数据增强服务")
    ap.add_argument("--host", default="127.0.0.1", help="监听地址，默认 127.0.0.1（仅本机）")
    ap.add_argument("--port", type=int, default=8765, help="监听端口，默认 8765")
    ap.add_argument("--log-level", default="INFO",
                    help="日志级别：DEBUG / INFO / WARNING / ERROR，默认 INFO")
    ap.add_argument("--log-file", default=os.path.join(LOG_DIR, "server.log"),
                    help="日志文件路径，默认 server/logs/server.log")
    ap.add_argument("--no-log-file", action="store_true", help="只输出到控制台，不写日志文件")
    ap.add_argument("--allow-file-origin", action="store_true",
                    help="放行 Origin: file://（用 file:// 直接打开界面时需要）。默认拒绝。"
                         " 实测 file:// 页面发出的 Origin 就是字符串 file://，不是 null")
    ap.add_argument("--allow-null-origin", action="store_true",
                    help="放行 Origin: null（file:// 直接打开界面时需要）。默认拒绝："
                         " 浏览器对 sandbox iframe / data: 也发该值，放行等于允许任意网页驱动本机接口")
    args = ap.parse_args(argv)

    setup_logging(args.log_level, None if args.no_log_file else args.log_file)
    global ALLOW_FILE_ORIGIN, ALLOW_NULL_ORIGIN
    ALLOW_FILE_ORIGIN = bool(args.allow_file_origin)
    if ALLOW_FILE_ORIGIN:
        log.warning("已按 --allow-file-origin 放行 Origin: file://：本机任意 HTML 文件都能调用本接口。"
                    " 仅在用 file:// 直接打开界面时才需要")
    ALLOW_NULL_ORIGIN = bool(args.allow_null_origin)
    if ALLOW_NULL_ORIGIN:
        log.warning("已按 --allow-null-origin 放行 Origin: null：任意网页都能借 sandbox iframe 调用本机接口。"
                    " 仅在用 file:// 直接打开界面时才需要这样启动")
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        log.warning("监听地址 %s 不是本机回环地址：服务将对局域网 / 外部开放，"
                    "如非必要请改用 --host 127.0.0.1 仅在本机使用", args.host)
    try:
        srv = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as e:
        log.error("无法监听 %s:%d（%s）；若端口被占用可改用 --port 指定其它端口", args.host, args.port, e)
        return 2
    log.info("=" * 62)
    log.info("ReScrub-light · 本地数据增强服务已启动")
    log.info("  接口地址 : http://%s:%d", args.host, args.port)
    log.info("  健康检查 : http://%s:%d/api/health", args.host, args.port)
    log.info("  日志文件 : %s", LOG_FILE or "（未启用，仅控制台）")
    log.info("  日志级别 : %s", LOG_LEVEL)
    log.info("  Python   : %s", sys.version.split()[0])
    log.info("  pandas   : %s", "可用（统计/透视将由 pandas 计算）" if pd is not None else "未安装（使用标准库实现，功能一致）")
    log.info("  停止服务 : 在本终端按 Ctrl+C")
    log.info("=" * 62)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log.info("服务已停止。")
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    main()
