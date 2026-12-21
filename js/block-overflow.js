/* ===========================================================================
 * block-overflow.js —— S4.3.3 按 Block 溢出与按需换入
 * ---------------------------------------------------------------------------
 * SheetStore 的同步读路径不直接等待 IndexedDB：调用方必须先 loadRange/loadAll。
 * 冷块只保留元数据，真正的单元格记录在外部存储；未加载读取会由 model.js 抛错，
 * 绝不把冷数据当成空白。默认不自动换出，只有显式 blockOverflowEvictWorkbook()
 * 或数据增强面板的「大数据模式」按钮才会触发。
 * ========================================================================== */
'use strict';

const BLOCK_OVERFLOW_DB = 'rescrub-light-blocks';
const BLOCK_OVERFLOW_STORE = 'blocks';
const BLOCK_OVERFLOW_LS = '__rescrub_block__';
let blockOverflowAdapter = null;
let blockOverflowSeq = 0;               /* 同一记录 ID 的单调版本，用于双存储新旧裁决 */
const BLOCK_OVERFLOW_MANIFEST = 'manifest:current';
let blockOverflowSnapshotId = '', blockOverflowSnapshotLoaded = false, blockOverflowManifestEpoch = 0;
let blockOverflowCoverage = { baseSnapshotId: '', baseLoaded: false, sheets: [] };
function blockOverflowNewSnapshotId() {
  return 's' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
function blockOverflowSetSnapshotState(id, loaded) {
  blockOverflowSnapshotId = String(id || '');
  blockOverflowSnapshotLoaded = !!loaded;
  if (!loaded) {
    blockOverflowManifestEpoch++;
    blockOverflowCoverage = { baseSnapshotId: '', baseLoaded: false, sheets: [] };
  }
}
function blockOverflowNoteBlock(sheetName, record) {
  blockOverflowCoverage.baseSnapshotId = blockOverflowSnapshotId;
  blockOverflowCoverage.baseLoaded = blockOverflowSnapshotLoaded;
  let entry = blockOverflowCoverage.sheets.find(function (s) { return s.name === sheetName; });
  if (!entry) { entry = { name: sheetName, blocks: [] }; blockOverflowCoverage.sheets.push(entry); }
  const count = record.pos ? record.pos.length : (record.cells ? record.cells.length : 0);
  const meta = { id: record.id, c: record.c, b: record.b, n: record.n, count: count,
    at: record.at, rev: record.rev, where: record.where };
  const at = entry.blocks.findIndex(function (m) { return m.id === record.id; });
  if (at >= 0) entry.blocks[at] = meta; else entry.blocks.push(meta);
}
function blockOverflowCaptureSnapshot() {
  return { epoch: blockOverflowManifestEpoch,
    coverage: { baseSnapshotId: blockOverflowCoverage.baseSnapshotId,
      baseLoaded: blockOverflowCoverage.baseLoaded, sheets: blockOverflowCopySheets(blockOverflowCoverage.sheets) } };
}
function blockOverflowCompleteSnapshot(id, token) {
  token = token || blockOverflowCaptureSnapshot();
  const previous = token.coverage;
  const oldById = new Map();
  previous.sheets.forEach(function (sheet) {
    sheet.blocks.forEach(function (meta) { oldById.set(meta.id, meta); });
  });
  const remaining = [];
  blockOverflowCoverage.sheets.forEach(function (sheet) {
    const blocks = sheet.blocks.filter(function (meta) {
      const old = oldById.get(meta.id);
      return !old || !blockOverflowSameRecord(old, meta);
    }).map(function (meta) { return Object.assign({}, meta); });
    if (blocks.length) remaining.push({ name: sheet.name, blocks: blocks });
  });
  blockOverflowManifestEpoch++;
  blockOverflowSetSnapshotState(id, true);
  blockOverflowCoverage = { baseSnapshotId: blockOverflowSnapshotId, baseLoaded: true, sheets: remaining };
  return blockOverflowFlushManifest(true).then(function () {
    const jobs = [];
    previous.sheets.forEach(function (sheet) {
      sheet.blocks.forEach(function (meta) { jobs.push(blockOverflowGetAdapter().remove(meta.id, meta)); });
    });
    return Promise.all(jobs);
  }).then(function () { return { cold: remaining.reduce(function (n, s) { return n + s.blocks.length; }, 0) };
  });
}

function blockOverflowId(sheetName, c, b) {
  return 'block:' + encodeURIComponent(String(sheetName)) + ':' + c + ':' + b;
}
function blockOverflowSameRecord(a, b) {
  return !!a && !!b && a.at === b.at && a.rev === b.rev;
}
function blockOverflowMemoryAdapter() {
  const data = new Map();
  return {
    kind: 'memory', data: data,
    put: async function (record) { data.set(record.id, record); return 'memory'; },
    /* 批量写：一次 Map 操作写全部记录（S6.5） */
    putMany: async function (records) {
      for (let i = 0; i < records.length; i++) data.set(records[i].id, records[i]);
      return 'memory';
    },
    get: async function (id) { return data.get(id) || null; },
    remove: async function (id, expected) {
      if (!expected || blockOverflowSameRecord(data.get(id), expected)) data.delete(id);
    },
    all: async function () { return Array.from(data.values()); }
  };
}
function blockOverflowOpenDB() {
  return new Promise(function (resolve, reject) {
    if (typeof indexedDB === 'undefined') { reject(new Error('当前环境不支持 IndexedDB')); return; }
    const req = indexedDB.open(BLOCK_OVERFLOW_DB, 1);
    req.onupgradeneeded = function (e) {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(BLOCK_OVERFLOW_STORE)) db.createObjectStore(BLOCK_OVERFLOW_STORE, { keyPath: 'id' });
    };
    req.onsuccess = function (e) { resolve(e.target.result); };
    req.onerror = function () { reject(req.error || new Error('Block IndexedDB 打开失败')); };
  });
}
function blockOverflowLocalGet(id) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const text = localStorage.getItem(BLOCK_OVERFLOW_LS + id);
    return text ? JSON.parse(text) : null;
  } catch (e) { return null; }
}
function blockOverflowNewest(a, b) {
  if (!a) return b; if (!b) return a;
  const at = Number(a.at || 0), bt = Number(b.at || 0);
  if (at !== bt) return bt > at ? b : a;
  const ar = Number(a.rev || 0), br = Number(b.rev || 0);
  return br > ar ? b : a;
}
function blockOverflowLocalAll() {
  if (typeof localStorage === 'undefined' || typeof localStorage.key !== 'function' ||
      typeof localStorage.length !== 'number') return null;
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key.slice(0, BLOCK_OVERFLOW_LS.length) !== BLOCK_OVERFLOW_LS) continue;
      const record = blockOverflowLocalGet(key.slice(BLOCK_OVERFLOW_LS.length));
      if (record) out.push(record);
    }
    return out;
  } catch (e) { return null; }
}
function blockOverflowDefaultAdapter() {
  let dbPromise = null;
  function open() { if (!dbPromise) dbPromise = blockOverflowOpenDB(); return dbPromise; }
  function localPut(record) {
    if (typeof localStorage === 'undefined') throw new Error('当前环境不支持 Block 持久化');
    localStorage.setItem(BLOCK_OVERFLOW_LS + record.id, JSON.stringify(record));
    return 'localStorage';
  }
  return {
    kind: 'auto',
    put: function (record) {
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readwrite');
          tx.objectStore(BLOCK_OVERFLOW_STORE).put(record);
          tx.oncomplete = function () { resolve('indexeddb'); };
          tx.onerror = function () { reject(tx.error || new Error('Block 写入失败')); };
          tx.onabort = function () { reject(tx.error || new Error('Block 写入中止')); };
        });
      }).catch(function () { return localPut(record); });
    },
    /* 批量写：一个 readwrite 事务写全部记录（S6.5），避免每块一次事务往返 */
    putMany: function (records) {
      if (!records || !records.length) return Promise.resolve('indexeddb');
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readwrite');
          const store = tx.objectStore(BLOCK_OVERFLOW_STORE);
          for (let i = 0; i < records.length; i++) store.put(records[i]);
          tx.oncomplete = function () { resolve('indexeddb'); };
          tx.onerror = function () { reject(tx.error || new Error('Block 批量写入失败')); };
          tx.onabort = function () { reject(tx.error || new Error('Block 批量写入中止')); };
        });
      }).catch(function () {
        if (typeof localStorage === 'undefined') throw new Error('当前环境不支持 Block 持久化');
        for (let i = 0; i < records.length; i++) {
          localStorage.setItem(BLOCK_OVERFLOW_LS + records[i].id, JSON.stringify(records[i]));
        }
        return 'localStorage';
      });
    },
    get: function (id) {
      const fromIDB = open().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readonly');
          const req = tx.objectStore(BLOCK_OVERFLOW_STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { reject(req.error || new Error('Block 读取失败')); };
        });
      }).catch(function () { return null; });
      /* 双存储可能因上次删除失败或回退写入而同时有记录：不能盲目让旧 IDB 覆盖新 LS。 */
      return Promise.all([fromIDB, Promise.resolve(blockOverflowLocalGet(id))])
        .then(function (records) { return blockOverflowNewest(records[0], records[1]); });
    },
    all: function () {
      const fromIDB = open().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readonly');
          const req = tx.objectStore(BLOCK_OVERFLOW_STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { reject(req.error || new Error('Block 枚举失败')); };
        });
      }).catch(function () { return null; });
      return Promise.all([fromIDB, Promise.resolve(blockOverflowLocalAll())]).then(function (lists) {
        if (lists[0] === null && lists[1] === null) return null;
        const byId = new Map();
        (lists[0] || []).concat(lists[1] || []).forEach(function (record) {
          if (record && record.id) byId.set(record.id, blockOverflowNewest(byId.get(record.id), record));
        });
        return Array.from(byId.values());
      });
    },
    remove: function (id, expected) {
      try {
        if (typeof localStorage !== 'undefined' &&
            (!expected || blockOverflowSameRecord(blockOverflowLocalGet(id), expected))) {
          localStorage.removeItem(BLOCK_OVERFLOW_LS + id);
        }
      } catch (e) {}
      return open().then(function (db) {
        return new Promise(function (resolve) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readwrite'), store = tx.objectStore(BLOCK_OVERFLOW_STORE);
          if (expected) {
            const req = store.get(id);
            req.onsuccess = function () { if (blockOverflowSameRecord(req.result, expected)) store.delete(id); };
            req.onerror = function () {};
          } else store.delete(id);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
          tx.onabort = function () { resolve(); };
        });
      }).catch(function () {});
    }
  };
}
function blockOverflowGetAdapter(store) {
  if (store && store._blockAdapter) return store._blockAdapter;
  if (!blockOverflowAdapter) blockOverflowAdapter = blockOverflowDefaultAdapter();
  return blockOverflowAdapter;
}
function blockOverflowSetAdapter(adapter) {
  if (adapter === blockOverflowAdapter) return;
  blockOverflowAdapter = adapter;
  /* 适配器更换（测试注入 / 降级重建）：旧适配器上的落盘标记不再可信，
     表与 intern 映射保留（id 命名空间连续），但后续要整片重写。 */
  blockOverflowStrFlushMark = 0;
  blockOverflowStrShardRevs = new Map();
  blockOverflowStrRev = 0;
}
/* 批量写入口：适配器没有 putMany 时退回逐条 put（兼容旧注入与测试桩）。 */
function blockOverflowPutMany(adapter, records) {
  if (!records || !records.length) return Promise.resolve('none');
  if (typeof adapter.putMany === 'function') return adapter.putMany(records);
  return records.reduce(function (chain, record) {
    return chain.then(function () { return adapter.put(record); });
  }, Promise.resolve());
}

