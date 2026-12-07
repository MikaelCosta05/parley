# Changelog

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
