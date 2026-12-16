// The Check tab: the pack report's errors and warnings (docs/PACK_FORMAT.md, "The pack report").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { L, readPack } from './helpers.mjs';

const codes = (r, severity) => r.issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);
const check = (data, opts) => L.checkPack({ data }, Object.assign({ packName: 'test_pack' }, opts));
const base = () => ({
  format: 1,
  display_name: 'T',
  npcs: ['NHM_A'],
  nodes: {
    start: { text: 'Hi', options: [{ text: 'Go', goto: 'two' }, { text: 'Bye', end: true }] },
    two: { text: 'Two', options: [{ text: 'Back', goto: 'start' }] }
  }
});

for (const name of ['example_monk', 'elowen']) {
  const text = readPack(name);
  test(`${name} has no errors and no warnings`, { skip: !text && name + ' not found' }, () => {
    const r = L.checkPack({ text }, { packName: name });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.warnings, []);
    assert.equal(r.summary.nodeCount, 4);
    assert.equal(r.summary.isAddon, false);
    assert.ok(r.summary.compactBytes > 1000 && r.summary.compactBytes < 4000);
  });
}

test('a clean crafted pack is clean', () => {
  const r = check(base());
  assert.deepEqual(r.issues, []);
});

test('errors: invalid JSON, not an object, missing or wrong npcs and nodes', () => {
  assert.deepEqual(codes(L.checkPack({ text: '{"npcs": [}' }), 'error'), ['json']);
  assert.ok(L.checkPack({ text: '{"npcs": [}' }).errors[0].line === 1);
  assert.deepEqual(codes(L.checkPack({ text: '[1, 2]' }), 'error'), ['root']);
  assert.deepEqual(codes(check({ nodes: { start: {} } }), 'error'), ['npcs']);
  assert.deepEqual(codes(check({ npcs: 'NHM_A', nodes: { start: {} } }), 'error'), ['npcs']);
  assert.deepEqual(codes(check({ npcs: ['NHM_A'] }), 'error'), ['nodes']);
  assert.deepEqual(codes(check({ npcs: ['NHM_A'], nodes: [] }), 'error'), ['nodes']);
});

test('like the engine, npcs entries that are not names and nodes that are not objects are warnings', () => {
  const d = base();
  d.npcs.push(5, '');
  d.nodes.broken = 'text';
  const r = check(d);
  assert.deepEqual(r.errors, []);
  assert.equal(codes(r, 'warning').filter((c) => c === 'npcs-item').length, 2);
  assert.ok(codes(r, 'warning').includes('node-type'));
});

test('unknown fields get a "did you mean" suggestion', () => {
  const d = base();
  d.dispaly_name = 'x';
  d.nodes.start.gestrue = 'wave';
  d.nodes.start.options[0].goot = 'two';
  d.nodes.start.options[0].hub = true;
  d.name = 'pack';
  const r = check(d);
  const byField = Object.fromEntries(r.warnings.filter((w) => w.code === 'unknown-field').map((w) => [w.field, w]));
  assert.equal(byField.dispaly_name.suggestion, 'display_name');
  assert.equal(byField.gestrue.suggestion, 'gesture');
  assert.equal(byField.goot.suggestion, 'goto');
  assert.match(byField.hub.message, /belongs to a node/);
  assert.match(byField.name.message, /folder/);
  assert.deepEqual(byField.gestrue.path, ['nodes', 'start', 'gestrue']);
});

test('goto and entry targets that do not exist, @-targets, goto with end', () => {
  const d = base();
  d.nodes.start.options.push({ text: 'x', goto: 'tw0' }, { text: 'y', goto: '@home' }, { text: 'z', goto: 'two', end: true }, { text: 'w', goto: '@hub' });
  d.entry = [{ 'if': 'met', goto: 'nowhere' }, { goto: '@back' }];
  const r = check(d);
  const missing = r.warnings.filter((w) => w.code === 'goto-missing');
  assert.deepEqual(missing.map((w) => w.path.join('/')), ['entry/0/goto', 'nodes/start/options/2/goto']);
  assert.equal(missing[1].suggestion, 'two');
  assert.ok(codes(r).includes('goto-special'));
  assert.ok(codes(r).includes('goto-end'));
});

test('cross-pack targets are checked against the packs loaded for the preview', () => {
  const d = base();
  d.nodes.two.options.push({ text: 'Rumours', goto: 'rumours:caravan' }, { text: 'Self', goto: 'test_pack:two' }, { text: 'Bad self', goto: 'test_pack:nope' });
  assert.ok(codes(check(d), 'note').includes('goto-cross'));
  const other = { name: 'rumours', data: { npcs: ['NHM_A'], nodes: { caravan2: {} } } };
  const r = check(d, { otherPacks: [other] });
  assert.ok(r.warnings.some((w) => w.code === 'goto-missing' && /rumours/.test(w.message)));
  assert.ok(r.warnings.some((w) => w.code === 'goto-missing' && /nope/.test(w.message)));
});

