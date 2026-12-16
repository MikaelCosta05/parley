// Conditions, actions, variants, languages and the pack check must behave exactly like the engine (bsx/parley/main.lua
// and lib/*.lua). Two layers:
//  1. the engine code pack-logic.js was written from is still there (fails if the engine changes it);
//  2. when a Lua interpreter is available, the engine's own functions are cut out of main.lua (and lib/check.lua is
//     loaded with require) and run on a corpus, and every result is compared with pack-logic.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { L, I, readRepoFile, repoDir } from './helpers.mjs';

const mainLua = readRepoFile('bsx/parley/main.lua');
const tablesLua = readRepoFile('bsx/parley/lib/tables.lua');
const checkLua = readRepoFile('bsx/parley/lib/check.lua');

test('the engine still reads conditions and actions the way pack-logic.js copies', { skip: !mainLua && 'main.lua not found' }, () => {
  assert.ok(mainLua.includes('local function isVarName(v) return #v > 0 and #v <= 128 and v:match("^[%w_:%.]+$") ~= nil end'), 'isVarName');
  assert.ok(mainLua.includes('if #cond > 256 then return nil end'), 'long conditions cannot be read');
  assert.ok(mainLua.includes('cond = cond:gsub("%s", "")'), 'conditions drop %s whitespace');
  assert.ok(mainLua.includes('local at = cond:find("[!<>=]")'), 'the comparison starts at the first operator character');
  assert.ok(mainLua.includes('if #action > 256 then return nil end'), 'long actions cannot be read');
  assert.ok(mainLua.includes('local eq = action:find("=", 1, true)'), 'actions split at the first "="');
  assert.ok(/local COMPARISONS = \{\["="\] = true, \["=="\] = true, \["!="\] = true, \[">="\] = true, \["<="\] = true, \[">"\] = true,\s+\["<"\] = true\}/.test(mainLua), 'known comparisons');
  assert.ok(mainLua.includes('local truthy = v ~= 0 and v ~= "" and v ~= "0"'), 'truthiness');
  assert.ok(mainLua.includes('if var:find(":", 1, true) then return "parley." .. var:gsub(":", ".") end'), 'other_pack:var');
  assert.ok(mainLua.includes('or DEFAULT_GOODBYE, ["end"] = true}'), 'the default exit text comes from DEFAULT_GOODBYE');
});

test('dialogue types, AI events, gestures and default texts match lib/tables.lua and the spec', { skip: !tablesLua && 'lib/tables.lua not found' }, () => {
  const block = (start) => { const a = tablesLua.indexOf(start); return tablesLua.slice(a, tablesLua.indexOf('\n}', a)); };
  const types = {};
  for (const m of block('local DIALOG_TYPES = {').matchAll(/(\w+) = (\d+)/g)) types[m[1]] = Number(m[2]);
  assert.deepEqual(types, L.DIALOG_TYPES);
  const events = [...block('local AI_EVENTS = {').matchAll(/(On\w+) = \d+/g)].map((m) => m[1]);
  assert.deepEqual(events.slice().sort(), L.AI_EVENTS.slice().sort());
  const gestures = {};
  for (const m of block('local GESTURES = {').matchAll(/(\w+) = "(\w+)"/g)) gestures[m[1]] = m[2];
  assert.deepEqual(gestures, L.GESTURES);
  const goodbye = {};
  const g = tablesLua.slice(tablesLua.indexOf('local DEFAULT_GOODBYE = {'), tablesLua.indexOf('local DEFAULT_TALK'));
  for (const m of g.matchAll(/(?:\["([\w-]+)"\]|(\w+)) = "([^"]*)"/g)) goodbye[m[1] || m[2]] = m[3];
  assert.deepEqual(goodbye, L.DEFAULT_GOODBYE);
  const cont = {};
  const ct = tablesLua.slice(tablesLua.indexOf('local DEFAULT_CONTINUE = {'), tablesLua.indexOf('return {', tablesLua.indexOf('local DEFAULT_CONTINUE')));
  for (const m of ct.matchAll(/(?:\["([\w-]+)"\]|(\w+)) = "([^"]*)"/g)) cont[m[1] || m[2]] = m[3];
  assert.deepEqual(cont, L.DEFAULT_CONTINUE);
  assert.ok(checkLua.includes('local LONG_PAGE = ' + L.LONG_PAGE + ' '), 'the long-page limit matches lib/check.lua');
  const spec = readRepoFile('docs/PACK_FORMAT.md');
  if (spec) {
    const a = spec.slice(spec.indexOf('## Appendix A'), spec.indexOf('## Appendix B'));
    const specTypes = {};
    for (const m of a.matchAll(/(\w+) = (\d+)/g)) specTypes[m[1]] = Number(m[2]);
    assert.deepEqual(specTypes, L.DIALOG_TYPES);
    const b = spec.slice(spec.indexOf('## Appendix B'));
    assert.deepEqual([...new Set([...b.matchAll(/\bOn\w+/g)].map((m) => m[0]))].sort(), L.AI_EVENTS.slice().sort());
  }
});

