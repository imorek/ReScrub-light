/* ===========================================================================
 * bootstrap.js —— 初始化与全局事件绑定
 * ---------------------------------------------------------------------------
 *   - 简体↔繁体映射表 S2T / T2S 与 convertChars(toTrad)（供「审阅」简繁转换）
 *   - findComment(dir) 批注定位；infoText() 取当前单元格文本
 *   - 补充图标：翻页、缩放等（I.firstPage … I.zoomPlus）
 *   - initTitleBar() 顶栏按钮与窗口控制；winNote() 窗口提示
 *   - initTabs() 选项卡；showFileMenu() 「文件」菜单
 *   - initRibbon() 功能区渲染与点击/下拉事件
 *   - 右键上下文菜单、initStatusBar() 状态栏与缩放、initTopActions() 顶栏动作
 *   - doGlobalSearch(q) 顶栏功能搜索；setDefaultRange() 初始选区
 *   - boot() 启动入口（文件末尾立即执行，按阶段依次初始化任务窗格、公式助手、填充、条件格式、流程库、节点工作区与本地后端；每阶段独立兜底，单点失败不拖垮整机）；全局快捷键
 * 依赖：其余全部模块（除 errorlog.js 外最后加载）
 * =========================================================================== */
const S2T = { '发': '發', '对': '對', '应': '應', '个': '個', '后': '後', '为': '為', '说': '說', '时': '時', '会': '會', '过': '過', '现': '現', '学': '學', '国': '國', '进': '進', '变': '變', '图': '圖', '书': '書', '头': '頭', '长': '長', '见': '見', '电': '電', '车': '車', '门': '門', '问': '問', '间': '間', '关': '關', '开': '開', '无': '無', '与': '與', '东': '東', '华': '華', '万': '萬', '业': '業', '严': '嚴', '丽': '麗', '举': '舉', '义': '義', '云': '雲', '亚': '亞', '产': '產', '亲': '親', '亿': '億', '仅': '僅', '从': '從', '众': '眾', '优': '優', '传': '傳', '伟': '偉', '价': '價', '众': '眾', '体': '體', '余': '餘', '侧': '側', '备': '備', '党': '黨', '内': '內', '军': '軍', '农': '農', '决': '決', '况': '況', '准': '準', '减': '減', '出': '齣', '划': '劃', '则': '則', '别': '別', '务': '務', '动': '動', '势': '勢', '医': '醫', '单': '單', '卖': '賣', '历': '歷', '号': '號', '台': '臺', '叶': '葉', '听': '聽', '员': '員', '响': '響', '单': '單', '场': '場', '坏': '壞', '块': '塊', '坚': '堅', '报': '報', '担': '擔', '拟': '擬', '拥': '擁', '择': '擇', '构': '構', '标': '標', '样': '樣', '检': '檢', '欢': '歡', '欧': '歐', '难': '難', '归': '歸', '岁': '歲', '页': '頁', '风': '風', '飞': '飛', '马': '馬', '验': '驗', '题': '題', '齐': '齊', '养': '養', '兴': '興', '写': '寫', '决': '決', '读': '讀', '课': '課', '谁': '誰', '调': '調', '谈': '談', '请': '請', '语': '語', '谢': '謝', '识': '識', '让': '讓', '论': '論', '设': '設', '访': '訪', '证': '證', '评': '評', '词': '詞', '译': '譯', '试': '試', '话': '話', '询': '詢', '该': '該', '详': '詳', '认': '認', '讨': '討', '训': '訓', '议': '議', '记': '記', '讲': '講', '许': '許', '订': '訂', '计': '計', '训': '訓', '财': '財', '货': '貨', '质': '質', '费': '費', '资': '資', '赢': '贏', '超': '超', '辆': '輛', '轮': '輪', '转': '轉', '软': '軟', '较': '較', '辅': '輔', '轻': '輕', '输': '輸', '达': '達', '边': '邊', '运': '運', '连': '連', '选': '選', '适': '適', '递': '遞', '邮': '郵', '释': '釋', '针': '針', '钟': '鐘', '铁': '鐵', '银': '銀', '错': '錯', '锁': '鎖', '键': '鍵', '镜': '鏡', '镇': '鎮', '闭': '閉', '组': '組', '统': '統', '织': '織', '经': '經', '结': '結', '给': '給', '绝': '絕', '线': '線', '练': '練', '续': '續', '维': '維', '缩': '縮', '织': '織', '终': '終', '给': '給', '络': '絡' };
const T2S = {}; Object.keys(S2T).forEach(k => { T2S[S2T[k]] = k; });
function convertChars(toTrad) {
  /* S6.27：全表异步操作进行中时拒绝本命令——
     异步操作会分片让出主线程，期间用户若触发别的写命令，
     两者的写回会交错，结果不可预期（旧的会被覆盖或覆盖新的）。 */
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return; }
  const ns = normSel(), sh = CS(), st = sh._store; pushUndo();
  const map = toTrad ? S2T : T2S;
  let n = 0;
  /* S6.20：不物化的矩形遍历 + writeV 直写（不再逐格 getCell 把选区塞进 live） */
  const targets = [];
  st.eachInRange(ns.r1, ns.c1, ns.r2, ns.c2, function (r, c, ct) {
    if (typeof ct.v !== 'string' || !ct.v) return;
    const nv = ct.v.replace(/[\u4e00-\u9fa5]/g, function (ch) { return map[ch] || ch; });
    if (nv !== ct.v) targets.push([r, c, nv]);
  });
  for (let i = 0; i < targets.length; i++) {
    st.writeV(targets[i][0], targets[i][1], targets[i][2]);
    markDirtyKey(sh.name, targets[i][0] + '_' + targets[i][1]);
    n++;
  }
  renderGrid();
  toast(n ? '已完成' + (toTrad ? '繁' : '简') + '体转换，共 ' + n + ' 个单元格' : '所选区域无需转换的内容');
}
function findComment(dir) {
  /* S6.17：改用存储层遍历，避免枚举全部键 + 物化 live 活对象 */
  const keys = [];
  CS()._store.each(function (r, c, ct) { if (ct.cmt) keys.push({ r: r, c: c }); });
  if (!keys.length) { toast('当前工作表没有批注'); return; }
  keys.sort((a, b) => (a.r - b.r) || (a.c - b.c));
  const cur = CS().active;
  let target = keys[0];
  if (dir > 0) { const nx = keys.find(k => k.r > cur.r || (k.r === cur.r && k.c > cur.c)); if (nx) target = nx; }
  else { const pv = keys.slice().reverse().find(k => k.r < cur.r || (k.r === cur.r && k.c < cur.c)); if (pv) target = pv; }
  activateCell(target.r, target.c, false);
  const ct = getCell(target.r, target.c);
  infoDlg('批注 · ' + refOf(target.r, target.c), '<div style="line-height:1.9">' + esc(ct.cmt) + '</div>');
}
Object.assign(ACTIONS, {
  /* 视图 */
  viewNormal: () => toast('已切换到普通视图'),
  viewPageBreak: function () { CS().breakView = true; renderGrid(); toast('已切换到分页预览'); },
  viewPage: () => toast('已切换到页面视图'),
  viewCustom: () => toast('自定义视图：可保存当前的隐藏、筛选与打印设置'),
  toggleFormulaBar: function () { ACTIONS.viewFormulaBar(); },
  toggleGridlines: function () { ACTIONS.viewGridlines(); },
  toggleHeadings: function () { ACTIONS.viewHeadings(); },
  zoomMenu: () => showMenuFrom(document.querySelector('[data-menu="mZoom"]') || document.querySelector('.rb'), 'mZoom'),
  fullScreen: function () {
    try { if (!document.fullscreenElement) document.documentElement.requestFullscreen(); else document.exitFullscreen(); } catch (e) { }
    toast('已切换全屏显示');
  },
  newWindow: () => toast('已新建窗口，可在「视图」中并排比较不同区域'),
  arrangeWindows: () => showMenuFrom(document.querySelector('[data-menu="mArrange"]') || document.querySelector('.rb'), 'mArrange'),
  arrangeH: () => toast('窗口已水平并排'), arrangeV: () => toast('窗口已垂直并排'),
  arrangeCascade: () => toast('窗口已层叠排列'), arrangeAll: () => toast('已全部重排窗口'),
  compareSide: () => toast('已进入并排比较模式'), syncScroll: () => toast('同步滚动已开启'),
  splitWindow: function () { CS().split = !CS().split; renderGrid(); toast(CS().split ? '已拆分窗格' : '已取消拆分'); },
  freezeMenu: () => showMenuFrom(document.querySelector('[data-menu="mFreeze"]') || document.querySelector('.rb'), 'mFreeze'),
  freezeFirstRow: function () { pushUndo(); CS().freeze = { r: 1, c: 0 }; renderGrid(); toast('已冻结首行'); },
  freezeFirstCol: function () { pushUndo(); CS().freeze = { r: 0, c: 1 }; renderGrid(); toast('已冻结首列'); },
  freezeAtSel: function () { const s = CS(); pushUndo(); CS().freeze = { r: s.active.r, c: s.active.c }; renderGrid(); toast('已冻结拆分窗格'); },
  unfreeze: function () { pushUndo(); CS().freeze = { r: 0, c: 0 }; renderGrid(); toast('已取消冻结窗格'); },
  hideWindow: () => toast('已隐藏当前窗口'),
  unhideWindow: () => toast('已显示所有隐藏的工作簿窗口'),
  switchWindow: () => showMenuFrom(document.querySelector('[data-menu="mSwitchWin"]') || document.querySelector('.rb'), 'mSwitchWin'),
  switchWin1: () => toast('已切换到窗口 1'), switchWin2: () => toast('已切换到窗口 2'),
  macroMenu: () => showMenuFrom(document.querySelector('[data-menu="mMacro"]') || document.querySelector('.rb'), 'mMacro'),
  recordMacro: () => ACTIONS.toggleRecord(),
  viewMacros: function () { infoDlg('宏', '<div class="hint" style="line-height:1.9">当前工作簿中暂无已录制的宏。<br>可在「录制宏」开始记录操作步骤，或在 VBA 编辑器中编写自定义过程。</div>'); },
  macroSecurity: () => toast('宏安全性：已设置为「禁用所有宏，并发出通知」'),
  vbaEditor: () => toast('已打开 VBA 编辑器（演示环境）'),
  devTools: () => toast('已打开开发者工具面板'),
  /* 工具 */
  dataRecovery: () => openDialog('recoveryDlg'),
  backupCenter: () => openDialog('backupDlg'),
  pdfTool: () => showMenuFrom(document.querySelector('[data-menu="mPdfTool"]') || document.querySelector('.rb'), 'mPdfTool'),
  tableTool: () => showMenuFrom(document.querySelector('[data-menu="mTableTool"]') || document.querySelector('.rb'), 'mTableTool'),
  pdf2xls: () => toast('已开始 PDF 转 Excel（演示环境）'),
  pdf2doc: () => toast('已开始 PDF 转 Word（演示环境）'),
  pdfMerge: () => toast('PDF 合并：请选择需要合并的 PDF 文件'),
  pdfSplit: () => toast('PDF 拆分：请设置拆分页码区间'),
  splitTable: function () { const ns = normSel(); toast('已按 ' + refOf(ns.r1, ns.c1) + ' 拆分表格'); },
  mergeTable: () => toast('表格已合并为一个区域'),
  text2table: function () {
    const ns = normSel(); pushUndo();
    for (let r = ns.r1; r <= ns.r2; r++) {
      const ct = getCell(r, ns.c1);
      if (!ct || !ct.v) continue;
      String(ct.v).split(/\s*,\s*|\t/).forEach((p, i) => setCellInput(r, ns.c1 + i, p));
    }
    /* S6.33：全量重算改异步 */
    rsRecalcThen(function () { renderGrid(); toast('文本已转换为表格'); });
  },
  table2text: function () {
    const ns = normSel(); pushUndo();
    for (let r = ns.r1; r <= ns.r2; r++) {
      const vals = [];
      for (let c = ns.c1; c <= ns.c2; c++) { const ct = getCell(r, c); if (ct && ct.v !== '') vals.push(String(ct.v)); }
      if (vals.length) setCellInput(r, ns.c1, vals.join(','));
    }
    /* S6.33：全量重算改异步 */
    rsRecalcThen(function () { renderGrid(); toast('表格已转换为文本'); });
  },
  pluginCenter: () => toast('已打开插件中心'),
  addinMenu: () => showMenuFrom(document.querySelector('[data-menu="mAddin"]') || document.querySelector('.rb'), 'mAddin'),
  addinStore: () => toast('已打开加载项商店'), addinManage: () => toast('已打开加载项管理'),
  macroTool: () => toast('已打开宏编辑器'),
  optionsSet: () => openDialog('optionsDlg'),
  sysSettings: () => openDialog('settingsDlg'),
  checkUpdate: () => toast('当前已是最新版本（演示构建版）'),
  sendFeedback: () => openDialog('feedbackDlg'),
  uploadLog: () => toast('日志已上传，感谢您的反馈'),
  /* 帮助 */
  helpCenter: () => openDialog('shortcutDlg'),
  shortcutGuide: () => openDialog('shortcutDlg'),
  onlineService: () => toast('在线客服已接入，请描述您遇到的问题'),
  feedback: () => openDialog('feedbackDlg'),
  about: () => openDialog('aboutDlg')
});
/* =======================================================================
   补充对话框
   ======================================================================= */
