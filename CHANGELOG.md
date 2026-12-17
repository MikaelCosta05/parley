# Changelog

## 0.7.0

For pack authors (all additions; packs made for 0.6 keep working):

- **Pages for long lines.** A node's `text` can be a list: Parley shows one page at a time with a single
  "(Continue)" option (`continue_text` changes it, in any language) and the node's options on the last page. `voice`
  and `gesture` can be lists too, one entry per page. Going back to the node shows its last page. Other scripts get a
  `parley.page` event, and `parley.api.status` gives `page` and `pages`.
- The pack report warns about a line too long for the dialogue window (about 350 characters on a 16:9 screen, five
  lines), about more voices or gestures than pages, and about an empty list of pages; it also checks the voice files
  named in lists.
- Pack editor: **Split into pages** on any line, a block per page with its own text, voice and gesture, a pages badge
  on the graph cards, and the preview plays the pages like the game.

For players:

- Tested on game **2.07.02 (build 1.0.0.4084)** with **CDAL 0.9.2 / BSX 0.7.2**. Parley's site pack now has 1.0.0.4084
  as its reference build, so everything works there, the Talk option chosen with the mouse or a controller included.
- On game builds the site pack does not cover yet, lip movement, native lines and gestures keep working: Parley finds
  the AI component by the EnqueueEvent function CDAL locates (the class has no RTTI in the game) and takes
  RequestDialogue from it. The Talk option chosen with the mouse or a controller waits for the site pack.
- Works with **Classic Dialogue UI**: Parley's window says when its dialogue is open (window property
  `ParleyState`, see `docs/PROTOCOL.md`), so mods that draw over the game can step aside.

## 0.6.0

For pack authors (all additions; packs made for 0.5 keep working):

- **Several packs on one NPC.** The pack with a `start` node and the highest `priority` owns the conversation; every
  other pack can add **topics** to its main menu (the `hub`), with nodes of their own. `"@hub"` and `"@back"` go back
  to the main menu and to the previous node; `"pack:node"` jumps into another pack. Entry rules of every pack of the
  NPC are tried, so an add-on can open with a line of its own while its quest runs.
- **Languages.** Any text, and `voice`, can be an object with one version per language. Parley follows the game's
  text language (from Steam) and voice language (from the game's options); `Parley.ini` `[Language]` overrides them.
  Parley's own texts (the "Talk" of its prompt, the "Goodbye." exit option) come in the game's 15 languages.
- **Pack report.** Every load writes `report.txt` next to the pack's `dialogue.json`: unknown fields (with a
  suggestion), broken `goto`s and entry rules, nodes nothing leads to, unreadable conditions and actions, unknown
  gestures and dialogue types, missing or unplayable voice files, and which packs share each NPC.
- **API for other BSX scripts** (`parley.api.status`, `.open`, `.goto`, `.close`, `.get`, `.set`) and new events
  `parley.started` and `parley.node`; `parley.choice` also gives `main_pack`.
- **Pack editor** (`editor/`, a web page that runs offline): conversation graph, NPC search by in-game name, voices
  converted from any audio file, the same checks as the pack report, a preview that plays the conversation as the
  engine does, and export of the finished mod (pack folder and data mod) as one zip.
- **Keys for pack authors** (`Parley.ini` `[Debug]` `OpenKey`, `InspectKey`): open the nearest pack NPC's
  conversation, or show and copy the aimed NPC's internal name, with a message on screen.
- Engine tests outside the game: `tests/engine/` (Lua 5.4+), with BSX's file-size and pattern limits.

Fixes:

- Lighter on the game (reports of stutters): away from NPCs with a pack, Parley's window filter hands every
  message straight to the game without reading any input (fast mice send thousands of messages a second), and the
  Talk-option observer reads the game's queue without system calls while the game holds its lock.
- Parley's own prompt is pinned at the NPC's chest instead of around the knees (where BSX can read the camera).
- A very long condition or action in a pack is reported as unreadable instead of being able to stop the engine;
  the engine is split into modules (`bsx/parley/lib/`), since BSX reads at most 64 KiB per file.
- The first voiced line of a session no longer starts about 4 seconds late: Parley wakes the system's sound output
  once the game window is up.
- With a controller connected but not in use, opening a conversation no longer switches the game's button icons to
  the controller's; Parley only hides the controller from the game while it is being used in the dialogue.

For players:

- **Controllers**: D-pad or left stick to choose, A to confirm, B to leave; the controller no longer moves the
  character or the camera while the dialogue is open (Xbox controllers, and others through Steam Input).
  `[Gamepad] PromptButton` opens Parley's own prompt from the controller.
- **Game updates**: the game features (lip movement, native lines, gestures, the Talk option chosen with the mouse
  or a controller) are found through CDAL instead of being tied to one game build, and each one is switched off on
  its own when it cannot be placed.

## 0.5.2

- Parley.asi no longer uses system-wide keyboard and mouse hooks. It reads keys and mouse inside the game's own
  window (a window subclass, through the game's Raw Input), so nothing outside the game is ever seen or touched.
- Mouse movement from remote-desktop tools and other injected input now moves Parley's cursor.
- The release of the click or key that answers the last line no longer reaches the game. A key or mouse button held
  when a conversation opens is still released in the game.
- Alt+F4 works while a conversation is open.
- Fixed: a conversation could get stuck open with nothing on screen (and the Talk item answering "a conversation is
  already open") when the engine's write of the next screen failed because another program was reading the file at
  that moment. The engine now writes it again, and Parley.asi retries its own writes (the choice and the Talk key).
- Release builds are made with Microsoft Visual C++ (`asi\build_msvc.bat`): static runtime, Control Flow Guard.
  `asi/build.sh` (GCC) still works.
- The main archive carries no scripts. MODDING.md shows how to make a pack's data mod by copying the example's (or
  with a PowerShell function you paste).

## 0.5.1

- Parley.asi reads the game's memory with checked direct reads (VirtualQuery) instead of ReadProcessMemory.
- Parley.asi carries version information (author, product, version, license, source link) in its file properties.

## 0.5.0 — first public version

Parley grew out of a private prototype ("Prosa"). Compared with it:

- Everything is in English: pack format, window, logs, docs.
- New pack format (`dialogue.json`, English keys); packs live in `bin64\Parley\packs` and reload live.
- `Parley.ini` for keys, voice volume and logging; the log moved to `bin64\Parley\Parley.log`.
- Build check: on a game build other than 1.0.0.3850 the game-dependent features turn themselves off instead of
  risking a crash.
- The native voice of the lip-sync carrier lines is fully muted (the room reverb leaked before).
- A node with `native_line` and no `voice` no longer shows two subtitles.
- "Parley - Base" data mod: the Talk option and lip movement for every voice in the game; each pack's own data mod
  only lists its NPCs (`tools/make_pack_mod.ps1`, no game data needed).
- Inspect mode (`inspect.txt`) to find NPC names for packs.
- Works with BSX's default settings: Parley's prompt and the inspect mode fall back to the NPC the player faces when
  the game's target is not available.
- Example pack: the monks near Byron Manor, in the Golden Plains.
- The Talk keys also work when they come from controller mappers (Steam Input, reWASD) or remote-desktop tools.
- Removed abandoned experiments: free camera, own camera, radial menu, reverse-engineering tools.
