/* ===========================================================================
 * backend.js —— 本地数据增强服务客户端（可选模块）
 * ---------------------------------------------------------------------------
 * 说明：本界面的主体仍是纯前端，双击 HTML 就能用。本模块额外提供一个「可选的
 *   本地 Python 服务」接入层：把重数据处理交给本机 Python（server/server.py），
 *   前端只负责取数与回写。服务默认监听 http://127.0.0.1:8765。
 *
 * 一、通信层
 *   - beCall(path, body, cb)  用 fetch 调后端接口，5 秒超时自动中止
 *   - beCheck(silent, cb)     调 /api/health 探测服务是否在运行（启动时静默探测）
 *   - 用 text/plain 发送 JSON，避免跨域预检，file:// 打开也能连本机服务
 *
 * 二、数据准备与回写
 *   - beSelRows()   当前选区内容 → 二维数组
 *   - beUsedRows()  当前工作表已用区域 → 二维数组
 *   - beWrite(r,c,rows) 把二维数组写回工作表（带撤销、重算、重绘）
 *   - beCsv(rows) / beDownload(name,text) 生成 CSV 文本并触发下载
 *
 * 三、对话框「数据增强」（数据选项卡 · 数据工具 → 数据增强）
 *   - 服务状态条 + 7 个操作：检测服务 / 导入 CSV / 导出 CSV / 描述统计 /
 *     透视汇总 / 按首列排序 / 去除重复行；结果表格就地展示
 *   - 需要后端的三项在未连接时自动置灰，并在下方给出启动命令提示
 *
 * 对外：initBackend()（由 17-bootstrap.js 的 boot() 调用）、ACTIONS.dataBoost
 * 依赖：core.js、model.js、render.js、formula.js、history.js、dialogs.js
 * =========================================================================== */
const BE = { url: 'http://127.0.0.1:8765', on: false, info: null, msg: '未检测', checking: false };
const BE_NEED = ['stats', 'pivot', 'sort', 'dedup'];
/* ------------------------- 通信层 ------------------------- */
function beCall(path, body, cb) {
  if (typeof fetch !== 'function' || typeof AbortController !== 'function') {
    if (window.RSLog) { window.RSLog.warn('本地服务', '当前浏览器环境不支持网络请求，已跳过 ' + path); }
    cb(new Error('当前环境不支持网络请求'), null);
    return;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 5000);
  const opt = { method: body ? 'POST' : 'GET', signal: ctrl.signal, cache: 'no-store' };
  if (body) {
    opt.body = JSON.stringify(body);
    opt.headers = { 'Content-Type': 'text/plain;charset=UTF-8' };
  }
  fetch(BE.url + path, opt).then(function (r) {
    clearTimeout(timer);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (j) {
    cb(null, j);
  }).catch(function (e) {
    clearTimeout(timer);
    /* 静默探测（/api/health）失败属常态，只记调试级；其余接口失败记警告并保留原文 */
    if (window.RSLog) {
      window.RSLog.log(path === '/api/health' ? 'debug' : 'warn', '本地服务',
        (body ? 'POST ' : 'GET ') + path + ' 调用失败：' + (e && e.message ? e.message : e));
    }
    cb(e, null);
  });
}
function beCheck(silent, cb) {
  if (BE.checking) return;
  BE.checking = true;
  beCall('/api/health', null, function (err, j) {
    BE.checking = false;
    if (err || !j || !j.ok) { BE.on = false; BE.info = null; BE.msg = '未检测到服务'; }
    else { BE.on = true; BE.info = j; BE.msg = '已连接'; }
    if (!silent) toast(BE.on ? '已连接本地数据服务（Python ' + (BE.info.python_short || '') + '）' : '未检测到本地服务，请先运行 python server/server.py');
    if (cb) cb();
  });
}
/* ------------------------- 取数与回写 ------------------------- */
function beNum(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}
function beSelRows() {
  const ns = normSel(), rows = [], cs = CS().cells;
  for (let r = ns.r1; r <= ns.r2; r++) {
    const row = [];
    for (let c = ns.c1; c <= ns.c2; c++) { const ct = cs[r + '_' + c]; row.push(ct ? (ct.v == null ? '' : ct.v) : ''); }
    rows.push(row);
  }
  return rows;
}
function beUsedRows() {
  const s = CS();
  let r1 = -1, c1 = -1, r2 = -1, c2 = -1;
  /* S6.17：改用存储层遍历——Object.keys(s.cells) 要拼出全部键字符串（实测 3516 ms），
     且随后取属性会把每个格物化成 live 活对象。 */
  s._store.each(function (r, c, ct) {
    if (!ct || (ct.v === '' && !ct.f)) return;
    if (r1 < 0 || r < r1) r1 = r;
    if (c1 < 0 || c < c1) c1 = c;
    if (r > r2) r2 = r;
    if (c > c2) c2 = c;
  });
  if (r2 < 0) return null;
  const rows = [], cs2 = s.cells;
  for (let r = r1; r <= r2; r++) {
    const row = [];
    for (let c = c1; c <= c2; c++) { const ct = cs2[r + '_' + c]; row.push(ct ? (ct.v == null ? '' : ct.v) : ''); }
    rows.push(row);
  }
  return { rows: rows, r1: r1, c1: c1 };
}
function beWrite(r0, c0, rows) {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return Promise.resolve(); }
  pushUndo();
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < rows[i].length; j++) {
      const r = r0 + i, c = c0 + j;
      if (r >= MAXR || c >= MAXC) continue;
      const v = rows[i][j];
      if (typeof v === 'number') { const ct = ensureCell(r, c); ct.f = ''; ct.err = null; ct.v = v; }
      else setCellInput(r, c, String(v == null ? '' : v));
    }
  }
  return rsRecalcThen(function () {
    renderGrid();
    syncFxBar();
    autoSaveHint();
  });
}
function beCsvCell(v) {
  const t = String(v == null ? '' : v);
  return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}