// ---- running the engine's own functions ----------------------------------------------------------------------------
function findLua() {
  const candidates = [process.env.PARLEY_LUA, 'E:/msys64/ucrt64/bin/lua.exe', 'lua', 'lua5.4', 'lua54'].filter(Boolean);
  for (const c of candidates) {
    try { if (spawnSync(c, ['-v'], { encoding: 'utf8' }).status === 0) return c; } catch { /* not there */ }
  }
  return null;
}
const lua = mainLua ? findLua() : null;

function luaLit(v) {
  if (typeof v === 'string') {
    return '"' + [...Buffer.from(v, 'utf8')].map((b) => (b >= 32 && b < 127 && b !== 34 && b !== 92) ? String.fromCharCode(b) : '\\' + String(b).padStart(3, '0')).join('') + '"';
  }
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return '{' + v.map(luaLit).join(', ') + '}';
  if (v && typeof v === 'object') return '{' + Object.keys(v).map((k) => '[' + luaLit(k) + '] = ' + luaLit(v[k])).join(', ') + '}';
  return 'nil';
}

function cut(from, to) {
  const a = mainLua.indexOf(from), b = mainLua.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'main.lua section ' + from);
  return mainLua.slice(a, b);
}

const PRELUDE = [
  'package.path = ' + luaLit(path.join(repoDir, 'bsx', 'parley', '?.lua').replace(/\\/g, '/')) + ' .. ";" .. package.path',
  'local store = {}',
  'bsx = { save = { get = function(k) return store[k] end, set = function(k, v) store[k] = v return true end } }',
  'local HOUR = 8',
  'game = { time = function() return { day = 100, hour = HOUR, minute = 0, second = 0, millisecond = 0 } end }',
  'local function log(t) end'
];

function runLuaScript(body) {
  const r = spawnSync(lua, ['-'], { input: body, encoding: 'utf8' });
  assert.equal(r.status, 0, 'Lua failed: ' + r.stderr);
  return r.stdout.split(/\r?\n/);
}

function runLua(cases, seq) {
  const script = PRELUDE.concat([
    cut('-- ---- languages', 'local function tr(v)'),
    cut('local function saveKey(pack, var)', '-- ---- native lines'),
    cut('local lastVariant = {}', '-- Topics of all the NPC'),
    'local SEQ = ' + luaLit(seq),
    'local si = 0',
    'math.random = function(n) si = si + 1 local r = SEQ[si] or 1 return ((r - 1) % n) + 1 end',
    'local pack = { name = "p" }',
    'local function show(v)',
    '  if v == nil then return "nil" end',
    '  if type(v) == "string" then return "s:" .. v end',
    '  if type(v) == "number" then return "n:" .. string.format("%.17g", v) end',
    '  return type(v) .. ":" .. tostring(v)',
    'end',
    'local CASES = ' + luaLit(cases),
    'for _, c in ipairs(CASES) do',
    '  local op = c[1]',
    '  if op == "if" then print(tostring(test(pack, c[2])))',
    '  elseif op == "parse" then local p = parseCondition(c[2]) print(p and ((p.op and (p.var .. "|" .. p.op .. "|" .. p.value)) or ((p.negate and "!" or "") .. p.var)) or "nil")',
    '  elseif op == "parseAction" then local p = parseAction(c[2]) print(p and (p.var .. "|" .. p.op .. "|" .. p.value) or "nil")',
    '  elseif op == "do" then run(pack, c[2]) print("ok")',
    '  elseif op == "get" then print(show(store[c[2]]))',
    '  elseif op == "set" then store[c[2]] = c[3] print("ok")',
    '  elseif op == "hour" then HOUR = c[2] print("ok")',
    '  elseif op == "pick" then local r = pickVariant(pack, "p/" .. c[2], c[3]) print(show(r.text))',
    '  elseif op == "lang" then print(show(pick(c[2], c[3])))',
    '  end',
    'end'
  ]).join('\n');
  return runLuaScript(script).slice(0, cases.length);
}

