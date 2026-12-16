# Parley pack editor

A visual editor for Parley dialogue packs. Open a pack (its folder or just its `dialogue.json`), edit it on separate
screens, check it the way Parley's pack report does, play the conversation the way the engine runs it, add voice
files from any audio, and export the finished mod as one zip that players unpack into the game folder. It is a static
web page: no installation, no build step, no network access. Everything stays on your computer.

The format is described in [`docs/PACK_FORMAT.md`](../docs/PACK_FORMAT.md).

## Opening it

- **From your disk:** double-click `index.html` (or open it in any current browser). It works from `file://`.
- **From a web server or GitHub Pages:** publish the `editor` folder as it is.

Then open a pack: **Open › Pack folder…** (the folder with `dialogue.json` and its voice files), **Open ›
dialogue.json…**, or drop either on the window. **New › Main pack** / **New › Add-on pack** start from scratch, and
**Open the example** loads the monks pack.

**Save** writes `dialogue.json` back where it came from when the browser allows it (Edge and Chrome ask for permission
the first time); a pack folder opened that way also gets the voice files added since. Other browsers download
`dialogue.json` instead (**Save › Download**): put it in `bin64\Parley\packs\<pack>\`. **Save › Copy JSON** puts the
text on the clipboard.

## Interface language

The menu at the top right switches the interface between English, Português (Brasil), Español, Français, Deutsch,
Italiano, Polski, Русский, Türkçe, 日本語, 한국어, 简体中文, 繁體中文 and العربية. The first visit follows the browser's
language (same code, then same base language, then English); the choice is remembered. Arabic lays the page out right
to left; the node graph, code and file paths stay left to right.

Only what the editor says is translated: the check messages, help texts, tooltips, dialogs and the players' install
notes. Field names, node names, JSON, codes such as `@hub`, the `if`/`do` syntax and NPC internal names stay as they
are, because the engine reads them; the NPCs' in-game names are shown in English.

## Screens

- **Pack**: the pack's own fields (`format`, `npcs`, `display_name`, `title`, `priority`, `ctrl_menu`, `prompt`,
  `stance`, `exit_text`, `continue_text`, `volume`, `mouth`), entry rules, topics, the loose lines (`on_approach`, `after_combat`) and
  any field Parley does not know. **Pack folder name** is the pack's id (its folder): the editor uses it for
  variables, `pack:node` gotos, the preview and the export; it is not saved in `dialogue.json`.
- **Nodes**: a graph of the nodes, laid out left to right from the **Entry** box (start and entry rules) and the
  **Topics** box. Each card lists its options with where they lead; `@hub`, `@back`, `other_pack:node` and `end`
  appear as small labels, a target that does not exist in red. Drag cards to arrange them (Alt+arrow keys with a
  card focused); the positions are kept by the browser for each pack, never in `dialogue.json`. **Auto layout**
  forgets them. The inspector on the right edits the selected node: text and voice (also per language), native line,
  gesture, actions, volume, mouth, hub, variants and options. **Split into pages** turns a long line into pages
  shown one after another (each with its own text and, if you want, its own voice and gesture; Parley adds a
  "(Continue)" option to every page but the last). Renaming a node updates every `goto` that names it.
- **Check**: errors, warnings and notes, as in Parley's `report.txt`. Click one to jump to the field.
- **Preview**: plays the conversation with the engine's rules, with the voice files when they are loaded. You can set
  per-save variables, the automatic variables (`_hour`, `_hours_since`, `_talks`), the text and voice languages, force
  a variant, and load other packs to see their topics merge into the hub. The log under the window says what the
  engine does at each step (variant picked, actions run, voice, native line, gesture, entry rule).

Undo and redo cover every edit (Ctrl+Z / Ctrl+Y outside text boxes). The page warns before closing with unsaved
changes, voice files included.

## NPCs

The `npcs` list (and a topic's own `npcs` filter) has a search box over the game's NPC list in `npcs.js`: type an
in-game name ("Aspirant") or part of an internal name and click a result to add it. Each entry shows its in-game name.

A generic in-game name such as "Stranger" or "Bandit" is shared by many kinds of character. Each internal name is one
kind, and the pack talks for every NPC of that kind in the world, so pick the ones you mean (the search says how many
kinds share a name).

Names that are not in the list are not wrong (the list can be older than the game), so the Check screen gives a note,
with the closest name when there is one. Without `npcs.js` the page still works: type internal names by hand.

## Voice files

Every voice field (`voice`, a node's or variant's voice, and each language tab) has **Add voice…** and accepts a
dropped audio file. Anything the browser can decode works (wav, mp3, ogg, m4a, flac…). The editor converts it to what
Parley plays: a 16-bit PCM mono WAV, at the file's own sample rate when it is between 22050 and 48000 Hz, else at
48000 Hz. The file goes in the pack as `voice/<node>.wav` (`voice/<node>_<lang>.wav` for a language tab,
`<node>_v2` for a variant), or under the name already in the field. The field shows its length and format and can play
it.

Opening the pack folder loads its voice files, so the Check screen can look at them the way `Parley.asi` does: a file
that is missing, or one Parley cannot play (not RIFF/WAVE, no `fmt` or `data` chunk, not PCM, 64 MiB or more), is a
warning; a WAV that is not 16-bit is a note (`volume` only works on 16-bit files). Without the folder the Check screen
says the voice files were not checked.

## Export mod

**Export mod** builds one zip laid out like the game folder, so players unpack it into the folder that holds `bin64`
and `mods`:

```
bin64/Parley/packs/<pack folder>/dialogue.json
bin64/Parley/packs/<pack folder>/voice/...            (the voice files the editor has)
mods/Parley - <Name>/modinfo.json                     (the data mod)
mods/Parley - <Name>/Parley.field.json
Parley - <Name> - install.txt                         (install notes, in the interface language)
```

The data mod is the one `tools/make_pack_mod.ps1` makes: it adds Parley's Talk interaction to each NPC in `npcs`, so
the Talk item shows on them. It is left out when the pack sets `"ctrl_menu": false`. The dialog asks for the mod's
name, author, version and description (remembered for each pack) and lists the zip's files before you download it.
Voice files the pack names but the editor does not have are listed as not included: open the pack folder, or add
them, before exporting. The zip never contains scripts or programs.

## What the Check screen checks

The checks follow Parley's own (`bsx/parley/lib/check.lua`, run by the tests against the editor's), plus a few of the
editor's own.

Errors (the pack would not load): invalid JSON (with line, column and a plain-language reason), a file that is not a
JSON object, a missing `npcs` or `nodes`, `npcs` that is not a list, `nodes` that is not an object.

Warnings: unknown fields (with a "did you mean" suggestion, and a one-click rename in the editor), `goto` and entry
targets that do not exist, nodes nothing leads to (a node reached only through `@hub` counts as reached when it is the
hub the engine would use), conditions and actions the engine cannot read (including any longer than 256 bytes, and
variable names outside letters, digits, `_`, `:` and `.`), unknown gestures and dialogue types (`native_line`,
`mouth`, `stance`), an option with both `goto` and `end`, texts that are neither a string nor a language table, an
add-on pack (no `start`) with no topics and no entry rules, an add-on entry rule without `if`, a pack over 64 KiB once
compacted, `npcs` entries that are not names, nodes that are not objects, reserved `_` variable names in actions,
topics that name NPCs the pack does not list, a `{ "topics": true }` marker outside a hub, duplicate keys and a byte
order mark in the file as opened. With other packs loaded (Preview › Other packs) it also checks `pack:node` gotos
into them and NPCs claimed by two main packs. Voice files are checked as described above.

Notes: NPC names that are not in the game's list, and things that work but may not be what you meant.

## How faithful the preview is

The preview follows `bsx/parley/main.lua` and its `lib/` files (engine 0.7.0) and `PACK_FORMAT.md`: conditions and
actions are read the way the engine reads them; variants are picked at random among those whose `if` passes, never
the one picked last time; going back to a node already on the path shows it again without voice, gesture or actions;
the topics of all the NPC's packs (by priority, then folder name) go in at the `{ "topics": true }` marker, else before
the first option that ends the conversation, else at the end; `@hub` returns to the last hub shown (else the node the
main pack's own entry rules, or `start`, open with) and `@back` to the previous node; languages fall back like the
engine (same code, same base language, `en`, first code); the exit option uses the engine's default text in the text
language when the pack has no `exit_text`. The tests run the engine's own Lua functions against the editor's to keep
them identical.

Voice files play when they are loaded (**Play voice files**); native lines and gestures are only described in the log:
they need the game.

## Limits

- The file is written with 2-space indentation, LF line breaks and a final line break. Key order and fields the
  editor does not know are kept, but numbers are written in their plain form (`1.0` becomes `1`), and when a key
  appears twice in one object only the last one survives (the Check screen warns about it).
- JSON comments and trailing commas are not allowed (Parley does not accept them either); the Check screen shows
  where they are and lets you fix the text.
- Opening a single `dialogue.json` does not tell the page its folder name: type it under **Pack folder name**
  (opening the pack folder fills it in). The editor remembers it per pack in the browser.
- Saving in place, and saving added voice files into the pack folder, need the File System Access API (Edge, Chrome).
  Elsewhere `dialogue.json` is downloaded, and added voice files reach the pack only through **Export mod**.
- Voice files are kept in the page's memory: added ones that were not saved or exported are lost when the page closes
  (the page warns first).
- The graph positions and the export form live in the browser's local storage: another browser or computer starts
  with the automatic layout and the default mod details.
- `i18n.js` holds every language (about 0.8 MB); it loads with the page.

## Links for testing

The page reads a few options after `#`, handy for links and screenshots: `#demo` (the monks), `#demo=languages`,
`#demo=flawed` (a copy with mistakes), `#demo=broken` (invalid JSON), `#new` / `#new=addon`, plus `&tab=pack|nodes|
check|preview`, `&node=<name>`, `&goto=nodes.start.options.1`, `&addon` (adds an example add-on to the preview),
`&lang=pt-BR` (preview language), `&play=2,1` (picks options in the preview), `&uilang=ja` (interface language) and
`&export` (opens the export dialog).