function beCsv(rows) { return rows.map(function (r) { return r.map(beCsvCell).join(','); }).join('\r\n'); }
function beDownload(name, text) {
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}
/* ------------------------- IndexedDB 溢出存储与 localStorage 回退 ------------------------- */
const BE_SNAPSHOT_DB = 'rescrub-light-store', BE_SNAPSHOT_STORE = 'snapshots', BE_SNAPSHOT_LS = '__rescrub_snapshot__';
const BE_SNAPSHOT_LS_AT = '__rescrub_snapshot_at__', BE_SNAPSHOT_LS_ID = '__rescrub_snapshot_id__';
function beOpenSnapshotDB() {
  return new Promise(function (resolve, reject) {
    if (typeof indexedDB === 'undefined') { reject(new Error('当前环境不支持 IndexedDB')); return; }
    const req = indexedDB.open(BE_SNAPSHOT_DB, 1);
    req.onupgradeneeded = function (e) {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(BE_SNAPSHOT_STORE)) db.createObjectStore(BE_SNAPSHOT_STORE, { keyPath: 'id' });
    };
    req.onsuccess = function (e) { resolve(e.target.result); };
    req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
  });
}
function beSnapshotTx(db, mode) { return db.transaction(BE_SNAPSHOT_STORE, mode).objectStore(BE_SNAPSHOT_STORE); }
/* ---------- S6.38 多标签页写入协调 ----------
   问题：两个标签页打开同一个工作簿，A 改了保存，B（数据较旧）再保存就会
         把 A 的改动**静默覆盖**掉 —— 典型的最后写入者获胜导致的数据丢失。
   做法：
     1) 用 Web Locks 的排他锁把「读磁盘元信息 → 写盘」这一段串起来；
     2) 本标签页记住「自己这份数据是从哪个快照派生的」（beTabSnapshotId）；
     3) 保存前在锁内比对磁盘上的快照 id：不同说明**别的标签页已保存过**，
        此时先问用户（覆盖 / 取消），不静默覆盖。
   没有 navigator.locks 时（老浏览器 / 非安全上下文）退化为直接执行：
   失去互斥，但功能不坏 —— 属于「宁可少保护，不可不可用」。 */
let beTabSnapshotId = '';
let beLastConflictKind = '';   /* S6.66：最近一次冲突的类型（other-tab / fresh-session），供 UI 措辞 */
function beWithWriteLock(fn) {
  try {
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request('rescrub-write', { mode: 'exclusive' }, function () { return fn(); });
    }
  } catch (e) { /* 锁不可用则直接执行 */ }
  return Promise.resolve().then(fn);
}
/* 只读磁盘上的快照元信息（不恢复内容）：用于判断有没有别的标签页保存过 */
function bePersistedMeta() {
  return beOpenSnapshotDB().then(function (db) {
    return new Promise(function (resolve) {
      const req = beSnapshotTx(db, 'readonly').get('current');
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { resolve(null); };
    });
  }).then(function (rec) {
    const local = beLocalSnapshotRecord();
    if (local && Number(local.at) > Number((rec && rec.at) || 0)) return local;
    return rec || null;
  }).catch(function () { return null; });
}
/* ---------- S6.42 另存为 / 最近文件 ----------
   原先「另存为」只弹一句「已另存为新工作簿」、
   「最近使用」直接硬编码三条假数据 —— 都是假功能。
   现在：另存为写入一条**独立命名**的快照记录（不覆盖 current），
        最近文件列出真实存在的命名快照与 current。 */