test('unreachable nodes, also through variants, topics and @hub', () => {
  const d = base();
  d.nodes.lonely = { text: 'Nobody comes here' };
  d.nodes.via_variant = { text: 'v' };
  d.nodes.start.variants = [{ 'if': 'met', options: [{ text: 'v', goto: 'via_variant' }] }];
  d.nodes.after_end = { text: 'e' };
  d.nodes.two.options.push({ text: 'goto with end still counts, like the engine', goto: 'after_end', end: true });
  const r = check(d);
  assert.deepEqual(r.warnings.filter((w) => w.code === 'unreachable').map((w) => w.path[1]), ['lonely']);
  // like the engine's report, "@hub" does not count as a way in: a hub node needs a goto that names it
  const h = base();
  h.nodes.menu = { text: 'Menu', hub: true, options: [{ text: 'Bye', end: true }] };
  h.nodes.two.options.push({ text: 'Menu', goto: '@hub' });
  assert.deepEqual(check(h).warnings.filter((w) => w.code === 'unreachable').map((w) => w.path[1]), ['menu']);
  h.nodes.start.options.unshift({ text: 'Menu', goto: 'menu' });
  assert.deepEqual(check(h).warnings.filter((w) => w.code === 'unreachable'), []);
});

test('conditions and actions that the engine cannot read', () => {
  const d = base();
  d.nodes.start.options[0]['if'] = ['met', 'trust >= 3', 'a<>3', 'x>=abc', '', 'nãome', '_secret'];
  d.nodes.start['do'] = ['met=1', 'x==1', 'y+=abc', 'z', '_talks=3', 'other:_x=1', { a: 1 }];
  const r = check(d);
  const at = (prefix) => r.issues.filter((i) => i.path.join('/').startsWith(prefix)).map((i) => i.code + '@' + i.path.slice(-1)[0]);
  assert.deepEqual(at('nodes/start/options/0/if'), ['condition@2', 'condition@3', 'condition@4', 'condition@5', 'reserved-var@6', 'spaces@1']);
  assert.deepEqual(at('nodes/start/do'), ['action@1', 'action@2', 'action@3', 'reserved-var@4', 'reserved-var@5', 'action@6']);
});

test('unknown gestures, dialogue types, mouth items, stance', () => {
  const d = base();
  d.nodes.start.gesture = 'wav';
  d.nodes.two.gesture = 'Sequencer_ActionOnce_Hello';
  d.nodes.two.native_line = 'Friendly_Helo';
  d.nodes.start.native_line = 25;
  d.nodes.start.voice = 'voice/a.wav';
  d.mouth = ['Hello', 'Thnak', 4];
  d.stance = 'dance';
  const r = check(d);
  const w = r.warnings.map((i) => i.code + ':' + i.path.join('/'));
  assert.ok(w.includes('gesture:nodes/start/gesture'));
  assert.ok(!w.includes('gesture:nodes/two/gesture'), 'event names without "On" are accepted');
  assert.ok(w.includes('dialog-type:nodes/two/native_line'));
  assert.ok(w.includes('dialog-type:mouth/1'));
  assert.ok(w.includes('gesture:stance'));
  assert.ok(r.warnings.find((i) => i.path.join('/') === 'nodes/start/gesture').message.includes('"wave"'));
  assert.ok(codes(r, 'note').includes('native-voice'), 'native_line is ignored next to voice');
  assert.equal(L.resolveGesture(1606809904).kind, 'hash');
  assert.equal(L.resolveGesture('thank').event, 'OnSequencer_ActionOnce_Thanks');
});

test('texts that are neither a string nor a language table', () => {
  const d = base();
  d.nodes.start.text = true;
  d.nodes.two.text = { en: 'ok', 'pt-BR': 5 };
  d.exit_text = {};
  d.title = ['Hernand', 'Mill'];
  d.display_name = 7;
  const r = check(d);
  const w = r.warnings.map((i) => i.code + ':' + i.path.join('/'));
  assert.ok(w.includes('text-type:nodes/start/text'));
  assert.ok(w.includes('text-type:nodes/two/text/pt-BR'));
  assert.ok(w.includes('lang-empty:exit_text'));
  assert.ok(!w.some((x) => x.endsWith(':title')), 'a list title is fine');
  assert.ok(!w.some((x) => x.endsWith(':display_name')), 'numbers are accepted as text, like the engine');
});