function runJs(cases, seq) {
  const vars = new Map();
  const auto = { hour: 8, hoursSince: {} };
  let lastTalk = 0;
  const now = () => 100 * 24 + auto.hour;
  const sync = () => { auto.hoursSince.p = lastTalk === 0 ? 99999 : Math.max(0, Math.floor(now() - lastTalk)); };
  sync();
  const V = L.makeVariables(vars, auto);
  let si = 0;
  const randomInt = (n) => { const r = seq[si++] ?? 1; return ((r - 1) % n) + 1; };
  const lastVariant = {};
  const show = (v) => v === undefined ? 'nil' : typeof v === 'string' ? 's:' + v : typeof v === 'number' ? 'n:' + v : typeof v + ':' + v;
  return cases.map((c) => {
    const [op, a, b] = c;
    if (op === 'if') return String(L.evalCondition(a, (n) => V.read('p', n)));
    if (op === 'parse') { const p = L.parseCondition(a); return p.kind === 'compare' ? p.name + '|' + p.op + '|' + p.value : p.kind === 'flag' ? (p.negate ? '!' : '') + p.name : 'nil'; }
    if (op === 'parseAction') { const p = L.parseAction(a); return p.kind === 'action' ? p.name + '|' + p.op + '|' + p.value : 'nil'; }
    if (op === 'do') { L.runActions(a, (n) => V.read('p', n), (n, v) => V.write('p', n, v)); return 'ok'; }
    if (op === 'get') { const k = a.replace(/^parley\./, ''); return show(vars.has(k) ? vars.get(k) : undefined); }
    if (op === 'set') { if (a === 'parley.p._last_talk') { lastTalk = b; sync(); } else vars.set(a.replace(/^parley\./, ''), b); return 'ok'; }
    if (op === 'hour') { auto.hour = a; sync(); return 'ok'; }
    if (op === 'pick') return show(L.pickVariantOf(b, 'p/' + a, (cond) => L.evalCondition(cond, (n) => V.read('p', n)), randomInt, lastVariant).node.text);
    if (op === 'lang') return show(L.localize(a, b));
    throw new Error(op);
  });
}

function sameOutput(luaLine, jsLine, c) {
  if (luaLine !== undefined && luaLine.startsWith('n:') && jsLine.startsWith('n:')) {
    const num = (s) => s === 'inf' ? Infinity : s === '-inf' ? -Infinity : parseFloat(s);
    assert.equal(num(jsLine.slice(2)), num(luaLine.slice(2)), JSON.stringify(c));
  } else assert.equal(jsLine, luaLine, JSON.stringify(c));
}

