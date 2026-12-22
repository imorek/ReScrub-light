/* 实机验证（S6.59/S6.60）：菜单锚点 + 工作表删除确认/Shift 多选。
   运行：node test/browser-ui-verify.mjs（依赖 playwright + 系统 Chrome） */
import { chromium } from 'playwright';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.RS_CHROME_BIN || '/opt/google/chrome/chrome';
const PORTFILE = path.join(os.tmpdir(), 'rs-ui-port-' + process.pid);
const srv = spawn(process.execPath, [path.join(__dirname, 'browser', 'serve.js'), ROOT, '0', PORTFILE],
  { stdio: ['ignore', 'inherit', 'inherit'] });
let port = 0;
for (let i = 0; i < 40; i++) { try { port = Number(fs.readFileSync(PORTFILE, 'utf8').trim()); if (port) break; } catch (e) {} await new Promise(r => setTimeout(r, 250)); }
const BASE = 'http://127.0.0.1:' + port;
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' → ' + JSON.stringify(d).slice(0, 220) : '')); } };
let browser;
try {
  browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('  [pageerror]', String(e).slice(0, 160)));
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(600);

  /* ---------- 1. 菜单锚点：点击功能区按钮，菜单应出现在按钮正下方 ---------- */
  console.log('\n[1] 功能区菜单锚点（实机）');
  const cases = [
    ['开始', 'autoSum', '自动求和'],
    ['插入', 'shapeMenu', '形状'],
    ['插入', 'wordartMenu', '艺术字'],
    ['插入', 'tboxMenu', '文本框'],
    ['审阅', 'hightlightRevisions', '突出显示修订'],
    ['审阅', 'protectBook', '保护工作簿'],
    ['审阅', 'translateMenu', '翻译'],
    ['数据', 'simulateMenu', '模拟分析'],
    ['数据', 'groupMenu', '组合'],
    ['公式', 'useInFormula', '用于公式'],
    ['公式', 'pasteName', '粘贴名称'],
    ['公式', 'errCheck', '错误检查'],
    ['公式', 'calcOptions', '计算选项'],
    ['视图', 'zoomMenu', '显示比例'],
    ['视图', 'freezeMenu', '冻结窗格'],
    ['视图', 'switchWindow', '切换窗口'],
    ['视图', 'macroMenu', '宏'],
    ['工具', 'pdfTool', 'PDF工具'],
    ['工具', 'tableTool', '表格工具'],
    ['工具', 'addinMenu', '加载项'],
  ];
  for (const [tab, act, label] of cases) {
    /* 切到对应标签页 */
    await page.evaluate(t => {
      const tabs = Array.from(document.querySelectorAll('#tabbar .tab'));
      const b = tabs.find(x => (x.textContent || '').trim() === t);
      if (b) b.click();
    }, tab);
    await page.waitForTimeout(120);
    const r = await page.evaluate(async a => {
      const btn = document.querySelector('button[data-act="' + a + '"]');
      if (!btn) return { err: 'no button' };
      const br = btn.getBoundingClientRect();
      if (br.width === 0) return { err: 'hidden button', tab: document.querySelector('#tabbar .tab.on')?.textContent };
      btn.click();
      await new Promise(r => setTimeout(r, 180));   /* 等 pop 入场动画结束（transform 会干扰 rect 测量） */
      const menu = document.querySelector('#menuLayer .menu');
      if (!menu) return { err: 'no menu', br: { l: br.left, b: br.bottom } };
      const mr = menu.getBoundingClientRect();
      const out = { bl: Math.round(br.left), bb: Math.round(br.bottom), ml: Math.round(mr.left), mt: Math.round(mr.top), mw: Math.round(mr.width), mh: Math.round(mr.height) };
      /* 关闭菜单 */
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      return out;
    }, act);
    if (r.err) { ok(false, label + '（' + tab + '）', r); continue; }
    /* 菜单顶部 ≈ 按钮底部+2（±4 容差，clamp 可能微调）；水平方向与按钮有重叠 */
    const btnOffscreen = r.bl >= 1440 || r.bl + 60 <= 0;
    const vertOK = btnOffscreen ? (r.mt >= 0 && r.mt < 900) : Math.abs(r.mt - (r.bb + 2)) <= 6;
    const horizOK = btnOffscreen ? (r.ml >= 0 && r.ml < 1440) : (r.ml <= r.bl + 8 && r.ml + r.mw >= r.bl - r.mw);   /* 右缘溢出时左移钳制属正确行为 */
    ok(vertOK && horizOK && r.mh > 10, label + '（' + tab + '）菜单锚在按钮下方', r);
  }

  /* ---------- 2. 工作表删除：确认框 + Shift 多选 + 记录器一步 ---------- */
  /* ---------- 1b. 自动扩容 + 自动筛选隐藏行（实机 S6.62/S6.63） ---------- */
  console.log('\n[1b] 自动扩容与筛选隐藏行（实机）');
  const grow = await page.evaluate(() => {
    const before = MAXR;
    setCellInput(520, 0, '第521行'); setCellInput(560, 0, '第561行');
    const after = MAXR;
    return { before, after, v521: (getCell(520, 0) || {}).v, v561: (getCell(560, 0) || {}).v };
  });
  ok(grow.before === 500 && grow.after > 560, '写入第 521/561 行后容量自动扩容', grow);
  ok(grow.v521 === '第521行' && grow.v561 === '第561行', '扩容区数据可读', grow);
  const flt = await page.evaluate(() => {
    for (let r = 0; r < 10; r++) setCellInput(r, 0, String(r * 10));
    CS().sel = { r1: 0, c1: 0, r2: 9, c2: 0 };
    autoFilterApply(CS().sel, 0, '>', '30');
    return new Promise(res => setTimeout(() => res({
      hidden: Object.keys(CS().hideRows || {}).length, rh0: rh(0), rh9: rh(9)
    }), 50));
  });
  ok(flt.hidden === 4 && flt.rh0 === 0 && flt.rh9 > 0, '自动筛选真隐藏 4 行（rh=0）', flt);
  const clr = await page.evaluate(() => { ACTIONS.filterClear(); return { hidden: Object.keys(CS().hideRows || {}).length, rh0: rh(0) }; });
  ok(clr.hidden === 0 && clr.rh0 > 0, '清除筛选恢复所有行', clr);

  console.log('\n[2] 工作表删除（实机）');
  /* 造 4 张表 */
  await page.evaluate(() => {
    while (sheets.length < 4) { sheets.push(mkSheet('T' + (sheets.length + 1))); }
    curSheet = 0; layout(); renderSheetTabs(); renderGrid();
    if (typeof Recorder !== 'undefined') { Recorder.on = true; Recorder.items.length = 0; }
  });
  /* × 点击 → 确认框出现，未确认前表数不变 */
  const del1 = await page.evaluate(() => {
    const cl = document.querySelector('#stabsList .cl[data-del="1"]');
    if (!cl) return { err: 'no close btn' };
    cl.click();
    const masks = Array.from(document.querySelectorAll('.mask'));
    const dlg = masks.map(m => m.querySelector('.dlg')).filter(Boolean).pop();
    const title = dlg ? (dlg.querySelector('.dlg-h')?.textContent || '') : '';
    const nBefore = sheets.length;
    return { hasDlg: !!dlg, title: title.trim(), nBefore };
  });
  ok(del1.hasDlg && del1.title.indexOf('删除工作表') >= 0, '× 点击弹出删除确认框', del1);
  ok(del1.nBefore === 4, '确认前未删除', del1);
  /* 点取消 → 不删 */
  await page.evaluate(() => {
    const masks = Array.from(document.querySelectorAll('.mask'));
    const dlg = masks.map(m => m.querySelector('.dlg')).filter(Boolean).pop();
    const btns = dlg.querySelectorAll('.dlg-f .btn');
    btns[0].click();   /* 取消 */
  });
  ok(await page.evaluate(() => sheets.length) === 4, '取消确认不删除');
  /* Shift 连选 T1..T3，再点 T3 的 × → 批量确认 3 张 */
  const del2 = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('#stabsList .stab'));
    tabs[0].click();
    const tabs2 = Array.from(document.querySelectorAll('#stabsList .stab'));
    tabs2[2].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    const selCount = document.querySelectorAll('#stabsList .stab.sel').length;
    const cl = document.querySelector('#stabsList .cl[data-del="2"]');
    cl.click();
    const masks = Array.from(document.querySelectorAll('.mask'));
    const dlg = masks.map(m => m.querySelector('.dlg')).filter(Boolean).pop();
    const msg = dlg ? (dlg.querySelector('.confirm-body')?.textContent || '') : '';
    return { selCount, msg };
  });
  ok(del2.selCount === 3, 'Shift 连选高亮 3 张（T1..T3）', del2);
  ok(del2.msg.indexOf('3 个工作表') >= 0, '批量确认文案报 3 张', del2);
  /* 确认删除 */
  const del3 = await page.evaluate(() => {
    const masks = Array.from(document.querySelectorAll('.mask'));
    const dlg = masks.map(m => m.querySelector('.dlg')).filter(Boolean).pop();
    const btns = dlg.querySelectorAll('.dlg-f .btn');
    btns[btns.length - 1].click();   /* 确认（danger） */
    return { n: sheets.length, names: sheets.map(s => s.name).join(',') };
  });
  ok(del3.n === 1 && del3.names === 'T4', '确认后批量删除，仅剩 T4', del3);
  /* 记录器：整批删除记为一步（op.t=run, id=delSheet, ctx.sheets 长度 3） */
  const rec = await page.evaluate(() => {
    if (typeof Recorder === 'undefined' || !Recorder.items) return { err: 'no recorder' };
    const runs = Recorder.items.filter(it => it.op && it.op.t === 'run' && it.op.id === 'delSheet');
    return { n: runs.length, last: runs.length ? runs[runs.length - 1].op : null };
  });
  ok(rec.n === 1 && rec.last && Array.isArray(rec.last.ctx && rec.last.ctx.sheets) && rec.last.ctx.sheets.length === 3,
    '记录器把批量删除记为一步（ctx.sheets=3）', rec);
  /* 撤销恢复 */
  const undoN = await page.evaluate(() => { undo(); return sheets.length; });
  ok(undoN === 4, 'Ctrl+Z 撤销恢复 4 张表', undoN);

  console.log('\nbrowser-ui-verify: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error('FATAL', e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  srv.kill();
  try { fs.unlinkSync(PORTFILE); } catch (e) {}
}