/* ===========================================================================
 * B1 跨块共享字符串（块记录 v3 + strtab 分片持久化）
 * ---------------------------------------------------------------------------
 * 背景：v2 块记录把字符串字面量内联，同一字符串在 N 个块存 N 份；200 万格换出
 *       后磁盘 59.8 MB。本模块把字符串提升为**工作簿级冷资产**：
 *         · 块记录 v3 的字符串槽位（vals 文本格、extras 的 f/cmt/err/link）
 *           只存全局字符串表 id；数值槽位不变；
 *         · 字符串表按 65536 条/片持久化为独立记录（id 形如 strtab:0001），
 *           append-only：换出时只写新增/变更片；
 *         · manifest 的 strtab 段钉住每片 id + rev，换入 v3 前校验 rev 并重建
 *           整表；清单丢失时扫全量 strtab:* 记录兜底重建。
 * 边界：内存态 SheetStore 的 strTab/strMap（表级 intern）结构不动；本表是冷资产
 *       级、跨换出/换入稳定的 id 命名空间，且只增不减（压实留作后续）。
 * ========================================================================== */
const BLOCK_OVERFLOW_STR_SHARD = 65536;        /* strtab 分片容量 */
const BLOCK_OVERFLOW_STR_PREFIX = 'strtab:';
let blockOverflowStrTab = [];                  /* 工作簿级字符串表：全局 id = 下标 */
let blockOverflowStrMap = new Map();           /* 字面量 → 全局 id（intern 语义） */
let blockOverflowStrSession = false;          /* 本会话已 intern/已装载 → 模块态即权威 */
let blockOverflowStrFlushMark = 0;             /* 已落盘片覆盖到的全局 id 上界 */
let blockOverflowStrShardRevs = new Map();     /* 片 from → rev（manifest 钉住用） */
let blockOverflowStrRev = 0;                   /* strtab 段 rev（每次落片 +1） */
let blockOverflowStrLoadError = null;          /* strtab 装载失败原因（换入 v3 前检查） */
function blockOverflowStrShardId(k) { return 'strtab:' + String(k + 1).padStart(4, '0'); }
/* 字面量 intern 进工作簿级表，返回全局 id（strMap 已是去重，不引入内容哈希）。 */
function blockOverflowInternStr(s) {
  let id = blockOverflowStrMap.get(s);
  if (id === undefined) {
    id = blockOverflowStrTab.length;
    blockOverflowStrTab.push(s); blockOverflowStrMap.set(s, id);
    blockOverflowStrSession = true;
  }
  return id;
}
/* 需要落盘的片：[start, 当前长度)，start 为上次落盘标记所在片边界（含未满尾片的
 * 追加重写）；无新增则返回空。flushMark 之后追加的字符串会重写其所在片。 */
function blockOverflowStrShardRecords() {
  const out = [];
  const len = blockOverflowStrTab.length;
  if (len <= blockOverflowStrFlushMark) return out;
  for (let from = Math.floor(blockOverflowStrFlushMark / BLOCK_OVERFLOW_STR_SHARD) * BLOCK_OVERFLOW_STR_SHARD;
       from < len; from += BLOCK_OVERFLOW_STR_SHARD) {
    const rev = ++blockOverflowSeq, id = blockOverflowStrShardId((from / BLOCK_OVERFLOW_STR_SHARD) | 0);
    blockOverflowStrShardRevs.set(from, rev);
    out.push({ id: id, version: 3, rev: rev, at: Date.now(), from: from,
      strs: blockOverflowStrTab.slice(from, Math.min(from + BLOCK_OVERFLOW_STR_SHARD, len)) });
  }
  return out;
}
function blockOverflowStrMarkFlushed() {
  if (blockOverflowStrTab.length > blockOverflowStrFlushMark) {
    blockOverflowStrFlushMark = blockOverflowStrTab.length; blockOverflowStrRev++;
  }
}
/* manifest 的 strtab 段：钉住全部已落盘片的 id + rev + from（校验锚点）。 */
function blockOverflowStrTabSegment() {
  if (!blockOverflowStrTab.length) return null;
  const shards = [];
  const count = Math.ceil(blockOverflowStrTab.length / BLOCK_OVERFLOW_STR_SHARD);
  for (let k = 0; k < count; k++) {
    const from = k * BLOCK_OVERFLOW_STR_SHARD, rev = blockOverflowStrShardRevs.get(from);
    if (rev !== undefined) shards.push({ id: blockOverflowStrShardId(k), rev: rev, from: from });
  }
  return { rev: blockOverflowStrRev, shards: shards };
}
/* 由片记录重建整表：片必须自 0 起无缝衔接（from 连续、字面量全为字符串）。 */
function blockOverflowStrTabInstallShards(shards) {
  shards.sort(function (a, b) { return a.from - b.from; });
  const table = [];
  for (let i = 0; i < shards.length; i++) {
    const sh = shards[i];
    if (!sh || sh.version !== 3 || !Number.isInteger(sh.from) || sh.from < 0 ||
        sh.from % BLOCK_OVERFLOW_STR_SHARD !== 0 || sh.from !== table.length ||
        !Array.isArray(sh.strs)) throw new Error('strtab 片格式非法');
    for (let j = 0; j < sh.strs.length; j++) {
      if (typeof sh.strs[j] !== 'string') throw new Error('strtab 片内容非法');
      table.push(sh.strs[j]);
    }
    blockOverflowStrShardRevs.set(sh.from, sh.rev);
  }
  blockOverflowStrTab = table;
  blockOverflowStrMap = new Map();
  for (let i = 0; i < table.length; i++) if (!blockOverflowStrMap.has(table[i])) blockOverflowStrMap.set(table[i], i);
  /* 装载来源即当前适配器：视为已落盘，本会话后续只写新增字符串所在片 */
  blockOverflowStrFlushMark = table.length;
  blockOverflowStrSession = true;
}
/* 换入 v3 前确保字符串表就绪：本会话已 intern 则模块态即权威；否则按清单装载，
 * 清单缺失/无段时扫全量 strtab:* 记录兜底（崩溃后自救）。校验失败不 reject，
 * 记录在 blockOverflowStrLoadError，由 loadBlock 在 v3 安装前抛出。 */
function blockOverflowEnsureStrTab(adapter) {
  if (blockOverflowStrSession) return Promise.resolve();
  const ad = adapter || blockOverflowGetAdapter();
  blockOverflowStrLoadError = null;
  return ad.get(BLOCK_OVERFLOW_MANIFEST).then(function (manifest) {
    const seg = manifest && manifest.strtab;
    if (seg && Array.isArray(seg.shards)) {
      return Promise.all(seg.shards.map(function (pin) { return ad.get(pin.id); })).then(function (shards) {
        for (let i = 0; i < seg.shards.length; i++) {
          const sh = shards[i], pin = seg.shards[i];
          if (!sh || sh.version !== 3 || sh.rev !== pin.rev || sh.from !== pin.from)
            throw new Error('strtab 片 rev 校验失败：' + pin.id);
        }
        blockOverflowStrTabInstallShards(shards.slice());
      });
    }
    if (typeof ad.all !== 'function') { blockOverflowStrSession = true; return; }
    return ad.all().then(function (records) {
      if (!records) { blockOverflowStrSession = true; return; }
      const byId = new Map();
      records.forEach(function (r) {
        if (r && typeof r.id === 'string' && r.id.lastIndexOf(BLOCK_OVERFLOW_STR_PREFIX, 0) === 0)
          byId.set(r.id, blockOverflowNewest(byId.get(r.id), r));
      });
      const shards = Array.from(byId.values()).sort(function (a, b) { return a.from - b.from; });
      if (shards.length) blockOverflowStrTabInstallShards(shards);
      else blockOverflowStrSession = true;
    });
  }).catch(function (e) {
    blockOverflowStrLoadError = e && e.message ? e : new Error('strtab 读取失败');
  });
}
/* v3 记录 → v2 形态：把字符串 id 还原为字面量（越界/非法即拒），之后走 v2 安装路径。 */
function blockOverflowRecordV3ToV2(record, strTab) {
  if (!Array.isArray(strTab)) throw new Error('v3 Block 记录缺少字符串表（strtab 未就绪）');
  if (record.strs !== undefined && !Array.isArray(record.strs)) throw new Error('Block v3 strs 非法');
  if (!Array.isArray(record.pos) || !Array.isArray(record.vals) || record.pos.length !== record.vals.length)
    throw new Error('Block 紧凑记录无效');
  const vals = new Array(record.pos.length);
  for (let i = 0; i < record.pos.length; i++) {
    const v = record.vals[i];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const id = v.str;
      if (!Number.isInteger(id) || id < 0 || id >= strTab.length) throw new Error('Block 字符串 id 越界');
      vals[i] = strTab[id];
    } else if (typeof v === 'number' || v === '') vals[i] = v;
    else throw new Error('Block v3 值槽非法');
  }
  const ex = record.extras || {};
  const resolved = { f: [], s: [], cmt: [], err: [], link: [] };
  const fields = ['f', 'cmt', 'err', 'link'];
  for (let fi = 0; fi < fields.length; fi++) {
    const key = fields[fi], list = ex[key] || [];
    for (let j = 0; j < list.length; j++) {
      const at = list[j] && list[j][0], id = list[j] && list[j][1];
      if (!Number.isInteger(at) || at < 0 || at >= record.n) throw new Error('Block 稀疏字段无效');
      if (!Number.isInteger(id) || id < 0 || id >= strTab.length) throw new Error('Block 字符串 id 越界');
      resolved[key].push([at, strTab[id]]);
    }
  }
  const sList = ex.s || [];
  for (let j = 0; j < sList.length; j++) resolved.s.push([sList[j][0], sList[j][1]]);
  return { id: record.id, version: 2, rev: record.rev, at: record.at, sheet: record.sheet,
    baseSnapshotId: record.baseSnapshotId, baseLoaded: record.baseLoaded,
    c: record.c, b: record.b, n: record.n, pos: record.pos, vals: vals, extras: resolved };
}
/* 旧 v1/v2 记录 → v3：字面量 intern 进工作簿级表，id 化后重发；保留原 id/rev/at，
 * 同 id 覆盖即「删旧块记录」，冷块元数据的 rev/at 口径保持连续。 */
function blockOverflowMigrateRecord(record) {
  if (!record || (record.version !== 1 && record.version !== 2)) return null;
  const pos = [], vals = [], extras = { f: [], s: [], cmt: [], err: [], link: [] };
  const newIds = new Set();
  const base = blockOverflowStrTab.length;
  const putStr = function (s) { const id = blockOverflowInternStr(s); if (id >= base) newIds.add(id); return id; };
  if (record.version === 2) {
    for (let i = 0; i < record.pos.length; i++) {
      const v = record.vals[i];
      pos.push(record.pos[i]);
      vals.push(typeof v === 'string' ? { str: putStr(v) } : v);
    }
    const ex = record.extras || {};
    for (const key of ['f', 'cmt', 'err', 'link']) {
      const list = ex[key] || [];
      for (let j = 0; j < list.length; j++)
        extras[key].push([list[j][0], typeof list[j][1] === 'string' ? putStr(list[j][1]) : list[j][1]]);
    }
    const sList = ex.s || [];
    for (let j = 0; j < sList.length; j++) extras.s.push([sList[j][0], sList[j][1]]);
  } else {
    for (let i = 0; i < record.cells.length; i++) {
      const entry = record.cells[i], at = entry[0], cell = entry[1];
      pos.push(at);
      vals.push(typeof cell.v === 'string' ? { str: putStr(cell.v) } : cell.v);
      for (const key of ['f', 's', 'cmt', 'err', 'link']) {
        const val = cell[key], def = key === 's' ? null : '';
        if (val === def || val === undefined || val === null) continue;
        if (key === 's') extras.s.push([at, val]);
        else extras[key].push([at, putStr(val)]);
      }
    }
  }
  const strs = Array.from(newIds).sort(function (a, b) { return a - b; })
    .map(function (id) { return blockOverflowStrTab[id]; });
  return { id: record.id, version: 3, rev: record.rev, at: record.at, sheet: record.sheet,
    baseSnapshotId: record.baseSnapshotId, baseLoaded: record.baseLoaded,
    c: record.c, b: record.b, n: record.n, pos: pos, vals: vals, extras: extras,
    strs: strs, cells: null };
}
/* 旧工作簿首次换出时整体升级：adapter 里存在同快照基线的 v1/v2 记录就统一迁移。
 * 返回迁移记录数组（空数组 = 无需迁移）；适配器不能枚举时返回 null（跳过）。 */
function blockOverflowMigrateOldRecords(adapter) {
  if (!adapter || typeof adapter.all !== 'function') return Promise.resolve(null);
  return adapter.all().then(function (records) {
    if (!records) return null;
    const olds = records.filter(function (r) {
      return r && (r.version === 1 || r.version === 2) && typeof r.sheet === 'string' &&
        r.baseSnapshotId === blockOverflowSnapshotId;
    });
    if (!olds.length) return null;
    const migrated = [];
    for (let i = 0; i < olds.length; i++) {
      const v3 = blockOverflowMigrateRecord(olds[i]);
      if (v3) migrated.push(v3);
    }
    if (!migrated.length) return null;
    return blockOverflowPutMany(adapter, migrated).then(function () {
      return blockOverflowStrShardRecords().length ? blockOverflowPutMany(adapter, blockOverflowStrShardRecords()).then(function () {
        blockOverflowStrMarkFlushed();
      }) : null;
    }).then(function () { return migrated; });
  });
}

