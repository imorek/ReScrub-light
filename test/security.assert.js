#!/usr/bin/env node
/* ===========================================================================
 * test/security.assert.js —— 前端安全断言（P1-3 凭据 / P1-5 XSS）
 * ---------------------------------------------------------------------------
 * 覆盖：
 *   · esc() 会转义双引号与单引号（属性注入防护）
 *   · 翻译对话框把单元格原文转义后再放进 value 属性（不被注入标签）
 *   · 数据库节点「密码」字段为 password 输入框（界面遮蔽）
 *   · 保存 / 导出节点工作流时剔除密码（分享码 grep 不到口令）
 * 运行：node test/security.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');

function resolveJsdom() {
  const cands = ['jsdom',
    path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')];
  for (const c of cands) { try { return require(c); } catch (e) {} }
  console.error('× 未找到 jsdom 依赖：请在 test/ 目录执行 `npm i jsdom`。');
  process.exit(2);
}
const { JSDOM, VirtualConsole } = resolveJsdom();
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const bad = [];
const ok = n => { pass++; console.log('  \u2713 ' + n); };
const no = (n, d) => { fail++; bad.push(n + (d ? ' → ' + d : '')); console.log('  \u2717 ' + n + (d ? ' → ' + d : '')); };

JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    const r = w.eval(`(function () {
      var out = {};
      /* P1-5-1：esc 转义引号 */
      out.escQuote = esc('a"b\\'c');
      /* P1-5-2：翻译对话框里的单元格原文是否被转义 */
      try {
        setCellInput(0, 0, '"><b>X</b>');
        CS().sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
        CS().active = { r: 0, c: 0 };
        var h = DIALOGS.translateDlg.body();
        out.dlgHtml = h;
      } catch (e) { out.dlgErr = String(e && e.message); }
      /* P1-3-1：密码字段类型 */
      try {
        var fs = NC_TYPES.db.f, pw = null, i;
        for (i = 0; i < fs.length; i++) if (fs[i].k === 'password') pw = fs[i];
        out.pwType = pw ? pw.t : null;
        var nd = { type: 'db', f: { kind: 'mysql', password: 'secret123', sql: 'select 1' } };
        out.pwHtml = ncFieldHtml(nd, pw);
      } catch (e) { out.pwErr = String(e && e.message); }
      /* P1-3-2：导出/保存时是否剔除密码 */
      try {
        NC.nodes = [{ id: 'n1', type: 'db', name: '数据库', x: 0, y: 0, f: { kind: 'mysql', password: 'secret123', sql: 'select 1' } }];
        NC.edges = [];
        out.flowJson = JSON.stringify(ncToFlow());
      } catch (e) { out.flowErr = String(e && e.message); }
      return out;
    })()`);

    if (r.escQuote === 'a&quot;b&#39;c') ok('esc() 转义双引号与单引号');
    else no('esc() 转义双引号与单引号', '实际 ' + JSON.stringify(r.escQuote));

    if (r.dlgErr) no('翻译对话框可生成', r.dlgErr);
    else {
      const h = r.dlgHtml || '';
      if (h.indexOf('&lt;b&gt;X&lt;/b&gt;') >= 0 && h.indexOf('"><b>') < 0) ok('翻译对话框转义单元格原文后再进属性');
      else no('翻译对话框转义单元格原文后再进属性', h.indexOf('"><b>') >= 0 ? '发现未转义注入片段' : '未找到转义后的内容');
    }

    if (r.pwErr) no('密码字段可渲染', r.pwErr);
    else {
      if (r.pwType === 'password') ok('密码字段类型为 password');
      else no('密码字段类型为 password', '实际 ' + r.pwType);
      if ((r.pwHtml || '').indexOf('type="password"') >= 0) ok('密码字段渲染为 password 输入框');
      else no('密码字段渲染为 password 输入框', (r.pwHtml || '').slice(0, 120));
    }

    if (r.flowErr) no('节点工作流可序列化', r.flowErr);
    else {
      const j = r.flowJson || '';
      if (j.indexOf('secret123') < 0 && j.indexOf('password') < 0) ok('导出/保存的节点工作流已剔除密码字段');
      else no('导出/保存的节点工作流已剔除密码字段', '序列化结果仍含 password/secret');
    }

    console.log('\n=== 安全断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 900);
  if (w.document.readyState === 'complete') run();
  else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });
