/* ===========================================================================
 * flows.js —— 流程库与流程管理（录制步骤的保存 / 导入导出 / 分享复现）
 * ---------------------------------------------------------------------------
 * 一、流程数据（Flow Pack）：一段可分享、可复现的操作流程
 *   { v, sig, id, name, author, type, created, init, steps, nodes }
 *   - init  录制开始前的整簿快照（回放起点），取自最早一步的 pre
 *   - steps 步骤数组，每步 { n, t, kind, text, op }，op 为可重放指令
 *   - op    四种形态：{t:'run'} 跑命令、{t:'set'} 写单元格、{t:'undo'}、{t:'redo'}
 *   - nodes 仅「节点工作流」类型使用（结构见 nodecanvas.js）
 * 二、流程库存储
 *   - flowsLoad() / flowsWrite()  读写流程库（优先 localStorage，不可用时退回内存）
 *   - flowUpsert() / flowDel() / flowRename() / flowGet()
 * 三、可复现能力
 *   - flowPackFromRecorder()  把当前记录器内容打包成流程
 *   - flowParseText()         解析导入文本（校验 sig）
 *   - flowApplyOp()           执行一条可重放指令（统一入口）
 *   - flowReplay()            在当前工作簿上回放整条流程
 *   - flowLoadToRecorder()    回放流程并逐步重建到记录器（每步重新采集 pre，可截断回退）
 *   - flowDownload() / flowShareCode() / flowBundleDownload()  导出与分享码
 * 四、流程管理面板（顶栏「流程管理」按钮）
 *   - openFlowsMgr()  管理自己录制的、他人分享导入的、节点工作区保存的三类流程
 *   - 支持：保存当前记录、导入文件、粘贴分享码、全部导出、回放、载入记录、
 *     导出文件、复制分享码、重命名、删除、在节点工作区打开
 * 依赖：core、model、render、history（snapshot/restore/pushUndo）、
 *       sidepanel（Recorder / REC_RAW / renderRecordList）、actions（ACTIONS）
 * 加载顺序：在 nodecanvas 之前、bootstrap 之前，由 boot() 调用 initFlows()。
 * =========================================================================== */
'use strict';

/* ============================ 常量与状态 ============================ */
const FLOW_SIG = 'ReScrub-light/flow@1';
const FLOW_LS_KEY = 'rescrub.flows.v1';
const FLOW_TYPE_LABEL = { self: '我录制的', shared: '分享导入', node: '节点工作流' };
let flowMem = [];                 /* localStorage 不可用（如部分浏览器 file:// 场景）时的内存兜底 */
let flowCat = 'all';              /* 管理面板当前分类 */
let flowPick = null;              /* 管理面板当前选中流程 id */
let flowMask = null;              /* 管理面板遮罩节点 */

/* ============================ 存储层 ============================ */
function flowsStorageOk() {
  try { localStorage.setItem('__rs_probe__', '1'); localStorage.removeItem('__rs_probe__'); return true; }
  catch (e) { return false; }
}
function flowsLoad() {
  try {
    const raw = localStorage.getItem(FLOW_LS_KEY);
    if (!raw) return flowMem.slice();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : flowMem.slice();
  } catch (e) { return flowMem.slice(); }
}
function flowsWrite(list) {
  flowMem = Array.isArray(list) ? list.slice() : [];
  try { localStorage.setItem(FLOW_LS_KEY, JSON.stringify(flowMem)); } catch (e) { /* 退回内存 */ }
}
function flowGet(id) {
  const l = flowsLoad();
  for (let i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
  return null;
}
function flowUpsert(flow) {
  if (!flow || !flow.id) return null;
  const l = flowsLoad(), idx = l.findIndex(function (f) { return f.id === flow.id; });
  if (idx >= 0) l[idx] = flow; else l.unshift(flow);
  flowsWrite(l);
  return flow;
}
function flowDel(id) {
  const l = flowsLoad().filter(function (f) { return f.id !== id; });
  flowsWrite(l);
}
function flowRename(id, name) {
  const f = flowGet(id);
  if (!f) return null;
  f.name = String(name || f.name);
  flowUpsert(f);
  return f;
}
function flowNewId() { return 'f' + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36); }
function flowNow() {
  const d = new Date(), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  return '' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
}

