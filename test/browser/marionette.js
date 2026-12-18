/* 极简 Marionette 客户端：连 127.0.0.1:2828，走 WebDriver:NewSession / Navigate / ExecuteScript。 */
'use strict';
const net = require('net');
function connect(port = 2828) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    let buf = Buffer.alloc(0);
    const waiters = [];
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const i = buf.indexOf(0x3a);
        if (i < 0) return;
        const len = parseInt(buf.slice(0, i).toString('ascii'), 10);
        if (!isFinite(len)) return;
        if (buf.length < i + 1 + len) return;
        const body = buf.slice(i + 1, i + 1 + len).toString('utf8');
        buf = buf.slice(i + 1 + len);
        let msg; try { msg = JSON.parse(body); } catch (e) { continue; }
        /* 只有「响应包」才配 waiter；握手包（普通对象）不能消耗掉等待中的请求 */
        if (!Array.isArray(msg)) continue;
        const w = waiters.shift();
        if (w) w(msg);
      }
    });
    sock.on('error', reject);
    function send(cmd, params) {
      return new Promise((res, rej) => {
        const id = send._id = (send._id || 0) + 1;
        waiters.push(m => {
          if (m[1] !== id) { /* 理论上不会错位 */ }
          if (m[2]) rej(new Error(JSON.stringify(m[2]))); else res(m[3]);
        });
        const payload = JSON.stringify([0, id, cmd, params || {}]);
        sock.write(Buffer.byteLength(payload, 'utf8') + ':' + payload, 'utf8');
      });
    }
    sock.once('connect', () => resolve({ sock, send }));
  });
}
async function main() {
  const url = process.argv[2];
  const script = process.argv[3];
  const waitMs = Number(process.argv[4] || 8000);
  const c = await connect(Number(process.argv[5] || 2828));
  await c.send('WebDriver:NewSession', { capabilities: {} });
  await c.send('WebDriver:Navigate', { url });
  /* 等页面里的探针跑完（页面用 document.title 汇报） */
  const deadline = Date.now() + waitMs;
  let title = '';
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 400));
    const r = await c.send('WebDriver:ExecuteScript', { script: 'return document.title;', args: [], sandbox: null });
    title = (r && r.value) || '';
    if (/探针完成/.test(title)) break;
  }
  const out = await c.send('WebDriver:ExecuteScript', {
    script: script || 'return document.body.innerText;', args: [], sandbox: null
  });
  console.log(JSON.stringify({ title, output: out && out.value !== undefined ? out.value : out }));
  c.sock.end();
  process.exit(0);
}
main().catch(e => { console.error('MARIONETTE_ERR: ' + (e && e.message ? e.message : e)); process.exit(1); });
