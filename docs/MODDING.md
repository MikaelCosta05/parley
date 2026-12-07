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

The data mod gives your NPCs the **Talk** option in the Ctrl menu and in the quick prompt. It is two small text
files and needs no tool: copy the example's.

1. Copy `<game>\mods\Parley - Monk` to `<game>\mods\Parley - Blacksmith` (use your pack's name).
2. In its `modinfo.json`, change `title`, `name`, `author`, `version` and `description`.
3. In its `Parley.field.json`, change the same fields inside `"modinfo"`, then the NPC names: every NPC of your
   `npcs` list needs the two lines the monks have, one for `interaction_info_list` and one for
   `interaction_info_list_with_recursive_child`. Keep `"new": 1950001` (the Talk option from Parley - Base).

   ```json
   { "entry": "NHM_Citizen_3055", "op": "list_append", "field": "interaction_info_list", "new": 1950001 },
   { "entry": "NHM_Citizen_3055", "op": "list_append", "field": "interaction_info_list_with_recursive_child", "new": 1950001 }
   ```

4. Enable it in DMM, mount, and restart the game. Remove `"ctrl_menu": false` if you set it in step 3. Update the
   list whenever you change `npcs`.

Prefer to generate them? See [Appendix: make the data mod with PowerShell](#appendix-make-the-data-mod-with-powershell).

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

## Appendix: make the data mod with PowerShell

Optional: instead of editing the example's files by hand, this function writes both from your `dialogue.json`. It
only reads that file and writes the two JSON files into a new folder; it reads nothing from the game.

1. Open **PowerShell** (Start menu, type "PowerShell").
2. Copy the whole block below, paste it into the window and press Enter. This only defines the function.
3. Run it with your pack folder, for example:
   `New-ParleyPackMod -Pack "C:\...\bin64\Parley\packs\blacksmith" -Author "YourName"`
4. It writes `blacksmith\dmm\Parley - <Display name>\`: copy that folder into `<game>\mods\` and enable it in DMM.

```powershell
function New-ParleyPackMod {
    param(
        [Parameter(Mandatory = $true)][string]$Pack,   # folder with your dialogue.json
        [string]$Out = "",                             # where to write the mod (default: <pack>\dmm)
        [string]$Author = "",
        [string]$Version = "1.0.0",
        [string]$Description = ""
    )
    $TalkKey = 1950001   # the Talk option created by "Parley - Base"
    $packDir = (Resolve-Path $Pack).Path
    $json = Join-Path $packDir 'dialogue.json'
    if (-not (Test-Path $json)) { Write-Error "No dialogue.json in $packDir"; return }
    $d = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
    $display = if ($d.display_name) { [string]$d.display_name } else { Split-Path $packDir -Leaf }
    if (-not $d.npcs) { Write-Error "dialogue.json has no npcs"; return }
    $intents = @()
    foreach ($npc in @($d.npcs)) {
        foreach ($field in 'interaction_info_list', 'interaction_info_list_with_recursive_child') {
            $intents += [ordered]@{ entry = [string]$npc; op = 'list_append'; field = $field; new = $TalkKey }
        }
    }
    $modName = "Parley - $display"
    if (-not $Out) { $Out = Join-Path $packDir 'dmm' }
    $root = Join-Path $Out $modName
    New-Item -ItemType Directory -Force $root | Out-Null
    if (-not $Description) { $Description = "Parley dialogue pack: talk to $display. Requires Parley." }
    $info = [ordered]@{ title = $modName; name = $modName; version = $Version; author = $Author
        description = $Description; game_version = '2.06.01'; game_build = '1.0.0.3850'
        requires = @('Parley - Base'); requires_dlc = $false }
    $field = [ordered]@{ modinfo = $info; format = 3; format_minor = 1
        targets = @([ordered]@{ file = 'characterinfo.pabgb'; intents = $intents }) }
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $root 'modinfo.json'), ($info | ConvertTo-Json -Depth 5), $utf8)
    [IO.File]::WriteAllText((Join-Path $root 'Parley.field.json'), ($field | ConvertTo-Json -Depth 8), $utf8)
    Write-Host "Made $root. Copy it into <game>\mods and enable it in DMM."
}
```