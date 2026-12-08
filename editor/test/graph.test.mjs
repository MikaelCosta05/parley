// The Nodes tab: graph model, layout, renaming and duplicating nodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { L, readPack } from './helpers.mjs';

const monkText = readPack('example_monk');

test('graph model of the monk: entry box, cards, rows and targets', { skip: !monkText && 'example_monk not found' }, () => {
  const data = L.parseJson(monkText).value;
  const m = L.graphModel(data, { packName: 'example_monk' });
  assert.deepEqual(m.cards.map((c) => c.name), ['start', 'who', 'bless', 'place']);
  assert.deepEqual(m.boxes.map((b) => b.id), ['#entry']);
  assert.deepEqual(m.boxes[0].rows.map((r) => r.target.name), ['start']);
  const start = m.cards[0];
  assert.equal(start.variants, 4);
  assert.deepEqual(start.rows.map((r) => r.target.kind + ':' + (r.target.name || '')), ['node:who', 'node:bless', 'node:place', 'end:']);
  assert.equal(start.rows[1].hasIf, true);
});

test('special targets: @hub, @back, other pack, missing, end with goto', () => {
  const data = {
    npcs: ['N'],
    topics: [{ text: 'T', goto: 'a' }],
    entry: [{ 'if': 'x', goto: 'b' }],
    nodes: {
      start: { text: 'S', hub: true, options: [{ text: '1', goto: '@hub' }, { text: '2', goto: '@back' }, { text: '3', goto: 'other:n' }, { text: '4', goto: 'ghost' }, { text: '5', goto: 'a', end: true }, { topics: true }] },
      a: { text: 'A', variants: [{ options: [{ text: 'v', goto: 'b' }] }] },
      b: { text: 'B' },
      c: { text: 'C (unreached)' }
    }
  };
  const m = L.graphModel(data, { packName: 'me' });
  const start = m.cards[0];
  assert.equal(start.hub, true);
  assert.deepEqual(start.rows.map((r) => r.kind === 'marker' ? 'marker' : r.target.kind), ['hub', 'back', 'cross', 'missing', 'node', 'marker']);
  assert.equal(start.rows[4].target.endsAnyway, true);
  assert.deepEqual(m.cards[1].rows.map((r) => r.kind), ['header', 'option']);
  assert.deepEqual(m.boxes.map((b) => b.id), ['#entry', '#topics']);
  assert.deepEqual(m.boxes[0].rows.map((r) => r.target.name), ['b', 'start']);

  const lay = L.layoutGraph(m);
  assert.deepEqual(lay.unreached, ['c']);
  assert.equal(lay.layers.start, 1);
  assert.equal(lay.layers.a, 1);
  assert.equal(lay.layers.b, 1);
  // no two cards overlap
  const all = m.boxes.concat(m.cards);
  const rect = (c) => {
    const p = lay.positions[c.id];
    return { x: p.x, y: p.y, w: c.virtual ? L.CARD.boxWidth : L.CARD.width, h: L.cardHeight(c) };
  };
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = rect(all[i]), b = rect(all[j]);
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!overlap, all[i].id + ' overlaps ' + all[j].id);
    }
  }
  // the unreached band is below everything else
  const bottom = Math.max(...all.filter((c) => c.id !== 'c').map((c) => rect(c).y + rect(c).h));
  assert.ok(rect(m.cards[3]).y > bottom);
});

test('columns go left to right by distance from the entry', { skip: !monkText && 'example_monk not found' }, () => {
  const m = L.graphModel(L.parseJson(monkText).value, { packName: 'example_monk' });
  const lay = L.layoutGraph(m);
  assert.deepEqual([lay.layers.start, lay.layers.who, lay.layers.bless, lay.layers.place], [1, 2, 2, 2]);
  assert.ok(lay.positions.start.x > lay.positions['#entry'].x);
  assert.ok(lay.positions.who.x > lay.positions.start.x);
  assert.equal(lay.positions.who.x, lay.positions.place.x, 'same column, same x');
  assert.ok(lay.positions.who.y < lay.positions.bless.y && lay.positions.bless.y < lay.positions.place.y, 'in the order of the options');
});

test('renaming a node updates every goto that names it', () => {
  const data = {
    npcs: ['N'],
    entry: [{ 'if': 'x', goto: 'old' }],
    topics: [{ text: 't', goto: 'old' }, { text: 'u', goto: 'me:old' }],
    nodes: {
      start: { text: 's', options: [{ text: 'a', goto: 'old' }, { text: 'b', goto: 'start' }], variants: [{ options: [{ text: 'v', goto: 'old' }] }] },
      old: { text: 'o', options: [{ text: 'self', goto: 'old' }, { text: 'other pack', goto: 'other:old' }] },
      last: { text: 'l' }
    }
  };
  assert.equal(L.countReferences(data, 'old', 'me'), 6);
  const n = L.renameNode(data, 'old', 'new', 'me');
  assert.equal(n, 6);
  assert.deepEqual(L.orderedKeys(data.nodes), ['start', 'new', 'last'], 'the node keeps its place');
  assert.equal(data.entry[0].goto, 'new');
  assert.deepEqual(data.topics.map((t) => t.goto), ['new', 'me:new']);
  assert.equal(data.nodes.start.options[0].goto, 'new');
  assert.equal(data.nodes.start.variants[0].options[0].goto, 'new');
  assert.equal(data.nodes.new.options[0].goto, 'new');
  assert.equal(data.nodes.new.options[1].goto, 'other:old', 'another pack\'s node of the same name is left alone');
  assert.throws(() => L.renameNode(data, 'new', 'last', 'me'), /already exists/);
});

test('duplicating a node puts the copy right after it, with a free name', () => {
  const data = { npcs: [], nodes: { start: { text: 's', options: [{ text: 'a' }] }, b: {} } };
  const name = L.duplicateNode(data, 'start');
  assert.equal(name, 'start_copy');
  assert.deepEqual(L.orderedKeys(data.nodes), ['start', 'start_copy', 'b']);
  assert.notEqual(data.nodes.start_copy.options, data.nodes.start.options, 'a deep copy');
  assert.equal(L.duplicateNode(data, 'start'), 'start_copy_2');
});

test('templates pass the check except for the empty npcs list', () => {
  for (const t of [L.templates.main(), L.templates.addon()]) {
    const r = L.checkPack({ data: t }, { packName: 'new_pack' });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.warnings.map((w) => w.code), ['npcs-empty']);
  }
});
