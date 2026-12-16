// The Preview tab: a conversation as engine 0.6.0 runs it (main.lua: openConversation, showNode, buildOptions,
// resolve, readChoice, close).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { L, readPack, conversation, optionTexts } from './helpers.mjs';

const monkText = readPack('example_monk');
const MONK_NPC = 'NHM_Priest_Monk_100022';
const monk = () => L.parseJson(monkText).value;
const vars = (hour = 10, hoursSince = {}) => L.makeVariables(new Map(), { hour, hoursSince });

test('the monk: variant by hour, options by condition, do actions, path rule, exit', { skip: !monkText && 'example_monk not found' }, () => {
  const V = vars(10);
  const c = conversation([['example_monk', monk()]], MONK_NPC, { variables: V }).start();
  const st = c.state;
  assert.equal(c.displayName, 'Monk');
  assert.equal(st.current.text, 'Good morning. The bells rang early today.', 'only the morning variant passes at 10h');
  assert.equal(st.current.gesture, 'OnSequencer_ActionOnce_Hello');
  assert.deepEqual(optionTexts(c), ['Who are you?', 'Could you bless me?', 'Tell me about this place.', 'Farewell.']);
  assert.ok(st.log.some((e) => e.kind === 'gesture' && /^stance talk/.test(e.text)));

  c.choose(2);                                   // Could you bless me?
  assert.equal(st.current.node, 'bless');
  assert.equal(V.vars.get('example_monk.blessed'), 1);
  assert.equal(V.vars.get('example_monk.blessings'), 1);
  assert.equal(st.current.gesture, 'OnSequencer_ActionOnce_Thanks');

  const logLength = st.log.length;
  c.choose(1);                                   // Thank you, brother. -> start (already on the path)
  assert.equal(st.current.node, 'start');
  assert.equal(st.current.back, true);
  assert.equal(st.current.text, 'Good morning. The bells rang early today.', 'same variant as before');
  assert.equal(st.current.gesture, null, 'no gesture when going back');
  assert.equal(st.path.length, 1);
  assert.ok(!st.log.slice(logLength).some((e) => e.kind === 'variant' || e.kind === 'do' || e.kind === 'gesture'));
  assert.deepEqual(optionTexts(c), ['Who are you?', 'Tell me about this place.', 'Farewell.'], 'blessed: the option is hidden');
  assert.equal(V.vars.get('example_monk.blessings'), 1, 'going back does not run do again');

  c.choose(3);                                   // Farewell.
  assert.equal(st.open, false);
  assert.equal(st.reason, 'end');
  assert.equal(V.vars.get('example_monk._talks'), 1);
  assert.equal(V.auto.hoursSince.example_monk, 0);

  const again = conversation([['example_monk', monk()]], MONK_NPC, { variables: V }).start();
  assert.equal(again.state.current.text, 'Back so soon? Speak, I am listening.');
  assert.equal(again.state.current.gesture, null, '"gesture": false in the variant removes the wave');
  again.escape();
  assert.equal(again.state.reason, 'exit');
  assert.equal(V.vars.get('example_monk._talks'), 2);
});

test('variants: random among the valid ones, never the last one twice; forcing a variant', () => {
  const pack = { npcs: ['N'], nodes: { start: { text: 'base', variants: [{ text: 'a' }, { text: 'b' }, { text: 'c', 'if': 'never' }], options: [] } } };
  const lastVariant = {};
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const c = conversation([['p', pack]], 'N', { lastVariant, randomInt: () => 1 }).start();
    seen.push(c.state.current.text);
  }
  assert.deepEqual(seen, ['a', 'b', 'a', 'b', 'a', 'b']);
  const forced = conversation([['p', pack]], 'N', { forceVariant: { 'p/start': 2 } }).start();
  assert.equal(forced.state.current.text, 'c', 'a forced variant is used even when its "if" fails');
  const plain = conversation([['p', pack]], 'N', { forceVariant: { 'p/start': -1 } }).start();
  assert.equal(plain.state.current.text, 'base');
});

