// Export of the finished mod: the zip writer, voice files (WAV) and the pack's data mod. Zips and WAVs are read back
// with Python's own zipfile and wave modules, an implementation independent of the editor's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { L, E, I, readPack, readRepoFile, python, runPython } from './helpers.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parley-editor-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const DATE = new Date(2026, 11, 7, 20, 30, 10);
const READ_ZIP = [
  'import zipfile, sys, json, hashlib',
  'z = zipfile.ZipFile(sys.argv[1])',
  'bad = z.testzip()',
  'out = {"bad": bad, "files": []}',
  'for i in z.infolist():',
  '    data = z.read(i.filename)',
  '    out["files"].append({"name": i.filename, "utf8": bool(i.flag_bits & 0x800), "method": i.compress_type, "size": i.file_size, "sha": hashlib.sha256(data).hexdigest(), "date": list(i.date_time)})',
  'print(json.dumps(out))'
].join('\n');
const sha = async (bytes) => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
async function readBack(zip) {
  const file = path.join(tmp, 'x' + Math.random().toString(36).slice(2) + '.zip');
  fs.writeFileSync(file, zip);
  return JSON.parse(runPython(READ_ZIP, [file]));
}

test('CRC-32 of the standard check value', () => {
  assert.equal(E.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  assert.equal(E.crc32(new Uint8Array(0)), 0);
});

test('a stored zip reads back in Python with the same names, dates and bytes', { skip: !python && 'no Python' }, async () => {
  const bin = new Uint8Array(3000).map((_, i) => (i * 7919) & 0xFF);
  const files = [
    { path: 'bin64/Parley/packs/my pack/dialogue.json', data: '{"format": 1}\n' },
    { path: 'mods/Parley - Ferreiro Zé/modinfo.json', data: '{"title": "Parley - Ferreiro Zé"}' },
    { path: 'bin64/Parley/packs/my pack/voice/start.wav', data: bin }
  ];
  const zip = await E.makeZip(files, { deflate: false, date: DATE });
  const r = await readBack(zip);
  assert.equal(r.bad, null, 'every CRC checks');
  assert.deepEqual(r.files.map((f) => f.name), files.map((f) => f.path));
  assert.ok(r.files.every((f) => f.utf8 && f.method === 0));
  assert.deepEqual(r.files[0].date, [2026, 12, 7, 20, 30, 10]);
  for (let i = 0; i < files.length; i++) {
    const bytes = typeof files[i].data === 'string' ? new TextEncoder().encode(files[i].data) : files[i].data;
    assert.equal(r.files[i].sha, await sha(bytes));
    assert.equal(r.files[i].size, bytes.length);
  }
});

test('a deflated zip reads back in Python; files that do not shrink are stored', { skip: !python && 'no Python' }, async () => {
  const text = 'Peace be with you, traveller. '.repeat(200);
  const noise = crypto.getRandomValues(new Uint8Array(4000));
  const zip = await E.makeZip([{ path: 'a.txt', data: text }, { path: 'noise.bin', data: noise }], { date: DATE });
  const r = await readBack(zip);
  assert.equal(r.bad, null);
  assert.equal(r.files[0].method, 8, 'deflated');
  assert.equal(r.files[1].method, 0, 'stored');
  assert.equal(r.files[0].sha, await sha(new TextEncoder().encode(text)));
  assert.equal(r.files[1].sha, await sha(noise));
  assert.ok(zip.length < text.length);
});

// ---- WAV ---------------------------------------------------------------------------------------------------------
test('the WAV encoder writes a 16-bit PCM RIFF file', () => {
  const samples = Int16Array.from([0, 1000, -1000, 32767, -32768]);
  const wav = E.encodeWav(samples, 44100, 1);
  const v = new DataView(wav.buffer);
  const str = (at) => String.fromCharCode(...wav.slice(at, at + 4));
  assert.equal(str(0), 'RIFF');
  assert.equal(v.getUint32(4, true), 36 + 10);
  assert.equal(str(8), 'WAVE');
  assert.equal(str(12), 'fmt ');
  assert.equal(v.getUint32(16, true), 16);
  assert.equal(v.getUint16(20, true), 1, 'PCM');
  assert.equal(v.getUint16(22, true), 1, 'mono');
  assert.equal(v.getUint32(24, true), 44100);
  assert.equal(v.getUint32(28, true), 88200, 'byte rate');
  assert.equal(v.getUint16(32, true), 2, 'block align');
  assert.equal(v.getUint16(34, true), 16, 'bits');
  assert.equal(str(36), 'data');
  assert.equal(v.getUint32(40, true), 10);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => v.getInt16(44 + i * 2, true)), [0, 1000, -1000, 32767, -32768]);
  const info = E.wavInfo(wav);
  assert.equal(info.ok, true);
  assert.deepEqual([info.format, info.channels, info.sampleRate, info.bits, info.dataSize], [1, 1, 44100, 16, 10]);
  assert.equal(info.duration, 10 / 88200);
});