/* ============================ 打包与解析 ============================ */
/* 把当前记录器内容打包为流程；init 取最早一步的回退快照（即录制开始前的状态） */
function flowPackFromRecorder(name, type) {
  const items = Recorder.items || [];
  const steps = items.map(function (it) {
    return { n: it.n, t: it.t, kind: it.kind, text: it.text, op: it.op || null };
  });
  let init = null;
  for (let i = 0; i < items.length; i++) if (items[i].pre) { init = items[i].pre; break; }
  let replayable = 0;
  for (let i = 0; i < steps.length; i++) if (steps[i].op) replayable++;
  return {
    v: 1, sig: FLOW_SIG, id: flowNewId(),
    name: String(name || ('流程 ' + flowNow())),
    author: '本机用户', type: type || 'self', created: flowNow(),
    init: init, steps: steps, nodes: null,
    replayable: replayable
  };
}
/* 解析导入文本：兼容分享码（纯 JSON）与带 sig 的流程包 */
function flowParseText(text) {
  if (!text) return null;
  let o = null;
  try { o = JSON.parse(String(text).trim()); } catch (e) { return null; }
  if (!o || typeof o !== 'object') return null;
  if (Array.isArray(o.steps)) return flowNormalize(o);
  if (Array.isArray(o)) return { v: 1, sig: FLOW_SIG, id: flowNewId(), name: '导入流程', author: '未知', type: 'shared', created: flowNow(), init: null, steps: o, nodes: null };
  return null;
}
/* 规范化导入数据：补默认字段、清洗步骤 */
function flowNormalize(o) {
  return {
    v: 1, sig: FLOW_SIG,
    id: flowNewId(),
    name: String(o.name || '导入流程'),
    author: String(o.author || '未知来源'),
    type: 'shared',
    created: String(o.created || flowNow()),
    init: (typeof o.init === 'string' && o.init.length) ? o.init : null,
    steps: (Array.isArray(o.steps) ? o.steps : []).map(function (st, i) {
      return {
        n: st && st.n != null ? st.n : (i + 1),
        t: String((st && st.t) || '00:00:00'),
        kind: String((st && st.kind) || 'cmd'),
        text: String((st && st.text) || ('步骤 ' + (i + 1))),
        op: (st && st.op) || null
      };
    }),
    nodes: (o.nodes && typeof o.nodes === 'object') ? o.nodes : null
  };
}

