/* test/cors-origin-probe.mjs —— Origin: file:// / null 的真实浏览器验证（不进 CI，需 Chrome+playwright）
 *
 * 为什么需要它：Python 层断言能验证「服务端如何回应某个 Origin 头」，但**无法**验证
 * 「浏览器在 file:// 页面里究竟发出什么 Origin」以及「403 且不回 ACAO 时前端能否读到响应体」。
 * 这两件事决定了 --allow-file-origin 这个开关是否真能救回 file:// 场景 —— 必须用真浏览器测。
 *
 * 实测结论（Chrome 137）：
 *   file:// 页面发出的 Origin 是字符串 "file://"，**不是** "null"；
 *   默认            → Failed to fetch（403 且不回 ACAO，JS 读不到响应体）
 *   --allow-file-origin → HTTP 200，响应体可读 ✓
 *   --allow-null-origin → Failed to fetch（帮不上 file://）
 *
 * 用法：RS_CHROME_BIN=/opt/google/chrome/chrome node test/cors-origin-probe.mjs
 */
import { chromium } from 'playwright';
import { spawn } from 'child_process';
import fs from 'fs'; import path from 'path'; import os from 'os';
const ROOT = '/home/mouzn/Item/ReScrub-light';
const PORTFILE = path.join(os.tmpdir(), 'rs-cors-port-' + process.pid);
const srv = spawn(process.execPath, [path.join(ROOT,'test','browser','serve.js'), ROOT, '0', PORTFILE], {stdio:['ignore','ignore','ignore']});
let port=0; for(let i=0;i<100;i++){ try{port=Number(fs.readFileSync(PORTFILE,'utf8').trim()); if(port)break;}catch(e){} await new Promise(r=>setTimeout(r,100)); }
const BASE='http://127.0.0.1:'+port;
const browser = await chromium.launch({ executablePath:'/opt/google/chrome/chrome', args:['--no-sandbox','--disable-dev-shm-usage','--allow-file-access-from-files'] });
try {
  for (const mode of ['default','file','null']) {
    const BPORT = mode==='default' ? 8811 : 8812;
    const args = [path.join(ROOT,'server','server.py'),'--port',String(BPORT),'--no-log-file'];
    if (mode==='file') args.push('--allow-file-origin');
    if (mode==='null') args.push('--allow-null-origin');
    const LOGF='/tmp/rs-cors-'+mode+'.log'; const py = spawn('env',['-u','PYTHONHOME','-u','PYTHONPATH','python3',...args,'--log-level','DEBUG'],{stdio:['ignore',fs.openSync(LOGF,'w'),fs.openSync(LOGF,'a')]});
    await new Promise(r=>setTimeout(r,2500));
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    /* 用 file:// 打开探针页 → 浏览器发出 Origin: null */
    await pg.goto('file://'+path.join(ROOT,'test','cors-origin-probe.html')+'?'+BPORT, { waitUntil:'load' });
    let txt='';
    for (let i=0;i<40;i++){ txt = await pg.evaluate(()=>document.getElementById('out').textContent); if(txt.startsWith('RESULT')) break; await new Promise(r=>setTimeout(r,250)); }
    console.log('【'+(mode==='default'?'默认':(mode==='file'?'--allow-file-origin':'--allow-null-origin'))+'】 '+txt.slice(0,240));
    await ctx.close(); py.kill('SIGKILL'); await new Promise(r=>setTimeout(r,400));
    try{ console.log('  服务端日志尾部:\n'+fs.readFileSync('/tmp/rs-cors-'+mode+'.log','utf8').split('\n').slice(-6).map(l=>'    '+l).join('\n')); }catch(e){}
  }
} finally { await browser.close(); srv.kill('SIGKILL'); try{fs.unlinkSync(PORTFILE)}catch(e){} }