test('Python\'s wave module reads the encoded WAV', { skip: !python && 'no Python' }, () => {
  const samples = Int16Array.from({ length: 2205 }, (_, i) => Math.round(Math.sin(i / 10) * 12000));
  const file = path.join(tmp, 'tone.wav');
  fs.writeFileSync(file, E.encodeWav(samples, 22050, 1));
  const out = JSON.parse(runPython('import wave, sys, json, array\nw = wave.open(sys.argv[1])\nf = array.array("h", w.readframes(w.getnframes()))\nprint(json.dumps([w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes(), w.getcomptype(), list(f[:5]), f[-1]]))', [file]));
  assert.deepEqual(out, [1, 2, 22050, 2205, 'NONE', Array.from(samples.slice(0, 5)), samples[2204]]);
});

function wavWith(chunks) {
  const parts = [];
  for (const [id, body] of chunks) {
    const head = new Uint8Array(8);
    head.set(new TextEncoder().encode(id), 0);
    new DataView(head.buffer).setUint32(4, body.length, true);
    parts.push(head, body);
    if (body.length & 1) parts.push(new Uint8Array(1));
  }
  const total = parts.reduce((s, p) => s + p.length, 4);
  const riff = new Uint8Array(12);
  riff.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(riff.buffer).setUint32(4, total, true);
  riff.set(new TextEncoder().encode('WAVE'), 8);
  const out = new Uint8Array(12 + total - 4);
  let at = 0;
  for (const p of [riff, ...parts]) { out.set(p, at); at += p.length; }
  return out;
}
function fmt(format, bits, extensibleSub) {
  const b = new Uint8Array(extensibleSub === undefined ? 16 : 40);
  const v = new DataView(b.buffer);
  v.setUint16(0, extensibleSub === undefined ? format : 0xFFFE, true);
  v.setUint16(2, 1, true); v.setUint32(4, 48000, true); v.setUint32(8, 48000 * bits / 8, true); v.setUint16(12, bits / 8, true); v.setUint16(14, bits, true);
  if (extensibleSub !== undefined) { v.setUint16(16, 22, true); v.setUint16(24, extensibleSub, true); }
  return b;
}

test('voice files are checked with Parley.asi\'s rules (WavProblem)', () => {
  const data = new Uint8Array(96);
  const ok = (w, size) => E.wavInfo(w, size);
  assert.equal(ok(wavWith([['fmt ', fmt(1, 16)], ['data', data]])).ok, true);
  assert.equal(ok(wavWith([['fmt ', fmt(1, 16)], ['LIST', new Uint8Array(7)], ['data', data]])).ok, true, 'odd chunk with a pad byte');
  assert.equal(ok(wavWith([['fmt ', fmt(0, 16, 1)], ['data', data]])).ok, true, 'extensible PCM');
  assert.equal(ok(wavWith([['fmt ', fmt(1, 24)], ['data', data]])).bits, 24, '24-bit PCM plays');
  assert.equal(ok(wavWith([['fmt ', fmt(3, 32)], ['data', data]])).problemKey, 'wav.notPcm');
  assert.equal(ok(wavWith([['fmt ', fmt(3, 32)], ['data', data]])).format, 3);
  assert.equal(ok(wavWith([['fmt ', fmt(0, 32, 3)], ['data', data]])).problemKey, 'wav.notPcm', 'extensible float');
  assert.equal(ok(wavWith([['data', data], ['fmt ', fmt(1, 16)]])).problemKey, 'wav.noChunks', 'data before fmt');
  assert.equal(ok(wavWith([['fmt ', fmt(1, 16)]])).problemKey, 'wav.noChunks');
  assert.equal(ok(new TextEncoder().encode('ID3 not a wav at all')).problemKey, 'wav.notWav');
  assert.equal(ok(wavWith([['fmt ', fmt(1, 16)], ['data', data]]), 64 * 1024 * 1024).problemKey, 'wav.tooBig');
  assert.equal(ok(wavWith([['fmt ', fmt(1, 16)], ['data', data]]), 64 * 1024 * 1024 - 1).ok, true);
  assert.match(E.wavInfo(wavWith([['fmt ', fmt(3, 32)], ['data', data]])).problem, /not PCM \(format 3\)/);
});