const BE_NAMED_PREFIX = 'named:';
/* 列出本地已保存的快照（{ id, at, name }）；不支持时返回空数组（不编造） */
function beListSnapshots() {
  return beOpenSnapshotDB().then(function (db) {
    return new Promise(function (resolve) {
      let store;
      try { store = beSnapshotTx(db, 'readonly'); } catch (e) { resolve([]); return; }
      if (!store.getAll) { resolve([]); return; }
      const req = store.getAll();
      req.onsuccess = function () {
        const rows = (req.result || []).map(function (r) {
          return { id: r && r.id ? r.id : '', at: Number(r && r.at) || 0,
            name: r && r.id && r.id.indexOf(BE_NAMED_PREFIX) === 0 ? r.id.slice(BE_NAMED_PREFIX.length) : (r && r.id === 'current' ? '当前工作簿' : '') };
        });
        rows.sort(function (a, b) { return b.at - a.at; });
        resolve(rows);
      };
      req.onerror = function () { resolve([]); };
    });
  }).catch(function () { return []; });
}
/* 另存为：写一条命名快照（不覆盖 current，也不改变当前页的保存基线） */
function saveWorkbookNamed(name) {
  const nm = String(name || '').trim();
  if (!nm) return Promise.resolve('empty-name');
  /* S6.46（B2）：闸门与串行化交给 rsRunWrite，并发另存为排队执行 */
  return rsRunWrite('saveAs', function () {
  const at = Date.now(), snapshotId = blockOverflowNewSnapshotId();
  const takeSnapshot = function () {
    if (typeof snapshotCompactAsync === 'function') return snapshotCompactAsync({});
    if (typeof snapshotCompact === 'function') return Promise.resolve(snapshotCompact());
    return Promise.resolve(snapshot());
  };
  return takeSnapshot().then(function (json) {
    return beOpenSnapshotDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(BE_SNAPSHOT_STORE, 'readwrite'), store = tx.objectStore(BE_SNAPSHOT_STORE);
        store.put({ id: BE_NAMED_PREFIX + nm, json: json, at: at, snapshotId: snapshotId });
        tx.oncomplete = function () { resolve(snapshotId); };
        tx.onerror = function () { reject(tx.error || new Error('IndexedDB 写入失败')); };
        tx.onabort = function () { reject(tx.error || new Error('IndexedDB 写入中止')); };
      });
    }).then(function () { return 'indexeddb'; }).catch(function () {
      try { localStorage.setItem(BE_NAMED_PREFIX + nm, json); return 'localStorage'; } catch (e) { return 'failed'; }
    });
  }).then(function (where) {
    return where;
  });
  });
}
/* 打开一条命名快照（恢复工作簿） */
function loadWorkbookNamed(id) {
  const key = String(id || '');
  if (!key) return Promise.resolve('empty');
  return beOpenSnapshotDB().then(function (db) {
    return new Promise(function (resolve) {
      const req = beSnapshotTx(db, 'readonly').get(key);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { resolve(null); };
    });
  }).then(function (rec) {
    if (!rec || !rec.json) {
      try { const j = localStorage.getItem(key); if (j) return { id: key, json: j, at: 0, snapshotId: '' }; } catch (e) { /* ignore */ }
      return null;
    }
    return rec;
  }).then(function (rec) {
    if (!rec) return 'empty';
    const json = String(rec.json);
    try {
      if (typeof restore === 'function') restore(json);
      else { const data = JSON.parse(json); if (typeof applySnapshot === 'function') applySnapshot(data); }
    } catch (e) { return 'error'; }
    if (typeof renderGrid === 'function') renderGrid();
    if (typeof renderSheetTabs === 'function') renderSheetTabs();
    if (typeof layout === 'function') layout();
    if (typeof invalidateGraph === 'function') invalidateGraph();
    beTabSnapshotId = rec.snapshotId || '';
    return 'indexeddb';
  }).catch(function () { return 'error'; });
}
function beSaveLocalFallback(json, at, snapshotId) {
  try {
    localStorage.setItem(BE_SNAPSHOT_LS, json);
    localStorage.setItem(BE_SNAPSHOT_LS_AT, String(at || 0));
    localStorage.setItem(BE_SNAPSHOT_LS_ID, snapshotId || '');
    return true;
  } catch (e) { return false; }
}
function saveWorkbookIDB(opts) {
  const force = !!(opts && opts.force);
  /* 整簿 JSON 是完整外部契约：序列化前必须把冷块全部换入，不能只保存热区。 */
  /* S6.26 原先查闸门拒绝并发保存；S6.46（B2）后改为经 rsRunWrite 串行排队——
     快照仍取「整簿一致」点（排序/结构要么没开始、要么已结束），不再有半状态快照。 */
  /* S6.4：保存前若已超水位，先换出非视口块，降低常驻内存（失败不影响保存） */
  const ready = (typeof blockOverflowLoadAll === 'function' ? blockOverflowLoadAll() : Promise.resolve())
    .then(function () { return typeof blockOverflowMaybeRun === 'function' ? blockOverflowMaybeRun(false) : null; });
  return rsRunWrite('save', function () {
  return ready.then(function () {
    const token = blockOverflowCaptureSnapshot();
    /* S6.3：内部持久化改用紧凑格式 v2（体积约 1/5、JSON.parse 快一个量级），
       读取端 restore() 同时接受 v1 / v2，因此旧版留下的 v1 快照照常可恢复。
       S6.12：改用异步分片版本，保存大工作簿时不再独占主线程约 0.6 s。 */
    const at = Date.now(), snapshotId = blockOverflowNewSnapshotId();
    const takeSnapshot = function () {
      if (typeof snapshotCompactAsync === 'function') return snapshotCompactAsync({});
      if (typeof snapshotCompact === 'function') return Promise.resolve(snapshotCompact());
      return Promise.resolve(snapshot());
    };
    const write = function (json) {
      return beOpenSnapshotDB().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(BE_SNAPSHOT_STORE, 'readwrite'), store = tx.objectStore(BE_SNAPSHOT_STORE);
          store.put({ id: 'current', json: json, at: at, snapshotId: snapshotId });
          tx.oncomplete = function () { resolve(snapshotId); };
          tx.onerror = function () { reject(tx.error || new Error('IndexedDB 写入失败')); };
          tx.onabort = function () { reject(tx.error || new Error('IndexedDB 写入中止')); };
        });
      }).then(function (id) {
        return blockOverflowCompleteSnapshot(id, token).then(function () { return 'indexeddb'; });
      }).catch(function () {
        if (beSaveLocalFallback(json, at, snapshotId)) {
          return blockOverflowCompleteSnapshot(snapshotId, token).then(function () { return 'localStorage'; });
        }
        /* S6.42：IndexedDB 与 localStorage 都写不进去（如隐私模式 / 存储被禁用）。
           旧实现返回 'memory'，界面却据此说「已回退到 localStorage 保存」——**这是谎报**。
           实测：本机 headless Firefox 的 IndexedDB 与 localStorage 同时报 NS_ERROR_FAILURE。
           现在如实返回 'failed'，界面明确告知没有保存成功。 */
        return 'failed';
      });
    };
    return takeSnapshot().then(function (json) {
      /* S6.38：在写锁内先比对磁盘上的快照 id。
         本标签页是从某个快照派生的，而磁盘上已是别的 id → 别的标签页保存过 → 冲突。
         基线未知（本页不是从已存快照加载的）时不判冲突：那是「新建工作簿」的正常情形。 */
      return beWithWriteLock(function () {
        return bePersistedMeta().then(function (meta) {
          const diskId = (meta && meta.snapshotId) || '';
          /* S6.66 修正：原先多了一个 `beTabSnapshotId &&` 守卫，理由是「基线未知＝新建工作簿，
             属正常情形」。这个推理是**错的**：应用启动时并不自动恢复磁盘快照，因此新开的标签页
             基线恒为空 —— 于是「开两个标签页各自编辑各自保存」这个最典型的场景**完全不受保护**，
             后保存的一方会静默覆盖前者（已用真实双标签页实测复现）。
             「首次运行、磁盘为空」的正常情形由 `diskId &&` 挡住，不需要那个守卫。 */
          if (!force && diskId && diskId !== beTabSnapshotId) {
            /* 记录冲突类型，供 UI 给出诚实文案（两种情形的措辞不同）：
               other-tab    —— 本页从磁盘加载过，之后别的标签页又保存了；
               fresh-session—— 本页从未加载磁盘快照（新开标签页 / 新建工作簿），但磁盘上已有数据。 */
            beLastConflictKind = beTabSnapshotId ? 'other-tab' : 'fresh-session';
            return 'conflict';
          }
          return write(json);
        });
      });
    }).then(function (where) {
      if (where === 'conflict') return 'conflict';
      if (where === 'indexeddb' || where === 'localStorage') beTabSnapshotId = snapshotId;
      return where;
    });
  });
  });
}
function beRestoreSnapshot(json, snapshotId, where) {
  restore(json);
  blockOverflowSetSnapshotState(snapshotId, true);
  return blockOverflowRecoverWorkbook().then(function () { return where; });
}
function beLocalSnapshotRecord() {
  const json = localStorage.getItem(BE_SNAPSHOT_LS);
  if (!json) return null;
  return { json: json, at: Number(localStorage.getItem(BE_SNAPSHOT_LS_AT)) || 0,
    snapshotId: localStorage.getItem(BE_SNAPSHOT_LS_ID) || '' };
}
function beFallbackSnapshot() {
  const record = beLocalSnapshotRecord();
  return record ? beRestoreSnapshot(record.json, record.snapshotId, 'localStorage') : Promise.resolve('empty');
}
function loadWorkbookIDB() {
  return beOpenSnapshotDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      const req = beSnapshotTx(db, 'readonly').get('current');
      req.onsuccess = function () { resolve(req.result && req.result.json ? req.result : null); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 读取失败')); };
    });
  }).then(function (record) {
    const local = beLocalSnapshotRecord();
    /* 双存储可能因后续回退保存而不同步，不能盲选较旧的 IDB 快照。 */
    if (record && local && Number(local.at) > Number(record.at || 0)) {
      beTabSnapshotId = local.snapshotId || '';   /* S6.38：本页数据派生自这个快照 */
      return beRestoreSnapshot(local.json, local.snapshotId, 'localStorage');
    }
    if (record) {
      beTabSnapshotId = record.snapshotId || '';   /* S6.38：本页数据派生自这个快照 */
      return beRestoreSnapshot(record.json, record.snapshotId || '', 'indexeddb');
    }
    return beFallbackSnapshot();
  }).catch(function () { return beFallbackSnapshot(); });
}
/* ------------------------- 对话框 ------------------------- */
function beSyncDlg(dlg) {
  const dot = dlg.querySelector('.be-dot'), tt = dlg.querySelector('.tt'), sub = dlg.querySelector('.sub');
  if (BE.on) {
    dot.classList.add('on');
    tt.textContent = '本地服务已连接';
    sub.textContent = BE.url.replace('http://', '') + (BE.info && BE.info.pandas ? ' · pandas 可用' : '');
  } else {
    dot.classList.remove('on');
    tt.textContent = '未连接本地服务（纯前端模式）';
    sub.textContent = BE.msg;
  }
  $$('.be-actions button', dlg).forEach(function (b) {
    b.disabled = BE_NEED.indexOf(b.getAttribute('data-be')) >= 0 && !BE.on;
  });
}
function beShowTable(dlg, headers, rows, note) {
  const box = dlg.querySelector('.be-out');
  if (!rows || !rows.length) { box.innerHTML = '<div class="empty">没有可显示的结果。</div>'; return; }
  let h = '<table>';
  if (headers && headers.length) h += '<tr>' + headers.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr>';
  h += rows.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + esc(x == null ? '' : x) + '</td>'; }).join('') + '</tr>'; }).join('');
  h += '</table>';
  box.innerHTML = h;
  if (note) toast(note);
}
function beShowText(dlg, text) { dlg.querySelector('.be-out').innerHTML = '<div class="empty">' + esc(text) + '</div>'; }
/* S6.38：检测到别的标签页保存过 → 不静默覆盖，让用户选。 */
/* S6.42：文件菜单「保存」与「自动保存」的统一出口。
   返回值语义与 saveWorkbookIDB 一致：indexeddb / localStorage / conflict / busy / unavailable。
   conflict（别的标签页保存过）**不自动覆盖**：弹独立对话框让用户选。 */
