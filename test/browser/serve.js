/* 极简静态文件服务器 + 结果回收（给 headless 浏览器一个 http:// 源）。
 * S6.39：Firefox 侧走 Marionette 取返回值；Chrome 侧没有 Marionette，
 *        改为页面 POST 回来 —— 这里统一收 POST 并落盘到 RESULT_DIR。 */
const http = require('http'), fs = require('fs'), path = require('path'), url = require('url');
const ROOT = process.argv[2] || process.cwd();
const PORT = Number(process.argv[3] || 8899);   // 0 = 随机空闲端口
const PORTFILE = process.argv[4] || '';
const RESULT_DIR = process.env.RESULT_DIR || '/tmp';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

const srv = http.createServer(function (req, res) {
  const pathname = decodeURIComponent(url.parse(req.url).pathname);

  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }

  if (req.method === 'POST') {
    let body = '';
    req.on('data', function (d) { body += d; });
    req.on('end', function () {
      const key = pathname.replace(/^\/+/, '') || 'result';
      const safe = key.replace(/[^a-zA-Z0-9_-]/g, '_');
      try { fs.writeFileSync(path.join(RESULT_DIR, safe + '.txt'), body); } catch (e) { }
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain' }, CORS));
      res.end('ok');
      console.log('GOT ' + safe + ' ' + body.length + ' bytes');
    });
    return;
  }

  /* S6.39：/chrome-run —— 把探针脚本注入**真实的 index.html**。
     不能另写一个极简页面：那样没有应用的 DOM 容器，bootstrap 初始化会提前失败，
     sheets 为空 → layout() 崩在 CS() undefined 上，测出来的错误是**脚手架伪影**而不是应用缺陷。 */
  if (pathname === '/chrome-run') {
    fs.readFile(path.join(ROOT, 'index.html'), function (err, data) {
      if (err) { res.writeHead(404); return res.end('404'); }
      let html = String(data);
      const inject = '<script src="/test/browser/chrome-runner.js"><\/script>';
      if (html.indexOf('</body>') >= 0) html = html.replace('</body>', inject + '</body>');
      else html += inject;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    return;
  }
  const f = path.join(ROOT, pathname === '/' ? '/index.html' : pathname);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end('no'); }
  fs.readFile(f, function (err, data) {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
});

srv.listen(PORT, '127.0.0.1', function () {
  const p = srv.address().port;
  console.log('READY ' + p);
  if (PORTFILE) { try { fs.writeFileSync(PORTFILE, String(p)); } catch (e) { } }
});