/* 只导出占用位；winW/winD 是求值临时状态，绝不进入 Block 记录。 */
/* Block 记录（紧凑格式 v3）：与快照 v2 同思路，不再为每格建 {v,f,s,cmt,err,link} 对象。
   在 v2 基础上把**字符串槽位 id 化**：vals 的文本格存 { str: 全局字符串表 id }（数值格
   存数字不变）；extras 的 f/cmt/err/link 存字符串表 id（数字），s 仍是样式池 id。
   字符串本体进工作簿级 strtab 分片（65536 条/片，append-only），同一字符串跨块只存
   一份。记录尾部 strs = 本块新增字符串字面量（按 id 升序），供安装时重建该块的字符串
   表视图；安装仍以全局 strtab（清单钉住的片）为准。
   兼容：读取端同时接受旧 version=1 的 cells 形态与 v2 的内联字面量形态。 */
SheetStore.prototype.blockRecord = function (c, b, sheetName) {
  const blk = this.readBlock(c, b);
  if (!blk) return null;
  const vals = [], pos = [], extras = { f: [], s: [], cmt: [], err: [], link: [] };
  const fields = ['f', 's', 'cmt', 'err', 'link'];
  const base = blockOverflowStrTab.length;      /* 本块新增字符串的 id 起点 */
  const newIds = new Set();
  for (let i = 0; i < blk.n; i++) {
    if (!blkOcc(blk, i)) continue;
    const o = this.unpack(blk, i);
    pos.push(i);
    if (typeof o.v === 'string') {
      const id = blockOverflowInternStr(o.v);
      if (id >= base) newIds.add(id);
      vals.push({ str: id });
    } else vals.push(o.v);
    for (let fi = 0; fi < fields.length; fi++) {
      const key = fields[fi], val = o[key];
      const def = key === 's' ? null : '';
      if (val === def || val === undefined || val === null) continue;
      if (key === 's') extras.s.push([i, val]);
      else {
        const id = blockOverflowInternStr(val);
        if (id >= base) newIds.add(id);
        extras[key].push([i, id]);
      }
    }
  }
  if (!pos.length) return null;
  const strs = Array.from(newIds).sort(function (a, b) { return a - b; })
    .map(function (id) { return blockOverflowStrTab[id]; });
  return { id: blockOverflowId(sheetName, c, b), version: 3, rev: ++blockOverflowSeq, at: Date.now(),
    sheet: sheetName, baseSnapshotId: blockOverflowSnapshotId, baseLoaded: blockOverflowSnapshotLoaded,
    c: c, b: b, n: blk.n, pos: pos, vals: vals, extras: extras, strs: strs, cells: null };
};
/* 安装块记录：兼容 v1（cells 数组）、v2（内联字面量紧凑格式）与 v3（字符串槽位存
 * 全局表 id）。v3 安装前由调用方（loadBlock）确保 strtab 就绪，把 id 还原为字面量
 * 后按 v2 路径安装；旧记录照常可读。 */
SheetStore.prototype.installBlockRecord = function (record, strTab) {
  if (!record || (record.version !== 1 && record.version !== 2 && record.version !== 3))
    throw new Error('Block 记录格式无效');
  if (record.version === 3) record = blockOverflowRecordV3ToV2(record, strTab);
  const compact = record.version === 2;
  const c = record.c, b = record.b, n = record.n;
  if (!Number.isInteger(c) || !Number.isInteger(b) || !Number.isInteger(n) ||
      c < 0 || c >= this.maxc || b < 0 || b >= this.nblk || n < 1 || n > STORE_BLK) throw new Error('Block 记录坐标无效');
  const want = Math.min(STORE_BLK, this.maxr - b * STORE_BLK);
  if (n > want) throw new Error('Block 记录槽数超过当前容量');
  /* 先校验完整记录，再改变 cols/cold，避免损坏数据造成半安装状态。 */
  if (compact) {
    if (!Array.isArray(record.pos) || !Array.isArray(record.vals) || record.pos.length !== record.vals.length)
      throw new Error('Block 紧凑记录无效');
    for (let i = 0; i < record.pos.length; i++) {
      const at = record.pos[i];
      if (!Number.isInteger(at) || at < 0 || at >= n || b * STORE_BLK + at >= this.maxr) throw new Error('Block 单元格记录无效');
    }
    const ex = record.extras || {};
    for (const key in ex) {
      const list = ex[key] || [];
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e || e.length < 2 || !Number.isInteger(e[0]) || e[0] < 0 || e[0] >= n) throw new Error('Block 稀疏字段无效');
      }
    }
  } else {
    if (!Array.isArray(record.cells)) throw new Error('Block 记录格式无效');
    for (let i = 0; i < record.cells.length; i++) {
      const entry = record.cells[i], at = entry && entry[0], cell = entry && entry[1];
      if (!Number.isInteger(at) || at < 0 || at >= n || !cell || b * STORE_BLK + at >= this.maxr) {
        throw new Error('Block 单元格记录无效');
      }
    }
  }
  const key = this.coldKey(c, b);
  const blk = new StoreBlock(want); // 扩容后旧记录不足 want 的尾部保持为空
  this.cols[c][b] = blk;
  this.cold.delete(key);
  if (compact) {
    const ex = record.extras || {};
    for (let i = 0; i < record.pos.length; i++) {
      const at = record.pos[i], r = b * STORE_BLK + at;
      const cell = { v: record.vals[i], f: '', s: null, cmt: '', err: null, link: '' };
      for (const key2 in ex) {
        const list = ex[key2] || [];
        for (let j = 0; j < list.length; j++) if (list[j][0] === at) cell[key2] = list[j][1];
      }
      this.putBulk(r, c, cell);
      this.live.delete(r * this.maxc + c);
    }
  } else {
    for (let i = 0; i < record.cells.length; i++) {
      const entry = record.cells[i], at = entry[0], cell = entry[1], r = b * STORE_BLK + at;
      this.putObj(r, c, cell);
      this.live.delete(r * this.maxc + c);
    }
  }
  return blk;
};
SheetStore.prototype.evictBlock = function (c, b, sheetName, deferPrune) {
  const key = this.coldKey(c, b);
  if (this.evicting.has(key)) return this.evicting.get(key);
  const promise = (async () => {
    if (this.cold.has(key) || !this.cols[c][b]) return false;
    const self = this;
    function hasLive() {
      for (const idx of self.live.keys()) {
        const r = (idx / self.maxc) | 0, cc = idx - r * self.maxc;
        if (cc === c && ((r / STORE_BLK) | 0) === b) return true;
      }
      return false;
    }
    if (hasLive()) throw new Error('请先 compact，再换出含活对象的 Block');
    const blk = this.cols[c][b], record = this.blockRecord(c, b, sheetName), rev = blk.rev;
    if (!record || !record.pos || !record.pos.length) return false;
    const where = await blockOverflowGetAdapter(this).put(record);
    record.where = where;
    /* put 等待期间的写入/新 live 都会使旧序列化失效；只撤回同版本外部副本。 */
    if (this.cols[c][b] !== blk || blk.rev !== rev || hasLive()) {
      try { await blockOverflowGetAdapter(this).remove(record.id, record); } catch (e) {}
      return false;
    }
    this.cols[c][b] = null;
    this.cold.set(key, { id: record.id, c: c, b: b, n: blk.n, count: record.pos.length,
      at: record.at, rev: record.rev, where: where });
    blockOverflowNoteBlock(sheetName, record);
    /* 旧工作簿首次换出：同基线的 v1/v2 记录统一升级为 v3（同 id 覆盖即删旧），
       升级与落片完成后才排清单，保证清单钉住的片已存在。 */
    await blockOverflowMigrateOldRecords(blockOverflowGetAdapter(this));
    blockOverflowScheduleManifest();
    if (!deferPrune) this.pruneStrings();
    return true;
  })().finally(() => { this.evicting.delete(key); });
  this.evicting.set(key, promise);
  return promise;
};
/* v3 记录是否引用字符串表 id（vals 的 {str:} 槽位或 extras 的字符串字段 id）。
 * 纯数值记录不引用表，可跳过 strtab 装载直接安装。 */