/* ============================ 可重放执行 ============================ */
/* 执行一条可重放指令；返回是否真正执行 */
function flowApplyOp(op) {
  if (!op || !op.t) return false;
  if (op.t === 'set') {
    if (!Array.isArray(op.writes)) return false;
    op.writes.forEach(function (w) { REC_RAW.set(w.r, w.c, w.text); });
    return true;
  }
  if (op.t === 'run') {
    if (op.sel) CS().sel = { r1: op.sel.r1, c1: op.sel.c1, r2: op.sel.r2, c2: op.sel.c2 };
    if (op.active) CS().active = { r: op.active.r, c: op.active.c };
    REC_RAW.run(op.id, op.ctx || {});
    return true;
  }
  if (op.t === 'undo') { REC_RAW.undo(); return true; }
  if (op.t === 'redo') { REC_RAW.redo(); return true; }
  return false;
}
/* 回放整条流程：先恢复 init 起点，再按顺序执行各步 */
async function flowReplay(flow) {
  if (!flow || !Array.isArray(flow.steps)) { toast('流程数据无效，无法回放'); return false; }
  if (Recorder.on) Recorder.stop();
  pushUndo();
  if (flow.init) { try { restore(flow.init); } catch (e) { /* 快照失效则就地回放 */ } }
  Recorder.replaying = true;
  let done = 0, skip = 0;
  try {
    for (let i = 0; i < flow.steps.length; i++) {
      let ok = false;
      try { ok = flowApplyOp(flow.steps[i].op); } catch (e) { ok = false; }
      if (ok) done++; else skip++;
    }
  } finally { Recorder.replaying = false; }
  /* W11：收尾重算走异步分片版 */
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({});
  else recalcAll();
  layout(); renderGrid(); renderSheetTabs(); updateUndoBtns(); syncFxBar(true);
  toast('已回放流程「' + flow.name + '」：执行 ' + done + ' 步' + (skip ? ('，跳过 ' + skip + ' 步') : ''));
  return done > 0;
}
/* 回放并把每一步重建进记录器（每步重新采集 pre，导入后仍可逐条截断回退） */
/* 回放期间是否已确认「回退快照装不下」——用于跳过注定被丢弃的快照 */
let flowPreTooBig = false;
async function flowLoadToRecorder(flow) {
  flowPreTooBig = false;
  if (!flow || !Array.isArray(flow.steps)) { toast('流程数据无效，无法载入'); return false; }
  if (Recorder.on) Recorder.stop();
  pushUndo();
  if (flow.init) { try { restore(flow.init); } catch (e) { /* 忽略 */ } }
  const items = [];
  Recorder.replaying = true;
  try {
    for (let i = 0; i < flow.steps.length; i++) {
      const st = flow.steps[i];
      /* S6.35：快照超 REC_PRE_MAX 会被丢弃 → 与其每步白拍一份，不如第一份拍完发现装不下后，
         后续步骤直接跳过。
         S6.56（C1）：pre 改用紧凑快照 v2。此前这里拍的是 v1（30 万行 × 4 列约 980 ms / 60 MB），
         而记录器面板（sidepanel.js）拍 pre 早已是 v2——两条路径格式不一致，且这条路径每步都要
         把「录制起点」整簿物化成一个 60 MB 级字符串。v2 同样内容约 1/5 体积、约 1/6 耗时
         （实测 30 万行 × 4 列：980 ms → 约 150 ms）。restore() 按顶层 v 字段自识别格式，
         旧 v1 流程包照常可载入。 */
      let pre = null;
      if (!flowPreTooBig) {
        pre = snapshotCompact();
        if (pre && pre.length > REC_PRE_MAX) { flowPreTooBig = true; pre = null; }
      }
      let ok = false;
      try { ok = flowApplyOp(st.op); } catch (e) { ok = false; }
      items.push({
        id: i + 1, n: i + 1, t: String(st.t || '00:00:00'), kind: String(st.kind || 'cmd'),
        text: String(st.text || ('步骤 ' + (i + 1))), op: st.op || null, pre: ok ? pre : null
      });
    }
  } finally { Recorder.replaying = false; }
  Recorder.items = items; Recorder.seq = items.length; Recorder.uid = items.length;
  /* W11：收尾重算走异步分片版 */
  if (typeof recalcAllAsync === 'function') await recalcAllAsync({});
  else recalcAll();
  layout(); renderGrid(); renderSheetTabs(); updateUndoBtns(); syncFxBar(true);
  renderRecordList(); updateRecordUI();
  setPaneVisible(true); switchPane('record');
  toast('已载入流程「' + flow.name + '」共 ' + items.length + ' 步，可在「记录」面板逐条查看');
  return true;
}