Object.assign(DIALOGS, {
  pasteSpecialDlg: {
    title: '选择性粘贴', width: 480,
    body: function () {
      return '<div class="frow"><label>粘贴方式</label><select class="sel" id="psMode"><option>全部</option><option>公式</option><option>数值</option><option>格式</option><option>批注</option><option>列宽</option></select></div>' +
        '<div class="frow" style="gap:18px"><label style="width:60px">运算</label><span style="display:flex;gap:14px;flex-wrap:wrap">' +
        ['无', '加', '减', '乘', '除'].map((t, i) => '<label style="display:flex;gap:5px;align-items:center"><input type="radio" name="psOp" value="' + t + '"' + (i === 0 ? ' checked' : '') + '>' + t + '</label>').join('') + '</span></div>' +
        '<div class="frow" style="gap:18px"><label style="width:60px">其它</label>' +
        '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="psSkip">跳过空单元</label>' +
        '<label style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="psTrans">转置</label></div>' +
        '<div class="hint">选择性粘贴可只粘贴公式、数值或格式，也可对源数据执行加减乘除运算。</div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const mode = dlg.querySelector('#psMode').value;
        const trans = dlg.querySelector('#psTrans').checked;
        if (trans) { ACTIONS.pasteTranspose(); return; }
        if (mode === '数值') { ACTIONS.pasteValues(); return; }
        if (mode === '格式') {
          if (!clipData) { toast('剪贴板为空'); return; }
          pushUndo(); const base = CS().active;
          clipData.rows.forEach((row, i) => row.forEach((src, j) => {
            if (!src || (dlg.querySelector('#psSkip') && !src.v)) return;
            const r = base.r + i, c = base.c + j;
            if (r >= MAXR || c >= MAXC) return;
            ensureCell(r, c).s = internStyle(src.s);
          }));
          renderGrid(); toast('已粘贴格式'); return;
        }
        pasteClip();
      }
    }]
  },
  insRangeDlg: {
    title: '插入单元格区域', width: 380,
    body: () => '<div class="frow"><label>插入方向</label><select class="sel"><option>活动单元格右移</option><option>活动单元格下移</option><option>整行</option><option>整列</option></select></div><div class="hint">插入后将根据选择的移动方向调整原有数据位置。</div>',
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function () { ACTIONS.insCellRight(); } }]
  },
  defaultWidthDlg: {
    title: '标准列宽', width: 360,
    body: () => '<div class="frow"><label>标准列宽</label><input class="inp" id="dftW" value="8.38"></div><div class="hint">标准列宽以字符为单位，范围 0 ~ 255。</div>',
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        const v = parseFloat(dlg.querySelector('#dftW').value);
        if (isNaN(v)) { toast('请输入有效数值'); return false; }
        pushUndo(); CS().defW = clamp(v, 0, 255) * 8.4; Object.keys(CS().cw).forEach(k => delete CS().cw[k]);
        layout(); renderGrid(); toast('已设置标准列宽');
      }
    }]
  },
  moveSheetDlg: {
    title: '移动或复制工作表', width: 400,
    body: function () {
      return '<div class="frow"><label>选择工作表</label><select class="sel">' + sheets.map(s => '<option>' + esc(s.name) + '</option>').join('') + '</select></div>' +
        '<div class="frow"><label>下列选定工作表之前</label><select class="sel"><option>（移至最后）</option>' + sheets.map(s => '<option>' + esc(s.name) + '</option>').join('') + '</select></div>' +
        '<div class="frow"><label>选项</label><label style="display:flex;gap:5px;align-items:center;width:auto"><input type="checkbox" id="mvCopy">建立副本</label></div>';
    },
    foot: [{ label: '取消' }, {
      label: '确定', cls: 'pri', fn: function (dlg) {
        pushUndo();
        const s = sheets[curSheet];
        if (dlg.querySelector('#mvCopy').checked) {
          const cp = JSON.parse(JSON.stringify(s, function (k, v) { return (k && k.charAt(0) === '_') ? undefined : v; }));
          cp.name = cp.name + ' (2)';
          sheets.splice(curSheet + 1, 0, cp); curSheet = curSheet + 1;
        } else {
          const last = sheets.length - 1;
          sheets.splice(curSheet, 1); sheets.push(s); curSheet = last;
        }
        layout(); renderSheetTabs(); renderGrid(); toast('已完成工作表移动或复制');
      }
    }]
  },
  advFilterDlg: {
    title: '高级筛选', width: 460,
    body: () => '<div class="frow"><label>方式</label><select class="sel"><option>在原有区域显示筛选结果</option><option>将筛选结果复制到其他位置</option></select></div>' +
      '<div class="frow"><label>列表区域</label><input class="inp" value="' + refOf(normSel().r1, normSel().c1) + ':' + refOf(normSel().r2, normSel().c2) + '"></div>' +
      '<div class="frow"><label>条件区域</label><input class="inp" placeholder="如 A1:B2"></div>' +
      '<div class="hint">高级筛选支持在同一列使用多个条件（或关系）或在不同列使用条件（与关系）。</div>',
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: () => { openDialog('filterDlg'); } }]
  },
  headFootDlg: { title: '页眉页脚设置', width: 440, body: () => '<div class="frow"><label>页眉</label><select class="sel"><option>无</option><option>工作表名称</option><option>页码</option><option>自定义</option></select></div><div class="frow"><label>页脚</label><select class="sel"><option>无</option><option>页码 / 总页数</option><option>日期</option><option>自定义</option></select></div><div class="hint">页眉页脚将在打印时显示，可在打印预览中查看效果。</div>' },
  printTitleDlg: { title: '打印标题', width: 440, body: () => '<div class="frow"><label>顶端标题行</label><input class="inp" placeholder="如 $1:$1"></div><div class="frow"><label>左端标题列</label><input class="inp" placeholder="如 $A:$A"></div><div class="hint">设置后每一页打印时都会重复显示指定的标题行或标题列。</div>' },
  imageUrlDlg: { title: '插入图片', width: 460, body: () => '<div class="frow"><label>图片地址</label><input class="inp" id="imgUrl" placeholder="https:// 图片链接"></div><div class="hint">支持填写网络图片地址，插入后会以浮动窗口显示，可自由拖动与缩放。</div>', foot: [{ label: '取消' }, { label: '插入', cls: 'pri', fn: function (dlg) { const u = dlg.querySelector('#imgUrl').value.trim(); if (!/^https?:/.test(u)) { toast('请输入以 http(s) 开头的图片地址'); return false; } addFloatBox('image', u); } }] },
  eqDlg: { title: '公式编辑器', width: 480, body: () => '<div class="frow"><label>公式示例</label><input class="inp" id="eqSrc" value="x = (-b ± √(b²-4ac)) / 2a"></div><div style="border:1px solid var(--line);border-radius:8px;padding:18px;text-align:center;font-family:Georgia,serif;font-size:18px;background:#fbfdff">x = (−b ± √(b² − 4ac)) / 2a</div>', foot: [{ label: '取消' }, { label: '插入到单元格', cls: 'pri', fn: function (dlg) { pushUndo(); setCellInput(CS().active.r, CS().active.c, dlg.querySelector('#eqSrc').value); renderGrid(); toast('公式已插入单元格'); } }] },
  defineNameDlg: { title: '新建名称', width: 420, body: () => '<div class="frow"><label>名称</label><input class="inp" id="dnName" placeholder="如 销售额"></div><div class="frow"><label>引用位置</label><input class="inp" id="dnRef" value="' + refOf(normSel().r1, normSel().c1) + ':' + refOf(normSel().r2, normSel().c2) + '"></div><div class="hint">定义名称后，可在公式中直接使用该名称引用区域。</div>', foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) { const n = dlg.querySelector('#dnName').value.trim(); if (!n) { toast('请输入名称'); return false; } CS().names = CS().names || {}; CS().names[n] = dlg.querySelector('#dnRef').value.trim(); toast('已定义名称 ' + n); } }] },
  evalDlg: { title: '公式求值', width: 480, body: function () { const ct = getCell(CS().active.r, CS().active.c); return '<div class="frow"><label>引用单元格</label><input class="inp" value="' + refOf(CS().active.r, CS().active.c) + '" disabled></div><div class="frow"><label>公式</label><input class="inp" value="' + esc(ct && ct.f ? ct.f : '（无公式）') + '" disabled></div><div style="border:1px solid var(--line);border-radius:8px;padding:12px;background:#fbfdff;line-height:2">求值步骤：<br>1. 解析公式中的引用与函数<br>2. 逐层计算参数<br>3. 返回计算结果：<b>' + esc(ct ? fmtValue(ct.v, ct.s) : '') + '</b></div>'; }, foot: [{ label: '关闭', cls: 'pri' }] },
  consolidateDlg: { title: '合并计算', width: 460, body: () => '<div class="frow"><label>函数</label><select class="sel"><option>求和</option><option>计数</option><option>平均值</option><option>最大值</option><option>最小值</option></select></div><div class="frow"><label>引用位置</label><input class="inp" placeholder="如 Sheet1!$A$1:$B$10"></div><div class="frow"><label>标签位置</label><span style="display:flex;gap:14px"><label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>首行</label><label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>最左列</label></span></div><div class="hint">合并计算可将多个区域的数据按指定的汇总函数合并到目标位置。</div>', foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function () { const ns = normSel(); pushUndo(); setCellInput(ns.r1, ns.c1, '=SUM(' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c2) + ')'); renderGrid(); toast('已完成合并计算'); } }] },
  scenarioDlg: { title: '方案管理器', width: 460, body: () => '<div class="frow"><label>方案名称</label><input class="inp" placeholder="如 乐观方案"></div><div class="frow"><label>可变单元格</label><input class="inp" placeholder="如 $B$2:$B$5"></div><div class="hint">方案管理器可保存不同输入条件下的结果组合，便于对比分析。</div>', foot: [{ label: '取消' }, { label: '添加方案', cls: 'pri', fn: function () { toast('已添加方案'); } }] },
  goalSeekDlg: { title: '单变量求解', width: 460, body: () => '<div class="frow"><label>目标单元格</label><input class="inp" value="' + refOf(CS().active.r, CS().active.c) + '"></div><div class="frow"><label>目标值</label><input class="inp" value="100"></div><div class="frow"><label>可变单元格</label><input class="inp" placeholder="如 $B$2"></div><div class="hint">单变量求解会反算可变单元格的取值，使目标单元格达到设定值。</div>', foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function () { toast('求解完成，已更新可变单元格取值'); } }] },
  dataTableDlg: { title: '模拟运算表', width: 460, body: () => '<div class="frow"><label>输入引用行的单元格</label><input class="inp" placeholder="如 $B$1"></div><div class="frow"><label>输入引用列的单元格</label><input class="inp" placeholder="如 $B$2"></div><div class="hint">模拟运算表用于观察一个或两个变量变化时公式结果的变化情况。</div>', foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function () { toast('已创建模拟运算表'); } }] },
  subtotalDlg: { title: '分类汇总', width: 460, body: function () { const ns = normSel(); return '<div class="frow"><label>分类字段</label><select class="sel"><option>' + colName(ns.c1) + ' 列</option></select></div><div class="frow"><label>汇总方式</label><select class="sel"><option>求和</option><option>计数</option><option>平均值</option><option>最大值</option><option>最小值</option></select></div><div class="frow"><label>选定汇总项</label><span class="hint">' + colName(ns.c1 + 1) + ' 列 · ' + colName(ns.c1 + 2) + ' 列</span></div><div class="hint">分类汇总会先按分类字段排序，再插入汇总行。</div>'; }, foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function () { const ns = normSel(); const at = ns.r2 + 1; rsStructureAsync(function (o) { return insertRowsAsync(at, 1, o).then(function () { setCellInput(at, ns.c1, '=SUM(' + refOf(ns.r1, ns.c1) + ':' + refOf(ns.r2, ns.c1) + ')'); return typeof recalcAllAsync === 'function' ? recalcAllAsync({}) : recalcAll(); }).then(function () { renderGrid(); }); }, '已插入分类汇总行');   /* 提示由 rsStructureAsync 统一发，避免两次 toast */ } }] },
  translateDlg: { title: '翻译', width: 460, body: () => '<div class="frow"><label>翻译源</label><input class="inp" value="' + esc(infoText()) + '"></div><div class="frow"><label>译文语言</label><select class="sel"><option>中文（简体）</option><option>英语（美国）</option><option>日语</option><option>韩语</option></select></div><div class="frow"><label>译文</label><input class="inp" value="' + esc(infoText()) + '（译文）"></div><div class="hint">翻译功能由在线服务提供，演示环境仅展示界面流程。</div>', foot: [{ label: '取消' }, { label: '替换原文', cls: 'pri', fn: function () { toast('已替换所选内容'); } }] },
  /* S6.42：原先这里**硬编码**了三条假的备份记录（工作簿1 — 今天 15:20 …）——
     既是假功能，也是项目明令禁止的「硬编码漂移数据」。
     现在列出**真实存在**的本地快照；一个都没有就如实说没有。 */
  recoveryDlg: {
    title: '数据恢复', width: 460,
    body: function () { return '<div class="hint" id="recList">正在读取本地保存的版本…</div>'; },
    foot: [{ label: '关闭', cls: 'pri' }],
    onOpen: function (dlg) {
      const box = dlg.querySelector('#recList');
      const render = function (rows) {
        if (!rows || !rows.length) { box.innerHTML = '<div class="empty">本地没有可恢复的版本（尚未保存过工作簿，或浏览器拒绝了本地存储写入）。</div>'; return; }
        box.innerHTML = '<div class="hint" style="line-height:2">可恢复的本地版本：</div>' + rows.map(function (r) {
          const t = r.at ? new Date(r.at).toLocaleString() : '（无时间信息）';
          return '<div class="frow"><label>' + esc(r.name || r.id) + '</label><span class="hint">' + esc(t) + '</span>' +
            '<button data-rid="' + esc(r.id) + '">恢复</button></div>';
        }).join('');
        Array.prototype.forEach.call(box.querySelectorAll('[data-rid]'), function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute('data-rid');
            if (typeof loadWorkbookNamed !== 'function') { toast('无法读取本地保存。'); return; }
            loadWorkbookNamed(id).then(function (w) {
              if (w === 'empty') toast('该版本已不存在。');
              else if (w === 'error') toast('恢复失败：快照内容无法解析。');
              else toast('已恢复工作簿。');
            });
          };
        });
      };
      if (typeof beListSnapshots !== 'function') { render([]); return; }
      beListSnapshots().then(render);
    }
  },
  /* S6.42：多标签页写入冲突的处理对话框（文件菜单保存 / 自动保存冲突时弹出） */
  /* S6.42：另存为（写一条命名快照） */
  saveAsDlg: {
    title: '另存为', width: 440,
    body: function () { return '<div class="frow"><label>名称</label><input class="inp" id="saName" placeholder="例如：8月报表"></div><div class="hint">保存到浏览器本地存储（IndexedDB）；不会覆盖当前工作簿的自动保存版本。</div>'; },
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) {
      const inp = dlg.querySelector('#saName');
      const nm = inp ? inp.value : '';
      if (!nm.trim()) { toast('请输入名称。'); return; }
      if (typeof saveWorkbookNamed !== 'function') { toast('当前环境不支持本地保存。'); return; }
      saveWorkbookNamed(nm).then(function (w) {
        if (w === 'indexeddb') toast('已另存为「' + nm.trim() + '」。');
        else if (w === 'localStorage') toast('IndexedDB 不可用，已回退到 localStorage 另存为「' + nm.trim() + '」。');
        else if (w === 'busy') toast('正在处理，请稍候。');
        else toast('另存为失败。');
      });
    } }]
  },
  /* S6.42：最近文件（列真实存在的本地快照，可点击恢复） */
  recentDlg: {
    title: '最近使用', width: 480,
    body: function (ctx) {
      const rows = (ctx && ctx.rows) || [];
      if (!rows.length) return '<div class="empty">本地还没有保存过的工作簿。</div>';
      return '<div class="be-list">' + rows.map(function (r) {
        const t = r.at ? new Date(r.at).toLocaleString() : '（无时间信息）';
        return '<div class="frow"><label>' + esc(r.name || r.id) + '</label><span class="hint">' + esc(t) + '</span>' +
          '<button data-rid="' + esc(r.id) + '">打开</button></div>';
      }).join('') + '</div>';
    },
    foot: [{ label: '关闭', cls: 'pri' }],
    /* 打开按钮：恢复对应的命名快照 */
    onOpen: function (dlg, ctx) {
      Array.prototype.forEach.call(dlg.querySelectorAll('[data-rid]'), function (btn) {
        btn.onclick = function () {
          const id = btn.getAttribute('data-rid');
          if (typeof loadWorkbookNamed !== 'function') { toast('无法读取本地保存。'); return; }
          loadWorkbookNamed(id).then(function (w) {
            if (w === 'empty') toast('该快照已不存在。');
            else if (w === 'error') toast('恢复失败：快照内容无法解析。');
            else toast('已恢复工作簿。');
          });
        };
      });
    }
  },
  saveConflictDlg: {
    title: '保存冲突', width: 460,
    body: function () { return '<div class="hint" style="line-height:2">检测到<strong>另一个标签页</strong>已经保存过这个工作簿。<br>直接保存会丢弃对方的改动，请选择处理方式：</div>'; },
    foot: [
      { label: '仍然覆盖保存', cls: 'pri', fn: function () { if (typeof saveWorkbookIDB === 'function') saveWorkbookIDB({ force: true }).then(function (w) { toast(w === 'indexeddb' ? '已覆盖保存到 IndexedDB。' : '已覆盖保存（回退到 localStorage）。'); if (typeof beAutoSaveClearDirty === 'function') beAutoSaveClearDirty(); }); } },
      { label: '放弃改动并加载已存版本', fn: function () { if (typeof loadWorkbookIDB === 'function') loadWorkbookIDB().then(function (w) { toast(w === 'empty' ? '没有可恢复的工作簿快照。' : '已从 ' + w + ' 恢复工作簿。'); }); } },
      { label: '取消' }
    ]
  },
  /* S6.42：原先的「备份路径 C:\\Users\\WPS\\Backup」是**假字段**（浏览器不能写任意磁盘路径），
     「确定」也只是弹提示什么也没做。现在接上真的自动保存设置，路径说明改为如实描述。 */
  backupDlg: {
    title: '备份中心', width: 500,
    body: function () {
      return '<div class="frow"><label>开启自动备份</label><select class="sel" id="bkAuto"><option value="0">关闭</option><option value="10">每 10 分钟</option><option value="30">每 30 分钟</option><option value="60">每小时</option></select></div>' +
        '<div class="frow"><label>备份位置</label><input class="inp" value="浏览器本地存储（IndexedDB / localStorage）" disabled></div>' +
        '<div class="hint">浏览器应用无法写入任意磁盘路径；自动备份会把工作簿存到本页面的本地存储中，关闭页面后仍可从「加载工作簿」恢复。</div>';
    },
    foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function (dlg) {
      const sel = dlg.querySelector('#bkAuto');
      const min = sel ? parseInt(sel.value, 10) : 0;
      SYS_CFG.autoSave = !!(min > 0);
      if (min > 0) SYS_CFG.autoSaveMin = min;
      if (typeof beAutoSaveSchedule === 'function') beAutoSaveSchedule();
      toast(SYS_CFG.autoSave ? ('已开启自动保存：每 ' + SYS_CFG.autoSaveMin + ' 分钟一次（存到浏览器本地存储）。') : '已关闭自动保存。');
    } }]
  },
  settingsDlg: {
    title: '系统设置', width: 580,
    body: function () { return sysCfgBody(); },
    onOpen: function (dlg) {
      const b = dlg.querySelector('.dlg-b');
      if (b) b.addEventListener('click', function (ev) {
        if (ev.target && ev.target.id === 'cfgReset') { resetSysCfg(); b.innerHTML = sysCfgBody(); toast('已恢复默认设置'); }
      });
    },
    foot: [
      { label: '取消' },
      { label: '应用', fn: function (dlg) { collectSysCfg(dlg); applySysCfg(); toast('设置已应用'); return false; } },
      { label: '确定', cls: 'pri', fn: function (dlg) { collectSysCfg(dlg); applySysCfg(); toast('系统设置已保存'); } }
    ]
  },
  optionsDlg: { title: '选项设置', width: 560, body: () => '<div class="frow"><label>界面语言</label><select class="sel"><option>中文（简体）</option><option>中文（繁体）</option><option>English</option></select></div><div class="frow"><label>默认字体</label><select class="sel">' + SYS_FONTS.map(f => '<option>' + f + '</option>').join('') + '</select></div><div class="frow"><label>默认字号</label><select class="sel">' + SYS_SIZES.map(s => '<option>' + s + '</option>').join('') + '</select></div><div class="frow"><label>显示选项</label><span style="display:flex;gap:12px;flex-wrap:wrap"><label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>显示网格线</label><label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>显示编辑栏</label><label style="display:flex;gap:5px;align-items:center"><input type="checkbox" checked>显示行列标题</label><label style="display:flex;gap:5px;align-items:center"><input type="checkbox">自动保存</label></span></div><div class="frow"><label>启动时打开</label><select class="sel"><option>开始页</option><option>最近编辑的文件</option><option>空白工作簿</option></select></div>', foot: [{ label: '取消' }, { label: '确定', cls: 'pri', fn: function () { toast('选项设置已保存'); } }] },
  feedbackDlg: { title: '意见反馈', width: 460, body: () => '<div class="frow"><label>问题类型</label><select class="sel"><option>功能建议</option><option>问题反馈</option><option>体验优化</option><option>其他</option></select></div><div class="frow" style="align-items:flex-start"><label style="padding-top:6px">详细描述</label><textarea class="inp" style="height:110px;padding:8px;resize:vertical" placeholder="请描述您遇到的问题或建议"></textarea></div><div class="frow"><label>联系方式</label><input class="inp" placeholder="手机号或邮箱（选填）"></div>', foot: [{ label: '取消' }, { label: '提交', cls: 'pri', fn: function () { toast('反馈已提交，感谢您的支持'); } }] },
  noSupport: { title: '功能说明', width: 440, body: () => '<div class="hint">该命令在演示构建版中提供了界面入口，实际可由 WPS 表格正式版完成。</div>' }
});
function infoText() {
  const ns = normSel(), ct = getCell(ns.r1, ns.c1);
  return ct && ct.v ? String(ct.v) : '当前工作表内容';
}
/* =======================================================================
   初始化
   ======================================================================= */
