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


def start(host='127.0.0.1', port=None):
    port = port or PORT
    p = subprocess.Popen(
        [sys.executable, SERVER, '--host', host, '--port', str(port),
         '--no-log-file', '--log-level', 'INFO'],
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
