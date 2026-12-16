/* Parley pack editor: the page (Pack, Nodes, Check and Preview screens, export of the finished mod). The pure logic
 * is in pack-logic.js (window.ParleyLogic) and mod-export.js (window.ParleyExport); every text for people comes from
 * i18n.js (window.ParleyI18n). Classic script: works from file:// and from a web server; no network access. */
(function () {
  'use strict';
  var L = window.ParleyLogic;
  var E = window.ParleyExport;
  var I = window.ParleyI18n;
  var t = I.t;
  var STORE = 'parley-editor.';

  // ---------------------------------------------------------------------------------------------------------------
  // Example packs, embedded so "#demo" works from file:// (a page there cannot read files next to it)
  // ---------------------------------------------------------------------------------------------------------------
  var DEMO_MONK = `{
  "format": 1,
  "display_name": "Monk",
  "npcs": ["NHM_Priest_Monk_100022", "NHM_Priest_Monk_100023"],
  "exit_text": "Farewell.",
  "nodes": {
    "start": {
      "text": "Peace be with you, traveller.",
      "gesture": "wave",
      "variants": [
        { "if": ["_hours_since>=2", "_hour>=5", "_hour<12"], "text": "Good morning. The bells rang early today." },
        { "if": ["_hours_since>=2", "_hour>=20"], "text": "It is late to be wandering. What troubles you?" },
        { "if": ["_hours_since>=2", "blessed"], "text": "Ah, the one I blessed. I hope it still keeps you safe." },
        { "if": "_hours_since<2", "text": "Back so soon? Speak, I am listening.", "gesture": false }
      ],
      "options": [
        { "text": "Who are you?", "goto": "who" },
        { "text": "Could you bless me?", "if": "!blessed", "goto": "bless" },
        { "text": "Tell me about this place.", "goto": "place" },
        { "text": "Farewell.", "end": true }
      ]
    },
    "who": {
      "text": "Just a monk who sweeps the steps and listens to whoever climbs them.",
      "options": [
        { "text": "I have another question.", "goto": "start" },
        { "text": "Farewell.", "end": true }
      ]
    },
    "bless": {
      "text": "Lower your head, then... There. Walk carefully, and come back in one piece.",
      "gesture": "thank",
      "do": ["blessed=1", "blessings+=1"],
      "options": [
        { "text": "Thank you, brother.", "goto": "start" }
      ]
    },
    "place": {
      "text": "Pilgrims come and go. Some leave coins, some leave stories. The stories are worth more.",
      "options": [
        { "text": "I have another question.", "goto": "start" },
        { "text": "Farewell.", "end": true }
      ]
    }
  }
}
`;
  var DEMO_ADDON = {
    format: 1,
    npcs: ['NHM_Priest_Monk_100022', 'NHM_Priest_Monk_100023'],
    topics: [
      { text: 'Have you heard about the missing caravan?', 'if': '!asked', 'do': 'asked=1', goto: 'caravan' },
      { text: 'About that caravan again...', 'if': 'asked', goto: 'again' }
    ],
    nodes: {
      caravan: { text: 'Only rumours. It left Hernand three days ago and never reached the manor.',
        options: [{ text: 'Where should I look?', goto: 'where' }, { text: 'Let me ask something else.', goto: '@hub' }] },
      where: { text: 'Ask at the inn in Hernand. Merchants talk when they drink.',
        options: [{ text: 'Thank you.', goto: '@hub' }, { text: 'Go back.', goto: '@back' }] },
      again: { text: 'Nothing new, I am afraid.', options: [{ text: 'I see.', goto: '@hub' }] }
    }
  };
  function demoFlawed() {
    var d = L.parseJson(DEMO_MONK).value;
    d.nodes.bless.gestrue = d.nodes.bless.gesture; delete d.nodes.bless.gesture;
    d.nodes.who.options[0].goto = 'strat';
    d.nodes.start.variants[1]['if'] = ['_hours_since>=2', '_hour=>20'];
    d.nodes.bless['do'] = ['blessed=1', 'blessings++'];
    d.nodes.place.native_line = 'Friendly_Helo';
    d.nodes.secret = { text: 'The bells were never rung at all.', options: [{ text: 'Strange.', goto: '@hub' }] };
    d.npcs.push('NHM_Priest_Monk_10002');
    return d;
  }
  function demoLanguages() {
    var d = L.parseJson(DEMO_MONK).value;
    d.display_name = { en: 'Monk', 'pt-BR': 'Monge', es: 'Monje' };
    d.title = { en: 'Golden Plains|Byron Manor', 'pt-BR': 'Planícies Douradas|Solar Byron' };
    d.exit_text = { en: 'Farewell.', 'pt-BR': 'Adeus.' };
    d.nodes.start.text = { en: 'Peace be with you, traveller.', 'pt-BR': 'A paz esteja com você, viajante.', es: 'La paz sea contigo, viajero.' };
    d.nodes.start.variants[0].text = { en: 'Good morning. The bells rang early today.', 'pt-BR': 'Bom dia. Os sinos tocaram cedo hoje.' };
    d.nodes.start.voice = { en: 'voice/en/start.wav', 'pt-BR': 'voice/pt/start.wav' };
    var pt = ['Quem é você?', 'Pode me abençoar?', 'Fale-me deste lugar.', 'Adeus.'];
    d.nodes.start.options.forEach(function (o, i) { o.text = { en: o.text, 'pt-BR': pt[i] }; });
    d.nodes.who.text = { en: d.nodes.who.text, 'pt-BR': 'Só um monge que varre os degraus e escuta quem os sobe.' };
    return d;
  }
  var DEMO_BROKEN = DEMO_MONK.replace('"exit_text": "Farewell.",', '"exit_text": "Farewell."').replace('{ "text": "Thank you, brother.", "goto": "start" }', '{ "text": "Thank you, brother.", "goto": "start" },');

  // ---------------------------------------------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------------------------------------------
  var S = {
    doc: null, fileName: 'dialogue.json', handle: null, dirHandle: null, packId: '', savedSerial: null,
    undo: [], redo: [], coalesceKey: null, coalesceAt: 0, docVersion: 0,
    tab: 'pack', selected: null, editLang: null, open: {},
    broken: null, loadIssues: [], check: null, checkFilter: 'all',
    zoom: 1, graph: null, scrollToSelected: false, demo: false,
    voices: new Map(),      // voiceKey -> {path, bytes, size, info, saved, exported, url}
    folderFiles: null,      // Set of voiceKeys of every file in the pack folder, when the folder was opened
    extras: [],             // other packs for the preview: {name, data, fileName, voices}
    pv: { npc: null, textLang: 'en', voiceLang: 'en', native: true, playVoices: true, vars: new Map(), auto: { hour: 10, hoursSince: {} },
          lastVariant: {}, force: {}, convo: null, version: -1, sel: 0 }
  };

  // ---------------------------------------------------------------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'open' || k === 'hidden') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function selectEl(items, value, attrs) {
    var s = h('select', attrs);
    function opt(it) { return h('option', { value: it.value, disabled: it.disabled, class: it.cls }, it.label); }
    items.forEach(function (it) {
      if (it.group) { var g = h('optgroup', { label: it.group }); it.items.forEach(function (x) { g.appendChild(opt(x)); }); s.appendChild(g); }
      else s.appendChild(opt(it));
    });
    s.value = value;
    return s;
  }
  var uid = 0;
  function nextId(prefix) { uid++; return (prefix || 'f') + uid; }
  function pk(path) { return JSON.stringify(path); }
  function getAt(path, root) {
    var o = root === undefined ? S.doc : root;
    for (var i = 0; i < path.length; i++) { if (o === null || o === undefined) return undefined; o = o[path[i]]; }
    return o;
  }
  function store(key, value) { try { if (value === undefined) localStorage.removeItem(STORE + key); else localStorage.setItem(STORE + key, JSON.stringify(value)); } catch (e) { /* storage off */ } }
  function stored(key) { try { var v = localStorage.getItem(STORE + key); return v === null ? undefined : JSON.parse(v); } catch (e) { return undefined; } }
  function preview(v, n) { var s = typeof v === 'string' ? JSON.stringify(v) : L.stringify(v, 0); return s.length > (n || 60) ? s.slice(0, (n || 60) - 1) + '…' : s; }
  function kib(bytes) { return bytes < 1024 ? t('unit.bytes', { n: bytes }) : t('unit.kib', { n: (bytes / 1024).toFixed(1) }); }
  function seconds(s) { return t('unit.seconds', { n: (Math.round(s * 10) / 10).toFixed(1) }); }
  // Text the author types: any script, so the browser picks the direction (dir="auto").
  var AUTO_DIR = 'auto';

  var statusTimer = null;
  function status(text, kind) {
    var el = $('statusMsg');
    el.textContent = text;
    el.className = 'status-msg' + (kind ? ' ' + kind : '');
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { el.textContent = ''; }, 8000);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Interface language
  // ---------------------------------------------------------------------------------------------------------------
  function applyStaticTexts() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n-title]'), function (el) { el.title = t(el.getAttribute('data-i18n-title')); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n-aria]'), function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
  }
  function setUiLanguage(code, remember) {
    code = I.setLanguage(code);
    if (remember) store('uiLang', code);
    document.documentElement.lang = code;
    document.documentElement.dir = I.isRtl(code) ? 'rtl' : 'ltr';
    $('uiLang').value = code;
    applyStaticTexts();
    updateUndoButtons();
    updateFileInfo();
    if (S.doc) runCheck(); else { updateCheckBadge(); updateStatusInfo(); }
    renderTab();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The game's NPC list (npcs.js, optional)
  // ---------------------------------------------------------------------------------------------------------------
  var NPCS = null;
  function npcData() {
    if (NPCS !== null) return NPCS || null;
    var raw = window.PARLEY_NPCS;
    if (!Array.isArray(raw)) { NPCS = false; return null; }
    var byInternal = new Map(), count = new Map(), list = [];
    raw.forEach(function (e) {
      if (!Array.isArray(e) || typeof e[0] !== 'string') return;
      var name = typeof e[1] === 'string' ? e[1] : '';
      byInternal.set(e[0], name);
      count.set(name, (count.get(name) || 0) + 1);
      list.push(e);
    });
    NPCS = { byInternal: byInternal, count: count, list: list };
    return NPCS;
  }
  function npcName(internal) { var d = npcData(); return d && d.byInternal.has(internal) ? d.byInternal.get(internal) : null; }
  function npcLabel(internal) { var n = npcName(internal); return n ? n + ' (' + internal + ')' : internal; }
  function describeNpc(internal) {
    var d = npcData();
    if (!d || !internal) return null;
    if (!d.byInternal.has(internal)) return { cls: 'warn', text: t('npc.notInList') };
    var name = d.byInternal.get(internal), n = d.count.get(name) || 1;
    return { cls: 'plain', text: n > 1 ? t('npc.inGameShared', { name: name, n: n }) : t('npc.inGame', { name: name }) };
  }

  // A search box over the game's NPCs: type part of an in-game or internal name, pick one to add it.
  function npcSearch(onPick, isAdded) {
    var d = npcData();
    if (!d) return h('p', { class: 'help' }, t('npc.listMissing'));
    var listId = nextId('npcs');
    var input = h('input', { type: 'search', class: 'npc-search-input', placeholder: t('npc.searchPlaceholder'), role: 'combobox', 'aria-expanded': 'false',
      'aria-controls': listId, 'aria-autocomplete': 'list', 'aria-label': t('npc.searchLabel'), autocomplete: 'off', spellcheck: 'false' });
    var list = h('ul', { class: 'npc-results', role: 'listbox', id: listId, hidden: true });
    var more = h('div', { class: 'help', hidden: true });
    var results = [], active = -1;
    function close() { list.hidden = true; more.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; }
    function pick(e) {
      if (!e) return;
      if (isAdded(e[0])) { status(t('npc.already', { name: npcLabel(e[0]) })); return; }
      onPick(e[0]);
    }
    function render() {
      list.textContent = '';
      if (!results.length) { close(); if (input.value.trim()) { more.hidden = false; more.textContent = t('npc.noMatch'); } return; }
      results.forEach(function (e, i) {
        var shared = d.count.get(e[1]) || 1;
        var added = isAdded(e[0]);
        var li = h('li', { role: 'option', id: listId + '-' + i, class: 'npc-result' + (i === active ? ' active' : '') + (added ? ' added' : ''), 'aria-selected': i === active ? 'true' : 'false',
          onmousedown: function (ev) { ev.preventDefault(); }, onclick: function () { pick(e); } },
          h('span', { class: 'npc-name' }, e[1] || '?'), h('span', { class: 'npc-internal', dir: 'ltr' }, e[0]),
          shared > 1 ? h('span', { class: 'npc-shared', title: t('npc.sharedTitle', { name: e[1], n: shared }) }, '×' + shared) : null,
          added ? h('span', { class: 'tag' }, t('npc.added')) : null);
        list.appendChild(li);
      });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-activedescendant', active >= 0 ? listId + '-' + active : '');
    }
    input.addEventListener('input', function () {
      var r = L.searchNpcs(d.list, input.value, 30);
      results = r.results;
      active = results.length ? 0 : -1;
      render();
      more.hidden = r.total <= results.length;
      if (r.total > results.length) more.textContent = t('npc.more', { n: r.total - results.length });
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); active = (active + 1) % results.length; render(); }
      else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); active = (active + results.length - 1) % results.length; render(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(results[active >= 0 ? active : 0]); }
      else if (e.key === 'Escape') { input.value = ''; results = []; close(); }
    });
    input.addEventListener('blur', function () { setTimeout(close, 150); });
    input.addEventListener('focus', function () { if (results.length) render(); });
    return h('div', { class: 'npc-search' }, input, list, more, h('div', { class: 'help' }, t('npc.hint')));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Dialogs (rename, new node, confirmations, export)
  // ---------------------------------------------------------------------------------------------------------------
  function openDialog(title, buildBody, okLabel, onOk, wide) {
    var dlg = $('dialog');
    return new Promise(function (resolve) {
      $('dialogTitle').textContent = title;
      var body = $('dialogBody');
      body.textContent = '';
      dlg.classList.toggle('wide', !!wide);
      var api = buildBody(body) || {};
      $('dialogOk').textContent = okLabel || t('ui.ok');
      $('dialogCancel').textContent = t('ui.cancel');
      $('dialogCancel').hidden = !!api.noCancel;
      function finish(e) {
        if (dlg.returnValue === 'ok' && onOk) {
          var r = onOk(api);
          if (r && r.error) { dlg.returnValue = ''; if (api.error) api.error.textContent = r.error; e && e.preventDefault(); dlg.showModal(); return; }
        }
        dlg.removeEventListener('close', finish);
        resolve(dlg.returnValue === 'ok' ? (api.value ? api.value() : true) : null);
      }
      dlg.returnValue = '';
      dlg.addEventListener('close', finish);
      dlg.showModal();
      if (api.focus) api.focus.focus(); else $('dialogOk').focus();
    });
  }
  function askText(title, label, initial, validate, help) {
    return openDialog(title, function (body) {
      var id = nextId('dlg');
      var input = h('input', { type: 'text', id: id, value: initial || '', class: 'mono', dir: 'ltr', autocomplete: 'off', spellcheck: 'false' });
      var err = h('div', { class: 'dialog-error' });
      append(body, [h('label', { for: id }, label), input, help ? h('div', { class: 'help' }, help) : null, err]);
      setTimeout(function () { input.select(); }, 0);
      return { focus: input, error: err, value: function () { return input.value.trim(); } };
    }, t('ui.ok'), function (api) {
      var v = api.value();
      var problem = validate ? validate(v) : null;
      return problem ? { error: problem } : null;
    });
  }
  function confirmBox(title, message, okLabel) {
    return openDialog(title, function (body) { append(body, h('p', null, message)); }, okLabel || t('ui.ok')).then(function (r) { return r === true; });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Document, editing, undo
  // ---------------------------------------------------------------------------------------------------------------
  function packName() { return S.packId || 'my_pack'; }
  function referencedVoiceKeys() {
    var keys = new Set();
    if (S.doc) E.voicePaths(S.doc, L.orderedKeys).forEach(function (v) { keys.add(E.voiceKey(v.value)); });
    return keys;
  }
  function unsavedVoices() {
    var refs = referencedVoiceKeys(), out = [];
    S.voices.forEach(function (v, k) { if (!v.saved && !v.exported && refs.has(k)) out.push(v); });
    return out;
  }
  function isDirty() { return !!S.doc && (S.savedSerial === null || L.serializePack(S.doc) !== S.savedSerial || unsavedVoices().length > 0); }
  function snapshot() { return { doc: L.clone(S.doc), selected: S.selected }; }

  // edit(fn, {coalesce: key, structural: true}) changes the pack with undo.
  function edit(fn, opts) {
    opts = opts || {};
    if (!S.doc) return;
    var now = Date.now();
    var merge = opts.coalesce && S.coalesceKey === opts.coalesce && now - S.coalesceAt < 1500;
    if (!merge) { S.undo.push(snapshot()); if (S.undo.length > 300) S.undo.shift(); }
    S.coalesceKey = opts.coalesce || null;
    S.coalesceAt = now;
    S.redo = [];
    fn(S.doc);
    S.docVersion++;
    afterEdit(opts);
  }
  function afterEdit(opts) {
    updateFileInfo();
    updateUndoButtons();
    scheduleCheck();
    if (opts && opts.structural) renderEditors();
  }
  function restore(snap) {
    S.doc = snap.doc;
    var nodes = L.isObj(S.doc.nodes) ? S.doc.nodes : {};
    S.selected = snap.selected && L.hasOwn(nodes, snap.selected) ? snap.selected : (L.orderedKeys(nodes)[0] || null);
    S.coalesceKey = null;
    S.docVersion++;
    updateFileInfo(); updateUndoButtons(); runCheck(); renderTab();
  }
  function undo() { if (!S.undo.length || !S.doc) return; S.redo.push(snapshot()); restore(S.undo.pop()); status(t('status.undone')); }
  function redo() { if (!S.redo.length || !S.doc) return; S.undo.push(snapshot()); restore(S.redo.pop()); status(t('status.redone')); }
  function updateUndoButtons() { $('btnUndo').disabled = !S.undo.length; $('btnRedo').disabled = !S.redo.length; }

  function setField(path, key, value, opts) {
    edit(function () {
      var o = getAt(path);
      if (!o || typeof o !== 'object') return;
      if (value === undefined) delete o[key]; else L.setKey(o, key, value);
    }, opts);
  }
  // Makes sure the objects along path exist (for fields such as on_approach).
  function ensurePath(path) {
    var o = S.doc;
    for (var i = 0; i < path.length; i++) {
      if (!o[path[i]] || typeof o[path[i]] !== 'object') L.setKey(o, path[i], typeof path[i + 1] === 'number' ? [] : {});
      o = o[path[i]];
    }
    return o;
  }

  function renderEditors() {
    if (S.tab === 'nodes') { renderInspector(); renderGraph(); }
    else if (S.tab === 'pack') renderPack();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Check
  // ---------------------------------------------------------------------------------------------------------------
  var checkTimer = null;
  function scheduleCheck() { clearTimeout(checkTimer); checkTimer = setTimeout(runCheck, 200); }
  function voiceLookup(key) { var v = S.voices.get(key); return v ? { bytes: v.bytes, size: v.size } : undefined; }
  function runCheck() {
    clearTimeout(checkTimer);
    if (!S.doc) { S.check = null; updateCheckBadge(); updateStatusInfo(); return; }
    var text = L.serializePack(S.doc);
    var d = npcData();
    var r = L.checkPack({ data: S.doc, text: text }, { packName: packName(), otherPacks: S.extras, knownNpcs: d ? d.byInternal : null });
    var extra = S.loadIssues.map(function (i) { return Object.assign({}, i, { message: t(i.key, i.params) + ' ' + t('check.fixedBySaving'), where: L.describePath(i.path) }); });
    E.checkVoices(S.doc, voiceLookup, !!S.folderFiles, L.orderedKeys).forEach(function (i) { i.where = L.describePath(i.path); extra.push(i); });
    if (extra.length) {
      var order = { error: 0, warning: 1, note: 2 };
      r.issues = extra.concat(r.issues).map(function (x, k) { x.index = k; return x; }).sort(function (a, b) { return order[a.severity] - order[b.severity] || a.index - b.index; });
      r.errors = r.issues.filter(function (i) { return i.severity === 'error'; });
      r.warnings = r.issues.filter(function (i) { return i.severity === 'warning'; });
      r.notes = r.issues.filter(function (i) { return i.severity === 'note'; });
    }
    S.check = r;
    updateCheckBadge();
    updateStatusInfo();
    if (S.tab === 'check') renderCheck();
    if (S.tab === 'nodes') { renderGraph(); renderNodeIssues(); }
    if (S.tab === 'pack') renderPackIssueMarks();
  }
  function issuesUnder(prefix) {
    if (!S.check) return [];
    return S.check.issues.filter(function (i) {
      if (i.path.length < prefix.length) return false;
      for (var k = 0; k < prefix.length; k++) if (i.path[k] !== prefix[k]) return false;
      return true;
    });
  }
  function updateCheckBadge() {
    var el = $('checkCount');
    if (S.broken) { el.textContent = '1'; el.className = 'tab-count err'; el.title = t('check.notValidJson'); return; }
    if (!S.check) { el.textContent = ''; el.className = 'tab-count'; return; }
    var e = S.check.errors.length, w = S.check.warnings.length;
    el.textContent = e ? String(e) : w ? String(w) : t('check.ok');
    el.className = 'tab-count ' + (e ? 'err' : w ? 'warn' : 'ok');
    el.title = t('check.countTitle', { errors: e, warnings: w });
  }
  function updateStatusInfo() {
    var el = $('statusInfo');
    if (!S.doc || !S.check) { el.textContent = ''; return; }
    var s = S.check.summary;
    el.textContent = s ? t('status.info', { pack: packName(), nodes: s.nodeCount, size: kib(s.compactBytes), errors: S.check.errors.length, warnings: S.check.warnings.length }) : '';
  }
  function updateFileInfo() {
    var el = $('fileInfo');
    el.textContent = '';
    $('btnSave').disabled = !S.doc;
    $('btnSaveMore').disabled = !S.doc;
    $('btnExport').disabled = !S.doc;
    if (!S.doc && !S.broken) { document.title = t('ui.appTitle'); return; }
    var dirty = S.broken ? true : isDirty();
    append(el, [h('span', { class: 'file-name', dir: 'ltr' }, S.fileName || 'dialogue.json'), h('span', { class: 'muted' }, '  ·  ' + t('ui.packLabel', { pack: packName() })),
      S.dirHandle ? h('span', { class: 'muted' }, '  ·  ' + t('ui.savesFolder')) : S.handle ? h('span', { class: 'muted' }, '  ·  ' + t('ui.savesInPlace')) : null,
      S.broken ? h('span', { class: 'bad' }, t('ui.notValidJson')) : dirty ? h('span', { class: 'dirty' }, t('ui.unsaved')) : null]);
    document.title = (dirty ? '* ' : '') + (S.fileName || 'dialogue.json') + ' — ' + t('ui.appTitle');
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Loading and saving
  // ---------------------------------------------------------------------------------------------------------------
  function rememberedPackId(doc) {
    var npc = doc && Array.isArray(doc.npcs) && typeof doc.npcs[0] === 'string' ? doc.npcs[0] : null;
    return npc ? stored('packId.' + npc) : undefined;
  }
  function rememberPackId() {
    var npc = S.doc && Array.isArray(S.doc.npcs) && typeof S.doc.npcs[0] === 'string' ? S.doc.npcs[0] : null;
    if (npc && S.packId) store('packId.' + npc, S.packId);
  }

  function resetSession() {
    S.undo = []; S.redo = []; S.coalesceKey = null; S.open = {}; S.selected = null; S.editLang = null;
    stopVoice();
    S.pv.convo = null; S.pv.npc = null; S.pv.force = {}; S.loadIssues = [];
    S.voices.forEach(function (v) { if (v.url) URL.revokeObjectURL(v.url); });
  }

  // info: {fileName, handle, dirHandle, packId, voices (Map), folderFiles (Set), isNew, tab, quiet}
  function loadText(text, info) {
    info = info || {};
    resetSession();
    S.fileName = info.fileName || 'dialogue.json';
    S.handle = info.handle || null;
    S.dirHandle = info.dirHandle || null;
    S.voices = info.voices || new Map();
    S.folderFiles = info.folderFiles || null;
    var parsed = L.parseJson(text);
    var value = parsed.ok ? parsed.value : null;
    if (parsed.ok && !L.isObj(value)) parsed = { ok: false, error: rootError(text, value) };
    if (!parsed.ok) {
      S.doc = null; S.check = null;
      S.broken = { text: text };
      S.packId = info.packId || S.packId || 'my_pack';
      updateFileInfo(); updateUndoButtons(); updateCheckBadge(); updateStatusInfo();
      setTab('check');
      status(t('status.notJson'), 'error');
      return;
    }
    S.broken = null;
    S.doc = value;
    S.savedSerial = info.isNew ? null : L.serializePack(value);
    S.packId = info.packId || rememberedPackId(value) || (S.demo ? 'example_monk' : 'my_pack');
    var initial = L.checkPack({ text: text }, { packName: S.packId });
    S.loadIssues = initial.issues.filter(function (i) { return i.code === 'bom' || i.code === 'duplicate'; });
    var nodes = L.isObj(value.nodes) ? L.orderedKeys(value.nodes) : [];
    S.selected = nodes.indexOf('start') >= 0 ? 'start' : nodes[0] || null;
    S.docVersion++;
    updateFileInfo(); updateUndoButtons(); runCheck();
    setTab(info.tab || (S.tab === 'welcome' ? 'nodes' : S.tab));
    if (!info.quiet) status(info.packId ? t('status.openedPack', { file: S.fileName, pack: info.packId, n: S.voices.size }) : t('status.opened', { file: S.fileName }), 'ok');
  }
  function rootError(text, value) {
    return { key: 'chk.root', params: { type: L.typeName(value) }, line: 1, col: 1, offset: 0, lineText: text.split('\n')[0] };
  }

  function loadData(data, info) { loadText(L.serializePack(data), info); }

  function decodeBytes(buf) {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); }
    catch (e) { return null; }
  }
  function readFileText(file) {
    return file.arrayBuffer().then(function (buf) {
      var txt = decodeBytes(buf);
      if (txt === null) throw new Error(t('status.notUtf8', { file: file.name }));
      return txt;
    });
  }

  function discardOk() {
    if (!isDirty() && !S.broken) return Promise.resolve(true);
    return confirmBox(t('dlg.unsavedTitle'), t('dlg.unsavedText'), t('dlg.discard'));
  }

  function openFile() {
    return discardOk().then(function (ok) {
      if (!ok) return;
      if (window.showOpenFilePicker) {
        return window.showOpenFilePicker({ multiple: false, types: [{ description: 'Parley dialogue', accept: { 'application/json': ['.json'] } }] })
          .then(function (handles) {
            var hd = handles[0];
            return hd.getFile().then(readFileText).then(function (text) { S.demo = false; loadText(text, { fileName: hd.name, handle: hd }); });
          })
          .catch(function (e) { if (e && e.name !== 'AbortError') status(e.message || String(e), 'error'); });
      }
      $('fileInput').value = '';
      $('fileInput').click();
    });
  }

  // ---- pack folders: dialogue.json and its voice files. A listing is [{rel: "voice/a.wav", getFile()}].
  function listDirHandle(dir) {
    var out = [];
    function walk(d, prefix, depth) {
      if (depth > 4 || out.length > 4000) return Promise.resolve();
      var it = d.values(), jobs = [];
      function next() {
        return it.next().then(function (r) {
          if (r.done) return;
          var e = r.value;
          if (e.kind === 'file') out.push({ rel: prefix + e.name, getFile: function () { return e.getFile(); }, handle: e });
          else jobs.push(walk(e, prefix + e.name + '/', depth + 1));
          return next();
        });
      }
      return next().then(function () { return Promise.all(jobs); });
    }
    return walk(dir, '', 0).then(function () { return out; });
  }
  function listEntry(dirEntry) {
    var out = [];
    function walk(d, prefix, depth) {
      if (depth > 4 || out.length > 4000) return Promise.resolve();
      return new Promise(function (resolve) {
        var reader = d.createReader(), entries = [];
        (function more() {
          reader.readEntries(function (batch) {
            if (batch.length) { entries = entries.concat(batch); more(); return; }
            Promise.all(entries.map(function (e) {
              if (e.isFile) { out.push({ rel: prefix + e.name, getFile: function () { return new Promise(function (ok, bad) { e.file(ok, bad); }); } }); return null; }
              return walk(e, prefix + e.name + '/', depth + 1);
            })).then(resolve, resolve);
          }, function () { resolve(); });
        })();
      });
    }
    return walk(dirEntry, '', 0).then(function () { return out; });
  }
  // A FileList from <input webkitdirectory>: "folder/sub/file". -> {folder, items}
  function listFileList(files) {
    var items = [], folder = null;
    Array.prototype.forEach.call(files, function (f) {
      var rel = (f.webkitRelativePath || f.name).split('/');
      if (folder === null) folder = rel[0];
      items.push({ rel: rel.slice(1).join('/'), getFile: function () { return Promise.resolve(f); } });
    });
    return { folder: folder || '', items: items };
  }
  // Reads the voice files of a folder listing: every .wav, and every file dialogue.json names.
  function readVoices(items, text) {
    var parsed = L.parseJson(text);
    var refs = new Set();
    if (parsed.ok) E.voicePaths(parsed.value, L.orderedKeys).forEach(function (v) { refs.add(E.voiceKey(v.value)); });
    var voices = new Map(), all = new Set();
    var jobs = items.map(function (it) {
      var key = E.voiceKey(it.rel);
      all.add(key);
      if (!/\.wav$/i.test(it.rel) && !refs.has(key)) return null;
      return it.getFile().then(function (f) {
        var big = f.size >= E.VOICE_LIMIT;
        return (big ? f.slice(0, 65536) : f).arrayBuffer().then(function (b) {
          var bytes = new Uint8Array(b);
          voices.set(key, { path: it.rel, bytes: bytes, size: f.size, info: E.wavInfo(bytes, f.size), saved: true });
        });
      }).catch(function () { /* unreadable: counts as missing */ });
    });
    return Promise.all(jobs).then(function () { return { voices: voices, folderFiles: all }; });
  }
  function loadFolder(folder, items, dirHandle) {
    var main = items.filter(function (it) { return it.rel.toLowerCase() === 'dialogue.json'; })[0];
    if (!main) {
      var nested = items.filter(function (it) { return /\/dialogue\.json$/i.test(it.rel); }).length;
      return Promise.reject(new Error(t(nested ? 'status.folderOfPacks' : 'status.noDialogue', { folder: folder })));
    }
    return main.getFile().then(readFileText).then(function (text) {
      return readVoices(items, text).then(function (r) {
        S.demo = false;
        loadText(text, { fileName: 'dialogue.json', handle: main.handle || null, dirHandle: dirHandle || null, packId: folder, voices: r.voices, folderFiles: r.folderFiles });
      });
    });
  }
  function openFolder() {
    return discardOk().then(function (ok) {
      if (!ok) return;
      if (window.showDirectoryPicker) {
        return window.showDirectoryPicker({ mode: 'readwrite' })
          .then(function (dir) { return listDirHandle(dir).then(function (items) { return loadFolder(dir.name, items, dir); }); })
          .catch(function (e) { if (e && e.name !== 'AbortError') status(e.message || String(e), 'error'); });
      }
      $('folderInput').value = '';
      $('folderInput').click();
    });
  }

  function writeHandle(hd, data) {
    return hd.createWritable().then(function (w) { return w.write(data).then(function () { return w.close(); }); });
  }
  // Writes dialogue.json and the voice files added in the editor into the opened pack folder.
  function saveToFolder(text) {
    var dir = S.dirHandle;
    return dir.getFileHandle('dialogue.json', { create: true }).then(function (fh) { return writeHandle(fh, text); }).then(function () {
      var refs = referencedVoiceKeys(), jobs = [];
      S.voices.forEach(function (v, key) {
        if (v.saved || !refs.has(key)) return;
        var parts = E.zipVoicePath(v.path).split('/');
        var file = parts.pop();
        var d = Promise.resolve(dir);
        parts.forEach(function (p) { d = d.then(function (x) { return x.getDirectoryHandle(p, { create: true }); }); });
        jobs.push(d.then(function (x) { return x.getFileHandle(file, { create: true }); }).then(function (fh) { return writeHandle(fh, v.bytes); })
          .then(function () { v.saved = true; if (S.folderFiles) S.folderFiles.add(key); }));
      });
      return Promise.all(jobs).then(function () { return jobs.length; });
    });
  }
  function markSaved(text) {
    S.savedSerial = text;
    S.loadIssues = [];
    rememberPackId();
    updateFileInfo();
    runCheck();
  }
  function downloadBytes(data, name, type) {
    var blob = new Blob([data], { type: type || 'application/octet-stream' });
    var a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function download(text) { downloadBytes(text, S.fileName || 'dialogue.json', 'application/json;charset=utf-8'); }
  function savedMessage(name) {
    var left = unsavedVoices().length;
    if (left) status(t('status.savedVoicesLeft', { file: name, n: left }), 'ok'); else status(t('status.saved', { file: name }), 'ok');
  }
  function save() {
    if (!S.doc) return Promise.resolve();
    var text = L.serializePack(S.doc);
    if (S.dirHandle) {
      return saveToFolder(text).then(function (n) { markSaved(text); status(t('status.savedFolder', { pack: packName(), n: n }), 'ok'); },
        function (e) { if (e && e.name !== 'AbortError') status(t('status.saveFailed', { why: e.message || String(e) }), 'error'); });
    }
    var p = Promise.reject(new Error('no handle'));
    if (S.handle && S.handle.createWritable) p = writeHandle(S.handle, text).then(function () { markSaved(text); savedMessage(S.fileName); });
    return p.catch(function (e) {
      if (e && e.name === 'AbortError') return;
      return saveAs(text);
    });
  }
  function saveAs(text) {
    text = text || L.serializePack(S.doc);
    if (window.showSaveFilePicker) {
      return window.showSaveFilePicker({ suggestedName: S.fileName || 'dialogue.json', types: [{ description: 'Parley dialogue', accept: { 'application/json': ['.json'] } }] })
        .then(function (hd) {
          return writeHandle(hd, text).then(function () { S.handle = hd; S.dirHandle = null; S.fileName = hd.name; markSaved(text); savedMessage(hd.name); });
        })
        .catch(function (e2) { if (e2 && e2.name !== 'AbortError') { download(text); markSaved(text); status(t('status.saveRefused'), 'error'); } });
    }
    download(text);
    markSaved(text);
    status(t('status.downloaded', { file: S.fileName || 'dialogue.json', pack: packName() }), 'ok');
    return Promise.resolve();
  }
  function copyJson() {
    if (!S.doc) return;
    var text = L.serializePack(S.doc);
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      status(ok ? t('status.copied') : t('status.copyFailed'), ok ? 'ok' : 'error');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { status(t('status.copied'), 'ok'); }, fallback);
    else fallback();
  }
  function newPack(kind) {
    return discardOk().then(function (ok) {
      if (!ok) return;
      S.demo = false;
      loadData(kind === 'addon' ? L.templates.addon() : L.templates.main(), { fileName: 'dialogue.json', isNew: true, packId: 'new_pack', tab: 'pack', quiet: true });
      status(t(kind === 'addon' ? 'status.newAddon' : 'status.newMain'), 'ok');
    });
  }

  // Drag and drop: a dialogue.json, or a pack folder (then its name is the pack id and its voices come along).
  function handleDrop(e) {
    e.preventDefault();
    $('dropOverlay').hidden = true;
    var dt = e.dataTransfer;
    if (!dt) return;
    var item = dt.items && dt.items[0];
    var entry = item && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
    var attempt = Promise.resolve(null);
    if (item && item.getAsFileSystemHandle) {
      attempt = item.getAsFileSystemHandle().then(function (hd) {
        if (!hd) return null;
        if (hd.kind === 'file') return hd.getFile().then(function (f) { return { file: f, handle: hd }; });
        return listDirHandle(hd).then(function (items) { return { folder: hd.name, items: items, dirHandle: hd }; });
      }).catch(function () { return null; });
    }
    attempt.then(function (got) {
      if (got) return got;
      if (entry && entry.isDirectory) return listEntry(entry).then(function (items) { return { folder: entry.name, items: items }; });
      var f = dt.files && dt.files[0];
      return f ? { file: f } : null;
    }).then(function (got) {
      if (!got) return;
      return discardOk().then(function (ok) {
        if (!ok) return;
        if (got.items) return loadFolder(got.folder, got.items, got.dirHandle);
        return readFileText(got.file).then(function (text) { S.demo = false; loadText(text, { fileName: got.file.name, handle: got.handle || null }); });
      });
    }).catch(function (err) { status(err.message || String(err), 'error'); });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Voice files: add (any audio, converted to the WAV Parley plays), check, play
  // ---------------------------------------------------------------------------------------------------------------
  function voiceUrl(v) {
    if (!v.url) v.url = URL.createObjectURL(new Blob([v.bytes], { type: 'audio/wav' }));
    return v.url;
  }
  function storeVoice(path, bytes, saved) {
    var key = E.voiceKey(path);
    var old = S.voices.get(key);
    if (old && old.url) URL.revokeObjectURL(old.url);
    var v = { path: path, bytes: bytes, size: bytes.length, info: E.wavInfo(bytes), saved: !!saved, exported: false };
    S.voices.set(key, v);
    return v;
  }
  // Any audio the browser decodes -> mono 16-bit PCM WAV at its own rate (22050..48000 Hz), else at 48000 Hz.
  function convertAudio(file) {
    return file.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      var source = E.detectSampleRate(bytes);
      var rate = E.targetSampleRate(source || 48000);
      var Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Ctx) throw new Error(t('voice.noWebAudio'));
      var ctx = new Ctx(1, 1, rate);
      return new Promise(function (resolve, reject) { ctx.decodeAudioData(buf.slice(0), resolve, reject); }).then(function (audio) {
        var chans = [];
        for (var c = 0; c < audio.numberOfChannels; c++) chans.push(audio.getChannelData(c));
        var wav = E.encodeWav(E.floatToPcm16(E.mixToMono(chans)), audio.sampleRate, 1);
        return { bytes: wav, sourceRate: source, rate: audio.sampleRate, channels: audio.numberOfChannels, duration: audio.duration };
      }, function () { throw new Error(t('voice.cannotDecode', { name: file.name })); });
    });
  }
  // key: a number for the voice of one page (path then ends at the "voice" list).
  function voiceBase(path, key) {
    var page = typeof key === 'number' ? '_p' + (key + 1) : '';
    if (path[0] === 'nodes') return (path.length >= 4 && path[2] === 'variants' ? path[1] + '_v' + (path[3] + 1) : path[1]) + page;
    return path[0] + page;
  }
  // Adds an audio file to a voice field (lang: the language tab, or null for a plain voice).
  function addVoice(file, path, key, lang) {
    if (!file) return;
    status(t('voice.converting', { name: file.name }));
    convertAudio(file).then(function (res) {
      if (res.bytes.length >= E.VOICE_LIMIT) throw new Error(t('voice.tooLong'));
      var obj = getAt(path);
      var cur = obj ? (lang ? (L.isObj(obj[key]) ? obj[key][lang] : undefined) : obj[key]) : undefined;
      var ref = typeof cur === 'string' && /\.wav$/i.test(cur) && !E.voicePathProblem(cur) ? cur
        : E.voiceFileName(voiceBase(path, key), lang, function (k) { return S.voices.has(k) || (S.folderFiles && S.folderFiles.has(k)) || referencedVoiceKeys().has(k); });
      storeVoice(ref, res.bytes, false);
      edit(function () {
        var o = getAt(path) || ensurePath(path);
        if (lang) { if (!L.isObj(o[key])) L.setKey(o, key, {}); o[key][lang] = ref; }
        else L.setKey(o, key, ref);
      }, { structural: true });
      status(t('voice.added', { file: ref, seconds: seconds(res.duration), rate: res.rate }), 'ok');
    }).catch(function (err) { status(err.message || String(err), 'error'); });
  }
  var player = null;
  function stopVoice() { if (player) { player.pause(); player = null; } Array.prototype.forEach.call(document.querySelectorAll('.voice-play[data-playing]'), function (b) { b.removeAttribute('data-playing'); b.textContent = t('voice.play'); }); }
  function playVoice(v, volume, button) {
    stopVoice();
    if (!v || !v.bytes || !v.info.ok) return false;
    player = new Audio(voiceUrl(v));
    player.volume = Math.max(0, Math.min(1, volume === undefined ? 1 : volume));
    var p = player;
    player.addEventListener('ended', function () { if (player === p) stopVoice(); });
    player.play().catch(function () { /* the browser may need a click first */ });
    if (button) { button.setAttribute('data-playing', ''); button.textContent = t('voice.stop'); }
    return true;
  }
  function voiceTools(path, key, lang) {
    var obj = getAt(path);
    var raw = obj ? obj[key] : undefined;
    var ref = lang ? (L.isObj(raw) ? raw[lang] : undefined) : (typeof raw === 'string' ? raw : undefined);
    var v = ref ? S.voices.get(E.voiceKey(ref)) : null;
    var info = h('span', { class: 'voice-info' });
    var buttons = h('span', { class: 'voice-buttons' });
    var pick = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.ogg,.oga,.opus,.m4a,.aac,.flac,.webm', hidden: true });
    pick.addEventListener('change', function () { addVoice(pick.files[0], path, key, lang); });
    buttons.appendChild(h('button', { type: 'button', class: 'small', title: t('voice.addTitle'), onclick: function () { pick.value = ''; pick.click(); } }, ref && v ? t('voice.replace') : t('voice.add')));
    if (ref) {
      var why = E.voicePathProblem(ref);
      if (why) { info.textContent = why; info.className += ' bad'; }
      else if (v) {
        if (v.info.ok) {
          info.textContent = t('voice.info', { seconds: seconds(v.info.duration), rate: v.info.sampleRate, channels: v.info.channels === 1 ? t('voice.mono') : t('voice.channels', { n: v.info.channels }), bits: v.info.bits })
            + (v.saved ? '' : '  ·  ' + t('voice.notSavedYet'));
          var play = h('button', { type: 'button', class: 'small voice-play', onclick: function () {
            if (play.hasAttribute('data-playing')) { stopVoice(); return; }
            var vol = L.luaToNumber(L.luaTruthy(obj.volume) ? obj.volume : S.doc.volume);
            playVoice(v, vol === null ? 1 : vol, play);
          } }, t('voice.play'));
          buttons.insertBefore(play, buttons.firstChild);
        } else { info.textContent = t('voice.cannotPlay', { why: v.info.problem }); info.className += ' bad'; }
      } else info.textContent = S.folderFiles ? t('voice.notInFolder') : t('voice.notLoaded');
    } else info.textContent = t('voice.dropHint');
    return h('div', { class: 'voice-tools' }, buttons, info, pick);
  }
  // The field accepts audio files dropped on it.
  function voiceDropTarget(el, path, key, langOf) {
    el.classList.add('voice-drop');
    function audioFile(dt) { return dt && dt.files && Array.prototype.filter.call(dt.files, function (f) { return /^audio\//.test(f.type) || /\.(wav|mp3|ogg|oga|opus|m4a|aac|flac|webm)$/i.test(f.name); })[0]; }
    el.addEventListener('dragover', function (e) { e.preventDefault(); e.stopPropagation(); el.classList.add('drag-over'); $('dropOverlay').hidden = true; });
    el.addEventListener('dragleave', function () { el.classList.remove('drag-over'); });
    el.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation();
      el.classList.remove('drag-over');
      dragDepth = 0;
      $('dropOverlay').hidden = true;
      var f = audioFile(e.dataTransfer);
      if (f) addVoice(f, path, key, langOf()); else status(t('voice.dropAudioOnly'), 'error');
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Export: the finished mod as one zip laid out like the game folder
  // ---------------------------------------------------------------------------------------------------------------
  function exportSettings() {
    var s = stored('export.' + packName()) || {};
    return { name: s.name || E.defaultModName(S.doc, packName()), author: s.author || stored('export.lastAuthor') || '', version: s.version || '1.0.0', description: s.description || '' };
  }
  function exportMod() {
    if (!S.doc) return;
    runCheck();
    var settings = exportSettings();
    var plan = null;
    openDialog(t('exp.title'), function (body) {
      var errors = S.check ? S.check.errors.length : 0;
      var folderIn = h('input', { type: 'text', class: 'mono', dir: 'ltr', value: packName(), id: nextId(), autocomplete: 'off', spellcheck: 'false' });
      var nameIn = h('input', { type: 'text', value: settings.name, id: nextId(), dir: AUTO_DIR, autocomplete: 'off' });
      var authorIn = h('input', { type: 'text', value: settings.author, id: nextId(), dir: AUTO_DIR, autocomplete: 'off' });
      var versionIn = h('input', { type: 'text', value: settings.version, id: nextId(), class: 'mono', dir: 'ltr', autocomplete: 'off', style: 'max-width: 140px' });
      var descIn = h('textarea', { rows: 3, id: nextId(), dir: AUTO_DIR });
      descIn.value = settings.description;
      var err = h('div', { class: 'dialog-error' });
      var tree = h('div', { class: 'export-tree', dir: 'ltr' });
      var notes = h('div', { class: 'export-notes' });
      function row(label, input, help) { return h('div', { class: 'field' }, h('label', { for: input.id }, label), h('div', { class: 'control' }, input, help ? h('div', { class: 'help' }, help) : null)); }
      function refresh() {
        var name = E.safeName(nameIn.value) || E.defaultModName(S.doc, folderIn.value);
        descIn.placeholder = E.defaultDescription(name);
        plan = E.modFiles(S.doc, { packFolder: folderIn.value.trim(), name: name, author: authorIn.value.trim(), version: versionIn.value.trim() || '1.0.0',
          description: descIn.value.trim(), dialogueJson: L.serializePack(S.doc), voices: voiceLookup, keysOf: L.orderedKeys,
          npcLabels: (Array.isArray(S.doc.npcs) ? S.doc.npcs : []).filter(function (n) { return typeof n === 'string'; }).map(npcLabel) });
        tree.textContent = '';
        plan.files.forEach(function (f) {
          var size = typeof f.data === 'string' ? L.utf8Length(f.data) : f.data.length;
          tree.appendChild(h('div', { class: 'export-file' }, h('span', null, f.path), h('span', { class: 'muted' }, kib(size))));
        });
        notes.textContent = '';
        if (!plan.hasDataMod) notes.appendChild(h('p', { class: 'help' }, t('exp.noDataMod')));
        if (plan.missing.length) notes.appendChild(h('div', { class: 'inline-warning' }, t('exp.notIncluded', { list: plan.missing.join(', ') })));
        plan.badPaths.forEach(function (b) { notes.appendChild(h('div', { class: 'inline-warning' }, t('exp.badPath', { file: b.value, why: b.why }))); });
        plan.included.forEach(function (v) { if (v.problem) notes.appendChild(h('div', { class: 'inline-warning' }, t('exp.badVoice', { file: v.value, why: v.problem }))); });
      }
      [folderIn, nameIn, authorIn, versionIn, descIn].forEach(function (x) { x.addEventListener('input', refresh); });
      append(body, [
        errors ? h('div', { class: 'inline-warning' }, t('exp.hasErrors', { n: errors })) : null,
        h('p', { class: 'help' }, t('exp.lead')),
        row(t('exp.folder'), folderIn, t('exp.folderHelp')),
        h('div', { class: 'field' }, h('label', { for: nameIn.id }, t('exp.name')), h('div', { class: 'control' }, h('div', { class: 'row' }, h('span', { class: 'muted', dir: 'ltr' }, 'Parley - '), h('span', { class: 'grow' }, nameIn)))),
        row(t('exp.author'), authorIn),
        row(t('exp.version'), versionIn),
        row(t('exp.description'), descIn, t('exp.descriptionHelp')),
        h('h3', { class: 'export-head' }, t('exp.contents')), tree, notes, err
      ]);
      refresh();
      return { focus: nameIn, error: err, value: function () {
        return { folder: folderIn.value.trim(), name: E.safeName(nameIn.value), author: authorIn.value.trim(), version: versionIn.value.trim() || '1.0.0', description: descIn.value.trim() };
      } };
    }, t('exp.download'), function (api) {
      var v = api.value();
      if (!/^[A-Za-z0-9 _.\-]{1,80}$/.test(v.folder)) return { error: t('pack.idInvalid') };
      return null;
    }, true).then(function (v) {
      if (!v) return;
      if (v.folder !== S.packId) { moveLayout(S.packId, v.folder); S.packId = v.folder; rememberPackId(); updateFileInfo(); }
      store('export.' + packName(), { name: v.name, author: v.author, version: v.version, description: v.description });
      if (v.author) store('export.lastAuthor', v.author);
      var files = E.modFiles(S.doc, { packFolder: v.folder, name: v.name, author: v.author, version: v.version, description: v.description,
        dialogueJson: L.serializePack(S.doc), voices: voiceLookup, keysOf: L.orderedKeys,
        npcLabels: (Array.isArray(S.doc.npcs) ? S.doc.npcs : []).filter(function (n) { return typeof n === 'string'; }).map(npcLabel) });
      status(t('exp.building'));
      return E.makeZip(files.files).then(function (zip) {
        downloadBytes(zip, files.zipName, 'application/zip');
        var refs = referencedVoiceKeys();
        S.voices.forEach(function (x, k) { if (refs.has(k)) x.exported = true; });
        updateFileInfo();
        status(t('exp.done', { file: files.zipName, n: files.included.length }) + (files.missing.length ? ' ' + t('exp.doneMissing', { n: files.missing.length }) : ''), files.missing.length ? 'error' : 'ok');
      });
    }).catch(function (e) { status(e.message || String(e), 'error'); });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------------------------------------------------
  var TABS = ['pack', 'nodes', 'check', 'preview'];
  function setTab(tab) {
    if (!S.doc && !S.broken) tab = 'welcome';
    else if (S.broken) tab = 'check';
    S.tab = tab;
    TABS.forEach(function (x) {
      var b = $('tab-' + x);
      b.setAttribute('aria-selected', x === tab ? 'true' : 'false');
      b.tabIndex = x === tab || (tab === 'welcome' && x === 'pack') ? 0 : -1;
      b.disabled = !S.doc && !(S.broken && x === 'check');
      $('panel-' + x).hidden = x !== tab;
    });
    $('panel-welcome').hidden = tab !== 'welcome';
    if (tab !== 'preview') stopVoice();
    renderTab();
  }
  function renderTab() {
    if (S.tab === 'welcome') renderWelcome();
    else if (S.tab === 'pack') renderPack();
    else if (S.tab === 'nodes') renderNodes();
    else if (S.tab === 'check') renderCheck();
    else if (S.tab === 'preview') renderPreview();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Shared form controls
  // ---------------------------------------------------------------------------------------------------------------
  // A labelled row. path identifies the field for "go to" from the Check tab.
  function field(label, control, opts) {
    opts = opts || {};
    var id = opts.id || (control && control.id) || null;
    if (!id && control && control.querySelector) {
      // link the label to the field's first visible text box or list, so screen readers name it
      var first = control.matches && control.matches('input,select,textarea') ? control
        : Array.prototype.find.call(control.querySelectorAll('input:not([type=checkbox]):not([type=file]),select,textarea'), function (el) { return !el.closest('[hidden]'); });
      if (first) { if (!first.id) first.id = nextId(); id = first.id; }
    }
    var codeEl = opts.code ? h('code', { dir: 'ltr' }, opts.code) : null;
    var lab = id ? h('label', { for: id }, label, codeEl) : h('div', { class: 'label' }, label, codeEl);
    return h('div', { class: 'field' + (opts.stacked ? ' stacked' : ''), 'data-path': opts.path ? pk(opts.path) : null },
      lab, h('div', { class: 'control' }, control, opts.help ? h('div', { class: 'help' }, opts.help) : null, opts.extra || null));
  }

  // A text that may be a language table. opts: {multiline, mono, placeholder, deleteEmpty, list (title), voice}
  function langText(path, key, opts) {
    opts = opts || {};
    var wrap = h('div', { class: 'lang-text' });
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var id = opts.id || nextId();
    var coalesce = pk(path.concat(key));
    var shownLang = null;
    function inputFor(value, write) {
      var attrs = { id: id, class: opts.mono ? 'mono' : null, dir: opts.mono ? 'ltr' : AUTO_DIR, placeholder: opts.placeholder || '', spellcheck: opts.mono ? 'false' : null, autocomplete: 'off' };
      var el = opts.multiline ? h('textarea', Object.assign(attrs, { rows: opts.rows || 3 })) : h('input', Object.assign(attrs, { type: 'text' }));
      el.value = Array.isArray(value) ? value.join('|') : value === undefined || value === null ? '' : L.luaToString(value);
      el.addEventListener('input', function () { write(el.value, Array.isArray(value)); });
      return el;
    }
    function toStored(text, wasList) { return wasList ? text.split('|') : text; }
    if (opts.voice) voiceDropTarget(wrap, path, key, function () { return shownLang; });
    if (L.isObj(v)) {
      var codes = L.orderedKeys(v);
      var cur = S.editLang && codes.indexOf(S.editLang) >= 0 ? S.editLang : codes[0];
      shownLang = cur;
      var tabs = h('div', { class: 'lang-tabs', role: 'group', 'aria-label': t('lang.group') });
      codes.forEach(function (code) {
        tabs.appendChild(h('button', { type: 'button', class: 'lang-tab', dir: 'ltr', 'aria-pressed': code === cur ? 'true' : 'false', title: t('lang.show', { code: code }),
          onclick: function () { S.editLang = code; renderEditors(); } }, code || '?'));
      });
      if (S.editLang && codes.indexOf(S.editLang) < 0) {
        tabs.appendChild(h('button', { type: 'button', class: 'lang-tab missing', dir: 'ltr', title: t('lang.missingTitle', { code: S.editLang }),
          onclick: function () { edit(function () { getAt(path)[key][S.editLang] = ''; }, { structural: true }); } }, '+ ' + S.editLang));
      }
      var input = inputFor(v[cur], function (text, wasList) {
        edit(function () { getAt(path)[key][cur] = toStored(text, wasList); }, { coalesce: coalesce + cur });
      });
      var dl = nextId('dl');
      var addInput = h('input', { type: 'text', list: dl, placeholder: 'pt-BR', class: 'mono', dir: 'ltr', 'aria-label': t('lang.codeToAdd'), autocomplete: 'off' });
      var datalist = h('datalist', { id: dl }, L.LANGUAGE_CODES.filter(function (c) { return codes.indexOf(c) < 0; }).map(function (c) { return h('option', { value: c }); }));
      function addLang() {
        var code = addInput.value.trim();
        if (!code) { addInput.focus(); return; }
        if (codes.indexOf(code) >= 0) { S.editLang = code; renderEditors(); return; }
        S.editLang = code;
        edit(function () { getAt(path)[key][code] = Array.isArray(v[cur]) ? [] : ''; }, { structural: true });
      }
      var addBox = h('span', { class: 'lang-add', hidden: true }, addInput, datalist, h('button', { type: 'button', class: 'small', onclick: addLang }, t('lang.add')));
      var addTab = h('button', { type: 'button', class: 'lang-tab', title: t('lang.addTitle'), onclick: function () { addTab.hidden = true; addBox.hidden = false; addInput.focus(); } }, t('lang.addTab'));
      addInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); addLang(); }
        else if (e.key === 'Escape') { e.preventDefault(); addBox.hidden = true; addTab.hidden = false; addTab.focus(); }
      });
      append(tabs, [addTab, addBox, h('span', { class: 'lang-spacer' }),
        codes.length > 1
          ? h('button', { type: 'button', class: 'link', title: t('lang.removeTitle', { code: cur }), onclick: function () {
              edit(function () { delete getAt(path)[key][cur]; }, { structural: true });
            } }, t('lang.remove', { code: cur }))
          : h('button', { type: 'button', class: 'link', title: t('lang.oneTitle'), onclick: function () {
              edit(function () { L.setKey(getAt(path), key, v[cur]); }, { structural: true });
            } }, t('lang.one'))]);
      append(wrap, [tabs, input, opts.voice ? voiceTools(path, key, cur) : null]);
      return wrap;
    }
    if (v === undefined || v === null || typeof v === 'string' || typeof v === 'number' || (opts.list && Array.isArray(v))) {
      var single = inputFor(v, function (text, wasList) {
        if (text === '' && opts.deleteEmpty && !wasList) setField(path, key, undefined, { coalesce: coalesce });
        else {
          edit(function () {
            var o = getAt(path);
            if (!o) o = ensurePath(path);
            L.setKey(o, key, toStored(text, wasList));
          }, { coalesce: coalesce });
        }
      });
      var toTable = h('button', { type: 'button', class: 'link', title: t('lang.translationsTitle'), onclick: function () {
        var code = S.editLang || 'en';
        edit(function () {
          var o = getAt(path) || ensurePath(path);
          var table = {};
          table[code] = v === undefined || v === null ? '' : v;
          L.setKey(o, key, table);
        }, { structural: true });
      } }, t('lang.translations'));
      append(wrap, [single, opts.voice ? voiceTools(path, key, null) : null, h('div', { class: 'lang-tools' }, toTable)]);
      return wrap;
    }
    append(wrap, h('div', { class: 'inline-warning' }, t('form.notText', { value: preview(v, 40) }),
      h('button', { type: 'button', class: 'small', onclick: function () { setField(path, key, '', { structural: true }); } }, t('form.replaceText'))));
    return wrap;
  }

  // ---- pages: "text" as a list, with "voice" and "gesture" lists in step (docs/PACK_FORMAT.md, "Pages") ----------
  var PAGE_KEYS = ['text', 'voice', 'gesture'];
  function blankLike(x) {
    if (!L.isObj(x)) return '';
    var b = {};
    L.orderedKeys(x).forEach(function (k) { b[k] = ''; });
    return b;
  }
  // Changes the pages of the node or variant at path: fn(list, key) runs on "text", and on "voice" and "gesture" when
  // they are lists (first padded with "" to the number of pages, so no entry is ever a hole). With one page left,
  // the three become plain values again.
  function editPages(path, fn) {
    edit(function () {
      var o = getAt(path);
      var n = Array.isArray(o.text) ? o.text.length : 1;
      PAGE_KEYS.forEach(function (k) {
        if (!Array.isArray(o[k])) return;
        while (o[k].length < n) o[k].push('');
        fn(o[k], k);
      });
      if (Array.isArray(o.text) && o.text.length <= 1) {
        PAGE_KEYS.forEach(function (k) {
          if (!Array.isArray(o[k])) return;
          var x = o[k][0];
          if (k === 'text') L.setKey(o, k, x === undefined || x === null ? '' : x);
          else if (x === undefined || x === null || x === '') delete o[k];
          else L.setKey(o, k, x);
        });
      }
    }, { structural: true });
  }
  function swapPages(a, i, j) { var x = a[i]; a[i] = a[j]; a[j] = x; }
  // One page becomes two: the text so far is the first page; a single voice or gesture stays with it.
  function splitPages(path) {
    edit(function () {
      var o = getAt(path) || ensurePath(path);
      var first = o.text === undefined || o.text === null ? '' : o.text;
      L.setKey(o, 'text', [first, blankLike(first)]);
    }, { structural: true });
  }
  // {"en": [...], "pt-BR": [...]} becomes [{"en": ..., "pt-BR": ...}, ...], which the editor shows page by page.
  function pagesFromLanguages(path) {
    edit(function () {
      var o = getAt(path), v = o.text, codes = L.orderedKeys(v), n = 1, pages = [];
      codes.forEach(function (c) { if (Array.isArray(v[c])) n = Math.max(n, v[c].length); });
      for (var i = 0; i < n; i++) {
        var p = {};
        codes.forEach(function (c) {
          var x = Array.isArray(v[c]) ? v[c][i] : (i === 0 ? v[c] : undefined);
          p[c] = x === undefined || x === null ? '' : x;
        });
        pages.push(p);
      }
      L.setKey(o, 'text', pages);
    }, { structural: true });
  }
  // "voice" or "gesture": one entry per page (the single value goes to the first page), or one value again.
  function perPage(path, key) {
    edit(function () {
      var o = getAt(path);
      var list = [o[key] === undefined || o[key] === null ? '' : o[key]];
      while (list.length < o.text.length) list.push('');
      L.setKey(o, key, list);
    }, { structural: true });
  }
  function onePerNode(path, key) {
    edit(function () {
      var o = getAt(path), first = o[key][0];
      if (first === undefined || first === null || first === '') delete o[key]; else L.setKey(o, key, first);
    }, { structural: true });
  }
  function linkButton(label, title, onclick) {
    return h('div', { class: 'lang-tools' }, h('button', { type: 'button', class: 'link', title: title || null, onclick: onclick }, label));
  }
  // The pages of a node or variant, one block each: its text and, when they are lists, its voice and gesture.
  function pagesBlock(path, opts) {
    var o = getAt(path), list = o.text, n = list.length;
    var voices = Array.isArray(o.voice), gestures = Array.isArray(o.gesture);
    var wrap = h('div', { class: 'pages' });
    if ((voices && o.voice.length < n) || (gestures && o.gesture.length < n)) {
      wrap.appendChild(h('div', { class: 'inline-warning' }, t('pages.short'),
        h('button', { type: 'button', class: 'small', onclick: function () { editPages(path, function () {}); } }, t('pages.fill'))));
    }
    list.forEach(function (p, i) {
      var tools = h('span', { class: 'page-tools' },
        h('button', { type: 'button', class: 'small', disabled: i === 0, title: t('pages.up'), 'aria-label': t('pages.up'),
          onclick: function () { editPages(path, function (a) { swapPages(a, i, i - 1); }); } }, '↑'),
        h('button', { type: 'button', class: 'small', disabled: i === n - 1, title: t('pages.down'), 'aria-label': t('pages.down'),
          onclick: function () { editPages(path, function (a) { swapPages(a, i, i + 1); }); } }, '↓'),
        h('button', { type: 'button', class: 'small danger', onclick: function () { editPages(path, function (a) { a.splice(i, 1); }); } }, t('pages.remove')));
      var parts = [h('div', { class: 'page-head' }, h('span', { class: 'page-title' }, t('pages.page', { n: i + 1, total: n })), tools),
        field(t('field.text'), langText(path.concat('text'), i, { multiline: true, rows: 3, placeholder: i === 0 ? opts.textPlaceholder : t('ph.pageText') }),
          { path: path.concat(['text', i]), code: 'text' })];
      if (voices && i < o.voice.length) {
        parts.push(field(t('field.voice'), langText(path.concat('voice'), i, { mono: true, placeholder: 'voice/page' + (i + 1) + '.wav', voice: true }),
          { path: path.concat(['voice', i]), code: 'voice' }));
      }
      if (gestures && i < o.gesture.length) {
        var gc = gestureControl(path.concat('gesture'), i, 'page');
        parts.push(field(t('field.gesture'), gc.el, { path: path.concat(['gesture', i]), code: 'gesture', id: gc.id }));
      }
      wrap.appendChild(h('div', { class: 'page-block' }, parts));
    });
    wrap.appendChild(h('div', { class: 'add-row' }, h('button', { type: 'button', class: 'small', onclick: function () {
      editPages(path, function (a, k) { a.push(k === 'text' ? blankLike(a[a.length - 1]) : ''); });
    } }, t('pages.add'))));
    return wrap;
  }
  // The fields of a line (node or variant): text (or its pages), voice and gesture.
  // opts: {textPlaceholder, rows, deleteEmpty, voicePlaceholder, voiceHelp, gestureMode}
  function lineEditor(path, opts) {
    var o = getAt(path) || {};
    var pages = Array.isArray(o.text);
    var out = {};
    var textPath = path.concat('text'), voicePath = path.concat('voice'), gesturePath = path.concat('gesture');
    if (pages) {
      out.text = field(t('pages.label', { n: o.text.length }), pagesBlock(path, opts), { path: textPath, code: 'text', stacked: true, help: t('help.pages') });
    } else if (L.isObj(o.text) && L.orderedKeys(o.text).some(function (k) { return Array.isArray(o.text[k]); })) {
      out.text = field(t('field.text'), h('div', { class: 'inline-warning' }, t('pages.perLanguage'),
        h('button', { type: 'button', class: 'small', onclick: function () { pagesFromLanguages(path); } }, t('pages.toPageTables'))), { path: textPath, code: 'text' });
    } else {
      out.text = field(t('field.text'), langText(path, 'text', { multiline: true, rows: opts.rows || 3, placeholder: opts.textPlaceholder, deleteEmpty: opts.deleteEmpty }),
        { path: textPath, code: 'text', extra: linkButton(t('pages.split'), t('pages.splitTitle'), function () { splitPages(path); }) });
    }
    if (pages && Array.isArray(o.voice)) {
      out.voice = field(t('field.voice'), h('div', { class: 'muted' }, t('pages.voiceEach')),
        { path: voicePath, code: 'voice', extra: linkButton(t('pages.voiceOne'), null, function () { onePerNode(path, 'voice'); }) });
    } else {
      out.voice = field(t('field.voice'), langText(path, 'voice', { mono: true, placeholder: opts.voicePlaceholder, deleteEmpty: true, voice: true }),
        { path: voicePath, code: 'voice', help: opts.voiceHelp || (pages ? t('pages.voiceFirst') : null),
          extra: pages ? linkButton(t('pages.voicePerPage'), null, function () { perPage(path, 'voice'); }) : null });
    }
    if (pages && Array.isArray(o.gesture)) {
      out.gesture = field(t('field.gesture'), h('div', { class: 'muted' }, t('pages.gestureEach')),
        { path: gesturePath, code: 'gesture', extra: linkButton(t('pages.gestureOne'), null, function () { onePerNode(path, 'gesture'); }) });
    } else {
      var gc = gestureControl(path, 'gesture', opts.gestureMode);
      out.gesture = field(t('field.gesture'), gc.el, { path: gesturePath, code: 'gesture', id: gc.id,
        extra: pages ? linkButton(t('pages.gesturePerPage'), null, function () { perPage(path, 'gesture'); }) : null });
    }
    return out;
  }

  function describeCondition(c) {
    if (typeof c !== 'string' && typeof c !== 'number' && typeof c !== 'boolean') return { cls: 'bad', text: t('desc.notText', { value: preview(c, 40) }) };
    var p = L.parseCondition(c);
    if (p.kind === 'invalid') return { cls: 'bad', text: t('desc.condInvalid') };
    var text;
    if (p.kind === 'flag') text = t(p.negate ? 'desc.flagOff' : 'desc.flagOn', { name: p.name });
    else {
      if (['>=', '<=', '>', '<'].indexOf(p.op) >= 0 && L.luaToNumber(p.value) === null) return { cls: 'warn', text: t('desc.notNumber', { value: p.value }) };
      text = t(p.op === '!=' ? 'desc.isNot' : (p.op === '=' || p.op === '==') ? 'desc.is' : 'desc.compare', { name: p.name, op: p.op, value: p.value });
    }
    if (p.name.charAt(0) === '_' && ['_hour', '_hours_since', '_talks'].indexOf(p.name) < 0) return { cls: 'warn', text: t('desc.notAuto', { name: p.name }) };
    return { cls: '', text: t('desc.reads', { text: text }) + (p.text !== String(c) ? '   ' + t('desc.spaces') : '') };
  }
  function describeAction(a) {
    if (typeof a !== 'string' && typeof a !== 'number') return { cls: 'bad', text: t('desc.notText', { value: preview(a, 40) }) };
    var p = L.parseAction(a);
    if (p.kind === 'invalid') return { cls: 'bad', text: t('desc.actionInvalid') };
    if (p.name.charAt(0) === '_' || p.name.indexOf(':_') >= 0) return { cls: 'warn', text: t('desc.reserved') };
    if (p.op === '=') return p.value.charAt(0) === '=' ? { cls: 'warn', text: t('desc.doubleEq', { name: p.name, value: p.value, fixed: p.value.slice(1) }) } : { cls: '', text: t('desc.sets', { name: p.name, value: p.value }) };
    if (L.luaToNumber(p.value) === null) return { cls: 'warn', text: t('desc.actionNotNumber', { value: p.value }) };
    return { cls: '', text: t(p.op === '+=' ? 'desc.adds' : 'desc.subtracts', { name: p.name, value: p.value }) };
  }

  // A list of conditions, actions or names; one string is kept as a string. kind: 'condition' | 'action' | 'name'
  function listControl(path, key, kind, opts) {
    opts = opts || {};
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var wasString = v !== undefined && !Array.isArray(v);
    var items = v === undefined ? [] : Array.isArray(v) ? v.slice() : [v];
    var wrap = h('div', { class: 'list-control', id: opts.id || null });
    var describe = opts.describe || (kind === 'condition' ? describeCondition : kind === 'action' ? describeAction : null);
    function write(newItems, structural) {
      edit(function () {
        var o = getAt(path) || ensurePath(path);
        if (!newItems.length && !opts.alwaysList) delete o[key];
        else if (newItems.length === 1 && !opts.alwaysList && (wasString || v === undefined) && typeof newItems[0] !== 'object') L.setKey(o, key, newItems[0]);
        else L.setKey(o, key, newItems);
      }, structural ? { structural: true } : { coalesce: pk(path.concat(key)) });
    }
    if (L.isObj(v)) {
      append(wrap, h('div', { class: 'inline-warning' }, t('form.objectIgnored'),
        h('button', { type: 'button', class: 'small', onclick: function () { setField(path, key, undefined, { structural: true }); } }, t('form.removeIt'))));
      return wrap;
    }
    items.forEach(function (item, i) {
      var p = Array.isArray(v) ? path.concat([key, i]) : path.concat([key]);
      var editable = typeof item === 'string' || typeof item === 'number';
      var input = h('input', { type: 'text', class: 'mono', dir: 'ltr', value: editable ? String(item) : preview(item, 200), disabled: !editable,
        'aria-label': (opts.label || kind) + ' ' + (i + 1), placeholder: opts.placeholder, spellcheck: 'false', autocomplete: 'off' });
      var fb = describe ? h('div', { class: 'feedback' }) : null;
      function refresh() {
        if (!fb) return;
        var d = describe(input.value);
        fb.hidden = !d;
        if (d) { fb.textContent = d.text; fb.className = 'feedback' + (d.cls ? ' ' + d.cls : ''); }
      }
      refresh();
      input.addEventListener('input', function () {
        items[i] = input.value;
        refresh();
        write(items, false);
      });
      var remove = h('button', { type: 'button', class: 'small danger', 'aria-label': t('form.removeItem', { what: opts.label || kind, n: i + 1 }), onclick: function () {
        items.splice(i, 1);
        write(items, true);
      } }, t('ui.remove'));
      wrap.appendChild(h('div', { class: 'list-item', 'data-path': pk(p) }, input, remove, fb));
    });
    wrap.appendChild(h('div', { class: 'list-actions' }, h('button', { type: 'button', class: 'small', onclick: function () {
      items.push('');
      write(items, true);
      setTimeout(function () { var inputs = document.querySelectorAll('[data-path^="' + CSS.escape(pk(path.concat([key])).slice(0, -1)) + '"] input'); if (inputs.length) inputs[inputs.length - 1].focus(); }, 0);
    } }, opts.addLabel || t('ui.add'))));
    return wrap;
  }

  function numberInput(path, key, opts) {
    opts = opts || {};
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var input = h('input', { type: 'text', inputmode: 'decimal', dir: 'ltr', id: opts.id || nextId(), placeholder: opts.placeholder || '', autocomplete: 'off', style: 'max-width: 160px' });
    input.value = v === undefined ? '' : typeof v === 'number' ? String(v) : L.luaToString(v);
    var fb = h('div', { class: 'feedback bad', hidden: true });
    input.addEventListener('input', function () {
      var x = input.value.trim();
      if (x === '') { input.classList.remove('invalid'); fb.hidden = true; setField(path, key, undefined, { coalesce: pk(path.concat(key)) }); return; }
      var n = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(x) ? Number(x) : NaN;
      if (isNaN(n) || (opts.min !== undefined && n < opts.min)) { input.classList.add('invalid'); fb.hidden = false; fb.textContent = t('form.notNumber'); return; }
      input.classList.remove('invalid'); fb.hidden = true;
      setField(path, key, n, { coalesce: pk(path.concat(key)) });
    });
    var wrap = h('div', { class: 'row' }, input, opts.after ? h('span', { class: 'muted' }, opts.after) : null);
    return h('div', null, wrap, fb);
  }

  function boolSelect(path, key, labels) {
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var cur = v === undefined ? '' : v === true ? 'true' : v === false ? 'false' : '__other';
    var items = [{ value: '', label: labels[0] }, { value: 'true', label: labels[1] }, { value: 'false', label: labels[2] }];
    if (cur === '__other') items.push({ value: '__other', label: t('form.notBool', { value: preview(v, 30) }) });
    var s = selectEl(items, cur, { id: nextId(), style: 'max-width: 420px' });
    s.addEventListener('change', function () {
      setField(path, key, s.value === '' ? undefined : s.value === 'true' ? true : s.value === 'false' ? false : v, {});
    });
    return s;
  }

  function nodeNames() { return S.doc && L.isObj(S.doc.nodes) ? L.orderedKeys(S.doc.nodes) : []; }

  // The "goto" of an option, topic or entry rule. kind: 'option' | 'topic' | 'entry'
  function targetControl(path, kind) {
    var o = getAt(path);
    var g = o.goto;
    var names = nodeNames();
    var wrap = h('div', { class: 'stack' });
    var cur, missing = null;
    if (g === undefined || g === null) cur = '';
    else if (typeof g !== 'string') cur = '__bad';
    else if (g === '@hub' || g === '@back') cur = g;
    else if (g.indexOf(':') >= 0) cur = '__cross';
    else if (names.indexOf(g) >= 0) cur = 'n:' + g;
    else { cur = 'n:' + g; missing = g; }
    var items = [{ value: '', label: kind === 'entry' ? t('goto.startDefault') : t('goto.ends') }];
    var nodeItems = names.map(function (n) { return { value: 'n:' + n, label: n }; });
    if (missing !== null) nodeItems.unshift({ value: 'n:' + missing, label: t('goto.missing', { name: missing }), cls: 'missing' });
    items.push({ group: t('goto.groupNodes'), items: nodeItems });
    if (kind !== 'entry') items.push({ group: t('goto.groupSpecial'), items: [{ value: '@hub', label: t('goto.hub') }, { value: '@back', label: t('goto.back') }] });
    items.push({ value: '__cross', label: t('goto.cross') });
    if (cur === '__bad') items.push({ value: '__bad', label: t('goto.bad', { value: preview(g, 30) }) });
    var id = nextId();
    var s = selectEl(items, cur, { id: id, class: missing !== null || cur === '__bad' ? 'invalid' : null });
    var cross = h('input', { type: 'text', class: 'mono', dir: 'ltr', placeholder: 'other_pack:node', value: cur === '__cross' ? g : '', hidden: cur !== '__cross', 'aria-label': t('goto.crossLabel'), spellcheck: 'false', autocomplete: 'off' });
    s.addEventListener('change', function () {
      var val = s.value;
      if (val === '__cross') { cross.hidden = false; cross.focus(); return; }
      cross.hidden = true;
      edit(function () {
        var obj = getAt(path);
        if (val === '') { delete obj.goto; if (kind !== 'entry') L.setKey(obj, 'end', true); }
        else { L.setKey(obj, 'goto', val.slice(0, 2) === 'n:' ? val.slice(2) : val); if (obj.end !== undefined && obj.end !== false) delete obj.end; }
      }, { structural: true });
    });
    cross.addEventListener('input', function () {
      var x = cross.value.trim();
      edit(function () {
        var obj = getAt(path);
        if (x) { L.setKey(obj, 'goto', x); if (obj.end !== undefined && obj.end !== false) delete obj.end; } else delete obj.goto;
      }, { coalesce: pk(path.concat('goto')) });
    });
    append(wrap, [s, cross]);
    if (g !== undefined && g !== null && L.luaTruthy(o.end)) {
      wrap.appendChild(h('div', { class: 'inline-warning' }, t('goto.bothWarning'),
        h('button', { type: 'button', class: 'small', onclick: function () { edit(function () { delete getAt(path).end; }, { structural: true }); } }, t('goto.removeEnd')),
        h('button', { type: 'button', class: 'small', onclick: function () { edit(function () { delete getAt(path).goto; }, { structural: true }); } }, t('goto.removeGoto'))));
    }
    if (o.end !== undefined && typeof o.end !== 'boolean') wrap.appendChild(h('div', { class: 'inline-warning' }, t('goto.endNotBool', { value: preview(o.end, 20) })));
    return { el: wrap, id: id };
  }

  // mode: 'node', 'variant', 'stance', or 'page' (one entry of a "gesture" list: no gesture is "", never a hole).
  function gestureControl(path, key, mode) {
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var GN = L.GESTURES;
    var none = mode === 'page' ? '' : undefined;
    var cur;
    if (v === undefined || v === null || v === '') cur = '';
    else if (v === false) cur = '__false';
    else if (typeof v === 'string' && L.hasOwn(GN, v)) cur = 'g:' + v;
    else if (typeof v === 'string' && L.AI_EVENTS.indexOf(v) >= 0) cur = 'e:' + v;
    else cur = '__other';
    var items = [
      { value: '', label: mode === 'stance' ? t('gesture.defaultTalk') : mode === 'variant' ? t('gesture.nodes') : t('gesture.none') },
      { value: '__false', label: mode === 'stance' ? t('gesture.off') : t('gesture.false') },
      { group: t('gesture.group'), items: Object.keys(GN).map(function (k) { return { value: 'g:' + k, label: k + ' — ' + t('gesture.' + k) }; }) },
      { group: t('gesture.eventsGroup'), items: L.AI_EVENTS.map(function (e) { return { value: 'e:' + e, label: e }; }) },
      { value: '__other', label: t('gesture.other') }
    ];
    var id = nextId();
    var s = selectEl(items, cur, { id: id });
    var other = h('input', { type: 'text', class: 'mono', dir: 'ltr', value: cur === '__other' ? L.luaToString(v) : '', hidden: cur !== '__other', placeholder: 'Sequencer_ActionOnce_Hello', 'aria-label': t('gesture.otherLabel'), spellcheck: 'false', autocomplete: 'off' });
    var fb = h('div', { class: 'feedback' });
    function refresh(val) {
      if (val === undefined || val === null || val === false || val === '') { fb.textContent = ''; return; }
      var r = L.resolveGesture(val);
      fb.textContent = r.kind === 'unknown' ? t('gesture.unknown') : t('gesture.sends', { event: r.event });
      fb.className = 'feedback' + (r.kind === 'unknown' ? ' bad' : '');
    }
    refresh(v);
    s.addEventListener('change', function () {
      var val = s.value;
      if (val === '__other') { other.hidden = false; other.focus(); return; }
      other.hidden = true;
      var nv = val === '' ? none : val === '__false' ? false : val.slice(2);
      refresh(nv);
      setField(path, key, nv, {});
    });
    other.addEventListener('input', function () {
      var x = other.value.trim();
      var nv = x === '' ? none : (typeof v === 'number' && L.luaToNumber(x) !== null ? Number(x) : x);
      refresh(nv);
      setField(path, key, nv, { coalesce: pk(path.concat(key)) });
    });
    return { el: h('div', { class: 'stack' }, s, other, fb), id: id };
  }

  function nativeLineControl(path, key) {
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var names = L.DIALOG_TYPE_NAMES;
    var cur, note = null;
    if (v === undefined || v === null || v === false) cur = '';
    else {
      var r = L.resolveDialogType(v);
      if (r.ok && r.known) { cur = 't:' + names[r.number]; if (typeof v !== 'string' || v !== names[r.number]) note = t('native.storedAs', { value: preview(v, 20), name: names[r.number] }); }
      else cur = '__other';
    }
    var items = [{ value: '', label: t('native.none') }, { group: t('native.group'), items: names.map(function (n, i) { return { value: 't:' + n, label: n + ' (' + i + ')' }; }) }, { value: '__other', label: t('native.other') }];
    var id = nextId();
    var s = selectEl(items, cur, { id: id });
    var other = h('input', { type: 'text', class: 'mono', dir: 'ltr', value: cur === '__other' ? L.luaToString(v) : '', hidden: cur !== '__other', placeholder: 'Friendly_Hello / 25', 'aria-label': t('native.otherLabel'), spellcheck: 'false', autocomplete: 'off' });
    var fb = h('div', { class: 'feedback' }, note || '');
    function refresh(val) {
      if (val === undefined || val === '' || val === null) { fb.textContent = ''; return; }
      var r = L.resolveDialogType(val);
      fb.textContent = !r.ok ? t('native.unknown') : !r.known ? t('native.notInList') : (note || '');
      fb.className = 'feedback' + (!r.ok || !r.known ? ' bad' : '');
    }
    if (cur === '__other') refresh(v);
    s.addEventListener('change', function () {
      if (s.value === '__other') { other.hidden = false; other.focus(); return; }
      other.hidden = true;
      note = null;
      var nv = s.value === '' ? undefined : s.value.slice(2);
      refresh(nv);
      setField(path, key, nv, {});
    });
    other.addEventListener('input', function () {
      var x = other.value.trim();
      var nv = x === '' ? undefined : /^\d+$/.test(x) ? Number(x) : x;
      refresh(nv);
      setField(path, key, nv, { coalesce: pk(path.concat(key)) });
    });
    return { el: h('div', { class: 'stack' }, s, other, fb), id: id };
  }

  function mouthControl(path, key, isPack) {
    var obj = getAt(path);
    var v = obj ? obj[key] : undefined;
    var cur = v === undefined ? '' : v === 'auto' ? 'auto' : v === false ? '__false' : '__list';
    var items = [{ value: '', label: isPack ? t('mouth.defaultAuto') : t('mouth.packs') }, { value: 'auto', label: t('mouth.auto') },
                 { value: '__false', label: t('mouth.off') }, { value: '__list', label: t('mouth.list') }];
    var id = nextId();
    var s = selectEl(items, cur, { id: id, style: 'max-width: 420px' });
    var listText = Array.isArray(v) ? v.map(L.luaToString).join(', ') : cur === '__list' ? L.luaToString(v) : '';
    var list = h('input', { type: 'text', class: 'mono', dir: 'ltr', value: listText, hidden: cur !== '__list', placeholder: 'Hello, Thank / 0, 4', 'aria-label': t('mouth.listLabel'), spellcheck: 'false', autocomplete: 'off' });
    var fb = h('div', { class: 'feedback' });
    function refresh(val) {
      if (val === undefined || val === false || val === 'auto') { fb.textContent = ''; return; }
      var m = L.mouthTypes(null, { mouth: val });
      fb.textContent = m.unknown.length ? t('mouth.unknown', { list: m.unknown.join(', ') }) : t('mouth.types', { list: m.value });
      fb.className = 'feedback' + (m.unknown.length ? ' bad' : '');
    }
    refresh(v);
    s.addEventListener('change', function () {
      if (s.value === '__list') { list.hidden = false; list.focus(); return; }
      list.hidden = true;
      var nv = s.value === '' ? undefined : s.value === '__false' ? false : 'auto';
      refresh(nv);
      setField(path, key, nv, {});
    });
    list.addEventListener('input', function () {
      var x = list.value.trim();
      var nv;
      if (x === '') nv = undefined;
      else if (typeof v === 'string' && v !== 'auto') nv = x;
      else nv = x.split(/[\s,]+/).filter(Boolean).map(function (y) { return /^\d+$/.test(y) ? Number(y) : y; });
      refresh(nv);
      setField(path, key, nv, { coalesce: pk(path.concat(key)) });
    });
    return { el: h('div', { class: 'stack' }, s, list, fb), id: id };
  }

  // Fields Parley does not know, kept as they are; a typo can be renamed in one click.
  function unknownFields(path, kind) {
    var obj = getAt(path);
    if (!L.isObj(obj)) return null;
    var known = L.FIELDS[kind];
    var keys = L.orderedKeys(obj).filter(function (k) { return known.indexOf(k) < 0 && !(kind === 'option' && k === 'topics'); });
    if (!keys.length) return null;
    return h('div', { class: 'unknown-fields' }, keys.map(function (k) {
      var suggestion = L.closest(k, known);
      var target = suggestion && !L.hasOwn(obj, suggestion) ? suggestion : null;
      return h('div', { class: 'field', 'data-path': pk(path.concat(k)) },
        h('div', { class: 'label' }, h('code', { class: 'unknown-key', dir: 'ltr' }, k)),
        h('div', { class: 'control' },
          h('div', { class: 'mono muted', dir: 'ltr', style: 'overflow-wrap:anywhere' }, preview(obj[k], 120)),
          h('div', { class: 'row' },
            h('span', { class: 'help grow' }, t('unknown.help') + (suggestion ? ' ' + t('chk.didYouMean', { name: suggestion }) : '')),
            target ? h('button', { type: 'button', class: 'small', onclick: function () { edit(function () { L.renameKey(getAt(path), k, target); }, { structural: true }); } }, t('unknown.renameTo', { name: target })) : null,
            h('button', { type: 'button', class: 'small danger', onclick: function () { edit(function () { delete getAt(path)[k]; }, { structural: true }); } }, t('ui.remove')))));
    }));
  }

  function section(title, body, opts) {
    opts = opts || {};
    return h('section', { class: 'section', id: opts.id || null, 'data-path': opts.path ? pk(opts.path) : null },
      h('div', { class: 'section-head' }, h('h2', null, title), opts.tools || (opts.help ? h('span', { class: 'help' }, opts.help) : null)),
      h('div', { class: 'section-body' }, body));
  }

  // details/summary item with Up / Down / Remove. open state is kept in S.open by path.
  function itemCard(path, index, count, summaryContent, bodyBuilder, opts) {
    opts = opts || {};
    var key = pk(path);
    var d = h('details', { class: 'item', 'data-path': key, open: !!S.open[key] });
    d.addEventListener('toggle', function () {
      S.open[key] = d.open;
      if (d.open && !d.dataset.built) { d.dataset.built = '1'; append(body, bodyBuilder()); }
    });
    function stop(e) { e.preventDefault(); e.stopPropagation(); }
    var buttons = h('span', { class: 'item-buttons' },
      h('button', { type: 'button', class: 'small', disabled: index === 0, title: t('ui.moveUp'), onclick: function (e) { stop(e); opts.move(index, -1); } }, t('ui.up')),
      h('button', { type: 'button', class: 'small', disabled: index === count - 1, title: t('ui.moveDown'), onclick: function (e) { stop(e); opts.move(index, 1); } }, t('ui.down')),
      h('button', { type: 'button', class: 'small danger', onclick: function (e) { stop(e); opts.remove(index); } }, t('ui.remove')));
    var summary = h('summary', null, h('span', { class: 'item-index' }, String(index + 1)), h('span', { class: 'item-title' }, summaryContent), buttons);
    var body = h('div', { class: 'item-body' });
    append(d, [summary, body]);
    if (d.open) { d.dataset.built = '1'; append(body, bodyBuilder()); }
    return d;
  }
  function markerLikeRow(path, index, label, cls, buttons) {
    return h('div', { class: 'item marker' + (cls ? ' ' + cls : ''), 'data-path': pk(path) }, h('span', { class: 'item-index' }, String(index + 1)), h('span', null, label), h('span', { class: 'item-buttons' }, buttons));
  }

  function listOps(listPath) {
    function swapOpen(a, b) {
      var ka = pk(listPath.concat([a])), kb = pk(listPath.concat([b]));
      var x = S.open[ka]; S.open[ka] = S.open[kb]; S.open[kb] = x;
    }
    return {
      move: function (i, dir) {
        edit(function () { var arr = getAt(listPath); var x = arr[i]; arr[i] = arr[i + dir]; arr[i + dir] = x; }, { structural: true });
        swapOpen(i, i + dir);
        renderEditors();
      },
      remove: function (i) {
        edit(function () { getAt(listPath).splice(i, 1); }, { structural: false });
        Object.keys(S.open).forEach(function (k) { if (k.indexOf(pk(listPath).slice(0, -1)) === 0) delete S.open[k]; });
        renderEditors();
      }
    };
  }

  function condSummary(c, always) {
    if (c === undefined) return always ? h('span', { class: 't2' }, t('item.always')) : null;
    var x = Array.isArray(c) ? c.map(L.luaToString).join(', ') : L.luaToString(c);
    return h('span', { class: 't2', dir: 'ltr' }, 'if ' + x);
  }
  function targetSummary(o, kind) {
    var x = L.classifyTarget(o, S.doc, packName());
    if (kind === 'entry' && !L.luaTruthy(o.goto)) return h('span', { class: 'target', dir: 'ltr' }, 'start');
    var label = { end: 'end', hub: '@hub', back: '@back' }[x.kind] || (x.kind === 'cross' ? x.pack + ':' + x.name : x.name);
    return h('span', { class: 'target' + (x.kind === 'missing' ? ' bad' : ''), dir: 'ltr' }, label + (x.kind === 'missing' ? ' ' + t('item.missingMark') : ''));
  }
  // A text in the editing language; for pages ("text" as a list), the first page.
  function textOf(v) { return L.pageTexts(v, S.editLang || 'en')[0]; }

  // Options of a node or variant, or the pack's topics. kind: 'option' | 'topic'
  function optionsEditor(listPath, kind, opts) {
    opts = opts || {};
    var list = getAt(listPath);
    var arr = Array.isArray(list) ? list : [];
    var ops = listOps(listPath);
    var wrap = h('div', { class: 'items' });
    if (list !== undefined && !Array.isArray(list)) {
      wrap.appendChild(h('div', { class: 'inline-warning' }, t('form.notList', { field: listPath[listPath.length - 1], value: preview(list, 30) }),
        h('button', { type: 'button', class: 'small', onclick: function () { edit(function () { L.setKey(getAt(listPath.slice(0, -1)), listPath[listPath.length - 1], []); }, { structural: true }); } }, t('form.emptyList'))));
      return wrap;
    }
    arr.forEach(function (o, i) {
      var path = listPath.concat([i]);
      if (L.isTopicsMarker(o)) {
        wrap.appendChild(markerLikeRow(path, i, t('item.topicsHere'), null, [
          h('button', { type: 'button', class: 'small', disabled: i === 0, onclick: function () { ops.move(i, -1); } }, t('ui.up')),
          h('button', { type: 'button', class: 'small', disabled: i === arr.length - 1, onclick: function () { ops.move(i, 1); } }, t('ui.down')),
          h('button', { type: 'button', class: 'small danger', onclick: function () { ops.remove(i); } }, t('ui.remove'))]));
        return;
      }
      if (!L.isObj(o)) {
        wrap.appendChild(markerLikeRow(path, i, t('item.notOption', { value: preview(o, 50) }), 'bad', [h('button', { type: 'button', class: 'small danger', onclick: function () { ops.remove(i); } }, t('ui.remove'))]));
        return;
      }
      var text = textOf(o.text);
      var summary = [h('span', { class: 't1' }, h('span', { dir: AUTO_DIR }, text || t('item.noText')), h('span', { class: 'arrow' }, '→'), targetSummary(o, kind)), condSummary(o['if'])];
      wrap.appendChild(itemCard(path, i, arr.length, summary, function () {
        var x = targetControl(path, kind);
        var rows = [
          field(t('field.optionText'), langText(path, 'text', { placeholder: t('ph.optionText') }), { path: path.concat('text'), code: 'text' }),
          field(t('field.showsIf'), listControl(path, 'if', 'condition', { addLabel: t('ui.addCondition'), placeholder: 'met, !met, trust>=3', label: t('word.condition') }), { path: path.concat('if'), code: 'if', help: t('help.showsIf') }),
          field(t('field.actions'), listControl(path, 'do', 'action', { addLabel: t('ui.addAction'), placeholder: 'met=1, trust+=1', label: t('word.action') }), { path: path.concat('do'), code: 'do', help: t('help.optionDo') }),
          field(t('field.next'), x.el, { path: path.concat('goto'), code: 'goto / end', id: x.id })
        ];
        if (kind === 'topic') rows.push(field(t('field.topicNpcs'), topicNpcs(path), { path: path.concat('npcs'), code: 'npcs', help: t('help.topicNpcs') }));
        rows.push(unknownFields(path, kind));
        return rows;
      }, ops));
    });
    var hasMarker = arr.some(L.isTopicsMarker);
    wrap.appendChild(h('div', { class: 'add-row' },
      h('button', { type: 'button', class: 'small', onclick: function () {
        edit(function () {
          var l = getAt(listPath);
          if (!Array.isArray(l)) { L.setKey(getAt(listPath.slice(0, -1)) || ensurePath(listPath.slice(0, -1)), listPath[listPath.length - 1], []); l = getAt(listPath); }
          var firstNode = nodeNames()[0];
          l.push(kind === 'topic' && firstNode !== undefined ? { text: '', goto: firstNode } : { text: '', end: true });
          S.open[pk(listPath.concat([l.length - 1]))] = true;
        }, { structural: true });
      } }, kind === 'topic' ? t('ui.addTopic') : t('ui.addOption')),
      opts.marker && !hasMarker ? h('button', { type: 'button', class: 'small', title: t('ui.addMarkerTitle'), onclick: function () {
        edit(function () {
          var l = getAt(listPath);
          if (!Array.isArray(l)) { L.setKey(getAt(listPath.slice(0, -1)), listPath[listPath.length - 1], []); l = getAt(listPath); }
          var at = l.length;
          for (var j = 0; j < l.length; j++) if (L.isObj(l[j]) && !L.isTopicsMarker(l[j]) && L.optionEnds(l[j])) { at = j; break; }
          l.splice(at, 0, { topics: true });
        }, { structural: true });
      } }, t('ui.addMarker')) : null));
    return wrap;
  }

  function addPackNpc(internal) {
    edit(function () {
      if (!Array.isArray(S.doc.npcs)) L.setKey(S.doc, 'npcs', []);
      if (S.doc.npcs.indexOf(internal) < 0) S.doc.npcs.push(internal);
    }, { structural: true });
  }
  function topicNpcs(path) {
    var o = getAt(path);
    var packNpcs = Array.isArray(S.doc.npcs) ? S.doc.npcs.filter(function (n) { return typeof n === 'string' && n; }) : [];
    var cur = Array.isArray(o.npcs) ? o.npcs : [];
    var all = packNpcs.concat(cur.filter(function (n) { return packNpcs.indexOf(n) < 0; }));
    var checks = all.length ? h('div', { class: 'npc-checks' }, all.map(function (n) {
      var cb = h('input', { type: 'checkbox', checked: cur.indexOf(n) >= 0 });
      cb.addEventListener('change', function () {
        edit(function () {
          var obj = getAt(path);
          var list = Array.isArray(obj.npcs) ? obj.npcs.slice() : [];
          if (cb.checked) { if (list.indexOf(n) < 0) list.push(n); } else list = list.filter(function (x) { return x !== n; });
          if (list.length) L.setKey(obj, 'npcs', list); else delete obj.npcs;
        }, { structural: true });
      });
      var name = npcName(n);
      return h('label', null, cb, h('span', { class: 'mono', dir: 'ltr' }, n), name ? h('span', { class: 'muted' }, name) : null, packNpcs.indexOf(n) < 0 ? h('span', { class: 'tag warning' }, t('topic.notInNpcs')) : null);
    })) : h('div', { class: 'muted' }, t('topic.noNpcs'));
    var search = npcSearch(function (internal) {
      var inPack = packNpcs.indexOf(internal) >= 0;
      edit(function () {
        var obj = getAt(path);
        var list = Array.isArray(obj.npcs) ? obj.npcs.slice() : [];
        if (list.indexOf(internal) < 0) list.push(internal);
        L.setKey(obj, 'npcs', list);
        if (!inPack) { if (!Array.isArray(S.doc.npcs)) L.setKey(S.doc, 'npcs', []); S.doc.npcs.push(internal); }
      }, { structural: true });
      status(inPack ? t('npc.addedTopic', { name: npcLabel(internal) }) : t('npc.addedTopicAndPack', { name: npcLabel(internal) }), 'ok');
    }, function (internal) { return cur.indexOf(internal) >= 0; });
    return h('div', { class: 'stack' }, checks, search);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Welcome
  // ---------------------------------------------------------------------------------------------------------------
  function renderWelcome() {
    var p = $('panel-welcome');
    p.textContent = '';
    function card(title, help, fn) { return h('button', { type: 'button', class: 'welcome-card', onclick: fn }, h('strong', null, title), h('span', null, help)); }
    append(p, h('div', { class: 'welcome' },
      h('h1', null, t('welcome.title')),
      h('p', { class: 'lead' }, t('welcome.lead')),
      h('div', { class: 'welcome-grid' },
        h('div', { class: 'welcome-card welcome-open' }, h('strong', null, t('welcome.openTitle')), h('span', null, t('welcome.openHelp')),
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'small primary', onclick: openFolder }, t('menu.openFolder')), h('button', { type: 'button', class: 'small', onclick: openFile }, t('menu.openFile')))),
        card(t('welcome.example'), t('welcome.exampleHelp'), function () { S.demo = true; loadText(DEMO_MONK, { fileName: 'dialogue.json', packId: 'example_monk', tab: 'nodes' }); }),
        card(t('welcome.newMain'), t('welcome.newMainHelp'), function () { newPack('main'); }),
        card(t('welcome.newAddon'), t('welcome.newAddonHelp'), function () { newPack('addon'); })),
      h('p', { class: 'welcome-foot' }, t('welcome.foot'))));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Pack tab
  // ---------------------------------------------------------------------------------------------------------------
  var PACK_SECTIONS = [
    { id: 'sec-pack', title: 'pack.secPack', keys: ['format', 'npcs', 'display_name', 'title', 'priority'] },
    { id: 'sec-opening', title: 'pack.secOpening', keys: ['ctrl_menu', 'prompt', 'stance', 'exit_text', 'continue_text'] },
    { id: 'sec-voice', title: 'pack.secVoice', keys: ['volume', 'mouth'] },
    { id: 'sec-entry', title: 'pack.secEntry', keys: ['entry'] },
    { id: 'sec-topics', title: 'pack.secTopics', keys: ['topics'] },
    { id: 'sec-loose', title: 'pack.secLoose', keys: ['on_approach', 'after_combat'] },
    { id: 'sec-other', title: 'pack.secOther', keys: [] }
  ];
  function renderPack() {
    var panel = $('panel-pack');
    var oldContent = panel.querySelector('.pack-content');
    var scroll = oldContent ? oldContent.scrollTop : 0;
    panel.textContent = '';
    var d = S.doc;
    var nav = h('nav', { class: 'side-nav', 'aria-label': t('pack.sections') });
    var content = h('div', { class: 'pack-content' });
    var inner = h('div', { class: 'pack-content-inner' });
    content.appendChild(inner);
    var addon = L.isAddon(d);
    append(inner, [h('h1', null, t(addon ? 'pack.addonTitle' : 'pack.mainTitle')), h('p', { class: 'page-lead' }, t(addon ? 'pack.addonLead' : 'pack.mainLead'))]);

    // Pack
    var idInput = h('input', { type: 'text', id: 'packIdInput', class: 'mono', dir: 'ltr', value: S.packId, placeholder: 'my_pack', spellcheck: 'false', autocomplete: 'off', style: 'max-width: 360px' });
    var idFb = h('div', { class: 'feedback bad', hidden: true });
    idInput.addEventListener('input', function () {
      var v = idInput.value.trim();
      idFb.hidden = /^[A-Za-z0-9 _.\-]{1,80}$/.test(v) || v === '';
      idFb.textContent = t('pack.idInvalid');
      S.packId = v;
      rememberPackId();
      S.pv.convo = null;
      updateFileInfo();
      scheduleCheck();
    });
    // the graph positions follow the pack to its new id once the field is left
    var idBefore = S.packId;
    idInput.addEventListener('change', function () { moveLayout(idBefore, S.packId); idBefore = S.packId; });
    var npcList = listControl([], 'npcs', 'name', { alwaysList: true, addLabel: t('pack.addNpcByHand'), placeholder: 'NHM_Citizen_3055', label: t('word.npc'), describe: describeNpc });
    var npcBlock = h('div', { class: 'stack' }, npcSearch(function (internal) { addPackNpc(internal); status(t('npc.addedPack', { name: npcLabel(internal) }), 'ok'); },
      function (internal) { return Array.isArray(S.doc.npcs) && S.doc.npcs.indexOf(internal) >= 0; }), npcList);
    inner.appendChild(section(t('pack.secPack'), [
      field(t('field.packFolder'), h('div', null, idInput, idFb), { id: 'packIdInput', help: t('help.packFolder') }),
      field(t('field.format'), numberInput([], 'format', { placeholder: '1' }), { path: ['format'], code: 'format', help: d.format === undefined ? t('help.formatUnset') : t('help.format') }),
      field(t('field.npcs'), npcBlock, { path: ['npcs'], code: 'npcs', help: t('help.npcs') }),
      field(t('field.displayName'), langText([], 'display_name', { placeholder: t('ph.displayName'), deleteEmpty: true }), { path: ['display_name'], code: 'display_name', help: t('help.displayName') }),
      field(t('field.title'), langText([], 'title', { placeholder: 'Hernand|The Old Mill', deleteEmpty: true, list: true }), { path: ['title'], code: 'title', help: t('help.title') }),
      field(t('field.priority'), numberInput([], 'priority', { placeholder: '0' }), { path: ['priority'], code: 'priority', help: t('help.priority') })
    ], { id: 'sec-pack' }));

    // Opening
    var g = gestureControl([], 'stance', 'stance');
    inner.appendChild(section(t('pack.secOpening'), [
      field(t('field.talkItem'), boolSelect([], 'ctrl_menu', [t('sel.ctrlDefault'), t('sel.ctrlTrue'), t('sel.ctrlFalse')]), { path: ['ctrl_menu'], code: 'ctrl_menu', help: t('help.ctrlMenu') }),
      field(t('field.prompt'), promptControl(), { path: ['prompt'], code: 'prompt', help: t('help.prompt') }),
      field(t('field.stance'), g.el, { path: ['stance'], code: 'stance', id: g.id, help: t('help.stance') }),
      field(t('field.exitText'), langText([], 'exit_text', { placeholder: 'Goodbye.', deleteEmpty: true }), { path: ['exit_text'], code: 'exit_text', help: t('help.exitText') }),
      field(t('field.continueText'), langText([], 'continue_text', { placeholder: '(Continue)', deleteEmpty: true }), { path: ['continue_text'], code: 'continue_text', help: t('help.continueText') })
    ], { id: 'sec-opening' }));

    var m = mouthControl([], 'mouth', true);
    inner.appendChild(section(t('pack.secVoice'), [
      field(t('field.volume'), numberInput([], 'volume', { placeholder: '1', min: 0, after: t('help.volumeAfter') }), { path: ['volume'], code: 'volume' }),
      field(t('field.mouth'), m.el, { path: ['mouth'], code: 'mouth', id: m.id, help: t('help.mouthPack') })
    ], { id: 'sec-voice' }));

    // Entry rules
    var entryList = Array.isArray(d.entry) ? d.entry : [];
    var ops = listOps(['entry']);
    var entryItems = h('div', { class: 'items' });
    if (d.entry !== undefined && !Array.isArray(d.entry)) entryItems.appendChild(h('div', { class: 'inline-warning' }, t('form.notList', { field: 'entry', value: preview(d.entry, 30) })));
    entryList.forEach(function (r, i) {
      var path = ['entry', i];
      if (!L.isObj(r)) { entryItems.appendChild(markerLikeRow(path, i, t('item.notRule', { value: preview(r, 40) }), 'bad', [h('button', { type: 'button', class: 'small danger', onclick: function () { ops.remove(i); } }, t('ui.remove'))])); return; }
      var sum = [h('span', { class: 't1' }, h('span', null, t('item.goesTo')), h('span', { class: 'arrow' }, '→'), targetSummary(r, 'entry')), condSummary(r['if'], true)];
      entryItems.appendChild(itemCard(path, i, entryList.length, sum, function () {
        var x = targetControl(path, 'entry');
        return [
          field(t('field.if'), listControl(path, 'if', 'condition', { addLabel: t('ui.addCondition'), placeholder: 'quest=2', label: t('word.condition') }), { path: path.concat('if'), code: 'if', help: addon ? t('help.entryIfAddon') : t('help.entryIf') }),
          field(t('field.goesTo'), x.el, { path: path.concat('goto'), code: 'goto', id: x.id }),
          unknownFields(path, 'entry')
        ];
      }, ops));
    });
    entryItems.appendChild(h('div', { class: 'add-row' }, h('button', { type: 'button', class: 'small', onclick: function () {
      edit(function () {
        if (!Array.isArray(S.doc.entry)) L.setKey(S.doc, 'entry', []);
        S.doc.entry.push({ 'if': '', goto: L.orderedKeys(S.doc.nodes || {})[0] || 'start' });
        S.open[pk(['entry', S.doc.entry.length - 1])] = true;
      }, { structural: true });
    } }, t('ui.addEntryRule'))));
    inner.appendChild(section(t('pack.secEntry'), [h('p', { class: 'help' }, t('help.entry')), entryItems], { id: 'sec-entry', path: ['entry'] }));

    // Topics
    inner.appendChild(section(t('pack.secTopics'), [h('p', { class: 'help' }, t('help.topics')), optionsEditor(['topics'], 'topic')], { id: 'sec-topics', path: ['topics'] }));

    // Loose lines
    var loose = ['on_approach', 'after_combat'].map(function (k) {
      var line = d[k];
      var label = t(k === 'on_approach' ? 'field.onApproach' : 'field.afterCombat');
      var help = t(k === 'on_approach' ? 'help.onApproach' : 'help.afterCombat');
      if (line === undefined) {
        return h('div', { class: 'field', 'data-path': pk([k]) }, h('div', { class: 'label' }, label, h('code', { dir: 'ltr' }, k)),
          h('div', { class: 'control' }, h('div', { class: 'row' }, h('span', { class: 'help grow' }, help),
            h('button', { type: 'button', class: 'small', onclick: function () { edit(function () { L.setKey(S.doc, k, { voice: '' }); }, { structural: true }); } }, t('ui.addField', { field: k })))));
      }
      if (!L.isObj(line)) return h('div', { class: 'inline-warning', 'data-path': pk([k]) }, t('form.notObject', { field: k }), h('button', { type: 'button', class: 'small', onclick: function () { setField([], k, undefined, { structural: true }); } }, t('ui.remove')));
      var mm = mouthControl([k], 'mouth', false);
      return h('div', { class: 'item loose-line', 'data-path': pk([k]) },
        h('div', { class: 'row loose-head' }, h('strong', { class: 'grow' }, label + ' ', h('code', { class: 'muted', dir: 'ltr' }, k)),
          h('button', { type: 'button', class: 'small danger', onclick: function () { setField([], k, undefined, { structural: true }); } }, t('ui.remove'))),
        h('p', { class: 'help' }, help + ' ' + t('help.looseOnly')),
        field(t('field.if'), listControl([k], 'if', 'condition', { addLabel: t('ui.addCondition'), label: t('word.condition') }), { path: [k, 'if'], code: 'if' }),
        field(t('field.voice'), langText([k], 'voice', { mono: true, placeholder: 'voice/hey.wav', deleteEmpty: true, voice: true }), { path: [k, 'voice'], code: 'voice' }),
        field(t('field.volume'), numberInput([k], 'volume', { placeholder: t('ph.packVolume'), min: 0 }), { path: [k, 'volume'], code: 'volume' }),
        field(t('field.mouth'), mm.el, { path: [k, 'mouth'], code: 'mouth', id: mm.id }),
        field(t('field.actions'), listControl([k], 'do', 'action', { addLabel: t('ui.addAction'), label: t('word.action') }), { path: [k, 'do'], code: 'do' }),
        unknownFields([k], 'loose'));
    });
    inner.appendChild(section(t('pack.secLoose'), loose, { id: 'sec-loose' }));

    var unknown = unknownFields([], 'pack');
    inner.appendChild(section(t('pack.secOther'), unknown || h('p', { class: 'empty-note' }, t('pack.otherNone')), { id: 'sec-other' }));

    PACK_SECTIONS.forEach(function (sec) {
      var count = sec.id === 'sec-entry' ? entryList.length : sec.id === 'sec-topics' ? (Array.isArray(d.topics) ? d.topics.length : 0) : null;
      var a = h('a', { href: '#' + sec.id, 'data-sec': sec.id, onclick: function (e) {
        e.preventDefault();
        var target = $(sec.id);
        if (target) { content.scrollTop = target.offsetTop - 24; var f = target.querySelector('input,select,textarea,button'); if (f) f.focus({ preventScroll: true }); }
      } }, h('span', null, t(sec.title)), h('span', { class: 'count' }, count ? String(count) : ''), h('span', { class: 'sec-issues' }));
      nav.appendChild(a);
    });
    content.addEventListener('scroll', function () { markSection(nav, content); });
    append(panel, h('div', { class: 'pack-layout' }, nav, content));
    content.scrollTop = scroll;
    markSection(nav, content);
    renderPackIssueMarks();
  }
  function markSection(nav, content) {
    var current = PACK_SECTIONS[0].id;
    PACK_SECTIONS.forEach(function (sec) { var el = $(sec.id); if (el && el.offsetTop - 60 <= content.scrollTop) current = sec.id; });
    Array.prototype.forEach.call(nav.querySelectorAll('a'), function (a) { a.classList.toggle('current', a.dataset.sec === current); });
  }
  function renderPackIssueMarks() {
    var nav = document.querySelector('#panel-pack .side-nav');
    if (!nav || !S.check) return;
    PACK_SECTIONS.forEach(function (sec) {
      var n = 0, worst = '';
      S.check.issues.forEach(function (i) {
        var top = i.path[0];
        var inSec = sec.id === 'sec-other' ? (i.path.length === 1 && i.code === 'unknown-field') : (sec.keys.indexOf(top) >= 0 && !(i.path.length === 1 && i.code === 'unknown-field'));
        if (inSec && i.severity !== 'note') { n++; if (i.severity === 'error' || !worst) worst = i.severity; }
      });
      var a = nav.querySelector('[data-sec="' + sec.id + '"] .sec-issues');
      if (a) { a.textContent = n ? String(n) : ''; a.className = 'sec-issues' + (n ? ' issue-dot ' + worst : ''); }
    });
  }
  function promptControl() {
    var v = S.doc.prompt;
    var cur = v === undefined ? '' : v === false ? '__false' : v === true ? '__true' : '__text';
    var s = selectEl([
      { value: '', label: t('sel.promptDefault') },
      { value: '__false', label: t('sel.promptOff') },
      { value: '__true', label: t('sel.promptOn') },
      { value: '__text', label: t('sel.promptText') }
    ], cur, { id: nextId(), style: 'max-width: 460px' });
    s.addEventListener('change', function () {
      var val = s.value;
      edit(function () {
        if (val === '') delete S.doc.prompt;
        else if (val === '__false') L.setKey(S.doc, 'prompt', false);
        else if (val === '__true') L.setKey(S.doc, 'prompt', true);
        else if (typeof S.doc.prompt !== 'string' && !L.isObj(S.doc.prompt)) L.setKey(S.doc, 'prompt', 'Talk');
      }, { structural: true });
    });
    return h('div', { class: 'stack' }, s, cur === '__text' ? langText([], 'prompt', { placeholder: 'Ask about work' }) : null);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Nodes tab: graph + inspector
  // ---------------------------------------------------------------------------------------------------------------
  function layoutKey(id) { return 'layout.' + (id || S.packId || 'untitled'); }
  function loadLayout() { return stored(layoutKey()) || {}; }
  function saveLayoutPos(id, pos) { var l = loadLayout(); l[id] = { x: Math.round(pos.x), y: Math.round(pos.y) }; store(layoutKey(), l); }
  function moveLayout(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    var l = stored(layoutKey(fromId));
    if (l && !stored(layoutKey(toId))) store(layoutKey(toId), l);
  }
  function renameLayoutNode(oldName, newName) {
    var l = loadLayout();
    if (l[oldName]) { l[newName] = l[oldName]; delete l[oldName]; store(layoutKey(), l); }
  }

  function renderNodes() {
    var panel = $('panel-nodes');
    panel.textContent = '';
    if (!L.isObj(S.doc.nodes)) {
      append(panel, h('div', { class: 'welcome' }, h('h1', null, t('nodes.noneTitle')), h('p', { class: 'lead' }, t('nodes.noneLead')),
        h('button', { type: 'button', class: 'primary', onclick: function () { edit(function () { L.setKey(S.doc, 'nodes', { start: { text: '', options: [] } }); }, {}); S.selected = 'start'; renderNodes(); } }, t('nodes.createStart'))));
      return;
    }
    var names = nodeNames();
    if (S.selected && names.indexOf(S.selected) < 0) S.selected = names[0] || null;
    var jump = selectEl([{ value: '', label: t('nodes.goTo') }].concat(names.map(function (n) { return { value: n, label: n }; })), '', { 'aria-label': t('nodes.goTo') });
    jump.addEventListener('change', function () { if (jump.value) { selectNode(jump.value, true); jump.value = ''; } });
    var zoomLabel = h('button', { type: 'button', class: 'small zoom-label', title: t('nodes.zoomReset'), onclick: function () { setZoom(1); } }, Math.round(S.zoom * 100) + '%');
    var toolbar = h('div', { class: 'graph-toolbar', role: 'toolbar', 'aria-label': t('tab.nodes') },
      h('button', { type: 'button', class: 'small', onclick: addNode }, t('nodes.add')),
      h('button', { type: 'button', class: 'small', title: t('nodes.autoLayoutTitle'), onclick: function () {
        store(layoutKey(), undefined); renderGraph(); status(t('status.laidOut'));
      } }, t('nodes.autoLayout')),
      h('span', { class: 'spacer' }),
      jump,
      h('button', { type: 'button', class: 'small', 'aria-label': t('nodes.zoomOut'), onclick: function () { setZoom(S.zoom - 0.1); } }, '−'),
      zoomLabel,
      h('button', { type: 'button', class: 'small', 'aria-label': t('nodes.zoomIn'), onclick: function () { setZoom(S.zoom + 0.1); } }, '+'));
    var scroll = h('div', { class: 'graph-scroll', id: 'graphScroll', tabindex: '-1', dir: 'ltr' });
    var graphPane = h('div', { class: 'graph-pane' }, toolbar, scroll);
    var inspector = h('aside', { class: 'inspector', id: 'inspector', 'aria-label': t('nodes.inspector') });
    append(panel, h('div', { class: 'nodes-layout' }, graphPane, inspector));
    S.scrollToSelected = true;
    renderGraph();
    renderInspector();
  }
  function setZoom(z) {
    S.zoom = Math.max(0.5, Math.min(1.5, Math.round(z * 10) / 10));
    var lab = document.querySelector('.zoom-label');
    if (lab) lab.textContent = Math.round(S.zoom * 100) + '%';
    renderGraph();
  }

  function selectNode(name, scroll) {
    S.selected = name;
    S.scrollToSelected = !!scroll;
    if (S.tab !== 'nodes') { setTab('nodes'); return; }
    renderGraph();
    renderInspector();
  }

  var CARD = L.CARD;
  function edgePath(x1, y1, x2, y2) {
    var dx = Math.max(32, (x2 - x1) / 2);
    return 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2;
  }
  // An arrow back to a node on the left: out to the right, up into the gutter above both cards, along it, and down
  // into the target's top edge. Arrows back to one node share their lane and merge into one line.
  function backEdgePath(x1, y1, srcTop, tx, tTop) {
    var r = 6, xa = x1 + 18, lane = Math.max(4, Math.min(srcTop, tTop) - 10), xt = tx;
    return 'M' + x1 + ',' + y1 + ' H' + (xa - r) + ' Q' + xa + ',' + y1 + ' ' + xa + ',' + (y1 - r) +
      ' V' + (lane + r) + ' Q' + xa + ',' + lane + ' ' + (xa - r) + ',' + lane +
      ' H' + (xt + r) + ' Q' + xt + ',' + lane + ' ' + xt + ',' + (lane + r) + ' V' + (tTop - 1);
  }

  function renderGraph() {
    var scroll = $('graphScroll');
    if (!scroll || !S.doc || !L.isObj(S.doc.nodes)) return;
    var keepX = scroll.scrollLeft, keepY = scroll.scrollTop;
    var model = L.graphModel(S.doc, { packName: packName(), lang: S.editLang || 'en' });
    var auto = L.layoutGraph(model);
    var storedPos = loadLayout();
    var all = model.boxes.concat(model.cards);
    var pos = {};
    all.forEach(function (c) { pos[c.id] = storedPos[c.id] || auto.positions[c.id]; });
    S.graph = { model: model, pos: pos };
    var maxX = 0, maxY = 0;
    all.forEach(function (c) {
      var w = c.virtual ? CARD.boxWidth : CARD.width;
      maxX = Math.max(maxX, pos[c.id].x + w);
      maxY = Math.max(maxY, pos[c.id].y + L.cardHeight(c));
    });
    var W = maxX + 160, H = maxY + 120;
    var issueByNode = {};
    if (S.check) S.check.issues.forEach(function (i) {
      if (i.path[0] !== 'nodes' || i.path.length < 2 || i.severity === 'note') return;
      var e = issueByNode[i.path[1]] = issueByNode[i.path[1]] || { error: 0, warning: 0 };
      e[i.severity]++;
    });
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'graph-edges');
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.innerHTML = '<defs>' +
      '<marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#5b5e66"/></marker>' +
      '<marker id="arrHl" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#c2ad7e"/></marker></defs>';
    var canvas = h('div', { class: 'graph-canvas', style: 'width:' + W + 'px;height:' + H + 'px;transform:scale(' + S.zoom + ')' });
    canvas.appendChild(svg);
    var sizer = h('div', { class: 'graph-sizer', style: 'width:' + Math.ceil(W * S.zoom) + 'px;height:' + Math.ceil(H * S.zoom) + 'px' }, canvas);
    function drawEdges() {
      while (svg.childNodes.length > 1) svg.removeChild(svg.lastChild);
      var backTops = {};
      all.forEach(function (c) {
        c.rows.forEach(function (r) {
          if (!r.target || r.target.kind !== 'node' || !pos[r.target.name]) return;
          var tp = pos[r.target.name], p = pos[c.id];
          if (tp.x - 1 <= p.x + (c.virtual ? CARD.boxWidth : CARD.width) + 24) backTops[r.target.name] = Math.min(backTops[r.target.name] === undefined ? Infinity : backTops[r.target.name], p.y, tp.y);
        });
      });
      all.forEach(function (c) {
        c.rows.forEach(function (r, ri) {
          if (!r.target || r.target.kind !== 'node' || r.target.endsAnyway || !pos[r.target.name]) return;
          var p = pos[c.id];
          var x1 = p.x + (c.virtual ? CARD.boxWidth : CARD.width), y1 = p.y + CARD.head + (c.virtual ? 0 : CARD.text) + ri * CARD.row + CARD.row / 2;
          var tp = pos[r.target.name];
          var x2 = tp.x - 1, y2 = tp.y + CARD.head / 2;
          var back = x2 <= x1 + 24;
          var dpath = back ? backEdgePath(x1, y1, Math.min(p.y, backTops[r.target.name]), tp.x + CARD.width - 20, tp.y) : edgePath(x1, y1, x2, y2);
          var hl = S.selected && (c.id === S.selected || r.target.name === S.selected);
          var path = document.createElementNS(svgNS, 'path');
          path.setAttribute('d', dpath);
          path.setAttribute('class', (hl ? 'hl' : '') + (back ? ' back' : ''));
          path.setAttribute('marker-end', hl ? 'url(#arrHl)' : 'url(#arr)');
          if (hl) svg.appendChild(path); else svg.insertBefore(path, svg.childNodes[1] || null);
        });
      });
    }
    var unreachedAuto = auto.unreached.filter(function (id) { return !storedPos[id]; });
    if (unreachedAuto.length) {
      var top = Math.min.apply(null, unreachedAuto.map(function (id) { return pos[id].y; }));
      canvas.appendChild(h('div', { class: 'graph-band-label', style: 'left:' + pos[unreachedAuto[0]].x + 'px;top:' + (top - 22) + 'px' }, t('nodes.notReached')));
    }
    var selectedEl = null;
    all.forEach(function (c) {
      var p = pos[c.id];
      var w = c.virtual ? CARD.boxWidth : CARD.width;
      var issues = issueByNode[c.id];
      var cls = 'gcard' + (c.virtual ? ' virtual' : '') + (c.id === S.selected ? ' selected' : '') + (auto.unreached.indexOf(c.id) >= 0 ? ' unreached' : '') + (c.invalid ? ' invalid' : '');
      var badges = h('span', { class: 'gcard-badges' },
        c.hub ? h('span', { class: 'tag accent', title: t('nodes.hubTitle') }, 'hub') : null,
        c.variants ? h('span', { class: 'tag', title: t('nodes.variantsTitle', { n: c.variants }) }, t('nodes.variantsBadge', { n: c.variants })) : null,
        c.pages > 1 ? h('span', { class: 'tag', title: t('nodes.pagesTitle', { n: c.pages }) }, t('nodes.pagesBadge', { n: c.pages })) : null,
        c.voice ? h('span', { class: 'tag', title: t('nodes.voiceTitle') }, t('nodes.voiceBadge')) : null,
        issues && issues.error ? h('span', { class: 'issue-dot error', title: t('nodes.errorsTitle', { n: issues.error }) }, String(issues.error)) : null,
        issues && issues.warning ? h('span', { class: 'issue-dot warning', title: t('nodes.warningsTitle', { n: issues.warning }) }, String(issues.warning)) : null);
      var rows = h('div', { class: 'gcard-rows' }, c.rows.map(function (r, ri) {
        if (r.kind === 'header') return h('div', { class: 'grow-row header' }, h('span', { class: 'label' }, t('nodes.variantOptions', { n: r.variant })));
        if (r.kind === 'marker') return h('div', { class: 'grow-row marker', 'data-row': ri }, h('span', { class: 'label' }, '— ' + t('item.topicsShort') + ' —'));
        if (r.kind === 'note') return h('div', { class: 'grow-row note' }, h('span', { class: 'label' }, t('nodes.noStart')));
        var x = r.target, badge;
        if (x.kind === 'node') badge = x.endsAnyway ? h('span', { class: 'target badge t-end', title: t('goto.bothWarning') }, 'end') : h('span', { class: 'target', title: t('nodes.goesTo', { name: x.name }) }, x.name);
        else if (x.kind === 'end') badge = h('span', { class: 'target badge t-end' }, 'end');
        else if (x.kind === 'hub') badge = h('span', { class: 'target badge t-hub', title: t('goto.hub') }, '@hub');
        else if (x.kind === 'back') badge = h('span', { class: 'target badge t-back', title: t('goto.back') }, '@back');
        else if (x.kind === 'cross') badge = h('span', { class: 'target badge t-cross', title: t('nodes.crossTitle', { node: x.name, pack: x.pack }) }, x.pack + ':' + x.name);
        else badge = h('span', { class: 'target badge t-missing', title: t('nodes.missingTitle', { name: x.name }) }, x.name || '?');
        var label = r.implicit ? t('nodes.startDefault') : r.always ? t('item.always') : r.label === '(no text)' ? t('item.noText') : r.label;
        return h('div', { class: 'grow-row', 'data-row': ri }, r.hasIf ? h('span', { class: 'if', title: t('nodes.hasIf') }, 'if') : null, h('span', { class: 'label', dir: AUTO_DIR }, label), badge);
      }));
      var aria = c.virtual ? t(c.id === '#entry' ? 'nodes.entry' : 'nodes.topics') : t(c.hub ? 'nodes.cardAriaHub' : 'nodes.cardAria', { name: c.name, n: c.rows.filter(function (r) { return r.kind === 'option'; }).length });
      var card = h('div', { class: cls, style: 'left:' + p.x + 'px;top:' + p.y + 'px;width:' + w + 'px;height:' + L.cardHeight(c) + 'px',
        tabindex: '0', role: 'button', 'aria-label': aria, 'aria-pressed': c.id === S.selected ? 'true' : 'false', 'data-id': c.id },
        h('div', { class: 'gcard-head' }, h('span', { class: 'gcard-name' }, c.virtual ? t(c.id === '#entry' ? 'nodes.entry' : 'nodes.topics') : c.name), badges),
        c.virtual ? null : h('div', { class: 'gcard-text' + (c.text ? '' : ' empty'), dir: AUTO_DIR }, c.text || (c.invalid ? t('nodes.notObject') : t('nodes.noText'))),
        rows);
      if (c.id === S.selected) selectedEl = card;
      attachCardHandlers(card, c, pos, drawEdges);
      canvas.appendChild(card);
    });
    drawEdges();
    scroll.textContent = '';
    scroll.appendChild(sizer);
    scroll.scrollLeft = keepX; scroll.scrollTop = keepY;
    if (S.scrollToSelected && selectedEl) {
      S.scrollToSelected = false;
      var sp = pos[S.selected];
      var vx = sp.x * S.zoom, vy = sp.y * S.zoom;
      if (vx < scroll.scrollLeft || vx + CARD.width * S.zoom > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = Math.max(0, vx - 40);
      if (vy < scroll.scrollTop || vy + 80 > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = Math.max(0, vy - 40);
    }
  }

  function attachCardHandlers(card, c, pos, drawEdges) {
    card.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      var start = { x: e.clientX, y: e.clientY }, p0 = { x: pos[c.id].x, y: pos[c.id].y }, moved = false;
      card.setPointerCapture(e.pointerId);
      function move(ev) {
        var dx = (ev.clientX - start.x) / S.zoom, dy = (ev.clientY - start.y) / S.zoom;
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        moved = true;
        card.classList.add('dragging');
        pos[c.id] = { x: Math.max(0, Math.round((p0.x + dx) / 8) * 8), y: Math.max(0, Math.round((p0.y + dy) / 8) * 8) };
        card.style.left = pos[c.id].x + 'px';
        card.style.top = pos[c.id].y + 'px';
        drawEdges();
      }
      function up(ev) {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerup', up);
        card.removeEventListener('pointercancel', up);
        card.classList.remove('dragging');
        if (moved) { saveLayoutPos(c.id, pos[c.id]); renderGraph(); return; }
        if (ev.type === 'pointercancel') return;
        activateCard(c, ev.target);
      }
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerup', up);
      card.addEventListener('pointercancel', up);
    });
    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activateCard(c, null); return; }
      var step = e.shiftKey ? 40 : 8;
      var d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d && e.altKey) {
        e.preventDefault();
        pos[c.id] = { x: Math.max(0, pos[c.id].x + d[0]), y: Math.max(0, pos[c.id].y + d[1]) };
        saveLayoutPos(c.id, pos[c.id]);
        renderGraph();
        var again = document.querySelector('.gcard[data-id="' + CSS.escape(c.id) + '"]');
        if (again) again.focus();
      }
    });
  }

  function activateCard(c, target) {
    if (c.id === '#entry') { navigate(['entry']); return; }
    if (c.id === '#topics') { navigate(['topics']); return; }
    var rowEl = target && target.closest ? target.closest('[data-row]') : null;
    var row = rowEl ? c.rows[Number(rowEl.dataset.row)] : null;
    if (row && row.list && row.index !== undefined) {
      var path = ['nodes', c.id].concat(row.list, [row.index]);
      S.open[pk(path)] = true;
      if (row.list[0] === 'variants') S.open[pk(['nodes', c.id, 'variants', row.list[1]])] = true;
      S.selected = c.id;
      renderGraph();
      renderInspector();
      focusPath(path);
      return;
    }
    selectNode(c.id, false);
    var again = document.querySelector('.gcard[data-id="' + CSS.escape(c.id) + '"]');
    if (again) again.focus({ preventScroll: true });
  }

  function validNodeName(name, except) {
    if (!name) return t('nodes.nameEmpty');
    if (name !== except && L.hasOwn(S.doc.nodes, name)) return t('nodes.nameTaken', { name: name });
    if (name.indexOf(':') >= 0) return t('nodes.nameColon');
    if (name.charAt(0) === '@') return t('nodes.nameAt');
    return null;
  }
  function addNode() {
    var suggestion = L.uniqueNodeName(S.doc, 'node');
    askText(t('nodes.addTitle'), t('nodes.nameLabel'), suggestion, function (v) { return validNodeName(v); }, t('nodes.nameHelp')).then(function (name) {
      if (!name) return;
      var near = S.selected && S.graph && S.graph.pos[S.selected];
      edit(function () { L.setKey(S.doc.nodes, name, { text: '', options: [{ text: 'Goodbye.', end: true }] }); });
      if (near) saveLayoutPos(name, { x: near.x + CARD.width + CARD.gapX, y: near.y + 40 });
      selectNode(name, true);
      status(t('status.nodeAdded', { name: name }), 'ok');
      setTimeout(function () { var x = document.querySelector('#inspector textarea, #inspector input'); if (x) x.focus(); }, 0);
    });
  }
  function renameNode(oldName) {
    askText(t('nodes.renameTitle', { name: oldName }), t('nodes.newName'), oldName, function (v) { return validNodeName(v, oldName); },
      oldName === 'start' ? t('nodes.renameStartHelp') : t('nodes.renameHelp')).then(function (name) {
      if (!name || name === oldName) return;
      var n = 0;
      edit(function () { n = L.renameNode(S.doc, oldName, name, packName()); });
      renameLayoutNode(oldName, name);
      Object.keys(S.open).forEach(function (k) { if (k.indexOf(pk(['nodes', oldName]).slice(0, -1)) === 0) delete S.open[k]; });
      S.selected = name;
      renderTab();
      status(t('status.renamed', { old: oldName, name: name, n: n }), 'ok');
    });
  }
  function duplicateNode(name) {
    var newName = null;
    edit(function () { newName = L.duplicateNode(S.doc, name); });
    var p = S.graph && S.graph.pos[name];
    if (p) saveLayoutPos(newName, { x: p.x + 32, y: p.y + 32 });
    selectNode(newName, true);
    status(t('status.duplicated', { name: name, copy: newName }), 'ok');
  }
  function deleteNode(name) {
    var refs = L.countReferences(S.doc, name, packName());
    confirmBox(t('nodes.deleteTitle', { name: name }), refs ? t('nodes.deleteRefs', { n: refs }) : t('nodes.deleteNoRefs'), t('ui.delete')).then(function (ok) {
      if (!ok) return;
      var names = nodeNames();
      var i = names.indexOf(name);
      edit(function () { delete S.doc.nodes[name]; });
      S.selected = names[i + 1] || names[i - 1] || null;
      renderTab();
      status(t('status.deleted', { name: name }), 'ok');
    });
  }

  function renderNodeIssues() {
    var box = $('nodeIssues');
    if (!box || !S.selected) return;
    box.textContent = '';
    var list = issuesUnder(['nodes', S.selected]);
    if (!list.length) { box.hidden = true; return; }
    box.hidden = false;
    list.slice(0, 8).forEach(function (i) {
      box.appendChild(h('button', { type: 'button', onclick: function () { navigate(i.path); } },
        h('span', { class: 'tag ' + i.severity }, t('sev.' + i.severity)), ' ', i.message));
    });
    if (list.length > 8) box.appendChild(h('div', { class: 'help' }, t('nodes.moreIssues', { n: list.length - 8 })));
  }

  function renderInspector() {
    var box = $('inspector');
    if (!box) return;
    var oldBody = box.querySelector('.inspector-body');
    var scroll = oldBody ? oldBody.scrollTop : 0;
    var keepFocus = document.activeElement && box.contains(document.activeElement) ? document.activeElement.closest('[data-path]') : null;
    var keepFocusPath = keepFocus ? keepFocus.getAttribute('data-path') : null;
    box.textContent = '';
    var name = S.selected;
    var node = name !== null && S.doc.nodes ? S.doc.nodes[name] : undefined;
    if (name === null || node === undefined) {
      append(box, h('div', { class: 'inspector-empty' }, h('p', null, t('insp.empty')), h('button', { type: 'button', onclick: addNode }, t('nodes.add'))));
      return;
    }
    var path = ['nodes', name];
    var head = h('div', { class: 'inspector-head' },
      h('div', { class: 'inspector-title' }, h('h2', { title: name, dir: 'ltr' }, name),
        name === 'start' ? h('span', { class: 'tag', title: t('insp.startTitle') }, 'start') : null,
        node && node.hub === true ? h('span', { class: 'tag accent' }, 'hub') : null),
      h('div', { class: 'inspector-actions' },
        h('button', { type: 'button', class: 'small', onclick: function () { renameNode(name); } }, t('ui.rename')),
        h('button', { type: 'button', class: 'small', onclick: function () { duplicateNode(name); } }, t('ui.duplicate')),
        h('button', { type: 'button', class: 'small danger', onclick: function () { deleteNode(name); } }, t('ui.delete'))),
      h('div', { class: 'node-issues', id: 'nodeIssues' }));
    var body = h('div', { class: 'inspector-body' });
    append(box, [head, body]);
    if (!L.isObj(node)) {
      append(body, h('div', { class: 'inline-warning' }, t('insp.notObject', { value: preview(node, 40) }),
        h('button', { type: 'button', class: 'small', onclick: function () { setField(['nodes'], name, { text: '', options: [] }, { structural: true }); } }, t('insp.replaceEmpty'))));
      renderNodeIssues();
      return;
    }
    var nl = nativeLineControl(path, 'native_line');
    var line = lineEditor(path, { textPlaceholder: t('ph.nodeText'), voicePlaceholder: 'voice/hello.wav', voiceHelp: t('help.voice'), gestureMode: 'node' });
    var mc = mouthControl(path, 'mouth', false);
    var hubBox = h('input', { type: 'checkbox', id: nextId(), checked: node.hub === true });
    hubBox.addEventListener('change', function () { setField(path, 'hub', hubBox.checked ? true : undefined, { structural: true }); });
    var unk = unknownFields(path, 'node');
    append(body, [
      section(t('insp.secLine'), [
        line.text,
        line.voice,
        field(t('field.nativeLine'), nl.el, { path: path.concat('native_line'), code: 'native_line', id: nl.id, help: t('help.nativeLine') })
      ]),
      section(t('insp.secBehaviour'), [
        field(t('field.hub'), h('label', { class: 'check-box' }, hubBox, t('insp.hubCheck')), { path: path.concat('hub'), code: 'hub', id: hubBox.id }),
        line.gesture,
        field(t('field.actions'), listControl(path, 'do', 'action', { addLabel: t('ui.addAction'), placeholder: 'met=1', label: t('word.action') }), { path: path.concat('do'), code: 'do', help: t('help.nodeDo') }),
        field(t('field.volume'), numberInput(path, 'volume', { placeholder: t('ph.packVolume'), min: 0 }), { path: path.concat('volume'), code: 'volume' }),
        field(t('field.mouth'), mc.el, { path: path.concat('mouth'), code: 'mouth', id: mc.id })
      ]),
      section(t('insp.secVariants', { n: Array.isArray(node.variants) ? node.variants.length : 0 }), variantsEditor(path), { path: path.concat('variants'), help: t('help.variants') }),
      section(t('insp.secOptions', { n: Array.isArray(node.options) ? node.options.filter(function (o) { return !L.isTopicsMarker(o); }).length : 0 }), optionsEditor(path.concat('options'), 'option', { marker: true }), { path: path.concat('options'), help: t('help.options') }),
      unk ? section(t('pack.secOther'), unk) : null
    ]);
    body.scrollTop = scroll;
    renderNodeIssues();
    if (keepFocusPath) {
      var el = box.querySelector('[data-path="' + CSS.escape(keepFocusPath) + '"]');
      var f = el && el.querySelector('input:not([hidden]):not([type=file]),select,textarea');
      if (f) f.focus({ preventScroll: true });
    }
  }

  function variantsEditor(nodePath) {
    var node = getAt(nodePath);
    var listPath = nodePath.concat('variants');
    var arr = Array.isArray(node.variants) ? node.variants : [];
    var ops = listOps(listPath);
    var wrap = h('div', { class: 'items' });
    if (node.variants !== undefined && !Array.isArray(node.variants)) wrap.appendChild(h('div', { class: 'inline-warning' }, t('form.notList', { field: 'variants', value: preview(node.variants, 30) })));
    arr.forEach(function (v, i) {
      var path = listPath.concat([i]);
      if (!L.isObj(v)) { wrap.appendChild(markerLikeRow(path, i, t('item.notVariant', { value: preview(v, 40) }), 'bad', [h('button', { type: 'button', class: 'small danger', onclick: function () { ops.remove(i); } }, t('ui.remove'))])); return; }
      var x = textOf(v.text);
      var sum = [h('span', { class: 't1', dir: AUTO_DIR }, x || h('span', { class: 'muted' }, t('item.nodesText'))), condSummary(v['if'], true)];
      wrap.appendChild(itemCard(path, i, arr.length, sum, function () {
        var nl = nativeLineControl(path, 'native_line');
        var mc = mouthControl(path, 'mouth', false);
        var own = h('input', { type: 'checkbox', id: nextId(), checked: v.options !== undefined });
        own.addEventListener('change', function () {
          edit(function () {
            var obj = getAt(path);
            if (own.checked) L.setKey(obj, 'options', L.clone(Array.isArray(node.options) ? node.options : []));
            else delete obj.options;
          }, { structural: true });
        });
        var nodeText = textOf(node.text);
        var line = lineEditor(path, { textPlaceholder: nodeText ? t('ph.nodesTextIs', { text: nodeText }) : t('item.nodesText'), rows: 2, deleteEmpty: true,
                                      voicePlaceholder: t('ph.nodesVoice'), gestureMode: 'variant' });
        return [
          field(t('field.usedIf'), listControl(path, 'if', 'condition', { addLabel: t('ui.addCondition'), placeholder: '_hours_since>=2', label: t('word.condition') }), { path: path.concat('if'), code: 'if', help: t('help.usedIf') }),
          line.text,
          line.voice,
          line.gesture,
          field(t('field.nativeLine'), nl.el, { path: path.concat('native_line'), code: 'native_line', id: nl.id }),
          field(t('field.actions'), listControl(path, 'do', 'action', { addLabel: t('ui.addAction'), label: t('word.action') }), { path: path.concat('do'), code: 'do', help: t('help.variantDo') }),
          field(t('field.volume'), numberInput(path, 'volume', { placeholder: t('ph.nodeVolume'), min: 0 }), { path: path.concat('volume'), code: 'volume' }),
          field(t('field.mouth'), mc.el, { path: path.concat('mouth'), code: 'mouth', id: mc.id }),
          field(t('field.ownOptions'), h('label', { class: 'check-box' }, own, t('insp.ownOptions')), { path: path.concat('options'), code: 'options', id: own.id }),
          v.options !== undefined ? h('div', { class: 'nested-options' }, optionsEditor(path.concat('options'), 'option', { marker: true })) : null,
          unknownFields(path, 'variant')
        ];
      }, ops));
    });
    wrap.appendChild(h('div', { class: 'add-row' }, h('button', { type: 'button', class: 'small', onclick: function () {
      edit(function () {
        var n = getAt(nodePath);
        if (!Array.isArray(n.variants)) L.setKey(n, 'variants', []);
        n.variants.push({ 'if': '' });
        S.open[pk(listPath.concat([n.variants.length - 1]))] = true;
      }, { structural: true });
    } }, t('ui.addVariant'))));
    return wrap;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Navigation from the Check tab
  // ---------------------------------------------------------------------------------------------------------------
  function navigate(path) {
    if (!S.doc) { setTab('check'); return; }
    for (var i = 1; i < path.length; i++) if (typeof path[i] === 'number') S.open[pk(path.slice(0, i + 1))] = true;
    if (path[0] === 'nodes' && path.length >= 2 && L.isObj(S.doc.nodes) && L.hasOwn(S.doc.nodes, path[1])) {
      S.selected = path[1];
      S.scrollToSelected = true;
      if (S.tab !== 'nodes') setTab('nodes'); else { renderGraph(); renderInspector(); }
    } else if (S.tab !== 'pack') setTab('pack');
    else renderPack();
    focusPath(path.length ? path : ['format']);
  }
  function focusPath(path) {
    setTimeout(function () {
      for (var n = path.length; n >= 1; n--) {
        var el = document.querySelector('[data-path="' + CSS.escape(pk(path.slice(0, n))) + '"]');
        if (!el || !el.offsetParent) continue;
        el.scrollIntoView({ block: 'center' });
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
        var f = el.tagName === 'DETAILS' ? el.querySelector('summary') : el.querySelector('input:not([hidden]):not([disabled]):not([type=file]),select,textarea,summary,button');
        if (f) f.focus({ preventScroll: true });
        return;
      }
    }, 30);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Check tab
  // ---------------------------------------------------------------------------------------------------------------
  function renderCheck() {
    var panel = $('panel-check');
    panel.textContent = '';
    if (S.broken) { renderBroken(panel); return; }
    var r = S.check;
    if (!r) { runCheck(); r = S.check; if (!r) return; }
    var filters = [['all', 'check.all', r.issues.length], ['error', 'check.errors', r.errors.length], ['warning', 'check.warnings', r.warnings.length], ['note', 'check.notes', r.notes.length]];
    var group = h('div', { class: 'filter-group', role: 'group', 'aria-label': t('check.show') }, filters.map(function (f) {
      return h('button', { type: 'button', class: 'small', 'aria-pressed': S.checkFilter === f[0] ? 'true' : 'false', onclick: function () { S.checkFilter = f[0]; renderCheck(); } }, t(f[1], { n: f[2] }));
    }));
    var head = h('div', { class: 'check-head' },
      h('strong', null, r.errors.length ? t('check.headErrors', { n: r.errors.length }) : r.warnings.length ? t('check.headWarnings', { n: r.warnings.length }) : t('check.headOk')),
      h('span', { class: 'spacer' }), group);
    var notice = h('div', { class: 'check-notice' }, S.folderFiles ? t('check.voicesChecked') : t('check.voicesNotChecked'));
    var list = h('div', { class: 'issues', role: 'list' });
    var shown = r.issues.filter(function (i) { return S.checkFilter === 'all' || i.severity === S.checkFilter; });
    if (!shown.length) list.appendChild(h('div', { class: 'issues-empty' }, r.issues.length ? t('check.emptyFilter') : t('check.empty')));
    shown.forEach(function (i) {
      list.appendChild(h('button', { type: 'button', class: 'issue', role: 'listitem', onclick: function () { navigate(i.path); }, title: t('check.goTo', { where: i.where }) },
        h('span', { class: 'tag ' + i.severity }, t('sev.' + i.severity)), h('span', { class: 'where' }, i.where + (i.line ? '  (' + t('check.line', { n: i.line }) + ')' : '')), h('span', { class: 'msg' }, i.message)));
    });
    var main = h('div', { class: 'check-main' }, head, notice, list);
    append(panel, h('div', { class: 'check-layout' }, main, renderSummary(r)));
  }
  function renderSummary(r) {
    var s = r.summary;
    var box = h('aside', { class: 'summary', 'aria-label': t('sum.title') });
    if (!s) { append(box, h('p', { class: 'muted' }, t('sum.none'))); return box; }
    var pct = Math.min(100, s.compactBytes / s.limit * 100);
    var voiceRefs = E.voicePaths(S.doc, L.orderedKeys);
    var loaded = voiceRefs.filter(function (v) { return S.voices.has(E.voiceKey(v.value)); }).length;
    append(box, [
      h('h3', null, t('sum.pack')),
      h('dl', { class: 'kv' },
        h('dt', null, t('sum.folder')), h('dd', { class: 'mono', dir: 'ltr' }, packName()),
        h('dt', null, t('sum.kind')), h('dd', null, t(s.isAddon ? 'sum.addon' : 'sum.main')),
        h('dt', null, t('sum.nodes')), h('dd', null, String(s.nodeCount)),
        h('dt', null, t('sum.hub')), h('dd', null, s.hub ? s.hub : s.isAddon ? '—' : t('sum.hubDefault')),
        h('dt', null, t('sum.topics')), h('dd', null, String(s.topicCount)),
        h('dt', null, t('sum.entry')), h('dd', null, String(s.entryCount)),
        h('dt', null, t('sum.texts')), h('dd', null, String(s.textCount)),
        h('dt', null, t('sum.voices')), h('dd', null, t('sum.voicesLoaded', { n: voiceRefs.length, loaded: loaded }))),
      h('h3', null, t('sum.size')),
      h('div', null, t('sum.sizeText', { size: kib(s.compactBytes), pct: pct.toFixed(pct < 10 ? 1 : 0) })),
      h('div', { class: 'meter' + (s.compactBytes > s.limit ? ' over' : ''), role: 'img', 'aria-label': t('sum.sizeMeter', { pct: pct.toFixed(0) }) }, h('div', { style: 'width:' + pct + '%' })),
      h('h3', null, t('sum.npcs', { n: s.npcs.length })),
      s.npcs.length ? h('div', { class: 'npc-summary' }, s.npcs.map(function (n) { var nm = npcName(n); return h('div', null, h('span', { class: 'mono', dir: 'ltr' }, n), nm ? h('span', { class: 'muted' }, nm) : null); })) : h('div', { class: 'muted' }, t('sum.noNpcs')),
      h('h3', null, t('sum.languages')),
      s.languages.length ? h('dl', { class: 'kv' }, s.languages.map(function (l) { return [h('dt', { class: 'mono', dir: 'ltr' }, l.code), h('dd', null, t('sum.textsN', { n: l.count }))]; }))
                         : h('div', { class: 'muted' }, t('sum.oneLanguage')),
      h('h3', null, t('sum.otherPacks')),
      S.extras.length ? h('div', null, s.sharing.length ? h('dl', { class: 'kv' }, s.sharing.map(function (x) { return [h('dt', { class: 'mono', title: x.npc, dir: 'ltr' }, x.npc.length > 16 ? x.npc.slice(0, 15) + '…' : x.npc), h('dd', null, t(x.main ? 'sum.sharedOwned' : 'sum.sharedNoMain', { packs: x.packs.join(', '), main: x.main }))]; })) : h('div', { class: 'muted' }, t('sum.noSharing')))
                      : h('div', { class: 'muted' }, t('sum.loadOthers'))
    ]);
    return box;
  }
  function renderBroken(panel) {
    var b = S.broken;
    var parsed = L.parseJson(b.text);
    var e = parsed.ok ? rootError(b.text, parsed.value) : parsed.error;
    var message = t(e.key, e.params);
    var caret = ' '.repeat(Math.max(0, e.col - 1)) + '^';
    var ta = h('textarea', { spellcheck: 'false', 'aria-label': t('broken.textLabel'), id: 'brokenText', dir: 'ltr' });
    ta.value = b.text;
    var retry = h('button', { type: 'button', class: 'primary', onclick: function () {
      var text = ta.value;
      var p2 = L.parseJson(text);
      if (p2.ok && L.isObj(p2.value)) {
        var keep = { fileName: S.fileName, handle: S.handle, dirHandle: S.dirHandle, packId: S.packId, voices: S.voices, folderFiles: S.folderFiles };
        loadText(text, keep);
        S.savedSerial = null;
        updateFileInfo();
        status(t('status.fixed'), 'ok');
      } else {
        S.broken = { text: text };
        renderCheck();
        status(t('status.stillBroken'), 'error');
      }
    } }, t('broken.again'));
    append(panel, h('div', { class: 'broken scroll', style: 'position:absolute;inset:0' },
      h('div', { class: 'row' }, h('span', { class: 'tag error' }, t('sev.error')), h('strong', null, t('broken.title'))),
      h('div', null, t('broken.where', { line: e.line, col: e.col, msg: message })),
      h('div', { class: 'broken-line', dir: 'ltr' }, e.lineText + '\n', h('span', { class: 'caret' }, caret)),
      h('p', { class: 'help' }, t('broken.help')),
      h('div', { class: 'row' }, retry, h('button', { type: 'button', onclick: openFile }, t('broken.openOther'))),
      ta));
    setTimeout(function () {
      var lines = b.text.split('\n');
      var off = 0;
      for (var i = 0; i < e.line - 1 && i < lines.length; i++) off += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(off + e.col - 1, off + e.col);
      ta.scrollTop = Math.max(0, (e.line - 6) * 17);
    }, 0);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Preview tab
  // ---------------------------------------------------------------------------------------------------------------
  function previewPacks() {
    return [{ name: packName(), data: L.clone(S.doc) }].concat(S.extras.filter(function (e) { return e.name !== packName(); }).map(function (e) { return { name: e.name, data: e.data }; }));
  }
  function allNpcs() {
    var out = [];
    function add(list) { if (Array.isArray(list)) list.forEach(function (n) { if (typeof n === 'string' && n && out.indexOf(n) < 0) out.push(n); }); }
    add(S.doc.npcs);
    S.extras.forEach(function (e) { add(e.data.npcs); });
    return out;
  }
  function startConversation() {
    var pv = S.pv;
    stopVoice();
    var npcs = allNpcs();
    if (!pv.npc || npcs.indexOf(pv.npc) < 0) pv.npc = npcs[0] || null;
    if (!pv.npc) { pv.convo = null; return; }
    pv.convo = L.createConversation({
      packs: previewPacks(), npc: pv.npc, variables: L.makeVariables(pv.vars, pv.auto), textLang: pv.textLang, voiceLang: pv.voiceLang,
      native: pv.native, lastVariant: pv.lastVariant, forceVariant: pv.force
    });
    pv.convo.start();
    pv.version = S.docVersion;
    pv.sel = 0;
    speakCurrent();
  }
  // Plays the voice of the node just spoken (going back to a node plays nothing, like the game).
  function speakCurrent() {
    var c = S.pv.convo;
    if (!S.pv.playVoices || !c || !c.state.open || !c.state.current) return;
    var cur = c.state.current;
    if (cur.back || !cur.voice) return;
    var map = cur.pack === packName() ? S.voices : (S.extras.filter(function (e) { return e.name === cur.pack; })[0] || {}).voices;
    var v = map && map.get(E.voiceKey(cur.voice));
    var packData = cur.pack === packName() ? S.doc : ((S.extras.filter(function (e) { return e.name === cur.pack; })[0] || {}).data || {});
    var vol = L.luaToNumber(L.luaTruthy(cur.data.volume) ? cur.data.volume : packData.volume);
    playVoice(v, vol === null ? 1 : vol);
  }
  function choose(n) {
    var c = S.pv.convo;
    if (!c || !c.state.open) return;
    // The continue option of a page: like Parley.asi, a voice still playing goes on unless the next page has its own.
    var page = n !== 0 && c.state.current && c.state.current.page < c.state.current.pages;
    if (!page) stopVoice();
    c.choose(n);
    if (page && c.state.current && c.state.current.voice) stopVoice();
    S.pv.sel = 0;
    speakCurrent();
    renderPreview(true);
  }
  function renderPreview(keepFocus) {
    var panel = $('panel-preview');
    var pv = S.pv;
    var oldSide = panel.querySelector('.preview-side');
    var sideScroll = oldSide ? oldSide.scrollTop : 0;
    if (!pv.convo && allNpcs().length) startConversation();
    panel.textContent = '';
    var npcs = allNpcs();
    var main = h('div', { class: 'preview-main' });
    var side = h('aside', { class: 'preview-side', 'aria-label': t('pv.settings') });
    append(panel, h('div', { class: 'preview-layout' }, main, side));
    var c = pv.convo;
    var pathEl = h('div', { class: 'path', title: t('pv.pathTitle') });
    if (c) {
      var st = c.state;
      append(pathEl, [h('span', { class: 'muted' }, t('pv.path') + ' ')]);
      var trail = h('span', { dir: 'ltr' });
      st.path.forEach(function (p, i) {
        if (i) trail.appendChild(h('span', { class: 'sep' }, '›'));
        var label = p.pack.virtual ? 'hub' : (p.pack.name !== packName() ? p.pack.name + ':' : '') + p.name;
        trail.appendChild(h('span', { class: i === st.path.length - 1 ? 'cur' : '' }, label));
      });
      pathEl.appendChild(st.path.length ? trail : h('span', { class: 'muted' }, t('pv.pathEmpty')));
    }
    var stale = c && pv.version !== S.docVersion;
    append(main, h('div', { class: 'preview-bar' },
      h('button', { type: 'button', class: 'small primary', onclick: function () { startConversation(); renderPreview(); focusStage(); } }, c && c.state.open ? t('pv.restart') : t('pv.start')),
      h('button', { type: 'button', class: 'small', disabled: !c || !c.state.open, title: t('pv.leaveTitle'), onclick: function () { stopVoice(); c.escape(); renderPreview(); } }, t('pv.leave')),
      stale ? h('span', { class: 'tag warning', title: t('pv.staleTitle') }, t('pv.stale')) : null,
      pathEl));
    var stage = h('div', { class: 'stage', tabindex: '0', id: 'stage', dir: AUTO_DIR, 'aria-label': t('pv.stageLabel') });
    if (!npcs.length) {
      append(stage, h('div', { class: 'stage-closed' }, h('p', null, t('pv.noNpcs')), h('button', { type: 'button', onclick: function () { navigate(['npcs']); } }, t('pv.goNpcs'))));
    } else if (c && c.state.open && c.state.current) {
      var cur = c.state.current;
      var opts = cur.options;
      if (pv.sel >= opts.length) pv.sel = 0;
      var ul = h('div', { class: 'stage-options', role: 'list' });
      opts.forEach(function (o, i) {
        var tag = o.kind === 'topic' ? t('pv.topicTag', { pack: o.pack.name }) : o.kind === 'exit' ? t('pv.exitTag') : null;
        var b = h('button', { type: 'button', class: 'stage-option' + (i === pv.sel ? ' sel' : ''), role: 'listitem', tabindex: '-1',
          onclick: function () { choose(i + 1); },
          onmouseenter: function () { pv.sel = i; Array.prototype.forEach.call(ul.children, function (x, k) { x.classList.toggle('sel', k === i); }); } },
          h('span', { dir: AUTO_DIR }, c.optionText(o) || ' '), tag ? h('span', { class: 'opt-tag' }, tag) : null);
        ul.appendChild(b);
      });
      var text = c.currentText();
      var sub = h('div', { class: 'stage-sub' },
        c.titleLines.length ? h('div', { class: 'stage-title', dir: AUTO_DIR }, c.titleLines.join('  ·  ')) : null,
        h('div', { class: 'stage-name', dir: AUTO_DIR }, c.displayName || ' '),
        cur.textHidden ? h('div', { class: 'stage-text native' }, t('pv.nativeLine', { name: cur.nativeLine }))
                       : h('div', { class: 'stage-text', dir: AUTO_DIR }, text || ' '));
      append(stage, [h('div', { class: 'stage-hint' }, t('pv.keys') + (cur.pages > 1 ? '   ·   ' + t('pv.page', { n: cur.page, total: cur.pages }) : '') +
        (cur.voice && !cur.back ? '   ·   ' + t('pv.voiceHint', { file: cur.voice }) : '')), ul, sub]);
    } else {
      var reason = c ? c.state.reason : null;
      append(stage, h('div', { class: 'stage-closed' },
        h('p', null, reason ? t('pv.closed', { reason: reason }) : t('pv.none')),
        reason === 'error' ? h('p', { class: 'feedback bad' }, (c.state.log.filter(function (e) { return e.kind === 'error'; }).pop() || {}).text || '') : null,
        h('button', { type: 'button', class: 'primary', onclick: function () { startConversation(); renderPreview(); focusStage(); } }, t('pv.again'))));
    }
    stage.addEventListener('keydown', stageKeys);
    main.appendChild(h('div', { class: 'stage-wrap' }, stage));
    var log = h('div', { class: 'log', role: 'log', 'aria-label': t('pv.log'), dir: 'ltr' });
    if (c) c.state.log.forEach(function (e) {
      log.appendChild(h('div', { class: 'log-line ' + e.kind }, h('span', { class: 'k' }, t('logkind.' + e.kind)), h('span', { class: 't' }, e.text)));
    });
    main.appendChild(h('div', { class: 'log-wrap' }, h('div', { class: 'log-head' }, h('span', null, t('pv.log')),
      h('button', { type: 'button', class: 'small', onclick: function () { if (c) { c.state.log.length = 0; renderPreview(); } } }, t('pv.clear'))), log));
    log.scrollTop = log.scrollHeight;
    renderPreviewSide(side, npcs, c);
    side.scrollTop = sideScroll;
    if (keepFocus) focusStage();
  }
  function focusStage() { var s = $('stage'); if (s) s.focus({ preventScroll: true }); }
  function stageKeys(e) {
    var c = S.pv.convo;
    if (!c || !c.state.open || !c.state.current) return;
    var n = c.state.current.options.length;
    var k = e.key;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') { e.preventDefault(); S.pv.sel = (S.pv.sel + n - 1) % n; renderPreview(true); }
    else if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); S.pv.sel = (S.pv.sel + 1) % n; renderPreview(true); }
    else if (k === 'Enter' || k === ' ' || k === 'e' || k === 'E' || k === 'f' || k === 'F') { e.preventDefault(); choose(S.pv.sel + 1); }
    else if (k === 'Escape') { e.preventDefault(); stopVoice(); c.escape(); renderPreview(true); }
    else if (/^[1-9]$/.test(k) && Number(k) <= n) { e.preventDefault(); choose(Number(k)); }
  }

  function langOptions() {
    var codes = [];
    function collect(v) { if (L.isObj(v)) L.orderedKeys(v).forEach(function (k) { if (codes.indexOf(k) < 0) codes.push(k); }); }
    if (S.check && S.check.summary) S.check.summary.languages.forEach(function (l) { if (codes.indexOf(l.code) < 0) codes.push(l.code); });
    if (L.isObj(S.doc.nodes)) L.orderedKeys(S.doc.nodes).forEach(function (n) { var nd = S.doc.nodes[n]; if (L.isObj(nd)) collect(nd.voice); });
    L.LANGUAGE_CODES.forEach(function (c) { if (codes.indexOf(c) < 0) codes.push(c); });
    return codes.map(function (c) { return { value: c, label: c }; });
  }

  function renderPreviewSide(side, npcs, c) {
    var pv = S.pv;
    function sec(title, body, tools) { return h('div', { class: 'side-section' }, h('h3', null, h('span', null, title), tools || null), body); }
    function sfield(label, control) { var id = control.id || (control.id = nextId()); return h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'control' }, control)); }
    var npcSel = selectEl(npcs.length ? npcs.map(function (n) { var nm = npcName(n); return { value: n, label: nm ? n + ' — ' + nm : n }; }) : [{ value: '', label: t('pv.noNpcListed') }], pv.npc || '', { class: 'mono', dir: 'ltr' });
    npcSel.addEventListener('change', function () { pv.npc = npcSel.value; startConversation(); renderPreview(); });
    var tl = selectEl(langOptions(), pv.textLang, { class: 'mono', dir: 'ltr' });
    tl.addEventListener('change', function () { pv.textLang = tl.value; if (pv.convo) pv.convo.setLanguages(pv.textLang, pv.voiceLang); renderPreview(); });
    var vl = selectEl(langOptions(), pv.voiceLang, { class: 'mono', dir: 'ltr' });
    vl.addEventListener('change', function () { pv.voiceLang = vl.value; if (pv.convo) pv.convo.setLanguages(pv.textLang, pv.voiceLang); renderPreview(); });
    var nat = h('input', { type: 'checkbox', checked: pv.native, id: nextId() });
    nat.addEventListener('change', function () { pv.native = nat.checked; startConversation(); renderPreview(); });
    var play = h('input', { type: 'checkbox', checked: pv.playVoices, id: nextId() });
    play.addEventListener('change', function () { pv.playVoices = play.checked; if (!play.checked) stopVoice(); });
    side.appendChild(sec(t('pv.secConversation'), [
      sfield(t('pv.npc'), npcSel), sfield(t('pv.textLang'), tl), sfield(t('pv.voiceLang'), vl),
      h('div', { class: 'field' }, h('span', { class: 'label' }), h('label', { class: 'check-box', for: nat.id }, nat, t('pv.native'))),
      h('div', { class: 'field' }, h('span', { class: 'label' }), h('label', { class: 'check-box', for: play.id }, play, t('pv.playVoices'))),
      c ? h('div', { class: 'help' }, c.main ? t('pv.mainPack', { main: c.main, packs: c.packs.join(', ') }) : t('pv.noMainPack')) : null
    ]));
    var vars = L.makeVariables(pv.vars, pv.auto);
    var hour = h('input', { type: 'text', inputmode: 'numeric', value: String(pv.auto.hour), class: 'mono', dir: 'ltr', style: 'max-width: 80px' });
    hour.addEventListener('change', function () { var n = parseInt(hour.value, 10); if (!isNaN(n)) pv.auto.hour = Math.max(0, Math.min(23, n)); hour.value = String(pv.auto.hour); renderPreview(); });
    var listing = c ? c.packs : [packName()];
    var autoRows = listing.map(function (p) {
      var hs = h('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', value: String(vars.read(p, '_hours_since')), 'aria-label': p + ' _hours_since' });
      hs.addEventListener('change', function () { var n = Number(hs.value); if (!isNaN(n)) pv.auto.hoursSince[p] = n; renderPreview(); });
      var tk = h('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', value: L.luaToString(vars.read(p, '_talks')), 'aria-label': p + ' _talks' });
      tk.addEventListener('change', function () { var n = Number(tk.value); if (!isNaN(n)) pv.vars.set(L.saveKey(p, '_talks'), n); renderPreview(); });
      return h('tr', null, h('td', { class: 'k', title: p, dir: 'ltr' }, p), h('td', null, hs), h('td', null, tk));
    });
    side.appendChild(sec(t('pv.secAuto'), [
      sfield('_hour', hour),
      h('table', { class: 'var-table' }, h('colgroup', null, h('col'), h('col', { style: 'width: 96px' }), h('col', { style: 'width: 64px' })),
        h('thead', null, h('tr', null, h('th', null, t('pv.pack')), h('th', { dir: 'ltr' }, '_hours_since'), h('th', { dir: 'ltr' }, '_talks'))), h('tbody', null, autoRows)),
      h('p', { class: 'help', style: 'margin-top:8px' }, t('pv.autoHelp'))
    ]));
    var knownPacks = [packName()].concat(S.extras.map(function (e) { return e.name; }));
    var keys = Array.from(pv.vars.keys()).filter(function (k) { return !/\._talks$/.test(k); }).sort();
    var rows = keys.map(function (k) {
      var pack = knownPacks.filter(function (p) { return k.indexOf(p + '.') === 0; }).sort(function (a, b) { return b.length - a.length; })[0];
      var label = pack ? [h('span', { class: 'pk' }, pack + '.'), k.slice(pack.length + 1)] : [k];
      var v = pv.vars.get(k);
      var input = h('input', { type: 'text', dir: 'ltr', value: L.luaToString(v), 'aria-label': t('pv.valueOf', { name: k }), title: typeof v === 'number' ? t('pv.isNumber') : t('pv.isText') });
      input.addEventListener('change', function () { var n = L.luaToNumber(input.value); pv.vars.set(k, n !== null ? n : input.value); renderPreview(); });
      return h('tr', null, h('td', { class: 'k', title: k, dir: 'ltr' }, label), h('td', null, input),
        h('td', { class: 'x' }, h('button', { type: 'button', class: 'small', 'aria-label': t('form.removeItem', { what: k, n: '' }), onclick: function () { pv.vars.delete(k); renderPreview(); } }, t('ui.remove'))));
    });
    var packSel = selectEl(knownPacks.map(function (p) { return { value: p, label: p }; }), packName(), { 'aria-label': t('pv.pack'), class: 'mono', dir: 'ltr' });
    var nameIn = h('input', { type: 'text', placeholder: t('pv.name'), class: 'mono', dir: 'ltr', 'aria-label': t('pv.varName') });
    var valIn = h('input', { type: 'text', placeholder: t('pv.value'), class: 'mono', dir: 'ltr', 'aria-label': t('pv.value') });
    function addVar() {
      var n = nameIn.value.replace(/\s/g, '');
      if (!n) { nameIn.focus(); return; }
      var v = valIn.value.trim();
      var num = L.luaToNumber(v);
      pv.vars.set(L.saveKey(packSel.value, n), v === '' ? 1 : num !== null ? num : v);
      renderPreview();
    }
    valIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') addVar(); });
    side.appendChild(sec(t('pv.secVars'), [
      keys.length ? h('table', { class: 'var-table' }, h('colgroup', null, h('col'), h('col', { style: 'width: 84px' }), h('col', { style: 'width: 76px' })), h('tbody', null, rows)) : h('p', { class: 'help' }, t('pv.noVars')),
      h('div', { class: 'var-add' }, packSel, nameIn, valIn, h('button', { type: 'button', class: 'small', onclick: addVar }, t('pv.set'))),
      h('div', { class: 'side-buttons' }, h('button', { type: 'button', class: 'small', onclick: function () {
        pv.vars.clear(); pv.auto.hoursSince = {}; pv.lastVariant = {}; startConversation(); renderPreview(); status(t('status.varsReset'));
      } }, t('pv.reset')))
    ]));
    var vrows = [];
    previewPacks().forEach(function (p) {
      if (!L.isObj(p.data.nodes)) return;
      L.orderedKeys(p.data.nodes).forEach(function (n) {
        var nd = p.data.nodes[n];
        if (!L.isObj(nd) || !Array.isArray(nd.variants) || !nd.variants.length) return;
        var key = p.name + '/' + n;
        var cur = pv.force[key] === undefined ? '' : String(pv.force[key]);
        var items = [{ value: '', label: t('pv.random') }, { value: '-1', label: t('pv.noVariant') }].concat(nd.variants.map(function (v, i) {
          var cond = L.isObj(v) && v['if'] !== undefined ? (Array.isArray(v['if']) ? v['if'].join(', ') : L.luaToString(v['if'])) : t('item.always');
          return { value: String(i), label: t('pv.variantN', { n: i + 1, cond: cond.length > 36 ? cond.slice(0, 35) + '…' : cond }) };
        }));
        var s = selectEl(items, cur, { 'aria-label': t('pv.variantFor', { node: key }) });
        s.addEventListener('change', function () { if (s.value === '') delete pv.force[key]; else pv.force[key] = Number(s.value); status(t('status.variantNext', { node: n })); });
        vrows.push(h('div', { class: 'field' }, h('div', { class: 'label mono', dir: 'ltr', style: 'font-size:12px' }, (p.name !== packName() ? p.name + ':' : '') + n), h('div', { class: 'control' }, s)));
      });
    });
    side.appendChild(sec(t('pv.secVariants'), vrows.length ? vrows : h('p', { class: 'help' }, t('pv.noVariants'))));
    var plist = h('div', { class: 'pack-list' }, S.extras.map(function (e, i) {
      var idIn = h('input', { type: 'text', value: e.name, dir: 'ltr', 'aria-label': t('pv.folderOf', { file: e.fileName }), spellcheck: 'false' });
      idIn.addEventListener('change', function () { var v = idIn.value.trim(); if (v) { e.name = v; pv.convo = null; runCheck(); renderPreview(); } });
      return h('div', { class: 'pack-entry' }, idIn, h('button', { type: 'button', class: 'small danger', onclick: function () { S.extras.splice(i, 1); pv.convo = null; runCheck(); renderPreview(); } }, t('ui.remove')),
        h('div', { class: 'meta' }, t(L.hasStart(e.data) ? 'pv.extraMain' : 'pv.extraAddon', { priority: L.priorityOf(e), npcs: Array.isArray(e.data.npcs) ? e.data.npcs.length : 0, voices: e.voices ? e.voices.size : 0 }) + (e.fileName ? ' · ' + e.fileName : '')));
    }));
    side.appendChild(sec(t('pv.secOthers'), [
      h('p', { class: 'help' }, t('pv.othersHelp')),
      plist,
      h('div', { class: 'side-buttons' },
        h('button', { type: 'button', class: 'small', onclick: function () { $('extraInput').value = ''; $('extraInput').click(); } }, t('pv.loadFile')),
        h('button', { type: 'button', class: 'small', title: t('pv.loadFolderTitle'), onclick: function () { $('extraFolderInput').value = ''; $('extraFolderInput').click(); } }, t('pv.loadFolder')),
        S.demo && !S.extras.some(function (e) { return e.name === 'caravan_rumours'; }) ? h('button', { type: 'button', class: 'small', onclick: function () { addDemoAddon(); renderPreview(); } }, t('pv.addExample')) : null)
    ]));
  }
  function addDemoAddon() {
    S.extras.push({ name: 'caravan_rumours', data: L.clone(DEMO_ADDON), fileName: t('pv.exampleAddon'), voices: new Map() });
    S.pv.convo = null;
    runCheck();
  }
  function addExtraText(text, name, fileName, voices) {
    var parsed = L.parseJson(text);
    if (!parsed.ok || !L.isObj(parsed.value) || !L.isObj(parsed.value.nodes) || !Array.isArray(parsed.value.npcs)) {
      status(parsed.ok ? t('status.notAPack', { file: fileName }) : t('status.extraNotJson', { file: fileName, line: parsed.error.line }), 'error');
      return false;
    }
    var base = name || 'pack' + (S.extras.length + 2), id = base, i = 2;
    while (id === packName() || S.extras.some(function (e) { return e.name === id; })) id = base + '_' + i++;
    S.extras.push({ name: id, data: parsed.value, fileName: fileName, voices: voices || new Map() });
    return true;
  }
  // Other packs for the preview: single files, or a folder (one pack, or a folder of packs) with their voices.
  function loadExtraFiles(files, fromFolder) {
    var jobs = [];
    if (!fromFolder) {
      Array.prototype.forEach.call(files, function (f) {
        jobs.push(readFileText(f).then(function (x) { return addExtraText(x, null, f.name); }, function (err) { status(err.message, 'error'); return false; }));
      });
    } else {
      var all = Array.prototype.map.call(files, function (f) { return { rel: f.webkitRelativePath || f.name, file: f }; });
      all.filter(function (x) { return /(^|\/)dialogue\.json$/i.test(x.rel); }).forEach(function (d) {
        var prefix = d.rel.slice(0, d.rel.length - 'dialogue.json'.length);
        var parts = prefix.split('/').filter(Boolean);
        var name = parts[parts.length - 1] || null;
        if (name === packName()) return;
        var items = all.filter(function (x) { return x.rel.indexOf(prefix) === 0 && x !== d; }).map(function (x) { return { rel: x.rel.slice(prefix.length), getFile: function () { return Promise.resolve(x.file); } }; });
        jobs.push(readFileText(d.file).then(function (x) {
          return readVoices(items, x).then(function (r) { return addExtraText(x, name, d.rel, r.voices); });
        }, function (err) { status(err.message, 'error'); return false; }));
      });
    }
    if (!jobs.length) { status(fromFolder ? t('status.noDialogueAny') : t('status.nothingLoaded'), 'error'); return; }
    Promise.all(jobs).then(function (r) {
      var n = r.filter(Boolean).length;
      S.pv.convo = null;
      runCheck();
      if (S.tab === 'preview') renderPreview();
      if (n) status(t('status.extrasLoaded', { n: n }), 'ok');
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Start-up: buttons, keys, drop, URL hash (#demo&tab=nodes ... for screenshots and links)
  // ---------------------------------------------------------------------------------------------------------------
  var dragDepth = 0;
  function setupMenu(buttonId, menuId) {
    var btn = $(buttonId), menu = $(menuId);
    function close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = menu.hidden;
      Array.prototype.forEach.call(document.querySelectorAll('.menu'), function (m) { m.hidden = true; });
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) menu.querySelector('button').focus();
    });
    menu.addEventListener('keydown', function (e) {
      var items = Array.prototype.slice.call(menu.querySelectorAll('button'));
      var i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { close(); btn.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i + items.length - 1) % items.length].focus(); }
    });
    menu.addEventListener('click', function () { close(); });
    document.addEventListener('click', function (e) { if (!menu.hidden && !e.target.closest('#' + menuId) && !e.target.closest('#' + buttonId)) close(); });
  }
  function init() {
    // interface language: the one chosen before, else the browser's
    var sel = $('uiLang');
    I.LANGS.forEach(function (l) { sel.appendChild(h('option', { value: l[0], lang: l[0], dir: I.isRtl(l[0]) ? 'rtl' : 'ltr' }, l[1])); });
    sel.addEventListener('change', function () { setUiLanguage(sel.value, true); });
    setupMenu('btnNew', 'newMenu');
    setupMenu('btnOpen', 'openMenu');
    setupMenu('btnSaveMore', 'saveMenu');
    $('newMenu').querySelector('[data-new="main"]').addEventListener('click', function () { newPack('main'); });
    $('newMenu').querySelector('[data-new="addon"]').addEventListener('click', function () { newPack('addon'); });
    $('menuOpenFolder').addEventListener('click', openFolder);
    $('menuOpenFile').addEventListener('click', openFile);
    $('btnSave').addEventListener('click', save);
    $('menuSaveAs').addEventListener('click', function () { if (S.doc) saveAs(); });
    $('menuDownload').addEventListener('click', function () { if (S.doc) { download(L.serializePack(S.doc)); status(t('status.downloadedPlain', { file: S.fileName || 'dialogue.json' }), 'ok'); } });
    $('menuCopy').addEventListener('click', copyJson);
    $('btnExport').addEventListener('click', exportMod);
    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('fileInput').addEventListener('change', function () {
      var f = $('fileInput').files[0];
      if (f) readFileText(f).then(function (x) { S.demo = false; loadText(x, { fileName: f.name }); }, function (e) { status(e.message, 'error'); });
    });
    $('folderInput').addEventListener('change', function () {
      var r = listFileList($('folderInput').files);
      if (r.items.length) loadFolder(r.folder, r.items, null).catch(function (e) { status(e.message || String(e), 'error'); });
    });
    $('extraInput').addEventListener('change', function () { loadExtraFiles($('extraInput').files, false); });
    $('extraFolderInput').addEventListener('change', function () { loadExtraFiles($('extraFolderInput').files, true); });
    Array.prototype.forEach.call(document.querySelectorAll('[role=tab]'), function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
      b.addEventListener('keydown', function (e) {
        var i = TABS.indexOf(b.dataset.tab);
        var rtl = document.documentElement.dir === 'rtl';
        var fwd = rtl ? 'ArrowLeft' : 'ArrowRight', bwd = rtl ? 'ArrowRight' : 'ArrowLeft';
        var j = e.key === fwd ? i + 1 : e.key === bwd ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null;
        if (j === null) return;
        e.preventDefault();
        j = (j + TABS.length) % TABS.length;
        var x = $('tab-' + TABS[j]);
        if (x.disabled) return;
        setTab(TABS[j]);
        x.focus();
      });
    });
    document.addEventListener('keydown', function (e) {
      var mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      var inText = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
      var k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); save(); }
      else if (k === 'o') { e.preventDefault(); openFile(); }
      else if (!inText && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (!inText && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    });
    window.addEventListener('dragenter', function (e) {
      if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) {
        dragDepth++;
        if (!(e.target && e.target.closest && e.target.closest('.voice-drop'))) $('dropOverlay').hidden = false;
      }
    });
    window.addEventListener('dragleave', function () { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('dropOverlay').hidden = true; });
    window.addEventListener('dragover', function (e) {
      e.preventDefault();
      if (e.target && e.target.closest && e.target.closest('.voice-drop')) $('dropOverlay').hidden = true;
      else if (dragDepth) $('dropOverlay').hidden = false;
    });
    window.addEventListener('drop', function (e) { dragDepth = 0; handleDrop(e); });
    window.addEventListener('beforeunload', function (e) { if (isDirty() || S.broken) { e.preventDefault(); e.returnValue = ''; } });
    var params = new URLSearchParams(location.hash.replace(/^#/, ''));
    var chosen = params.get('uilang') || stored('uiLang') || I.pickUiLanguage(navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']);
    I.setLanguage(chosen);
    document.documentElement.lang = I.language();
    document.documentElement.dir = I.isRtl(I.language()) ? 'rtl' : 'ltr';
    sel.value = I.language();
    applyStaticTexts();
    updateUndoButtons();
    updateFileInfo();
    applyHash(params);
  }

  function applyHash(params) {
    var demo = params.get('demo');
    var tab = params.get('tab');
    if (params.get('lang')) { S.pv.textLang = params.get('lang'); S.pv.voiceLang = params.get('lang'); }
    if (params.get('hour')) S.pv.auto.hour = Number(params.get('hour'));
    if (params.get('zoom')) S.zoom = Number(params.get('zoom'));
    if (demo !== null) {
      S.demo = true;
      if (demo === 'broken') loadText(DEMO_BROKEN, { fileName: 'dialogue.json', packId: 'example_monk', quiet: true });
      else if (demo === 'languages') loadData(demoLanguages(), { fileName: 'dialogue.json', packId: 'example_monk', tab: tab || 'nodes', quiet: true });
      else if (demo === 'flawed') loadData(demoFlawed(), { fileName: 'dialogue.json', packId: 'example_monk', tab: tab || 'check', quiet: true });
      else loadText(DEMO_MONK, { fileName: 'dialogue.json', packId: 'example_monk', tab: tab || 'nodes', quiet: true });
    } else if (params.get('new') !== null) {
      loadData(params.get('new') === 'addon' ? L.templates.addon() : L.templates.main(), { fileName: 'dialogue.json', isNew: true, packId: 'new_pack', tab: tab || 'pack', quiet: true });
    }
    if (!S.doc && !S.broken) { setTab('welcome'); return; }
    if (params.get('editlang')) S.editLang = params.get('editlang');   // after loading, which resets it
    if (params.get('addon') !== null && S.demo) addDemoAddon();
    function hashPath(x) { return x.split('.').map(function (y) { return /^\d+$/.test(y) ? Number(y) : y; }); }
    if (params.get('node') && S.doc && L.isObj(S.doc.nodes) && L.hasOwn(S.doc.nodes, params.get('node'))) { S.selected = params.get('node'); S.scrollToSelected = true; }
    if (params.get('open')) params.get('open').split('|').forEach(function (p) { S.open[pk(hashPath(p))] = true; });
    if (params.get('filter')) S.checkFilter = params.get('filter');
    if (tab && TABS.indexOf(tab) >= 0) setTab(tab); else renderTab();
    if (S.tab === 'preview' && params.get('play')) {
      params.get('play').split(',').forEach(function (n) { if (S.pv.convo) S.pv.convo.choose(Number(n)); });
      renderPreview();
    }
    if (params.get('goto')) navigate(hashPath(params.get('goto')));
    if (params.get('section') && S.tab === 'pack') { var sec = $(params.get('section')); var content = document.querySelector('.pack-content'); if (sec && content) content.scrollTop = sec.offsetTop - 24; markSection(document.querySelector('.side-nav'), content); }
    if (params.get('export') !== null) exportMod();
  }

  // Read-only handle for automated UI checks and the browser console.
  window.ParleyEditor = { get state() { return S; }, logic: L, exporter: E, i18n: I, navigate: navigate, renderTab: renderTab, storeVoice: storeVoice,
    get playing() { return player ? { src: player.src, paused: player.paused, volume: player.volume } : null; } };

  init();
})();