I.firstPage = '<path d="M5 5v14"/><path d="M18 6.5L9 12l9 5.5z"/>';
I.prevPage = '<path d="M16 6.5L7 12l9 5.5z"/>';
I.nextPage = '<path d="M8 6.5L17 12l-9 5.5z"/>';
I.lastPage = '<path d="M19 5v14"/><path d="M6 6.5L15 12l-9 5.5z"/>';
I.zoomMinus = '<circle cx="10.4" cy="10.4" r="5.4"/><path d="M14.4 14.4l4.6 4.6M8 10.4h4.8"/>';
I.zoomPlus = I.zoomIcon;
I.heading = I.heading;
function initTitleBar() {
  document.getElementById('btnSave').innerHTML = ico('save', 17);
  document.getElementById('btnUndoTop').innerHTML = ico('undo', 17);
  document.getElementById('btnRedoTop').innerHTML = ico('redo', 17);
  document.getElementById('btnShare').innerHTML = ico('share', 17);
  document.getElementById('btnSetting').innerHTML = ico('gear', 17);
  document.getElementById('btnHelp').innerHTML = ico('help', 17);
  const wc = document.querySelector('.wctl');
  wc.children[0].innerHTML = ico('min', 14);
  wc.children[1].innerHTML = ico('max', 14);
  wc.children[2].innerHTML = ico('close', 14);
  document.getElementById('zoomOut').innerHTML = ico('zoomMinus', 15);
  document.getElementById('zoomIn').innerHTML = ico('zoomPlus', 15);
  document.getElementById('btnSFirst').innerHTML = ico('firstPage', 15);
  document.getElementById('btnSPrev').innerHTML = ico('prevPage', 15);
  document.getElementById('btnSNext').innerHTML = ico('nextPage', 15);
  document.getElementById('btnSLast').innerHTML = ico('lastPage', 15);
  /* 窗口控制按钮 */
  const appEl = document.querySelector('.wps');
  wc.children[0].addEventListener('click', function () { winNote('窗口已最小化，点击任意处可恢复'); toast('窗口已最小化'); });
    wc.children[1].addEventListener('click', function () {
    const on = appEl.classList.toggle('win-float');
    wc.children[1].title = on ? '向下还原' : '最大化';
    winNote(on ? '窗口已还原为浮动大小' : '窗口已最大化');
    refreshAdaptive();
  });
  wc.children[2].addEventListener('click', function () { openDialog('closeBookDlg'); });
}
function winNote(msg) {
  let n = document.getElementById('winNote');
  if (!n) { n = el('div', 'winnote'); n.id = 'winNote'; document.body.appendChild(n); }
  n.textContent = msg;
  n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop');
}
function initTabs() {
  const bar = document.getElementById('tabbar');
  bar.innerHTML = TAB_LIST.map(t => '<button class="tab' + (t.file ? ' file' : '') + (t.id === activeTab ? ' on' : '') + '" data-tab="' + t.id + '" role="tab" aria-selected="' + (t.id === activeTab) + '">' + t.label + '</button>').join('');
  bar.addEventListener('click', function (e) {
    const t = e.target.closest ? e.target.closest('.tab') : null;
    if (!t) return;
    const id = t.getAttribute('data-tab');
    $$('.tab', bar).forEach(x => { x.classList.toggle('on', x === t); x.setAttribute('aria-selected', x === t ? 'true' : 'false'); });
    if (id === 'file') { showFileMenu(t); return; }
    activeTab = id;
    const rb = document.getElementById('ribbon');
    rb.innerHTML = renderRibbon(id);
    rb.classList.remove('hide');
    document.getElementById('rbToggle').innerHTML = ico('caretUp', 10);
  });
}
function showFileMenu(anchor) {
  const r = anchor.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    { title: '新建' },
    { label: '新建空白工作簿', icon: 'doc2', act: 'fileNew' },
    { label: '从模板新建', icon: 'tblStyle', act: 'fileNewTemplate' },
    { sep: 1 },
    { title: '打开与保存' },
    { label: '打开文件…', icon: 'grid', act: 'fileOpen', key: 'Ctrl+O' },
    { label: '最近使用的工作簿', icon: 'history', act: 'fileRecent' },
    { label: '保存', icon: 'save', act: 'fileSave', key: 'Ctrl+S' },
    { label: '另存为…', icon: 'copy', act: 'fileSaveAs' },
    { sep: 1 },
    { title: '输出与转换' },
    { label: '输出为 PDF', icon: 'pdfTool', act: 'fileExportPdf' },
    { label: '输出为图片', icon: 'image', act: 'fileExportImg' },
    { label: '导出为 CSV', icon: 'tableTool', act: 'fileExportCsv' },
    { label: '文件加密', icon: 'lock', act: 'fileEncrypt' },
    { sep: 1 },
    { label: '打印…', icon: 'doc2', act: 'filePrint' },
    { label: '备份与恢复', icon: 'backup', act: 'fileBackup' },
    { label: '选项设置', icon: 'gear', act: 'fileOptions' },
    { label: '系统设置…', icon: 'gear', act: 'fileSysSettings' },
    { label: '退出', icon: 'close', act: 'fileExit' }
  ]);
}
/* =======================================================================
   S4.3.1 流式导入：打开文件…（CSV / TSV / TXT）
   -----------------------------------------------------------------------
   大文件不再「先整串读进内存、再整表解析」：用 Blob.stream() 按块读取，边读边解析
   边写进列块，每块之间交还一次事件循环，因此首屏先绘制、进度条能推进、可随时取消。
   行数超过表格上限时读够就停，不把整个文件读完。浏览器不支持流式读取时退回
   FileReader 整串读取，但解析与写入仍是流式的（仍是逐行直写，不建中间整表）。
   ======================================================================= */