function beSaveWorkbookUI(opts) {
  if (typeof saveWorkbookIDB !== 'function') {
    toast('当前环境不支持本地保存，请用「导出」保存为文件。');
    return Promise.resolve('unavailable');
  }
  return saveWorkbookIDB(opts || {}).then(function (where) {
    if (where === 'conflict') {
      if (typeof bePromptSaveConflict === 'function') bePromptSaveConflict();
      else toast('检测到其它标签页已保存过，请手动处理冲突。');
      return where;
    }
    if (where === 'busy') { toast('正在处理其它操作，请稍候再保存。'); return where; }
    if (where === 'indexeddb') toast('已保存到 IndexedDB。');
    else if (where === 'localStorage') toast('IndexedDB 不可用，已回退到 localStorage 保存。');
    else if (where === 'failed') toast('保存失败：浏览器拒绝了本地存储写入（可能是隐私模式或磁盘受限）。请改用「导出」保存为文件。');
    else toast('保存未完成，请稍后重试。');
    if (typeof beAutoSaveClearDirty === 'function') beAutoSaveClearDirty();
    return where;
  });
}
/* 独立弹窗形式的冲突处理（文件菜单 / 自动保存触发时用；面板里用 beShowSaveConflict 内嵌版） */
function bePromptSaveConflict() {
  if (typeof openDialog !== 'function') { toast('检测到其它标签页已保存过，请手动处理冲突。'); return; }
  openDialog('saveConflictDlg');
}

/* ---------- S6.47 启动时提示载入已存工作簿（产品决定：方案 B） ----------
   背景（这是个**语义空洞**，也是 S6.44 那个数据丢失缺陷的根源）：
   磁盘上可能有用户保存的工作簿，但应用启动时**不自动恢复** —— 新标签页显示的是演示数据，
   用户必须自己去面板点「加载」才拿得回来。后果：
     1) 用户很可能以为打开的就是自己的数据，在演示数据上编辑半天；
     2) 保存时才发现要覆盖存档（S6.44 之后会被冲突对话框拦住 ✓，但白干的时间已经花了）。
   决定：**启动时检测存档并询问**（不自动载入 —— 那会与「演示工作簿」定位冲突且拖慢首屏；
   也不保持沉默 —— 那等于让用户自己踩坑）。
   实现要求：异步、不阻塞启动、幂等（每页只问一次）、失败静默（IDB 不可用时不打扰用户）。 */