function blockOverflowRecordNeedsStrTab(record) {
  if (!record || record.version !== 3) return false;
  const vals = record.vals;
  if (Array.isArray(vals)) {
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v && typeof v === 'object' && !Array.isArray(v) && v.str !== undefined) return true;
    }
  }
  const ex = record.extras || {};
  const keys = ['f', 'cmt', 'err', 'link'];
  for (let ki = 0; ki < keys.length; ki++) {
    const list = ex[keys[ki]];
    if (!Array.isArray(list)) continue;
    for (let j = 0; j < list.length; j++) {
      if (typeof list[j][1] === 'number') return true;
    }
  }
  return false;
}
SheetStore.prototype.loadBlock = function (c, b) {
  const key = this.coldKey(c, b), meta = this.cold.get(key);
  if (!meta) return Promise.resolve(this.cols[c][b] || null);
  if (this.loading.has(key)) return this.loading.get(key);
  const self = this, adapter = blockOverflowGetAdapter(this);
  /* 记录读取同步发起（调用方同步 release 契约）；只有真正引用字符串 id 的 v3
     记录才需要先确保 strtab 就绪——纯数值 v3 记录与 v1/v2 记录零额外 IO。 */
  const promise = adapter.get(meta.id).then(function (record) {
    if (!record) throw new Error('冷块记录不存在：' + meta.id);
    if (record.version === 3 && blockOverflowRecordNeedsStrTab(record)) {
      return blockOverflowEnsureStrTab(adapter).then(function () {
        if (blockOverflowStrLoadError) throw blockOverflowStrLoadError;
        self.installBlockRecord(record, blockOverflowStrTab);
        return self.cols[c][b];
      });
    }
    self.installBlockRecord(record, blockOverflowStrTab);
    return self.cols[c][b];
  }).finally(() => { this.loading.delete(key); });
  this.loading.set(key, promise);
  return promise;
};
SheetStore.prototype.hasColdRange = function (r0, r1, c0, c1) {
  for (const meta of this.cold.values()) {
    const start = meta.b * STORE_BLK, end = start + meta.n - 1;
    if (meta.c >= c0 && meta.c <= c1 && start <= r1 && end >= r0) return true;
  }
  return false;
};
SheetStore.prototype.loadRange = function (r0, r1, c0, c1) {
  const jobs = [];
  for (const meta of this.cold.values()) {
    const start = meta.b * STORE_BLK, end = start + meta.n - 1;
    if (meta.c >= c0 && meta.c <= c1 && start <= r1 && end >= r0) jobs.push(this.loadBlock(meta.c, meta.b));
  }
  return Promise.all(jobs);
};
SheetStore.prototype.loadAll = function () {
  const jobs = [];
  for (const meta of this.cold.values()) jobs.push(this.loadBlock(meta.c, meta.b));
  return Promise.all(jobs);
};
SheetStore.prototype.coldCount = function () { return this.cold.size; };