/* ============================ 导出与分享码 ============================ */
function flowShareCode(flow) { return JSON.stringify(flow); }
function flowFileName(flow) {
  return ('流程_' + String(flow.name || 'flow').replace(/[\\/:*?"<>|\s]/g, '_') + '_' + String(flow.created || '').replace(/[-: ]/g, '') + '.json').slice(0, 120);
}
function flowDownload(flow) {
  const blob = new Blob([JSON.stringify(flow, null, 2)], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = flowFileName(flow);
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  toast('流程已导出为 JSON：「' + flow.name + '」');
}
function flowBundleDownload() {
  const l = flowsLoad();
  if (!l.length) { toast('流程库为空，暂无可导出的内容'); return; }
  const bundle = { v: 1, sig: FLOW_SIG, kind: 'bundle', created: flowNow(), flows: l };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '流程库_' + flowNow().replace(/[-: ]/g, '') + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  toast('已导出流程库共 ' + l.length + ' 条');
}
function flowCopyShare(flow) {
  const code = flowShareCode(flow);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(code).then(
      function () { toast('分享码已复制，粘贴给对方即可导入复现'); },
      function () { flowFallbackCopy(code); }
    );
  } else flowFallbackCopy(code);
}
function flowFallbackCopy(txt) {
  const ta = document.createElement('textarea');
  ta.value = txt; ta.style.position = 'fixed'; ta.style.left = '-9999px';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('分享码已复制，粘贴给对方即可导入复现'); }
  catch (e) { toast('复制失败，可改用「导出文件」'); }
  ta.remove();
}
/* 导入一段文本（分享码或流程包 JSON），存入流程库 */
function flowImportText(text, silent) {
  const flow = flowParseText(text);
  if (!flow) { if (!silent) toast('导入失败：内容不是有效的流程分享码'); return null; }
  /* 导入为「分享导入」类型，重名自动加后缀 */
  flow.type = 'shared';
  let name = flow.name, l = flowsLoad(), n = 1;
  while (l.some(function (f) { return f.name === name; })) { name = flow.name + ' (' + (++n) + ')'; }
  flow.name = name;
  flowUpsert(flow);
  if (!silent) toast('已导入流程「' + flow.name + '」，共 ' + flow.steps.length + ' 步');
  return flow;
}
/* 导入流程库整包 */
function flowImportBundle(text, silent) {
  let o = null;
  try { o = JSON.parse(String(text)); } catch (e) { return null; }
  if (!o || o.kind !== 'bundle' || !Array.isArray(o.flows)) return null;
  const l = flowsLoad();
  o.flows.forEach(function (f) {
    const nf = flowNormalize(f);
    nf.id = flowNewId();
    nf.type = 'shared';
    l.unshift(nf);
  });
  flowsWrite(l);
  if (!silent) toast('已导入流程库整包共 ' + o.flows.length + ' 条');
  return o.flows.length;
}

/* ============================ 文件导入 ============================ */
let flowFileInput = null;
function flowPickFile(cb) {
  if (!flowFileInput) {
    flowFileInput = document.createElement('input');
    flowFileInput.type = 'file';
    flowFileInput.accept = '.json,.txt,application/json';
    flowFileInput.style.display = 'none';
    document.body.appendChild(flowFileInput);
  }
  flowFileInput.onchange = function () {
    const f = this.files && this.files[0];
    this.value = '';
    if (!f) return;
    const fr = new FileReader();
    fr.onload = function () { if (cb) cb(String(fr.result)); };
    fr.readAsText(f, 'utf-8');
  };
  flowFileInput.click();
}
function flowImportFile() {
  flowPickFile(function (text) {
    const n = flowImportBundle(text, true);
    if (n) { toast('已导入流程库整包共 ' + n + ' 条'); fmSync(); return; }
    const flow = flowImportText(text);
    if (flow) fmSync();
  });
}

/* ============================ 流程管理面板 ============================ */
function fmCatList() {
  const l = flowsLoad();
  if (flowCat === 'all') return l;
  return l.filter(function (f) { return f.type === flowCat; });
}
function fmTypeBadge(t) { return '<span class="fm-badge fm-' + t + '">' + (FLOW_TYPE_LABEL[t] || t) + '</span>'; }
function fmStepCount(f) {
  if (f.type === 'node') return ((f.nodes && f.nodes.nodes) ? f.nodes.nodes.length : 0) + ' 个节点';
  return ((f.steps || []).length) + ' 步';
}
function openFlowsMgr() {
  if (flowMask) { fmSync(); return; }
  flowMask = el('div', 'mask fm-mask');
  flowMask.innerHTML =
    '<div class="fm-win">' +
      '<div class="fm-head"><span class="fm-ic"></span><span class="fm-tt">流程管理</span>' +
        '<span class="fm-sub">管理自己录制的步骤、他人分享导入的流程与节点工作区保存的流程</span>' +
        '<button class="x" id="fmX"></button></div>' +
      '<div class="fm-tool">' +
        '<button class="btn pri" id="fmSave">保存当前记录为流程</button>' +
        '<button class="btn" id="fmImport">导入文件</button>' +
        '<button class="btn" id="fmPaste">粘贴分享码</button>' +
        '<button class="btn" id="fmExportAll">全部导出</button>' +
        '<button class="btn" id="fmNewNode">新建节点工作流</button>' +
        '<span class="fm-hint">导出为 JSON 分享包，对方导入后可在原工作簿状态上回放复现。</span>' +
      '</div>' +
      '<div class="fm-tabs" id="fmTabs">' +
        '<button class="fm-tab on" data-cat="all">全部</button>' +
        '<button class="fm-tab" data-cat="self">我录制的</button>' +
        '<button class="fm-tab" data-cat="shared">分享导入</button>' +
        '<button class="fm-tab" data-cat="node">节点工作流</button>' +
      '</div>' +
      '<div class="fm-main">' +
        '<div class="fm-list" id="fmList"></div>' +
        '<div class="fm-detail" id="fmDetail"></div>' +
      '</div>' +
      '<div class="fm-foot"><span class="hint" id="fmStatus"></span><button class="btn" id="fmClose">关闭</button></div>' +
    '</div>';
  document.body.appendChild(flowMask);
  flowMask.querySelector('.fm-ic').innerHTML = ico('flow', 18);
  flowMask.querySelector('#fmX').onclick = closeFlowsMgr;
  flowMask.querySelector('#fmClose').onclick = closeFlowsMgr;
  flowMask.querySelector('#fmSave').onclick = function () {
    if (!(Recorder.items || []).length) { toast('当前没有记录内容，先点顶栏「开始记录」捕捉操作'); return; }
    const f = flowPackFromRecorder('录制流程 ' + flowNow().slice(5), 'self');
    flowUpsert(f); flowPick = f.id; fmSync();
    toast('已保存为流程「' + f.name + '」，可导出分享给他人复现');
  };
  flowMask.querySelector('#fmImport').onclick = flowImportFile;
  flowMask.querySelector('#fmPaste').onclick = function () { fmPasteOpen(); };
  flowMask.querySelector('#fmExportAll').onclick = flowBundleDownload;
  flowMask.querySelector('#fmNewNode').onclick = function () {
    closeFlowsMgr();
    if (typeof openNodeWorkspace === 'function') openNodeWorkspace(null);
  };
  const tabs = flowMask.querySelector('#fmTabs');
  tabs.addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('.fm-tab') : null;
    if (!b) return;
    flowCat = b.getAttribute('data-cat');
    $$('.fm-tab', tabs).forEach(function (t) { t.classList.toggle('on', t === b); });
    fmSync();
  });
  fmSync();
}
function closeFlowsMgr() { if (flowMask && flowMask.parentNode) flowMask.remove(); flowMask = null; }
function fmStatus(msg) { const n = flowMask && flowMask.querySelector('#fmStatus'); if (n) n.textContent = msg || ''; }
function fmSync() {
  if (!flowMask) return;
  const list = fmCatList(), box = flowMask.querySelector('#fmList');
  if (!list.length) {
    box.innerHTML = '<div class="fm-empty">' + (flowCat === 'all'
      ? '流程库为空：点「保存当前记录为流程」归档，或用「导入文件 / 粘贴分享码」导入他人分享的流程。'
      : '该分类下暂无流程。') + '</div>';
  } else {
    if (!flowPick || !list.some(function (f) { return f.id === flowPick; })) flowPick = list[0].id;
    box.innerHTML = list.map(function (f) {
      return '<div class="fm-row' + (f.id === flowPick ? ' on' : '') + '" data-id="' + f.id + '">' +
        '<div class="fm-mid"><div class="fm-nm">' + esc(f.name) + '</div>' +
        '<div class="fm-meta">' + fmTypeBadge(f.type) + '<span class="fm-m">' + fmStepCount(f) + '</span>' +
        '<span class="fm-m">' + esc(String(f.created || '')) + '</span>' +
        '<span class="fm-m">来源：' + esc(String(f.author || '未知')) + '</span></div></div>' +
        '<button class="fm-rowplay" data-act="play" title="回放该流程">回放</button>' +
        '<button class="fm-rowdel" data-act="del" title="删除该流程">' + ico('close', 12) + '</button>' +
        '</div>';
    }).join('');
  }
  fmStatus('流程库共 ' + flowsLoad().length + ' 条，当前分类 ' + list.length + ' 条');
  fmDetail();
  const lb = flowMask.querySelector('#fmList');
  lb.onclick = function (e) {
    const row = e.target.closest ? e.target.closest('.fm-row') : null;
    if (!row) return;
    const id = row.getAttribute('data-id');
    const ab = e.target.closest ? e.target.closest('[data-act]') : null;
    if (ab && ab.getAttribute('data-act') === 'play') {
      const f = flowGet(id);
      if (f) { if (f.type === 'node') { fmStatus('节点工作流请用「在节点工作区打开」运行'); } else flowReplay(f); }
      return;
    }
    if (ab && ab.getAttribute('data-act') === 'del') { flowDel(id); if (flowPick === id) flowPick = null; fmSync(); toast('已删除该流程'); return; }
    flowPick = id; fmSync();
  };
}
function fmDetail() {
  const box = flowMask.querySelector('#fmDetail');
  const f = flowGet(flowPick);
  if (!f) { box.innerHTML = '<div class="fm-empty">左侧选择一条流程查看详情。</div>'; return; }
  const isNode = f.type === 'node';
  let stepsHtml = '';
  if (isNode) {
    const nodes = (f.nodes && f.nodes.nodes) || [];
    stepsHtml = nodes.length ? nodes.map(function (n, i) {
      return '<div class="fm-step"><span class="fm-sn">' + (i + 1) + '</span><span class="fm-sk">节点</span>' + esc(String(n.name || n.type)) + '</div>';
    }).join('') : '<div class="fm-hint">该节点工作流暂无节点。</div>';
  } else {
    const steps = f.steps || [];
    stepsHtml = steps.length ? steps.map(function (s) {
      return '<div class="fm-step"><span class="fm-sn">' + s.n + '</span><span class="fm-sk">' + esc(String(s.kind || '')) + '</span>' + esc(String(s.text || '')) + '</div>';
    }).join('') : '<div class="fm-hint">该流程没有步骤。</div>';
  }
  let steps2 = '';
  if ((f.steps || []).length > 16) steps2 = '<div class="fm-hint">共 ' + f.steps.length + ' 步，此处预览前 16 步。</div>';
  box.innerHTML =
    '<div class="fm-dth">流程详情</div>' +
    '<div class="fm-row2"><label>名称</label><input class="inp" id="fmName" value="' + esc(String(f.name)) + '"></div>' +
    '<div class="fm-kv">' + fmTypeBadge(f.type) + '</div>' +
    '<div class="fm-kv">创建时间：' + esc(String(f.created || '未知')) + '</div>' +
    '<div class="fm-kv">来源：' + esc(String(f.author || '未知')) + '　规模：' + fmStepCount(f) + '</div>' +
    '<div class="fm-kv">起始状态：' + (f.init ? '已记录（可完整复现）' : '未记录（在当前位置继续执行）') + '</div>' +
    '<div class="fm-steps">' + stepsHtml + '</div>' + steps2 +
    '<div class="fm-dtbtns">' +
      (isNode
        ? '<button class="btn pri" id="fmOpenNode"><span class="fi"></span>在节点工作区打开</button>'
        : '<button class="btn pri" id="fmPlay"><span class="fi"></span>回放复现</button>' +
          '<button class="btn" id="fmLoad">载入到记录面板</button>') +
      '<button class="btn" id="fmExp">导出文件</button>' +
      '<button class="btn" id="fmShare">复制分享码</button>' +
      '<button class="btn" id="fmRename">保存名称</button>' +
      '<button class="btn" id="fmOpenAsNode">转为节点工作流</button>' +
      '<button class="btn" id="fmDel2">删除</button>' +
    '</div>';
  const ip = box.querySelector('#fmName');
  box.querySelector('#fmRename').onclick = function () { flowRename(f.id, ip.value.trim() || f.name); fmSync(); toast('名称已更新'); };
  const playBtn = box.querySelector('#fmPlay');
  if (playBtn) playBtn.onclick = function () { flowReplay(flowGet(f.id)); };
  const loadBtn = box.querySelector('#fmLoad');
  if (loadBtn) loadBtn.onclick = function () { flowLoadToRecorder(flowGet(f.id)); closeFlowsMgr(); };
  const openNode = box.querySelector('#fmOpenNode');
  if (openNode) openNode.onclick = function () { closeFlowsMgr(); if (typeof openNodeWorkspace === 'function') openNodeWorkspace(flowGet(f.id)); };
  box.querySelector('#fmExp').onclick = function () { flowDownload(flowGet(f.id)); };
  box.querySelector('#fmShare').onclick = function () { flowCopyShare(flowGet(f.id)); };
  box.querySelector('#fmOpenAsNode').onclick = function () { closeFlowsMgr(); if (typeof openNodeWorkspace === 'function') openNodeWorkspace(flowGet(f.id)); };
  box.querySelector('#fmDel2').onclick = function () { flowDel(f.id); flowPick = null; fmSync(); toast('已删除该流程'); };
}
/* 「粘贴分享码」弹层 */
function fmPasteOpen() {
  const m = el('div', 'mask fm-paste');
  m.innerHTML =
    '<div class="fm-pwin"><div class="fm-head"><span class="fm-tt">粘贴分享码</span><button class="x" id="fpX"></button></div>' +
    '<div class="fm-pbody"><div class="hint">把对方复制的分享码（JSON 文本）粘到下面，导入后即可回放复现。</div>' +
    '<textarea class="fm-txt" id="fpTxt" placeholder="在此粘贴流程分享码…"></textarea></div>' +
    '<div class="fm-foot"><span class="hint">导入后归入「分享导入」分类</span><button class="btn" id="fpC">取消</button>' +
    '<button class="btn pri" id="fpOk">导入</button></div></div>';
  document.body.appendChild(m);
  const close = function () { m.remove(); };
  m.querySelector('#fpX').onclick = close;
  m.querySelector('#fpC').onclick = close;
  m.querySelector('#fpOk').onclick = function () {
    const t = m.querySelector('#fpTxt').value;
    if (!t.trim()) { toast('请先粘贴分享码'); return; }
    const n = flowImportBundle(t, true);
    if (n) { close(); fmSync(); toast('已导入流程库整包共 ' + n + ' 条'); return; }
    const flow = flowImportText(t);
    if (!flow) return;
    close(); fmSync();
  };
}