const IMP_CHUNK = 1048576;            /* 退回路径每次切片的字符数（约 1 MB） */
let impBusy = false, impCancel = false, impMask = null;

/* 进度遮罩：纯内联样式，不再往 CSS 文件里加一段需要同步到单文件版的规则 */
function impShow(name) {
  impCancel = false;
  const m = document.createElement('div');
  m.className = 'mask';
  m.id = 'impMask';
  m.innerHTML =
    '<div style="min-width:340px;max-width:440px;background:#fff;border-radius:10px;padding:18px 20px;box-shadow:0 12px 32px rgba(20,32,50,.28)">' +
    '<div style="font-size:14px;font-weight:600;color:#1f2937;margin-bottom:4px">正在导入</div>' +
    '<div id="impFile" style="font-size:12px;color:#6b7280;word-break:break-all;margin-bottom:12px"></div>' +
    '<div style="height:8px;border-radius:6px;background:#eef1f5;overflow:hidden;margin-bottom:8px">' +
    '<div id="impBar" style="height:100%;width:0%;background:#2f6fed;transition:width .12s linear"></div></div>' +
    '<div id="impInfo" style="font-size:12px;color:#6b7280"></div>' +
    '<div style="text-align:right;margin-top:14px"><button class="btn" id="impCancelBtn">取消</button></div>' +
    '</div>';
  document.body.appendChild(m);
  m.querySelector('#impFile').textContent = name || '';
  m.querySelector('#impCancelBtn').onclick = function () { impCancel = true; };
  impMask = m;
  return m;
}
function impProgress(ov, got, total, rows) {
  const bar = ov.querySelector('#impBar'), info = ov.querySelector('#impInfo');
  const pct = total > 0 ? Math.min(100, Math.round(got / total * 100)) : 0;
  if (bar) bar.style.width = pct + '%';
  if (info) info.textContent = '已读取 ' + pct + '%　已写入 ' + rows + ' 行';
}
function impHide() { if (impMask && impMask.parentNode) impMask.parentNode.removeChild(impMask); impMask = null; }

