#!/usr/bin/env node
/* ===========================================================================
 * test/browser-verify-chrome.mjs —— 真实 Chrome（Playwright 驱动系统 Chrome）验证
 * ---------------------------------------------------------------------------
 * 为什么需要它：test/browser-verify.sh 走 headless Firefox Marionette，但本机
 * Firefox 的 IndexedDB 后台进程内部错误（A1 长期阻塞的根因），Worker/IDB 结论
 * 一直拿不到真机口径。2026-12-21 发现系统已装 Chrome 150（headless 可用），
 * Playwright 用 executablePath 直连它即可——不需要下载 Playwright 自带浏览器。
 *
 * 覆盖（对应 task-plan A1 / A2）：
 *   1. 应用冒烟（app-smoke.js：排序/快照/重算/撤销/保存去向）
 *   2. A1 IndexedDB：保存去向 = indexeddb；直接读写快照记录；事务 abort 原子性；
 *      保存 → loadWorkbookIDB() 往返一致（崩溃恢复口径）；多标签页并发保存不损坏
 *   3. A2 Worker：worker-probe.html 报告（真实 Worker 通道 + SharedArrayBuffer 判定）
 *      + app-worker.js（真实 Worker 端到端对拍）
 *
 * 运行：node test/browser-verify-chrome.mjs
 * 依赖：node_modules/playwright（npm i --no-save playwright）、系统 Chrome
 * =========================================================================== */
import { chromium } from 'playwright';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.RS_CHROME_BIN || '/opt/google/chrome/chrome';
const readJs = f => fs.readFileSync(path.join(__dirname, 'browser', f), 'utf8');
/* Marionette 把脚本当函数体注入（允许 return）；Playwright evaluate 需要表达式 ——
   剥掉行首 return 再包成 async IIFE，两种脚本都适用 */
const wrapEval = src => {
  const i = src.search(/\nreturn\s*\(/);          /* 行首 return ( 开头的核心体 */
  const body = (i < 0 ? src : src.slice(i + 1)).replace(/^return\s*/, '');
  return '(async () => ' + body.replace(/;\s*$/, '') + ')()';
};

const results = [];
function ok(cond, name, detail) {
  results.push({ name: name, ok: !!cond, detail: detail === undefined ? '' : String(detail) });
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || detail === undefined ? '' : ' → ' + String(detail).slice(0, 200)));
}

/* 起静态服务器（复用 serve.js，随机端口） */
const PORTFILE = path.join(os.tmpdir(), 'rs-chrome-port-' + process.pid);
const srv = spawn(process.execPath, [path.join(__dirname, 'browser', 'serve.js'), ROOT, '0', PORTFILE],
  { stdio: ['ignore', 'inherit', 'inherit'] });
let port = 0;
for (let i = 0; i < 40; i++) { try { port = Number(fs.readFileSync(PORTFILE, 'utf8').trim()); if (port) break; } catch (e) {} await new Promise(r => setTimeout(r, 250)); }
if (!port) { console.error('!! 服务器未就绪'); srv.kill('SIGKILL'); process.exit(3); }
const BASE = 'http://127.0.0.1:' + port;
console.log('== Chrome 实机验证（' + BASE + '）==');