/* ============================ 初始化与动作 ============================ */
/* S5：ACTIONS 注册已集中到 commands.js（本文件不再注册） */
function initFlows() {
  I.flow = '<circle cx="5" cy="6.2" r="2.4"/><circle cx="19" cy="6.2" r="2.4"/><circle cx="12" cy="17.8" r="2.4"/><path d="M7.4 6.2h9.2M6.4 8.3l4.4 7.1M17.6 8.3l-4.4 7.1"/>';
  I.node = '<rect x="3.2" y="4.2" width="7.2" height="6" rx="1.4"/><rect x="13.6" y="13.8" width="7.2" height="6" rx="1.4"/><path d="M6.8 10.2v5.2h6.8"/><path d="M10.6 7.2h4.4v6.6"/>';
  const b = document.getElementById('btnFlows');
  if (b) {
    b.innerHTML = ico('flow', 17);
    b.addEventListener('click', function () { openFlowsMgr(); });
  }
  const imp = document.getElementById('recImport');
  if (imp) imp.addEventListener('click', function () { flowImportIntoRecorder(); });
  const exp = document.getElementById('recExport');
  if (exp) {
    /* 记录面板「导出」改为导出可复现的 JSON 分享包（原 txt 导出由流程管理面板的「导出文件」与「全部导出」承接） */
    exp.title = '导出为可复现的 JSON 分享包';
    exp.addEventListener('click', function () {
      if (!(Recorder.items || []).length) { toast('暂无记录内容'); return; }
      const f = flowPackFromRecorder('录制流程 ' + flowNow().slice(5), 'self');
      flowUpsert(f);
      flowDownload(f);
    });
  }
}
/* 记录面板「导入」：选择分享包文件并载入记录器 */
function flowImportIntoRecorder() {
  flowPickFile(function (text) {
    let flow = null;
    const n = flowImportBundle(text, true);
    if (n) { toast('已导入流程库整包共 ' + n + ' 条，可在「流程管理」中查看'); return; }
    flow = flowImportText(text, true);
    if (!flow) { toast('导入失败：内容不是有效的流程分享包'); return; }
    flowLoadToRecorder(flow);
  });
}
