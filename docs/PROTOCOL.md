# How Parley.asi and the engine talk

For contributors. Parley has two halves:

- **Parley.asi** (`asi/`, C++): the dialogue window and Parley's prompt (Direct2D, a layered window owned by the game
  window), keyboard and mouse capture, voice playback, and the features that call into the game (send-queue observer
  for the Talk option, native lines, AI events, lip-movement carriers through the game's Wwise exports).
- **The engine** (`bsx/parley/main.lua` and its modules in `bsx/parley/lib/`: data tables, the pack check, the API;
  BSX reads at most 64 KiB per file and refuses pattern calls on more than 4 KiB): packs, conversation logic,
  conditions and variables, the world queries (which NPC is near or targeted).

A BSX script can only read and write its own `data\` folder, so the two talk through small files in
`bin64\BSX\scripts\parley\data\`. That folder has a 4 MiB quota for all its files: only small command files go
there. Parley.asi's log is `bin64\Parley\Parley.log`; the engine logs to the BSX log with the prefix `parley:`.

## Files

| File | Direction | Format |
|---|---|---|
| `screen.txt` | engine -> ASI | `key=value` lines, see below |
| `choice.txt` (via `choice.txt.tmp`) | ASI -> engine | `id=<screen id>` `option=<1..n; 0 = left with Esc>` |
| `prompt_pos.txt` | engine -> ASI | `x,y,visible` (screen fractions 0..1) where Parley's prompt is pinned |
| `talk_key.txt` | ASI -> engine | the swallowed key letter (or `controller`): a talk key was pressed (`talk_armed`, or the prompt) |
| `interaction.txt` | ASI -> engine | `<interaction key> <target key>` per line, seen in the game's send queue |
| `speak.txt` | engine -> ASI | `actor_hex type param`: a native line |
| `ai_event.txt` | engine -> ASI | `actor_hex hash [delay]`: an AI event (gesture, stance) |
| `voice.txt` | engine -> ASI | line 1 `actor_hex types volume [x y z]`, line 2 `<pack>/<file>` |
| `reload.txt` | ASI -> engine | the pack mirror changed: reload packs |
| `asi_status.txt` | ASI -> engine | `version=`, `game_build=`, `native=1/0` (any game feature on), `speech=`, `events=`, `prompt_key=`, `language=`, `voice_language=`, `debug_open_vk=`, `debug_inspect_vk=` (0 = off); deleted at start, written once the game addresses are resolved |
| `packs\<pack>\dialogue.json` + `mirror.txt` | ASI -> engine | compact copy of `bin64\Parley\packs\<pack>\dialogue.json` |
| `packs\<pack>\voices.txt` | ASI -> engine | voice files of the pack the ASI cannot play: `missing <file>` / `bad <file>: <why>` (absent if none) |
| `packs\<pack>\report.txt` | engine -> ASI | the pack report; the ASI copies it to `bin64\Parley\packs\<pack>\report.txt` |
| `notice.txt` | engine -> ASI | a message for pack authors (line 1), shown at the top of the screen for 4 s; a `copy=<text>` line also puts that text on the clipboard |
| `open.txt`, `gesture.txt` | author -> engine | test triggers |
| `inspect.txt` -> `inspected.txt` | author <-> engine | inspect mode: names of targeted NPCs |
| `test_mode.txt` -> `state.json` | tests <-> engine | engine state for automated tests |

`screen.txt` keys: `id`, `open` (0/1), `name`, `text` (the NPC's line; may be empty), `option` (repeated, in order),
`title` (lines separated by `|`), `prompt` (`Key|Action` while closed; the ASI always draws its own PromptTalk key
and uses only the action), `prompt_name`, `talk_armed` (0/1: a pack NPC with the Talk option is in range, so the ASI
swallows the CtrlMenuTalk/QuickTalk keys and writes `talk_key.txt`), `page` (`<page>/<pages>`, only on a node with
pages; on a page before the last the only option is the continue text, and any answer but 0 shows the next page;
the ASI may ignore it).

## Game addresses

Parley.asi resolves the game addresses it needs once the main game window exists (`asi/game_addresses.h`): through
`cdal.dll` (CDAL's own id 336 for `ClientRequest::Framework`, and Parley's site pack `bin64\CDAL\packs\parley\`,
made from `asi\cdal_pack\pack.json`), or, without them, the addresses known for game build 1.0.0.3850 on that build.
Three features are switched separately: `speech` (native lines and lip-movement carriers), `events` (AI events) and the
send-queue observer (the Talk option chosen with the mouse or a controller; it needs the queue's push function
verified, since its code pins down the offsets the observer reads). A feature that is off still reads and deletes
its files (`speak.txt`, `ai_event.txt`), so the engine never waits on them, and voice files play without carriers.
The engine stops writing those two files when it sees `native=0`.

## Controllers

Parley.asi points the game's `XInputGetState` import at its own function. While the dialogue is open it turns the
controller into dialogue keys (`WM_PARLEY_KEY`) and, while a button, trigger or stick is in use, hands the game a
neutral state; an idle controller passes through untouched, so the game keeps its keyboard or controller icons as
they were. Buttons pressed during the dialogue stay hidden from the game until released. In test mode the state of controller 0 comes from
`data\test_pad.txt` (`<buttons hex> <left stick y>`).

## For other mods: is the dialogue open?

Parley's window (class `ParleyDialogueWindow`, owned by the game window) carries the window property `ParleyState`
= `0x100 | mode`: mode 0 = nothing shown, 1 = the dialogue, 2 = Parley's own prompt. A mod that draws over the game
(Classic Dialogue UI hides its interaction prompts during the dialogue) can read it with `GetPropW`; Parley 0.6 and
older have no property, and their window is visible only while it shows something.

## Talk option

The data mod "Parley - Base" adds interaction **1950001** (a clone of CheekKiss 1000370 named with the game's own
"Talk" string); each pack's data mod appends it to its NPCs. Choosing it sends an InteractionPreemptionStep packet
(0xA51: `[u32 who][u32 target][u32 interaction key]`) that the send-queue observer turns into `interaction.txt`.
The item's key is swallowed on release (the native item fires on release), so the native action never runs.

## Lip movement

`voice.txt` makes the ASI play the WAV and request carriers (native lines of the types in `types`, "auto" = Hello,
repeated) on the NPC's AI component while the NPC's Wwise game object is muted: output bus volume 0, and
the aux sends (room reverb) cleared on every tick while active. Carriers are chained until the WAV ends; one the NPC
has not started within 500 ms was refused and is asked again. "Parley - Base" makes sure every carrier line has
a face animation and an empty subtitle (see `tools/build_base.py`).