let beArchivePrompted = false;
function bePromptLoadArchive() {
  if (beArchivePrompted) return Promise.resolve('already');
  /* 本页已从存档加载过（基线非空）→ 不需要问 */
  if (beTabSnapshotId) { beArchivePrompted = true; return Promise.resolve('loaded'); }
  return bePersistedMeta().then(function (meta) {
    if (!meta || !meta.json) return 'none';          /* 首次运行：没有存档，安静跳过 */
    beArchivePrompted = true;
    if (typeof openDialog !== 'function') return 'no-dialog';
    openDialog('loadArchiveDlg', {
      at: meta.at || 0,
      bytes: (meta.json || '').length,
      snapshotId: meta.snapshotId || ''
    });
    return 'prompted';
  }).catch(function () { return 'error'; });           /* 探测失败不打扰用户 */
}
/* ---- 自动保存（S6.42）：把 SYS_CFG.autoSave / autoSaveMin 从「摆设」变成真功能 ---- */
let beAutoSaveTimer = null, beAutoSaveDirty = false;
function beAutoSaveClearDirty() { beAutoSaveDirty = false; }
function beAutoSaveMarkDirty() {
  beAutoSaveDirty = true;
  beAutoSaveSchedule();
}
function beAutoSaveSchedule() {
  if (beAutoSaveTimer) { clearTimeout(beAutoSaveTimer); beAutoSaveTimer = null; }
  if (typeof SYS_CFG === 'undefined' || !SYS_CFG.autoSave) return;
  const min = SYS_CFG.autoSaveMin > 0 ? SYS_CFG.autoSaveMin : 10;
  beAutoSaveTimer = setTimeout(function () {
    beAutoSaveTimer = null;
    if (!beAutoSaveDirty) { beAutoSaveSchedule(); return; }   /* 没有新改动就不必存 */
    if (typeof saveWorkbookIDB !== 'function') return;
    saveWorkbookIDB().then(function (where) {
      if (where === 'busy') { beAutoSaveSchedule(); return; }        /* 忙则稍后再试 */
      if (where === 'conflict') {
        /* 自动保存**不覆盖**别人的版本：提示用户去处理 */
        toast('检测到其它标签页已保存过，自动保存已暂停，请手动处理冲突。');
        return;
      }
      if (where === 'indexeddb' || where === 'localStorage') beAutoSaveDirty = false;
      beAutoSaveSchedule();
    });
  }, min * 60000);
}
function beShowSaveConflict(dlg) {
  const out = dlg.querySelector('.be-out');
  const html = [];
  /* S6.66：两种冲突的成因不同，措辞必须分别诚实 —— 把「新会话覆盖已存工作簿」
     说成「另一个标签页保存过」会误导用户去找一个并不存在的标签页。 */
  html.push(beLastConflictKind === 'fresh-session'
    ? '<div class="empty">磁盘上<strong>已有一个保存过的工作簿</strong>，而本页数据不是从它加载的（新开标签页或新建工作簿）。直接保存会<strong>丢弃已存的那份</strong>。</div>'
    : '<div class="empty">检测到<strong>另一个标签页</strong>已经保存过这个工作簿。直接保存会丢弃对方的改动。</div>');
  html.push('<div class="be-actions" style="margin-top:10px">');
  html.push('<button data-be-cf="overwrite">仍然覆盖保存</button>');
  html.push('<button data-be-cf="reload">放弃改动并加载已存版本</button>');
  html.push('<button data-be-cf="cancel">取消</button></div>');
  out.innerHTML = html.join('');
  const on = function (cmd, fn) {
    const btn = out.querySelector('[data-be-cf="' + cmd + '"]');
    if (btn) btn.onclick = fn;
  };
  on('overwrite', function () {
    beShowText(dlg, '正在覆盖保存…');
    saveWorkbookIDB({ force: true }).then(function (w) {
      beShowText(dlg, w === 'indexeddb' ? '已覆盖保存到 IndexedDB（current）。' : '已覆盖保存（回退到 localStorage）。');
    });
  });
  on('reload', function () {
    beShowText(dlg, '正在加载已存版本…');
    loadWorkbookIDB().then(function (where) {
      beShowText(dlg, where === 'empty' ? '没有可恢复的工作簿快照。' : '已从 ' + where + ' 恢复工作簿。');
    });
  });
  on('cancel', function () { beShowText(dlg, '已取消保存，工作簿未被改动。'); });
}
function beImportCsvStream(text, ns) {
  if (typeof rsIsBusy === 'function' && rsIsBusy()) { toast('正在处理，请稍候'); return Promise.resolve({ rows: 0, cells: 0 }); }
  const store = CS()._store, sc = csvScanner(null);
  pushUndo();
  const opts = { dirty: true, sheetName: CS().name };
  let rows = 0;
  function feed(chunk) { rows += storeWriteRows(store, rows, 0, sc.feed(chunk), opts); }
  function finish() {
    rows += storeWriteRows(store, rows, 0, sc.end(), opts);
    return rsRecalcThen(function () {
      renderGrid(); syncFxBar();
    }).then(function () {
      return { rows: rows, cells: store.keys().length };
    });
  }
  if (text.chunks && typeof Symbol !== 'undefined' && Symbol.asyncIterator &&
      typeof text.chunks[Symbol.asyncIterator] === 'function') {
    return (async function () {
      for await (const chunk of text.chunks) feed(chunk);
      return finish();
    })();
  }
  (text.chunks || [text]).forEach(feed);
  return finish();
}
/* 各操作：cmd 与按钮 data-be 对应 */
function beRun(cmd, dlg) {
  if (cmd === 'check') { beCheck(false, function () { beSyncDlg(dlg); }); return; }
  if (cmd === 'saveLocal') {
    beShowText(dlg, '正在保存工作簿到 IndexedDB…');
    saveWorkbookIDB().then(function (where) {
      if (where === 'conflict') { beShowSaveConflict(dlg); return; }
      if (where === 'busy') { beShowText(dlg, '正在处理其它操作，请稍候再保存。'); return; }
      if (where === 'indexeddb') beShowText(dlg, '已保存到 IndexedDB（current）。');
      else if (where === 'localStorage') beShowText(dlg, 'IndexedDB 不可用或写入失败，已回退到 localStorage 保存。');
      else if (where === 'failed') beShowText(dlg, '保存失败：浏览器拒绝了本地存储写入（IndexedDB 与 localStorage 均不可用）。请改用「导出」保存为文件。');
      else beShowText(dlg, '保存未完成，请稍后重试。');
    });
    return;
  }
  if (cmd === 'loadLocal') {
    loadWorkbookIDB().then(function (where) {
      if (where === 'empty') { beShowText(dlg, '没有可恢复的工作簿快照。'); return; }
      beShowText(dlg, '已从 ' + where + ' 恢复工作簿。');
    });
    return;
  }
  if (cmd === 'overflow') {
    beShowText(dlg, '正在将非视口 Block 写入外部存储…');
    blockOverflowEvictWorkbook().then(function (stat) {
      renderGrid();
      beShowText(dlg, stat.manifestError
        ? '已换出 ' + stat.evicted + ' 个 Block，但清单写入失败：' + stat.manifestError + '。块记录已保留，恢复时会按快照 ID 尝试逐条核对。'
        : '已换出 ' + stat.evicted + ' 个 Block，当前冷块 ' + stat.cold + ' 个。滚动时按需换入；全表操作前请加载全部冷块。');
    }).catch(function (e) { beShowText(dlg, 'Block 换出失败：' + e.message); });
    return;
  }
  if (cmd === 'loadBlocks') {
    beShowText(dlg, '正在加载全部冷 Block…');
    blockOverflowLoadAll().then(function () {
      return rsRecalcThen(function () {
        renderGrid();
        beShowText(dlg, '全部冷 Block 已换入，可以执行全表同步操作。');
      });
    }).catch(function (e) { beShowText(dlg, 'Block 加载失败：' + e.message); });
    return;
  }
  if (cmd === 'export') {
    const u = beUsedRows();
    if (!u) { beShowText(dlg, '当前工作表还没有数据。'); return; }
    beDownload(CS().name + '.csv', beCsv(u.rows));
    beShowText(dlg, '已导出 ' + u.rows.length + ' 行 × ' + (u.rows[0] ? u.rows[0].length : 0) + ' 列到 ' + CS().name + '.csv');
    return;
  }
  if (cmd === 'import') {
    const input = dlg.querySelector('#beFile');
    input.value = '';
    input.click();
    return;
  }
  /* 以下四项需要后端 */
  if (!BE.on) { beShowText(dlg, '该操作依赖本地 Python 服务，请先在命令行运行：python server/server.py'); return; }
  const ns = normSel();
  const rows = beSelRows();
  if (cmd === 'stats') {
    const vals = [];
    for (let i = 0; i < rows.length; i++) for (let j = 0; j < rows[i].length; j++) { const n = beNum(rows[i][j]); if (n != null) vals.push(n); }
    if (!vals.length) { beShowText(dlg, '选区内没有数值，无法统计。'); return; }
    beCall('/api/stats', { values: vals }, function (err, j) {
      if (err || !j || !j.ok) { beShowText(dlg, '统计失败：' + (err ? err.message : '服务返回异常')); return; }
      const s = j.stats;
      beShowTable(dlg, ['统计量', '数值'], [
        ['样本个数', s.count], ['求和', s.sum], ['平均值', s.mean], ['中位数', s.median],
        ['最小值', s.min], ['最大值', s.max], ['标准差', s.stdev], ['方差', s.variance],
        ['下四分位', s.q1], ['上四分位', s.q3], ['去重个数', s.distinct]
      ]);
    });
    return;
  }
  if (cmd === 'pivot') {
    beCall('/api/pivot', { rows: rows, keyCol: 0, valCol: -1, agg: 'sum' }, function (err, j) {
      if (err || !j || !j.ok) { beShowText(dlg, '透视失败：' + (err ? err.message : '服务返回异常')); return; }
      beShowTable(dlg, j.headers, j.rows);
      const out = [j.headers].concat(j.rows);
      return beWrite(ns.r1, ns.c2 + 2, out).then(function () {
        toast('已把透视结果写到 ' + refOf(ns.r1, ns.c2 + 2) + ' 右侧');
      });
    });
    return;
  }
  if (cmd === 'sort' || cmd === 'dedup') {
    const body = cmd === 'sort' ? { rows: rows, col: 0, desc: false, numeric: true, hasHeader: false } : { rows: rows, cols: null };
    beCall(cmd === 'sort' ? '/api/sort' : '/api/dedup', body, function (err, j) {
      if (err || !j || !j.ok) { beShowText(dlg, '处理失败：' + (err ? err.message : '服务返回异常')); return; }
      return beWrite(ns.r1, ns.c1, j.rows).then(function () {
        beShowTable(dlg, null, j.rows.slice(0, 30), cmd === 'sort' ? '已按首列升序重排选区' : '已删除重复行');
      });
    });
    return;
  }
}
async function beFileChunks(file, size) {
  const chunks = [];
  for (let off = 0; off < file.size; off += size) chunks.push(await file.slice(off, Math.min(file.size, off + size)).text());
  return chunks;
}
function beUtf8Decoder() {
  return typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
}
async function beReadFileChunk(file, start, end, decoder) {
  const part = file.slice(start, end);
  if (decoder && typeof part.arrayBuffer === 'function') {
    return decoder.decode(await part.arrayBuffer(), { stream: true });
  }
  return part.text();
}
/* 大文件回退专用：逐块读取，调用方才决定何时消费下一块。 */
async function* beFileChunkStream(file, size, firstText, firstEnd) {
  const decoder = beUtf8Decoder();
  let off = 0;
  /* 旧测试/无 TextDecoder 环境可复用首块；真实 Blob 重新读首块以保持解码状态。 */
  if (firstText !== undefined && !decoder) {
    yield firstText;
    off = firstEnd || 0;
  }
  for (; off < file.size; off += size) {
    const text = await beReadFileChunk(file, off, Math.min(file.size, off + size), decoder);
    if (text) yield text;
  }
  if (decoder) {
    const tail = decoder.decode();
    if (tail) yield tail;
  }
}
const BE_DOWN_CELLS = 500000, BE_DOWN_BYTES = 16 * 1024 * 1024;
function beSummaryCall(payload) {
  return new Promise(function (resolve, reject) {
    beCall('/api/csv/summary', payload, function (err, j) {
      if (err || !j || !j.ok) reject(err || new Error(j && j.error ? j.error : '摘要接口失败'));
      else resolve(j);
    });
  });
}
async function beEstimateCells(file) {
  const text = await file.slice(0, 4096).text();
  const first = text.split(/\r?\n/, 1)[0];
  const cols = beParseCsv(first)[0] ? beParseCsv(first)[0].length : 1;
  const lines = text.split(/\r?\n/).filter(function (x) { return x !== ''; }).length;
  return Math.max(1, Math.ceil(file.size / 4096)) * Math.max(1, lines) * cols;
}
async function beUploadSummary(file, dlg) {
  const chunkSize = 512 * 1024;
  const decoder = beUtf8Decoder();
  let first;
  try {
    const firstText = await beReadFileChunk(file, 0, Math.min(file.size, chunkSize), decoder);
    first = await beSummaryCall({ phase: 'start', text: firstText });
    for (let offset = chunkSize; offset < file.size; offset += chunkSize) {
      const text = await beReadFileChunk(file, offset, Math.min(file.size, offset + chunkSize), decoder);
      if (text) await beSummaryCall({ phase: 'append', id: first.id, text });
    }
    if (decoder) {
      const tail = decoder.decode();
      if (tail) await beSummaryCall({ phase: 'append', id: first.id, text: tail });
    }
    const summary = await beSummaryCall({ phase: 'finish', id: first.id });
    beShowTable(dlg, ['统计项', '结果'], [
      ['总行数', summary.rows], ['列数', summary.cols], ['分块数', summary.chunks],
      ['字节数', summary.bytes], ['编码', summary.encoding], ['分隔符', summary.delimiter]
    ], '已下沉到 Python/pandas 摘要接口（不将整份文件解析到前端内存）');
    return true;
  } catch (e) {
    try { await beSummaryCall({ phase: 'cancel', id: first && first.id }); } catch (ignore) {}
    return false;
  }
}

