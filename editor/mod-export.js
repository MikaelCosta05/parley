/* Parley pack editor: making the finished mod (pure logic, no DOM).
 *
 * The zip writer, voice files (WAV encoder, the checks Parley.asi applies to a voice, sample-rate sniffing), the
 * pack's data mod (as tools/make_pack_mod.ps1 makes it) and the players' install notes. A classic script like
 * pack-logic.js: window.ParleyExport in the page, module.exports in Node.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.ParleyExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  // Texts for people come from the editor's translation table (i18n.js); without it, the key and its values.
  function T(key, params, plain) {
    var I = typeof globalThis !== 'undefined' ? globalThis.ParleyI18n : null;
    if (I && I.t) return I.t(key, params, plain);
    return key + (params ? ' ' + JSON.stringify(params) : '');
  }
  function utf8(s) { return new TextEncoder().encode(s); }
  function concat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), at = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], at); at += parts[i].length; }
    return out;
  }
  function ascii(b, at, n) { var s = ''; for (var i = 0; i < n && at + i < b.length; i++) s += String.fromCharCode(b[at + i]); return s; }
  function u16le(b, at) { return b[at] | (b[at + 1] << 8); }
  function u32le(b, at) { return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0; }
  function u32be(b, at) { return ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0; }

  // ---------------------------------------------------------------------------------------------------------------
  // CRC-32 and zip
  // ---------------------------------------------------------------------------------------------------------------
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function dosDateTime(d) {
    var year = Math.min(2107, Math.max(1980, d.getFullYear()));
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    };
  }

  // Raw deflate through the platform's CompressionStream (browsers, Node 18+); null when there is none.
  function deflateRaw(bytes) {
    if (typeof CompressionStream === 'undefined' || typeof Blob === 'undefined' || typeof Response === 'undefined') return Promise.resolve(null);
    try {
      var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); }, function () { return null; });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  // files: [{path: "a/b.txt", data: Uint8Array | string}]. opts: {date: Date, deflate: true}. -> Promise<Uint8Array>
  // Plain zip (no zip64): UTF-8 names (flag 0x0800), each file deflated when that makes it smaller, else stored.
  function makeZip(files, opts) {
    opts = opts || {};
    var dt = dosDateTime(opts.date || new Date());
    var prepared = files.map(function (f) {
      var data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      var name = utf8(String(f.path).replace(/\\/g, '/').replace(/^\/+/, ''));
      if (name.length > 0xFFFF) throw new Error('A file name is too long for a zip: ' + f.path);
      return { name: name, data: data, crc: crc32(data) };
    });
    if (prepared.length > 0xFFFF) return Promise.reject(new Error('Too many files for a zip.'));
    var jobs = prepared.map(function (p) { return opts.deflate === false ? Promise.resolve(null) : deflateRaw(p.data); });
    return Promise.all(jobs).then(function (compressed) {
      var parts = [], central = [], offset = 0;
      prepared.forEach(function (p, i) {
        var c = compressed[i];
        var deflated = !!c && c.length < p.data.length;
        var body = deflated ? c : p.data;
        var method = deflated ? 8 : 0;
        var local = new Uint8Array(30 + p.name.length);
        var v = new DataView(local.buffer);
        v.setUint32(0, 0x04034b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(6, 0x0800, true);
        v.setUint16(8, method, true);
        v.setUint16(10, dt.time, true);
        v.setUint16(12, dt.date, true);
        v.setUint32(14, p.crc, true);
        v.setUint32(18, body.length, true);
        v.setUint32(22, p.data.length, true);
        v.setUint16(26, p.name.length, true);
        v.setUint16(28, 0, true);
        local.set(p.name, 30);
        var cd = new Uint8Array(46 + p.name.length);
        var w = new DataView(cd.buffer);
        w.setUint32(0, 0x02014b50, true);
        w.setUint16(4, 20, true);
        w.setUint16(6, 20, true);
        w.setUint16(8, 0x0800, true);
        w.setUint16(10, method, true);
        w.setUint16(12, dt.time, true);
        w.setUint16(14, dt.date, true);
        w.setUint32(16, p.crc, true);
        w.setUint32(20, body.length, true);
        w.setUint32(24, p.data.length, true);
        w.setUint16(28, p.name.length, true);
        w.setUint32(42, offset, true);
        cd.set(p.name, 46);
        parts.push(local, body);
        central.push(cd);
        offset += local.length + body.length;
        if (offset > 0xFFFFFFFF) throw new Error('The mod is too big for a zip (4 GiB).');
      });
      var cdSize = central.reduce(function (s, c) { return s + c.length; }, 0);
      var end = new Uint8Array(22);
      var e = new DataView(end.buffer);
      e.setUint32(0, 0x06054b50, true);
      e.setUint16(8, prepared.length, true);
      e.setUint16(10, prepared.length, true);
      e.setUint32(12, cdSize, true);
      e.setUint32(16, offset, true);
      return concat(parts.concat(central, [end]));
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // WAV
  // ---------------------------------------------------------------------------------------------------------------
  var VOICE_LIMIT = 64 * 1024 * 1024;

  // 16-bit PCM WAV (RIFF, "fmt " of 16 bytes, "data").
  function encodeWav(samples, sampleRate, channels) {
    channels = channels || 1;
    var dataBytes = samples.length * 2;
    var buf = new ArrayBuffer(44 + dataBytes);
    var v = new DataView(buf);
    function str(at, s) { for (var i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); }
    str(0, 'RIFF');
    v.setUint32(4, 36 + dataBytes, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, channels, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * channels * 2, true);
    v.setUint16(32, channels * 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, dataBytes, true);
    for (var i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, samples[i], true);
    return new Uint8Array(buf);
  }

  function mixToMono(channels) {
    if (!channels.length) return new Float32Array(0);
    var n = channels[0].length, out = new Float32Array(n), c, i;
    for (c = 0; c < channels.length; c++) for (i = 0; i < n; i++) out[i] += channels[c][i];
    if (channels.length > 1) for (i = 0; i < n; i++) out[i] /= channels.length;
    return out;
  }
  function floatToPcm16(f) {
    var out = new Int16Array(f.length);
    for (var i = 0; i < f.length; i++) {
      var s = f[i];
      if (s !== s) s = 0;
      s = Math.max(-1, Math.min(1, s));
      out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return out;
  }
  // Voices are written at their own rate when it is 22050 to 48000 Hz, else at 48000 Hz.
  function targetSampleRate(rate) { return rate >= 22050 && rate <= 48000 ? Math.round(rate) : 48000; }

  // The checks Parley.asi applies to a voice file (asi/parley.cpp, WavProblem: RIFF WAVE with fmt and data chunks, PCM
  // or extensible PCM, under 64 MiB), plus what the editor shows (rate, channels, bits, duration).
  // size: the file size when bytes holds only its start (bigger files are not read whole).
  function wavInfo(bytes, size) {
    var r = { ok: false, problem: '', problemKey: '', format: 0, formatTag: 0, channels: 0, sampleRate: 0, bits: 0, byteRate: 0, dataSize: 0, duration: 0 };
    function bad(key, params) { r.problemKey = key; r.problem = T(key, params); return r; }
    var total = size === undefined ? bytes.length : size;
    if (total >= VOICE_LIMIT) return bad('wav.tooBig');
    if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') return bad('wav.notWav');
    var pos = 12, fmt = false, data = false, format = 0;
    for (var chunks = 0; chunks < 64; chunks++) {
      if (pos + 8 > bytes.length) break;
      var id = ascii(bytes, pos, 4), t = u32le(bytes, pos + 4);
      pos += 8;
      if (id === 'data') { data = true; r.dataSize = Math.min(t, Math.max(0, bytes.length - pos)); break; }
      if (id === 'fmt ') {
        var n = Math.min(t, 40);
        if (pos + n > bytes.length) break;
        var b = new Uint8Array(40);
        b.set(bytes.subarray(pos, pos + n));
        format = u16le(b, 0);
        r.formatTag = format;
        if (format === 0xFFFE && n >= 26) format = u16le(b, 24);
        r.channels = u16le(b, 2);
        r.sampleRate = u32le(b, 4);
        r.byteRate = u32le(b, 8);
        r.bits = u16le(b, 14);
        fmt = true;
      }
      pos += t + (t & 1);
    }
    r.format = format;
    if (!fmt || !data) return bad('wav.noChunks');
    if (format !== 1) return bad('wav.notPcm', { format: format });
    r.ok = true;
    r.duration = r.byteRate ? r.dataSize / r.byteRate : 0;
    return r;
  }

  // The sample rate an audio file declares (WAV, FLAC, MP3, Ogg Vorbis/Opus, MP4/M4A), or null.
  function detectSampleRate(bytes) {
    var b = bytes;
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') {
      var info = wavInfo(b.length > 4096 ? b.subarray(0, 4096) : b, 0);
      return info.sampleRate || null;
    }
    if (ascii(b, 0, 4) === 'fLaC' && b.length >= 22) return ((b[18] << 12) | (b[19] << 4) | (b[20] >> 4)) || null;
    if (ascii(b, 0, 4) === 'OggS' && b.length > 27) {
      var segs = b[26], p = 27 + segs;
      if (ascii(b, p, 7) === '\x01vorbis' && b.length >= p + 16) return u32le(b, p + 12) || null;
      if (ascii(b, p, 8) === 'OpusHead') return 48000;   // Opus always decodes at 48 kHz
      return null;
    }
    var mp4 = indexOf(b, 'mp4a', 0, Math.min(b.length, 64 * 1024 * 1024));
    if (mp4 > 0 && (ascii(b, 4, 4) === 'ftyp' || indexOf(b, 'moov', 0, b.length) >= 0) && mp4 + 30 <= b.length) {
      var rate = (b[mp4 + 28] << 8) | b[mp4 + 29];
      if (rate) return rate;
    }
    var start = 0;
    if (ascii(b, 0, 3) === 'ID3' && b.length > 10) {
      start = 10 + ((b[6] & 0x7F) << 21 | (b[7] & 0x7F) << 14 | (b[8] & 0x7F) << 7 | (b[9] & 0x7F));
      if (b[5] & 0x10) start += 10;
    }
    var RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
    for (var i = start; i + 4 <= b.length && i < start + 65536; i++) {
      if (b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) continue;
      var version = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, bitrate = b[i + 2] >> 4, ri = (b[i + 2] >> 2) & 3;
      if (version === 1 || layer === 0 || bitrate === 0 || bitrate === 15 || ri === 3) continue;
      return RATES[version][ri];
    }
    return null;
  }
  function indexOf(b, s, from, to) {
    var c0 = s.charCodeAt(0);
    outer: for (var i = from; i + s.length <= to; i++) {
      if (b[i] !== c0) continue;
      for (var k = 1; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) continue outer;
      return i;
    }
    return -1;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Voice files of a pack
  // ---------------------------------------------------------------------------------------------------------------
  // Every voice file a pack names, like Parley.asi's VoiceValues: each "voice" key at any depth, a text, or every text
  // inside its language table or list of pages (which may nest). [{value, path}] in file order; empty values are left
  // out.
  function voicePaths(data, keysOf) {
    keysOf = keysOf || Object.keys;
    var out = [];
    function values(x, path) {
      if (typeof x === 'string') { if (x) out.push({ value: x, path: path }); }
      else if (Array.isArray(x)) x.forEach(function (y, i) { values(y, path.concat([i])); });
      else if (isObj(x)) keysOf(x).forEach(function (code) { values(x[code], path.concat([code])); });
    }
    function walk(v, path) {
      if (Array.isArray(v)) { v.forEach(function (x, i) { walk(x, path.concat([i])); }); return; }
      if (!isObj(v)) return;
      keysOf(v).forEach(function (k) {
        var x = v[k];
        if (k === 'voice') { values(x, path.concat([k])); return; }
        walk(x, path.concat([k]));
      });
    }
    walk(data, []);
    return out;
  }
  // The same file, however it is written (Windows: "\" or "/", any case).
  function voiceKey(p) { return String(p).replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase(); }
  function zipVoicePath(p) { return String(p).replace(/\\/g, '/').replace(/^(\.\/)+/, ''); }
  // Why Parley.asi refuses a voice path before opening it, or ''.
  function voicePathProblem(p) {
    if (String(p).indexOf('..') >= 0) return T('voice.pathDots');
    if (/^([a-zA-Z]:|[\\/])/.test(p)) return T('voice.pathAbsolute');
    return '';
  }
  // A free name for a new voice file: voice/<base>[_<lang>].wav. taken(key) says whether a name is used.
  function voiceFileName(base, lang, taken) {
    var clean = function (s, extra) { return String(s).replace(new RegExp('[^A-Za-z0-9_' + (extra || '') + ']+', 'g'), '_').replace(/^_+|_+$/g, '') || 'voice'; };
    var stem = 'voice/' + clean(base) + (lang ? '_' + clean(lang, '\\-') : '');
    var name = stem + '.wav';
    for (var i = 2; taken && taken(voiceKey(name)); i++) name = stem + '_' + i + '.wav';
    return name;
  }

  // Voice problems for the Check tab. lookup(key) -> {bytes, size} or undefined; folderLoaded: the pack folder was
  // opened, so a file that is not there is missing (like Parley's report).
  function checkVoices(data, lookup, folderLoaded, keysOf) {
    var issues = [], seen = {};
    function issue(severity, path, code, key, params) { return { severity: severity, path: path, code: code, key: key, params: params, message: T(key, params) }; }
    voicePaths(data, keysOf).forEach(function (v) {
      var key = voiceKey(v.value);
      if (seen[key]) return;
      seen[key] = true;
      if (voicePathProblem(v.value)) return;   // reported by the pack check
      var f = lookup(key);
      if (!f) {
        if (folderLoaded) issues.push(issue('warning', v.path, 'voice-missing', 'voice.missing', { file: v.value }));
        return;
      }
      var info = wavInfo(f.bytes, f.size);
      if (!info.ok) issues.push(issue('warning', v.path, 'voice-bad', 'voice.bad', { file: v.value, why: info.problem }));
      else if (info.bits !== 16) issues.push(issue('note', v.path, 'voice-bits', 'voice.bits', { file: v.value, bits: info.bits }));
    });
    return issues;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The pack's data mod (tools/make_pack_mod.ps1, docs/MODDING.md step 5)
  // ---------------------------------------------------------------------------------------------------------------
  var TALK_KEY = 1950001;
  var GAME_VERSION = '2.06.01';
  var GAME_BUILD = '1.0.0.3850';
  function safeName(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[<>:"\/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim();
  }
  // The name after "Parley - ": the pack's display_name (English, or its first language), else the folder name.
  function defaultModName(data, packFolder) {
    var d = isObj(data) ? data.display_name : undefined;
    if (isObj(d)) {
      var keys = Object.keys(d).sort();
      var en = keys.filter(function (k) { return k.toLowerCase() === 'en'; })[0];
      d = d[en !== undefined ? en : keys[0]];
    }
    var name = safeName(typeof d === 'string' ? d : '');
    return name || safeName(packFolder) || 'Pack';
  }
  function defaultDescription(name) {
    return 'Parley dialogue pack: talk to ' + name + '. Requires Parley (Parley.asi, the Parley BSX engine and the Parley - Base data mod).';
  }
  // -> {folder, modinfo, field} (ordered like make_pack_mod.ps1 writes them)
  function dataMod(data, opts) {
    opts = opts || {};
    var name = safeName(opts.name) || defaultModName(data, opts.packFolder);
    var modName = 'Parley - ' + name;
    function info() {
      return { title: modName, name: modName, version: opts.version || '1.0.0', author: opts.author || '',
               description: opts.description || defaultDescription(name), game_version: GAME_VERSION, game_build: GAME_BUILD,
               requires: ['Parley - Base'], requires_dlc: false };
    }
    var intents = [], seen = {};
    (isObj(data) && Array.isArray(data.npcs) ? data.npcs : []).forEach(function (npc) {
      var entry, key = null;
      if (typeof npc === 'string') entry = npc;
      else if (isObj(npc) && typeof npc.name === 'string') { entry = npc.name; if (npc.key !== undefined && npc.key !== null && isFinite(Number(npc.key))) key = Math.trunc(Number(npc.key)); }
      if (!entry || seen[entry + '|' + key]) return;
      seen[entry + '|' + key] = true;
      ['interaction_info_list', 'interaction_info_list_with_recursive_child'].forEach(function (field) {
        var it = { entry: entry };
        if (key !== null) it.key = key;
        it.op = 'list_append';
        it.field = field;
        it['new'] = TALK_KEY;
        intents.push(it);
      });
    });
    return {
      folder: modName,
      modinfo: info(),
      field: { modinfo: info(), format: 3, format_minor: 1, targets: [{ file: 'characterinfo.pabgb', intents: intents }] }
    };
  }

  // The players' install notes (plain text, Windows line breaks).
  function installText(o) {
    var npcs = o.npcLabels || [];
    var who = !npcs.length ? T('install.npcsDefault', null, true)
      : npcs.length > 4 ? T('install.npcsMore', { list: npcs.slice(0, 4).join(', '), n: npcs.length - 4 }, true) : npcs.join(', ');
    var packPath = 'bin64\\Parley\\packs\\' + o.packFolder + '\\';
    var modPath = 'mods\\' + o.modFolder + '\\';
    var p = { packPath: packPath, modPath: modPath, mod: o.modFolder, who: who, author: o.author, build: GAME_BUILD, version: GAME_VERSION };
    var lines = [
      o.modFolder + (o.version ? ' ' + o.version : ''),
      T(o.author ? 'install.introBy' : 'install.intro', p, true),
      '',
      T('install.how', null, true),
      '',
      T('install.step1', p, true),
      T(o.hasDataMod ? 'install.step2Mod' : 'install.step2', p, true),
      T(o.hasDataMod ? 'install.step3Mod' : 'install.step3', p, true),
      T(o.hasDataMod ? 'install.step4Mod' : 'install.step4', p, true),
      '',
      T(o.hasDataMod ? 'install.uninstallMod' : 'install.uninstall', p, true),
      T('install.build', p, true),
      ''
    ];
    return lines.join('\r\n');
  }

  function json2(v) { return JSON.stringify(v, null, 2) + '\n'; }

  // Everything in the exported zip. opts: {packFolder, name, author, version, description, dialogueJson,
  // voices: lookup(key) -> {bytes, size}, npcLabels, keysOf}. -> {files, folder, modFolder, zipName, hasDataMod,
  // included, missing, badPaths}
  function modFiles(data, opts) {
    var folder = opts.packFolder;
    var packRoot = 'bin64/Parley/packs/' + folder + '/';
    var mod = dataMod(data, { name: opts.name, author: opts.author, version: opts.version, description: opts.description, packFolder: folder });
    var hasDataMod = !(isObj(data) && data.ctrl_menu === false);
    var files = [{ path: packRoot + 'dialogue.json', data: opts.dialogueJson }];
    var included = [], missing = [], badPaths = [], seen = {};
    voicePaths(data, opts.keysOf).forEach(function (v) {
      var key = voiceKey(v.value);
      if (seen[key]) return;
      seen[key] = true;
      var why = voicePathProblem(v.value);
      if (why) { badPaths.push({ value: v.value, why: why }); return; }
      var f = opts.voices ? opts.voices(key) : null;
      if (!f || !f.bytes || (f.size !== undefined && f.size !== f.bytes.length)) { missing.push(v.value); return; }
      var info = wavInfo(f.bytes, f.size);
      files.push({ path: packRoot + zipVoicePath(v.value), data: f.bytes });
      included.push({ value: v.value, size: f.bytes.length, problem: info.ok ? '' : info.problem });
    });
    if (hasDataMod) {
      files.push({ path: 'mods/' + mod.folder + '/modinfo.json', data: json2(mod.modinfo) });
      files.push({ path: 'mods/' + mod.folder + '/Parley.field.json', data: json2(mod.field) });
    }
    files.push({ path: mod.folder + ' - install.txt', data: installText({ modFolder: mod.folder, version: mod.modinfo.version, author: mod.modinfo.author,
      packFolder: folder, hasDataMod: hasDataMod, npcLabels: opts.npcLabels }) });
    return { files: files, folder: folder, modFolder: mod.folder, zipName: mod.folder + ' ' + mod.modinfo.version + '.zip', hasDataMod: hasDataMod,
             dataMod: mod, included: included, missing: missing, badPaths: badPaths };
  }

  return {
    crc32: crc32, makeZip: makeZip, deflateRaw: deflateRaw, dosDateTime: dosDateTime,
    VOICE_LIMIT: VOICE_LIMIT, encodeWav: encodeWav, mixToMono: mixToMono, floatToPcm16: floatToPcm16,
    targetSampleRate: targetSampleRate, wavInfo: wavInfo, detectSampleRate: detectSampleRate,
    voicePaths: voicePaths, voiceKey: voiceKey, zipVoicePath: zipVoicePath, voicePathProblem: voicePathProblem,
    voiceFileName: voiceFileName, checkVoices: checkVoices,
    TALK_KEY: TALK_KEY, safeName: safeName, defaultModName: defaultModName, defaultDescription: defaultDescription,
    dataMod: dataMod, installText: installText, modFiles: modFiles
  };
});
