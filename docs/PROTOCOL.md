# How Parley.asi and the engine talk

For contributors. Parley has two halves:

- **Parley.asi** (`asi/`, C++): the dialogue window and Parley's prompt (Direct2D, a layered window owned by the game
  window), keyboard and mouse capture, voice playback, and the features that call into the game (send-queue observer
  for the Talk option, native lines, AI events, lip-movement carriers through the game's Wwise exports).
- **The engine** (`bsx/parley/main.lua`, BSX script): packs, conversation logic, conditions and variables, the
  world queries (which NPC is near or targeted).

A BSX script can only read and write its own `data\` folder, so the two talk through small files in
`bin64\BSX\scripts\parley\data\`. That folder has a 4 MiB quota for all its files: only small command files go
there. Parley.asi's log is `bin64\Parley\Parley.log`; the engine logs to the BSX log with the prefix `parley:`.

## Files

| File | Direction | Format |
|---|---|---|
| `screen.txt` | engine -> ASI | `key=value` lines, see below |
| `choice.txt` (via `choice.tmp`) | ASI -> engine | `id=<screen id>` `option=<1..n; 0 = left with Esc>` |
| `prompt_pos.txt` | engine -> ASI | `x,y,visible` (screen fractions 0..1) where Parley's prompt is pinned |
| `talk_key.txt` | ASI -> engine | the swallowed key letter: a talk key was pressed (`talk_armed`, or the prompt) |
| `interaction.txt` | ASI -> engine | `<interaction key> <target key>` per line, seen in the game's send queue |
| `speak.txt` | engine -> ASI | `actor_hex type param`: a native line |
| `ai_event.txt` | engine -> ASI | `actor_hex hash [delay]`: an AI event (gesture, stance) |
| `voice.txt` | engine -> ASI | line 1 `actor_hex types volume [x y z]`, line 2 `<pack>/<file>` |
| `reload.txt` | ASI -> engine | the pack mirror changed: reload packs |
| `asi_status.txt` | ASI -> engine | `version=`, `game_build=`, `native=1/0`, `prompt_key=` (written at start) |
| `packs\<pack>\dialogue.json` + `mirror.txt` | ASI -> engine | compact copy of `bin64\Parley\packs\<pack>\dialogue.json` |
| `open.txt`, `gesture.txt` | author -> engine | test triggers |
| `inspect.txt` -> `inspected.txt` | author <-> engine | inspect mode: names of targeted NPCs |
| `test_mode.txt` -> `state.json` | tests <-> engine | engine state for automated tests |

`screen.txt` keys: `id`, `open` (0/1), `name`, `text` (the NPC's line; may be empty), `option` (repeated, in order),
`title` (lines separated by `|`), `prompt` (`Key|Action` while closed; the ASI always draws its own PromptTalk key
and uses only the action), `prompt_name`, `talk_armed` (0/1: a pack NPC with the Talk option is in range, so the ASI
swallows the CtrlMenuTalk/QuickTalk keys and writes `talk_key.txt`).

## Game build

Parley.asi reads the game executable's version. On any build other than **1.0.0.3850** it installs nothing that
depends on game addresses (send-queue observer, native lines, AI events, carriers), writes `native=0`, still reads
and deletes `speak.txt`/`ai_event.txt` (so the engine never waits on them), and plays voice files without carriers.
The engine stops writing those two files when it sees `native=0`.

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