const LONG_NAME = 'n'.repeat(129);
const CONDITIONS = [
  'met', '!met', 'met=1', 'met==1', 'met!=1', 'met>=1', 'met<=0', 'met>0', 'met<1', 'mood=happy', 'mood!=happy',
  'mood>3', 'trust>=3', 'trust >= 3', ' trust>=3 ', 'trust\t>=\n3', 'trust>=', 'trust=>3', 'trust<>3', 'trust=!3',
  'trust>=-3', 'trust>-4', 'trust<=5.0', 'trust=5', 'trust=5.0', 'trust=05', 'trust=+5', 'trust=0x5', 'trust>=1e0',
  'trust<1e1', 'trust=five', 'a.b:c', 'a.b:c=7', 'other:met', 'other:met=1', '!other:met', 'x=0x10', 'x=16', 'x>=1e1',
  'x=.5', 'x=5.', 'x=0x', 'x=1e', '!', '', '!!met', 'met!', 'me t', '_hour>=5', '_hour<12', '_hour=8',
  '_hours_since>=2', '_hours_since<2', '_hours_since=99999', '_talks=0', 'n=-3', 'n>-4', 'name=\u00c1lvaro',
  'name!=\u00c1lvaro', 'n\u00e3ome', 'x==', 'x===16', 'x!==16', 'z<=-0', 'a=b=c', 'f=1.5', 'f>1.49', 'f=1.50',
  'big>=1e19', 'h=16', 'k=7', 'k=007', 'empty', 'empty=', 'q=2', 'w=100', 'w=1e2', 'inf=inf', 'inf>=1e308',
  'sp=veryhappy', 'sp=very happy', 'zero', 'zero=0', 'zstr', 'zstr=0', '!=3', '=3', '!a=b', 'a!', 'a!=', '<3',
  LONG_NAME, LONG_NAME + '=1', 'x=' + 'y'.repeat(260), ' '.repeat(250) + 'met', ' '.repeat(260) + 'met',
  ['met', 'trust>=3'], ['met', '!met'], [], ['met', ['trust>=3', 'mood=happy']],
  5, 1.5, true, false, { a: 1 }
];
const ACTIONS = [
  'met=1', 'mood=happy', 'trust=5', 'trust+=1', 'trust-=2', 'trust+=abc', 'x==1', 'x=', '=1', 'x =  0x10',
  'other:met=1', 'a.b:c=7', 'y+=1.5', 'z=0x1F', 'w=1e2', 'name=\u00c1lvaro', 'n=-3', 't=+3', 'q-=-2', 'k=007',
  'big=12345678901234567890', 'h=0x10', 'f=1.5', 'inf=1e400', 'sp=very happy', 'zero=0', 'zstr=00',
  ['a=1', 'b+=a', 'c-=1'], 5, true, { x: 'y=1' }, ['m+=1', 'm+=1', 'm-=0.5'], 'a+-=1', '+=1', 'u==', LONG_NAME + '=1',
  'long=' + 'v'.repeat(260)
];
const KEYS = ['met', 'mood', 'trust', 'x', 'other.met', 'a.b.c', 'y', 'z', 'w', 'name', 'n', 't', 'q', 'k', 'big', 'h',
  'f', 'inf', 'sp', 'zero', 'zstr', 'a', 'b', 'c', 'm', 'p.y', '5', 'true', 'u', 'long'].map((k) => k.includes('.') ? 'parley.' + k : 'parley.p.' + k);

test('conditions and actions give the same results as main.lua', { skip: !lua && 'no Lua interpreter (set PARLEY_LUA)' }, () => {
  const cases = [];
  CONDITIONS.forEach((c) => { cases.push(['parse', c]); cases.push(['if', c]); });
  ACTIONS.forEach((a) => { if (typeof a === 'string') cases.push(['parseAction', a]); cases.push(['do', a]); });
  KEYS.forEach((k) => cases.push(['get', k]));
  CONDITIONS.forEach((c) => cases.push(['if', c]));
  cases.push(['set', 'parley.p._last_talk', 100 * 24 + 8 - 3]);
  ['_hours_since>=2', '_hours_since<2', '_hours_since=3'].forEach((c) => cases.push(['if', c]));
  cases.push(['hour', 22]);
  ['_hours_since=17', '_hour>=20', '_hour<12'].forEach((c) => cases.push(['if', c]));
  cases.push(['set', 'parley.p.mood', 'sad'], ['set', 'parley.p.trust', '7'], ['set', 'parley.p.zero', 0.0]);
  ['mood=happy', 'mood!=happy', 'trust>5', 'trust=7', 'zero', '!zero'].forEach((c) => cases.push(['if', c]));
  const luaOut = runLua(cases.map((c) => c[0] === 'parse' && typeof c[1] !== 'string' && typeof c[1] !== 'number' && typeof c[1] !== 'boolean' ? ['if', c[1]] : c), []);
  const jsOut = runJs(cases.map((c) => c[0] === 'parse' && typeof c[1] !== 'string' && typeof c[1] !== 'number' && typeof c[1] !== 'boolean' ? ['if', c[1]] : c), []);
  assert.equal(jsOut.length, luaOut.length);
  cases.forEach((c, i) => sameOutput(luaOut[i], jsOut[i], c));
});