test('audio conversion helpers: mono mix, 16-bit samples, target rate', () => {
  assert.deepEqual(Array.from(E.mixToMono([Float32Array.from([1, 0.5]), Float32Array.from([0, -0.5])])), [0.5, 0]);
  assert.deepEqual(Array.from(E.floatToPcm16(Float32Array.from([0, 1, -1, 2, -2, NaN, 0.5]))), [0, 32767, -32768, 32767, -32768, 0, 16384]);
  assert.deepEqual([8000, 22049, 22050, 44100, 48000, 48001, 96000].map(E.targetSampleRate), [48000, 48000, 22050, 44100, 48000, 48000, 48000]);
});

test('the sample rate an audio file declares', () => {
  const b = (n) => new Uint8Array(n);
  assert.equal(E.detectSampleRate(E.encodeWav(new Int16Array(4), 32000)), 32000);
  const flac = b(42); flac.set(new TextEncoder().encode('fLaC'), 0);
  const rate = 44100; flac[18] = (rate >> 12) & 0xFF; flac[19] = (rate >> 4) & 0xFF; flac[20] = (rate & 0xF) << 4;
  assert.equal(E.detectSampleRate(flac), 44100);
  const mp3 = b(64); mp3.set(new TextEncoder().encode('ID3'), 0); mp3[9] = 10;      // ID3 tag of 10 bytes, then a frame
  mp3.set([0xFF, 0xFB, 0x90, 0x64], 20);                                          // MPEG-1 layer III, 128 kbit/s, 44100 Hz
  assert.equal(E.detectSampleRate(mp3), 44100);
  const mp3b = b(8); mp3b.set([0xFF, 0xF3, 0x94, 0x64], 0);                       // MPEG-2 layer III, 24000 Hz
  assert.equal(E.detectSampleRate(mp3b), 24000);
  const ogg = b(64); ogg.set(new TextEncoder().encode('OggS'), 0); ogg[26] = 1;
  ogg.set(new TextEncoder().encode('\x01vorbis'), 28); new DataView(ogg.buffer).setUint32(28 + 12, 22050, true);
  assert.equal(E.detectSampleRate(ogg), 22050);
  const opus = b(64); opus.set(new TextEncoder().encode('OggS'), 0); opus[26] = 1; opus.set(new TextEncoder().encode('OpusHead'), 28);
  assert.equal(E.detectSampleRate(opus), 48000);
  const m4a = b(80); m4a.set(new TextEncoder().encode('ftypM4A '), 4); m4a.set(new TextEncoder().encode('mp4a'), 30);
  m4a[30 + 28] = 44100 >> 8; m4a[30 + 29] = 44100 & 0xFF;
  assert.equal(E.detectSampleRate(m4a), 44100);
  assert.equal(E.detectSampleRate(b(32)), null);
});

test('voice files a pack names, like Parley.asi\'s VoiceValues', () => {
  const data = {
    npcs: ['N'], on_approach: { voice: 'voice/hey.wav' },
    nodes: {
      start: { voice: { en: 'voice/en/start.wav', 'pt-BR': 'voice/pt/start.wav', fr: '' }, variants: [{ voice: 'voice/v1.wav' }], options: [] },
      two: { voice: '', x_custom: { deep: { voice: 'voice/deep.wav' } } }
    }
  };
  assert.deepEqual(E.voicePaths(data).map((v) => v.value), ['voice/hey.wav', 'voice/en/start.wav', 'voice/pt/start.wav', 'voice/v1.wav', 'voice/deep.wav']);
  assert.deepEqual(E.voicePaths(data)[3].path, ['nodes', 'start', 'variants', 0, 'voice']);
  assert.equal(E.voiceKey('Voice\\Hello.WAV'), E.voiceKey('./voice/hello.wav'));
  assert.equal(E.voicePathProblem('voice/../x.wav') !== '', true);
  assert.equal(E.voicePathProblem('C:/x.wav') !== '', true);
  assert.equal(E.voicePathProblem('voice/a.wav'), '');
  const taken = new Set(['voice/start.wav', 'voice/start_2.wav']);
  assert.equal(E.voiceFileName('start', null, (k) => taken.has(k)), 'voice/start_3.wav');
  assert.equal(E.voiceFileName('ask work!', 'pt-BR', () => false), 'voice/ask_work_pt-BR.wav');
});