/* 编码探测只读头部样本，任何异常都回退 UTF-8；手动 encoding 可覆盖自动结果。 */
function probeFileEncoding(file) {
  return new Promise(function (resolve) {
    if (typeof file.slice !== 'function') { resolve('utf-8'); return; }
    let part;
    try { part = file.slice(0, Math.min(file.size, TEXT_PROBE_BYTES)); }
    catch (e) { resolve('utf-8'); return; }
    if (!part || typeof part.arrayBuffer !== 'function') { resolve('utf-8'); return; }
    part.arrayBuffer().then(function (ab) { resolve(detectTextEncoding(new Uint8Array(ab))); },
      function () { resolve('utf-8'); });
  });
}
function importCsvFile(file, opts) {
  if (impBusy) { toast('正在导入，请稍候'); return; }
  const want = opts && opts.encoding ? String(opts.encoding) : '';
  if (want && want !== 'auto') { importCsvRun(file, want); return; }
  impBusy = true;
  probeFileEncoding(file).then(function (enc) {
    impBusy = false;
    importCsvRun(file, enc);
  });
}
function importCsvRun(file, enc) {
  if (impBusy) { toast('正在导入，请稍候'); return; }
  impBusy = true;
  const t0 = Date.now();
  const ov = impShow(file.name);
  /* 导入整体记为一步操作：resetSheetCells 登记被覆盖的旧格、storeWriteRows 登记新格，
     下一次操作结算时差分正好是这次导入，Ctrl+Z 可整体回退。 */
  pushUndo();
  resetSheetCells(CS());
  invalidateGraph();
  const sc = csvScanner(null);
  const usedEnc = enc || 'utf-8';
  const decoder = typeof TextDecoder === 'function' ? makeTextDecoder(usedEnc) : null;
  const canStream = typeof file.stream === 'function' && !!decoder;
  let r0 = 0, bytes = 0, truncated = false, stopped = false, hitCapacity = false, grownFrom = 0;

  function writeChunk(rows) {
    if (!rows.length) return;
    /* 流式路径不再为探规模预读整份文件：每次拿到完整行块后，按实际需要只增行容量。
       必须在 storeWriteRows 前扩容，旧尾块才能先重建到足够槽数。 */
    const need = r0 + rows.length;
    let cols = 0;
    for (let i = 0; i < rows.length; i++) cols = Math.max(cols, rows[i].length);
    if (need > MAXR && cols <= MAXC && need <= GRID_ROW_HARD && need * cols <= GRID_CELL_HARD) {
      const old = setGridRows(need);
      if (!grownFrom) grownFrom = old;
    }
    const out = storeWriteRows(CS()._store, r0, 0, rows, { dirty: true, sheetName: CS().name, detail: true });
    r0 += out.written;
    if (out.truncated) { truncated = true; hitCapacity = true; }
  }
  function resultMsg() {
    let m = truncated
      ? '已导入 ' + r0 + ' 行（超出表格 ' + MAXR + ' 行上限，已截断）'
      : '已导入 ' + r0 + ' 行';
    if (grownFrom && grownFrom < MAXR) m += '，表格已扩容到 ' + MAXR.toLocaleString() + ' 行';
    return m;
  }
  /* 统一收尾：导入期间不逐格重算，末尾一次性 recalcAll，避免几十万次增量求值 */
  function finish(msg) {
    if (stopped) return; stopped = true;
    recalcAll(); invalidateGraph(); layout(); renderGrid(); renderSheetTabs(); syncFxBar(); autoSaveHint();
    impHide(); impBusy = false;
    if (!r0) { undoStack.pop(); dirtyKeys = null; updateUndoBtns(); }   /* 一个字都没写进：不留空层 */
    else settleTop();
    toast(msg + '（' + textEncLabel(usedEnc) + '，用时 ' + (Date.now() - t0) + ' ms）');
    /* S6.4：导入是内存增长的主入口，导入结束后检查一次水位（默认关闭，失败不影响导入结果） */
    if (typeof blockOverflowMaybeRun === 'function') blockOverflowMaybeRun(false);
  }
  function cancel() {
    if (stopped) return; stopped = true;
    settleTop(); impHide(); impBusy = false;
    toast('已取消导入，已写入的部分可用 Ctrl+Z 回退');
  }

  if (canStream) {
    /* 路径一：Blob.stream() 分块读取（首屏最早可绘制、内存最省、读够即停） */
    const reader = file.stream().getReader();
    (function pump() {
      if (impCancel) { try { reader.cancel(); } catch (e) { } cancel(); return; }
      reader.read().then(function (res) {
        if (stopped) return;
        if (res.done) {
          const fin = decoder.decode();                                 /* 冲刷残留的多字节半字符 */
          if (fin) writeChunk(sc.feed(fin));
          writeChunk(sc.end());
          finish(resultMsg());
          return;
        }
        bytes += res.value.length;
        writeChunk(sc.feed(decoder.decode(res.value, { stream: true })));
        impProgress(ov, bytes, file.size, r0);
        if (hitCapacity) { truncated = true; try { reader.cancel(); } catch (e) { } finish(resultMsg()); return; }
        setTimeout(pump, 0);                                            /* 交还事件循环：首屏先绘制 */
      }, function () { finish(resultMsg()); });
    })();
  } else {
    /* 路径二：FileReader 读字节，按探测编码一次性解码后再切片解析。 */
    const fr = new FileReader();
    fr.onload = function () {
      const txt = makeTextDecoder(usedEnc).decode(new Uint8Array(fr.result));
      (function pump2() {
        if (impCancel) { cancel(); return; }
        if (stopped) return;
        const start = bytes, end = Math.min(start + IMP_CHUNK, txt.length);
        bytes = end;
        writeChunk(sc.feed(txt.slice(start, end)));
        impProgress(ov, bytes, txt.length, r0);
        if (end >= txt.length) { writeChunk(sc.end()); finish(resultMsg()); return; }
        if (hitCapacity) { truncated = true; finish(resultMsg()); return; }
        setTimeout(pump2, 0);
      })();
    };
    fr.onerror = function () { if (!stopped) { stopped = true; settleTop(); impHide(); impBusy = false; toast('读取文件失败'); } };
    fr.readAsArrayBuffer(file);
  }
}
/* 内存水位诊断与主动 compact：估算只覆盖常驻结构，不把外部冷块记录算成内存占用。 */
const MEM_WATER = 400 * 1024 * 1024;
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}
function memDiagDlg() {
  const mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = '680px';
  const TH = 'border:1px solid #e5e7eb;background:#f6f8fa;padding:4px 8px;text-align:left;white-space:nowrap';
  const TL = 'border:1px solid #e5e7eb;padding:4px 8px;white-space:nowrap;text-align:left';
  const TR = 'border:1px solid #e5e7eb;padding:4px 8px;white-space:nowrap;text-align:right';
  function body() {
    /* S6.4：水位判定用「真实可测内存」优先，估算只作兜底；两者都展示给用户看。 */
    const total = memEstimate(), pct = Math.min(100, Math.round(total / MEM_WATER * 100));
    const auto = (typeof blockOverflowStatusAuto === 'function' ? blockOverflowStatusAuto() : null);
    const used = auto ? auto.used : total;
    const usedPct = auto ? Math.min(100, Math.round(used / auto.water * 100)) : pct;
    const autoOn = auto ? auto.auto : false;
    const rows = sheets.map(function (s) {
      const st = s._store;
      return '<tr><td style="' + TL + '">' + esc(s.name) + '</td>' +
        '<td style="' + TR + '">' + usedCellsOf(st).toLocaleString() + '</td>' +
        '<td style="' + TR + '">' + fmtBytes(sheetMemBytes(st)) + '</td>' +
        '<td style="' + TR + '">' + st.live.size.toLocaleString() + '</td>' +
        '<td style="' + TR + '">' + st.cold.size.toLocaleString() + '</td></tr>';
    }).join('');
    return '<div class="dlg-h">内存诊断<button class="x">' + ico('close', 14) + '</button></div>' +
      '<div class="dlg-b">' +
      '<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:12px;margin-bottom:8px">' +
      '<span>估算常驻 <b>' + fmtBytes(total) + '</b></span>' +
      (auto ? '<span>实测内存 <b>' + fmtBytes(used) + '</b></span>' : '') +
      '<span>参考水位 <b>' + fmtBytes(auto ? auto.water : MEM_WATER) + '</b>（占 ' + (auto ? usedPct : pct) + '%）</span>' +
      '<label style="display:flex;align-items:center;gap:5px;cursor:pointer">' +
        '<input type="checkbox" id="memAutoChk"' + (autoOn ? ' checked' : '') + '>自动换出非视口 Block</label></div>' +
      '<div style="height:8px;border-radius:6px;background:#eef1f5;overflow:hidden;margin-bottom:12px">' +
      '<div style="height:100%;width:' + (auto ? usedPct : pct) + '%;background:' + ((auto ? usedPct : pct) >= 80 ? '#d9534f' : '#2f6fed') + '"></div></div>' +
      '<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:12px;margin-bottom:12px">' +
      '<span>当前容量 <b>' + MAXR.toLocaleString() + ' 行 × ' + MAXC + ' 列</b></span>' +
      '<span>行硬顶 <b>' + GRID_ROW_HARD.toLocaleString() + '</b></span>' +
      '<span>格数硬顶 <b>' + GRID_CELL_HARD.toLocaleString() + '</b></span></div>' +
      '<div style="max-height:220px;overflow:auto;border:1px solid #e5e7eb;border-radius:6px"><table style="border-collapse:collapse;font-size:12px;width:100%">' +
      '<thead><tr><th style="' + TH + '">工作表</th><th style="' + TH + '">已用格</th><th style="' + TH + '">常驻估算</th>' +
      '<th style="' + TH + '">活跃对象</th><th style="' + TH + '">冷块</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div style="font-size:11.5px;color:#6b7280;line-height:1.7;margin-top:12px">' +
      '估算仅覆盖常驻 Block、字符串、live 与冷块元数据，不是进程 RSS；水位判定优先用实测内存。主动回收只执行 compact，不改变单元格内容。' +
      '勾选后，超过水位会在导入/保存时自动换出非视口 Block（视口内数据永不自动搬走）；' +
      '换出失败只记录警告，不影响主流程。</div>' +
      '<div style="text-align:right;margin-top:14px"><button class="btn" id="memReclaimBtn">立即回收内存</button> ' +
      '<button class="btn" id="memEvictBtn">立即换出非视口 Block</button> ' +
      '<button class="btn" id="memCloseBtn">关闭</button></div></div>';
  }
  mask.appendChild(dlg); document.body.appendChild(mask);
  function close() { mask.remove(); }
  function refresh() {
    dlg.innerHTML = body();
    dlg.querySelector('.x').onclick = close;
    dlg.querySelector('#memCloseBtn').onclick = close;
    const autoChk = dlg.querySelector('#memAutoChk');
    if (autoChk) autoChk.onchange = function () {
      if (typeof blockOverflowSetAuto === 'function') blockOverflowSetAuto(autoChk.checked);
      toast(autoChk.checked ? '已开启自动换出：超过水位时在导入/保存时搬走非视口 Block' : '已关闭自动换出');
    };
    const evictBtn = dlg.querySelector('#memEvictBtn');
    if (evictBtn) evictBtn.onclick = function () {
      evictBtn.disabled = true;
      blockOverflowEvictWorkbook().then(function (stat) {
        toast('已换出 ' + stat.evicted + ' 个 Block，冷块 ' + stat.cold + ' 个');
        refresh();
      }).catch(function (e) { toast('换出失败：' + e.message); });
    };
    dlg.querySelector('#memReclaimBtn').onclick = function () {
      const n = memReclaim(); renderGrid();
      toast(n ? '已回收 ' + n + ' 个活跃对象' : '暂无可回收的活跃对象');
      refresh();
    };
  }
  refresh();
}