test('no option passes: the exit option with exit_text', () => {
  const pack = { npcs: ['N'], exit_text: { en: 'Bye.', 'pt-BR': 'Tchau.' }, nodes: { start: { text: 'x', options: [{ text: 'hidden', 'if': 'never', goto: 'start' }] } } };
  const c = conversation([['p', pack]], 'N', { textLang: 'pt-BR' }).start();
  assert.deepEqual(optionTexts(c), ['Tchau.']);
  assert.equal(c.state.current.options[0].kind, 'exit');
  c.choose(1);
  assert.equal(c.state.reason, 'end');
});

const mainPack = () => ({
  format: 1, display_name: 'Mira', npcs: ['N'],
  nodes: {
    start: { text: 'Hello.', options: [{ text: 'Mill?', goto: 'mill' }, { text: 'Bye.', end: true }] },
    mill: { text: 'Slow.', options: [{ text: 'Back', goto: 'start' }] }
  }
});
const addon = (topics, extra = {}) => Object.assign({ format: 1, npcs: ['N'], topics, nodes: {
  caravan: { text: 'Rumours.', 'do': 'heard=1', options: [{ text: 'Thanks.', goto: '@hub' }, { text: 'And before?', goto: '@back' }] }
} }, extra);

test('topics: before the first ending option, ordered by priority then folder name', () => {
  const packs = [
    ['main', mainPack()],
    ['b_addon', addon([{ text: 'B1', goto: 'caravan' }])],
    ['a_addon', addon([{ text: 'A1', goto: 'caravan' }, { text: 'A2 hidden', 'if': 'never', goto: 'caravan' }, { text: 'A3', goto: 'caravan' }])],
    ['z_high', addon([{ text: 'Z1', goto: 'caravan' }], { priority: 5 })],
    ['other_npc', addon([{ text: 'nope', goto: 'caravan' }], { npcs: ['Somebody'] })],
    ['filtered', addon([{ text: 'only for M', goto: 'caravan', npcs: ['M'] }])]
  ];
  const c = conversation(packs, 'N').start();
  assert.equal(c.main, 'main');
  assert.deepEqual(optionTexts(c), ['Mill?', 'Z1', 'A1', 'A3', 'B1', 'Bye.']);
  assert.deepEqual(c.state.current.options.map((o) => o.kind), ['option', 'topic', 'topic', 'topic', 'topic', 'option']);
  c.choose(3);                                   // A1 -> a_addon:caravan, its do runs in a_addon's namespace
  assert.equal(c.state.current.pack, 'a_addon');
  assert.equal(c.state.current.node, 'caravan');
  assert.equal(c.state.log.filter((e) => e.kind === 'do').pop().text, 'heard=1  →  a_addon.heard = 1');
  c.choose(1);                                   // @hub -> back to start (shown again)
  assert.equal(c.state.current.node, 'start');
  assert.equal(c.state.current.back, true);
  assert.equal(c.state.path.length, 1);
});

test('topics: at the { "topics": true } marker; at the end without an ending option; raw position of a hidden ending option', () => {
  const m = mainPack();
  m.nodes.start.options = [{ text: 'Mill?', goto: 'mill' }, { topics: true }, { text: 'More', goto: 'mill' }, { text: 'Bye.', end: true }];
  let c = conversation([['main', m], ['t', addon([{ text: 'T', goto: 'caravan' }])]], 'N').start();
  assert.deepEqual(optionTexts(c), ['Mill?', 'T', 'More', 'Bye.']);

  m.nodes.start.options = [{ text: 'Mill?', goto: 'mill' }, { text: 'More', goto: 'mill' }];
  c = conversation([['main', m], ['t', addon([{ text: 'T', goto: 'caravan' }])]], 'N').start();
  assert.deepEqual(optionTexts(c), ['Mill?', 'More', 'T']);

  // like the engine, the place is found in the raw list: a hidden ending option still marks it
  m.nodes.start.options = [{ text: 'Mill?', goto: 'mill' }, { text: 'Bye (hidden)', end: true, 'if': 'never' }, { text: 'More', goto: 'mill' }];
  c = conversation([['main', m], ['t', addon([{ text: 'T', goto: 'caravan' }])]], 'N').start();
  assert.deepEqual(optionTexts(c), ['Mill?', 'T', 'More']);
});