/* 覆盖清单描述持久化 Block，即使块已换入也保留，直到新完整快照提交。 */
let blockOverflowManifestTimer = null, blockOverflowManifestQueue = Promise.resolve();
function blockOverflowCopySheets(list) {
  return (list || []).map(function (sheet) {
    return { name: sheet.name, blocks: sheet.blocks.map(function (meta) { return Object.assign({}, meta); }) };
  });
}
function blockOverflowManifestRecord() {
  return { id: BLOCK_OVERFLOW_MANIFEST, version: 2, at: Date.now(), rev: ++blockOverflowSeq,
    baseSnapshotId: blockOverflowCoverage.baseSnapshotId,
    baseLoaded: blockOverflowCoverage.baseLoaded,
    sheets: blockOverflowCopySheets(blockOverflowCoverage.sheets),
    strtab: blockOverflowStrTabSegment() };
}
function blockOverflowWriteManifest(adapter, epoch) {
  if (epoch !== blockOverflowManifestEpoch) return Promise.resolve('stale');
  const ad = adapter || blockOverflowGetAdapter();
  /* strtab 片先于清单落盘：清单钉住的 rev 必须已存在于适配器，
     否则崩溃恢复会出现「清单有片、磁盘无片」的不可安装状态。 */
  return blockOverflowPutMany(ad, blockOverflowStrShardRecords()).then(function () {
    blockOverflowStrMarkFlushed();
    return ad.put(blockOverflowManifestRecord());
  });
}
function blockOverflowScheduleManifest() {
  if (blockOverflowManifestTimer !== null) return;
  const adapter = blockOverflowGetAdapter(), epoch = blockOverflowManifestEpoch;
  blockOverflowManifestTimer = setTimeout(function () {
    blockOverflowManifestTimer = null;
    blockOverflowManifestQueue = blockOverflowManifestQueue.then(function () { return blockOverflowWriteManifest(adapter, epoch); });
  }, 0);
}
function blockOverflowFlushManifest(force) {
  if (force || blockOverflowManifestTimer !== null) {
    clearTimeout(blockOverflowManifestTimer); blockOverflowManifestTimer = null;
    const adapter = blockOverflowGetAdapter(), epoch = blockOverflowManifestEpoch;
    blockOverflowManifestQueue = blockOverflowManifestQueue.then(function () { return blockOverflowWriteManifest(adapter, epoch); });
  }
  return blockOverflowManifestQueue;
}
function blockOverflowApplyManifest(manifest) {
  if (manifest.version !== 2 || !Array.isArray(manifest.sheets)) return { status: 'invalid', cold: 0 };
  if (!blockOverflowSnapshotLoaded) return { status: 'no-snapshot', cold: 0 };
  if (!manifest.baseLoaded || manifest.baseSnapshotId !== blockOverflowSnapshotId) return { status: 'stale', cold: 0 };
  /* 两阶段恢复：先验证全部目标，再修改任何运行时状态。 */
  const plans = [];
  for (let i = 0; i < manifest.sheets.length; i++) {
    const saved = manifest.sheets[i], sheet = sheets.find(function (s) { return s.name === saved.name; });
    if (!sheet || sheet._store.live.size || !Array.isArray(saved.blocks)) return { status: 'stale', cold: 0 };
    const st = sheet._store;
    for (let j = 0; j < saved.blocks.length; j++) {
      const meta = saved.blocks[j], c = meta.c, b = meta.b;
      if (!Number.isInteger(c) || !Number.isInteger(b) || c < 0 || c >= st.maxc || b < 0 || b >= st.nblk ||
          !Number.isInteger(meta.n) || meta.n < 1 || meta.n > STORE_BLK || meta.id !== blockOverflowId(saved.name, c, b)) {
        return { status: 'invalid', cold: 0 };
      }
      plans.push({ store: st, meta: meta });
    }
  }
  let cold = 0;
  plans.forEach(function (plan) {
    const st = plan.store, meta = plan.meta, key = st.coldKey(meta.c, meta.b), current = st.cold.get(key);
    if (current && blockOverflowNewest(current, meta) === current) return;
    st.cols[meta.c][meta.b] = null;
    st.cold.set(key, meta);
    cold++;
  });
  blockOverflowCoverage = { baseSnapshotId: manifest.baseSnapshotId, baseLoaded: manifest.baseLoaded,
    sheets: blockOverflowCopySheets(manifest.sheets) };
  if (cold) {
    if (typeof baseStruct !== 'undefined') { baseStruct = null; baseSheets = ''; dirtyKeys = null; bumpAggEpoch(); }
    if (typeof invalidateGraph === 'function') invalidateGraph();
    if (typeof layout === 'function') layout();
    if (typeof renderGrid === 'function') renderGrid();
    if (typeof renderSheetTabs === 'function') renderSheetTabs();
  }
  return { status: cold ? 'recovered' : 'empty', cold: cold };
}
function blockOverflowRecoverUnlisted() {
  if (!blockOverflowSnapshotLoaded) return Promise.resolve({ status: 'no-snapshot', cold: 0 });
  const ad = blockOverflowGetAdapter();
  if (typeof ad.all !== 'function') return Promise.resolve({ status: 'unavailable', cold: 0 });
  return ad.all().then(function (records) {
    if (records === null) return { status: 'unavailable', cold: 0 };
    const grouped = new Map();
    (records || []).forEach(function (record) {
      if (!record || (record.version !== 1 && record.version !== 2 && record.version !== 3) ||
          !record.baseLoaded ||
          record.baseSnapshotId !== blockOverflowSnapshotId || typeof record.sheet !== 'string') return;
      let entry = grouped.get(record.sheet);
      if (!entry) { entry = { name: record.sheet, blocks: [] }; grouped.set(record.sheet, entry); }
      entry.blocks.push({ id: record.id, c: record.c, b: record.b, n: record.n,
        count: record.pos ? record.pos.length : record.cells.length, at: record.at, rev: record.rev, where: record.where });
    });
    return blockOverflowApplyManifest({ version: 2, baseSnapshotId: blockOverflowSnapshotId,
      baseLoaded: true, sheets: Array.from(grouped.values()) });
  });
}
function blockOverflowRecoverWorkbook() {
  return blockOverflowGetAdapter().get(BLOCK_OVERFLOW_MANIFEST).then(function (manifest) {
    return manifest ? blockOverflowApplyManifest(manifest) : blockOverflowRecoverUnlisted();
  });
}

function blockOverflowHotRange(sheet) {
  if (sheet === CS() && typeof visRows === 'function' && typeof visCols === 'function') {
    const rr = visRows(), cc = visCols(), rs = rr[1] - rr[0] + 1, cs = cc[1] - cc[0] + 1;
    return { r0: Math.max(0, rr[0] - rs * 2), r1: Math.min(MAXR - 1, rr[1] + rs * 2),
      c0: Math.max(0, cc[0] - cs * 2), c1: Math.min(MAXC - 1, cc[1] + cs * 2) };
  }
  const a = sheet.active || { r: 0, c: 0 };
  /* 无视口信息时：行保留活动格 ±200 行，列保留活动列 ±8 列。
     列范围不能覆盖全部列——Block 按列组织，热区含全部列时任何块都不可换出。 */
  return { r0: Math.max(0, a.r - 200), r1: Math.min(MAXR - 1, a.r + 200),
    c0: Math.max(0, a.c - 8), c1: Math.min(MAXC - 1, a.c + 8) };
}
/* 该块是否还有 live 活对象（写入期间的并发修改检测）。 */
SheetStore.prototype.hasLiveIn = function (c, b) {
  const self = this;
  let found = false;
  this.live.forEach(function (o, idx) {
    if (found) return;
    const r = (idx / self.maxc) | 0, cc = idx - r * self.maxc;
    if (cc === c && ((r / STORE_BLK) | 0) === b) found = true;
  });
  return found;
};
/* 收集一张表可换出的块记录（不写外部存储、不动内存块）。 */
function blockOverflowCollectSheet(sheet, hot) {
  const store = sheet._store;
  store.compact();
  const plans = [];
  for (let c = 0; c < store.maxc; c++) for (let b = 0; b < store.nblk; b++) {
    const start = b * STORE_BLK, end = start + STORE_BLK - 1;
    if (hot && c >= hot.c0 && c <= hot.c1 && start <= hot.r1 && end >= hot.r0) continue;
    const blk = store.cols[c][b];
    if (!blk) continue;
    const record = store.blockRecord(c, b, sheet.name);
    if (!record || !(record.pos ? record.pos.length : (record.cells ? record.cells.length : 0))) continue;
    plans.push({ sheet: sheet, store: store, c: c, b: b, blk: blk, rev: blk.rev, record: record });
  }
  return plans;
}
/* S6.5 批量换出：先收集全部块记录，一次 putMany 写完，再统一断开内存块。
   写失败时不动内存块（数据仍在内存里），只把失败报给上层。 */