function openDataBoostDlg() {
  const mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = '580px';
  const btns = [
    ['check', '检测本地服务'],
    ['saveLocal', '保存工作簿到 IndexedDB'],
    ['loadLocal', '从 IndexedDB 恢复'],
    ['import', '导入 CSV 到表格'],
    ['export', '导出当前工作表 CSV'],
    ['overflow', '大数据模式：换出非视口 Block'],
    ['loadBlocks', '加载全部冷 Block'],
    ['stats', '选区描述统计（后端）'],
    ['pivot', '选区透视汇总（后端）'],
    ['sort', '选区按首列排序（后端）'],
    ['dedup', '选区去除重复行（后端）'],
    ['close', '关闭']
  ];
  dlg.innerHTML = '<div class="dlg-h">数据增强 · 本地 Python 服务<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b">' +
    '<div class="be-stat"><span class="be-dot"></span><span class="tt">检测中…</span><span class="sub"></span></div>' +
    '<div class="be-actions">' + btns.map(function (b) {
      return '<button data-be="' + b[0] + '">' + b[1] + '</button>';
    }).join('') + '</div>' +
    '<div class="be-out"><div class="empty">选择上面任意一项操作，结果会显示在这里。</div></div>' +
    '<div class="be-note">本地服务启动方式：在工程目录下执行 <code>python server/server.py</code>；' +
    '未启动时界面仍可正常使用（纯前端模式），只有标注「后端」的操作不可用。' +
    '服务只监听本机地址，可在命令后加 <code>--port 8888</code> 换端口，前端需相应修改服务地址。</div>' +
    '<input type="file" id="beFile" accept=".csv,.txt,.json" style="display:none">' +
    '</div>';
  mask.appendChild(dlg);
  document.body.appendChild(mask);
  dlg.querySelector('.x').onclick = function () { mask.remove(); };
  dlg.querySelector('.be-actions').addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('button[data-be]') : null;
    if (!b) return;
    const cmd = b.getAttribute('data-be');
    if (cmd === 'close') { mask.remove(); return; }
    beRun(cmd, dlg);
  });
  dlg.querySelector('#beFile').addEventListener('change', async function () {
    const f = this.files && this.files[0];
    if (!f) return;
    let localStream = false;
    if (BE.on && (await beEstimateCells(f) > BE_DOWN_CELLS || f.size > BE_DOWN_BYTES)) {
      const down = await beUploadSummary(f, dlg);
      if (down) return;
      localStream = true;
    }
    const firstText = localStream ? await f.slice(0, Math.min(f.size, 65536)).text() : '';
    const text = localStream
      ? { chunks: beFileChunkStream(f, 65536, firstText, Math.min(f.size, 65536)) }
      : { chunks: await beFileChunks(f, 65536) };
      if (BE.on && !localStream) {
        beCall('/api/csv/parse', { text: text.chunks.join('') }, function (err, j) {
          if (err || !j || !j.ok) { beShowText(dlg, '解析失败：' + (err ? err.message : '服务返回异常')); return; }
          const ns = normSel();
          return beWrite(ns.r1, ns.c1, j.rows).then(function () {
            beShowTable(dlg, null, j.rows.slice(0, 30), '已导入 ' + j.rows.length + ' 行到 ' + refOf(ns.r1, ns.c1) + '（后端解析）');
          });
        });
      } else if (typeof importWorkbookTextStream === 'function') {
        const isJson = /\.json$/i.test(f.name || '') || /^\s*\{\s*"sheets"/.test(localStream ? firstText : (text.chunks[0] || ''));
        if (isJson) {
          /* S6.8：JSON 按行块惰性交付——解析器不再整表累积 cells，
             每收满一块（1000 行）就立即写入工作表并释放，峰值内存降一个量级。 */
          const imported = Object.create(null);
          importWorkbookTextStream(text, 'json', {
            blockRows: 1000,
            onSheetBlock: function (blk) {
              let sheet = imported[blk.index];
              if (!sheet) {
                sheet = mkSheet(blk.name || '导入表');
                imported[blk.index] = sheet;
                sheets.push(sheet);
              }
              const cs = blk.cells;
              for (let i = 0; i < cs.length; i++) sheet.cells[cs[i].r + '_' + cs[i].c] = cs[i].cell;
            },
            onSheet: function (sh) {
              let sheet = imported[sh.index];
              if (!sheet) {
                sheet = mkSheet(sh.name || '导入表');
                imported[sh.index] = sheet;
                sheets.push(sheet);
              } else if (sh.name) sheet.name = sh.name;   /* name 可能排在 cells 之后 */
              Object.assign(sheet, sh.meta || {});
              (sh.cells || []).forEach(function (x) { sheet.cells[x.r + '_' + x.c] = x.cell; });
            }
          }, 65536).then(function (stat) {
            curSheet = 0;
            /* S6.11：JSON 导入后的重算改走异步分片版本 */
            Promise.resolve(typeof recalcAllAsync === 'function' ? recalcAllAsync() : recalcAll()).then(function () {
              renderGrid(); renderSheetTabs(); syncFxBar();
            });
            beShowText(dlg, '已流式导入 ' + stat.sheets + ' 张工作表、' + stat.cells + ' 个单元格。');
          }).catch(function (e) { beShowText(dlg, 'JSON 导入失败：' + e.message); });
        } else {
          const ns = normSel();
          Promise.resolve(beImportCsvStream(text, ns)).then(function (result) {
            beShowText(dlg, '已流式导入 ' + result.rows + ' 行、' + result.cells + ' 个非空单元格到 ' + refOf(ns.r1, ns.c1) + '（直写列块）');
          }).catch(function (e) { beShowText(dlg, 'CSV 导入失败：' + e.message); });
        }
      } else {
        const rows = beParseCsv(text);
        const ns = normSel();
        return beWrite(ns.r1, ns.c1, rows).then(function () {
          beShowTable(dlg, null, rows.slice(0, 30), '已导入 ' + rows.length + ' 行到 ' + refOf(ns.r1, ns.c1));
        });
      }
  });
  beSyncDlg(dlg);
  beCheck(true, function () { beSyncDlg(dlg); });
}
/* 前端最小 CSV 解析（后端不可用时的兜底） */
function beParseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text).replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (q) {
      if (ch === '"') { if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/* ------------------------- 数据库连接（数据选项卡 · 数据工具） ------------------------- */
const DBC_KINDS = [
  ['sqlite', 'SQLite 文件'], ['duckdb', 'DuckDB'], ['mysql', 'MySQL / MariaDB'], ['postgresql', 'PostgreSQL'],
  ['sqlserver', 'SQL Server'], ['oracle', 'Oracle'], ['clickhouse', 'ClickHouse'], ['dameng', '达梦 DM'], ['mongodb', 'MongoDB']
];
const DBC_PORT = { sqlite: 0, duckdb: 0, mysql: 3306, postgresql: 5432, sqlserver: 1433, oracle: 1521, clickhouse: 9000, dameng: 5236, mongodb: 27017 };
const DBC_ST = { rows: null, heads: null };
function dbcField(dlg, k) { return dlg.querySelector('[data-dbc="' + k + '"]'); }
function dbcCfg(dlg) {
  const o = {};
  Array.prototype.forEach.call(dlg.querySelectorAll('[data-dbc]'), function (e) { o[e.getAttribute('data-dbc')] = e.value; });
  return o;
}
function dbcNote(dlg, text, kind) {
  const e = dlg.querySelector('.dbc-note');
  if (e) { e.className = 'dbc-note ' + (kind || ''); e.textContent = text || ''; }
}
function dbcSync(dlg) {
  const on = BE.on, stat = dlg.querySelector('.be-stat');
  if (stat) {
    stat.querySelector('.be-dot').className = 'be-dot ' + (on ? 'on' : '');
    stat.querySelector('.sub').textContent = on ? '已连接 127.0.0.1:8765' : '未连接';
  }
  Array.prototype.forEach.call(dlg.querySelectorAll('[data-dbc-cmd="test"],[data-dbc-cmd="tables"],[data-dbc-cmd="load"]'), function (b) { b.disabled = !on; });
}
function dbcShow(dlg, heads, rows) {
  DBC_ST.rows = rows || []; DBC_ST.heads = heads || [];
  beShowTable(dlg, DBC_ST.heads, DBC_ST.rows.slice(0, 40), null);
  const w = dlg.querySelector('[data-dbc-cmd="write"]');
  if (w) w.disabled = !(DBC_ST.rows && DBC_ST.rows.length);
}
function dbcRun(cmd, dlg) {
  if (cmd === 'write') {
    if (!DBC_ST.rows || !DBC_ST.rows.length) { toast('还没有可写入的数据'); return; }
    const ns = normSel(), all = [];
    if (DBC_ST.heads.length) all.push(DBC_ST.heads.slice());
    DBC_ST.rows.forEach(function (r) { all.push(r.slice()); });
    return beWrite(ns.r1, ns.c1, all).then(function () {
      dbcNote(dlg, '已写入 ' + DBC_ST.rows.length + ' 行到 ' + refOf(ns.r1, ns.c1), 'ok');
    });
    return;
  }
  const cfg = dbcCfg(dlg);
  if (!cfg.database && cfg.kind !== 'sqlite' && cfg.kind !== 'duckdb') { dbcNote(dlg, '请先填写数据库名或文件路径', 'err'); return; }
  if (cmd === 'test') {
    dbcNote(dlg, '正在连接…');
    beCall('/api/db/test', cfg, function (err, j) {
      if (err) { dbcNote(dlg, '连接失败：' + err.message + '（本地服务未启动？）', 'err'); return; }
      if (!j || !j.ok) { dbcNote(dlg, (j && j.message) || '连接失败', 'err'); return; }
      dbcNote(dlg, j.message || '连接成功', 'ok');
    });
    return;
  }
  if (cmd === 'tables') {
    dbcNote(dlg, '正在读取表列表…');
    beCall('/api/db/tables', cfg, function (err, j) {
      if (err) { dbcNote(dlg, '读取失败：' + err.message, 'err'); return; }
      if (!j || !j.ok) { dbcNote(dlg, (j && j.error) || '读取失败', 'err'); return; }
      const ts = j.tables || [];
      dbcNote(dlg, ts.length ? ('共 ' + ts.length + ' 张表 / 集合，点一下即填入 SQL') : '这个库里没有可用的表', ts.length ? 'ok' : 'err');
      dlg.querySelector('.dbc-tips').innerHTML = ts.map(function (t) {
        return '<button class="dbc-tag" data-t="' + ncAttr(t) + '">' + esc(t) + '</button>';
      }).join('');
    });
    return;
  }
  if (cmd === 'load') {
    if (!String(cfg.sql || '').trim()) { dbcNote(dlg, '请填写 SQL 或数据表名', 'err'); return; }
    dbcNote(dlg, '正在读取数据…');
    beCall('/api/db/query', cfg, function (err, j) {
      if (err) { dbcNote(dlg, '读取失败：' + err.message + '（本地服务未启动？）', 'err'); return; }
      if (!j || !j.ok) { dbcNote(dlg, (j && j.error) || '读取失败', 'err'); return; }
      dbcNote(dlg, '读取到 ' + j.count + ' 行 × ' + (j.headers || []).length + ' 列' + (j.truncated ? '（已截断）' : '') +
        ' · 来源 ' + cfg.kind + (cfg.database ? ' · ' + cfg.database : ''), 'ok');
      dbcShow(dlg, j.headers, j.rows);
    });
  }
}
function openDbConnDlg() {
  const mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = '640px';
  const opts = DBC_KINDS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('');
  function row(lb, inner) { return '<label class="dbc-r"><span>' + lb + '</span>' + inner + '</label>'; }
  dlg.innerHTML = '<div class="dlg-h">数据库连接 · 读取常用数据库到表格<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b">' +
      '<div class="be-stat"><span class="be-dot"></span><span class="tt">本地服务</span><span class="sub"></span></div>' +
      '<div class="dbc-grid">' +
        row('类型', '<select data-dbc="kind">' + opts + '</select>') +
        row('主机', '<input data-dbc="host" value="127.0.0.1">') +
        row('端口', '<input data-dbc="port" value="3306">') +
        row('库 / 文件', '<input data-dbc="database" placeholder="库名；SQLite / DuckDB 写文件路径">') +
        row('用户', '<input data-dbc="user" autocomplete="off">') +
        row('密码', '<input data-dbc="password" type="password" autocomplete="off">') +
        row('SQL / 表', '<input data-dbc="sql" placeholder="SELECT * FROM 表名（只填表名会自动补全）">') +
        row('行数上限', '<input data-dbc="limit" value="5000">') +
      '</div>' +
      '<div class="dbc-btns">' +
        '<button data-dbc-cmd="test" type="button">测试连接</button>' +
        '<button data-dbc-cmd="tables" type="button">列出数据表</button>' +
        '<button data-dbc-cmd="load" type="button">读取数据</button>' +
        '<button data-dbc-cmd="write" type="button" disabled>写入当前工作表</button>' +
      '</div>' +
      '<div class="dbc-note">数据库能力来自可选的本地服务组件；未启动时请先运行 python server/server.py。</div>' +
      '<div class="be-out"><div class="empty">读取结果会显示在这里。</div></div>' +
      '<div class="dbc-tips"></div>' +
    '</div>';
  mask.appendChild(dlg);
  document.body.appendChild(mask);
  const sel = dlg.querySelector('[data-dbc="kind"]');
  sel.addEventListener('change', function () {
    const p = DBC_PORT[sel.value];
    if (p) dbcField(dlg, 'port').value = p;
    const need = sel.value !== 'sqlite' && sel.value !== 'duckdb';
    ['user', 'password'].forEach(function (k) { dbcField(dlg, k).closest('.dbc-r').style.display = need ? '' : 'none'; });
  });
  dlg.querySelector('.x').onclick = function () { mask.remove(); };
  dlg.querySelector('.dbc-btns').addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('[data-dbc-cmd]') : null;
    if (b) dbcRun(b.getAttribute('data-dbc-cmd'), dlg);
  });
  dlg.querySelector('.dbc-tips').addEventListener('click', function (e) {
    const b = e.target.closest ? e.target.closest('[data-t]') : null;
    if (!b) return;
    const t = b.getAttribute('data-t');
    dbcField(dlg, 'sql').value = 'SELECT * FROM ' + t;
    dbcNote(dlg, '已填入查询：SELECT * FROM ' + t, 'ok');
  });
  dbcSync(dlg);
  beCheck(true, function () { dbcSync(dlg); });
}
/* ------------------------- 初始化与动作 ------------------------- */
function initBackend() {
  setTimeout(function () { beCheck(true, null); }, 800);
}
/* S5：ACTIONS 注册已集中到 commands.js（本文件不再注册） */