test('the hub: nodes marked "hub", @hub to the last hub shown, @back to the previous node', () => {
  const m = mainPack();
  m.nodes.start.options = [{ text: 'Menu', goto: 'menu' }, { text: 'Bye.', end: true }];
  m.nodes.menu = { text: 'Ask away.', hub: true, options: [{ text: 'Mill?', goto: 'mill' }, { text: 'Done', end: true }] };
  const packs = [['main', m], ['t', addon([{ text: 'T', goto: 'caravan' }])]];
  const c = conversation(packs, 'N').start();
  assert.deepEqual(optionTexts(c), ['Menu', 'Bye.'], 'start is not the hub when a node is marked');
  c.choose(1);
  assert.equal(c.state.current.isHub, true);
  assert.deepEqual(optionTexts(c), ['Mill?', 'T', 'Done']);
  c.choose(2);                                   // T -> t:caravan
  assert.deepEqual(c.state.path.map((p) => p.name), ['start', 'menu', 'caravan']);
  c.choose(2);                                   // @back -> menu (previous on the path)
  assert.equal(c.state.current.node, 'menu');
  assert.equal(c.state.current.back, true);
  assert.deepEqual(c.state.path.map((p) => p.name), ['start', 'menu']);
  c.choose(2);                                   // T again: a new visit speaks caravan again
  assert.equal(c.state.current.back, false);
  c.choose(1);                                   // @hub -> menu
  assert.equal(c.state.current.node, 'menu');
  // @hub before any hub was shown goes to the first hub node by name
  const d = conversation(packs, 'N').start();
  d.goTo('@hub');
  assert.equal(d.state.current.node, 'menu');
  assert.equal(d.state.current.back, false, 'not on the path yet: it is spoken');
});

test('@back with nothing before goes to the hub; a missing node closes with an error', () => {
  const m = mainPack();
  m.nodes.start.options = [{ text: 'Back', goto: '@back' }, { text: 'Broken', goto: 'nowhere' }, { text: 'Other pack', goto: 'ghost:node' }];
  let c = conversation([['main', m]], 'N').start();
  c.choose(1);
  assert.equal(c.state.current.node, 'start');
  assert.equal(c.state.current.back, true);
  c.choose(2);
  assert.equal(c.state.reason, 'error');
  c = conversation([['main', m]], 'N').start();
  c.choose(3);
  assert.equal(c.state.reason, 'error');
  assert.match(c.state.log.find((e) => e.kind === 'error').text, /ghost is not installed/);
});

test('entry rules: by priority, the main pack first among equals, then by name', () => {
  const m = mainPack();
  m.entry = [{ 'if': 'vip', goto: 'mill' }];
  const greeter = addon([{ text: 'T', goto: 'caravan' }], { entry: [{ 'if': 'quest=2', goto: 'caravan' }] });
  const V = vars();
  let c = conversation([['main', m], ['g', greeter]], 'N', { variables: V }).start();
  assert.equal(c.state.current.node, 'start', 'no rule passes');
  V.vars.set('g.quest', 2);
  c = conversation([['main', m], ['g', greeter]], 'N', { variables: V }).start();
  assert.equal(c.state.current.pack, 'g');
  assert.equal(c.state.current.node, 'caravan');
  V.vars.set('main.vip', 1);
  c = conversation([['main', m], ['g', greeter]], 'N', { variables: V }).start();
  assert.equal(c.state.current.node, 'mill', 'same priority: the main pack first');
  greeter.priority = 3;
  c = conversation([['main', m], ['g', greeter]], 'N', { variables: V }).start();
  assert.equal(c.state.current.pack, 'g', 'higher priority first');
  // without "hub" nodes, the hub is the node the main pack's own entry rules open with
  assert.equal(conversation([['main', m], ['g', addon([{ text: 'T', goto: 'caravan' }])]], 'N', { variables: V }).start().state.current.isHub, true);
});

