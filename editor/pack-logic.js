/* Parley pack editor: the pure logic (no DOM).
 *
 * Loaded by index.html as a classic script (window.ParleyLogic) and by the tests (node --test). It is not an ES
 * module on purpose: Chromium refuses module scripts on pages opened from file://, and the editor must work there.
 *
 * Semantics follow docs/PACK_FORMAT.md and bsx/parley/main.lua: conditions (test), actions (run), variants
 * (pickVariant) and the conversation path (showNode) are copied from main.lua; topics, the hub, @hub/@back, priority
 * and language tables follow the spec.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.ParleyLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------------------------------------------
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  // Lua truthiness: only nil and false are false (JSON null is taken as nil).
  function luaTruthy(v) { return v !== undefined && v !== null && v !== false; }

  // JavaScript objects list integer-like keys ("1", "2") first, whatever the order in the file. Objects that have such
  // keys remember the file's order in this hidden property, so saving keeps it.
  var ORDER = typeof Symbol === 'function' ? Symbol('parley.keyOrder') : '__parleyKeyOrder';
  function isIndexKey(k) { return /^(0|[1-9][0-9]*)$/.test(k) && Number(k) < 4294967295; }

  function orderedKeys(obj) {
    var own = Object.keys(obj);
    var ord = obj[ORDER];
    if (!ord) return own;
    var seen = Object.create(null), out = [], i, k;
    for (i = 0; i < ord.length; i++) {
      k = ord[i];
      if (hasOwn(obj, k) && !seen[k]) { seen[k] = true; out.push(k); }
    }
    for (i = 0; i < own.length; i++) if (!seen[own[i]]) out.push(own[i]);
    return out;
  }

  // Rebuilds obj in place with the given [key, value] entries, keeping their order.
  function rebuild(obj, entries) {
    var keys = Object.keys(obj), i, anyIndex = false;
    for (i = 0; i < keys.length; i++) delete obj[keys[i]];
    for (i = 0; i < entries.length; i++) {
      obj[entries[i][0]] = entries[i][1];
      if (isIndexKey(entries[i][0])) anyIndex = true;
    }
    if (anyIndex) obj[ORDER] = entries.map(function (e) { return e[0]; });
    else delete obj[ORDER];
    return obj;
  }

  function entriesOf(obj) { return orderedKeys(obj).map(function (k) { return [k, obj[k]]; }); }

  function renameKey(obj, oldKey, newKey) {
    if (oldKey === newKey || !hasOwn(obj, oldKey)) return obj;
    return rebuild(obj, entriesOf(obj).filter(function (e) { return e[0] !== newKey; })
      .map(function (e) { return e[0] === oldKey ? [newKey, e[1]] : e; }));
  }

  function insertKeyAfter(obj, afterKey, key, value) {
    var out = [], placed = false;
    entriesOf(obj).forEach(function (e) {
      if (e[0] === key) return;
      out.push(e);
      if (e[0] === afterKey) { out.push([key, value]); placed = true; }
    });
    if (!placed) out.push([key, value]);
    return rebuild(obj, out);
  }

  // Appends (or replaces) a key; new keys go to the end, like in the file.
  function setKey(obj, key, value) {
    if (hasOwn(obj, key) || !obj[ORDER]) { obj[key] = value; if (obj[ORDER] && obj[ORDER].indexOf(key) < 0) obj[ORDER].push(key); return obj; }
    obj[key] = value;
    obj[ORDER].push(key);
    return obj;
  }

  function clone(v) {
    if (Array.isArray(v)) return v.map(clone);
    if (isObj(v)) {
      var o = {}, keys = orderedKeys(v);
      for (var i = 0; i < keys.length; i++) o[keys[i]] = clone(v[keys[i]]);
      if (v[ORDER]) o[ORDER] = keys.slice();
      return o;
    }
    return v;
  }

  function utf8Length(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    return unescape(encodeURIComponent(s)).length;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // JSON: a strict parser that keeps key order, reports line and column, duplicate keys and a byte order mark
  // ---------------------------------------------------------------------------------------------------------------
  function lineCol(text, offset) {
    var line = 1, col = 1;
    for (var i = 0; i < offset && i < text.length; i++) {
      if (text.charCodeAt(i) === 10) { line++; col = 1; } else col++;
    }
    return { line: line, col: col };
  }

  function JsonError(key, params, offset) { this.key = key; this.params = params; this.offset = offset; }

  function parseJson(text) {
    var i = 0, n = text.length, bom = false, duplicates = [], lines = Object.create(null);
    if (text.charCodeAt(0) === 0xFEFF) { bom = true; i = 1; }

    function fail(key, params, at) { throw new JsonError(key, params, at === undefined ? i : at); }
    function ws() {
      while (i < n) {
        var c = text.charCodeAt(i);
        if (c === 32 || c === 9 || c === 10 || c === 13) i++;
        else if (c === 47 && (text[i + 1] === '/' || text[i + 1] === '*')) fail('json.comments');
        else break;
      }
    }
    function describe(ch) {
      if (ch === undefined) return T('json.endOfFile');
      if (ch === '\n' || ch === '\r') return T('json.lineBreak');
      return '"' + ch + '"';
    }
    function parseString() {
      var start = i;
      i++; // opening quote
      var out = '', from = i;
      while (true) {
        if (i >= n) fail('json.unclosedString', null, start);
        var c = text.charCodeAt(i);
        if (c === 34) { out += text.slice(from, i); i++; return out; }
        if (c === 92) {
          out += text.slice(from, i);
          var e = text[i + 1];
          if (e === '"' || e === '\\' || e === '/') { out += e; i += 2; }
          else if (e === 'n') { out += '\n'; i += 2; }
          else if (e === 't') { out += '\t'; i += 2; }
          else if (e === 'r') { out += '\r'; i += 2; }
          else if (e === 'b') { out += '\b'; i += 2; }
          else if (e === 'f') { out += '\f'; i += 2; }
          else if (e === 'u') {
            var hex = text.slice(i + 2, i + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('json.badUnicode');
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else fail('json.badEscape', { ch: e === undefined ? '' : e });
          from = i;
          continue;
        }
        if (c < 32) {
          if (c === 10 || c === 13) fail('json.newlineInString');
          fail('json.controlChar');
        }
        i++;
      }
    }
    function parseValue(path) {
      ws();
      if (i >= n) fail('json.endExpectingValue');
      var ch = text[i];
      if (ch === '{') return parseObject(path);
      if (ch === '[') return parseArray(path);
      if (ch === '"') return parseString();
      if (ch === '-' || (ch >= '0' && ch <= '9')) {
        var re = /-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/y;
        re.lastIndex = i;
        var m = re.exec(text);
        if (!m || m[0] === '-') fail('json.badNumber');
        i += m[0].length;
        if (i < n && /[0-9.eE]/.test(text[i])) fail('json.badNumber2');
        return Number(m[0]);
      }
      if (text.startsWith('true', i)) { i += 4; return true; }
      if (text.startsWith('false', i)) { i += 5; return false; }
      if (text.startsWith('null', i)) { i += 4; return null; }
      if (ch === "'") fail('json.singleQuotes');
      if (ch === '}' || ch === ']') fail('json.missingValueBefore', { what: describe(ch) });
      if (ch === ',') fail('json.missingValueComma');
      fail('json.unexpected', { what: describe(ch) });
    }
    function parseObject(path) {
      var obj = {}, keys = [], anyIndex = false, start = i;
      i++;
      ws();
      if (text[i] === '}') { i++; return obj; }
      while (true) {
        ws();
        if (text[i] !== '"') {
          if (text[i] === '}') fail('json.trailingCommaObject');
          if (i >= n) fail('json.unclosedObject', null, start);
          fail('json.expectedName', { what: describe(text[i]) });
        }
        var keyAt = i;
        var key = parseString();
        ws();
        if (text[i] !== ':') fail('json.expectedColon', { name: key, what: describe(text[i]) });
        i++;
        var childPath = path.concat([key]);
        lines[JSON.stringify(childPath)] = lineCol(text, keyAt).line;
        var value = parseValue(childPath);
        if (hasOwn(obj, key)) duplicates.push({ path: childPath, key: key, line: lineCol(text, keyAt).line });
        else keys.push(key);
        if (isIndexKey(key)) anyIndex = true;
        obj[key] = value;
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; break; }
        if (i >= n) fail('json.unclosedObject', null, start);
        if (text[i] === '"') fail('json.missingCommaFields');
        fail('json.expectedCommaObject', { what: describe(text[i]) });
      }
      if (anyIndex) obj[ORDER] = keys;
      return obj;
    }
    function parseArray(path) {
      var arr = [], start = i;
      i++;
      ws();
      if (text[i] === ']') { i++; return arr; }
      while (true) {
        var childPath = path.concat([arr.length]);
        ws();
        lines[JSON.stringify(childPath)] = lineCol(text, i).line;
        if (text[i] === ']') fail('json.trailingCommaList');
        arr.push(parseValue(childPath));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; break; }
        if (i >= n) fail('json.unclosedList', null, start);
        fail('json.expectedCommaList', { what: describe(text[i]) });
      }
      return arr;
    }

    try {
      ws();
      if (i >= n) fail('json.empty');
      var value = parseValue([]);
      ws();
      if (i < n) fail('json.trailingData', { what: describe(text[i]) });
      return { ok: true, value: value, bom: bom, duplicates: duplicates, lines: lines };
    } catch (err) {
      if (!(err instanceof JsonError)) throw err;
      var lc = lineCol(text, err.offset);
      var lineStart = text.lastIndexOf('\n', err.offset - 1) + 1;
      var lineEnd = text.indexOf('\n', err.offset);
      if (lineEnd < 0) lineEnd = n;
      return {
        ok: false,
        error: { key: err.key, params: err.params || {}, message: T(err.key, err.params), offset: err.offset, line: lc.line, col: lc.col,
                 lineText: text.slice(lineStart, lineEnd).replace(/\r$/, '') }
      };
    }
  }

  // Pretty printing like JSON.stringify(value, null, 2), but in the file's key order.
  function stringify(value, indent, level) {
    if (indent === undefined) indent = 2;
    level = level || 0;
    var pad = indent ? '\n' + ' '.repeat(indent * (level + 1)) : '';
    var end = indent ? '\n' + ' '.repeat(indent * level) : '';
    var sep = indent ? ': ' : ':';
    if (value === null || value === undefined) return 'null';
    if (typeof value === 'number') return isFinite(value) ? JSON.stringify(value) : 'null';
    if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) {
      if (!value.length) return '[]';
      return '[' + value.map(function (v) { return pad + stringify(v, indent, level + 1); }).join(',') + end + ']';
    }
    if (isObj(value)) {
      var keys = orderedKeys(value).filter(function (k) {
        var v = value[k];
        return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
      });
      if (!keys.length) return '{}';
      return '{' + keys.map(function (k) { return pad + JSON.stringify(k) + sep + stringify(value[k], indent, level + 1); }).join(',') + end + '}';
    }
    return 'null';
  }

  // The file the editor writes: 2-space indent, LF line breaks, a final line break.
  function serializePack(data) { return stringify(data, 2) + '\n'; }

  // What Parley.asi copies for the engine: the same text without spaces and line breaks outside the texts.
  function compactJson(text) {
    var out = '', i = 0, n = text.length, inStr = false;
    if (text.charCodeAt(0) === 0xFEFF) i = 1;
    for (; i < n; i++) {
      var c = text[i];
      if (inStr) {
        out += c;
        if (c === '\\') { out += text[i + 1] || ''; i++; }
        else if (c === '"') inStr = false;
      } else if (c === '"') { inStr = true; out += c; }
      else if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') out += c;
    }
    return out;
  }
  function compactSize(text) { return utf8Length(compactJson(text)); }
  var SIZE_LIMIT = 65536;

  // ---------------------------------------------------------------------------------------------------------------
  // Lua value semantics used by conditions and actions (main.lua: tonumber, tostring, %s, %w)
  // ---------------------------------------------------------------------------------------------------------------
  var LUA_SPACE = /[ \t\n\v\f\r]/g;           // Lua's %s (C locale)
  var LUA_TRIM = /^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g;

  function luaToNumber(v) {
    if (typeof v === 'number') return v;
    if (typeof v !== 'string') return null;
    var s = v.replace(LUA_TRIM, '');
    if (/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(s)) return parseFloat(s);
    var m = /^([+-]?)0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?(?:[pP]([+-]?[0-9]+))?$/.exec(s);
    if (m && (m[2] || m[3])) {
      var x = m[2] ? parseInt(m[2], 16) : 0;
      if (m[3]) for (var k = 0; k < m[3].length; k++) x += parseInt(m[3][k], 16) / Math.pow(16, k + 1);
      if (m[4]) x *= Math.pow(2, parseInt(m[4], 10));
      return m[1] === '-' ? -x : x;
    }
    return null;
  }

  // tostring() for the values a condition can meet. Whole numbers print as integers (Lua 5.3+ integers); other
  // numbers as %.14g.
  function luaToString(v) {
    if (typeof v === 'string') return v;
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return String(v);
      if (!isFinite(v)) return v > 0 ? 'inf' : v < 0 ? '-inf' : 'nan';
      return String(Number(v.toPrecision(14)));
    }
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (v === null || v === undefined) return 'nil';
    return 'table: 0x0';
  }

  // The engine's readers (main.lua: isVarName, parseCondition, parseAction). They use plain searches, because BSX
  // refuses some patterns on long texts; a text over 256 bytes, or a name over 128 characters, cannot be read.
  var COMPARISONS = ['=', '==', '!=', '>=', '<=', '>', '<'];
  var OP_CHARS = '!<>=';
  function isVarName(v) { return v.length > 0 && v.length <= 128 && /^[A-Za-z0-9_:.]+$/.test(v); }

  // -> {kind: 'flag', negate, name} | {kind: 'compare', name, op, value} | {kind: 'invalid', badOp?, op?}; text is the
  // condition without spaces.
  function parseCondition(cond) {
    var raw = luaToString(cond);
    if (utf8Length(raw) > 256) return { kind: 'invalid', text: raw, tooLong: true };
    var s = raw.replace(LUA_SPACE, '');
    if (s.charAt(0) === '!' && s.charAt(1) !== '=') {
      var v = s.slice(1);
      return isVarName(v) ? { kind: 'flag', negate: true, name: v, text: s } : { kind: 'invalid', text: s };
    }
    var at = -1, i;
    for (i = 0; i < s.length; i++) if (OP_CHARS.indexOf(s.charAt(i)) >= 0) { at = i; break; }
    if (at < 0) return isVarName(s) ? { kind: 'flag', negate: false, name: s, text: s } : { kind: 'invalid', text: s };
    var stop = at;
    while (stop + 1 < s.length && OP_CHARS.indexOf(s.charAt(stop + 1)) >= 0) stop++;
    var a = s.slice(0, at), op = s.slice(at, stop + 1), b = s.slice(stop + 1);
    if (!isVarName(a) || b === '') return { kind: 'invalid', text: s };
    if (COMPARISONS.indexOf(op) < 0) return { kind: 'invalid', text: s, badOp: true, op: op, name: a, value: b };
    return { kind: 'compare', name: a, op: op, value: b, text: s };
  }

  function parseAction(action) {
    var raw = luaToString(action);
    if (utf8Length(raw) > 256) return { kind: 'invalid', text: raw, tooLong: true };
    var s = raw.replace(LUA_SPACE, '');
    var eq = s.indexOf('=');
    if (eq < 0 || eq === s.length - 1) return { kind: 'invalid', text: s };
    var op = '=', name = s.slice(0, eq), last = name.slice(-1);
    if (last === '+' || last === '-') { op = last + '='; name = name.slice(0, -1); }
    if (!isVarName(name)) return { kind: 'invalid', text: s };
    return { kind: 'action', name: name, op: op, value: s.slice(eq + 1), text: s };
  }

  // Evaluates a condition (string, or list in which all must pass). read(name) returns a variable's value (0 when it
  // was never set). onInvalid(text) is called for a condition the engine cannot read (it counts as false).
  function evalCondition(cond, read, onInvalid) {
    if (cond === undefined || cond === null) return true;
    if (Array.isArray(cond)) {
      for (var i = 0; i < cond.length; i++) {
        if (cond[i] === null) break;                  // Lua's ipairs stops at nil
        if (!evalCondition(cond[i], read, onInvalid)) return false;
      }
      return true;
    }
    if (isObj(cond)) return true;                     // a non-list table: ipairs sees nothing
    var p = parseCondition(cond);
    if (p.kind === 'flag') {
      var v = read(p.name);
      var truthy = v !== 0 && v !== '' && v !== '0';
      return p.negate ? !truthy : truthy;
    }
    if (p.kind === 'invalid') { if (onInvalid) onInvalid(p.text); return false; }
    var val = read(p.name);
    var nv = luaToNumber(val), nb = luaToNumber(p.value);
    var equal = luaToString(val) === p.value || (nv !== null && nb !== null && nv === nb);
    if (p.op === '=' || p.op === '==') return equal;
    if (p.op === '!=') return !equal;
    if (nv === null || nb === null) return false;
    if (p.op === '>=') return nv >= nb;
    if (p.op === '<=') return nv <= nb;
    if (p.op === '>') return nv > nb;
    if (p.op === '<') return nv < nb;
    return false;
  }

  // Runs actions (one, or a list in order). write(name, value) stores a variable.
  function runActions(actions, read, write, onInvalid, onRun) {
    if (actions === undefined || actions === null) return;
    if (isObj(actions)) return;
    if (!Array.isArray(actions)) actions = [actions];
    for (var i = 0; i < actions.length; i++) {
      if (actions[i] === null) break;
      var a = parseAction(actions[i]);
      if (a.kind === 'invalid') { if (onInvalid) onInvalid(a.text); continue; }
      var value;
      if (a.op === '=') {
        var num = luaToNumber(a.value);
        value = num !== null ? num : a.value;
      } else {
        var current = luaToNumber(read(a.name));
        if (current === null) current = 0;
        var nn = luaToNumber(a.value);
        if (nn === null) nn = 0;
        value = a.op === '+=' ? current + nn : current - nn;
      }
      write(a.name, value);
      if (onRun) onRun(a, value);
    }
  }

  // parley.<pack>.<var> without "parley.": "var" of this pack, or "other_pack:var".
  function saveKey(pack, name) {
    if (name.indexOf(':') >= 0) return name.replace(/:/g, '.');
    return pack + '.' + name;
  }

  // Variables of a preview session: vars is a Map saveKey -> value; auto = {hour, hoursSince: {pack: n}}.
  function makeVariables(vars, auto) {
    vars = vars || new Map();
    auto = auto || {};
    return {
      vars: vars,
      auto: auto,
      read: function (pack, name) {
        if (name === '_hour') return auto.hour === undefined ? 12 : auto.hour;
        if (name === '_hours_since') {
          var hs = auto.hoursSince && auto.hoursSince[pack];
          return hs === undefined || hs === null ? 99999 : hs;
        }
        var key = saveKey(pack, name);
        return vars.has(key) ? vars.get(key) : 0;
      },
      write: function (pack, name, value) { vars.set(saveKey(pack, name), value); }
    };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Languages
  // ---------------------------------------------------------------------------------------------------------------
  var LANGUAGE_CODES = ['en', 'pt-BR', 'pt-PT', 'es', 'es-419', 'fr', 'de', 'it', 'pl', 'ru', 'tr', 'ja', 'ko',
                        'zh-CN', 'zh-TW', 'th', 'ar'];
  // main.lua: baseOf (the leading letters, lower case) and pick.
  function langBase(code) { var m = /^[A-Za-z]+/.exec(String(code)); return (m ? m[0] : String(code)).toLowerCase(); }
  function byteCompare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  // The code a language table uses for a language: the same code (case ignored), then the same base language ("pt"
  // and "pt-BR"), then "en", then the first code in alphabetical order; codes are tried in sorted (byte) order.
  function pickLanguageKey(table, lang) {
    if (!isObj(table)) return null;
    var keys = Object.keys(table).sort(byteCompare), i;
    if (!keys.length) return null;
    var want = String(lang === undefined || lang === null ? 'en' : lang).toLowerCase();
    for (i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === want) return keys[i];
    var base = langBase(want);
    for (i = 0; i < keys.length; i++) if (langBase(keys[i]) === base) return keys[i];
    for (i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === 'en') return keys[i];
    return keys[0];
  }
  function localize(value, lang) {
    if (!isObj(value)) return value;
    var k = pickLanguageKey(value, lang);
    return k === null ? undefined : value[k];
  }
  function isLanguageTable(v) { return isObj(v); }
  function alphaCompare(a, b) {
    var x = a.toLowerCase(), y = b.toLowerCase();
    if (x !== y) return x < y ? -1 : 1;
    return byteCompare(a, b);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Game tables (Appendix A and B, and main.lua)
  // ---------------------------------------------------------------------------------------------------------------
  var DIALOG_TYPE_NAMES = ['Hello', 'Hello_Guest', 'Hello_Affinity', 'Hello_Married', 'Thank', 'Light_Thank', 'Bump',
    'Bump_Angry', 'Dead', 'Glance', 'Glance_Weak', 'CheerUp', 'CheerUpEND', 'Blame', 'BindBack', 'Warning',
    'Light_Warning', 'BattleIng', 'BattleIng_Graymane', 'BattleStart', 'BattleStart_Graymane',
    'BattleIng_Reoccupation_Win', 'BattleIng_Reoccupation_Lose', 'Detect', 'Give', 'Friendly_Hello', 'Raining',
    'Surprise', 'SafeZone', 'SafeZone_Protect', 'Shop_Sell', 'Shop_Sequencer', 'Beggar', 'Guard', 'CatchedCriminal',
    'Reaction_Yes', 'Reaction_WillDo', 'Reaction_Wait', 'Reaction_Understood', 'Reaction_ISee', 'Reaction_No',
    'Reaction_Aware', 'Reaction_Warn', 'Reaction_Sorry', 'Reaction_Question_Situation', 'Reaction_Question_Person',
    'Reaction_Question_Object', 'Reaction_Prompt', 'Reaction_Give', 'Reaction_NoWorries', 'Reaction_AreYouOk',
    'Reaction_WhatARelief', 'Reaction_Soothing', 'Reaction_MiniGameLeave', 'Reaction_MiniGame_rockpapersci',
    'Reaction_MiniGame_etc', 'Reaction_etc', 'Reaction_DLC_Ocean', 'Reply_Accept', 'Reply_No', 'Reply_Wait', 'Waiting',
    'Reply_following', 'Dev', 'Ejecte', 'Expel', 'Reaction_Attack', 'Reaction_Hit', 'Reaction_Hit_Down',
    'Reaction_RunFast', 'Reaction_Parkour', 'Reaction_Drowning', 'Reaction_VacuumCleaner_Catch',
    'Reaction_Umbrella_Stt', 'Reaction_Umbrella_Ing', 'Reaction_Umbrella_End', 'Reaction_Skateboard_Stt',
    'Reaction_Skateboard_Ing', 'Reaction_Skateboard_End', 'PlayerCall', 'StopCall', 'FarCall', 'PlayerRequest',
    'RaceLosing', 'RaceWinning', 'ActionPoint_Once_Near', 'ActionPoint_Loop', 'MiniGame_Start', 'MiniGame_Idle',
    'MiniGame_Win', 'MiniGame_Lose', 'MiniGame_NoEntry', 'MiniGame_Win_Congrats', 'MiniGame_Horse_Race',
    'MiniGame_Seotda_Idle', 'MiniGame_Seotda_Shuffle', 'MiniGame_Seotda_Win', 'MiniGame_Seotda_Fake_Catch',
    'MiniGame_Seotda_Fake_Catch_Success', 'MiniGame_Seotda_Fake_Catch_Fail', 'Management_Waiting',
    'Management_Contentment', 'Management_Dissatisfaction', 'Management_Waiting_Pub', 'Management_Contentment_Pub',
    'Management_Dissatisfaction_Pub', 'Management_Worker_Waiting', 'Management_Worker_CheerUp',
    'Management_Worker_Contentment', 'Management_Worker_Hello', 'Management_Worker_Flattery', 'Social_ToiletGoing',
    'Social_ToiletIn', 'Social_Mirth', 'Social_Hungry', 'Social_Stuffed', 'Social_Thirst', 'Social_Quench',
    'Social_Sleepiness', 'Social_Alertness', 'VoyageDeparture', 'VoyageArrival', 'VoyageIng', 'VoyageTyphoon',
    'VoyageSighting', 'VoyageFishing', 'VoyageDeparture_Player', 'VoyageArrival_Player', 'VoyageIng_Player',
    'VoyageTyphoon_Player', 'VoyageSighting_Player', 'VoyageFishing_Player', 'Affinity_Character', 'Affinity_Faction',
    'Affinity_Node', 'Affinity_Animal', 'Affinity_Enemy', 'Affinity_Riding', 'Affinity_Discover', 'Affinity_Item',
    'Affinity_Collection', 'Affinity_Craftingrecipe', 'Affinity_Quest', 'Affinity_Visione_chip', 'Affinity_Max',
    'Affinity_High', 'Affinity_Mid', 'Affinity_Low', 'Affinity_Negative', 'MarryMe', 'MarryYou', 'Hug'];
  ['Lyseleah', 'Bari', 'Areciel', 'Elowen'].forEach(function (who) {
    ['TalkTopic', 'Success'].forEach(function (what) {
      ['I', 'II', 'III', 'IV', 'V'].forEach(function (r) { DIALOG_TYPE_NAMES.push('Love_' + what + '_' + who + '_' + r); });
    });
  });
  var DIALOG_TYPES = {};
  DIALOG_TYPE_NAMES.forEach(function (name, i) { DIALOG_TYPES[name] = i; });

  var AI_EVENTS = ['OnReactPartyHello', 'OnReaction_PCSalute', 'OnTalkTree_Start', 'OnThanksToTarget',
    'OnInteraction_Dialog_Start', 'OnInteraction_Dialog_End', 'OnDialogRequest_Success', 'OnQuestDialogStart',
    'OnAttractDialog_Start', 'OnAttractDialog_End', 'OnDialog_Cancel', 'OnFreeTalkedToNpc',
    'OnReceiveFreeTalkFromNpcStart', 'OnReceiveFreeTalkFromNpcEnd', 'OnDuelCrowdCheering', 'OnSequencer_StnadUp',
    'OnSequencer_ItemWait', 'OnSequencer_AiEnd', 'OnSequencer_AiEnd_IdleAction', 'OnSequencer_AiEnd_Wait',
    'OnSequencer_Wait', 'OnSequencer_Wait_NoReturn', 'OnSequencer_Crowd', 'OnSequencer_Wait_NearGround',
    'OnSequencer_CrowdLookAt', 'OnSequencer_Warning', 'OnSequencer_Nervous', 'OnSequencer_CheerUp',
    'OnSequencer_Wait_QuestDialog', 'OnSequencer_TargetWait', 'OnSequencer_TargetCrowd', 'OnSequencer_TargetTalk',
    'OnSequencer_TargetCall', 'OnSequencer_TargetWarning', 'OnSequencerRewardWait', 'OnSequencer_Begging',
    'OnExtraReaction_CrowdWait_Gathering', 'OnExtraReaction_Warning_Fixed', 'OnExtraReaction_CheerUp_Once',
    'OnExtraReaction_CheerUpEnd_Once', 'OnExtraReaction_CheerUpLightEnd_Once', 'OnExtraReaction_Thanks_Once_Fixed',
    'OnExtraReaction_CheerUp_Loop', 'OnExtraReaction_CheerUpEnd_Loop', 'OnExtraReaction_CheerUpLightEnd_Loop',
    'OnExtraReaction_Thanks_Loop_Fixed', 'OnExtraReaction_AllyCheerEnemyFear', 'OnExtraReaction_End_Disperse',
    'OnExtraReaction_End_CheerUp', 'OnExtraReaction_End_CheerUpEnd', 'OnExtraReaction_End_CheerUpLightEnd',
    'OnChangeReaction_Crowd_Loop', 'OnChangeReaction_CheerUp_Loop', 'OnChangeReaction_CheerUpLight_Loop',
    'OnChangeReaction_CheerUpEnd_Loop', 'OnChangeReaction_Thanks_Loop', 'OnChangeReaction_Warning_Loop',
    'OnSequencer_CheerUp_Loop', 'OnSequencer_CheerUpEnd_Loop', 'OnSequencer_CheerUpLightEnd_Loop',
    'OnSequencer_Thanks_Loop_Fixed', 'OnSequencerReactFear', 'OnSequencerReactFearContinue',
    'OnSequencer_ActionOnce_Angry', 'OnSequencer_ActionOnce_Thanks', 'OnSequencer_ActionOnce_Hello',
    'OnSequencer_ActionOnce_Blame', 'OnSequencerTargetNearEmotionAction', 'OnSequencerTargetNearAround'];
  var AI_EVENT_SET = {};
  AI_EVENTS.forEach(function (e) { AI_EVENT_SET[e] = true; });
  // Parley's own exit option when a pack sets no exit_text, in the game's text language (lib/tables.lua).
  var DEFAULT_GOODBYE = {
    en: 'Goodbye.', 'pt-BR': 'Até logo.', 'pt-PT': 'Adeus.', es: 'Adiós.', 'es-419': 'Adiós.',
    fr: 'Au revoir.', de: 'Auf Wiedersehen.', it: 'Arrivederci.', pl: 'Do widzenia.', ru: 'До свидания.',
    tr: 'Hoşça kal.', ja: 'さようなら。', ko: '안녕히 계세요.', 'zh-CN': '再见。', 'zh-TW': '再見。',
    ar: 'وداعًا.' };
  // The single option on every page of a node but the last, when a pack sets no continue_text (lib/tables.lua).
  var DEFAULT_CONTINUE = {
    en: '(Continue)', 'pt-BR': '(Continuar)', 'pt-PT': '(Continuar)', es: '(Continuar)', 'es-419': '(Continuar)',
    fr: '(Continuer)', de: '(Weiter)', it: '(Continua)', pl: '(Dalej)', ru: '(Далее)', tr: '(Devam)',
    ja: '（続ける）', ko: '(계속)', 'zh-CN': '（继续）', 'zh-TW': '（繼續）', ar: '(متابعة)' };

  // main.lua: pagesOf. A node's "text" as pages in a language: a list (each entry may be a language table; a language
  // table may hold the list), else a single page.
  function pageTexts(v, lang) {
    var t = localize(v, lang);
    if (!Array.isArray(t)) return [t === undefined || t === null ? '' : luaToString(t)];
    var n = t.indexOf(null) >= 0 ? t.indexOf(null) : t.length;   // ipairs stops at nil
    var out = [];
    for (var i = 0; i < n; i++) { var p = localize(t[i], lang); out.push(p === undefined || p === null ? '' : luaToString(p)); }
    if (!out.length) out.push('');
    return out;
  }
  // main.lua: pageItem. The entry of page i (1-based) of a value already picked for the language: a list gives one
  // entry per page, a single value belongs to the first page.
  function pageItem(v, i) {
    if (Array.isArray(v)) return v[i - 1];
    return i === 1 ? v : undefined;
  }
  // lib/check.lua: textWidth and LONG_PAGE. Roughly how wide a text is in the dialogue window, in Latin characters (a
  // character of three or four UTF-8 bytes counts as two); the window shows about LONG_PAGE (5 lines at 16:9).
  var LONG_PAGE = 350;
  function textWidth(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) { n += 2; i++; } else n += c >= 0x800 ? 2 : 1;
    }
    return n;
  }

  // The exit option's text for the check's notes: the pack's exit_text, else the default, in the interface language
  // (the closest guess at the game's language the editor has).
  function exitTextShown(data) {
    var I = typeof globalThis !== 'undefined' ? globalThis.ParleyI18n : null;
    var lang = I && I.language ? I.language() : 'en';
    var v = isObj(data) && luaTruthy(data.exit_text) ? data.exit_text : DEFAULT_GOODBYE;
    v = localize(v, lang);
    return typeof v === 'string' ? v : luaToString(v === undefined ? DEFAULT_GOODBYE.en : v);
  }
  var GESTURES = { wave: 'OnSequencer_ActionOnce_Hello', thank: 'OnSequencer_ActionOnce_Thanks',
                   angry: 'OnSequencer_ActionOnce_Angry', point: 'OnSequencer_ActionOnce_Blame',
                   talk: 'OnSequencer_TargetTalk', stop: 'OnSequencer_AiEnd' };

  // What the engine sends for a gesture value (main.lua: gesture). {kind: 'none'|'event'|'hash'|'unknown', event}
  function resolveGesture(g) {
    if (g === undefined || g === null || g === false) return { kind: 'none' };
    if (typeof g === 'number') return { kind: 'hash', event: String(g) };
    var name = luaToString(g);
    name = hasOwn(GESTURES, name) ? GESTURES[name] : name;
    if (luaToNumber(name) !== null) return { kind: 'hash', event: name };
    if (AI_EVENT_SET[name]) return { kind: 'event', event: name };
    if (AI_EVENT_SET['On' + name]) return { kind: 'event', event: 'On' + name };
    return { kind: 'unknown', event: name };
  }

  // A dialogue type for native_line or mouth: number or name (main.lua: speakNative, mouthTypes).
  function resolveDialogType(v) {
    if (typeof v === 'number') return { ok: true, number: Math.floor(v), known: DIALOG_TYPE_NAMES[Math.floor(v)] !== undefined && v >= 0 };
    var n = luaToNumber(luaToString(v));
    if (n !== null) return { ok: true, number: Math.floor(n), known: DIALOG_TYPE_NAMES[Math.floor(n)] !== undefined && n >= 0 };
    var s = luaToString(v);
    if (hasOwn(DIALOG_TYPES, s)) return { ok: true, number: DIALOG_TYPES[s], known: true, name: s };
    return { ok: false, name: s };
  }

  // main.lua: mouthTypes -> "auto", "-" (off) or "0,4"; unknown items are listed in .unknown.
  function mouthTypes(packData, node) {
    if ((node && node.mouth === false) || (packData && packData.mouth === false)) return { value: '-', unknown: [] };
    var m = luaTruthy(node && node.mouth) ? node.mouth : luaTruthy(packData && packData.mouth) ? packData.mouth : 'auto';
    if (m === 'auto') return { value: 'auto', unknown: [] };
    var items = [];
    if (Array.isArray(m)) items = m;
    else if (!isObj(m)) items = luaToString(m).match(/[^, \t\n\v\f\r]+/g) || [];
    var out = [], unknown = [];
    items.forEach(function (item) {
      if (item === null) return;
      var r = resolveDialogType(item);
      if (r.ok) out.push(String(r.number)); else unknown.push(luaToString(item));
    });
    return { value: out.length ? out.join(',') : 'auto', unknown: unknown };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Fields
  // ---------------------------------------------------------------------------------------------------------------
  var FIELDS = {
    pack: ['format', 'npcs', 'display_name', 'title', 'nodes', 'entry', 'topics', 'priority', 'ctrl_menu', 'prompt',
           'exit_text', 'continue_text', 'stance', 'volume', 'mouth', 'on_approach', 'after_combat'],
    node: ['text', 'voice', 'hub', 'volume', 'mouth', 'native_line', 'gesture', 'do', 'variants', 'options'],
    variant: ['if', 'text', 'voice', 'volume', 'mouth', 'native_line', 'gesture', 'do', 'options'],
    option: ['text', 'if', 'do', 'goto', 'end'],
    topic: ['text', 'if', 'do', 'goto', 'end', 'npcs'],
    entry: ['if', 'goto'],
    loose: ['if', 'voice', 'volume', 'mouth', 'do'],
    marker: ['topics']
  };

  // Optimal string alignment distance (Levenshtein plus swapped neighbours, so "gestrue" is 1 away from "gesture").
  function editDistance(a, b) {
    a = String(a); b = String(b);
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) {
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  // The engine's suggestion for an unknown field (lib/check.lua, checkFields): the known name with the smallest
  // Levenshtein distance to the lower-cased key, if under 3; names over 40 characters get none.
  function levenshtein(a, b) {
    if (a.length > 40 || b.length > 40) return 99;
    var prev = [], j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var cur = [i];
      for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function fieldSuggestion(key, known) {
    var best = null, bestD = 3, lk = String(key).toLowerCase();
    known.forEach(function (name) { var d = levenshtein(lk, name); if (d < bestD) { best = name; bestD = d; } });
    return best;
  }

  // The closest name in a list, if close enough to be a typo.
  function closest(word, candidates) {
    word = String(word);
    var lw = word.toLowerCase(), best = null, bestD = Infinity;
    for (var i = 0; i < candidates.length; i++) {
      var c = String(candidates[i]);
      if (c.toLowerCase() === lw) return c;
      var dist = editDistance(lw, c.toLowerCase());
      if (dist < bestD) { bestD = dist; best = c; }
    }
    var limit = word.length <= 3 ? 1 : word.length <= 6 ? 2 : 3;
    return bestD <= limit ? best : null;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Gotos and structure helpers
  // ---------------------------------------------------------------------------------------------------------------
  function isTopicsMarker(o) { return isObj(o) && o.topics === true; }
  function hasStart(data) { return isObj(data) && isObj(data.nodes) && hasOwn(data.nodes, 'start'); }
  function isAddon(data) { return isObj(data) && isObj(data.nodes) && !hasOwn(data.nodes, 'start'); }
  function firstHubNode(data) {
    if (!isObj(data) || !isObj(data.nodes)) return null;
    var keys = orderedKeys(data.nodes);
    for (var i = 0; i < keys.length; i++) if (isObj(data.nodes[keys[i]]) && data.nodes[keys[i]].hub === true) return keys[i];
    return null;
  }
  function optionEnds(o) { return !(luaTruthy(o.goto) && !luaTruthy(o.end)); }

  // Calls fn(holder, path, kind) for every object that can have a goto: node options, variant options, entry rules
  // and topics.
  function forEachGotoHolder(data, fn) {
    if (!isObj(data)) return;
    if (isObj(data.nodes)) {
      orderedKeys(data.nodes).forEach(function (name) {
        var node = data.nodes[name];
        if (!isObj(node)) return;
        if (Array.isArray(node.options)) node.options.forEach(function (o, i) {
          if (isObj(o) && !isTopicsMarker(o)) fn(o, ['nodes', name, 'options', i], 'option');
        });
        if (Array.isArray(node.variants)) node.variants.forEach(function (v, vi) {
          if (isObj(v) && Array.isArray(v.options)) v.options.forEach(function (o, i) {
            if (isObj(o) && !isTopicsMarker(o)) fn(o, ['nodes', name, 'variants', vi, 'options', i], 'option');
          });
        });
      });
    }
    if (Array.isArray(data.entry)) data.entry.forEach(function (r, i) { if (isObj(r)) fn(r, ['entry', i], 'entry'); });
    if (Array.isArray(data.topics)) data.topics.forEach(function (t, i) { if (isObj(t) && !isTopicsMarker(t)) fn(t, ['topics', i], 'topic'); });
  }

  function countReferences(data, nodeName, packName) {
    var n = 0;
    forEachGotoHolder(data, function (o) {
      if (o.goto === nodeName || (packName && o.goto === packName + ':' + nodeName)) n++;
    });
    return n;
  }

  // Renames a node and every goto that names it (also "<this pack>:<node>"). Returns the number of gotos changed.
  function renameNode(data, oldName, newName, packName) {
    if (!isObj(data) || !isObj(data.nodes) || !hasOwn(data.nodes, oldName) || oldName === newName) return 0;
    if (hasOwn(data.nodes, newName)) throw new Error('A node called "' + newName + '" already exists.');
    renameKey(data.nodes, oldName, newName);
    var n = 0;
    forEachGotoHolder(data, function (o) {
      if (o.goto === oldName) { o.goto = newName; n++; }
      else if (packName && o.goto === packName + ':' + oldName) { o.goto = packName + ':' + newName; n++; }
    });
    return n;
  }

  function uniqueNodeName(data, base) {
    base = base || 'node';
    var nodes = isObj(data) && isObj(data.nodes) ? data.nodes : {};
    if (!hasOwn(nodes, base)) return base;
    for (var i = 2; ; i++) if (!hasOwn(nodes, base + '_' + i)) return base + '_' + i;
  }

  function duplicateNode(data, name, newName) {
    newName = newName || uniqueNodeName(data, name + '_copy');
    insertKeyAfter(data.nodes, name, newName, clone(data.nodes[name]));
    return newName;
  }

  // Where a goto leads, for the graph and the checks.
  function classifyTarget(o, data, packName) {
    var g = o.goto;
    if (!luaTruthy(g)) return { kind: 'end' };
    var conflict = luaTruthy(o.end);
    var r;
    if (typeof g !== 'string') r = { kind: 'missing', name: luaToString(g) };
    else if (g === '@hub') r = { kind: 'hub' };
    else if (g === '@back') r = { kind: 'back' };
    else if (g.indexOf(':') >= 0) {
      var p = g.slice(0, g.indexOf(':')), nn = g.slice(g.indexOf(':') + 1);
      if (packName && p === packName) r = isObj(data.nodes) && hasOwn(data.nodes, nn) ? { kind: 'node', name: nn, self: true } : { kind: 'missing', name: g };
      else r = { kind: 'cross', pack: p, name: nn };
    } else if (isObj(data.nodes) && hasOwn(data.nodes, g)) r = { kind: 'node', name: g };
    else r = { kind: 'missing', name: g };
    if (conflict) { r.endsAnyway = true; }
    return r;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Check (the pack report)
  // ---------------------------------------------------------------------------------------------------------------
  // Texts for people go through the editor's translation table (i18n.js, window.ParleyI18n); without it (a bare
  // require in Node) the key and its values are returned, so nothing breaks.
  function T(key, params) {
    var I = typeof globalThis !== 'undefined' ? globalThis.ParleyI18n : null;
    if (I && I.t) return I.t(key, params);
    return key + (params ? ' ' + JSON.stringify(params) : '');
  }

  function describePath(path) {
    if (!path || !path.length) return T('path.pack');
    var out = [], i = 0;
    var head = path[0];
    if (head === 'nodes' && path.length > 1) { out.push(T('path.node', { name: path[1] })); i = 2; }
    else if (head === 'entry' && typeof path[1] === 'number') { out.push(T('path.entry', { n: path[1] + 1 })); i = 2; }
    else if (head === 'topics' && typeof path[1] === 'number') { out.push(T('path.topic', { n: path[1] + 1 })); i = 2; }
    else if (head === 'npcs' && typeof path[1] === 'number') { out.push(T('path.npcsItem', { n: path[1] + 1 })); i = 2; }
    else if (head === 'on_approach' || head === 'after_combat') { out.push(T('path.loose', { name: head })); i = 1; }
    else { out.push(T('path.pack')); }
    for (; i < path.length; i++) {
      var p = path[i];
      if (p === 'options' && typeof path[i + 1] === 'number') { out.push(T('path.option', { n: path[i + 1] + 1 })); i++; }
      else if (p === 'variants' && typeof path[i + 1] === 'number') { out.push(T('path.variant', { n: path[i + 1] + 1 })); i++; }
      else if (p === 'npcs' && typeof path[i + 1] === 'number') { out.push(T('path.npcsItem', { n: path[i + 1] + 1 })); i++; }
      else if (typeof p === 'number') out.push(T('path.item', { n: p + 1 }));
      else out.push(p);
    }
    return out.join(' › ');
  }

  function typeName(v) {
    if (v === null) return T('type.null');
    if (Array.isArray(v)) return T('type.list');
    if (typeof v === 'object') return T('type.object');
    if (typeof v === 'string') return v === '' ? T('type.empty') : T('type.text');
    if (typeof v === 'number') return T('type.number');
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return typeof v;
  }

  // NPCs of the game's list (npcs.js, [internal name, English in-game name]) whose names contain the query:
  // exact names first, then names that start with it, then the rest; in-game names before internal names.
  function searchNpcs(list, query, limit) {
    var q = String(query || '').trim().toLowerCase();
    if (!q || !Array.isArray(list)) return { results: [], total: 0 };
    var scored = [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!Array.isArray(e) || typeof e[0] !== 'string') continue;
      var internal = e[0].toLowerCase(), name = String(e[1] || '').toLowerCase();
      var score = -1;
      if (name === q || internal === q) score = 0;
      else if (name.indexOf(q) === 0) score = 1;
      else if (internal.indexOf(q) === 0) score = 2;
      else if ((' ' + name).indexOf(' ' + q) >= 0) score = 3;
      else if (name.indexOf(q) >= 0) score = 4;
      else if (('_' + internal).indexOf('_' + q) >= 0) score = 5;
      else if (internal.indexOf(q) >= 0) score = 6;
      if (score >= 0) scored.push([score, e]);
    }
    scored.sort(function (a, b) {
      return a[0] - b[0] || byteCompare(String(a[1][1]), String(b[1][1])) || byteCompare(a[1][0], b[1][0]);
    });
    return { results: scored.slice(0, limit || 30).map(function (s) { return s[1]; }), total: scored.length };
  }

  // The closest internal name of the game's list (a Map or Set), if close enough to be a typo.
  function closestNpc(name, known) {
    var best = null, bestD = Infinity, lw = name.toLowerCase();
    var limit = name.length <= 6 ? 1 : name.length <= 12 ? 2 : 3;
    known.forEach(function (label, k) {
      if (bestD === 0 || Math.abs(k.length - name.length) > limit) return;
      var d = editDistance(lw, k.toLowerCase());
      if (d < bestD) { bestD = d; best = k; }
    });
    return bestD <= limit ? best : null;
  }

  // opts: { packName, otherPacks: [{name, data}], knownNpcs: Map internal name -> in-game name (the game's list) }.
  // input: { text } (a file's text) or { data, text? }. Each issue: {severity, path, where, code, key, params, message}.
  function checkPack(input, opts) {
    opts = opts || {};
    var packName = opts.packName || 'my_pack';
    var others = (opts.otherPacks || []).filter(function (p) { return p && p.name !== packName && isObj(p.data); });
    var issues = [];
    function add(severity, path, key, params, extra) {
      var it = { severity: severity, path: path || [], where: describePath(path || []), key: key, params: params || {}, message: T(key, params) };
      if (extra) for (var k in extra) it[k] = extra[k];
      issues.push(it);
      return it;
    }
    var warn = add.bind(null, 'warning'), error = add.bind(null, 'error'), note = add.bind(null, 'note');
    function also(it, key, params) { it.message += ' ' + T(key, params); return it; }
    var result = { issues: issues, summary: null, data: null };

    var data = input.data, text = input.text;
    if (data === undefined) {
      var parsed = parseJson(text || '');
      if (!parsed.ok) {
        error([], 'chk.json', { msg: parsed.error.message }, { line: parsed.error.line, col: parsed.error.col, code: 'json' });
        return finish();
      }
      data = parsed.value;
      if (parsed.bom) warn([], 'chk.bom', null, { code: 'bom' });
      parsed.duplicates.forEach(function (d) {
        warn(d.path, 'chk.duplicate', { field: d.key, line: d.line }, { code: 'duplicate', line: d.line });
      });
    }
    if (text === undefined) text = serializePack(data);
    result.data = data;

    if (!isObj(data)) { error([], 'chk.root', { type: typeName(data) }, { code: 'root' }); return finish(); }

    // ---- npcs and nodes (errors that keep the pack from loading)
    var npcs = [];
    if (!hasOwn(data, 'npcs')) error(['npcs'], 'chk.npcsMissing', null, { code: 'npcs' });
    else if (!Array.isArray(data.npcs)) error(['npcs'], 'chk.npcsNotList', { type: typeName(data.npcs) }, { code: 'npcs' });
    else {
      // Like the engine: a list is required (error); an entry that is not a name is skipped (warning).
      var seenNpc = {};
      var known = opts.knownNpcs && typeof opts.knownNpcs.has === 'function' ? opts.knownNpcs : null;
      data.npcs.forEach(function (v, i) {
        if (typeof v !== 'string' || v === '') warn(['npcs', i], 'chk.npcsItem', { n: i + 1, type: typeName(v) }, { code: 'npcs-item' });
        else {
          if (seenNpc[v]) warn(['npcs', i], 'chk.npcDup', { name: v }, { code: 'npc-dup' });
          else if (known && !known.has(v)) {
            var near = closestNpc(v, known);
            if (near) note(['npcs', i], 'chk.npcUnknownSuggest', { name: v, suggestion: near, label: known.get ? known.get(near) : near }, { code: 'npc-unknown', suggestion: near });
            else note(['npcs', i], 'chk.npcUnknown', { name: v }, { code: 'npc-unknown' });
          }
          seenNpc[v] = true;
          npcs.push(v);
        }
      });
      if (!data.npcs.length) warn(['npcs'], 'chk.npcsEmpty', null, { code: 'npcs-empty' });
    }
    var nodesOk = true;
    if (!hasOwn(data, 'nodes')) { error(['nodes'], 'chk.nodesMissing', null, { code: 'nodes' }); nodesOk = false; }
    else if (!isObj(data.nodes)) { error(['nodes'], 'chk.nodesNotObject', { type: typeName(data.nodes) }, { code: 'nodes' }); nodesOk = false; }
    var nodes = nodesOk ? data.nodes : {};
    var nodeNames = orderedKeys(nodes);
    nodeNames.forEach(function (name) {
      if (!isObj(nodes[name])) warn(['nodes', name], 'chk.nodeType', { name: name, type: typeName(nodes[name]) }, { code: 'node-type' });
    });
    if (nodesOk && !nodeNames.length) warn(['nodes'], 'chk.nodesEmpty', null, { code: 'nodes-empty' });

    var addon = nodesOk && !isObj(nodes.start);
    var hubName = firstHubNode(data);
    // Nodes that can be the hub (the engine: every node marked "hub", or, if none is, the node the pack's own entry
    // rules or "start" open with).
    var hubCandidates = {};
    if (hubName !== null) nodeNames.forEach(function (n) { if (isObj(nodes[n]) && nodes[n].hub === true) hubCandidates[n] = true; });
    else {
      hubCandidates.start = true;
      if (Array.isArray(data.entry)) data.entry.forEach(function (r) { if (isObj(r) && typeof r.goto === 'string') hubCandidates[r.goto] = true; });
    }

    // ---- helpers
    function unknownFields(obj, kind, path) {
      var known = FIELDS[kind];
      orderedKeys(obj).forEach(function (k) {
        if (known.indexOf(k) >= 0) return;
        if (kind === 'pack' && k === 'name') { warn(path.concat([k]), 'chk.nameField', null, { code: 'unknown-field', field: k }); return; }
        var suggestion = fieldSuggestion(k, known);
        var elsewhere = null;
        if (!suggestion) {
          for (var other in FIELDS) if (other !== kind && FIELDS[other].indexOf(k) >= 0 && other !== 'marker') { elsewhere = other; break; }
        }
        var it = warn(path.concat([k]), 'chk.unknownField.' + kind, { field: k }, { code: 'unknown-field', field: k, suggestion: suggestion || undefined });
        if (suggestion) also(it, 'chk.didYouMean', { name: suggestion });
        else if (elsewhere) also(it, 'chk.belongsTo.' + elsewhere);
      });
    }

    function checkTextValue(v, path, what, allowList) {
      if (v === undefined) return;
      if (typeof v === 'string' || typeof v === 'number') return;
      if (allowList && Array.isArray(v) && v.every(function (x) { return typeof x === 'string'; })) return;
      if (isObj(v)) {
        var keys = orderedKeys(v);
        if (!keys.length) { warn(path, 'chk.langEmpty', { what: what }, { code: 'lang-empty' }); return; }
        keys.forEach(function (k) {
          var x = v[k];
          if (!k.trim()) warn(path.concat([k]), 'chk.langCode', { what: what }, { code: 'lang-code' });
          if (typeof x === 'string') return;
          if (allowList && Array.isArray(x) && x.every(function (y) { return typeof y === 'string'; })) return;
          warn(path.concat([k]), 'chk.langValue', { what: what, code: k, type: typeName(x) }, { code: 'text-type' });
        });
        return;
      }
      warn(path, 'chk.textType', { what: what, type: typeName(v) }, { code: 'text-type' });
    }

    // lib/check.lua: checkPages. A node's "text": a text, a language table, or pages (a list of texts or language
    // tables; a language table may hold a list). Returns the number of pages (the most of any language).
    function checkPagesValue(v, path, what) {
      function one(s, p) {
        if (typeof s === 'string' && textWidth(s) > LONG_PAGE) warn(p, 'chk.textLong', { what: what, n: textWidth(s), max: LONG_PAGE }, { code: 'text-long' });
      }
      function list(t, p) {
        if (!t.length) warn(p, 'chk.pagesEmpty', { what: what }, { code: 'pages-empty' });
        var n = t.indexOf(null) >= 0 ? t.indexOf(null) : t.length;
        for (var i = 0; i < n; i++) {
          var x = t[i], pp = p.concat([i]);
          if (isObj(x)) {
            checkTextValue(x, pp, what);
            orderedKeys(x).forEach(function (k) { one(x[k], pp.concat([k])); });
          } else if (typeof x !== 'string' && typeof x !== 'number') {
            warn(pp, 'chk.pageType', { what: what, n: i + 1, type: typeName(x) }, { code: 'text-type' });
          } else one(x, pp);
        }
        return Math.max(n, 1);
      }
      if (Array.isArray(v)) return list(v, path);
      if (isObj(v)) {
        var most = 1, keys = orderedKeys(v);
        if (!keys.length) { warn(path, 'chk.langEmpty', { what: what }, { code: 'lang-empty' }); return 1; }
        keys.forEach(function (k) {
          var x = v[k];
          if (!k.trim()) warn(path.concat([k]), 'chk.langCode', { what: what }, { code: 'lang-code' });
          if (Array.isArray(x)) most = Math.max(most, list(x, path.concat([k])));
          else if (typeof x !== 'string') warn(path.concat([k]), 'chk.langValue', { what: what, code: k, type: typeName(x) }, { code: 'text-type' });
          else one(x, path.concat([k]));
        });
        return most;
      }
      checkTextValue(v, path, what);
      one(v, path);
      return 1;
    }

    // lib/check.lua: checkPerPage. A list in "voice" or "gesture" with more entries than the node has pages.
    function checkPerPageCount(list, pages, field, path) {
      if (list.length > pages) warn(path, 'chk.pagesExtra', { field: field, n: list.length, pages: pages }, { code: 'pages-extra' });
    }

    // pages: the node's number of pages (a node or variant), so "voice" may be a list; undefined elsewhere.
    function checkVoice(v, path, pages) {
      if (v === undefined) return;
      var files = [];
      function fromList(t, p) {
        checkPerPageCount(t, pages, 'voice', p);
        t.forEach(function (x, i) {
          if (x === '' || x === false || x === null) return;
          if (typeof x === 'string') files.push([x, p.concat([i])]);
          else if (isObj(x)) orderedKeys(x).forEach(function (k) {
            if (typeof x[k] === 'string') files.push([x[k], p.concat([i, k])]);
            else warn(p.concat([i, k]), 'chk.voiceLangValue', { code: k, type: typeName(x[k]) }, { code: 'voice-type' });
          });
          else warn(p.concat([i]), 'chk.voiceType', { type: typeName(x) }, { code: 'voice-type' });
        });
      }
      if (typeof v === 'string') files.push([v, path]);
      else if (pages !== undefined && Array.isArray(v)) fromList(v, path);
      else if (isObj(v)) {
        var keys = orderedKeys(v);
        if (!keys.length) warn(path, 'chk.voiceLangEmpty', null, { code: 'lang-empty' });
        keys.forEach(function (k) {
          if (typeof v[k] === 'string') files.push([v[k], path.concat([k])]);
          else if (pages !== undefined && Array.isArray(v[k])) fromList(v[k], path.concat([k]));
          else warn(path.concat([k]), 'chk.voiceLangValue', { code: k, type: typeName(v[k]) }, { code: 'voice-type' });
        });
      } else { warn(path, 'chk.voiceType', { type: typeName(v) }, { code: 'voice-type' }); return; }
      files.forEach(function (f) {
        var file = f[0];
        if (file === '') return;
        if (!/\.wav$/i.test(file)) warn(f[1], 'chk.voiceExt', { file: file }, { code: 'voice-ext' });
        if (/^([a-zA-Z]:|[\\/])/.test(file)) warn(f[1], 'chk.voiceAbs', { file: file }, { code: 'voice-path' });
        else if (file.indexOf('..') >= 0) warn(f[1], 'chk.voiceDots', { file: file }, { code: 'voice-path' });
      });
    }

    function checkVolume(v, path) {
      if (v === undefined) return;
      var n = luaToNumber(v);
      if (n === null || typeof v === 'boolean') warn(path, 'chk.volumeType', { type: typeName(v) }, { code: 'volume' });
      else if (n < 0) warn(path, 'chk.volumeNegative', null, { code: 'volume' });
      else if (typeof v === 'string') note(path, 'chk.volumeText', { n: n }, { code: 'volume' });
    }

    function suggestType(it, name) {
      var s = closest(name, DIALOG_TYPE_NAMES);
      return s ? also(it, 'chk.didYouMean', { name: s }) : also(it, 'chk.seeAppendixA');
    }

    function checkMouth(v, path) {
      if (v === undefined || v === false || v === 'auto') return;
      if (v === true || v === null || isObj(v)) { warn(path, 'chk.mouthType', { type: typeName(v) }, { code: 'mouth' }); return; }
      var items = Array.isArray(v) ? v : (luaToString(v).match(/[^, \t\n\v\f\r]+/g) || []);
      if (!items.length) { note(path, 'chk.mouthEmpty', null, { code: 'mouth' }); return; }
      items.forEach(function (item, i) {
        var r = resolveDialogType(item);
        var p = Array.isArray(v) ? path.concat([i]) : path;
        if (!r.ok) suggestType(warn(p, 'chk.mouthUnknown', { name: luaToString(item) }, { code: 'dialog-type' }), r.name);
        else if (!r.known) warn(p, 'chk.typeNumber', { n: r.number, max: DIALOG_TYPE_NAMES.length - 1 }, { code: 'dialog-type' });
      });
    }

    function checkNativeLine(v, path) {
      if (v === undefined || v === false) return;
      if (v === true || v === null || typeof v === 'object') { warn(path, 'chk.nativeType', { type: typeName(v) }, { code: 'dialog-type' }); return; }
      var r = resolveDialogType(v);
      if (!r.ok) suggestType(warn(path, 'chk.nativeUnknown', { name: r.name }, { code: 'dialog-type' }), r.name);
      else if (!r.known) warn(path, 'chk.typeNumber', { n: r.number, max: DIALOG_TYPE_NAMES.length - 1 }, { code: 'dialog-type' });
    }

    function checkGesture(v, path, field) {
      if (v === undefined || v === false) return;
      if (v === null || v === true || typeof v === 'object') { warn(path, 'chk.gestureType', { field: field, type: typeName(v) }, { code: 'gesture' }); return; }
      var r = resolveGesture(v);
      if (r.kind === 'unknown') {
        var s = closest(luaToString(v), Object.keys(GESTURES).concat(AI_EVENTS, AI_EVENTS.map(function (e) { return e.slice(2); })));
        var it = warn(path, 'chk.gestureUnknown', { name: luaToString(v) }, { code: 'gesture' });
        if (s) also(it, 'chk.didYouMean', { name: s }); else also(it, 'chk.gestureUse');
      }
    }

    function checkVarName(name, path, writing) {
      if (name.charAt(0) !== '_' && name.indexOf(':_') < 0) return;
      if (writing) warn(path, 'chk.reservedWrite', { name: name }, { code: 'reserved-var' });
      else if (['_hour', '_hours_since', '_talks'].indexOf(name) < 0) warn(path, 'chk.reservedRead', { name: name }, { code: 'reserved-var' });
    }

    function checkConditionValue(cond, path) {
      if (cond === undefined) return;
      if (cond === null) { warn(path, 'chk.ifNull', null, { code: 'condition' }); return; }
      if (isObj(cond)) { warn(path, 'chk.ifObject', null, { code: 'condition' }); return; }
      if (Array.isArray(cond)) {
        if (!cond.length) note(path, 'chk.ifEmptyList', null, { code: 'condition' });
        cond.forEach(function (c, i) {
          if (Array.isArray(c)) note(path.concat([i]), 'chk.ifNested', null, { code: 'condition' });
          checkConditionValue(c, path.concat([i]));
        });
        return;
      }
      if (typeof cond !== 'string') warn(path, 'chk.condType', { type: typeName(cond) }, { code: 'condition' });
      var p = parseCondition(cond);
      var raw = luaToString(cond);
      if (p.kind === 'invalid' && p.badOp) { warn(path, 'chk.condOp', { cond: raw, op: p.op }, { code: 'condition' }); return; }
      if (p.kind === 'invalid') { warn(path, 'chk.condInvalid', { cond: raw }, { code: 'condition' }); return; }
      if (p.kind === 'compare' && ['>=', '<=', '>', '<'].indexOf(p.op) >= 0 && luaToNumber(p.value) === null) {
        warn(path, 'chk.condNotNumber', { cond: raw, value: p.value }, { code: 'condition' });
      }
      if (/[ \t\n\v\f\r]/.test(raw.trim())) note(path, 'chk.condSpaces', { raw: raw, text: p.text }, { code: 'spaces' });
      checkVarName(p.name, path, false);
    }

    function checkActionsValue(acts, path) {
      if (acts === undefined) return;
      if (acts === null) { warn(path, 'chk.doNull', null, { code: 'action' }); return; }
      if (isObj(acts)) { warn(path, 'chk.doObject', null, { code: 'action' }); return; }
      var list = Array.isArray(acts) ? acts : [acts];
      list.forEach(function (a, i) {
        var p = Array.isArray(acts) ? path.concat([i]) : path;
        if (a === null || typeof a === 'object') { warn(p, 'chk.actionType', { type: typeName(a) }, { code: 'action' }); return; }
        var r = parseAction(a), raw = luaToString(a);
        if (r.kind === 'invalid') { warn(p, 'chk.actionInvalid', { action: raw }, { code: 'action' }); return; }
        if (r.op === '=' && r.value.charAt(0) === '=') warn(p, 'chk.actionDoubleEq', { action: raw, name: r.name, value: r.value, fixed: r.value.slice(1) }, { code: 'action' });
        else if (r.op !== '=' && luaToNumber(r.value) === null) warn(p, 'chk.actionNotNumber', { action: raw, value: r.value }, { code: 'action' });
        if (/[ \t\n\v\f\r]/.test(raw.trim())) note(p, 'chk.actionSpaces', { raw: raw, text: r.text }, { code: 'spaces' });
        checkVarName(r.name, p, true);
      });
    }

    var crossNoted = {};
    function checkTarget(o, path, ctx) {
      var g = o.goto;
      var hasGoto = hasOwn(o, 'goto');
      if (hasOwn(o, 'end') && typeof o.end !== 'boolean') warn(path.concat(['end']), 'chk.endType', { type: typeName(o.end) }, { code: 'end' });
      if (hasGoto && g !== null && luaTruthy(o.end)) warn(path, 'chk.gotoEnd', null, { code: 'goto-end' });
      if (!hasGoto || g === null || (g === false && ctx !== 'entry')) {
        if (g === false) warn(path.concat(['goto']), 'chk.gotoFalse', null, { code: 'goto-type' });
        if (ctx === 'entry' && !luaTruthy(g)) {
          if (nodesOk && !isObj(nodes.start)) warn(path, 'chk.entryNoStart', null, { code: 'goto-missing' });
        }
        return;
      }
      var gp = path.concat(['goto']);
      if (typeof g !== 'string') { warn(gp, 'chk.gotoType', { type: typeName(g) }, { code: 'goto-type' }); return; }
      if (g === '') { warn(gp, 'chk.gotoEmpty', null, { code: 'goto-missing' }); return; }
      if (g === '@hub' || g === '@back') {
        if (ctx === 'entry') warn(gp, 'chk.gotoSpecialEntry', { target: g }, { code: 'goto-special' });
        return;
      }
      if (g.charAt(0) === '@') { warn(gp, 'chk.gotoNotSpecial', { target: g }, { code: 'goto-special', suggestion: closest(g, ['@hub', '@back']) || undefined }); return; }
      if (g.indexOf(':') >= 0) {
        var p = g.slice(0, g.indexOf(':')), n = g.slice(g.indexOf(':') + 1);
        if (p === packName) {
          if (!hasOwn(nodes, n)) warn(gp, 'chk.gotoSelfMissing', { target: g, node: n }, { code: 'goto-missing' });
          return;
        }
        var other = null;
        others.forEach(function (op) { if (op.name === p) other = op; });
        if (other) {
          if (!isObj(other.data.nodes) || !hasOwn(other.data.nodes, n)) warn(gp, 'chk.gotoPackMissing', { target: g, pack: p, node: n }, { code: 'goto-missing' });
        } else if (!crossNoted[p]) {
          crossNoted[p] = true;
          note(gp, 'chk.gotoCross', { target: g, pack: p }, { code: 'goto-cross' });
        }
        return;
      }
      if (!hasOwn(nodes, g)) {
        var s = closest(g, nodeNames);
        var it = warn(gp, 'chk.gotoMissing', { target: g }, { code: 'goto-missing', suggestion: s || undefined });
        if (s) also(it, 'chk.didYouMean', { name: s });
      }
    }

    function checkOptionList(list, path, nodeName) {
      if (list === undefined) return;
      if (!Array.isArray(list)) { warn(path, 'chk.optionsType', { type: typeName(list) }, { code: 'options-type' }); return; }
      var markers = 0;
      list.forEach(function (o, i) {
        var p = path.concat([i]);
        if (!isObj(o)) { warn(p, 'chk.optionType', { n: i + 1, type: typeName(o) }, { code: 'option-type' }); return; }
        if (isTopicsMarker(o)) {
          markers++;
          unknownFields(o, 'marker', p);
          if (markers > 1) warn(p, 'chk.markerSecond', null, { code: 'marker' });
          else if (addon) note(p, 'chk.markerAddon', null, { code: 'marker' });
          else if (!hubCandidates[nodeName]) warn(p, hubName ? 'chk.markerNotHub' : 'chk.markerNotHubDefault', { node: nodeName }, { code: 'marker' });
          return;
        }
        unknownFields(o, 'option', p);
        if (!hasOwn(o, 'text')) warn(p, 'chk.optionNoText', null, { code: 'option-text' });
        else checkTextValue(o.text, p.concat(['text']), T('what.optionText'));
        checkConditionValue(o['if'], p.concat(['if']));
        checkActionsValue(o['do'], p.concat(['do']));
        checkTarget(o, p, 'option');
      });
    }

    function checkLineFields(obj, path, isNode) {
      var pages = checkPagesValue(obj.text, path.concat(['text']), T(isNode ? 'what.nodeText' : 'what.variantText'));
      checkVoice(obj.voice, path.concat(['voice']), pages);
      checkVolume(obj.volume, path.concat(['volume']));
      checkMouth(obj.mouth, path.concat(['mouth']));
      checkNativeLine(obj.native_line, path.concat(['native_line']));
      if (obj.native_line !== undefined && obj.native_line !== false && luaTruthy(obj.voice))
        note(path.concat(['native_line']), 'chk.nativeWithVoice', null, { code: 'native-voice' });
      if (Array.isArray(obj.gesture)) {
        checkPerPageCount(obj.gesture, pages, 'gesture', path.concat(['gesture']));
        obj.gesture.forEach(function (g, i) { if (g !== '') checkGesture(g, path.concat(['gesture', i]), 'gesture'); });
      } else checkGesture(obj.gesture, path.concat(['gesture']), 'gesture');
      checkActionsValue(obj['do'], path.concat(['do']));
    }

    // ---- pack fields
    unknownFields(data, 'pack', []);
    if (hasOwn(data, 'format') && data.format !== 1) warn(['format'], 'chk.format', { value: JSON.stringify(data.format) }, { code: 'format' });
    checkTextValue(data.display_name, ['display_name'], '"display_name"');
    checkTextValue(data.title, ['title'], '"title"', true);
    checkTextValue(data.exit_text, ['exit_text'], '"exit_text"');
    checkTextValue(data.continue_text, ['continue_text'], '"continue_text"');
    if (hasOwn(data, 'prompt') && typeof data.prompt !== 'boolean') checkTextValue(data.prompt, ['prompt'], '"prompt"');
    if (hasOwn(data, 'priority') && luaToNumber(data.priority) === null) warn(['priority'], 'chk.priorityType', { type: typeName(data.priority) }, { code: 'priority' });
    if (hasOwn(data, 'ctrl_menu') && typeof data.ctrl_menu !== 'boolean') warn(['ctrl_menu'], 'chk.ctrlMenuType', { type: typeName(data.ctrl_menu) }, { code: 'ctrl_menu' });
    if (data.ctrl_menu === false && data.prompt === false && !addon) warn(['prompt'], 'chk.noWayIn', null, { code: 'no-way-in' });
    if (hasOwn(data, 'stance')) checkGesture(data.stance, ['stance'], 'stance');
    checkVolume(data.volume, ['volume']);
    checkMouth(data.mouth, ['mouth']);
    if (!addon && nodesOk && !hasOwn(data, 'display_name')) note(['display_name'], 'chk.noDisplayName', null, { code: 'display_name' });

    ['on_approach', 'after_combat'].forEach(function (k) {
      if (!hasOwn(data, k)) return;
      var line = data[k];
      if (!isObj(line)) { warn([k], 'chk.looseType', { field: k, type: typeName(line) }, { code: 'loose' }); return; }
      unknownFields(line, 'loose', [k]);
      checkConditionValue(line['if'], [k, 'if']);
      checkVoice(line.voice, [k, 'voice']);
      checkVolume(line.volume, [k, 'volume']);
      checkMouth(line.mouth, [k, 'mouth']);
      checkActionsValue(line['do'], [k, 'do']);
      if (!luaTruthy(line.voice)) note([k], 'chk.looseNoVoice', { field: k }, { code: 'loose' });
    });

    // ---- entry rules
    if (hasOwn(data, 'entry')) {
      if (!Array.isArray(data.entry)) warn(['entry'], 'chk.entryType', { type: typeName(data.entry) }, { code: 'entry-type' });
      else data.entry.forEach(function (r, i) {
        var p = ['entry', i];
        if (!isObj(r)) { warn(p, 'chk.entryRuleType', { n: i + 1, type: typeName(r) }, { code: 'entry-type' }); return; }
        unknownFields(r, 'entry', p);
        checkConditionValue(r['if'], p.concat(['if']));
        if (addon && !hasOwn(r, 'if')) warn(p, 'chk.entryNoIf', null, { code: 'entry-no-if' });
        checkTarget(r, p, 'entry');
      });
    }

    // ---- topics
    var topicCount = 0;
    if (hasOwn(data, 'topics')) {
      if (!Array.isArray(data.topics)) warn(['topics'], 'chk.topicsType', { type: typeName(data.topics) }, { code: 'topics-type' });
      else data.topics.forEach(function (t, i) {
        var p = ['topics', i];
        if (!isObj(t)) { warn(p, 'chk.topicType', { n: i + 1, type: typeName(t) }, { code: 'topic-type' }); return; }
        if (isTopicsMarker(t)) { warn(p, 'chk.markerInTopics', null, { code: 'marker' }); return; }
        topicCount++;
        unknownFields(t, 'topic', p);
        if (!hasOwn(t, 'text')) warn(p, 'chk.topicNoText', null, { code: 'option-text' });
        else checkTextValue(t.text, p.concat(['text']), T('what.topicText'));
        checkConditionValue(t['if'], p.concat(['if']));
        checkActionsValue(t['do'], p.concat(['do']));
        checkTarget(t, p, 'topic');
        if (hasOwn(t, 'npcs')) {
          if (!Array.isArray(t.npcs)) warn(p.concat(['npcs']), 'chk.topicNpcsType', { type: typeName(t.npcs) }, { code: 'topic-npcs' });
          else t.npcs.forEach(function (n, j) {
            if (typeof n !== 'string') warn(p.concat(['npcs', j]), 'chk.topicNpcText', null, { code: 'topic-npcs' });
            else if (npcs.indexOf(n) < 0) warn(p.concat(['npcs', j]), 'chk.topicNpcNotInPack', { name: n }, { code: 'topic-npcs' });
          });
        }
      });
    }
    if (addon && topicCount === 0) {
      var hasEntry = Array.isArray(data.entry) && data.entry.length > 0;
      if (hasEntry) note(['topics'], 'chk.addonEntryOnly', null, { code: 'addon-no-topics' });
      else warn(['topics'], 'chk.addonNothing', null, { code: 'addon-no-topics' });
    }

    // ---- nodes
    nodeNames.forEach(function (name) {
      var node = nodes[name];
      if (!isObj(node)) return;
      var path = ['nodes', name];
      if (name.indexOf(':') >= 0) warn(path, 'chk.nodeNameColon', { name: name }, { code: 'node-name' });
      else if (name.charAt(0) === '@') warn(path, 'chk.nodeNameAt', { name: name }, { code: 'node-name' });
      else if (name === '') warn(path, 'chk.nodeNameEmpty', null, { code: 'node-name' });
      unknownFields(node, 'node', path);
      checkLineFields(node, path, true);
      if (hasOwn(node, 'hub')) {
        if (typeof node.hub !== 'boolean') warn(path.concat(['hub']), 'chk.hubType', { type: typeName(node.hub) }, { code: 'hub' });
        else if (node.hub && addon) note(path.concat(['hub']), 'chk.hubAddon', null, { code: 'hub' });
      }
      if (hasOwn(node, 'variants')) {
        if (!Array.isArray(node.variants)) warn(path.concat(['variants']), 'chk.variantsType', { type: typeName(node.variants) }, { code: 'variants-type' });
        else node.variants.forEach(function (v, i) {
          var vp = path.concat(['variants', i]);
          if (!isObj(v)) { warn(vp, 'chk.variantType', { n: i + 1, type: typeName(v) }, { code: 'variant-type' }); return; }
          unknownFields(v, 'variant', vp);
          checkConditionValue(v['if'], vp.concat(['if']));
          checkLineFields(v, vp, false);
          checkOptionList(v.options, vp.concat(['options']), name);
        });
      }
      checkOptionList(node.options, path.concat(['options']), name);
      if (!hasOwn(node, 'options') && !(Array.isArray(node.variants) && node.variants.some(function (v) { return isObj(v) && hasOwn(v, 'options'); })) && name !== hubName && !(name === 'start' && !hubName && topicCount))
        note(path, 'chk.noOptions', { name: name, exit: exitTextShown(data) }, { code: 'no-options' });
    });

    // ---- reachability
    if (nodesOk) {
      var reached = {}, queue = [];
      function reach(n) { if (typeof n === 'string' && hasOwn(nodes, n) && !reached[n]) { reached[n] = true; queue.push(n); } }
      function reachGoto(g) {
        if (typeof g !== 'string') return;
        if (g.indexOf(':') >= 0) { if (g.slice(0, g.indexOf(':')) === packName) reach(g.slice(g.indexOf(':') + 1)); return; }
        reach(g);
      }
      // Exactly like the engine's report (lib/check.lua, unreachable): from "start", the entry rules and the topics,
      // through every option's goto (also with "end"). "@hub" and "@back" lead nowhere new.
      if (isObj(nodes.start)) reach('start');
      if (Array.isArray(data.entry)) data.entry.forEach(function (r) { if (isObj(r)) reachGoto(luaTruthy(r.goto) ? r.goto : 'start'); });
      if (Array.isArray(data.topics)) data.topics.forEach(function (t) { if (isObj(t)) reachGoto(t.goto); });
      while (queue.length) {
        var cur = nodes[queue.shift()];
        if (!isObj(cur)) continue;
        var lists = [cur.options];
        if (Array.isArray(cur.variants)) cur.variants.forEach(function (v) { if (isObj(v)) lists.push(v.options); });
        lists.forEach(function (l) {
          if (Array.isArray(l)) l.forEach(function (o) { if (isObj(o)) reachGoto(o.goto); });
        });
      }
      nodeNames.forEach(function (name) {
        if (reached[name] || !isObj(nodes[name])) return;
        if (addon || topicCount) warn(['nodes', name], 'chk.unreachableAddon', { name: name, target: packName + ':' + name }, { code: 'unreachable' });
        else warn(['nodes', name], 'chk.unreachable', { name: name }, { code: 'unreachable' });
      });
    }

    // ---- other packs: NPCs claimed by two main packs
    var sharing = [];
    npcs.forEach(function (npc) {
      var list = [{ name: packName, data: data }].concat(others.filter(function (p) { return Array.isArray(p.data.npcs) && p.data.npcs.indexOf(npc) >= 0; }));
      if (list.length < 2) return;
      var ranked = list.slice().sort(rankPacks);
      var mains = ranked.filter(function (p) { return hasStart(p.data); });
      sharing.push({ npc: npc, packs: ranked.map(function (p) { return p.name; }), main: mains.length ? mains[0].name : null });
      if (mains.length > 1 && hasStart(data)) {
        warn(['npcs'], 'chk.npcClaimed', { npc: npc, packs: mains.map(function (p) { return p.name; }).join(', '), owner: mains[0].name }, { code: 'npc-claimed' });
      }
    });

    // ---- size
    var bytes = compactSize(text);
    if (bytes > SIZE_LIMIT) warn([], 'chk.size', { bytes: bytes, limit: SIZE_LIMIT }, { code: 'size' });

    // ---- summary
    var langs = {};
    function collectLangs(v) {
      if (isObj(v)) orderedKeys(v).forEach(function (k) { langs[k] = (langs[k] || 0) + 1; });
      else if (Array.isArray(v)) v.forEach(function (x) { if (isObj(x)) collectLangs(x); });   // pages
    }
    collectLangs(data.display_name); collectLangs(data.title); collectLangs(data.exit_text); collectLangs(data.prompt);
    collectLangs(data.continue_text);
    var textCount = 0;
    function countText(v) { if (v !== undefined) { textCount++; collectLangs(v); } }
    nodeNames.forEach(function (name) {
      var node = nodes[name];
      if (!isObj(node)) return;
      countText(node.text);
      var lists = [node.options];
      if (Array.isArray(node.variants)) node.variants.forEach(function (v) { if (isObj(v)) { countText(v.text); lists.push(v.options); } });
      lists.forEach(function (l) { if (Array.isArray(l)) l.forEach(function (o) { if (isObj(o) && !isTopicsMarker(o)) countText(o.text); }); });
    });
    if (Array.isArray(data.topics)) data.topics.forEach(function (t) { if (isObj(t)) countText(t.text); });

    result.summary = {
      packName: packName,
      isAddon: addon,
      npcs: npcs,
      nodeCount: nodeNames.length,
      topicCount: topicCount,
      entryCount: Array.isArray(data.entry) ? data.entry.length : 0,
      hub: hubName,
      languages: Object.keys(langs).sort(alphaCompare).map(function (k) { return { code: k, count: langs[k] }; }),
      textCount: textCount,
      compactBytes: bytes,
      limit: SIZE_LIMIT,
      sharing: sharing
    };
    return finish();

    function finish() {
      var order = { error: 0, warning: 1, note: 2 };
      issues.forEach(function (it, i) { it.index = i; });
      issues.sort(function (a, b) { return order[a.severity] - order[b.severity] || a.index - b.index; });
      result.errors = issues.filter(function (i) { return i.severity === 'error'; });
      result.warnings = issues.filter(function (i) { return i.severity === 'warning'; });
      result.notes = issues.filter(function (i) { return i.severity === 'note'; });
      return result;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Several packs: ranking (priority, then folder name)
  // ---------------------------------------------------------------------------------------------------------------
  function priorityOf(p) {
    var n = p && isObj(p.data) ? luaToNumber(p.data.priority) : null;
    return n === null ? 0 : n;
  }
  function nameCompare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function rankPacks(a, b) { return priorityOf(b) - priorityOf(a) || nameCompare(a.name, b.name); }

  // main.lua: pickVariant. Picks at random one of the variants whose "if" passes, not the one picked last time for this
  // node (when there is another); the variant's fields (except "if") replace the node's. forced: a 0-based variant to
  // use anyway, or -1 for the node without variants (an editor control, not an engine feature).
  function pickVariantOf(node, key, test, randomInt, lastVariant, forced) {
    if (!Array.isArray(node.variants) || node.variants.length === 0) return { node: node, index: null, valid: [] };
    if (forced === -1) return { node: node, index: null, valid: [], forced: true };
    var idx = null, valid = [];
    if (typeof forced === 'number' && isObj(node.variants[forced])) idx = forced;
    else {
      for (var j = 0; j < node.variants.length; j++) if (isObj(node.variants[j]) && test(node.variants[j]['if'])) valid.push(j);
      if (!valid.length) return { node: node, index: null, valid: valid };
      var pool = valid.slice();
      if (pool.length > 1) { var at = pool.indexOf(lastVariant[key]); if (at >= 0) pool.splice(at, 1); }
      idx = pool[randomInt(pool.length) - 1];
    }
    lastVariant[key] = idx;
    var r = {};
    orderedKeys(node).forEach(function (k) { r[k] = node[k]; });
    var v = node.variants[idx];
    orderedKeys(v).forEach(function (k) { if (k !== 'if' && v[k] !== null && v[k] !== undefined) r[k] = v[k]; });
    delete r.variants;
    return { node: r, index: idx, valid: valid, forced: typeof forced === 'number' && idx === forced };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Preview: a conversation as the engine runs it
  // ---------------------------------------------------------------------------------------------------------------
  // opts: {
  //   packs: [{name, data}]           every loaded pack (a "pack:node" goto can lead to any of them)
  //   npc                             the NPC's internal name
  //   variables: makeVariables(...)   per-save variables and the automatic ones
  //   textLang, voiceLang             language codes ("en", "pt-BR", ...)
  //   native                          true: native lines and gestures work (false: unsupported game build)
  //   randomInt(n) -> 1..n            (default Math.random)
  //   lastVariant: {}                 kept between conversations, like main.lua
  //   forceVariant: {"pack/node": i}  0-based variant, or -1 for the node without variants (editor only)
  // }
  // Mirrors main.lua 0.7.0: buildIndex, npcField, openConversation, showNode, buildOptions, resolve, readChoice, close.
  function createConversation(opts) {
    var randomInt = opts.randomInt || function (n) { return 1 + Math.floor(Math.random() * n); };
    var V = opts.variables || makeVariables();
    var lastVariant = opts.lastVariant || {};
    var force = opts.forceVariant || {};
    var textLang = opts.textLang || 'en';
    var voiceLang = opts.voiceLang || textLang;
    var native = opts.native !== false;
    var npc = opts.npc;
    function isTable(v) { return v !== null && typeof v === 'object'; }

    // buildIndex: the packs that list the NPC, by priority (highest first) and folder name.
    var all = (opts.packs || []).filter(function (p) {
      return p && isObj(p.data) && isTable(p.data.nodes) && Array.isArray(p.data.npcs);
    }).slice().sort(function (a, b) { return nameCompare(a.name, b.name); });
    var byName = {};
    all.forEach(function (p) { byName[p.name] = p; });
    var listing = all.filter(function (p) {
      return p.data.npcs.some(function (n) { return typeof n === 'string' && n !== '' && n === npc; });
    }).sort(rankPacks);
    var main = null, i;
    for (i = 0; i < listing.length; i++) if (isTable(listing[i].data.nodes.start)) { main = listing[i]; break; }
    var displayPack = main && luaTruthy(main.data.display_name) ? main : null;
    if (!displayPack) for (i = 0; i < listing.length; i++) if (luaTruthy(listing[i].data.display_name)) { displayPack = listing[i]; break; }
    if (!displayPack) displayPack = main || listing[0] || null;
    // npcField: the main pack's field, else the first of her packs that has it.
    function npcField(field) {
      if (main && main.data[field] !== undefined && main.data[field] !== null) return main.data[field];
      for (var j = 0; j < listing.length; j++) if (listing[j].data[field] !== undefined && listing[j].data[field] !== null) return listing[j].data[field];
      return undefined;
    }
    // npcName and the window's title, in the current text language
    function displayName() {
      var nm = displayPack ? localize(displayPack.data.display_name, textLang) : undefined;
      return typeof nm === 'string' ? nm : main ? main.name : '';
    }
    function titleLines() {
      var t = localize(npcField('title'), textLang);
      if (Array.isArray(t)) t = t.map(luaToString).join('|');
      if (t === undefined || t === null || t === '') return [];
      return luaToString(t).split('|');
    }
    var exitRaw = npcField('exit_text');
    var exitValue = luaTruthy(exitRaw) ? exitRaw : DEFAULT_GOODBYE;
    var continueRaw = npcField('continue_text');
    var continueValue = luaTruthy(continueRaw) ? continueRaw : DEFAULT_CONTINUE;

    // The conversation's main pack, or the plain hub of an NPC with add-on packs only.
    var plainHub = { name: '@hub', virtual: true, data: { nodes: { '@hub': { text: '', options: [{ topics: true }, { text: exitValue, end: true }] } }, npcs: [] } };
    var cmain = main || plainHub;
    var mainHasHubs = false, defaultHub = null;

    var st = { open: false, ended: false, reason: null, path: [], shown: {}, log: [], current: null, lastHub: null, stance: false };

    function log(kind, text, extra) {
      var e = { kind: kind, text: text };
      if (extra) for (var k in extra) e[k] = extra[k];
      st.log.push(e);
    }
    function test(pack, cond) {
      return evalCondition(cond, function (name) { return V.read(pack.name, name); },
        function (t) { log('warn', T('log.invalidCond', { pack: pack.name, cond: t })); });
    }
    function run(pack, actions) {
      runActions(actions, function (name) { return V.read(pack.name, name); }, function (name, value) { V.write(pack.name, name, value); },
        function (t) { log('warn', T('log.invalidAction', { pack: pack.name, action: t })); },
        function (a, value) { log('do', a.text + '  →  ' + saveKey(pack.name, a.name) + ' = ' + luaToString(value), { pack: pack.name }); });
    }
    function tr(v) { return localize(v, textLang); }

    function pickVariant(pack, key, node) {
      return pickVariantOf(node, key, function (c) { return test(pack, c); }, randomInt, lastVariant, force[key]);
    }

    // entryOf: the first node of a pack by its own entry rules, or null.
    function entryOf(pack) {
      var rules = Array.isArray(pack.data.entry) ? pack.data.entry : [];
      for (var j = 0; j < rules.length; j++) {
        var r = rules[j];
        if (r === null) break;
        if (isTable(r) && test(pack, r['if'])) return { target: luaTruthy(r.goto) ? r.goto : 'start', rule: j };
      }
      return null;
    }

    function isHub(pack, name) {
      if (pack.virtual) return true;
      if (pack !== cmain) return false;
      if (mainHasHubs) return isTable(pack.data.nodes[name]) && pack.data.nodes[name].hub === true;
      return name === defaultHub;
    }

    // Topics of all the NPC's packs, by pack priority and name, then their order in "topics".
    function topicsFor() {
      var out = [];
      listing.forEach(function (p) {
        if (!Array.isArray(p.data.topics)) return;
        for (var j = 0; j < p.data.topics.length; j++) {
          var t = p.data.topics[j];
          if (t === null) break;
          if (!isTable(t)) continue;
          if (Array.isArray(t.npcs) && t.npcs.indexOf(npc) < 0) continue;
          out.push({ pack: p, opt: t, kind: 'topic', index: j });
        }
      });
      return out;
    }

    // buildOptions: the node's options (with their "if"); in a hub, the topics at the { "topics": true } marker, else
    // before the first option that ends the conversation (shown or not), else at the end; the exit option if none is
    // left.
    function buildOptions(pack, node, hub) {
      var list = [];
      function add(p, o, kind, index) {
        if (isTable(o) && o.topics !== true && test(p, o['if'])) list.push({ pack: p, opt: o, kind: kind, index: index });
      }
      var opts = Array.isArray(node.options) ? node.options : [];
      var n = opts.indexOf(null) >= 0 ? opts.indexOf(null) : opts.length;   // ipairs stops at nil
      var j;
      if (!hub) {
        for (j = 0; j < n; j++) add(pack, opts[j], 'option', j);
      } else {
        var topics = topicsFor(), at = -1;
        for (j = 0; j < n; j++) if (isTable(opts[j]) && opts[j].topics === true) { at = j; break; }
        if (at < 0) for (j = 0; j < n; j++) if (isTable(opts[j]) && (luaTruthy(opts[j].end) || !luaTruthy(opts[j].goto))) { at = j; break; }
        for (j = 0; j < n; j++) {
          if (j === at) topics.forEach(function (t) { add(t.pack, t.opt, 'topic', t.index); });
          add(pack, opts[j], pack.virtual && opts[j].end === true && opts[j].text === exitValue ? 'exit' : 'option', j);
        }
        if (at < 0) topics.forEach(function (t) { add(t.pack, t.opt, 'topic', t.index); });
      }
      if (!list.length) list.push({ pack: pack, opt: { text: exitValue, end: true }, kind: 'exit', index: -1 });
      return list;
    }

    // resolve: "node", "@hub", "@back" or "pack:node" from the pack ctx.
    function resolve(ctx, target) {
      if (typeof target !== 'string' || target === '') return { error: T('log.whyNotName') };
      if (target === '@back') {
        var prev = st.path[st.path.length - 2];
        if (prev) return { pack: prev.pack, name: prev.name };
        target = '@hub';
      }
      if (target === '@hub') {
        if (st.lastHub) return { pack: st.lastHub.pack, name: st.lastHub.name };
        if (cmain.virtual) return { pack: cmain, name: '@hub' };
        if (mainHasHubs) {
          var names = Object.keys(cmain.data.nodes).filter(function (k) { var nd = cmain.data.nodes[k]; return isTable(nd) && nd.hub === true; }).sort(byteCompare);
          return { pack: cmain, name: names[0] };
        }
        return { pack: cmain, name: defaultHub };
      }
      var c = target.indexOf(':');
      if (c >= 0) {
        var p = byName[target.slice(0, c)];
        if (!p) return { error: T('log.whyNotInstalled', { pack: target.slice(0, c) }) };
        return { pack: p, name: target.slice(c + 1) };
      }
      return { pack: ctx, name: target };
    }

    function close(reason) {
      if (!st.open) return;
      st.open = false; st.ended = true; st.reason = reason;
      log('end', T('log.closed', { reason: reason }), { reason: reason });
      listing.forEach(function (p) {
        var talks = luaToNumber(V.read(p.name, '_talks'));
        V.write(p.name, '_talks', (talks === null ? 0 : talks) + 1);
        if (V.auto) { if (!V.auto.hoursSince) V.auto.hoursSince = {}; V.auto.hoursSince[p.name] = 0; }
      });
      if (st.stance) log('gesture', T('log.stop'));
      st.current = null;
    }

    function goTo(ctx, target) {
      var r = resolve(ctx, target);
      if (r.error) { log('error', T('log.gotoError', { target: luaToString(target), why: r.error })); close('error'); return; }
      showNode(r.pack, r.name);
    }

    function showNode(pack, name) {
      var base = pack.data.nodes[name];
      if (!isTable(base)) { log('error', T('log.noNode', { node: luaToString(name), pack: pack.name })); close('error'); return; }
      var key = pack.name + '/' + name;
      var back = -1, j;
      for (j = 0; j < st.path.length; j++) if (st.path[j].key === key) { back = j; break; }
      var node, pv = null;
      if (back >= 0) {
        st.path.length = back + 1;
        node = st.shown[key] || base;
      } else {
        pv = pickVariant(pack, key, base);
        node = pv.node;
        st.shown[key] = node;
        if (Array.isArray(base.variants) && base.variants.length) {
          if (pv.index === null) log('variant', T(pv.forced ? 'log.variantForcedNone' : 'log.variantNone'));
          else log('variant', T(pv.forced ? 'log.variantForced' : 'log.variantPicked', { n: pv.index + 1, total: base.variants.length, list: pv.valid.map(function (x) { return x + 1; }).join(', ') }), { index: pv.index });
        }
        run(pack, node['do']);
      }
      var hub = isHub(pack, name);
      if (hub) st.lastHub = { pack: pack, name: name };
      var options = buildOptions(pack, node, hub);
      // Pages ("text" as a list): a new node starts at its first page, going back shows its last page (with the options).
      var pages = pageTexts(node.text, textLang);
      var page = back >= 0 ? pages.length : 1;
      var cur = { pack: pack.virtual ? null : pack.name, packRef: pack, node: name, key: key, virtual: !!pack.virtual,
                  text: pages[page - 1], textHidden: false, data: node,
                  voice: null, nativeLine: null, gesture: null, back: back >= 0, isHub: hub, options: options,
                  allOptions: options, page: page, pages: pages.length,
                  variant: pv && pv.index !== null ? pv.index : null };
      pageOptions(cur);
      if (back >= 0) {
        log('node', T('log.nodeBack', { node: pack.virtual ? T('log.plainHubName') : pack.name + ' › ' + name }), { pack: cur.pack, node: name, back: true });
      } else {
        st.path.push({ pack: pack, name: name, key: key });
        log('node', pack.virtual ? T('log.plainHub') : pack.name + ' › ' + name, { pack: cur.pack, node: name });
        speakPage(cur);
      }
      st.current = cur;
    }

    // The options of the page shown: on a page before the last, the single continue option; else the node's own.
    function pageOptions(cur) {
      cur.options = cur.page < cur.pages ? [{ pack: cur.packRef, opt: { text: continueValue }, kind: 'continue', index: -1 }] : cur.allOptions;
    }

    // main.lua: speakPage. The voice of the page shown (or, on the first page only, the native line) and its gesture.
    function speakPage(cur) {
      var pack = cur.packRef, node = cur.data, i = cur.page;
      cur.voice = null; cur.nativeLine = null; cur.gesture = null; cur.textHidden = false;
      var voice = localize(pageItem(localize(node.voice, voiceLang), i), voiceLang);
      if (typeof voice === 'string' && voice !== '') {
        var m = mouthTypes(pack.data, node);
        var vol = luaToNumber(luaTruthy(node.volume) ? node.volume : pack.data.volume);
        cur.voice = voice;
        log('voice', T('log.voice', { file: pack.name + '/' + voice, mouth: m.value === '-' ? T('log.mouthOff') : m.value, volume: (vol === null ? 1 : vol).toFixed(2) }), { pack: pack.name, file: voice });
      } else if (i === 1 && node.native_line !== undefined && node.native_line !== null && node.native_line !== false) {
        var r = resolveDialogType(node.native_line);
        if (!native) log('native', T('log.nativeOff', { name: luaToString(node.native_line) }));
        else if (!r.ok) log('warn', T('log.nativeUnknown', { name: r.name }));
        else {
          cur.nativeLine = r.name || DIALOG_TYPE_NAMES[r.number] || String(r.number);
          cur.textHidden = true;
          log('native', T('log.native', { name: cur.nativeLine, n: r.number }));
        }
      }
      var gs = pageItem(node.gesture, i);
      if (gs !== undefined && gs !== null && gs !== false && gs !== '') {
        var g = resolveGesture(gs);
        if (!native) log('gesture', T('log.gestureOff', { name: luaToString(gs) }));
        else if (g.kind === 'unknown') log('warn', T('log.gestureUnknown', { name: luaToString(gs) }));
        else { cur.gesture = g.event; log('gesture', luaToString(gs) + (g.event !== luaToString(gs) ? ' (' + g.event + ')' : '')); }
      }
    }

    // main.lua: nextPage. The player picked the continue option.
    function nextPage() {
      var cur = st.current;
      cur.page++;
      cur.back = false;
      cur.text = pageTexts(cur.data.text, textLang)[cur.page - 1] || '';
      log('page', T('log.page', { n: cur.page, total: cur.pages }), { pack: cur.pack, node: cur.node, page: cur.page });
      speakPage(cur);
      pageOptions(cur);
    }

    var api = {
      main: main ? main.name : null,
      packs: listing.map(function (p) { return p.name; }),
      get displayName() { return displayName(); },
      get titleLines() { return titleLines(); },
      get exitText() { return luaToString(tr(exitValue)); },
      get textLang() { return textLang; },
      get voiceLang() { return voiceLang; },
      // The game re-reads the language for every screen; the preview can switch it in the middle.
      setLanguages: function (text, voice) { textLang = text || 'en'; voiceLang = voice || textLang; return api; },
      // The current line (the page shown) in the current text language.
      currentText: function () {
        var c = st.current;
        if (!c) return '';
        var pages = pageTexts(c.data.text, textLang);
        return pages[Math.min(c.page || 1, pages.length) - 1];
      },
      // openConversation (startTarget: parley.api.open's node, which replaces the entry rules)
      start: function (startTarget) {
        if (st.open) return api;
        if (!listing.length) { log('error', T('log.noListing', { npc: npc })); st.ended = true; st.reason = 'error'; return api; }
        st.open = true; st.ended = false; st.reason = null; st.path = []; st.shown = {}; st.lastHub = null; st.current = null;
        mainHasHubs = false; defaultHub = null;
        if (!cmain.virtual) {
          Object.keys(cmain.data.nodes).forEach(function (k) { var nd = cmain.data.nodes[k]; if (isTable(nd) && nd.hub === true) mainHasHubs = true; });
          var own = entryOf(cmain);
          defaultHub = own ? own.target : 'start';
        }
        var target = null, j;
        if (startTarget !== undefined) {
          target = resolve(cmain, startTarget);
          if (target.error || !isTable(target.pack.data.nodes[target.name])) {
            log('error', T('log.startMissing', { node: luaToString(startTarget) })); st.open = false; st.ended = true; st.reason = 'error'; return api;
          }
        } else {
          var order = listing.slice().sort(function (a, b) {
            return priorityOf(b) - priorityOf(a) || ((b === main) - (a === main)) || nameCompare(a.name, b.name);
          });
          for (j = 0; j < order.length; j++) {
            var e = entryOf(order[j]);
            if (e) {
              var r = resolve(order[j], e.target);
              if (!r.error) {
                target = r;
                log('entry', T('log.entryRule', { n: e.rule + 1, pack: order[j].name, target: luaToString(e.target) }));
                break;
              }
            }
          }
          if (!target) {
            target = cmain.virtual ? { pack: cmain, name: '@hub' } : { pack: cmain, name: 'start' };
            log('entry', cmain.virtual ? T('log.entryPlainHub') : T('log.entryStart', { pack: cmain.name }));
          }
        }
        log('open', main ? T('log.opened', { npc: npc, pack: main.name }) : T('log.openedAddons', { npc: npc }));
        var stance = main ? main.data.stance : undefined;
        if (stance !== false) {
          var sv = luaTruthy(stance) ? stance : 'talk';
          var g = resolveGesture(sv);
          st.stance = native && g.kind !== 'unknown' && g.kind !== 'none';
          if (st.stance) log('gesture', T('log.stance', { name: luaToString(sv) }) + (g.event !== luaToString(sv) ? ' (' + g.event + ')' : ''));
          else if (g.kind === 'unknown') log('warn', T('log.stanceUnknown', { name: luaToString(sv) }));
        }
        showNode(target.pack, target.name);
        return api;
      },
      // readChoice: n is the 1-based number in the list shown, 0 = Esc.
      choose: function (n) {
        if (!st.open || !st.current) return api;
        if (n === 0) { close('exit'); return api; }
        if (st.current.page < st.current.pages) { nextPage(); return api; }
        var entry = st.current.options[n - 1];
        if (!entry) return api;
        var o = entry.opt, pack = entry.pack;
        var label = tr(o.text);
        var said = label === undefined || label === null ? '' : luaToString(label);
        log('choice', entry.kind === 'topic' ? T('log.choiceTopic', { text: said, pack: pack.name }) : entry.kind === 'exit' ? T('log.choiceExit', { text: said }) : '"' + said + '"',
          { pack: pack.virtual ? null : pack.name, node: st.current.node, option: n, goto: o.goto });
        run(pack, o['do']);
        if (luaTruthy(o.goto) && !luaTruthy(o.end)) goTo(pack, o.goto); else close('end');
        return api;
      },
      // parley.api.goto
      goTo: function (target) { if (st.open) goTo(cmain, target); return api; },
      escape: function () { close('exit'); return api; },
      get state() { return st; },
      optionText: function (entry) { var t = tr(entry.opt.text); return t === undefined || t === null ? '' : luaToString(t); }
    };
    return api;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Graph: cards, rows and a layered layout (left to right from the entry)
  // ---------------------------------------------------------------------------------------------------------------
  var CARD = { width: 264, head: 28, text: 38, row: 22, pad: 8, gapX: 88, gapY: 20, margin: 24, boxWidth: 232 };

  function snippet(s, n) {
    s = String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
  }

  // Does a "voice" value name any file (a text, or a text inside its language table or list of pages)?
  function namesVoice(v) {
    if (typeof v === 'string') return v !== '';
    if (Array.isArray(v)) return v.some(namesVoice);
    if (isObj(v)) return Object.keys(v).some(function (k) { return namesVoice(v[k]); });
    return false;
  }

  function graphModel(data, opts) {
    opts = opts || {};
    var packName = opts.packName || 'my_pack', lang = opts.lang;
    var nodes = isObj(data) && isObj(data.nodes) ? data.nodes : {};
    var hubName = firstHubNode(data);
    function rowFor(o, label) {
      var t = classifyTarget(o, data, packName);
      return { kind: 'option', label: label, target: t };
    }
    function optionRows(list) {
      var rows = [];
      if (!Array.isArray(list)) return rows;
      list.forEach(function (o, i) {
        if (isTopicsMarker(o)) { rows.push({ kind: 'marker', label: 'Topics of all packs', index: i }); return; }
        if (!isObj(o)) return;
        var t = localize(o.text, lang);
        var r = rowFor(o, snippet(t === undefined ? '' : luaToString(t), 40) || '(no text)');
        r.index = i;
        r.hasIf = o['if'] !== undefined;
        rows.push(r);
      });
      return rows;
    }
    var cards = orderedKeys(nodes).map(function (name) {
      var node = nodes[name];
      if (!isObj(node)) return { id: name, name: name, invalid: true, text: '', rows: [], hub: false };
      var pg = pageTexts(node.text, lang);
      var rows = optionRows(node.options).map(function (r) { r.list = ['options']; return r; });
      if (Array.isArray(node.variants)) node.variants.forEach(function (v, vi) {
        if (isObj(v) && Array.isArray(v.options)) {
          rows.push({ kind: 'header', label: 'Variant ' + (vi + 1) + ' options', variant: vi + 1 });
          optionRows(v.options).forEach(function (r) { r.list = ['variants', vi, 'options']; rows.push(r); });
        }
      });
      var tx = pg[0];
      if (!tx && node.native_line !== undefined && node.native_line !== false) tx = '[native line ' + luaToString(node.native_line) + ']';
      return { id: name, name: name, text: snippet(tx, 90), hub: name === hubName, rows: rows,
               variants: Array.isArray(node.variants) ? node.variants.length : 0, pages: pg.length,
               voice: namesVoice(node.voice), native: luaTruthy(node.native_line) };
    });
    var entryRows = [];
    if (hasOwn(nodes, 'start')) entryRows.push({ kind: 'option', label: 'Start (default)', target: { kind: 'node', name: 'start' }, implicit: true });
    else entryRows.push({ kind: 'note', label: 'No start node: add-on pack' });
    if (isObj(data) && Array.isArray(data.entry)) data.entry.forEach(function (r, i) {
      if (!isObj(r)) return;
      var cond = r['if'] === undefined ? 'always' : 'if ' + (Array.isArray(r['if']) ? r['if'].map(luaToString).join(', ') : luaToString(r['if']));
      var t = luaTruthy(r.goto) ? classifyTarget(r, data, packName) : (hasOwn(nodes, 'start') ? { kind: 'node', name: 'start' } : { kind: 'missing', name: 'start' });
      entryRows.splice(entryRows.length - (hasOwn(nodes, 'start') ? 1 : 0), 0, { kind: 'option', label: snippet(cond, 40), always: r['if'] === undefined, target: t, index: i, list: ['entry'] });
    });
    var topicRows = [];
    if (isObj(data) && Array.isArray(data.topics)) data.topics.forEach(function (t, i) {
      if (!isObj(t) || isTopicsMarker(t)) return;
      var tx = localize(t.text, lang);
      var r = rowFor(t, snippet(tx === undefined ? '' : luaToString(tx), 40) || '(no text)');
      r.index = i; r.list = ['topics']; r.hasIf = t['if'] !== undefined;
      topicRows.push(r);
    });
    var boxes = [{ id: '#entry', name: 'Entry', virtual: true, rows: entryRows }];
    if (topicRows.length) boxes.push({ id: '#topics', name: 'Topics', virtual: true, rows: topicRows });
    return { cards: cards, boxes: boxes, hub: hubName };
  }

  function cardHeight(card) {
    if (card.virtual) return CARD.head + Math.max(1, card.rows.length) * CARD.row + CARD.pad;
    return CARD.head + CARD.text + card.rows.length * CARD.row + CARD.pad;
  }

  // Layered layout: virtual boxes in column 0, each node in the column of its shortest distance from them; inside a
  // column, nodes are ordered by where their incoming arrows start. Nodes nothing leads to go in a band below.
  function layoutGraph(model) {
    var pos = {}, layer = {}, order = [];
    var all = model.boxes.concat(model.cards);
    var byId = {};
    all.forEach(function (c) { byId[c.id] = c; });
    var queue = [];
    model.boxes.forEach(function (b) { layer[b.id] = 0; queue.push(b.id); });
    var preds = {};
    while (queue.length) {
      var id = queue.shift();
      var c = byId[id];
      c.rows.forEach(function (r, ri) {
        if (!r.target || r.target.kind !== 'node' || r.target.endsAnyway) return;
        var to = r.target.name;
        if (!byId[to]) return;
        (preds[to] = preds[to] || []).push({ from: id, row: ri });
        if (layer[to] === undefined) { layer[to] = layer[id] + 1; queue.push(to); order.push(to); }
      });
    }
    var columns = [];
    model.boxes.forEach(function (b) { (columns[0] = columns[0] || []).push(b.id); });
    order.forEach(function (id) { (columns[layer[id]] = columns[layer[id]] || []).push(id); });
    var x = function (k) { return CARD.margin + (k === 0 ? 0 : CARD.boxWidth + CARD.gapX + (k - 1) * (CARD.width + CARD.gapX)); };
    var bottom = 0;
    columns.forEach(function (col, k) {
      if (!col) return;
      if (k > 0) {
        var keyOf = {};
        col.forEach(function (id, idx) {
          var ps = (preds[id] || []).filter(function (p) { return pos[p.from] && layer[p.from] < k; });
          keyOf[id] = ps.length ? ps.reduce(function (s, p) { return s + pos[p.from].y + CARD.head + (byId[p.from].virtual ? 0 : CARD.text) + p.row * CARD.row; }, 0) / ps.length : 1e9 + idx;
        });
        col.sort(function (a, b) { return keyOf[a] - keyOf[b] || col.indexOf(a) - col.indexOf(b); });
      }
      var y = CARD.margin;
      col.forEach(function (id) {
        pos[id] = { x: x(k), y: y };
        y += cardHeight(byId[id]) + CARD.gapY;
      });
      bottom = Math.max(bottom, y);
    });
    var unreached = model.cards.filter(function (c) { return layer[c.id] === undefined; });
    if (unreached.length) {
      var y0 = bottom + 40, xi = 0, rowH = 0, perRow = Math.max(3, columns.length - 1);
      unreached.forEach(function (c, i) {
        if (i && i % perRow === 0) { y0 += rowH + CARD.gapY; xi = 0; rowH = 0; }
        pos[c.id] = { x: x(1 + xi), y: y0 };
        rowH = Math.max(rowH, cardHeight(c));
        xi++;
      });
    }
    return { positions: pos, layers: layer, unreached: unreached.map(function (c) { return c.id; }) };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Templates
  // ---------------------------------------------------------------------------------------------------------------
  var templates = {
    main: function () {
      return {
        format: 1,
        display_name: 'Blacksmith',
        npcs: [],
        nodes: {
          start: {
            text: 'Need something?',
            gesture: 'wave',
            options: [
              { text: 'What do you sell?', goto: 'wares' },
              { text: 'Nothing, thanks.', end: true }
            ]
          },
          wares: {
            text: 'Swords, axes and horseshoes.',
            options: [
              { text: 'Back to my questions.', goto: 'start' },
              { text: 'Goodbye.', end: true }
            ]
          }
        }
      };
    },
    addon: function () {
      return {
        format: 1,
        npcs: [],
        topics: [
          { text: 'Have you heard any news?', 'if': '!asked_news', 'do': 'asked_news=1', goto: 'news' }
        ],
        nodes: {
          news: {
            text: 'Only rumours. Ask at the inn.',
            options: [ { text: 'I will.', goto: '@hub' } ]
          }
        }
      };
    }
  };

  return {
    // helpers
    isObj: isObj, hasOwn: hasOwn, luaTruthy: luaTruthy, ORDER: ORDER, orderedKeys: orderedKeys, clone: clone,
    renameKey: renameKey, insertKeyAfter: insertKeyAfter, setKey: setKey, rebuild: rebuild,
    // JSON
    parseJson: parseJson, stringify: stringify, serializePack: serializePack, compactJson: compactJson,
    compactSize: compactSize, utf8Length: utf8Length, SIZE_LIMIT: SIZE_LIMIT,
    // conditions, actions, variables
    luaToNumber: luaToNumber, luaToString: luaToString, parseCondition: parseCondition, parseAction: parseAction,
    evalCondition: evalCondition, runActions: runActions, saveKey: saveKey, makeVariables: makeVariables,
    isVarName: isVarName, COMPARISONS: COMPARISONS, DEFAULT_GOODBYE: DEFAULT_GOODBYE, DEFAULT_CONTINUE: DEFAULT_CONTINUE,
    pageTexts: pageTexts, pageItem: pageItem, textWidth: textWidth, LONG_PAGE: LONG_PAGE,
    // languages
    LANGUAGE_CODES: LANGUAGE_CODES, pickLanguageKey: pickLanguageKey, localize: localize, langBase: langBase, byteCompare: byteCompare,
    isLanguageTable: isLanguageTable,
    // game tables
    DIALOG_TYPE_NAMES: DIALOG_TYPE_NAMES, DIALOG_TYPES: DIALOG_TYPES, AI_EVENTS: AI_EVENTS, GESTURES: GESTURES,
    resolveGesture: resolveGesture, resolveDialogType: resolveDialogType, mouthTypes: mouthTypes,
    // fields and checks
    FIELDS: FIELDS, editDistance: editDistance, closest: closest, checkPack: checkPack, describePath: describePath,
    searchNpcs: searchNpcs, closestNpc: closestNpc, typeName: typeName,
    // structure
    isTopicsMarker: isTopicsMarker, hasStart: hasStart, isAddon: isAddon, firstHubNode: firstHubNode,
    optionEnds: optionEnds, forEachGotoHolder: forEachGotoHolder, countReferences: countReferences,
    renameNode: renameNode, uniqueNodeName: uniqueNodeName, duplicateNode: duplicateNode, classifyTarget: classifyTarget,
    // several packs and preview
    rankPacks: rankPacks, priorityOf: priorityOf, createConversation: createConversation, pickVariantOf: pickVariantOf,
    // graph
    CARD: CARD, graphModel: graphModel, layoutGraph: layoutGraph, cardHeight: cardHeight, snippet: snippet,
    templates: templates
  };
});
