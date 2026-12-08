// Shared by the tests: loads the editor's classic scripts (i18n.js, npcs.js, pack-logic.js, mod-export.js) into this
// realm, like the page does, and finds the repository files.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const editorDir = path.resolve(here, '..');
export const repoDir = path.resolve(editorDir, '..');

function load(file) { vm.runInThisContext(fs.readFileSync(path.join(editorDir, file), 'utf8'), { filename: file }); }
if (!globalThis.ParleyLogic) {
  if (!globalThis.window) globalThis.window = globalThis;   // npcs.js sets window.PARLEY_NPCS
  load('i18n.js');
  if (fs.existsSync(path.join(editorDir, 'npcs.js'))) load('npcs.js');
  load('pack-logic.js');
  load('mod-export.js');
}
export const L = globalThis.ParleyLogic;
export const E = globalThis.ParleyExport;
export const I = globalThis.ParleyI18n;
export const NPCS = globalThis.PARLEY_NPCS || null;

export function readRepoFile(rel) {
  const p = path.join(repoDir, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

// The example packs. elowen is private (git-ignored), so it may be missing on other machines.
export function readPack(name) { return readRepoFile(path.join('packs', name, 'dialogue.json')); }

// A compact, key-ordered form for comparing data and key order.
export function canonical(value) { return L.stringify(value, 0); }

export function conversation(packs, npc, extra = {}) {
  const variables = extra.variables || L.makeVariables(new Map(), { hour: 10, hoursSince: {} });
  return L.createConversation(Object.assign({
    packs: packs.map(([name, data]) => ({ name, data })),
    npc,
    variables,
    randomInt: () => 1
  }, extra, { variables }));
}

// Texts of the options on screen.
export function optionTexts(c) { return c.state.current ? c.state.current.options.map((o) => c.optionText(o)) : []; }

// A Python interpreter (python -I) for reading files back with an independent implementation; null if none.
export const python = (() => {
  for (const c of [process.env.PARLEY_PYTHON, 'python', 'python3', 'py'].filter(Boolean)) {
    try { if (spawnSync(c, ['-I', '-c', 'print(1)'], { encoding: 'utf8' }).status === 0) return c; } catch { /* not there */ }
  }
  return null;
})();
export function runPython(code, args = []) {
  const r = spawnSync(python, ['-I', '-c', code, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('python failed: ' + r.stderr);
  return r.stdout;
}
