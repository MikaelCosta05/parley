# Parley — NPC Dialogue Framework for Crimson Desert

Skyrim-style conversations for Crimson Desert NPCs: a dialogue window with branching choices, custom voice lines with
lip movement, gestures, per-save memory and conditions. Parley is a framework: the conversations come from
**dialogue packs**, plain JSON files anyone can write.

Author: **Mikael0** · Version **0.7.0** · Tested on game build **1.0.0.3850** (2.06.01)

## What Parley is, and what it is not

Parley is a **framework**, not a content mod. On its own it changes no conversation in the game: the game's NPCs keep
their usual menus and lines, and nothing new appears until a **dialogue pack** gives an NPC something to say.

- **Players** install Parley as a requirement of the pack mods they want, the same way other mods need a script
  extender. Parley ships one small example (two monks near Byron Manor) so you can see that it works.
- **Mod authors** write the packs: a JSON file with the NPC's lines, the player's answers and, if they want, voice
  files, plus a tiny data mod that adds the "Talk" item to those NPCs. See [docs/MODDING.md](docs/MODDING.md).

## Features

- Dialogue window in the game's own style: the NPC's line at the bottom, your answers on the right.
- Opens from a **Talk** option in the NPC's Ctrl menu and in the game's quick prompt, like a native interaction.
- Custom voice files (WAV) with **lip movement** borrowed from the game's own face animations.
- The game's own recorded lines and gestures (wave, thank, point...) can be used too, and the NPC stops and faces the
  conversation while it is open.
- Branching dialogue with conditions, actions and variables saved per save game; greetings that vary with the time of
  day and with how long ago you last talked.
- Long speeches split into **pages**, shown one after another with a "(Continue)" option, each with its own voice.
- Several mods can add to the same NPC: one pack owns the conversation, others add **topics** to its main menu.
- Texts and voices in several languages in one pack; Parley follows the game's language.
- Packs reload live while the game runs: edit, save, talk again. Every load writes a **report** next to the pack
  with the mistakes it found (typos, broken links, missing voice files).
- Mouse, keyboard and **controller**; the camera and the character stay still while the window is open.
- Events and an **API** on the BSX bus, so quest and companion mods can open conversations, jump to nodes and read or
  change a pack's variables.

## Requirements

Tested with these versions:

| Requirement | Version | Where |
|---|---|---|
| Crimson Desert | build **1.0.0.4084** (2.07.02), earlier 1.0.0.3850 (2.06.01); tested with the DLC installed | see *Game updates* below |
| Ultimate ASI Loader | 10.0.2 (`winmm.dll` in `bin64`) | https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases |
| CDAL + BSX | CDAL 0.9.2 with BSX 0.7.2 (`CDAL-BSX-v0.9.2.zip`), in `bin64`; after a game update run `bin64\CDAL\Update CDAL.cmd` | https://github.com/cdal-dev/CDAL/releases |
| Definitive Mod Manager (DMM) | 5.5.0 | Nexus Mods |

BSX's default settings are enough (no changes to `BSX.Lua.dll.ini`, no script approval: the Parley engine runs in
BSX's safe tier).

## Installation