test('variants are picked like main.lua (random order, never the last one twice)', { skip: !lua && 'no Lua interpreter (set PARLEY_LUA)' }, () => {
  const node = {
    text: 'base',
    variants: [
      { 'if': 'met', text: 'v1' },
      { 'if': '!met', text: 'v2' },
      { text: 'v3' },
      { 'if': 'trust>=3', text: 'v4' },
      'not an object',
      { 'if': ['met', 'trust>=3'], text: 'v6' }
    ]
  };
  const none = { text: 'plain', variants: [{ 'if': 'never', text: 'nope' }] };
  const single = { text: 'one', variants: [{ 'if': 'met', text: 'only' }, { 'if': 'never', text: 'nope' }] };
  const noText = { text: 'keep', variants: [{ gesture: false }] };
  const cases = [];
  for (let i = 0; i < 8; i++) cases.push(['pick', 'start', node]);
  cases.push(['do', ['met=1', 'trust=4']]);
  for (let i = 0; i < 12; i++) cases.push(['pick', 'start', node]);
  for (let i = 0; i < 3; i++) cases.push(['pick', 'none', none]);
  for (let i = 0; i < 3; i++) cases.push(['pick', 'single', single]);
  cases.push(['pick', 'notext', noText]);
  const seq = [1, 2, 3, 1, 1, 2, 3, 3, 2, 1, 2, 1, 3, 3, 3, 2, 2, 1, 4, 1, 2, 3, 1, 2, 2, 2, 1, 1, 1];
  const luaOut = runLua(cases, seq);
  const jsOut = runJs(cases, seq);
  cases.forEach((c, i) => sameOutput(luaOut[i], jsOut[i], c[0] + ' ' + c[1] + ' #' + i));
});

test('language tables pick the same text as main.lua', { skip: !lua && 'no Lua interpreter (set PARLEY_LUA)' }, () => {
  const tables = [
    { en: 'en', 'pt-BR': 'ptbr', es: 'es' }, { 'pt-BR': 'ptbr', 'pt-PT': 'ptpt' }, { pt: 'pt', 'pt-BR': 'ptbr', en: 'en' },
    { 'PT-br': 'upper', de: 'de' }, { fr: 'fr', de: 'de', ja: 'ja' }, { EN: 'EN', zh: 'zh' }, { 'zh-CN': 'cn', 'zh-TW': 'tw' },
    { 'es-419': 'latam', es: 'es' }, { 'es-419': 'latam', 'es-ES': 'spain' }, { b: 'b', A: 'A', a: 'a' }, { '419': 'num', en: 'en' },
    L.DEFAULT_GOODBYE
  ];
  const langs = ['en', 'pt-BR', 'pt', 'PT-BR', 'pt-PT', 'es', 'es-419', 'es-MX', 'zh-HK', 'ja', 'ko', 'de', 'x', '419', ''];
  const cases = [];
  tables.forEach((x) => langs.forEach((l) => cases.push(['lang', x, l])));
  cases.push(['lang', 'plain', 'pt-BR']);
  const luaOut = runLua(cases, []);
  const jsOut = runJs(cases, []);
  cases.forEach((c, i) => sameOutput(luaOut[i], jsOut[i], c));
});

