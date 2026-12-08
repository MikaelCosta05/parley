// The game's NPC list (npcs.js): search, and the note for npcs entries that are not in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { L, NPCS, readPack } from './helpers.mjs';

const known = NPCS ? new Map(NPCS) : null;

test('search by in-game name, then internal name', { skip: !NPCS && 'npcs.js not found' }, () => {
  assert.deepEqual(L.searchNpcs(NPCS, 'elowen').results[0], ['NHW_Unique_Wisdom_Witch_Store', 'Elowen']);
  assert.equal(L.searchNpcs(NPCS, 'Wisdom_Witch').results[0][0], 'NHW_Unique_Wisdom_Witch_Store');
  assert.equal(L.searchNpcs(NPCS, 'NHM_Priest_Monk_100022').results[0][1], 'Aspirant');
  const strangers = L.searchNpcs(NPCS, 'stranger', 30);
  assert.ok(strangers.total >= 1416);
  assert.equal(strangers.results.length, 30);
  assert.ok(strangers.results.every((e) => e[1] === 'Stranger'), 'exact names first');
  assert.deepEqual(L.searchNpcs(NPCS, '   ').results, []);
  assert.deepEqual(L.searchNpcs(NPCS, 'zzzz-no-such-npc').results, []);
});

test('a search ranks names that start with the text before names that contain it', () => {
  const list = [['NHM_B', 'Old Ada'], ['NHM_A', 'Ada Marshell'], ['NHM_C', 'Ada'], ['NHM_Ada_X', 'Guard']];
  assert.deepEqual(L.searchNpcs(list, 'ada').results.map((e) => e[0]), ['NHM_C', 'NHM_A', 'NHM_B', 'NHM_Ada_X']);
});

test('npcs entries that are not in the game\'s list get a note, with a suggestion for typos', { skip: !NPCS && 'npcs.js not found' }, () => {
  const monk = readPack('example_monk');
  if (monk) assert.deepEqual(L.checkPack({ text: monk }, { packName: 'example_monk', knownNpcs: known }).issues, []);
  const r = L.checkPack({ data: { display_name: 'x', npcs: ['NHM_Priest_Monk_10002', 'NHM_Made_Up_Person_1'], nodes: { start: { text: 'x' } } } }, { knownNpcs: known });
  const notes = r.issues.filter((i) => i.code === 'npc-unknown');
  assert.equal(notes.length, 2);
  assert.ok(notes.every((i) => i.severity === 'note'), 'a note, not a warning: the list may be older than the game');
  assert.match(notes[0].suggestion, /^NHM_Priest_Monk_10002\d$/);
  assert.match(notes[0].message, /Aspirant/);
  assert.equal(notes[1].suggestion, undefined);
  assert.deepEqual(L.checkPack({ data: { npcs: ['NHM_Made_Up_Person_1'], nodes: { start: {} } } }).issues.filter((i) => i.code === 'npc-unknown'), [], 'no list, no note');
});
