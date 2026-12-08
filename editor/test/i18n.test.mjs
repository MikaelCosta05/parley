// The interface translations (i18n.js): one table per language, English is the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { L, E, I, editorDir } from './helpers.mjs';

const en = I.STRINGS.en;
const others = I.LANGS.map((l) => l[0]).filter((c) => c !== 'en');
const placeholders = (s) => (s.match(/\{(\w+)\}/g) || []).sort();

// Every key the code asks for, including the ones it builds from a prefix.
function usedKeys() {
  const prefixes = ['ui', 'tab', 'welcome', 'menu', 'pack', 'field', 'help', 'ph', 'sel', 'nodes', 'insp', 'item', 'goto', 'gesture',
    'native', 'mouth', 'form', 'unknown', 'lang', 'desc', 'word', 'npc', 'topic', 'voice', 'exp', 'check', 'sum', 'broken', 'pv',
    'status', 'dlg', 'unit', 'chk', 'json', 'log', 'path', 'type', 'what', 'wav', 'install', 'sev', 'logkind'];
  const re = new RegExp("['\"]((?:" + prefixes.join('|') + ")[.][A-Za-z0-9_.]+)['\"]", 'g');
  const keys = new Set();
  for (const f of ['app.js', 'pack-logic.js', 'mod-export.js', 'index.html']) {
    for (const m of fs.readFileSync(path.join(editorDir, f), 'utf8').matchAll(re)) if (!m[1].endsWith('.')) keys.add(m[1]);
  }
  ['pack', 'node', 'variant', 'option', 'topic', 'entry', 'loose', 'marker'].forEach((k) => keys.add('chk.unknownField.' + k));
  ['pack', 'node', 'variant', 'option', 'topic', 'entry', 'loose'].forEach((k) => keys.add('chk.belongsTo.' + k));
  ['null', 'list', 'object', 'text', 'empty', 'number'].forEach((k) => keys.add('type.' + k));
  Object.keys(L.GESTURES).forEach((k) => keys.add('gesture.' + k));
  ['error', 'warning', 'note'].forEach((k) => keys.add('sev.' + k));
  ['open', 'entry', 'gesture', 'variant', 'node', 'do', 'voice', 'native', 'choice', 'end', 'warn', 'error'].forEach((k) => keys.add('logkind.' + k));
  return keys;
}

test('every key the code uses exists in English', () => {
  const missing = [...usedKeys()].filter((k) => typeof en[k] !== 'string');
  assert.deepEqual(missing, []);
});

test('the interface has the game\'s 14 text languages, each named in itself', () => {
  assert.deepEqual(I.LANGS.map((l) => l[0]), ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'pl', 'ru', 'tr', 'ja', 'ko', 'zh-CN', 'zh-TW', 'ar']);
  assert.deepEqual(I.LANGS.map((l) => l[1]), ['English', 'Português (Brasil)', 'Español', 'Français', 'Deutsch', 'Italiano', 'Polski', 'Русский', 'Türkçe', '日本語', '한국어', '简体中文', '繁體中文', 'العربية']);
  assert.equal(I.isRtl('ar'), true);
  assert.equal(I.isRtl('ja'), false);
});

for (const code of others) {
  test(`${code}: no keys English lacks, placeholders kept, engine words untranslated`, () => {
    const table = I.STRINGS[code];
    assert.ok(table, 'table present');
    assert.deepEqual(Object.keys(table).filter((k) => !(k in en)), [], 'keys English lacks');
    const missing = Object.keys(en).filter((k) => typeof table[k] !== 'string' || !table[k]);
    assert.deepEqual(missing, [], 'untranslated keys (they would fall back to English)');
    for (const k of Object.keys(table)) {
      assert.deepEqual(placeholders(table[k]), placeholders(en[k]), code + ' ' + k);
      // Field names, codes and file names that the engine reads stay as they are.
      for (const word of ['@hub', '@back', 'pack:node', 'dialogue.json', 'report.txt', 'bin64\\Parley\\packs', '"goto"', '"end"', '"npcs"', '"nodes"', '"if"', '"do"', '"start"', '"hub"', '"voice"', '"topics"', '"text"', '"options"', '"ctrl_menu"', '"prompt"', '"volume"', '"mouth"', '"native_line"', '"display_name"']) {
        if (en[k].includes(word)) assert.ok(table[k].includes(word), `${code} ${k} keeps ${word}`);
      }
    }
  });
}