## Tests

The logic has tests that need only Node.js (and Python for reading the zips back):

```
cd editor
node --test test/*.test.mjs
```

They cover JSON reading and writing (round trip of the example packs with the same data and key order), the checks
on the example packs and on broken packs, condition and action parsing, languages, topics, the hub, `@hub`/`@back`,
the path rule and the graph; the NPC search and the unknown-NPC notes; the zip writer (CRC-32, stored and deflated
entries read back by Python's `zipfile`), the WAV encoder (read back by Python's `wave`), the WAV checks, sample-rate
detection and the voice paths; the data mod, compared with `dist/Parley - Monk/` apart from the fields the author
sets; the install notes; and the translations (every key used exists in English, every language has the same keys
and placeholders and keeps the engine's words). When a Lua interpreter is available (`PARLEY_LUA`, or `lua` on the
PATH), they also run the engine's own functions from `main.lua` (conditions, actions, variants, languages) and
`lib/check.lua` on crafted packs, and compare every result; they also compare the editor's tables with
`lib/tables.lua`. The `elowen` pack is private, so its tests are skipped when it is missing.

## Files

- `index.html`: the page.
- `style.css`: the look.
- `app.js`: the screens.
- `pack-logic.js`: parsing, writing, checks, the conversation model and the graph layout (no page code; also loaded by
  the tests).
- `mod-export.js`: the zip writer, the WAV encoder and checks, the data mod and the install notes (no page code).
- `i18n.js`: the interface texts, one table per language (English is the source).
- `npcs.js`: the game's NPC list (internal name and English in-game name) for the search.
- `test/`: the tests.
