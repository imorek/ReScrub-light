/* ===========================================================================
 * store.js —— 分块、类型化的单元格存储（无 DOM 依赖）
 * 必须在 model.js 前加载；MAXC 与 sheets 均在函数调用时才读取。
 * =========================================================================== */

/* 每块 1000 行。每格的六个模型字段由包装对象访问器映射到类型数组。 */
const BLOCK_CELL_APIS = new WeakMap();
function createBlockCells(initial) {
  if (initial && typeof initial.$read === 'function' && typeof initial.$stats === 'function') return initial;

  const ROWS_PER_BLOCK = 1000;
  const TYPE_BLANK = 0, TYPE_NUMBER = 1, TYPE_STRING = 2;
  const TYPE_NULL = 3, TYPE_UNDEFINED = 4, TYPE_TRUE = 5, TYPE_FALSE = 6;
  const blocks = new Map(), wrappers = new Map(), pendingWrappers = new Map();
  const strings = [''], stringIds = new Map([['', 0]]);
  const styleStrings = [''], styleIds = new Map(), styleObjects = new Map();
  const target = {}, posCache = new Map();
  let allocatedBytes = 0, insertionSeq = 0;

  function maxColumns() { return typeof MAXC === 'undefined' ? 100 : MAXC; }
  function keyPos(key) {
    if (typeof key !== 'string') return -1;
    let n = posCache.get(key);
    if (n !== undefined) return n;
    const m = /^(\d+)_(\d+)$/.exec(key);
    if (!m) { posCache.set(key, -1); return -1; }
    const r = Number(m[1]), c = Number(m[2]), mc = maxColumns();
    if (!Number.isSafeInteger(r) || c >= mc) { posCache.set(key, -1); return -1; }
    n = r * mc + c;
    if (!Number.isSafeInteger(n)) n = -1;
    posCache.set(key, n);
    return n;
  }
  function locate(key, create) {
    const n = keyPos(key);
    if (n < 0) return null;
    const mc = maxColumns(), r = Math.floor(n / mc), c = n % mc;
    const bi = Math.floor(r / ROWS_PER_BLOCK);
    let b = blocks.get(bi);
    if (!b) {
      if (!create) return null;
      const size = ROWS_PER_BLOCK * mc;
      b = {
        type: new Uint8Array(size), value: new Float64Array(size),
        string: new Uint16Array(size), formula: new Uint16Array(size),
        error: new Uint16Array(size), comment: new Uint16Array(size),
        link: new Uint16Array(size), style: new Uint16Array(size),
        present: new Uint8Array(size), keys: new Uint32Array(1024), order: new Uint32Array(size), count: 0, keyCapacity: 1024
      };
      b.bytes = b.type.byteLength + b.value.byteLength + b.string.byteLength +
        b.formula.byteLength + b.error.byteLength + b.comment.byteLength +
        b.link.byteLength + b.style.byteLength + b.present.byteLength + b.keys.byteLength + b.order.byteLength;
      blocks.set(bi, b);
      allocatedBytes += b.bytes;
    }
    return { block: b, index: (r % ROWS_PER_BLOCK) * mc + c, blockIndex: bi };
  }
  /* 字符串索引默认 16 位；只有实际出现大 ID 的块才升级为 32 位。 */
  function writeIndex(b, field, i, value) {
    if (value > 65535 && b[field] instanceof Uint16Array) {
      const old = b[field];
      b[field] = new Uint32Array(old);
      b.bytes += old.byteLength;
      allocatedBytes += old.byteLength;
    }
    b[field][i] = value;
  }
  function hasCell(key) {
    const loc = locate(key, false);
    return !!(loc && loc.block.present[loc.index]);
  }
  function addCellIndex(b, i) {
    if (b.present[i]) return;
    if (b.count === b.keyCapacity) {
      const old = b.keys;
      b.keys = new Uint32Array(old.length * 2);
      b.keys.set(old);
      b.keyCapacity = b.keys.length;
      b.bytes += old.byteLength;
      allocatedBytes += old.byteLength;
    }
    b.keys[b.count++] = i;
    b.order[i] = ++insertionSeq;
    b.present[i] = 1;
  }
  function intern(value) {
    const s = String(value);
    /* 长文本和多数公式本来就唯一，维护 Map 反而增加内存；只对短公共字符串去重。 */
    if (s.length > 4) { strings.push(s); return strings.length - 1; }
    let id = stringIds.get(s);
    if (id === undefined) {
      id = strings.length;
      strings.push(s);
      stringIds.set(s, id);
    }
    return id;
  }
  function styleId(value) {
    if (value == null) return 0;
    let json;
    if (typeof value === 'object' && !Array.isArray(value)) {
      const ordered = {};
      Object.keys(value).sort().forEach(k => { ordered[k] = value[k]; });
      json = JSON.stringify(ordered);
    } else json = JSON.stringify(value);
    if (json === undefined) return 0;
    let id = styleIds.get(json);
    if (id === undefined) {
      id = styleStrings.length;
      styleStrings.push(json);
      styleIds.set(json, id);
    }
    return id;
  }
  function readStyle(id) {
    if (!id) return null;
    let st = styleObjects.get(id);
    if (st === undefined) {
      st = JSON.parse(styleStrings[id]);
      if (st && typeof st === 'object') st = Object.freeze(st);
      styleObjects.set(id, st);
    }
    return st;
  }
  function readValue(b, i) {
    switch (b.type[i]) {
      case TYPE_NUMBER: return b.value[i];
      case TYPE_STRING: return strings[b.string[i]];
      case TYPE_NULL: return null;
      case TYPE_UNDEFINED: return undefined;
      case TYPE_TRUE: return true;
      case TYPE_FALSE: return false;
      default: return '';
    }
  }
  function writeValue(b, i, value) {
    if (typeof value === 'number') {
      b.type[i] = TYPE_NUMBER;
      b.value[i] = value;
    } else if (typeof value === 'string') {
      b.type[i] = TYPE_STRING;
      writeIndex(b, 'string', i, intern(value));
    } else if (value === null) b.type[i] = TYPE_NULL;
    else if (value === undefined) b.type[i] = TYPE_UNDEFINED;
    else if (value === true) b.type[i] = TYPE_TRUE;
    else if (value === false) b.type[i] = TYPE_FALSE;
    else throw new TypeError('单元格 v 仅支持字符串、数字、布尔值、null 或 undefined');
  }
  /* error 的 0 表示 null，其余索引加一，因而也能区分空字符串。 */
  function readError(id) { return id === 0 ? null : strings[id - 1]; }
  function writeError(b, i, value) {
    writeIndex(b, 'error', i, value == null ? 0 : intern(value) + 1);
  }
  function fillPlain(b, i, out) {
    out.v = readValue(b, i); out.f = strings[b.formula[i]]; out.s = readStyle(b.style[i]);
    out.cmt = strings[b.comment[i]]; out.err = readError(b.error[i]); out.link = strings[b.link[i]];
    return out;
  }
  function readPlain(b, i) { return fillPlain(b, i, {}); }
  function writeCell(key, source) {
    if (source == null) {
      removeCell(key);
      return;
    }
    const src = (typeof source === 'object' || typeof source === 'function') ? source : { v: source };
    /* 先取出输入，允许 cells[k] = cells[k] 以及从另一个格整体赋值。 */
    const data = {
      v: src.v, f: src.f, s: src.s, cmt: src.cmt, err: src.err, link: src.link,
      styleId: styleId(src.s == null ? null : src.s)
    };
    const loc = locate(key, true);
    if (!loc) throw new TypeError('非法单元格键：' + key);
    const b = loc.block, i = loc.index;
    addCellIndex(b, i);
    wrappers.delete(key); // 整体替换时丢弃旧包装对象上的瞬态字段
    pendingWrappers.delete(key);
    writeValue(b, i, data.v);
    writeIndex(b, 'formula', i, data.f == null ? 0 : intern(data.f));
    writeIndex(b, 'style', i, data.styleId);
    writeIndex(b, 'comment', i, data.cmt == null ? 0 : intern(data.cmt));
    writeError(b, i, data.err);
    writeIndex(b, 'link', i, data.link == null ? 0 : intern(data.link));
    /* 公式对象在写入时直接作为实时包装保留，避免全量重算时再次创建。 */
    if (data.f && canAdopt(src)) { src.s = readStyle(data.styleId); attachJSON(src); wrappers.set(key, src); }
  }
  function canAdopt(cell) {
    if (!cell || (typeof cell !== 'object' && typeof cell !== 'function') || !Object.isExtensible(cell)) return false;
    const d = Object.getOwnPropertyDescriptor(cell, 'toJSON');
    return !d || d.configurable;
  }
  function attachJSON(cell) {
    if (cell.toJSON) return;
    Object.defineProperty(cell, 'toJSON', {
      enumerable: false, configurable: true, writable: false,
      value: function () {
        const out = {};
        Object.keys(cell).forEach(k => { if (k.charAt(0) !== '_') out[k] = cell[k]; });
        if (out.err == null) delete out.err;
        if (out.link === '') delete out.link;
        return out;
      }
    });
  }
  function removeCell(key) {
    const loc = locate(key, false);
    if (!loc || !loc.block.present[loc.index]) return true;
    const b = loc.block;
    b.present[loc.index] = 0;
    for (let j = 0; j < b.count; j++) {
      if (b.keys[j] === loc.index) {
        b.keys.copyWithin(j, j + 1, b.count);
        b.count--;
        break;
      }
    }
    wrappers.delete(key);
    pendingWrappers.delete(key);
    if (b.count === 0) {
      allocatedBytes -= b.bytes;
      blocks.delete(loc.blockIndex);
    }
    return true;
  }
  function wrapper(key, b, i, cell, cache) {
    const old = wrappers.get(key);
    if (old) return old;
    /* 惰性物化为普通对象：后续读写直接修改它，避免访问器与数组双向同步。 */
    cell = cell || readPlain(b, i);
    Object.defineProperty(cell, 'toJSON', {
      enumerable: false, configurable: false, writable: false,
      value: function () {
        const out = {};
        Object.keys(cell).forEach(k => { if (k.charAt(0) !== '_') out[k] = cell[k]; });
        if (out.err == null) delete out.err;
        if (out.link === '') delete out.link;
        return out;
      }
    });
    if (cache === false) pendingWrappers.set(key, cell);
    else wrappers.set(key, cell);
    return cell;
  }
  function getCell(key) {
    const w = wrappers.get(key);
    if (w) return w;
    const pending = pendingWrappers.get(key);
    if (pending) {
      pendingWrappers.delete(key);
      wrappers.set(key, pending);
      return pending;
    }
    if (!hasCell(key)) return undefined;
    const loc = locate(key, false);
    return loc ? wrapper(key, loc.block, loc.index, null, true) : undefined;
  }
  function readFast(key) {
    if (!hasCell(key)) return null;
    const wrapped = wrappers.get(key);
    if (wrapped) return wrapped;
    const loc = locate(key, false);
    return loc ? readPlain(loc.block, loc.index) : null;
  }
  function rawValue(key) {
    const wrapped = wrappers.get(key);
    if (wrapped) return wrapped.v;
    const loc = locate(key, false);
    return loc ? readValue(loc.block, loc.index) : '';
  }
  function rawFormula(key) {
    const wrapped = wrappers.get(key);
    if (wrapped) return wrapped.f;
    const loc = locate(key, false);
    return loc ? loc.block.formula[loc.index] && strings[loc.block.formula[loc.index]] : '';
  }
  function ensureCell(key) {
    const old = getCell(key);
    if (old) return old;
    writeCell(key, { v: '', f: '', s: null, cmt: '' });
    return getCell(key);
  }
  function eachKey(fn) {
    const mc = maxColumns(), list = [];
    blocks.forEach((b, bi) => {
      for (let j = 0; j < b.count; j++) {
        const local = b.keys[j], n = bi * ROWS_PER_BLOCK * mc + local;
        list.push({ key: Math.floor(n / mc) + '_' + (n % mc), order: b.order[local] });
      }
    });
    let ordered = true;
    for (let i = 1; i < list.length; i++) { if (list[i].order < list[i - 1].order) { ordered = false; break; } }
    if (!ordered) list.sort((a, b) => a.order - b.order);
    for (let i = 0; i < list.length; i++) fn(list[i].key);
  }
  function toJSON() {
    const out = {};
    eachKey(key => {
      const w = wrappers.get(key), loc = locate(key, false);
      out[key] = w || (loc ? readPlain(loc.block, loc.index) : null);
      if (out[key].err == null) delete out[key].err;
      if (out[key].link === '') delete out[key].link;
    });
    return out;
  }
  function stats() {
    return {
      blocks: blocks.size, cells: Array.from(blocks.values()).reduce((n, b) => n + b.count, 0), wrappers: wrappers.size,
      strings: strings.length - 1 + styleStrings.length - 1,
      styles: styleStrings.length - 1,
      arrayBytes: allocatedBytes, bytes: allocatedBytes
    };
  }

  const proxy = new Proxy(target, {
    get: function (t, p) {
      if (p === '$read') return readFast;
      if (p === '$value') return rawValue;
      if (p === '$formula') return rawFormula;
      if (p === '$raw') return getCell;
      if (p === '$ensure') return ensureCell;
      if (p === '$stats') return stats;
      if (p === 'toJSON') return toJSON;
      if (keyPos(p) >= 0) return getCell(p);
      return Reflect.get(t, p);
    },
    set: function (t, p, value) {
      if (keyPos(p) >= 0) { writeCell(p, value); return true; }
      return Reflect.set(t, p, value);
    },
    deleteProperty: function (t, p) {
      if (keyPos(p) >= 0) return removeCell(p);
      return Reflect.deleteProperty(t, p);
    },
    has: function (t, p) {
      if (p === '$read' || p === '$stats') return true;
      if (keyPos(p) >= 0) return hasCell(p);
      return Reflect.has(t, p);
    },
    ownKeys: function (t) {
      const keys = [];
      eachKey(k => keys.push(k));
      return Reflect.ownKeys(t).concat(keys);
    },
    getOwnPropertyDescriptor: function (t, p) {
      const d = Reflect.getOwnPropertyDescriptor(t, p);
      if (d) return d;
      /* 不在枚举时物化包装对象；可配置描述符满足 Proxy 不变量。 */
      if (hasCell(p)) return { enumerable: true, configurable: true };
      return undefined;
    }
  });

  if (initial && (typeof initial === 'object' || typeof initial === 'function')) {
    Object.keys(initial).forEach(k => {
      if (keyPos(k) >= 0) writeCell(k, initial[k], false);
    });
  }
  BLOCK_CELL_APIS.set(proxy, { getCell: getCell, readFast: readFast, stats: stats });
  return proxy;
}

function readCellFast(sheet, key) {
  if (!sheet || !sheet.cells) return null;
  const cells = sheet.cells, api = BLOCK_CELL_APIS.get(cells);
  if (api) return api.getCell(key);
  if (typeof cells.$raw === 'function') return cells.$raw(key);
  return typeof cells.$read === 'function' ? cells.$read(key) : (cells[key] || null);
}

function ensureBlockCells(sheet) {
  if (!sheet) return null;
  if (sheet._blockReady && sheet._blockCellsRef === sheet.cells) return sheet.cells;
  if (!sheet.cells || typeof sheet.cells.$read !== 'function') sheet.cells = createBlockCells(sheet.cells);
  sheet._blockCellsRef = sheet.cells;
  sheet._blockReady = true;
  return sheet.cells;
}

function ensureBlockWorkbook() {
  if (typeof sheets === 'undefined') return [];
  for (let i = 0; i < sheets.length; i++) ensureBlockCells(sheets[i]);
  return sheets;
}