test('a missing key falls back to English, an unknown key shows itself', () => {
  const saved = I.STRINGS['pt-BR']['ui.save'];
  I.setLanguage('pt-BR');
  delete I.STRINGS['pt-BR']['ui.save'];
  assert.equal(I.t('ui.save'), 'Save');
  I.STRINGS['pt-BR']['ui.save'] = saved;
  assert.equal(I.t('ui.save'), saved);
  assert.equal(I.t('no.such.key'), 'no.such.key');
  assert.equal(I.t('status.renamed', { old: 'a', name: 'b', n: 2 }).includes('"a"'), true);
  I.setLanguage('en');
  assert.equal(I.t('status.renamed', { old: 'a', name: 'b', n: 2 }), 'Renamed "a" to "b". Gotos updated: 2.');
  assert.equal(I.t('unit.kib', {}), '{n} KiB', 'a value that is not given stays visible');
});

test('the browser\'s languages pick the interface language like packs pick theirs', () => {
  const pick = I.pickUiLanguage;
  assert.equal(pick(['pt-BR']), 'pt-BR');
  assert.equal(pick(['PT-br']), 'pt-BR', 'case ignored');
  assert.equal(pick(['pt-PT']), 'pt-BR', 'same base language');
  assert.equal(pick(['es-MX', 'en']), 'es');
  assert.equal(pick(['zh-HK']), 'zh-TW');
  assert.equal(pick(['zh-Hant-TW']), 'zh-TW');
  assert.equal(pick(['zh']), 'zh-CN');
  assert.equal(pick(['zh-SG']), 'zh-CN');
  assert.equal(pick(['xx', 'de-AT']), 'de', 'the first preference the editor has');
  assert.equal(pick(['ar-EG']), 'ar');
  assert.equal(pick(['nl', 'sv']), 'en', 'English when none matches');
  assert.equal(pick([]), 'en');
  assert.equal(I.setLanguage('fr-CA'), 'fr');
  I.setLanguage('en');
});

test('check messages and the preview log follow the interface language', () => {
  I.setLanguage('de');
  const r = L.checkPack({ data: { npcs: [], nodes: { start: { gestrue: 'wave' } } } }, { packName: 'x' });
  const unknown = r.issues.find((i) => i.code === 'unknown-field');
  assert.equal(unknown.message, I.STRINGS.de['chk.unknownField.node'].replace('{field}', 'gestrue') + ' ' + I.STRINGS.de['chk.didYouMean'].replace('{name}', 'gesture'));
  assert.equal(unknown.where, I.STRINGS.de['path.node'].replace('{name}', 'start') + ' › gestrue');
  I.setLanguage('en');
});

test('in Arabic the values inside a message are bidi isolates, but not in the install notes', () => {
  const FSI = String.fromCharCode(0x2068), PDI = String.fromCharCode(0x2069);
  I.setLanguage('ar');
  const r = L.checkPack({ data: { npcs: [], nodes: { start: { text: 'x', options: [{ text: 'y', 'if': '_hour=>20' }] } } } }, { packName: 'x' });
  const cond = r.issues.find((i) => i.code === 'condition');
  assert.ok(cond.message.includes(FSI + '_hour=>20' + PDI), cond.message);
  const notes = E.installText({ packFolder: 'p', modFolder: 'Parley - P', version: '1.0.0', author: 'A', hasDataMod: true, npcLabels: [] });
  assert.ok(![...notes].some((c) => c.charCodeAt(0) >= 0x2066 && c.charCodeAt(0) <= 0x2069), 'no isolates in the text file');
  assert.ok(notes.includes('bin64\\Parley\\packs\\p\\'));
  assert.equal(I.t('chk.didYouMean', { name: 'x' }, true), I.STRINGS.ar['chk.didYouMean'].replace('{name}', 'x'));
  I.setLanguage('en');
  assert.equal(I.t('chk.didYouMean', { name: 'x' }), en['chk.didYouMean'].replace('{name}', 'x'), 'left-to-right languages unchanged');
});
