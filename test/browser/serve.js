/* 极简静态文件服务器（给 headless Firefox 一个 http:// 源，file:// 下 IndexedDB 不可用） */
const http = require('http'), fs = require('fs'), path = require('path'), url = require('url');
const ROOT = process.argv[2] || process.cwd();
const PORT = Number(process.argv[3] || 0);   // 0 = 随机空闲端口
const PORTFILE = process.argv[4] || '';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const srv = http.createServer((req, res) => {
  const p = decodeURIComponent(url.parse(req.url).pathname);
  const f = path.join(ROOT, p === '/' ? '/index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end('no'); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
});
srv.listen(PORT, '127.0.0.1', function () {
  const p = srv.address().port;
  console.log('READY ' + p);
  if (PORTFILE) { try { require('fs').writeFileSync(PORTFILE, String(p)); } catch (e) {} }
});