// ---- the pack check: lib/check.lua against checkPack -----------------------------------------------------------------
const CHECK_PACKS = {
  flawed: {
    format: 1, display_name: 'X', npcs: ['NHM_A', 5, ''], dispaly_name: 'typo', ctrl_menu: true, priority: 'high',
    nodes: {
      start: { text: 'Hi', gestrue: 'wave', gesture: 'wav', 'do': ['met=1', 'x==1', 'y+=abc', 'zz', '_talks=3', 'other:_x=1'],
        variants: [{ 'if': 'a<>3', text: 'v', native_line: 'Friendly_Helo', hub: true }, { 'if': ['_hours_since>=2', 'trust>='] }],
        options: [
          { text: 'a', goto: 'tw0' }, { text: 'b', goto: 'two', end: true }, { text: 'c', goto: '@hub' }, { goto: 'two' },
          { text: 'd', 'if': ['met', 'trust >= 3', 'x==', '!=3', 'n\u00e3ome'], goot: 'x' }, { topics: true },
          { text: 'e', goto: 'other:node' }, { text: 'f', goto: 'me:two' }, { text: 'g', goto: 5 }, { text: 'h', goto: '' }
        ] },
      two: { text: 'Two', mouth: ['Hello', 'Thnak', 4], volume: 'loud', native_line: 999, options: [{ text: 'Back', goto: 'start' }] },
      lonely: { text: { en: 'x', 'pt-BR': 7 }, voice: { en: 'voice/a.wav' } },
      viaHub: { text: 'menu', hub: true, options: [{ text: 'bye', end: true }] },
      afterEnd: { text: 'e' },
      broken: 'not an object'
    },
    entry: [{ 'if': 'quest=2', goto: 'nowhere' }, { goto: 'afterEnd', iff: 'x' }],
    topics: [{ text: 'T', goto: 'two', npcs: ['NHM_B'] }, { goto: 'missing_topic' }, { text: 'T2', goto: 'afterEnd', end: true }],
    stance: 'dance', on_approach: { voice: 'voice/hey.wav', 'if': 'x>', volumen: 1 }, after_combat: 'nope'
  },
  addon: { format: 1, npcs: [], nodes: { caravan: { text: 'Rumours.', options: [{ text: 'Ok', goto: '@hub' }] } } },
  pages: {
    format: 1, npcs: ['N'], continue_text: { en: 'More', 'pt-BR': 'Mais' },
    nodes: {
      start: { text: ['One.', { en: 'Two.', de: 'Zwei.' }, 'Three.'], voice: ['a.wav', '', 'c.wav', 'd.wav'], gesture: ['wave', 'wavee', ''],
        options: [{ text: 'On', goto: 'lang' }] },
      lang: { text: { en: ['A', 'B'], 'pt-BR': ['A', 'B', 'C'] }, voice: { en: ['a.wav', 'b.wav', 'c.wav'] }, gesture: ['point', 'thank', 'angry'],
        options: [{ text: 'On', goto: 'long' }] },
      long: { text: 'word '.repeat(80), variants: [{ text: ['短い', '長い'.repeat(200)], gesture: ['thank', 'thank', 'thank'] }], options: [{ text: 'On', goto: 'empty' }] },
      empty: { text: [], options: [{ text: 'Back', goto: 'start' }] }
    }
  },
  addonRule: { format: 1, npcs: ['N'], entry: [{ goto: 'caravan' }], nodes: { caravan: { text: 'R', options: [{ text: 'Ok', goto: '@hub' }] } } }
};

function engineReport(name, data) {
  const script = PRELUDE.concat([
    'local TABLES = require("lib.tables")',
    cut('-- ---- languages', 'local function tr(v)'),
    cut('local function saveKey(pack, var)', '-- ---- native lines'),
    'local DIALOG_TYPES = TABLES.DIALOG_TYPES',
    cut('-- ---- gestures', '-- ---- voice files'),
    'local CHECK = require("lib.check")({parseCondition = parseCondition, parseAction = parseAction, gestureHash = gestureHash, isLangTable = isLangTable, DIALOG_TYPES = DIALOG_TYPES})',
    'local pack = ' + luaLit(data),
    'pack.name = ' + luaLit(name),
    'local refs = {}',
    'local function add(level, text) print(level .. "\\t" .. text) end',
    'CHECK.checkPack(pack, add, refs)',
    'local reached = CHECK.unreachable(refs, {[pack.name] = pack})',
    'local names = {}',
    'for node, body in pairs(pack.nodes) do if type(body) == "table" and not reached[pack.name .. "/" .. node] then names[#names + 1] = node end end',
    'table.sort(names)',
    'for _, n in ipairs(names) do print("unreachable\\t" .. n) end'
  ]).join('\n');
  return runLuaScript(script).filter(Boolean).map((l) => l.split('\t'));
}