test('add-on packs: no topics, entry rule without if, marker and hub', () => {
  const addon = { format: 1, npcs: ['NHM_A'], nodes: { caravan: { text: 'Rumours.', options: [{ text: 'Ok', goto: '@hub' }] } } };
  let r = check(addon);
  assert.ok(codes(r, 'warning').includes('addon-no-topics'));
  addon.entry = [{ goto: 'caravan' }];
  r = check(addon);
  assert.ok(codes(r, 'note').includes('addon-no-topics'), 'with entry rules it only gets a note');
  assert.ok(codes(r, 'warning').includes('entry-no-if'));
  addon.entry = [{ 'if': 'quest=2', goto: 'caravan' }];
  addon.topics = [{ text: 'Caravan?', goto: 'caravan', npcs: ['NHM_B'] }];
  r = check(addon);
  assert.deepEqual(codes(r, 'warning'), ['topic-npcs']);
  assert.equal(r.summary.isAddon, true);
  assert.equal(r.summary.topicCount, 1);
  // the topics marker outside a hub
  const d = base();
  d.nodes.two.options.push({ topics: true });
  assert.ok(codes(check(d), 'warning').includes('marker'));
  d.nodes.two.hub = true;
  assert.ok(!codes(check(d)).includes('marker'));
});

test('a pack over 64 KiB compacted', () => {
  const d = base();
  d.nodes.start.text = 'x'.repeat(70000);
  assert.ok(codes(check(d), 'warning').includes('size'));
  assert.equal(check(base()).summary.compactBytes, L.utf8Length(JSON.stringify(base())));
});

test('an NPC claimed by two main packs', () => {
  const other = { name: 'aaa_other', data: { npcs: ['NHM_A'], nodes: { start: { text: 'x' } } } };
  const r = check(base(), { otherPacks: [other] });
  const w = r.warnings.find((i) => i.code === 'npc-claimed');
  assert.ok(w);
  assert.match(w.message, /"aaa_other" owns/);
  assert.deepEqual(r.summary.sharing, [{ npc: 'NHM_A', packs: ['aaa_other', 'test_pack'], main: 'aaa_other' }]);
});

test('every issue has a path and a readable location', () => {
  const d = base();
  d.nodes.start.variants = [{ 'if': 'x<>1', text: 5 }];
  d.topics = [{ text: 'T', goto: 'missing' }];
  const r = check(d);
  for (const i of r.issues) {
    assert.ok(Array.isArray(i.path));
    assert.equal(typeof i.where, 'string');
  }
  assert.equal(L.describePath(['nodes', 'start', 'variants', 0, 'options', 2, 'goto']), 'Node "start" › variant 1 › option 3 › goto');
  assert.equal(L.describePath(['topics', 0, 'goto']), 'Topic 1 › goto');
});

test('pages: lists of texts and of language tables, voice and gesture lists, long and empty pages', () => {
  const d = base();
  d.nodes.start.text = ['One.', { en: 'Two.', 'pt-BR': 'Dois.' }, 'Three.'];
  d.nodes.start.voice = ['voice/1.wav', '', { en: 'voice/en3.wav' }];
  d.nodes.start.gesture = ['wave', '', 'point'];
  d.nodes.two.text = { en: ['A', 'B'], 'pt-BR': ['A', 'B', 'C'] };
  d.nodes.two.voice = { en: ['voice/a.wav', 'voice/b.wav'] };
  d.continue_text = { en: 'More...', 'pt-BR': 'Mais...' };
  assert.deepEqual(check(d).warnings, [], 'pages are valid');
  d.nodes.start.voice = ['voice/1.wav', '', '', 'voice/4.wav'];
  d.nodes.start.gesture = ['wave', 'wavee'];
  d.nodes.two.text = 'x '.repeat(200);
  d.nodes.three = { text: [], options: [{ text: 'Back', goto: 'start' }] };
  d.nodes.two.options.push({ text: 'Three', goto: 'three' });
  const r = check(d);
  const w = r.warnings.map((i) => i.code + ':' + i.path.join('/'));
  assert.ok(w.includes('pages-extra:nodes/start/voice'), 'more voices than pages');
  assert.ok(w.includes('gesture:nodes/start/gesture/1'), 'unknown gesture inside the list');
  assert.ok(w.includes('text-long:nodes/two/text'), 'a line too long for the window');
  assert.ok(w.includes('pages-empty:nodes/three/text'), 'an empty list of pages');
  const long = r.warnings.find((i) => i.code === 'text-long');
  assert.equal(long.params.n, 400);
  assert.equal(long.params.max, L.LONG_PAGE);
  assert.equal(L.textWidth('日本語'), 6, 'Chinese, Japanese and Korean characters count as two');
});