test('the main pack: highest priority with a start node; ties by folder name', () => {
  const a = mainPack(); a.display_name = 'A';
  const b = mainPack(); b.display_name = 'B';
  assert.equal(conversation([['b', b], ['a', a]], 'N').start().main, 'a');
  b.priority = 1;
  const c = conversation([['b', b], ['a', a]], 'N').start();
  assert.equal(c.main, 'b');
  assert.equal(c.displayName, 'B');
});

test('only add-on packs: a plain hub with the topics and the exit option', () => {
  const one = addon([{ text: 'One', goto: 'caravan' }], { display_name: 'Witch', exit_text: 'Leave.' });
  const two = addon([{ text: 'Two', goto: 'caravan' }], { priority: 2 });
  const c = conversation([['one', one], ['two', two]], 'N').start();
  assert.equal(c.main, null);
  assert.equal(c.displayName, 'Witch');
  assert.equal(c.state.current.virtual, true);
  assert.equal(c.state.current.text, '');
  assert.deepEqual(optionTexts(c), ['Two', 'One', 'Leave.']);
  c.choose(2);
  assert.equal(c.state.current.pack, 'one');
  c.choose(1);                                   // @hub -> the plain hub
  assert.equal(c.state.current.virtual, true);
  c.choose(3);
  assert.equal(c.state.reason, 'end');
});

test('languages: text by the text language, voice by the voice language, with fallbacks', () => {
  const p = {
    npcs: ['N'], display_name: { en: 'Smith', 'pt-BR': 'Ferreiro' }, title: { en: 'Hernand|Forge', pt: ['Hernand', 'Forja'] },
    nodes: { start: { text: { en: 'Need something?', 'pt-BR': 'Precisa de algo?', es: '¿Necesitas algo?' },
      voice: { en: 'voice/en/start.wav', 'pt-BR': 'voice/pt/start.wav' },
      options: [{ text: { en: 'Goodbye.', 'pt-BR': 'Até logo.' }, end: true }] } }
  };
  let c = conversation([['p', p]], 'N', { textLang: 'pt-PT', voiceLang: 'ja' }).start();
  assert.equal(c.displayName, 'Ferreiro');
  assert.deepEqual(c.titleLines, ['Hernand', 'Forja']);
  assert.equal(c.state.current.text, 'Precisa de algo?');
  assert.equal(c.state.current.voice, 'voice/en/start.wav', 'no ja voice: en');
  assert.deepEqual(optionTexts(c), ['Até logo.']);
  c = conversation([['p', p]], 'N', { textLang: 'es-419', voiceLang: 'pt' }).start();
  assert.equal(c.state.current.text, '¿Necesitas algo?');
  assert.equal(c.state.current.voice, 'voice/pt/start.wav');
  assert.equal(L.localize({ fr: 'fr', de: 'de' }, 'ko'), 'de', 'no match and no en: the first code alphabetically');
});

test('native lines hide the text; with a voice they are skipped', () => {
  const p = { npcs: ['N'], nodes: { start: { text: 'Greetings.', native_line: 'Friendly_Hello', options: [{ text: 'Again', goto: 'start' }] } } };
  let c = conversation([['p', p]], 'N').start();
  assert.equal(c.state.current.nativeLine, 'Friendly_Hello');
  assert.equal(c.state.current.textHidden, true);
  c.choose(1);
  assert.equal(c.state.current.textHidden, false, 'going back shows the text');
  c = conversation([['p', p]], 'N', { native: false }).start();
  assert.equal(c.state.current.textHidden, false, 'native features off: the text is shown');
  p.nodes.start.voice = 'voice/x.wav';
  c = conversation([['p', p]], 'N').start();
  assert.equal(c.state.current.nativeLine, null);
  assert.equal(c.state.current.voice, 'voice/x.wav');
});

