# Making a Parley dialogue pack

This guide takes you from nothing to a published pack. The full field reference is in
[PACK_FORMAT.md](PACK_FORMAT.md). You need Parley installed and working in your game.

## 1. Pick the NPCs and find their names

A pack lists the NPCs it talks for by their internal character name (for example `NHM_Citizen_3055`).

1. Create an empty file `inspect.txt` in `<game>\bin64\BSX\scripts\parley\data\`.
2. In game, aim at the NPC (or just stand close, facing it). Parley writes its name to `inspected.txt` in the same
   folder (and to the BSX log).
3. Copy the name, then delete `inspect.txt`.

Generic NPCs share a character name with every other copy of themselves (all "citizens" of one kind): a pack for one
of them talks for all of them. Unique NPCs have their own name.

## 2. Write `dialogue.json`

Create `<game>\bin64\Parley\packs\<my_pack>\dialogue.json` (UTF-8). The folder name is the pack's id: ASCII letters,
digits, `_`, `-`.

```json
{
  "format": 1,
  "display_name": "Blacksmith",
  "npcs": ["NHM_Citizen_3055"],
  "nodes": {
    "start": {
      "text": "Need something forged?",
      "gesture": "wave",
      "options": [
        { "text": "What do you sell?", "goto": "wares" },
        { "text": "Not today.", "end": true }
      ]
    },
    "wares": {
      "text": "Swords, axes and horseshoes. The good steel costs extra.",
      "options": [ { "text": "Goodbye.", "end": true } ]
    }
  }
}
```

Every node has the NPC's `text` and the player's `options`. Options jump to another node (`goto`) or end the
conversation (`end`). Add conditions (`if`), actions (`do`), greetings that vary (`variants`), voice files (`voice`),
gestures and more as you need them: see [PACK_FORMAT.md](PACK_FORMAT.md).

## 3. Test it live

With the game running, Parley re-reads your pack every few seconds after you save it.

- Set `"ctrl_menu": false` while you have no data mod yet: the conversation then opens with Parley's own prompt
  (**F**) when you aim at the NPC.
- Or create an empty `open.txt` in `bin64\BSX\scripts\parley\data\` to open the conversation with the nearest pack
  NPC.
- Problems show in the BSX log (lines starting with `parley:`) and in `bin64\Parley\Parley.log`.

## 4. Add voices (optional)

- Record or generate one WAV per line: **PCM, 16-bit**, mono, 44.1 kHz recommended. Put them in the pack folder
  (for example `voice\start.wav`) and reference them with `"voice": "voice/start.wav"`.
- While a voice plays, the NPC moves her lips (approximately) thanks to Parley - Base.
- Make sure you have the rights to the voice you publish.

## 5. Make the pack's data mod

The data mod gives your NPCs the **Talk** option in the Ctrl menu and in the quick prompt. It reads nothing from the
game; it only lists your NPCs. In a PowerShell window:

```powershell
powershell -ExecutionPolicy Bypass -File make_pack_mod.ps1 -Pack "<game>\bin64\Parley\packs\my_pack" -Author "YourName"
```

It writes `my_pack\dmm\Parley - <Display name>\`. Copy that folder into `<game>\mods\`, enable it in DMM, mount,
and restart the game. Remove `"ctrl_menu": false` if you set it in step 3. Make the mod again whenever you change
`npcs`.

## 6. Publish

Zip it with the game folder layout, so players can extract it straight into the game folder:

```
bin64\Parley\packs\my_pack\dialogue.json
bin64\Parley\packs\my_pack\voice\*.wav
mods\Parley - Blacksmith\...            (from step 5)
```

On the mod page, list the requirements: **Parley** (with Parley - Base), CDAL, BSX, DMM, and the game build your
pack was tested on.

## Two packs, one NPC

If two packs list the same NPC, only one of them talks for that NPC; the BSX log names both and says which one is
used.
Their data mods both add the same Talk option, which is harmless.