function blockOverflowEvictBatch(plans) {
  if (!plans.length) return Promise.resolve(0);
  const adapter = blockOverflowGetAdapter(plans[0].store);
  const records = plans.map(function (p) { return p.record; });
  return blockOverflowMigrateOldRecords(adapter).then(function (migrated) {
    let all = migrated ? records.concat(migrated) : records;
    /* 新增/变更的 strtab 片与块记录同批写出（一次 putMany），写成功才断内存块。 */
    const shards = blockOverflowStrShardRecords();
    if (shards.length) all = all.concat(shards);
    return blockOverflowPutMany(adapter, all).then(function (where) {
      if (shards.length) blockOverflowStrMarkFlushed();
      let n = 0;
      for (let i = 0; i < plans.length; i++) {
        const p = plans[i], store = p.store;
        /* 写入期间可能又发生写入/live：这种块不换出，避免旧快照覆盖新数据 */
        if (store.cols[p.c][p.b] !== p.blk || p.blk.rev !== p.rev || store.hasLiveIn(p.c, p.b)) continue;
        store.cols[p.c][p.b] = null;
        store.cold.set(store.coldKey(p.c, p.b), { id: p.record.id, c: p.c, b: p.b, n: p.blk.n,
          count: p.record.pos ? p.record.pos.length : p.record.cells.length, at: p.record.at, rev: p.record.rev, where: where });
        blockOverflowNoteBlock(p.sheet.name, p.record);
        n++;
      }
      for (let i = 0; i < plans.length; i++) plans[i].store.pruneStrings();
      return n;
    });
  });
}
function blockOverflowEvictSheet(sheet, hot) {
  const plans = blockOverflowCollectSheet(sheet, hot);
  return blockOverflowEvictBatch(plans).then(function (n) {
    sheet._store.pruneStrings();
    return n;
  });
}
/* S6.5：整簿换出只开一次批量写——跨表收集所有块记录，一次 putMany 写完再统一断开。 */
function blockOverflowEvictWorkbook() {
  const plans = [];
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    const hot = sheet === CS() ? blockOverflowHotRange(sheet) : null;
    const list = blockOverflowCollectSheet(sheet, hot);
    for (let j = 0; j < list.length; j++) plans.push(list[j]);
  }
  return blockOverflowEvictBatch(plans).then(function (n) {
    const stat = { evicted: n,
      cold: sheets.reduce(function (x, sh) { return x + sh._store.coldCount(); }, 0),
      errors: [] };
    return blockOverflowFlushManifest(true).then(function (w) { stat.manifest = w; return stat; })
      .catch(function (e) { stat.manifestError = e && e.message ? e.message : String(e); return stat; });
  }).catch(function (e) {
    /* 批量写失败：内存块不动（数据仍在），只报失败 */
    return { evicted: 0, cold: sheets.reduce(function (x, sh) { return x + sh._store.coldCount(); }, 0),
      errors: [e && e.message ? e.message : String(e)], error: e && e.message ? e.message : String(e) };
  });
}
function blockOverflowLoadRange(sheet, r0, r1, c0, c1) {
  return sheet._store.loadRange(r0, r1, c0, c1);
}
async function getCellAsync(r, c) {
  const sheet = CS(), st = sheet._store, b = (r / STORE_BLK) | 0;
  if (st.coldAt(c, b)) await st.loadBlock(c, b);
  if (!st.existsRC(r, c)) return null;
  if (dirtyKeys !== null) { dirtyKeys.add(sheet.name + '\u0001' + r + '_' + c); markAggBlockDirty(sheet.name, r, c); }
  return st.objRC(r, c);                 /* 始终读调用时的原工作表，而不是 await 后的当前表 */
}
async function ensureCellAsync(r, c) {
  const sheet = CS(), st = sheet._store, b = (r / STORE_BLK) | 0;
  if (st.coldAt(c, b)) await st.loadBlock(c, b);
  if (dirtyKeys !== null) { dirtyKeys.add(sheet.name + '\u0001' + r + '_' + c); markAggBlockDirty(sheet.name, r, c); }
  return st.objRC(r, c);
}
/* ===========================================================================
 * B4 · 块级聚合摘要缓存（S6.53）
 * ---------------------------------------------------------------------------
 * 大区间聚合（SUM/AVG/MAX/MIN…）的融合规约逐格 unpack + asNum，26 000 格 ~38 ms。
 * 摘要按 (列, 块) 缓存：首次 O(块内格数)，之后同块复用 O(1)——重算风暴里多个
 * 区间重叠时收益最大（大区间 = O(格数) → O(块数)）。
 * 失效口径（与 dirtyKeys 单一事实源对齐）：
 *   · 块内任一格脏（写入/搬移/撤销都会登记）→ 重算；
 *   · 块内任一格是公式格 → 摘要不适用（值随递归/环依赖变化），逐格走 cellValue；
 *   · dirtyKeys 清空（快照恢复等整簿重置）→ 纪元 +1，全部重算。
 * ========================================================================== */
let aggEpoch = 0;
function bumpAggEpoch() { aggEpoch++; aggDirtyBlocks.clear(); }
/* 某 (列, 块) 自上次登记以来是否有脏格（供摘要缓存失效判定） */
function aggBlockDirty(sheetName, c, bIdx) {
  if (dirtyKeys === null) return false;
  const p = sheetName + '\u0001';
  for (let r = bIdx * STORE_BLK, e = r + STORE_BLK; r < e; r++) if (dirtyKeys.has(p + r + '_' + c)) return true;
  return false;
}
function blockOverflowLoadAll() {
  return Promise.all(sheets.map(sheet => sheet._store.loadAll()))
    .then(function () { return blockOverflowFlushManifest(); })
    .then(() => ({ cold: sheets.reduce((n, s) => n + s._store.coldCount(), 0) }));
}
function blockOverflowHasColdRange(sheet, r0, r1, c0, c1) {
  return sheet._store.hasColdRange(r0, r1, c0, c1);
}
function blockOverflowStatus() {
  return sheets.map(sheet => ({ name: sheet.name, cold: sheet._store.coldCount(), loading: sheet._store.loading.size }));
}
