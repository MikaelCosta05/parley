// Reading and writing dialogue.json: strict JSON with positions, key order kept, nothing lost on a round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { L, readPack, canonical } from './helpers.mjs';

// Every key path in file order, e.g. "nodes/start/options/0/text".
function keyPaths(text) {
  const out = [];
  const walk = (v, p) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '/' + i));
    else if (L.isObj(v)) L.orderedKeys(v).forEach((k) => { out.push(p + '/' + k); walk(v[k], p + '/' + k); });
  };
  walk(L.parseJson(text).value, '');
  return out;
}

for (const name of ['example_monk', 'elowen']) {
  const text = readPack(name);
  test(`round trip of ${name} keeps the same data and key order`, { skip: !text && name + ' not found' }, () => {
    const parsed = L.parseJson(text);
    assert.ok(parsed.ok);
    const out = L.serializePack(parsed.value);
    assert.equal(canonical(L.parseJson(out).value), canonical(JSON.parse(text)), 'same data');
    assert.deepEqual(keyPaths(out), keyPaths(text), 'same key order');
    // and the editor's own output is stable
    assert.equal(L.serializePack(L.parseJson(out).value), out);
    assert.ok(out.endsWith('}\n') && !out.includes('\r'), 'LF line breaks and a final line break');
  });
}

test('elowen (already 2-space indented) is written back byte for byte', { skip: !readPack('elowen') && 'elowen not found' }, () => {
  const text = readPack('elowen');
  assert.equal(L.serializePack(L.parseJson(text).value), text);
});

test('the output is JSON.stringify(value, null, 2) for ordinary data', () => {
  const v = { a: 1, b: [1, 'x', { c: null, d: [] }], e: {}, f: 'ç "q" \\ \n', g: -0.5, h: true };
  assert.equal(L.stringify(v, 2), JSON.stringify(v, null, 2));
});

test('integer-like keys (node names such as "10" and "2") keep the file order', () => {
  const text = '{"nodes":{"start":{"text":"a"},"10":{"text":"b"},"2":{"text":"c"},"x":{}},"npcs":[]}';
  const parsed = L.parseJson(text);
  assert.ok(parsed.ok);
  assert.deepEqual(Object.keys(parsed.value.nodes), ['2', '10', 'start', 'x'], 'plain JS order would be wrong');
  assert.deepEqual(L.orderedKeys(parsed.value.nodes), ['start', '10', '2', 'x']);
  assert.equal(L.stringify(parsed.value, 0), text);
  const copy = L.clone(parsed.value);
  assert.equal(L.stringify(copy, 0), text, 'clone keeps the order');
  L.renameKey(copy.nodes, '10', 'ten');
  assert.deepEqual(L.orderedKeys(copy.nodes), ['start', 'ten', '2', 'x']);
  L.insertKeyAfter(copy.nodes, 'start', '7', {});
  assert.deepEqual(L.orderedKeys(copy.nodes), ['start', '7', 'ten', '2', 'x']);
});

test('fields the editor does not know survive a round trip', () => {
  const text = '{\n  "format": 1,\n  "x_custom": {"keep": [1, 2]},\n  "npcs": ["A"],\n  "nodes": {"start": {"text": "Hi", "mood_tag": "calm", "options": [{"text": "Bye", "end": true, "extra": 1}]}}\n}\n';
  const out = L.serializePack(L.parseJson(text).value);
  assert.equal(canonical(L.parseJson(out).value), canonical(JSON.parse(text)));
  assert.ok(out.includes('"x_custom"') && out.includes('"mood_tag": "calm"') && out.includes('"extra": 1'));
});

test('invalid JSON reports a line, a column and a plain-language reason', () => {
  const cases = [
    ['{\n  "a": 1,\n}', 3, /comma before "}"/],
    ['{\n  "a": [1, 2,]\n}', 2, /comma before "]"/],
    ['{\n  "a": 1\n  "b": 2\n}', 3, /comma is missing/],
    ["{ 'a': 1 }", 1, /double quotes/],
    ['{ "a": 1 } // note', 1, /Comments/],
    ['{ "a": "line\nbreak" }', 1, /next line/],
    ['{ "a": 01 }', 1, /Invalid number/],
    ['', 1, /empty/],
    ['{ "a": tru }', 1, /Unexpected/],
    ['{ "a": 1', 1, /never closed/]
  ];
  for (const [text, line, re] of cases) {
    const r = L.parseJson(text);
    assert.equal(r.ok, false, text);
    assert.equal(r.error.line, line, text + ' -> ' + r.error.message);
    assert.match(r.error.message, re, text);
  }
});

test('duplicate keys and a byte order mark are reported', () => {
  const r = L.parseJson('﻿{"a": 1, "b": 2, "a": 3}');
  assert.ok(r.ok);
  assert.equal(r.bom, true);
  assert.equal(r.value.a, 3, 'the last one wins, like JSON.parse');
  assert.deepEqual(r.duplicates.map((d) => d.key), ['a']);
  const check = L.checkPack({ text: '﻿{"npcs": ["A"], "npcs": ["B"], "nodes": {"start": {"text": "x"}}}' });
  assert.ok(check.warnings.some((w) => w.code === 'bom'));
  assert.ok(check.warnings.some((w) => w.code === 'duplicate'));
});

test('strings: escapes and unicode are read like JSON.parse', () => {
  const text = '{"s": "a\\"b\\\\c\\/d\\n\\t\\u00e9\\ud83d\\ude00 ç"}';
  assert.deepEqual(L.parseJson(text).value, JSON.parse(text));
});

test('compacted size counts UTF-8 bytes without the spaces outside the texts', () => {
  const text = '{\n  "a": "two  spaces é",\n  "b": [ 1, 2 ]\n}\n';
  assert.equal(L.compactJson(text), '{"a":"two  spaces é","b":[1,2]}');
  assert.equal(L.compactSize(text), Buffer.byteLength('{"a":"two  spaces é","b":[1,2]}', 'utf8'));
  const monk = readPack('example_monk');
  if (monk) assert.equal(L.compactSize(monk), Buffer.byteLength(JSON.stringify(JSON.parse(monk)), 'utf8'));
});