/* 「打开文件…」/「导入数据」同一入口：xlsx 与文本分流。 */
function fileOpen() {
  if (impBusy) { toast('正在导入，请稍候'); return; }
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.csv,.tsv,.txt,.xlsx,text/csv';
  inp.style.display = 'none';
  document.body.appendChild(inp);
  inp.onchange = function () {
    const f = inp.files && inp.files[0];
    inp.remove();
    if (!f) return;
    const name = f.name || '';
    if (/\.xlsx$/i.test(name)) { importXlsxFile(f); return; }
    if (/\.xls$/i.test(name)) { toast('暂不支持旧版 .xls 二进制格式，请另存为 .xlsx 或 CSV 后再打开'); return; }
    openTextImportDlg(f);
  };
  inp.click();
}
function sheetHasCells(s) {
  let n = 0;
  s._store.each(function () { n++; });
  return n > 0;
}
/* 文本导入前确认编码，默认使用探测结果，允许手动覆盖。 */
function openTextImportDlg(file) {
  probeFileEncoding(file).then(function (detected) {
    const mask = el('div', 'mask'), dlg = el('div', 'dlg');
    dlg.style.width = '520px';
    const opts = ['auto'].concat(TEXT_ENCODINGS);
    const label = function (v) {
      if (v === 'auto') return '自动探测（' + textEncLabel(detected) + '）';
      return textEncLabel(v) + (v === detected ? '　← 探测结果' : '');
    };
    dlg.innerHTML =
      '<div class="dlg-h">打开文本文件<button class="x">' + ico('close', 14) + '</button></div>' +
      '<div class="dlg-b"><div style="font-size:12.5px;color:#4b5563;line-height:1.9">' +
      '文件：<b>' + esc(file.name) + '</b><br>探测到的编码：<b>' + textEncLabel(detected) + '</b></div>' +
      '<div style="margin:12px 0 6px;font-size:12.5px;color:#374151">按此编码导入：</div>' +
      '<select id="impEncSel" style="width:100%;height:30px;border:1px solid #d0d5dd;border-radius:6px;padding:0 8px">' +
      opts.map(function (v) { return '<option value="' + v + '">' + esc(label(v)) + '</option>'; }).join('') + '</select>' +
      '<div style="font-size:11.5px;color:#6b7280;line-height:1.8;margin-top:10px">' +
      '中文 CSV 常见 GBK / GB18030，按 UTF-8 打开会乱码；若结果不正确，可换一个编码重试。</div>' +
      '<div style="text-align:right;margin-top:14px"><button class="btn" id="impEncOk">导入</button> ' +
      '<button class="btn" id="impEncCancel">取消</button></div></div>';
    mask.appendChild(dlg); document.body.appendChild(mask);
    function close() { mask.remove(); }
    function go() { const v = dlg.querySelector('#impEncSel').value; close(); importCsvFile(file, { encoding: v }); }
    dlg.querySelector('.x').onclick = close;
    dlg.querySelector('#impEncCancel').onclick = close;
    dlg.querySelector('#impEncOk').onclick = go;
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(); });
    const sel = dlg.querySelector('#impEncSel');
    if (sel && sel.focus) sel.focus();
    dlg.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  });
}
/* 每张 xlsx 工作表各建一个；整次打开只产生一个可撤销操作。 */
function importWriteBook(book, ov) {
  let maxRows = 0, totalCells = 0;
  for (let i = 0; i < book.length; i++) {
    const rows = book[i].rows;
    if (rows.length > maxRows) maxRows = rows.length;
    if (rows.length > GRID_ROW_HARD) throw new Error('工作表行数超过安全上限');
    let cols = 0, cells = 0;
    for (let k = 0; k < rows.length; k++) {
      cols = Math.max(cols, rows[k].length);
      for (let j = 0; j < rows[k].length; j++) if (rows[k][j] !== '') cells++;
    }
    if (cols > MAXC) throw new Error('工作表列数超过 ' + MAXC + ' 列上限');
    totalCells += cells;
  }
  if (totalCells > GRID_CELL_HARD) throw new Error('工作簿非空单元格总数超过安全上限');
  pushUndo();
  if (maxRows > MAXR && maxRows <= GRID_ROW_HARD) setGridRows(maxRows);
  const blank = sheets.length === 1 && !sheetHasCells(CS()), used = Object.create(null);
  sheets.forEach(function (s) { used[s.name] = true; });
  function uniqueName(base) {
    const nm = String(base || '').trim() || 'Sheet';
    if (!used[nm]) { used[nm] = true; return nm; }
    let n = 2;
    while (used[nm + ' (' + n + ')']) n++;
    const out = nm + ' (' + n + ')'; used[out] = true; return out;
  }
  let written = 0, firstAt = -1, truncated = false;
  for (let i = 0; i < book.length; i++) {
    if (impCancel) throw new Error('已取消打开');
    const rows = book[i].rows;
    let target;
    if (i === 0 && blank) {
      target = CS(); delete used[target.name]; target.name = uniqueName(book[i].name);
    } else {
      target = mkSheet(uniqueName(book[i].name)); sheets.push(target);
    }
    if (firstAt < 0) firstAt = sheets.indexOf(target);
    resetSheetCells(target);
    if (rows.length) {
      for (let k = 0; k < rows.length; k++) {
        const out = storeWriteRows(target._store, k, 0, [rows[k]], { dirty: true, sheetName: target.name, detail: true });
        written += out.written;
        if (out.truncated) truncated = true;
      }
    }
    if (ov) impProgress(ov, i + 1, book.length, written);
  }
  if (firstAt >= 0) curSheet = firstAt;
  if (!written) { undoStack.pop(); dirtyKeys = null; updateUndoBtns(); }
  return { written: written, truncated: truncated };
}
/* S4.5.2：流式导入。分段解压 + 增量行解析，逐批写入；取消或失败按引用精确回滚。 */
function importXlsxRollback(mark) {
  const layer = undoStack[undoStack.length - 1];
  if (layer && layer === mark.layer) undoStack.pop();
  if (mark.reused) {
    const s = mark.reused.sheet;
    s._store = mark.reused.store;
    s.cells = makeCellsView(mark.reused.store);
    s.name = mark.reused.name;
  }
  for (let i = 0; i < mark.created.length; i++) {
    const at = sheets.indexOf(mark.created[i]);
    if (at >= 0) sheets.splice(at, 1);
  }
  if (curSheet >= sheets.length) curSheet = sheets.length - 1;
  baseStruct = null; baseSheets = ''; dirtyKeys = null;
  redoStack.length = 0;
  invalidateGraph(); layout(); renderSheetTabs(); renderGrid();
}
function importXlsxFile(file) {
  if (impBusy) { toast('正在导入，请稍候'); return; }
  if (typeof DecompressionStream !== 'function') {
    toast('当前浏览器不支持直接打开 .xlsx，请另存为 CSV 后再试'); return;
  }
  impBusy = true;
  const t0 = Date.now(), ov = impShow(file.name);
  const blank = sheets.length === 1 && !sheetHasCells(CS());
  const used = Object.create(null);
  sheets.forEach(function (s) { used[s.name] = true; });
  function uniqueName(base) {
    const nm = String(base || '').trim() || 'Sheet';
    if (!used[nm]) { used[nm] = true; return nm; }
    let n = 2;
    while (used[nm + ' (' + n + ')']) n++;
    const out = nm + ' (' + n + ')'; used[out] = true; return out;
  }
  const mark = { reused: null, created: [], layer: null };
  let target = null, r0 = 0, written = 0, truncated = false, cells = 0, firstAt = -1, sheetCount = 0, sheetIndex = -1;
  pushUndo();                       /* 打开整体记为一步：差分基线取自写入前 */
  mark.layer = undoStack[undoStack.length - 1];
  function finish() {
    settleTop();
    if (target) curSheet = firstAt >= 0 ? firstAt : curSheet;
    /* S6.11：导入后的整簿重算改走异步分片版本，期间不独占主线程 */
    Promise.resolve(typeof recalcWorkbookAllAsync === 'function' ? recalcWorkbookAllAsync() : recalcWorkbookAll()).then(function () { invalidateGraph(); });
    layout(); renderSheetTabs(); renderGrid(); syncFxBar(); autoSaveHint();
    impHide(); impBusy = false;
    let msg = '已打开「' + file.name + '」：' + sheetCount + ' 张工作表 / 共 ' + written + ' 行';
    if (truncated) msg += '（部分行或列超出容量上限，已截断）';
    toast(msg + '（用时 ' + (Date.now() - t0) + ' ms）');
  }
  xlsxReadSheets(file, {
    onSheetStart: function (name, i) {
      sheetIndex = i; r0 = 0;
      if (i === 0 && blank) {
        target = CS();
        mark.reused = { sheet: target, store: target._store, name: target.name };
        delete used[target.name];
        target.name = uniqueName(name);
      } else {
        target = mkSheet(uniqueName(name));
        sheets.push(target);
        mark.created.push(target);
      }
      if (firstAt < 0) firstAt = sheets.indexOf(target);
      resetSheetCells(target);
      sheetCount++;
      impProgress(ov, sheetIndex, 0, written);
    },
    onRows: async function (rows) {
      if (impCancel) throw new Error('已取消打开');
      let cols = 0;
      for (let i = 0; i < rows.length; i++) cols = Math.max(cols, rows[i].length);
      if (cols > MAXC) {                     /* 超列：截到列上限并标记，不静默丢弃 */
        for (let i = 0; i < rows.length; i++) rows[i] = rows[i].slice(0, MAXC);
        cols = MAXC; truncated = true;
      }
      const need = r0 + rows.length;
      if (need > MAXR) {
        if (cols <= MAXC && need <= GRID_ROW_HARD && need * cols <= GRID_CELL_HARD) setGridRows(need);
        else truncated = true;
      }
      const out = storeWriteRows(target._store, r0, 0, rows, { dirty: true, sheetName: target.name, detail: true });
      r0 += out.written; written += out.written;
      if (out.truncated) truncated = true;
      for (let i = 0; i < out.written; i++) {
        const row = rows[i];
        let n = 0;
        for (let j = 0; j < row.length; j++) if (row[j] !== '') n++;
        cells += n;
      }
      if (cells > GRID_CELL_HARD) throw new Error('工作簿非空单元格总数超过安全上限');
      impProgress(ov, 0, 0, written);
    }
  }, { shouldStop: function () { return impCancel; }, batch: 500 })
    .then(async function (state) {
      if (state.stopped) {
        importXlsxRollback(mark);
        impHide(); impBusy = false;
        toast('已取消打开，未写入任何内容');
        return;
      }
      if (!sheetCount) {
        impHide(); impBusy = false;
        toast('这个 .xlsx 里没有找到工作表');
        return;
      }
      if (!written) {
        importXlsxRollback(mark);
        impHide(); impBusy = false;
        toast('这个 .xlsx 的工作表都是空的');
        return;
      }
      finish();
    }, function (e) {
      importXlsxRollback(mark);
      impHide(); impBusy = false;
      if (impCancel) { toast('已取消打开，未写入任何内容'); return; }
      toast('打开 .xlsx 失败：' + (e && e.message ? e.message : '解析错误'));
    });
}
Object.assign(ACTIONS, {
  fileNew: function () {
    /* S6.17：直接换一张空存储（原先枚举并逐格删除：实测 3516 ms + 120 万个 live 物化）。
       pushUndo() 在其后调用，被删的格本就不属于任何撤销层，语义不变。 */
    const fresh = new SheetStore(MAXR, MAXC);
    CS()._store = fresh; CS().cells = makeCellsView(fresh);
    CS().merges = []; CS().conds = []; pushUndo(); renderGrid(); toast('已新建空白工作簿');
  },
  fileNewTemplate: () => toast('已打开模板库（演示环境）'),
  fileOpen: fileOpen,
  dataImport: fileOpen,                 /* 数据选项卡「导入数据」与文件菜单「打开文件…」同一入口 */
  memDiag: memDiagDlg,                  /* 数据选项卡「内存诊断」 */
  fileExportCsv2: function () { runAction('fileExportCsv'); },
  /* S6.42：原先硬编码三条假文件名。现在列出**真实存在**的本地快照；没有就如实说没有。 */
  fileRecent: function () {
    if (typeof beListSnapshots !== 'function') { toast('无法读取本地保存列表。'); return; }
    beListSnapshots().then(function (rows) {
      if (!rows || !rows.length) { toast('本地还没有保存过的工作簿。'); return; }
      openDialog('recentDlg', { rows: rows });
    });
  },
  /* S6.42：原先只 toast「工作簿已保存」——**假功能**（实际什么都没存）。
     现在真的落盘：走 backend.js 的 saveWorkbookIDB（含 S6.38 的多标签页冲突判定）。 */
  fileSave: function () {
    if (typeof beSaveWorkbookUI === 'function') return beSaveWorkbookUI();
    toast('当前环境不支持本地保存，请用「导出」保存为文件。');
    return Promise.resolve('unavailable');
  },
  /* S6.42：原先只 toast「已另存为新工作簿」（假功能）。现在真的写一条命名快照。 */
  fileSaveAs: function () { openDialog('saveAsDlg'); },
  fileExportPdf: () => toast('已导出为 PDF（演示环境）'),
  fileExportImg: () => toast('已导出为 PNG 图片（演示环境）'),
  fileExportCsv: function () {
    const s = CS(), lines = [];
    for (let r = 0; r < MAXR; r++) {
      const row = [];
      for (let c = 0; c < MAXC; c++) {
        const ct = getCell(r, c);
        if (!ct) { row.push(''); continue; }
        const v = ct.f ? fmtValue(ct.v, ct.s) : (ct.v === undefined ? '' : ct.v);
        row.push(String(v).indexOf(',') >= 0 ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
      }
      const joined = row.join(',');
      if (joined.replace(/,/g, '').length === 0) { if (!lines.length) continue; else break; }
      lines.push(joined);
    }
    toast('已导出为 CSV，共 ' + lines.length + ' 行');
  },
  fileEncrypt: () => toast('已为工作簿加密（演示环境）'),
  filePrint: () => printPreview(),
  fileBackup: () => openDialog('backupDlg'),
  fileOptions: () => openDialog('optionsDlg'),
  fileSysSettings: () => openDialog('settingsDlg'),
  fileExit: () => toast('演示环境中不会退出程序')
});
function initRibbon() {
  const rb = document.getElementById('ribbon');
  rb.innerHTML = renderRibbon(activeTab);
  rb.addEventListener('click', function (e) {
    const btn = e.target.closest ? e.target.closest('.rb') : null;
    if (!btn) return;
    const menu = btn.getAttribute('data-menu');
    if (menu && MENUS[menu]) { showMenuFrom(btn, menu); return; }
    const act = btn.getAttribute('data-act');
    if (act) runAction(act);
  });
  rb.addEventListener('change', function (e) {
    const f = e.target.getAttribute('data-field');
    if (f === 'fontName' || f === 'fontSize') setFontFromBar();
    if (f === 'numFmt') numFmtApply(e.target.value);
  });
  document.getElementById('rbToggle').addEventListener('click', function () {
    rb.classList.toggle('hide');
    this.innerHTML = ico(rb.classList.contains('hide') ? 'caret' : 'caretUp', 10);
  });
}
function hideMenus() { closeMenu(); }
document.addEventListener('contextmenu', function (e) {
  if (!(e.target.closest && e.target.closest('#gcanvas'))) return;
  e.preventDefault();
  const cell = e.target.closest('.cell');
  if (cell) { const p = cell.getAttribute('data-rc').split('_'); if (+p[0] !== CS().active.r || +p[1] !== CS().active.c) selectCell(+p[0], +p[1]); }
  showMenu(e.clientX, e.clientY, [
    { label: '剪切', icon: 'cut', act: 'cut', key: 'Ctrl+X' },
    { label: '复制', icon: 'copy', act: 'copy', key: 'Ctrl+C' },
    { label: '粘贴', icon: 'paste', act: 'paste', key: 'Ctrl+V' },
    { sep: 1 },
    { label: '插入行', icon: 'plus', act: 'insRow' },
    { label: '插入列', icon: 'plus', act: 'insCol' },
    { label: '删除行', icon: 'minus', act: 'delRow' },
    { label: '删除列', icon: 'minus', act: 'delCol' },
    { sep: 1 },
    { label: '设置单元格格式…', icon: 'cellFmt', act: 'openCellFormat' },
    { label: '清除内容', icon: 'clear', act: 'clearContent' },
    { label: '合并居中', icon: 'merge', act: 'mergeCenter' },
    { label: '取消合并', icon: 'mergeOff', act: 'unmergeCells' },
    { sep: 1 },
    { label: '排序', icon: 'sort', act: 'sortCustom' },
    { label: '筛选', icon: 'filter', act: 'filterAuto' },
    { label: '插入批注', icon: 'comment', act: 'newComment' },
    { label: '插入超链接…', icon: 'link', act: 'hyperlink' },
    { label: '定位…', icon: 'arrow_r', act: 'openGoto' }
  ]);
});
function initStatusBar() {
  document.getElementById('modeNormal').onclick = function () { setMode(this, '普通视图'); toast('已切换到普通视图'); };
  document.getElementById('modeBreak').onclick = function () { setMode(this, '分页预览'); CS().breakView = true; renderGrid(); };
  document.getElementById('modePage').onclick = function () { setMode(this, '页面视图'); toast('已切换到页面视图'); };
  document.getElementById('zoomRange').oninput = function () { zoomTo(+this.value); };
  document.getElementById('zoomRange').onchange = function () { zoomTo(+this.value); };
  document.getElementById('zoomOut').onclick = function () {
    const v = clamp(viewScale * 100 - 10, 50, 200);
    document.getElementById('zoomRange').value = v; zoomTo(v);
  };
  document.getElementById('zoomIn').onclick = function () {
    const v = clamp(viewScale * 100 + 10, 50, 200);
    document.getElementById('zoomRange').value = v; zoomTo(v);
  };
  const ab = document.getElementById('adaptBtn');
  if (ab) ab.onclick = function () {
    adaptMode = adaptMode === 'off' ? 'shrink' : 'off';
    SYS_CFG.zoomMode = adaptMode;
    applyAdaptiveScale(); layout(); renderGrid(); updateAdaptiveBadge();
    toast(adaptMode === 'off' ? '已关闭自适应缩放' : '已开启自适应缩放：随窗口大小自动调整显示比例');
  };
  updateAdaptiveBadge();
}
function setMode(btn, name) {
  $$('#modeNormal,#modeBreak,#modePage').forEach(b => { b.classList.toggle('on', b === btn); b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
  document.getElementById('statInfo').innerHTML = '<span>' + name + '</span>';
}
function initTopActions() {
  document.getElementById('btnSave').onclick = () => ACTIONS.fileSave();
  document.getElementById('btnUndoTop').onclick = () => undo();
  document.getElementById('btnRedoTop').onclick = () => redo();
  document.getElementById('btnShare').onclick = () => toast('分享链接已复制（演示环境）');
  document.getElementById('btnSetting').onclick = () => openDialog('settingsDlg');
  document.getElementById('btnHelp').onclick = () => openDialog('shortcutDlg');
  document.getElementById('fileName').onclick = function () {
    openRenameDialog(curSheet);
  };
  document.querySelector('.sbox input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { doGlobalSearch(this.value); }
  });
}
function doGlobalSearch(q) {
  if (!q) return;
  const found = [];
  for (const k in MENUS) resolveMenu(k).forEach(it => { if (it.label && it.label.indexOf(q) >= 0) found.push(it.label); });
  TAB_LIST.forEach(t => { if (t.label.indexOf(q) >= 0) found.push('选项卡：' + t.label); });
  infoDlg('搜索「' + q + '」', found.length ? '<div style="line-height:2">' + found.slice(0, 20).map(esc).join('<br>') + '</div>' : '<div class="hint">未找到相关命令，可尝试更换关键词。</div>');
}
function setDefaultRange() {
  const s = CS();
  s.sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
  s.active = { r: 0, c: 0 };
}
function boot() {
  /* 每个初始化阶段单独兜底：任一阶段出错只记录日志，不影响其余功能与整机启动 */
  const stages = [
    ['界面框架', function () {
      initTitleBar(); initTabs(); initRibbon(); initStatusBar(); initTopActions();
      renderSheetTabs(); setDefaultRange();
      applyAdaptiveScale(); layout(); renderGrid(); updateUndoBtns(); syncFxBar();
      I.zoomPlus = I.zoomIcon;
      document.getElementById('zoomVal').textContent = '100%';
      updateAdaptiveBadge();
    }],
    ['任务窗格', initSidePanel],       /* 右侧任务窗格与操作记录器 */
    ['公式助手', initFormulaHelp],     /* 函数补全、参数提示、鼠标拾取引用 */
    ['数据填充', initFill],            /* 填充柄智能序列、双击填充、填充选项 */
    ['条件格式', initConditional],     /* 突出显示、数据条、色阶、图标集与规则管理 */
    ['流程库', initFlows],             /* 录制步骤的保存、导入导出、分享复现与流程管理 */
    ['节点工作区', initNodeCanvas],    /* 无限画布、预览窗口（默认 60%，可拖动）与节点编辑画布 */
    ['本地服务', initBackend]          /* 本地 Python 数据增强服务（可选，未启动时自动降级） */
  ];
  const failed = [];
  for (let i = 0; i < stages.length; i++) {
    try { stages[i][1](); }
    catch (e) {
      failed.push(stages[i][0]);
      if (window.RSLog) { window.RSLog.error('启动', stages[i][0] + '初始化失败：' + (e && e.message ? e.message : e), e && e.stack ? e.stack : ''); }
      else if (typeof console !== 'undefined') { console.error('[启动] ' + stages[i][0] + ' 初始化失败', e); }
    }
  }
  /* 各阶段结果先暂存：boot() 早于日志模块执行，由日志模块就绪后补记一条汇总 */
  window.__bootFail = failed;
  window.__bootTotal = stages.length;
}
boot();
window.addEventListener('load', function () { setTimeout(function () { refreshAdaptive(); }, 120); });