1. Extract the main archive (`Parley-0.7.0.zip`) into the game folder (the one with `bin64`). It installs:
   - `bin64\Parley.asi`
   - `bin64\BSX\scripts\parley\` (the engine)
   - `bin64\CDAL\packs\parley\` (where CDAL finds the game features Parley uses)
   - `bin64\Parley\` (packs folder with an example pack, and the docs; `Parley.ini` is created on
     first start)
   - `mods\Parley - Base\` ("Talk only") and `mods\Parley - Monk\` (the example pack's data mod)
2. For lip movement, also extract the **Parley - Base** file of your game's **voice language** (for example
   `Parley-0.5.0-Base-English-voice.zip`) into the game folder.
3. In DMM, enable **Parley - Base**, pick its variant (your voice language, or "Talk only"), enable
   **Parley - Monk** if you want the example, and mount.
4. Start the game. Try the example: the monks near **Byron Manor, in the Golden Plains** have a short dialogue
   (aim at one, hold **Ctrl** and choose **Talk**).

### Installing a dialogue pack

A pack comes with two parts: its folder, which goes to `bin64\Parley\packs\`, and its data mod
`Parley - <Pack>`, which goes to `mods\` and is enabled in DMM (it needs Parley - Base). Then mount in DMM.

## Playing

- Aim at an NPC that has a pack and choose **Talk** (Ctrl menu, default key **G**, or the quick prompt, default
  **T**). NPCs without the Talk option show Parley's own prompt (default **F**).
- In the window: **W/S** or the arrow keys or the mouse wheel to choose, **Enter / E / F / Space** or left click to
  confirm, **Esc** or right click to leave. With a controller: D-pad or left stick, **A** to confirm, **B** to
  leave. The conversation closes if you walk more than 10 m away.

## Configuration

`bin64\Parley\Parley.ini`:

| Key | Default | |
|---|---|---|
| `[Keys] CtrlMenuTalk` | `G` | key the game gives the Talk option in the Ctrl menu |
| `[Keys] QuickTalk` | `T` | key of the Talk option in the quick prompt |
| `[Keys] PromptTalk` | `F` | key of Parley's own prompt (empty = no prompt) |
| `[Audio] VoiceVolume` | `1.0` | volume of all pack voice files |
| `[Language] Text` | `auto` | language of pack texts: `auto` (the game's, from Steam) or a code such as `en`, `pt-BR` |
| `[Language] Voice` | `auto` | language of pack voices: `auto` (the game's voice language) or a code |
| `[Gamepad] Enabled` | `1` | controllers answer in the dialogue window |
| `[Gamepad] PromptButton` | `none` | controller button for Parley's own prompt (`A`, `B`, `X`, `Y`, `LB`, `RB`, `LS`, `RS`) |
| `[Debug] Log` | `1` | write `bin64\Parley\Parley.log` |
| `[Debug] OpenKey`, `InspectKey` | empty | pack authors' keys: open the nearest pack NPC's conversation; show and copy the aimed NPC's name |

## Game updates

Some features call into the game itself (lip movement, native lines, gestures, the Talk option chosen with the mouse
or a controller). Parley finds those places through **CDAL**, which BSX already needs: CDAL's own address database
and Parley's site pack (`bin64\CDAL\packs\parley\`). After a game update they come back as soon as CDAL
has the new version and Parley's site pack (a small data file, no new `Parley.asi`) is updated for it. Lip movement,
native lines and gestures usually keep working even before that: Parley finds the AI component through a function
CDAL locates by its code. The Talk option chosen with the mouse or a controller waits for the site pack (the Talk
keys work).
Whatever cannot be placed is turned off and listed in `Parley.log`: the dialogue window, Parley's own prompt, the
Talk keys and voice files always keep working.

## Known limitations

- **Parley - Base** (except "Talk only") removes the subtitle of the game's short passing "hello" lines (the voice
  still plays): those lines are used to move the NPC's lips while a pack voice plays.
- Lip movement is approximate (it does not follow syllables).
- Pick the Parley - Base variant of your voice language: with another one, many NPCs do not move their lips.
- Only humanoid bodies with face animations move their lips.
- Parley's own prompt (for NPCs without the Talk option) is pinned next to the NPC through BSX's camera reading;
  on game build 1.0.0.3850 BSX cannot read the camera, so the prompt is drawn at the bottom of the screen.
- PlayStation controllers that the game reads directly (its own DualSense support, with Steam Input off) are not
  seen by Parley; through Steam Input they work like an Xbox controller.

## For pack authors

- [editor/](editor/): the pack editor, a web page that runs offline in the browser: build the conversation as a
  graph, pick NPCs by name, add voices, check, play it, and export the finished mod. Also downloadable as one file,
  `Parley Pack Editor.html` (`Parley-Editor-<version>.zip`, next to the main download).
- [docs/MODDING.md](docs/MODDING.md): making and publishing a pack, step by step.
- [docs/PACK_FORMAT.md](docs/PACK_FORMAT.md): the complete `dialogue.json` reference.
- [docs/PROTOCOL.md](docs/PROTOCOL.md): how Parley.asi and the engine talk (for contributors).
- `tests/engine/`: the engine's tests outside the game (`lua tests/engine/test_engine.lua`, Lua 5.4 or later).

## Building from source

Everything in the release is built from this repository; nothing else is downloaded or embedded.

- **Parley.asi** (`asi/`, C++17, Windows API + Direct2D/DirectWrite only, no third-party libraries): release builds
  use Microsoft Visual C++. Install Visual Studio 2022 or later, or the free
  [Build Tools for Visual Studio](https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022)
  with "Desktop development with C++", then run `asi\build_msvc.bat`. Output: `asi\build\Parley.asi` (static C
  runtime, so no Visual C++ Redistributable is needed; Control Flow Guard, ASLR and DEP on).
  GCC works too: in an [MSYS2](https://www.msys2.org/) UCRT64 shell with `mingw-w64-ucrt-x86_64-gcc`, run
  `bash asi/build.sh`.
- **The engine** (`bsx/parley/main.lua`) is plain Lua run by BSX; no build step.
- **The editor's NPC list** (`editor/npcs.js`): `python tools/npc_list.py` (reads the game's own archives).
- **Parley - Base** data mod: `python tools/build_base.py --game "<Crimson Desert folder>" --out "dist/Parley - Base"`
  (Python 3.12+, standard library only; reads the game's own archives).
- **Release archives**: `python tools/package_release.py` (after the two steps above and the example's data mod in
  `dist/Parley - Monk`, which `tools/make_pack_mod.ps1 -Pack packs/example_monk -Out dist` writes). It refuses an
  ASI that is not the MSVC build of this version.

What Parley.asi does at the system level, for reviewers:

- It only runs inside `CrimsonDesert.exe` (it returns at once in any other program the ASI loader starts).
- It draws its window with Direct2D: a click-through layered window owned by the game window.
- It reads keys and mouse inside the game's own window procedure (a window subclass: `SetWindowLongPtrW`,
  `GetRawInputData`), to keep the dialogue keys from reaching the game. There are no system-wide hooks: nothing
  outside the game is ever seen or touched.
- It points the game's `XInputGetState` import at its own function (`VirtualProtect` and one pointer in the
  executable's import table; no game code is rewritten), so the controller does not move the character while the
  dialogue is open.
- It asks CDAL (`cdal.dll`, through `GetProcAddress`) where the game functions it uses are. Where CDAL confirms them,
  or on the game build Parley was made for, it reads the game's memory directly (each page checked with
  `VirtualQuery` first) and swaps one pointer in a game vtable (`VirtualProtect`; no game code is rewritten) to see
  the "Talk" interaction and to ask NPCs for native lines and gestures. It calls the game's own Wwise exports
  (`GetProcAddress` on `CrimsonDesert.exe`) to mute the lip-sync carrier lines.
- It plays pack voice files with `PlaySound`. When a pack author presses the `InspectKey` (off by default) it puts
  the aimed NPC's name on the clipboard.
- It writes only in `bin64\Parley` (including each pack's `report.txt`) and `bin64\BSX\scripts\parley\data`. It starts no processes and makes no network
  connections.

## Credits

- Parley by Mikael0.
- The game-archive reader used to build Parley - Base (`tools/game_archive.py`) is derived from
  [Crimson Desert Mod Workbench](https://github.com/Ratty123/CDMW-Full) by Ratrider (MIT). See
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Thanks to the authors of CDAL, BSX and DMM, which Parley runs on.