// What both sides found, as comparable sets.
function engineFindings(lines) {
  const f = { unknownField: [], badCondition: [], badAction: [], reserved: [], missingGoto: [], unreachable: [], gesture: [], dialogType: [], noText: 0, gotoEnd: 0, gotoType: 0, longText: [], pagesExtra: [], pagesEmpty: 0 };
  for (const [level, text] of lines) {
    let m;
    if (level === 'unreachable') f.unreachable.push(text);
    else if ((m = /unknown field "([^"]+)"/.exec(text))) f.unknownField.push(m[1]);
    else if ((m = /condition "(.*)" cannot be read/.exec(text))) f.badCondition.push(m[1]);
    else if ((m = /action "(.*)" cannot be read/.exec(text))) f.badAction.push(m[1]);
    else if ((m = /action "(.*)" changes a name reserved/.exec(text))) f.reserved.push(L.parseAction(m[1]).name);
    else if ((m = /goto "(.*)" names a node that does not exist/.exec(text))) f.missingGoto.push(m[1]);
    else if ((m = /unknown (?:gesture|stance) "(.*)"/.exec(text))) f.gesture.push(m[1]);
    else if ((m = /unknown dialogue type "(.*)"/.exec(text))) f.dialogType.push(m[1]);
    else if (/: no text$/.test(text)) f.noText++;
    else if (/has both goto and end/.test(text)) f.gotoEnd++;
    else if (/goto is not a node name/.test(text)) f.gotoType++;
    else if ((m = /is long \((\d+) characters\)/.exec(text))) f.longText.push(Number(m[1]));
    else if ((m = /: (voice|gesture) has \d+ entries but the text has/.exec(text))) f.pagesExtra.push(m[1]);
    else if (/the list of pages is empty/.test(text)) f.pagesEmpty++;
  }
  for (const k of Object.keys(f)) if (Array.isArray(f[k])) f[k].sort();
  return f;
}
function editorFindings(r) {
  const f = { unknownField: [], badCondition: [], badAction: [], reserved: [], missingGoto: [], unreachable: [], gesture: [], dialogType: [], noText: 0, gotoEnd: 0, gotoType: 0, longText: [], pagesExtra: [], pagesEmpty: 0 };
  for (const i of r.issues) {
    if (i.code === 'unknown-field') f.unknownField.push(i.field);
    else if (i.key === 'chk.condInvalid' || i.key === 'chk.condOp') f.badCondition.push(i.params.cond);
    else if (i.key === 'chk.actionInvalid') f.badAction.push(i.params.action);
    else if (i.key === 'chk.reservedWrite') f.reserved.push(i.params.name);
    else if (i.key === 'chk.gotoMissing') f.missingGoto.push(i.params.target);
    else if (i.key === 'chk.entryNoStart') f.missingGoto.push('start');
    else if (i.key === 'chk.unreachable' || i.key === 'chk.unreachableAddon') f.unreachable.push(i.params.name);
    else if (i.key === 'chk.gestureUnknown') f.gesture.push(i.params.name);
    else if (i.key === 'chk.mouthUnknown' || i.key === 'chk.nativeUnknown') f.dialogType.push(i.params.name);
    else if (i.key === 'chk.optionNoText' || i.key === 'chk.topicNoText') f.noText++;
    else if (i.key === 'chk.gotoEnd') f.gotoEnd++;
    else if (i.key === 'chk.gotoType' || i.key === 'chk.gotoEmpty') f.gotoType++;
    else if (i.key === 'chk.textLong') f.longText.push(i.params.n);
    else if (i.key === 'chk.pagesExtra') f.pagesExtra.push(i.params.field);
    else if (i.key === 'chk.pagesEmpty') f.pagesEmpty++;
  }
  for (const k of Object.keys(f)) if (Array.isArray(f[k])) f[k].sort();
  return f;
}

test('the pack check finds what the engine\'s lib/check.lua finds', { skip: (!lua || !checkLua) && 'no Lua interpreter or lib/check.lua' }, () => {
  I.setLanguage('en');
  for (const [name, data] of Object.entries(CHECK_PACKS)) {
    const engine = engineFindings(engineReport(name, data));
    const editor = editorFindings(L.checkPack({ data: JSON.parse(JSON.stringify(data)) }, { packName: name }));
    // the engine checks the reserved name of actions it can read; "x==1" sets x to "=1" for both
    assert.deepEqual(editor, engine, name);
  }
});
