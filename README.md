# Parley — NPC Dialogue Framework for Crimson Desert

Skyrim-style conversations for Crimson Desert NPCs: a dialogue window with branching choices, custom voice lines with
lip movement, gestures, per-save memory and conditions. Parley is a framework: the conversations come from
**dialogue packs**, plain JSON files anyone can write.

Author: **Mikael0** · Version **0.5.2** · Game build **1.0.0.3850** (2.06.01)

## Features

- Dialogue window in the game's own style: the NPC's line at the bottom, your answers on the right.
- Opens from a **Talk** option in the NPC's Ctrl menu and in the game's quick prompt, like a native interaction.
- Custom voice files (WAV) with **lip movement** borrowed from the game's own face animations.
- The game's own recorded lines and gestures (wave, thank, point...) can be used too, and the NPC stops and faces the
  conversation while it is open.
- Branching dialogue with conditions, actions and variables saved per save game; greetings that vary with the time of
  day and with how long ago you last talked.
- Packs reload live while the game runs: edit, save, talk again.
- Mouse and keyboard; the camera stays still while the window is open.
- Events on the BSX bus, so other scripts can react to the player's choices.

## Requirements

Tested with these versions:

| Requirement | Version | Where |
|---|---|---|
| Crimson Desert | build **1.0.0.3850** (2.06.01); tested with the DLC installed | see *Game updates* below |
| Ultimate ASI Loader | 10.0.2 (`winmm.dll` in `bin64`) | https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases |
| CDAL + BSX | CDAL 0.8.0 with BSX 0.4.0 (`CDAL-BSX-v0.8.0.zip`), in `bin64` | https://github.com/cdal-dev/CDAL/releases |
| Definitive Mod Manager (DMM) | 5.5.0 | Nexus Mods |

BSX's default settings are enough (no changes to `BSX.Lua.dll.ini`, no script approval: the Parley engine runs in
BSX's safe tier).

## Installation

1. Extract the main archive (`Parley-0.5.2.zip`) into the game folder (the one with `bin64`). It installs:
   - `bin64\Parley.asi`
   - `bin64\BSX\scripts\parley\` (the engine)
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
  confirm, **Esc** or right click to leave. The conversation closes if you walk more than 10 m away.

## Configuration

`bin64\Parley\Parley.ini`:

| Key | Default | |
|---|---|---|
| `[Keys] CtrlMenuTalk` | `G` | key the game gives the Talk option in the Ctrl menu |
| `[Keys] QuickTalk` | `T` | key of the Talk option in the quick prompt |
| `[Keys] PromptTalk` | `F` | key of Parley's own prompt (empty = no prompt) |
| `[Audio] VoiceVolume` | `1.0` | volume of all pack voice files |
| `[Debug] Log` | `1` | write `bin64\Parley\Parley.log` |

## Game updates

Some features call into the game itself (the Talk option, lip movement, native lines, gestures). Those are tied to
the game build. On any other build Parley turns them off by itself and logs a warning: the dialogue window, Parley's
own prompt and voice files keep working, and the rest comes back when Parley is updated for the new build.

## Known limitations

- **Parley - Base** (except "Talk only") removes the subtitle of the game's short passing "hello" lines (the voice
  still plays): those lines are used to move the NPC's lips while a pack voice plays.
- Lip movement is approximate (it does not follow syllables).
- Pick the Parley - Base variant of your voice language: with another one, many NPCs do not move their lips.
- Only humanoid bodies with face animations move their lips.

## For pack authors

- [docs/MODDING.md](docs/MODDING.md): making and publishing a pack, step by step.
- [docs/PACK_FORMAT.md](docs/PACK_FORMAT.md): the complete `dialogue.json` reference.
- [docs/PROTOCOL.md](docs/PROTOCOL.md): how Parley.asi and the engine talk (for contributors).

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
- On the game build it was made for only, it reads the game's memory directly (each page checked with
  `VirtualQuery` first) and swaps one pointer in a game vtable (`VirtualProtect`; no game code is rewritten) to see
  the "Talk" interaction and to ask NPCs for native lines and gestures. It calls the game's own Wwise exports
  (`GetProcAddress` on `CrimsonDesert.exe`) to mute the lip-sync carrier lines.
- It plays pack voice files with `PlaySound`.
- It writes only in `bin64\Parley` and `bin64\BSX\scripts\parley\data`. It starts no processes and makes no network
  connections.

## Credits

- Parley by Mikael0.
- The game-archive reader used to build Parley - Base (`tools/game_archive.py`) is derived from
  [Crimson Desert Mod Workbench](https://github.com/Ratty123/CDMW-Full) by Ratrider (MIT). See
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Thanks to the authors of CDAL, BSX and DMM, which Parley runs on.