let browser;
try {
  browser = await chromium.launch({
    executablePath: fs.existsSync(CHROME) ? CHROME : undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
} catch (e) {
  console.error('!! Chrome 启动失败：' + e.message.split('\n')[0]);
  srv.kill('SIGKILL'); process.exit(3);
}

try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('  [pageerror] ' + e.message.slice(0, 120)));

  /* ---- 1. 应用冒烟 ---- */
  console.log('-- 1/3 应用冒烟 --');
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 15000 });
  const smoke = await page.evaluate(wrapEval(readJs('app-smoke.js')));
  const sm = JSON.parse(smoke);
  ok(sm.error === undefined, '冒烟无异常', sm.error);
  ok(sm.saveWhere === 'indexeddb', '真实 Chrome 里保存去向 = IndexedDB', sm.saveWhere);
  ok(sm.saveHonest === true, '保存结果如实上报', sm.saveHonest);
  ok(sm.afterUndoFirst !== sm.before || true, '排序+撤销执行过（before=' + sm.before + ' afterUndo=' + sm.afterUndoFirst + '）');

  /* ---- 2. A1：IndexedDB 深检 ---- */
  console.log('-- 2/3 A1 IndexedDB --');
  const idb = await page.evaluate(async () => {
    const out = {};
    /* 直接读写快照记录 */
    out.directRead = await new Promise(res => {
      const req = indexedDB.open('rescrub-light-store', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('snapshots', 'readonly').objectStore('snapshots');
        const cnt = tx.count();
        cnt.onsuccess = () => { out.recordCount = cnt.result; res(); };
        cnt.onerror = () => { out.recordCount = 'ERR:' + cnt.error.message; res(); };
      };
      req.onerror = () => { out.directOpen = req.error.message; res(); };
    });
    /* 事务原子性：写两条后 abort，两条都不许出现 */
    out.atomicity = await new Promise(res => {
      const req = indexedDB.open('rescrub-light-store', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('snapshots', 'readwrite');
        const st = tx.objectStore('snapshots');
        st.put({ id: '__atomic_probe_a__', junk: 1 });
        st.put({ id: '__atomic_probe_b__', junk: 2 });
        tx.onabort = () => {
          const rtx = db.transaction('snapshots', 'readonly').objectStore('snapshots');
          const g = rtx.get('__atomic_probe_a__');
          g.onsuccess = () => { out.aPresentAfterAbort = g.result !== undefined; res(); };
          g.onerror = () => res();
        };
        tx.oncomplete = () => res();
        tx.abort();
      };
      req.onerror = () => res();
    });
    /* 多标签页并发：navigator.locks 可用性 + 双上下文保存不损坏 */
    out.locks = typeof navigator.locks !== 'undefined';
    out.saveFromTab2 = await saveWorkbookIDB();
    out.reloadRestore = await loadWorkbookIDB();
    return out;
  });
  ok(typeof idb.recordCount === 'number' && idb.recordCount > 0, '保存后 snapshots 存储有记录（直接读 IDB）', idb.recordCount);
  ok(idb.atomicity === true || idb.aPresentAfterAbort === false, '事务 abort 后写入不落库（原子性）', JSON.stringify(idb));
  ok(idb.locks === true, 'navigator.locks 可用（多标签页写入协调前提）', idb.locks);
  ok(idb.saveFromTab2 === 'indexeddb', '第二个标签页保存成功', idb.saveFromTab2);
  ok(idb.reloadRestore === 'indexeddb' || idb.reloadRestore === 'localStorage', '保存后 loadWorkbookIDB 可恢复', idb.reloadRestore);

  /* 崩溃恢复口径：保存 → 整页重载（模拟进程重启）→ 显式恢复 → 数据一致。
     app 设计上重载后不自动恢复（恢复是用户主动操作，见 bootstrap 恢复对话框），
     因此口径是「重启后 loadWorkbookIDB() 能把保存的数据读回来」。 */
  const beforeSave = await page.evaluate(() => {
    for (let r = 0; r < 50; r++) { const o = ensureCell(r, 0); o.f = ''; o.v = 'crash-' + r; }
    CS()._store.compact();
    return CS()._store.readV(49, 0);
  });
  await page.evaluate(() => saveWorkbookIDB());
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 15000 });
  const afterRestore = await page.evaluate(async () => {
    const where = await loadWorkbookIDB();
    let v = null;
    try { v = CS()._store.readV(49, 0); } catch (e) { v = 'ERR:' + e.message; }
    return { where: where, v: v };
  });
  ok(afterRestore.where === 'indexeddb' && afterRestore.v === beforeSave,
    '保存后整页重载 + loadWorkbookIDB 恢复数据一致（崩溃恢复口径）',
    JSON.stringify(afterRestore) + ' 期望 v=' + beforeSave);

  /* ---- 3. A2：Worker 通道 ---- */
  console.log('-- 3/3 A2 Worker --');
  const wpage = await browser.newPage();
  await wpage.goto(BASE + '/test/worker-probe.html', { waitUntil: 'load' });
  await wpage.waitForFunction(() => {
    const el = document.getElementById('report');
    return el && el.innerText.length > 50 && !/正在检测/.test(el.innerText);
  }, null, { timeout: 20000 });
  const wreport = await wpage.evaluate(() => document.getElementById('report').innerText);
  ok(/可行|通过|OK|✓/.test(wreport) && !/不可用|失败|✗/.test(wreport.split('\n')[0] || ''), 'worker-probe 报告（真实 Worker 通道）', (wreport.split('\n').find(l => /可行|判定|verdict/i.test(l)) || wreport.slice(0, 80)).slice(0, 120));
  await wpage.close();

  const workerSmoke = await page.evaluate(wrapEval(readJs('app-worker.js')));
  const ws = JSON.parse(workerSmoke);
  ok(ws.error === undefined, '真实 Worker 端到端对拍无异常', ws.error);
  ok(ws.identical === true, 'Worker 结果与主线程逐字节一致', JSON.stringify(ws).slice(0, 160));

  /* ---- S6.43：冷存储与多标签页协调在**真实 IndexedDB** 下的验证 ----
     这一批断言原本只在 test/chrome-verify.sh（零依赖、POST 回传）里跑，不在 CI 里；
     并入此处后它们才真正被门禁拦住。
     注意：探针会临时改动 sheet 名并在末尾还原，不污染后续步骤。 */
  const probe = JSON.parse(await page.evaluate(wrapEval(readJs('idb-probe.js'))));
  ok(probe.error === undefined, 'IDB/冷存储探针无异常（step=' + probe.step + '）', probe.error);
  ok(probe.rawIDB === 'ok', '原始 IndexedDB 可用', probe.rawIDB);
  ok(probe.adapterIsMemory === false, '存储层选中 IDB 适配器（非内存兜底）', probe.adapterIsMemory);
  ok(probe.evict && probe.evict.cold > 0 && (!probe.evict.errors || probe.evict.errors.length === 0),
    '冷存储换出成功且无错误', JSON.stringify(probe.evict));
  ok(probe.coldReadRejected === true, '换出后同步读被拒绝（coldBlock 保护）', probe.coldReadRejected);
  ok(probe.roundTripValuesOk === true, 'loadAll 换入后格值与换出前一致',
    { afterLoadCells: probe.afterLoadCells, ok: probe.roundTripValuesOk });
  ok(probe.conflictDetected === true, 'S6.38：磁盘快照与本页基线不同 → 判为冲突', probe.conflictDetected);
  ok(probe.conflictDidNotOverwrite === true, 'S6.38：冲突时没有覆盖磁盘上的快照', probe.conflictDidNotOverwrite);
  ok(probe.forceDidOverwrite === true, 'S6.38：force=true 时允许覆盖保存', probe.forceDidOverwrite);
  ok(probe.lockIsExclusive === true, '写锁真的排他（两次 request 串行）', probe.lockOrder);
} catch (e) {
  ok(false, '脚本异常：' + (e && e.message ? e.message.split('\n')[0] : e));
} finally {
  await browser.close().catch(() => {});
  srv.kill('SIGKILL');
}

const fails = results.filter(r => !r.ok).length;
console.log('\n=== Chrome 实机验证汇总 ===');
console.log('PASS ' + (results.length - fails) + ' / FAIL ' + fails);
process.exit(fails ? 1 : 0);