test('other_pack:var in conditions and actions', () => {
  const V = vars();
  const p = { npcs: ['N'], nodes: { start: { text: 'x', 'do': 'smith:met=1', options: [{ text: 'Known', 'if': 'smith:met', end: true }] } } };
  const c = conversation([['p', p]], 'N', { variables: V }).start();
  assert.equal(V.vars.get('smith.met'), 1);
  assert.deepEqual(optionTexts(c), ['Known']);
});

test('pages: one page at a time with the continue option, a voice and a gesture per page, back shows the last page', () => {
  const pack = { npcs: ['N'], nodes: {
    start: { text: 'Hi.', options: [{ text: 'Tell me.', goto: 'tale' }] },
    tale: { text: ['One.', 'Two.', 'Three.'], voice: ['voice/1.wav', '', 'voice/3.wav'], gesture: ['wave', '', 'point'], 'do': 'told+=1',
      options: [{ text: 'Again.', goto: 'start' }, { text: 'Wow.', goto: 'after' }] },
    after: { text: 'So.', options: [{ text: 'Back', goto: '@back' }] } } };
  const V = L.makeVariables(new Map(), { hour: 10, hoursSince: {} });
  const c = conversation([['p', pack]], 'N', { variables: V }).start();
  c.choose(1);
  let cur = c.state.current;
  assert.equal(c.currentText(), 'One.');
  assert.deepEqual(optionTexts(c), ['(Continue)']);
  assert.equal(cur.options[0].kind, 'continue');
  assert.deepEqual([cur.page, cur.pages, cur.voice, cur.gesture], [1, 3, 'voice/1.wav', 'OnSequencer_ActionOnce_Hello']);
  c.choose(1);
  cur = c.state.current;
  assert.deepEqual([c.currentText(), cur.page, cur.voice, cur.gesture], ['Two.', 2, null, null]);
  c.choose(1);
  cur = c.state.current;
  assert.deepEqual([c.currentText(), cur.voice, cur.gesture], ['Three.', 'voice/3.wav', 'OnSequencer_ActionOnce_Blame']);
  assert.deepEqual(optionTexts(c), ['Again.', 'Wow.']);
  assert.equal(V.read('p', 'told'), 1, 'do ran once');
  assert.equal(c.state.log.filter((e) => e.kind === 'page').length, 2);
  c.choose(2);
  c.choose(1);   // @back to tale
  cur = c.state.current;
  assert.deepEqual([c.currentText(), cur.page, cur.back], ['Three.', 3, true]);
  assert.deepEqual(optionTexts(c), ['Again.', 'Wow.']);
});

test('pages: continue_text, languages, a single voice belongs to the first page', () => {
  const pack = { npcs: ['N'], continue_text: { en: 'More', 'pt-BR': 'Mais' }, nodes: {
    start: { text: { en: ['E1', 'E2'], 'pt-BR': ['P1', 'P2', 'P3'] }, voice: 'voice/one.wav', options: [{ text: 'Ok', end: true }] } } };
  const c = conversation([['p', pack]], 'N', { textLang: 'pt-BR' }).start();
  assert.deepEqual([c.currentText(), c.state.current.pages, c.state.current.voice], ['P1', 3, 'voice/one.wav']);
  assert.deepEqual(optionTexts(c), ['Mais']);
  c.choose(1);
  assert.deepEqual([c.currentText(), c.state.current.voice], ['P2', null]);
  c.choose(0);
  assert.equal(c.state.reason, 'exit', 'Esc on a page leaves');
  const d = conversation([['p', { npcs: ['N'], nodes: { start: { text: ['a', 'b'], options: [] } } }]], 'N', { textLang: 'ja' }).start();
  assert.deepEqual(optionTexts(d), ['（続ける）'], 'the default continue text in the game language');
});
