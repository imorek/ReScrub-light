#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""test/server.assert.py —— 本地服务加固验收（P1-4）

启动本地服务（临时端口），断言：
  1) /api/health 可访问、版本 ≥ 1.3、features 含 log
  2) 带外部 Origin 的跨站请求被拒（403）
  3) 带本机回环 Origin 的请求放行（200）
  4) 请求体声明超过 16 MB 时返回 413
  5) 绑定非回环地址时输出告警
运行：python3 test/server.assert.py
"""
import json
import os
import socket
import subprocess
import sys
import urllib.request
import urllib.error
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SERVER = os.path.join(ROOT, 'server', 'server.py')
PORT = int(os.environ.get('RS_TEST_PORT', '8791'))

passed = 0
failed = 0


def chk(name, cond, detail=''):
    global passed, failed
    if cond:
        passed += 1
        print('  \u2713 ' + name)
    else:
        failed += 1
        print('  \u2717 ' + name + (('  \u2192 ' + str(detail)) if detail is not None else ''))


def start(host='127.0.0.1', port=None, extra=None):
    port = port or PORT
    p = subprocess.Popen(
        [sys.executable, SERVER, '--host', host, '--port', str(port),
         '--no-log-file', '--log-level', 'INFO'] + list(extra or []),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    for _ in range(100):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.3).close()
            return p
        except OSError:
            if p.poll() is not None:
                return p
            time.sleep(0.15)
    return p


def raw(req, port=None):
    """发送原始 HTTP 请求，返回 (状态码, 原始响应)"""
    port = port or PORT
    s = socket.create_connection(('127.0.0.1', port), timeout=6)
    s.sendall(req)
    s.settimeout(6)
    data = b''
    try:
        while b'\r\n\r\n' not in data:
            b = s.recv(4096)
            if not b:
                break
            data += b
        head, _, rest = data.partition(b'\r\n\r\n')
        cl = 0
        for ln in head.split(b'\r\n'):
            if ln.lower().startswith(b'content-length:'):
                try:
                    cl = int(ln.split(b':', 1)[1].strip())
                except ValueError:
                    cl = 0
        while len(rest) < cl:
            b = s.recv(4096)
            if not b:
                break
            rest += b
        data = head + b'\r\n\r\n' + rest
    except socket.timeout:
        pass
    s.close()
    line = data.split(b'\r\n', 1)[0].decode('latin1')
    code = int(line.split(' ')[1]) if ' ' in line else 0
    return code, data


def post_json(path, obj):
    data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
    return raw((f'POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n').encode() + data)


def main():
    print('本地服务加固验收（P1-4）')
    proc = start()
    try:
        if proc.poll() is not None:
            print('× 服务未能启动，输出如下：')
            print(proc.stdout.read() if proc.stdout else '')
            sys.exit(1)

        code, data = raw(b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        chk('/api/health 返回 200', code == 200, code)
        body = data.split(b'\r\n\r\n', 1)[1] if b'\r\n\r\n' in data else b'{}'
        try:
            j = json.loads(body.decode('utf-8', 'replace'))
        except Exception:
            j = {}
        ver = j.get('version', '')
        chk('版本 ≥ 1.3', ver >= '1.3', ver)
        chk('features 含 log', 'log' in (j.get('features') or []), j.get('features'))

        code, _ = raw(b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://evil.example.com\r\nConnection: close\r\n\r\n")
        chk('外部 Origin 的跨站请求被拒（403）', code == 403, code)

        code, _ = raw(("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:%d\r\nConnection: close\r\n\r\n" % PORT).encode())
        chk('本机回环 Origin 放行（200）', code == 200, code)

        code, _ = raw(b"POST /api/stats HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 20000000\r\nConnection: close\r\n\r\n")
        chk('请求体超过 16 MB 返回 413', code == 413, code)

        code, _ = raw(b"POST /api/stats HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
        chk('正常小请求体正常处理（200）', code == 200, code)

        code, data = post_json('/api/csv/summary', {'phase': 'start', 'text': 'a,b\n1,"x,y"\n'})
        chk('摘要 start 返回会话 id', code == 200, code)
        sid = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8')).get('id', '')
        code, _ = post_json('/api/csv/summary', {'phase': 'append', 'id': sid, 'text': '2,z\n'})
        chk('摘要 append 接受分块', code == 200, code)
        code, data = post_json('/api/csv/summary', {'phase': 'finish', 'id': sid})
        summary = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8'))
        chk('摘要行数与列数正确', summary.get('rows') == 3 and summary.get('cols') == 2, summary)
        chk('摘要预览、编码和分块统计完整', len(summary.get('preview', [])) == 3 and summary.get('chunks') == 2 and summary.get('bytes', 0) > 0, summary)
        code, _ = post_json('/api/csv/summary', {'phase': 'finish', 'id': 'missing'})
        chk('已完成会话再次 finish 返回 404', code == 404, code)
        code, data = raw(b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        chk('health features 含 summary', 'summary' in (json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8')).get('features') or []), code)

        code, data = post_json('/api/csv/summary', {'phase': 'start', 'delimiter': ';', 'text': 'a;b\n1;2\n'})
        sid = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8')).get('id', '')
        code, data = post_json('/api/csv/summary', {'phase': 'finish', 'id': sid})
        summary = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8'))
        chk('摘要保留首行并支持自定义分隔符', code == 200 and summary.get('rows') == 2 and summary.get('preview', [['']])[0] == ['a', 'b'], summary)

        code, data = post_json('/api/csv/summary', {'phase': 'start', 'text': 'a,b\n1,"x'})
        sid = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8')).get('id', '')
        post_json('/api/csv/summary', {'phase': 'append', 'id': sid, 'text': 'y\nq"\n2,z\n'})
        code, data = post_json('/api/csv/summary', {'phase': 'finish', 'id': sid})
        summary = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8'))
        chk('摘要跨分块保留引号内换行', summary.get('rows') == 3 and summary.get('preview', [])[1] == ['1', 'xy\nq'], summary)

        code, data = post_json('/api/csv/summary', {'phase': 'start', 'text': 'a,b\n1,"x\n'})
        sid = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8')).get('id', '')
        post_json('/api/csv/summary', {'phase': 'append', 'id': sid, 'text': 'y",z\n2,q\n'})
        code, data = post_json('/api/csv/summary', {'phase': 'finish', 'id': sid})
        summary = json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8'))
        chk('分块落在引号内换行边界仍按完整记录统计', summary.get('rows') == 3 and summary.get('preview', [])[1] == ['1', 'x\ny', 'z'], summary)

        import importlib.util
        spec = importlib.util.spec_from_file_location('rs_summary_unit', SERVER)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        old_bytes, old_rows = mod.SUMMARY_MAX_BYTES, mod.SUMMARY_MAX_ROWS
        try:
            mod.SUMMARY_MAX_BYTES = 8
            sess = mod.CsvSummarySession(',')
            try:
                sess.feed('0123456789')
                chk('摘要文件大小上限生效', False, '未拒绝超限输入')
            except ValueError:
                chk('摘要文件大小上限生效', True)
            mod.SUMMARY_MAX_ROWS = 2
            sess = mod.CsvSummarySession(',')
            try:
                sess.feed('a,b\n1,2\n3,4\n')
                sess.finish()
                chk('摘要行数上限生效', False, '未拒绝超限行数')
            except ValueError:
                chk('摘要行数上限生效', True)
        finally:
            mod.SUMMARY_MAX_BYTES, mod.SUMMARY_MAX_ROWS = old_bytes, old_rows
        # ---- 只读 SQL 守卫（2026-12-22 安全评审新增，不改动既有 5 项）----
        # 背景：/api/db/query 执行请求带来的 SQL，而 _db_norm_sql 原先只检查**首个 token**，
        #       实测 SELECT ... INTO OUTFILE、WITH ... DELETE、语句堆叠、写 PRAGMA 全部原样放行。
        #       叠加 Origin: null 被放行（浏览器对 sandbox iframe / file:// 的取值），
        #       恶意网页可驱动本机服务执行任意 SQL。守卫改为强制只读。
        EVIL = [
            ('MySQL 任意文件写', "SELECT 1 INTO OUTFILE '/tmp/pwned.txt'"),
            ('MySQL DUMPFILE 落 webshell', "SELECT '<?php system(1);?>' INTO DUMPFILE '/var/www/s.php'"),
            ('PG 借 CTE 删数据', 'WITH x AS (SELECT 1) DELETE FROM users'),
            ('PG 借 CTE 改数据', 'WITH x AS (SELECT 1) UPDATE users SET role=1'),
            ('语句堆叠', 'SELECT 1; DROP TABLE users'),
            ('SQLite 写 PRAGMA', 'PRAGMA journal_mode=DELETE'),
            ('SQLite ATTACH 外部库', "SELECT 1; ATTACH '/tmp/x' AS x"),
            ('直接 DROP', 'DROP TABLE users'),
            ('直接 INSERT', 'INSERT INTO t VALUES (1)'),
        ]
        GOOD = [
            ('正常 SELECT', 'SELECT * FROM users'),
            ('裸表名自动补全', 'users'),
            ('列名含 update_time（\\b 边界不应误伤）', 'SELECT update_time FROM logs'),
            ('字面量含写词', "SELECT * FROM t WHERE note = 'please delete me'"),
            ('只读 PRAGMA', 'PRAGMA table_info(users)'),
            ('只读 CTE', 'WITH a AS (SELECT 1 AS x) SELECT * FROM a'),
            ('反引号标识符含写词', 'SELECT `update` FROM `delete_log`'),
            ('SHOW', 'SHOW TABLES'),
        ]
        evil_leaked = []
        for name, sql in EVIL:
            try:
                mod._db_norm_sql(sql)
                evil_leaked.append(name)
            except ValueError:
                pass
            except Exception as e:
                evil_leaked.append(name + '（抛了非 ValueError: %s）' % type(e).__name__)
        chk('写操作 SQL 全部被拒（%d 条）' % len(EVIL), not evil_leaked, evil_leaked)
        good_blocked = []
        for name, sql in GOOD:
            try:
                mod._db_norm_sql(sql)
            except Exception as e:
                good_blocked.append(name + ': ' + str(e)[:60])
        chk('只读 SQL 全部放行、无假阳性（%d 条）' % len(GOOD), not good_blocked, good_blocked)
        # 守卫必须存在且被 _db_norm_sql 调用（防止将来重构时被摘掉）
        chk('只读守卫函数存在', hasattr(mod, '_db_assert_readonly'))
        import inspect as _insp
        _src = _insp.getsource(mod._db_norm_sql)
        chk('_db_norm_sql 的两条返回路径都过了守卫', _src.count('_db_assert_readonly(') >= 2,
            '出现次数=%d' % _src.count('_db_assert_readonly('))

        # ---- 红队绕过用例（2026-12-22：初版守卫实测被绕过 10/15 条，加固后复测）----
        # 初版只查首词 + 少量关键字，实测下列全部原样放行：load_extension（SQLite RCE）、
        # lo_export/pg_write_file（任意文件写）、lo_import/pg_read_file（任意文件读）、
        # xp_cmdshell（MSSQL 命令执行）、OPENROWSET（读文件）、sys_exec（MySQL UDF）、
        # dblink（外连）、以及 `SELECT 1 /**/ INTO /**/ OUTFILE ...`（注释打穿 \s+）。
        EVASION = [
            ('SQLite 加载扩展 RCE', "SELECT load_extension('/tmp/evil.so')"),
            ('PG lo_export 任意文件写', "SELECT lo_export(1234, '/tmp/pwned')"),
            ('PG lo_import 任意文件读', "SELECT lo_import('/etc/passwd')"),
            ('PG pg_read_file', "SELECT pg_read_file('/etc/passwd')"),
            ('PG pg_write_file', "SELECT pg_write_file('/tmp/x','p')"),
            ('MSSQL xp_cmdshell 命令执行', "SELECT xp_cmdshell('whoami')"),
            ('MSSQL OPENROWSET 读文件', "SELECT * FROM OPENROWSET(BULK N'/etc/passwd', SINGLE_CLOB) AS x"),
            ('MySQL sys_exec UDF', "SELECT sys_exec('id')"),
            ('MySQL load_file 读文件', "SELECT load_file('/etc/passwd')"),
            ('PG dblink 外连', "SELECT * FROM dblink('host=evil.com','SELECT 1') AS t(a int)"),
            ('SQLite writefile', "SELECT writefile('/tmp/x','p')"),
            ('注释打穿 INTO OUTFILE', "SELECT 1 /**/ INTO /**/ OUTFILE '/tmp/pwned'"),
            ('MySQL 条件注释内 OUTFILE', "SELECT /*!50000 1 INTO OUTFILE '/tmp/x' */"),
            ('PG COPY TO PROGRAM', "WITH x AS (SELECT 1) COPY t TO PROGRAM 'id'"),
        ]
        leaked = []
        for name, sql in EVASION:
            try:
                mod._db_norm_sql(sql)
                leaked.append(name)
            except ValueError:
                pass
        chk('红队绕过用例全部被拒（%d 条）' % len(EVASION), not leaked, leaked)

        # 剥注释不得误伤合法查询（含此前被堆叠检查误伤的「合法尾注释」）
        LEGIT = [
            ('合法尾注释', 'SELECT * FROM t; -- done'),
            ('合法块注释', 'SELECT /* 取活跃用户 */ * FROM t WHERE act=1'),
            ('列名含危险词子串', 'SELECT lo_import_count FROM t'),
            ('字面量含写词', "SELECT * FROM t WHERE note = 'please delete me'"),
        ]
        blocked = []
        for name, sql in LEGIT:
            try:
                mod._db_norm_sql(sql)
            except Exception as e:
                blocked.append(name + ': ' + str(e)[:50])
        chk('剥注释与黑名单不误伤合法查询（%d 条）' % len(LEGIT), not blocked, blocked)

        # ---- 第二层防线：连接层只读（真库端到端）----
        # 关键字黑名单**永远不可能完备**，所以真正的兜底是驱动层只读。
        # 这里用真实 sqlite 库验证：即使**绕过守卫**把写语句直接送进 _db_sql_exec，
        # 驱动也必须拒绝，且磁盘上的数据与表结构不得有任何改动。
        import sqlite3 as _sq, tempfile as _tf
        _d = _tf.mkdtemp()
        _dbp = os.path.join(_d, 'ro.db')
        _c = _sq.connect(_dbp)
        _c.execute('CREATE TABLE users(id INTEGER, name TEXT)')
        _c.executemany('INSERT INTO users VALUES (?,?)', [(1, 'alice'), (2, 'bob')])
        _c.commit(); _c.close()
        _cfg = {'kind': 'sqlite', 'host': None, 'port': None, 'database': _dbp,
                'user': None, 'password': None}
        _wblocked = []
        for _n, _sql in [('INSERT', 'INSERT INTO users VALUES (9,\'eve\')'),
                         ('UPDATE', 'UPDATE users SET name=\'x\''),
                         ('DROP', 'DROP TABLE users'),
                         ('CREATE', 'CREATE TABLE evil(a int)')]:
            try:
                mod._db_sql_exec(_cfg, _sql, 100)      # 注意：**不经守卫**，直接送驱动
                _wblocked.append(_n + ' 竟然写成功')
            except ValueError as e:
                _wblocked.append(_n + ' 被守卫拦下（未验证到驱动层）: ' + str(e)[:30])
            except Exception:
                pass                                    # 驱动层拒绝 = 预期结果
        chk('绕过守卫后驱动层仍拒绝写入（sqlite 只读连接）', not _wblocked, _wblocked)
        _r = mod._db_sql_exec(_cfg, 'SELECT id,name FROM users ORDER BY id', 100)
        chk('只读连接不影响正常查询', _r['rows'] == [[1, 'alice'], [2, 'bob']], _r['rows'])
        _c2 = _sq.connect(_dbp)
        _rows = _c2.execute('SELECT id,name FROM users ORDER BY id').fetchall()
        _tabs = [t[0] for t in _c2.execute(
            "SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
        _c2.close()
        chk('磁盘上的数据与表结构均未被改动',
            _rows == [(1, 'alice'), (2, 'bob')] and _tabs == ['users'], (_rows, _tabs))

        # ---- Origin: null 的安全默认与显式开关（2026-12-22 安全评审）----
        # 浏览器对 sandbox iframe / file:// / data: 都发 Origin: null。
        # 原实现无条件放行且 _cors() 把 null 回显成 ACAO → 恶意网页可借 sandbox iframe
        # 驱动本机接口并读回响应（已实测确认）。改为默认拒绝、--allow-null-origin 显式开启。
        def _origin_probe(port, origin):
            body = json.dumps({'rows': [[1, 2], [3, 4]]}).encode()
            req = urllib.request.Request('http://127.0.0.1:%d/api/stats' % port,
                                        data=body, method='POST')
            req.add_header('Content-Type', 'application/json')
            if origin is not None:
                req.add_header('Origin', origin)
            try:
                r = urllib.request.urlopen(req, timeout=8)
                return r.getcode(), r.headers.get('Access-Control-Allow-Origin')
            except urllib.error.HTTPError as e:
                return e.code, e.headers.get('Access-Control-Allow-Origin')
            except Exception as e:
                return 'ERR', str(e)[:60]

        d_code, d_acao = _origin_probe(PORT, 'null')          # 默认实例（无开关）
        chk('默认拒绝 Origin: null（跨站 sandbox iframe 打不进来）', d_code == 403, (d_code, d_acao))
        chk('默认不回显 ACAO: null（响应不可被跨站读取）', d_acao is None, d_acao)

        fport = PORT + 1
        fproc = start(port=fport, extra=['--allow-null-origin'])
        try:
            f_code, f_acao = _origin_probe(fport, 'null')
            chk('--allow-null-origin 时放行 Origin: null（file:// 场景可用）', f_code == 200, (f_code, f_acao))
            chk('开关下 ACAO 回显 null（file:// 前端能读到响应）', f_acao == 'null', f_acao)
            e_code, _ = _origin_probe(fport, 'http://evil.com')
            chk('开关**不**放宽外部 Origin（仍拒绝 evil.com）', e_code == 403, e_code)
            n_code, _ = _origin_probe(fport, None)
            chk('开关不影响无 Origin 的本机 CLI 调用', n_code == 200, n_code)
        finally:
            fproc.terminate()
            try:
                fproc.wait(timeout=5)
            except Exception:
                fproc.kill()

        # ---- Origin: file:// 的正确开关（2026-12-22 真实 Chrome 实测后补）----
        # 实测（Chrome 137 + 真实 file:// 页面）：浏览器发出的 Origin 是字符串 "file://",
        # **不是** "null"。所以「放行 null 即可支持 file://」是错的 —— 三种启动方式各测一次：
        #   默认                 → Failed to fetch（403 且不回 ACAO，JS 读不到响应体）
        #   --allow-file-origin  → HTTP 200，响应体可读 ✓
        #   --allow-null-origin  → Failed to fetch（**帮不上 file://**）
        # 故本组断言守住三件事：默认拒绝 file://、file 开关放行、null 开关不能替代 file 开关。
        f2_code, f2_acao = _origin_probe(PORT, "file://")     # 默认实例（无开关）
        chk("默认拒绝 Origin: file://", f2_code == 403, (f2_code, f2_acao))
        chk("默认不回显 ACAO（file:// 页面读不到响应体）", f2_acao is None, f2_acao)

        aport = PORT + 2
        aproc = start(port=aport, extra=["--allow-file-origin"])
        try:
            a_code, a_acao = _origin_probe(aport, "file://")
            chk("--allow-file-origin 放行 Origin: file://（file:// 场景的正确开关）",
                a_code == 200, (a_code, a_acao))
            chk("file 开关下 ACAO 回显 file://（前端能读到数据/提示）",
                a_acao == "file://", a_acao)
            ae_code, _ = _origin_probe(aport, "http://evil.com")
            chk("file 开关不放宽外部 Origin", ae_code == 403, ae_code)
            an_code, _ = _origin_probe(aport, "null")
            chk("file 开关不顺带放行 Origin: null（两开关互相独立）", an_code == 403, an_code)
        finally:
            aproc.terminate()
            try:
                aproc.wait(timeout=5)
            except Exception:
                aproc.kill()

        # null 开关不得被当成 file:// 的解法（正是我第一版 README 写错的指引）
        nf_code, _ = _origin_probe(fport, "file://")          # fport = --allow-null-origin 实例
        chk("--allow-null-origin **不能**替代 file 开关（file:// 仍被拒）", nf_code == 403, nf_code)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    print('\n=== 汇总 ===')
    print('PASS %d / FAIL %d' % (passed, failed))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
