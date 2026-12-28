/* test/a11y-focus-probe.mjs —— 对话框焦点陷阱实测（真实 Chrome）
 * 判据：打开一个对话框后连按 Tab，document.activeElement 是否始终留在对话框内。
 * 若焦点跑到背景（网格/工具栏），说明模态框没有焦点陷阱 —— 键盘用户会「丢失位置」。 */
import { chromium } from 'playwright';
import { spawn } from 'child_process';
import fs from 'fs'; import path from 'path'; import os from 'os';
const ROOT = '/home/mouzn/Item/ReScrub-light';
const PORTFILE = path.join(os.tmpdir(), 'rs-a11y-port-' + process.pid);
const srv = spawn(process.execPath, [path.join(ROOT,'test','browser','serve.js'), ROOT, '0', PORTFILE], {stdio:['ignore','ignore','ignore']});
let port=0; for(let i=0;i<100;i++){ try{port=Number(fs.readFileSync(PORTFILE,'utf8').trim()); if(port)break;}catch(e){} await new Promise(r=>setTimeout(r,100)); }
const BASE='http://127.0.0.1:'+port;
const browser = await chromium.launch({ executablePath:'/opt/google/chrome/chrome', args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof sheets !== 'undefined' && sheets.length > 0, null, { timeout: 30000 });

  /* 打开一个含多个输入控件的对话框 */
  const opened = await page.evaluate(() => {
    const names = (typeof DIALOGS !== 'undefined') ? Object.keys(DIALOGS) : [];
    /* 挑一个 body 里 input/select 最多的对话框，焦点问题最容易暴露 */
    let best = null, bestN = -1;
    for (const k of names) {
      try {
        const d = DIALOGS[k];
        const html = typeof d.body === 'function' ? String(d.body({})) : '';
        const c = (html.match(/<input|<select|<textarea/g) || []).length;
        if (c > bestN) { bestN = c; best = k; }
      } catch (e) { /* 有些 body 需要上下文，跳过 */ }
    }
    if (!best) return { err: 'no dialog', names: names.length };
    openDialog(best, {});
    return { dialog: best, controls: bestN };
  });
  console.log('打开的对话框: ' + JSON.stringify(opened));

  /* 用**真实键盘 Tab**（Playwright 走原生焦点遍历），而不是合成事件 ——
     合成 KeyboardEvent 不会真的移动焦点，用它测焦点陷阱会得出假结论。 */
  const res = await page.evaluate(() => {
    const dlg = document.querySelector('.dlg');
    const all = Array.from(document.querySelectorAll(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
    ));
    const visible = all.filter(el => el.offsetParent !== null);
    return {
      totalFocusable: all.length,
      visibleFocusable: visible.length,
      insideDialog: visible.filter(el => dlg && dlg.contains(el)).length,
      outsideDialog: visible.filter(el => !(dlg && dlg.contains(el))).length,
      hasMask: !!document.querySelector('.mask'),
      dlgIsLastInBody: document.body.lastElementChild === (dlg ? dlg.parentElement || dlg : null)
    };
  });
  console.log('对话框打开时的可聚焦元素: ' + JSON.stringify(res));
  if (res.outsideDialog > 0) {
    console.log('  → 背景**有** ' + res.outsideDialog + ' 个可见可聚焦元素：若 Tab 未跑出，说明存在某种限制机制');
  } else {
    console.log('  → 背景**没有**可见可聚焦元素（遮罩/CSS 使其不可聚焦）：因此「Tab 未跑出」并不能证明存在焦点陷阱');
  }

  const walk = [];
  const STEPS = Math.max(14, (res.totalFocusable || 0) + 6);   /* 穷尽：走完所有可聚焦元素还有余 */
  for (let i = 0; i < STEPS; i++) {
    await page.keyboard.press('Tab');
    const st = await page.evaluate(() => {
      const dlg = document.querySelector('.dlg');
      const a = document.activeElement;
      return { inside: !!(dlg && a && dlg.contains(a)),
               tag: a ? a.tagName : null,
               id: a && a.id ? a.id : null,
               cls: a ? String(a.className || '').slice(0, 28) : null };
    });
    walk.push(st);
  }
  const escaped = walk.filter(s => !s.inside).length;
  console.log('真实 Tab 穷尽遍历 ' + walk.length + ' 步（可聚焦元素总数 ' + res.totalFocusable + ' + 6），焦点跑出对话框 ' + escaped + ' 次');
  const outs = walk.filter(s => !s.inside).slice(0, 3);
  if (outs.length) console.log('  跑出样例: ' + JSON.stringify(outs));
  console.log(escaped > 0
    ? '判定: ✗ **无焦点陷阱**（模态框打开时 Tab 可跑到背景）'
    : '判定: ✓ Tab 遍历未跑出对话框');

  /* Shift+Tab 反向环绕：从第一个控件往前按，应停到对话框最后一个控件而不是跑出去 */
  const back = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Shift+Tab');
    back.push(await page.evaluate(() => {
      const dlg = document.querySelector('.dlg');
      const a = document.activeElement;
      return { inside: !!(dlg && a && dlg.contains(a)), tag: a ? a.tagName : null };
    }));
  }
  const backEsc = back.filter(x => !x.inside).length;
  console.log('Shift+Tab 反向 6 步，跑出 ' + backEsc + ' 次 → ' + (backEsc ? '✗ 反向无环绕' : '✓ 反向也在对话框内环绕'));

  /* Esc 是否关闭 */
  const esc = await page.evaluate(() => {
    const before = !!document.querySelector('.dlg');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { before, after: !!document.querySelector('.dlg') };
  });
  console.log('Esc 关闭对话框: ' + JSON.stringify(esc) + ' → ' + ((esc.before && !esc.after) ? '✓' : '✗'));
  if (escaped > 0 || backEsc > 0) { process.exitCode = 1; console.log('A11Y-FAIL'); }
} finally { await browser.close(); srv.kill('SIGKILL'); try{fs.unlinkSync(PORTFILE)}catch(e){} }