test('voice problems for the Check tab', () => {
  const good = E.encodeWav(new Int16Array(10), 44100);
  const float = wavWith([['fmt ', fmt(3, 32)], ['data', new Uint8Array(8)]]);
  const eight = wavWith([['fmt ', fmt(1, 8)], ['data', new Uint8Array(8)]]);
  const data = { npcs: ['N'], nodes: { a: { voice: 'voice/a.wav' }, b: { voice: 'voice/b.wav' }, c: { voice: 'voice/c.wav' }, d: { voice: 'voice/d.wav' } } };
  const files = new Map([['voice/a.wav', good], ['voice/b.wav', float], ['voice/c.wav', eight]]);
  const lookup = (k) => files.has(k) ? { bytes: files.get(k), size: files.get(k).length } : undefined;
  assert.deepEqual(E.checkVoices(data, lookup, true).map((i) => i.code + ':' + i.path[1]), ['voice-bad:b', 'voice-bits:c', 'voice-missing:d']);
  assert.deepEqual(E.checkVoices(data, lookup, false).map((i) => i.code), ['voice-bad', 'voice-bits'], 'without the folder, a file not loaded is not "missing"');
});

// ---- the data mod --------------------------------------------------------------------------------------------------
const monkText = readPack('example_monk');
const refInfo = readRepoFile('dist/Parley - Monk/modinfo.json');
const refField = readRepoFile('dist/Parley - Monk/Parley.field.json');

test('exporting example_monk gives the data of dist/Parley - Monk (same values and key order)', { skip: (!monkText || !refInfo || !refField) && 'example files not found' }, () => {
  const ref = JSON.parse(refInfo);
  const mod = E.dataMod(L.parseJson(monkText).value, { packFolder: 'example_monk', author: ref.author, version: ref.version, description: ref.description });
  assert.equal(mod.folder, 'Parley - Monk');
  assert.equal(L.stringify(mod.modinfo, 0), L.stringify(ref, 0));
  assert.equal(L.stringify(mod.field, 0), L.stringify(JSON.parse(refField), 0));
});

test('data mod defaults, NPC records with a key, ctrl_menu false', () => {
  const data = { display_name: { 'pt-BR': 'Ferreiro', en: 'Blacksmith' }, npcs: ['NHM_A', { name: 'NHW_Beggar_3773', key: 3773 }, 'NHM_A', 5], nodes: { start: {} } };
  const mod = E.dataMod(data, { packFolder: 'smith' });
  assert.equal(mod.folder, 'Parley - Blacksmith');
  assert.equal(mod.modinfo.version, '1.0.0');
  assert.equal(mod.modinfo.author, '');
  assert.equal(mod.modinfo.description, 'Parley dialogue pack: talk to Blacksmith. Requires Parley (Parley.asi, the Parley BSX engine and the Parley - Base data mod).');
  assert.deepEqual(mod.field.targets[0].intents.map((i) => Object.keys(i).join(',')), ['entry,op,field,new', 'entry,op,field,new', 'entry,key,op,field,new', 'entry,key,op,field,new'], 'a duplicate and a non-name are left out');
  assert.equal(mod.field.targets[0].intents[2].key, 3773);
  assert.equal(E.dataMod({ npcs: [], nodes: {} }, { packFolder: 'my_pack' }).folder, 'Parley - my_pack');
  assert.equal(E.dataMod({ display_name: 'A: B?', npcs: [], nodes: {} }, {}).folder, 'Parley - A B', 'no characters Windows refuses in folder names');
});

