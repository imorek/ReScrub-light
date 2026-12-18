/* 增量文本导入：CSV 按单元格回调，snapshot JSON 按工作表回调。 */
'use strict';

var STREAM_IMPORT_DEFAULT_CHUNK = 64 * 1024;

function _streamImportChunkSize(n) {
  if (n == null) return STREAM_IMPORT_DEFAULT_CHUNK;
  n = Number(n);
  if (!isFinite(n) || n <= 0) throw new RangeError('chunkSize 必须大于 0');
  return Math.max(1, Math.floor(n));
}

function _streamImportBytes(s, state) {
  var bytes = 0, i = 0;
  if (state.high && !s.length) return 0;
  if (state.high) {
    state.high = false;
    if (s && s.charCodeAt(0) >= 0xdc00 && s.charCodeAt(0) <= 0xdfff) {
      bytes = 4;
      i = 1;
    } else bytes = 3;
  }
  for (; i < s.length; i++) {
    var u = s.charCodeAt(i);
    if (u < 0x80) bytes += 1;
    else if (u < 0x800) bytes += 2;
    else if (u >= 0xd800 && u <= 0xdbff) {
      if (i + 1 === s.length) state.high = true;
      else if (s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff) {
        bytes += 4; i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/* 不预先拼接 chunks；每个输入块再按 chunkSize 切分。 */
function _streamImportFeed(text, chunkSize, push) {
  var source;
  if (typeof text === 'string') source = [text];
  else if (text && Array.isArray(text.chunks)) source = text.chunks;
  else throw new TypeError('输入必须是字符串或 {chunks:[...]}');
  var bytes = 0, byteState = { high: false };
  for (var j = 0; j < source.length; j++) {
    var part = typeof source[j] === 'string' ? source[j] : String(source[j]);
    bytes += _streamImportBytes(part, byteState);
    for (var p = 0; p < part.length; p += chunkSize) {
      push(part.slice(p, Math.min(part.length, p + chunkSize)));
    }
  }
  if (byteState.high) bytes += 3;
  return bytes;
}

async function _streamImportFeedAsync(text, chunkSize, push) {
  var source = text && text.chunks;
  var bytes = 0, byteState = { high: false };
  for await (var item of source) {
    var part = typeof item === 'string' ? item : String(item);
    bytes += _streamImportBytes(part, byteState);
    for (var p = 0; p < part.length; p += chunkSize) {
      push(part.slice(p, Math.min(part.length, p + chunkSize)));
    }
  }
  if (byteState.high) bytes += 3;
  return bytes;
}

function _streamImportFeedMaybeAsync(text, chunkSize, push) {
  if (text && text.chunks && typeof Symbol !== 'undefined' && Symbol.asyncIterator &&
      typeof text.chunks[Symbol.asyncIterator] === 'function') {
    return _streamImportFeedAsync(text, chunkSize, push);
  }
  return Promise.resolve(_streamImportFeed(text, chunkSize, push));
}

function _streamImportCallback(fn, value, pending) {
  if (!fn) return;
  var result = fn(value);
  if (result && typeof result.then === 'function') pending.push(result);
}

function _streamImportCsv(onCell) {
  this.onCell = onCell;
  this.pending = [];
  this.field = '';
  this.r = 0;
  this.c = 0;
  this.cells = 0;
  this.rowSyntax = false;
  this.blankRows = 0;
  this.inQuotes = false;
  this.quoteEnd = false;
  this.skipLF = false;
  this.started = false;
}

_streamImportCsv.prototype.cell = function () {
  _streamImportCallback(this.onCell, { r: this.r, c: this.c, v: this.field }, this.pending);
  this.cells++;
  this.field = '';
};

_streamImportCsv.prototype.flushBlankRows = function () {
  while (this.blankRows) {
    var r = this.r - this.blankRows;
    _streamImportCallback(this.onCell, { r: r, c: 0, v: '' }, this.pending);
    this.cells++;
    this.blankRows--;
  }
};

_streamImportCsv.prototype.touch = function () {
  if (this.blankRows) this.flushBlankRows();
  this.rowSyntax = true;
};

_streamImportCsv.prototype.row = function () {
  if (!this.rowSyntax && !this.field) this.blankRows++;
  else {
    this.flushBlankRows();
    this.cell();
  }
  this.r++;
  this.c = 0;
  this.field = '';
  this.rowSyntax = false;
};

_streamImportCsv.prototype.push = function (text) {
  if (!this.started && text.length) {
    this.started = true;
    if (text.charAt(0) === '\ufeff') text = text.slice(1);
  }
  var i = 0;
  while (i < text.length) {
    var ch = text.charAt(i);
    if (this.skipLF) {
      this.skipLF = false;
      if (ch === '\n') { i++; continue; }
    }
    if (this.inQuotes) {
      if (this.quoteEnd) {
        if (ch === '"') {
          this.field += '"';
          this.quoteEnd = false;
          i++;
          continue;
        }
        this.inQuotes = false;
        this.quoteEnd = false;
        continue;
      }
      if (ch === '"') this.quoteEnd = true;
      else this.field += ch;
      i++;
      continue;
    }
    if (ch === ',') {
      this.touch();
      this.cell();
      this.c++;
      this.rowSyntax = true;
    } else if (ch === '\r' || ch === '\n') {
      this.row();
      if (ch === '\r') this.skipLF = true;
    } else {
      this.touch();
      if (ch === '"' && !this.field) this.inQuotes = true;
      else this.field += ch;
    }
    i++;
  }
};

_streamImportCsv.prototype.finish = function () {
  if (this.quoteEnd) {
    this.quoteEnd = false;
    this.inQuotes = false;
  }
  if (this.inQuotes) throw new SyntaxError('CSV 引号未闭合');
  if (this.rowSyntax || this.field) this.row();
  /* blankRows 是尾部空行，按导入约定忽略。 */
  this.blankRows = 0;
};

async function importCsvTextStream(text, onCell, chunkSize) {
  if (onCell != null && typeof onCell !== 'function') throw new TypeError('onCell 必须是函数');
  var size = _streamImportChunkSize(chunkSize);
  var parser = new _streamImportCsv(onCell);
  var bytes = await _streamImportFeedMaybeAsync(text, size, function (s) { parser.push(s); });
  parser.finish();
  if (parser.pending.length) await Promise.all(parser.pending);
  return { format: 'csv', cells: parser.cells, bytes: bytes };
}

/* JSON SAX 状态机。根对象、sheets 数组和 cells 字典不物化；
   一次只保留一个工作表的元数据及回调所需的 cells 数组。
   S6.8：传入 onSheetBlock 时启用「按行块惰性交付」——cells 不再整表累积，
   而是每积满一个行块（blockRows 行）就交付一次并释放，峰值从「整表 cells」降到「一块 cells」。 */
function _streamImportJson(onSheet, onSheetBlock, blockRows) {
  this.onSheet = onSheet;
  this.onSheetBlock = typeof onSheetBlock === 'function' ? onSheetBlock : null;
  this.blockRows = blockRows > 0 ? blockRows : 1000;
  this.pending = [];
  this.stack = [];
  this.lex = null;
  this.rootSeen = false;
  this.started = false;
  this.cells = 0;
  this.sheets = 0;
  this.cellLists = [];
  /* 分块模式下的状态 */
  this.blockLists = [];
  this.blockStartRow = [];
  this.blockIndex = [];
  this.blocksDelivered = 0;
  this.maxBlockCells = 0;
}

function _streamImportPathMaterialize(path) {
  if (!path.length) return false;
  if (path.length === 1 && path[0] === 'sheets') return false;
  if (path.length === 3 && path[0] === 'sheets' && path[2] === 'cells') return false;
  return true;
}

function _streamImportSet(obj, key, value) {
  if (key === '__proto__') Object.defineProperty(obj, key, {
    value: value, enumerable: true, configurable: true, writable: true
  });
  else obj[key] = value;
}

_streamImportJson.prototype.error = function (message) {
  throw new SyntaxError('JSON: ' + message);
};

_streamImportJson.prototype.childPath = function () {
  var f = this.stack[this.stack.length - 1];
  return f.path.concat(f.type === 'object' ? f.key : f.index);
};

_streamImportJson.prototype.start = function (ch, path) {
  var object = ch === '{';
  this.stack.push({
    type: object ? 'object' : 'array',
    path: path,
    phase: object ? 'keyOrEnd' : 'valueOrEnd',
    key: null,
    index: 0,
    value: _streamImportPathMaterialize(path) ? (object ? {} : []) : null
  });
};

/* S6.8：交付当前累积的行块并释放。sheet 对象从调用栈倒数第二层取（cells 容器的父级）。 */
_streamImportJson.prototype.flushBlock = function (index, knownSheet) {
  var list = this.blockLists[index];
  if (!list || !list.length) { delete this.blockLists[index]; return; }
  delete this.blockLists[index];
  var start = this.blockStartRow[index];
  delete this.blockStartRow[index];
  var sheetObj = knownSheet || null;
  for (var i = this.stack.length - 2; sheetObj === null && i >= 0; i--) {
    if (this.stack[i].path.length === 2 && this.stack[i].path[0] === 'sheets' &&
        this.stack[i].path[1] === index) { sheetObj = this.stack[i].value; break; }
  }
  this.blocksDelivered++;
  this.maxBlockCells = Math.max(this.maxBlockCells, list.length);
  _streamImportCallback(this.onSheetBlock, {
    index: index,
    name: sheetObj && sheetObj.name != null ? sheetObj.name : '',
    block: this.blockIndex[index] || 0,
    rowStart: start,
    cells: list
  }, this.pending);
  this.blockIndex[index] = (this.blockIndex[index] || 0) + 1;
};

_streamImportJson.prototype.value = function (value, path) {
  if (path.length === 4 && path[0] === 'sheets' && path[2] === 'cells') {
    var m = /^(\d+)_(\d+)$/.exec(path[3]);
    if (!m) this.error('cells 键必须为 r_c');
    var r = Number(m[1]), c = Number(m[2]);
    if (!Number.isSafeInteger(r) || !Number.isSafeInteger(c)) this.error('单元格坐标越界');
    if (this.onSheetBlock) {
      /* 分块模式：按行窗口切块。行号回退（输入未按行排序）时退化为按数量上限切。 */
      var list = this.blockLists[path[1]] || (this.blockLists[path[1]] = []);
      var start = this.blockStartRow[path[1]];
      if (start === undefined) { start = r; this.blockStartRow[path[1]] = start; }
      if (list.length && (r < start || r >= start + this.blockRows)) this.flushBlock(path[1]);
      if (this.blockStartRow[path[1]] === undefined) this.blockStartRow[path[1]] = r;
      list = this.blockLists[path[1]] || (this.blockLists[path[1]] = []);
      list.push({ r: r, c: c, cell: value });
      this.cells++;
    } else {
      var list0 = this.cellLists[path[1]] || (this.cellLists[path[1]] = []);
      list0.push({ r: r, c: c, cell: value });
      this.cells++;
    }
  } else if (path.length === 2 && path[0] === 'sheets' && typeof path[1] === 'number') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) this.error('工作表必须是对象');
    var meta = {};
    for (var k in value) if (k !== 'name') _streamImportSet(meta, k, value[k]);
    var cellsOut = [];
    if (this.onSheetBlock) {
      this.flushBlock(path[1], value);    /* 交付最后一块（此时 sheet 帧已出栈，直接传入） */
    } else {
      cellsOut = this.cellLists[path[1]] || [];
      delete this.cellLists[path[1]];
    }
    _streamImportCallback(this.onSheet, {
      index: path[1], name: value.name == null ? '' : value.name, meta: meta, cells: cellsOut
    }, this.pending);
    this.sheets++;
  }
  if (!this.stack.length) {
    if (this.rootSeen) this.error('根值之后存在多余内容');
    this.rootSeen = true;
    return;
  }
  var parent = this.stack[this.stack.length - 1];
  parent.phase = 'commaOrEnd';
  var cellsContainer = path.length === 3 && path[0] === 'sheets' && path[2] === 'cells';
  if (parent.value && !cellsContainer) {
    if (parent.type === 'object') _streamImportSet(parent.value, parent.key, value);
    else parent.value.push(value);
  }
  if (parent.type === 'array') parent.index++;
};

_streamImportJson.prototype.close = function () {
  var f = this.stack.pop();
  this.value(f.value, f.path);
};

_streamImportJson.prototype.endToken = function () {
  var t = this.lex;
  this.lex = null;
  var value;
  if (t.kind === 'string') value = t.value;
  else if (t.kind === 'number') {
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(t.raw)) this.error('数字格式错误');
    value = Number(t.raw);
  } else {
    if (t.raw === 'true') value = true;
    else if (t.raw === 'false') value = false;
    else if (t.raw === 'null') value = null;
    else this.error('字面量格式错误');
  }
  if (t.role === 'key') {
    var f = this.stack[this.stack.length - 1];
    f.key = value;
    f.phase = 'colon';
  } else this.value(value, t.path);
};

function _streamImportDelimiter(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' ||
         ch === ',' || ch === ']' || ch === '}';
}

_streamImportJson.prototype.stringChar = function (ch) {
  var t = this.lex;
  if (t.unicode != null) {
    if (!/^[0-9a-fA-F]$/.test(ch)) this.error('Unicode 转义错误');
    t.unicode += ch;
    if (t.unicode.length === 4) {
      t.value += String.fromCharCode(parseInt(t.unicode, 16));
      t.unicode = null;
    }
    return;
  }
  if (t.escaped) {
    t.escaped = false;
    if (ch === 'u') { t.unicode = ''; return; }
    var escapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
    if (!Object.prototype.hasOwnProperty.call(escapes, ch)) this.error('字符串转义错误');
    t.value += escapes[ch];
    return;
  }
  if (ch === '"') this.endToken();
  else if (ch === '\\') t.escaped = true;
  else {
    if (ch.charCodeAt(0) < 0x20) this.error('字符串含未转义控制字符');
    t.value += ch;
  }
};

_streamImportJson.prototype.beginValue = function (ch, path) {
  if (ch === '{' || ch === '[') this.start(ch, path);
  else if (ch === '"') this.lex = { kind: 'string', role: 'value', path: path, value: '', escaped: false, unicode: null };
  else if (ch === '-' || (ch >= '0' && ch <= '9')) this.lex = { kind: 'number', role: 'value', path: path, raw: ch };
  else if (ch === 't' || ch === 'f' || ch === 'n') this.lex = { kind: 'literal', role: 'value', path: path, raw: ch };
  else this.error('此处需要值');
};

_streamImportJson.prototype.push = function (text) {
  if (!this.started && text.length) {
    this.started = true;
    if (text.charAt(0) === '\ufeff') text = text.slice(1);
  }
  var i = 0;
  while (i < text.length) {
    var ch = text.charAt(i);
    if (this.lex) {
      if (this.lex.kind === 'string') {
        this.stringChar(ch);
        i++;
        continue;
      }
      if (_streamImportDelimiter(ch)) {
        this.endToken();
        continue;
      }
      this.lex.raw += ch;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
    if (!this.stack.length) {
      if (this.rootSeen) this.error('根值之后存在多余内容');
      this.beginValue(ch, []);
      i++;
      continue;
    }
    var f = this.stack[this.stack.length - 1];
    if (f.type === 'object') {
      if (f.phase === 'keyOrEnd' || f.phase === 'key') {
        if (ch === '}' && f.phase === 'keyOrEnd') this.close();
        else if (ch === '"') this.lex = { kind: 'string', role: 'key', path: null, value: '', escaped: false, unicode: null };
        else this.error('此处需要对象键');
      } else if (f.phase === 'colon') {
        if (ch !== ':') this.error('对象键后需要冒号');
        else f.phase = 'value';
      } else if (f.phase === 'value') this.beginValue(ch, this.childPath());
      else if (f.phase === 'commaOrEnd') {
        if (ch === ',') f.phase = 'key';
        else if (ch === '}') this.close();
        else this.error('对象值后需要逗号或结束括号');
      }
    } else {
      if (f.phase === 'valueOrEnd' || f.phase === 'value') {
        if (ch === ']' && f.phase === 'valueOrEnd') this.close();
        else this.beginValue(ch, this.childPath());
      } else if (f.phase === 'commaOrEnd') {
        if (ch === ',') f.phase = 'value';
        else if (ch === ']') this.close();
        else this.error('数组值后需要逗号或结束括号');
      }
    }
    i++;
  }
};

_streamImportJson.prototype.finish = function () {
  if (this.lex) {
    if (this.lex.kind === 'string') this.error('字符串未闭合');
    this.endToken();
  }
  if (this.stack.length) this.error('对象或数组未闭合');
  if (!this.rootSeen) this.error('空输入');
};

async function importJsonTextStream(text, onSheet, chunkSize, onSheetBlock, blockRows) {
  if (onSheet != null && typeof onSheet !== 'function') throw new TypeError('onSheet 必须是函数');
  if (onSheetBlock != null && typeof onSheetBlock !== 'function') throw new TypeError('onSheetBlock 必须是函数');
  var size = _streamImportChunkSize(chunkSize);
  var parser = new _streamImportJson(onSheet, onSheetBlock, blockRows);
  var bytes = await _streamImportFeedMaybeAsync(text, size, function (s) { parser.push(s); });
  parser.finish();
  if (parser.pending.length) await Promise.all(parser.pending);
  var stat = { format: 'json', cells: parser.cells, sheets: parser.sheets, bytes: bytes };
  /* 分块模式才附加块统计：未启用时返回结构与改造前完全一致 */
  if (parser.onSheetBlock) {
    stat.blocks = parser.blocksDelivered;
    stat.maxBlockCells = parser.maxBlockCells;
  }
  return stat;
}

function importWorkbookTextStream(text, format, handlers, chunkSize) {
  handlers = handlers || {};
  var kind = String(format).toLowerCase();
  if (kind === 'csv') return importCsvTextStream(text, handlers.onCell || handlers.cell, chunkSize);
  if (kind === 'json') return importJsonTextStream(text, handlers.onSheet || handlers.sheet, chunkSize,
    handlers.onSheetBlock || handlers.sheetBlock, handlers.blockRows);
  return Promise.reject(new TypeError("format 必须为 'csv' 或 'json'"));
}
