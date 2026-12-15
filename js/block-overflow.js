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

function blockOverflowId(sheetName, c, b) {
  return 'block:' + encodeURIComponent(String(sheetName)) + ':' + c + ':' + b;
}
function blockOverflowMemoryAdapter() {
  const data = new Map();
  return {
    kind: 'memory', data: data,
    put: async function (record) { data.set(record.id, record); return 'memory'; },
    get: async function (id) { return data.get(id) || null; },
    remove: async function (id) { data.delete(id); }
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
    get: function (id) {
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readonly');
          const req = tx.objectStore(BLOCK_OVERFLOW_STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { reject(req.error || new Error('Block 读取失败')); };
        });
      }).then(function (record) { return record || blockOverflowLocalGet(id); })
        .catch(function () { return blockOverflowLocalGet(id); });
    },
    remove: function (id) {
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(BLOCK_OVERFLOW_LS + id); } catch (e) {}
      return open().then(function (db) {
        return new Promise(function (resolve) {
          const tx = db.transaction(BLOCK_OVERFLOW_STORE, 'readwrite');
          tx.objectStore(BLOCK_OVERFLOW_STORE).delete(id);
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
function blockOverflowSetAdapter(adapter) { blockOverflowAdapter = adapter; }

/* 只导出占用位；winW/winD 是求值临时状态，绝不进入 Block 记录。 */
SheetStore.prototype.blockRecord = function (c, b, sheetName) {
  const blk = this.readBlock(c, b);
  if (!blk) return null;
  const cells = [];
  for (let i = 0; i < blk.n; i++) {
    if (blkOcc(blk, i)) cells.push([i, cellStruct(this.unpack(blk, i))]);
  }
  return { id: blockOverflowId(sheetName, c, b), version: 1, c: c, b: b, n: blk.n, cells: cells };
};
SheetStore.prototype.installBlockRecord = function (record) {
  if (!record || record.version !== 1 || !Array.isArray(record.cells)) throw new Error('Block 记录格式无效');
  const c = record.c, b = record.b, n = record.n;
  if (!Number.isInteger(c) || !Number.isInteger(b) || !Number.isInteger(n) ||
      c < 0 || c >= this.maxc || b < 0 || b >= this.nblk || n < 1 || n > STORE_BLK) throw new Error('Block 记录坐标无效');
  /* 先校验完整记录，再改变 cols/cold，避免损坏数据造成半安装状态。 */
  for (let i = 0; i < record.cells.length; i++) {
    const entry = record.cells[i], at = entry && entry[0], cell = entry && entry[1];
    if (!Number.isInteger(at) || at < 0 || at >= n || !cell || b * STORE_BLK + at >= this.maxr) {
      throw new Error('Block 单元格记录无效');
    }
  }
  const key = this.coldKey(c, b);
  const blk = new StoreBlock(n);
  this.cols[c][b] = blk;
  this.cold.delete(key);
  for (let i = 0; i < record.cells.length; i++) {
    const entry = record.cells[i], at = entry[0], cell = entry[1], r = b * STORE_BLK + at;
    this.putObj(r, c, cell);
    this.live.delete(r * this.maxc + c);
  }
  return blk;
};
SheetStore.prototype.evictBlock = async function (c, b, sheetName, deferPrune) {
  const key = this.coldKey(c, b);
  if (this.cold.has(key) || !this.cols[c][b]) return false;
  for (const idx of this.live.keys()) {
    const r = (idx / this.maxc) | 0, cc = idx - r * this.maxc;
    if (cc === c && ((r / STORE_BLK) | 0) === b) throw new Error('请先 compact，再换出含活对象的 Block');
  }
  const blk = this.cols[c][b], record = this.blockRecord(c, b, sheetName);
  if (!record || !record.cells.length) return false;
  const where = await blockOverflowGetAdapter(this).put(record);
  /* 写入成功才断开内存块；若期间被替换，保留当前块，不用旧记录覆盖新值。 */
  if (this.cols[c][b] !== blk) return false;
  this.cols[c][b] = null;
  this.cold.set(key, { id: record.id, c: c, b: b, n: blk.n, where: where });
  if (!deferPrune) this.pruneStrings();
  return true;
};
SheetStore.prototype.loadBlock = function (c, b) {
  const key = this.coldKey(c, b), meta = this.cold.get(key);
  if (!meta) return Promise.resolve(this.cols[c][b] || null);
  if (this.loading.has(key)) return this.loading.get(key);
  const promise = blockOverflowGetAdapter(this).get(meta.id).then(record => {
    if (!record) throw new Error('冷块记录不存在：' + meta.id);
    this.installBlockRecord(record);
    return blockOverflowGetAdapter(this).remove(meta.id).catch(function () {}).then(() => this.cols[c][b]);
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

function blockOverflowHotRange(sheet) {
  if (sheet === CS() && typeof visRows === 'function' && typeof visCols === 'function') {
    const rr = visRows(), cc = visCols(), rs = rr[1] - rr[0] + 1, cs = cc[1] - cc[0] + 1;
    return { r0: Math.max(0, rr[0] - rs * 2), r1: Math.min(MAXR - 1, rr[1] + rs * 2),
      c0: Math.max(0, cc[0] - cs * 2), c1: Math.min(MAXC - 1, cc[1] + cs * 2) };
  }
  const a = sheet.active || { r: 0, c: 0 };
  return { r0: Math.max(0, a.r - 200), r1: Math.min(MAXR - 1, a.r + 200), c0: 0, c1: MAXC - 1 };
}
function blockOverflowEvictSheet(sheet, hot) {
  const store = sheet._store;
  store.compact();
  const jobs = [];
  for (let c = 0; c < store.maxc; c++) for (let b = 0; b < store.nblk; b++) {
    const start = b * STORE_BLK, end = start + STORE_BLK - 1;
    if (hot && c >= hot.c0 && c <= hot.c1 && start <= hot.r1 && end >= hot.r0) continue;
    jobs.push(store.evictBlock(c, b, sheet.name, true));
  }
  return Promise.all(jobs).then(results => {
    store.pruneStrings();
    return results.filter(Boolean).length;
  });
}
function blockOverflowEvictWorkbook() {
  const jobs = sheets.map(sheet => blockOverflowEvictSheet(sheet, sheet === CS() ? blockOverflowHotRange(sheet) : null));
  return Promise.all(jobs).then(counts => ({ evicted: counts.reduce((a, b) => a + b, 0),
    cold: sheets.reduce((n, s) => n + s._store.coldCount(), 0) }));
}
function blockOverflowLoadRange(sheet, r0, r1, c0, c1) {
  return sheet._store.loadRange(r0, r1, c0, c1);
}
async function getCellAsync(r, c) {
  const st = CS()._store, b = (r / STORE_BLK) | 0;
  if (st.coldAt(c, b)) await st.loadBlock(c, b);
  return getCell(r, c);
}
async function ensureCellAsync(r, c) {
  const st = CS()._store, b = (r / STORE_BLK) | 0;
  if (st.coldAt(c, b)) await st.loadBlock(c, b);
  return ensureCell(r, c);
}
function blockOverflowLoadAll() {
  return Promise.all(sheets.map(sheet => sheet._store.loadAll())).then(() => ({
    cold: sheets.reduce((n, s) => n + s._store.coldCount(), 0)
  }));
}
function blockOverflowHasColdRange(sheet, r0, r1, c0, c1) {
  return sheet._store.hasColdRange(r0, r1, c0, c1);
}
function blockOverflowStatus() {
  return sheets.map(sheet => ({ name: sheet.name, cold: sheet._store.coldCount(), loading: sheet._store.loading.size }));
}