test('the files of the exported zip, with voices included or listed as missing', () => {
  const data = { display_name: 'Smith', npcs: ['NHM_A'], on_approach: { voice: 'voice/hey.wav' },
    nodes: { start: { text: 'x', voice: { en: 'voice/en/start.wav', 'pt-BR': 'Voice\\PT\\start.wav' } }, two: { voice: '../escape.wav' } } };
  const wav = E.encodeWav(new Int16Array(100), 48000);
  const voices = new Map([['voice/en/start.wav', wav], ['voice/pt/start.wav', wav]]);
  const r = E.modFiles(data, { packFolder: 'smith', name: 'Smith', author: 'Me', version: '2.0', dialogueJson: L.serializePack(data), voices: (k) => voices.has(k) ? { bytes: voices.get(k), size: wav.length } : undefined });
  assert.deepEqual(r.files.map((f) => f.path), [
    'bin64/Parley/packs/smith/dialogue.json',
    'bin64/Parley/packs/smith/voice/en/start.wav',
    'bin64/Parley/packs/smith/Voice/PT/start.wav',
    'mods/Parley - Smith/modinfo.json',
    'mods/Parley - Smith/Parley.field.json',
    'Parley - Smith - install.txt'
  ]);
  assert.deepEqual(r.missing, ['voice/hey.wav']);
  assert.deepEqual(r.badPaths.map((b) => b.value), ['../escape.wav']);
  assert.equal(r.zipName, 'Parley - Smith 2.0.zip');
  assert.ok(!r.files.some((f) => /\.(ps1|bat|cmd|exe|lua|js)$/i.test(f.path)), 'no scripts, ever');
  const plain = E.modFiles(Object.assign({}, data, { ctrl_menu: false }), { packFolder: 'smith', name: 'Smith', dialogueJson: '{}', voices: () => undefined });
  assert.deepEqual(plain.files.map((f) => f.path), ['bin64/Parley/packs/smith/dialogue.json', 'Parley - Smith - install.txt'], 'ctrl_menu false: no data mod');
  assert.equal(plain.hasDataMod, false);
});

test('the install notes: four steps, Windows line breaks, in the interface language', () => {
  const o = { modFolder: 'Parley - Smith', version: '1.0.0', author: 'Me', packFolder: 'smith', hasDataMod: true, npcLabels: ['Elowen (NHW_Unique_Wisdom_Witch_Store)'] };
  I.setLanguage('en');
  const en = E.installText(o);
  assert.ok(en.includes('\r\n') && !/[^\r]\n/.test(en));
  assert.deepEqual(en.split('\r\n').filter((l) => /^\d\. /.test(l)).map((l) => l[0]), ['1', '2', '3', '4']);
  assert.ok(en.includes('bin64\\Parley\\packs\\smith\\') && en.includes('mods\\Parley - Smith\\') && en.includes('Elowen (NHW_Unique_Wisdom_Witch_Store)'));
  I.setLanguage('pt-BR');
  const pt = E.installText(o);
  I.setLanguage('en');
  assert.notEqual(pt, en);
  assert.deepEqual(pt.split('\r\n').filter((l) => /^\d\. /.test(l)).map((l) => l[0]), ['1', '2', '3', '4']);
  assert.ok(pt.includes('bin64\\Parley\\packs\\smith\\') && pt.includes('"Parley - Smith"') && pt.includes('DMM'));
  const noMod = E.installText(Object.assign({}, o, { hasDataMod: false }));
  assert.ok(!noMod.includes('mods\\'));
});

test('a whole exported mod reads back in Python', { skip: (!python || !monkText) && 'no Python or example' }, async () => {
  const data = L.parseJson(monkText).value;
  const plan = E.modFiles(data, { packFolder: 'example_monk', name: 'Monk', author: 'Mikael0', version: '1.0.0', dialogueJson: L.serializePack(data), voices: () => undefined });
  const r = await readBack(await E.makeZip(plan.files, { date: DATE }));
  assert.equal(r.bad, null);
  assert.deepEqual(r.files.map((f) => f.name), plan.files.map((f) => f.path));
  assert.equal(r.files[0].sha, await sha(new TextEncoder().encode(L.serializePack(data))));
});

test('voice files of pages: lists, language tables of lists, lists of language tables', () => {
  const data = { npcs: ['N'], nodes: {
    a: { text: ['1', '2', '3'], voice: ['voice/a1.wav', '', 'voice/a3.wav'] },
    b: { text: { en: ['1', '2'] }, voice: { en: ['voice/b_en1.wav', 'voice/b_en2.wav'], de: ['voice/b_de1.wav'] } },
    c: { text: ['1', '2'], voice: [{ en: 'voice/c_en.wav', fr: 'voice/c_fr.wav' }, 'voice/c2.wav'] }
  } };
  assert.deepEqual(E.voicePaths(data).map((v) => v.value), ['voice/a1.wav', 'voice/a3.wav', 'voice/b_en1.wav', 'voice/b_en2.wav',
    'voice/b_de1.wav', 'voice/c_en.wav', 'voice/c_fr.wav', 'voice/c2.wav']);
  assert.deepEqual(E.voicePaths(data)[1].path, ['nodes', 'a', 'voice', 2]);
  assert.deepEqual(E.voicePaths(data)[4].path, ['nodes', 'b', 'voice', 'de', 0]);
});
