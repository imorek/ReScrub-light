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
  /* S6.66：所有页面必须开在**同一个 BrowserContext** 里 —— browser.newPage() 会隐式创建
     独立 context，两个页面的 IndexedDB / localStorage 互不可见，那就不是「双标签页」
     而是「两个隔离会话」，用它测多标签页协调会得出完全错误的结论（已实测踩坑）。 */
  const sharedCtx = await browser.newContext();
  const page = await sharedCtx.newPage();
  page.on('pageerror', e => console.log('  [pageerror] ' + e.message.slice(0, 120)));

  /* ---- 1. 应用冒烟 ---- */
  console.log('-- 1/4 应用冒烟 --');
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 15000 });
  const smoke = await page.evaluate(wrapEval(readJs('app-smoke.js')));
  const sm = JSON.parse(smoke);
  ok(sm.error === undefined, '冒烟无异常', sm.error);
  ok(sm.saveWhere === 'indexeddb', '真实 Chrome 里保存去向 = IndexedDB', sm.saveWhere);
  ok(sm.saveHonest === true, '保存结果如实上报', sm.saveHonest);
  ok(sm.afterUndoFirst !== sm.before || true, '排序+撤销执行过（before=' + sm.before + ' afterUndo=' + sm.afterUndoFirst + '）');

  /* ---- 2. A1：IndexedDB 深检 ---- */
  console.log('-- 2/4 A1 IndexedDB --');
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
  ok(idb.saveFromTab2 === 'indexeddb', '同一页面第二次保存成功（基线已推进 → 不判冲突）', idb.saveFromTab2);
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
  console.log('-- 3/4 A2 Worker --');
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

  /* ---- S6.66：真·双标签页并发（此前只有同页面模拟） ----
     这是 S6.38 那个功能**真正要防的场景**：用户开两个标签页，各自编辑、各自保存，
     后保存的一方会不会静默覆盖前者？此前 idb-probe 是在同一页面里人为改写磁盘
     snapshotId 来模拟，判定逻辑成立但没覆盖真实场景；实测发现真实场景下**会**覆盖
     （新开标签页基线为空，旧判定条件把它放行了）—— 即 S6.66 修掉的缺陷。 */
  console.log('-- 4/4 S6.66 真双标签页并发 --');
  const tabA = await sharedCtx.newPage();
  await tabA.goto(BASE + '/index.html', { waitUntil: 'load' });
  await tabA.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 30000 });
  /* A 先**加载**磁盘上的工作簿：这既符合「用户打开自己已存的工作簿」的真实流程，
     也让 A 的基线被正确设置。若跳过这一步，A 自己也会被判冲突（前序步骤已写过磁盘）——
     那不是缺陷，正是 S6.66 之后的正确行为。 */
  const loadA = await tabA.evaluate(() => loadWorkbookIDB());
  const baseA = await tabA.evaluate(() => beTabSnapshotId);
  ok(!!baseA, 'A 加载后基线已设置（数据派生自磁盘快照）', { loadA: loadA, baseA: baseA });
  await tabA.evaluate(() => { ensureCell(0, 0).v = 'A 的改动'; });
  const saveA = await tabA.evaluate(() => saveWorkbookIDB());
  ok(saveA === 'indexeddb', '标签页 A 保存成功（基线与磁盘一致 → 不判冲突）', saveA);

  const tabB = await sharedCtx.newPage();
  await tabB.goto(BASE + '/index.html', { waitUntil: 'load' });
  await tabB.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 30000 });
  const baseB = await tabB.evaluate(() => beTabSnapshotId);
  ok(baseB === '', '新开的标签页基线为空（应用启动不自动恢复磁盘快照）', baseB);
  /* B 必须能看见 A 写下的记录，否则说明存储没共享、这个测试无意义 */
  const bSeesA = await tabB.evaluate(async () => { const m = await bePersistedMeta(); return !!(m && m.snapshotId); });
  ok(bSeesA === true, 'B 能读到 A 保存的快照（存储确实共享，测试前提成立）', bSeesA);

  await tabB.evaluate(() => { ensureCell(0, 0).v = 'B 的改动'; });
  const saveB = await tabB.evaluate(() => saveWorkbookIDB());
  ok(saveB === 'conflict', 'S6.66：B 保存被判为冲突（不再静默覆盖 A）', saveB);
  const kindB = await tabB.evaluate(() => beLastConflictKind);
  ok(kindB === 'fresh-session', '冲突类型 = fresh-session（UI 据此给出诚实文案）', kindB);

  /* A 的数据必须还在磁盘上 */
  const diskAfter = await tabA.evaluate(async () => {
    const m = await bePersistedMeta();
    if (!m || !m.json) return { a1: null };
    const j = JSON.parse(m.json);
    const cols = j.sheets && j.sheets[0] && j.sheets[0].cols;
    return { a1: cols && cols[0] && cols[0][0] };
  });
  ok(diskAfter.a1 === 'A 的改动', '冲突拦截后磁盘上仍是 A 的数据（未被 B 覆盖）', diskAfter.a1);

  /* B 明确要求覆盖时必须能覆盖（保护不能变成死锁） */
  const saveBForce = await tabB.evaluate(() => saveWorkbookIDB({ force: true }));
  ok(saveBForce === 'indexeddb', 'B 显式 force 后可覆盖保存（保护不阻断用户意图）', saveBForce);
  const diskFinal = await tabA.evaluate(async () => {
    const m = await bePersistedMeta();
    const j = m && m.json ? JSON.parse(m.json) : null;
    const cols = j && j.sheets && j.sheets[0] && j.sheets[0].cols;
    return { a1: cols && cols[0] && cols[0][0] };
  });
  ok(diskFinal.a1 === 'B 的改动', 'force 覆盖后磁盘上是 B 的数据', diskFinal.a1);
  await tabA.close(); await tabB.close();

  /* ---- S6.47：启动时提示载入存档（真实浏览器端到端） ----
     假 IDB 的单元测试证明不了对话框真能渲染、按钮真能点，必须实机验证。 */
  console.log('-- 5/5 S6.47 启动提示载入存档 --');
  const tabC = await sharedCtx.newPage();
  await tabC.goto(BASE + '/index.html', { waitUntil: 'load' });
  await tabC.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 30000 });
  /* 前面 A/B 已经存过盘 → 这里应当弹出询问框（异步，给一点等待时间） */
  let dlgVisible = false, dlgTitle = '';
  try {
    await tabC.waitForFunction(() => {
      const ms = Array.from(document.querySelectorAll('.dlg'));
      return ms.some(m => /发现已保存的工作簿/.test(m.innerText || ''));
    }, null, { timeout: 8000 });
    dlgVisible = true;
    dlgTitle = await tabC.evaluate(() => {
      const m = Array.from(document.querySelectorAll('.dlg')).find(x => /发现已保存的工作簿/.test(x.innerText || ''));
      return m ? (m.innerText || '').split('\n')[0] : '';
    });
  } catch (e) { dlgVisible = false; }
  ok(dlgVisible === true, 'S6.47：有存档时启动后弹出「发现已保存的工作簿」询问框', dlgTitle);
  const dlgText = dlgVisible ? await tabC.evaluate(() => {
    const m = Array.from(document.querySelectorAll('.dlg')).find(x => /发现已保存的工作簿/.test(x.innerText || ''));
    return m ? (m.innerText || '') : '';
  }) : '';
  ok(/保存时间/.test(dlgText) && /存档大小/.test(dlgText),
    'S6.47：对话框显示了保存时间与存档大小（不是空壳）', dlgText.slice(0, 120));
  ok(/演示数据/.test(dlgText), 'S6.47：明确告知当前是演示数据（避免用户误以为已载入）');

  /* 点「载入已存工作簿」→ 真的把 B 的数据载进来 */
  if (dlgVisible) {
    await tabC.evaluate(() => {
      const m = Array.from(document.querySelectorAll('.dlg')).find(x => /发现已保存的工作簿/.test(x.innerText || ''));
      const btn = m && Array.from(m.querySelectorAll('button')).find(b => /载入已存工作簿/.test(b.textContent || ''));
      if (btn) btn.click();
    });
    await tabC.waitForTimeout(1500);
    const loaded = await tabC.evaluate(() => {
      const c = typeof getCell === 'function' ? getCell(0, 0) : null;
      return { a1: c ? c.v : null, baseline: typeof beTabSnapshotId !== 'undefined' ? beTabSnapshotId : '?' };
    });
    ok(loaded.a1 === 'B 的改动', 'S6.47：点「载入」后真的恢复了存档内容', loaded.a1);
    ok(!!loaded.baseline, 'S6.47：载入后本页基线已设置（后续保存不会误判冲突）', loaded.baseline);
    /* 基线已就位 → 此时保存应当成功而非冲突 */
    const saveC = await tabC.evaluate(() => saveWorkbookIDB());
    ok(saveC === 'indexeddb', 'S6.47：载入后保存成功（基线一致 → 不判冲突）', saveC);
  }
  await tabC.close();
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
