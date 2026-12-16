# Parley pack format

A **pack** gives one or more NPCs a conversation: what they say, the answers the player can pick, and what happens
next. It is a folder with a `dialogue.json` file and, if you want, voice files (`.wav`). No programming is needed.

- [Installing a pack](#installing-a-pack)
- [A minimal example](#a-minimal-example)
- [Field reference](#field-reference): [pack](#pack-top-level), [node](#node), [option](#option), [variant](#variant)
- [How a conversation flows](#how-a-conversation-flows)
- [Several packs on one NPC: topics](#several-packs-on-one-npc-topics)
- [Languages](#languages)
- [Variants and automatic variables](#variants-and-automatic-variables)
- [Voice files and mouth movement](#voice-files-and-mouth-movement)
- [Native lines](#native-lines)
- [Gestures and stance](#gestures-and-stance)
- [Conditions, actions and per-save variables](#conditions-actions-and-per-save-variables)
- [Loose lines](#loose-lines)
- [For BSX scripts: events and the API](#for-bsx-scripts-events-and-the-api)
- [How a conversation opens and closes](#how-a-conversation-opens-and-closes)
- [Testing a pack](#testing-a-pack) and [the pack report](#the-pack-report)
- [Appendix A: dialogue types](#appendix-a-dialogue-types)
- [Appendix B: AI events](#appendix-b-ai-events)

## Installing a pack

Packs live in the game's `bin64` folder:

```
<game>\bin64\Parley\packs\
    my_pack\
        dialogue.json
        voice\hello.wav
        voice\goodbye.wav
```

- The folder name is the pack's id. It shows up in save variables (`parley.<pack>.<var>`), in the bus events and in
  the logs. Use only ASCII letters and digits, space, `_`, `-` and `.` (up to 80 characters).
- Save `dialogue.json` as UTF-8. Text values can use any characters; line breaks inside a text become spaces.
- `Parley.asi` copies each pack's `dialogue.json`, compacted, to the engine's folder
  (`bin64\BSX\scripts\parley\data\packs\<pack>\`, marked with a `mirror.txt`) and tells the engine to reload. It
  checks every 3 seconds while the game runs, so you can edit `dialogue.json`, save it, and the next conversation
  already uses the new version. Always edit the file in `bin64\Parley\packs`, never the copy. Deleting a pack folder
  removes its copy too.
- Voice files stay in `bin64\Parley\packs\<pack>\` and `Parley.asi` plays them. (The BSX data folder has a 4 MiB
  quota for all its files, so nothing big goes there.)

Limits:

- The compacted `dialogue.json` must be at most **64 KiB** (BSX reads at most that much at once). Compacting only
  removes the spaces and line breaks outside the texts; `Parley.log` warns when a pack is too big.
- Voice files must be **WAV PCM**. `volume` only applies to 16-bit WAV files.

**The pack's data mod.** The "Talk" item in the NPC's menus comes from a tiny data mod, **"Parley - <Pack>"**, that
the pack author makes by copying the example's (`mods\Parley - Monk`; two JSON files, see `MODDING.md`) and ships
with the pack. It requires **"Parley - Base"**, which ships with Parley and also provides the mouth movement for every voice
in the game. Make it again whenever you change `npcs`. A pack also works without its data mod: set
`"ctrl_menu": false` so the conversation opens through Parley's own prompt.

## A minimal example

```json
{
  "format": 1,
  "display_name": "Blacksmith",
  "npcs": ["NHM_Citizen_3055"],
  "nodes": {
    "start": {
      "text": "Need something?",
      "options": [
        { "text": "What do you sell?", "goto": "shop" },
        { "text": "Nothing, thanks.", "end": true }
      ]
    },
    "shop": {
      "text": "Swords, axes and horseshoes.",
      "options": [ { "text": "Goodbye.", "end": true } ]
    }
  }
}
```

The conversation starts at the node called `start`. Each option either goes to another node (`goto`) or ends the
conversation (`end`).

A fuller example, with a voice file, a gesture, a condition and an action:

```json
{
  "format": 1,
  "display_name": "Mira",
  "title": "Hernand|The Old Mill",
  "npcs": ["NHW_Citizen_1234"],
  "nodes": {
    "start": {
      "text": "Back again? The bread is still warm.",
      "voice": "voice/start.wav",
      "gesture": "wave",
      "options": [
        { "text": "I found your ring.", "if": "has_ring", "do": ["ring_returned=1", "trust+=2"], "goto": "ring" },
        { "text": "How is the mill?", "goto": "mill" },
        { "text": "See you later.", "end": true }
      ]
    },
    "ring": {
      "text": "My ring! I thought it was gone forever. Thank you.",
      "voice": "voice/ring.wav",
      "gesture": "thank",
      "options": [ { "text": "Glad to help.", "goto": "start" } ]
    },
    "mill": {
      "text": "Slow. Nobody brings grain when it rains like this.",
      "voice": "voice/mill.wav",
      "options": [ { "text": "Back to what I wanted to ask.", "goto": "start" } ]
    }
  }
}
```

## Field reference

### Pack (top level)

| Field | Default | What it does |
|---|---|---|
| `format` | `1` | Format version. Always `1` for now. |
| `npcs` | required | Internal names of the NPCs that use this pack: the `string_key` of the game's `characterinfo` table, for example `"NHW_Beggar_3773"`. Several packs can list the same NPC: see [Several packs on one NPC](#several-packs-on-one-npc-topics). |
| `display_name` | see text | Name shown in the dialogue window and in Parley's prompt. Without it, the window shows the pack folder name and the prompt shows the NPC's internal name. May be a [language table](#languages). |
| `title` | none | Small lines shown above the name (region and place), separated by `\|` or as a list: `"Hernand\|The Old Mill"` or `["Hernand", "The Old Mill"]`. May be a [language table](#languages). |
| `nodes` | required | The nodes (what the NPC says), by name. See [Node](#node). An add-on pack may have only the nodes its topics lead to. |
| `entry` | start at `start` | Rules to pick the first node: a list of `{ "if": condition, "goto": node }`. The first rule whose `if` passes wins; if none passes, the conversation starts at `start`. With several packs on one NPC, the rules of all of them are tried (see [topics](#several-packs-on-one-npc-topics)). |
| `topics` | none | Options this pack adds to the NPC's hub (the main menu of the conversation), also when another pack owns the conversation. See [Several packs on one NPC](#several-packs-on-one-npc-topics). |
| `priority` | `0` | Which pack owns an NPC's conversation when several packs with a `start` node list it (the higher wins), and the order of topics and `entry` rules. |
| `ctrl_menu` | `true` | The NPC has the "Talk" item from the pack's data mod (Ctrl menu and the game's quick prompt). `false` makes Parley ignore the item for these NPCs; use it when the NPCs do not get the item. See [How a conversation opens](#how-a-conversation-opens-and-closes). |
| `prompt` | see text | Parley's own on-screen prompt, shown when the player targets the NPC, or faces it (within 50°), within 4 m. `false` turns it off; a text sets the action shown (`"Talk"`, `"Ask about work"`). The key shown is always the player's `PromptTalk` key from `Parley.ini`; the form `"F\|Talk"` is accepted, and the part before `\|` is replaced by that key. Default: off when the NPC has the "Talk" item (`ctrl_menu` is not `false`), "Talk" in the game's language otherwise. The action text may be a [language table](#languages). |
| `exit_text` | "Goodbye." in the game's language | Text of the exit option Parley adds when none of a node's options pass their conditions. May be a [language table](#languages). |
| `continue_text` | "(Continue)" in the game's language | Text of the single option on every [page](#pages-long-lines) of a node but the last. May be a [language table](#languages). |
| `stance` | `"talk"` | Gesture sent when the conversation opens. With `"talk"` the NPC stops and keeps talking (feet, head, arms) until the conversation closes, when Parley sends `"stop"` and she returns to her routine. Any gesture or AI event name is accepted; `false` turns it off. See [Gestures and stance](#gestures-and-stance). |
| `volume` | `1` | Volume of the voice files, `0` to `1` or more (16-bit WAV only). A node's `volume` overrides it. |
| `mouth` | `"auto"` | Mouth movement for the voice files: `"auto"`, a list of dialogue types, or `false`. See [Voice files and mouth movement](#voice-files-and-mouth-movement). `false` here turns the mouth off for the whole pack. |
| `on_approach` | none | A [loose line](#loose-lines) said when the player comes within 8 m. |
| `after_combat` | none | A [loose line](#loose-lines) said when a fight ends with the NPC within 8 m. |

### Node

A node is one thing the NPC says, plus the answers the player can pick.

| Field | What it does |
|---|---|
| `text` | What the NPC says, shown as the line in the dialogue window. May be empty, or a [language table](#languages). A list of texts shows them one after another as [pages](#pages-long-lines). |
| `voice` | A voice file, relative to the pack folder (`"voice/hello.wav"`), played when the node is shown. The NPC's mouth moves with it. With `voice`, `native_line` is ignored. May be a [language table](#languages) (picked by the voice language). On a node with pages, a list gives one voice per page. |
| `hub` | `true` marks the node where the [topics](#several-packs-on-one-npc-topics) of all packs appear. Without any `hub` node, the hub is the node the main pack's own `entry` rules (or `start`) open with. |
| `volume` | Volume of this node's voice (overrides the pack's). |
| `mouth` | Mouth movement for this node's voice (overrides the pack's, except that `false` on the pack always wins). `false` = voice without mouth movement. |
| `native_line` | A dialogue type of the game (name or number, [Appendix A](#appendix-a-dialogue-types)): the NPC says one of her own recorded lines of that type, with the game's voice, subtitle and lip sync. See [Native lines](#native-lines). |
| `gesture` | Gesture the NPC makes when the node is shown: `"wave"`, `"thank"`, `"angry"`, `"point"` or a game AI event. See [Gestures and stance](#gestures-and-stance). On a node with pages, a list gives one gesture per page. |
| `do` | Actions run when the node is shown: one action or a list. See [Conditions, actions and per-save variables](#conditions-actions-and-per-save-variables). |
| `variants` | Alternative versions of the node, picked at random. See [Variants](#variants-and-automatic-variables). |
| `options` | The player's answers, in order. Options whose `if` fails are hidden; if none is left, Parley shows a single exit option with `exit_text`. |

### Option

| Field | What it does |
|---|---|
| `text` | The answer shown in the list. May be a [language table](#languages). |
| `if` | Condition for the option to appear. |
| `do` | Actions run when the player picks it. They run before the next node is shown, so that node's conditions already see the new values. |
| `goto` | Node shown next: a node of this pack, `"@hub"` (back to the hub), `"@back"` (back to the previous node) or `"other_pack:node"` (a node of another pack). |
| `end` | `true` ends the conversation. An option without `goto` also ends it. |

`{ "topics": true }` in a hub node's `options` is not an option: it marks where the topics of all packs go in the
list (see [topics](#several-packs-on-one-npc-topics)).

### Variant

A variant is an object inside a node's `variants` list. It has an `if` (optional) and any node fields
(`text`, `voice`, `volume`, `mouth`, `native_line`, `gesture`, `do`, `options`); they replace the node's fields when
that variant is picked.

## How a conversation flows

1. When the conversation opens, Parley sends the `stance` gesture and picks the first node: the first `entry` rule
   whose `if` passes, or `start`.
2. **Going to a node the conversation has not passed through yet** always "speaks" it: Parley picks a variant, runs
   the node's `do`, plays its `voice` (or its `native_line`), sends its `gesture`, and then shows the text and the
   options whose `if` passes. This happens every time, even if the player heard that node in an earlier
   conversation.
3. **Going back to a node that is already on the current path** (the previous node, or any node above it), as with a
   "Never mind" option that returns to `start`, only shows the same text and options again: no voice, no gesture, no
   `do`, and the same variant as before.
4. Picking an option runs its `do`, sends the [`parley.choice`](#for-bsx-scripts-events-and-the-api) event, and then goes to
   its `goto` or ends the conversation.
5. Every new conversation starts with a fresh path.

`"@back"` goes to the previous node on the path (to the hub if there is none) and `"@hub"` to the hub; both are
"going back", so they only show the node again.

## Pages (long lines)

The dialogue window wraps the NPC's line, about 80 characters a line on a 16:9 screen (Chinese, Japanese and Korean
characters count as two). Three lines (about 240 characters) sit in the text area at the bottom; up to five (about
**350 characters**) still show, closer to the edge of the screen; a longer line is cut off, and the pack report
warns about it. For a longer speech, give `text` as a list: Parley shows one page at a time, with a single option,
"(Continue)" (`continue_text` changes it), and the node's real options appear only on the last page.

```json
"legend": {
  "text": [
    "They say the old mill was built on a riverbed that dried up in a single night.",
    "The miller swore the water went underground, and that on quiet nights you can hear it under the stones.",
    "Nobody believed him. Then the wells started to fill with river fish."
  ],
  "voice": ["voice/legend1.wav", "voice/legend2.wav", "voice/legend3.wav"],
  "gesture": ["", "point", ""],
  "options": [ { "text": "River fish? In a well?", "goto": "fish" }, { "text": "I should go.", "end": true } ]
}
```

- `voice` and `gesture` may be lists too, one entry per page (`""` for none on that page). A single `voice` or
  `gesture` belongs to the first page; the voice is not cut when the player moves on.
- The node's `do` actions run once, when its first page is shown. A `native_line` is spoken on the first page only.
- Going back to a node with pages (an option to it from further on the path, `"@back"`, `"@hub"`) shows its last
  page, the one with the options. Esc on any page leaves the conversation.
- With [languages](#languages), give each language its own list (`"text": {"en": [...], "pt-BR": [...]}`; they may
  have different numbers of pages) or make each page a language table (`"text": [{"en": "...", "pt-BR": "..."}, ...]`).
  A list in `voice` follows the same rules, picked by the voice language.
- Variants can have their own pages. The continue option is not an answer: it sends `parley.page`, not
  `parley.choice` (see [events](#for-bsx-scripts-events-and-the-api)).
- Pages need Parley 0.7.0 or later; an older Parley shows a list as unreadable text.

## Several packs on one NPC: topics

Any number of packs can list the same NPC, so different mods can each add their own subjects to her, as in Skyrim.

- **The main pack** of an NPC is the pack that owns her conversation: among the packs that list her and have a `start`
  node, the one with the highest `priority` (ties: the pack folder name that sorts first). Its `display_name`,
  `title`, `stance`, `prompt`, `exit_text` and loose lines are used.
- **An add-on pack** is a pack without a `start` node. It adds `topics` (and, optionally, `entry` rules) to the NPCs it
  lists and holds the nodes its topics lead to. A pack with a `start` node that loses the main role works as an
  add-on too: its `topics` and `entry` rules still count.
- **An NPC with only add-on packs** gets a plain hub: no line, the topics of all her packs, and the exit option. The
  window shows the first `display_name` found among her packs (highest `priority` first).

**Topics** are options, with the same fields (`text`, `if`, `do`, `goto`, `end`), plus an optional `npcs` list that
limits the topic to some of the pack's NPCs. They appear in the **hub**, the main menu of the conversation:

- the main pack's nodes marked `"hub": true` (or, without one, the node the main pack's own `entry` rules or
  `start` open with);
- in the hub's option list, where the `{ "topics": true }` marker is; without the marker, before the first option
  that ends the conversation; without such an option, at the end;
- ordered by pack `priority` (highest first), then pack folder name, then their order in `topics`; topics whose `if`
  fails are hidden.

A topic's `goto` names a node of its own pack. From there the conversation goes on in that pack (its nodes, voices
and variables), and `"@hub"` brings it back to the main menu:

```json
{
  "format": 1,
  "npcs": ["NHW_Unique_Wisdom_Witch_Store"],
  "topics": [
    { "text": "Have you heard about the missing caravan?", "if": "!asked", "do": "asked=1", "goto": "caravan" }
  ],
  "nodes": {
    "caravan": {
      "text": "Only rumours. Ask at the inn in Hernand.",
      "options": [ { "text": "I'll do that.", "goto": "@hub" } ]
    }
  }
}
```

**Entry rules** of all the NPC's packs are tried when the conversation opens: by pack `priority` (highest first; on
the same priority the main pack first, then the others by folder name), each pack's rules in order. The first rule
whose `if` passes picks the first node (a node of that rule's pack). An add-on can so greet the player with a line of
its own while a quest of its own is running. Give an add-on's entry rules an `if`: one without it always wins.

## Languages

Every text the player reads can have versions in several languages: instead of a string, give an object whose keys
are language codes.

```json
"start": {
  "text": { "en": "Need something?", "pt-BR": "Precisa de algo?", "es": "¿Necesitas algo?" },
  "voice": { "en": "voice/en/start.wav", "pt-BR": "voice/pt/start.wav" },
  "options": [ { "text": { "en": "Goodbye.", "pt-BR": "Até logo." }, "end": true } ]
}
```

- This works for `text` (node, variant, option, topic), `display_name`, `title`, `exit_text`, `continue_text` and
  `prompt`, and for `voice`, which follows the game's **voice** language instead of its text language. For
  [pages](#pages-long-lines), a language table may hold a list, and a list may hold language tables.
- Parley picks the code that matches the language exactly (case does not matter); then one with the same base
  language (`pt` for `pt-BR`, and the other way round); then `en`; then the first code in alphabetical order.
- Codes: `en`, `pt-BR`, `pt-PT`, `es`, `es-419`, `fr`, `de`, `it`, `pl`, `ru`, `tr`, `ja`, `ko`, `zh-CN`, `zh-TW`,
  `th`, `ar` (and any other code you like: Parley just compares them).
- Parley learns the game's text language from Steam's setting for the game and the voice language from the game's
  options; players can set both in `Parley.ini` (`[Language]` `Text=` and `Voice=`, `auto` by default).
- Plain strings keep working: a pack in one language needs no change.

## Variants and automatic variables

So that the NPC does not always say the same thing (a greeting, for example), a node can have variants. Each time the
node is spoken, Parley picks one of the variants whose `if` passes, at random, avoiding the one it picked last time
(when there is another). The variant's fields replace the node's; the node's `options` stay unless the variant has
its own. If no variant passes, the node is used as it is.

```json
"start": {
  "text": "Hello.",
  "variants": [
    { "if": "_hours_since>=2", "text": "You're back!", "voice": "voice/back.wav", "gesture": "wave" },
    { "if": ["_hours_since>=2", "_hour>=5", "_hour<12"], "text": "Good morning.", "voice": "voice/morning.wav", "gesture": "wave" },
    { "if": "_hours_since<2", "text": "Again? Go on, I'm listening.", "voice": "voice/again.wav", "gesture": false }
  ],
  "options": [ { "text": "Goodbye.", "end": true } ]
}
```

`"gesture": false` in a variant removes the node's gesture.

**Automatic variables** (read-only, usable in any condition):

| Variable | Value |
|---|---|
| `_hour` | Hour of the day in the game (0 to 23). |
| `_hours_since` | Game hours since the last conversation with this pack's NPCs ended (`99999` if there was none). |
| `_talks` | How many conversations with this pack's NPCs have ended in this save (`0` during the first one). |

## Voice files and mouth movement

A node with `voice` plays that WAV file when it is spoken. The game has no way to lip-sync an arbitrary sound file:
each of its recorded lines comes with its own pre-made face animation. So, while your WAV plays, `Parley.asi` asks
the NPC to say some of her own recorded lines (the *carriers*) with her sound muted: the player hears your WAV and
sees the carriers' face animation. Carriers are chained until the WAV ends; then her sound is restored.

`mouth` chooses the carriers:

- `"auto"` (default): the carriers `Parley.asi` picks (currently Hello, repeated; NPCs refuse Thank while a
  conversation is open).
- a list of [dialogue types](#appendix-a-dialogue-types), by name or number: `["Hello", "Thank"]`, `[0, 4]` or
  `"0,4"`.
- `false`: the voice plays without mouth movement.

What to expect:

- The movement is **approximate**: it does not follow your syllables, and the last carrier can run a little past the
  end of the WAV.
- A carrier only moves the mouth if the recorded line the game picks has a face animation, and only for dialogue
  types that show a subtitle (the game skips the face animation of lines without one). A carrier the NPC refuses is
  asked again after half a second.
- Many game voices have no face animation for their everyday lines. **"Parley - Base"** fixes that for every voice
  in the game: each carrier line without a face animation borrows one from another line of the same body and voice
  language. It also blanks the carriers' subtitle text, so the game's subtitle does not appear over the dialogue
  window. Side effect: the everyday passing "hello" lines show no subtitle anywhere in the game (the voice still
  plays). **Without "Parley - Base" the mouth movement is unreliable.**
- Only bodies that have face animations can move the mouth (adult women and men, plus a few others). NPCs with other
  bodies (dwarves, for example) play the voice without mouth movement.
- Borrowed animations are installed per voice language: "Parley - Base" has one DMM variant per voice language, and
  players pick the one that matches the game's voice language (or "Talk only", without lip movement).
- Mouth movement uses the game features tied to the game build (see [Native lines](#native-lines)). Without them, the
  voice still plays.

Players can scale all pack voices with `VoiceVolume` in `bin64\Parley\Parley.ini`.

## Native lines

A node with `native_line` makes the NPC say one of the game's own recorded lines of that
[dialogue type](#appendix-a-dialogue-types), with the game's voice, subtitle and lip sync:

```json
"start": { "text": "Greetings.", "native_line": "Friendly_Hello", "options": [ ... ] }
```

- The game picks which recorded line of that type fits the NPC's voice. If her voice has no line of that type, she
  says nothing: test each one (see [Testing a pack](#testing-a-pack)). Types worth trying first: `Hello`,
  `Friendly_Hello`, `Thank`, `Light_Thank`, `Glance`, `CheerUp`, `Blame`, `Warning`, `Give`, `Affinity_Max`,
  `Affinity_Mid`, `Affinity_Negative`, `Shop_Sell`.
- The voice and subtitle are the game's, in the player's game languages, and they will not match your `text` word for
  word.
- **No double subtitle:** while a native line is spoken, Parley shows no line of its own in the window (the game
  already shows its subtitle). The node's `text` is shown only when the native line is not spoken: when the player
  goes back to the node, or when the native features are off. Keep `text` close to what the line says.
- With `voice` on the same node, `native_line` is ignored.

Native lines, gestures, mouth movement and the "Talk" item chosen with the mouse or a controller call into the game
itself. `Parley.asi` finds those places through CDAL (which BSX already needs): CDAL's own address database, plus
Parley's site pack in `bin64\CDAL\packs\parley\`. After a game update they come back once Parley's site pack (a data
file, not a new `Parley.asi`) is updated for the new game version; gestures usually keep working even before that. Whatever cannot be placed is turned off and listed in `Parley.log`; the dialogue window, Parley's own
prompt, the Talk keys and voice files always work, and nodes with `native_line` show their `text` instead.

## Gestures and stance

Gestures are the game's own AI events. Parley queues them on the NPC's AI, and her AI decides whether to react, so an
event can work on one NPC and do nothing on another: always test with your NPCs.

| Name | Game event | What the NPC does |
|---|---|---|
| `wave` | `OnSequencer_ActionOnce_Hello` | Waves. |
| `thank` | `OnSequencer_ActionOnce_Thanks` | Joins her hands and bows her head. |
| `angry` | `OnSequencer_ActionOnce_Angry` | Annoyed arm gesture. |
| `point` | `OnSequencer_ActionOnce_Blame` | Points at the player. |
| `talk` | `OnSequencer_TargetTalk` | Stands still and keeps talking until `stop` (the default `stance`). |
| `stop` | `OnSequencer_AiEnd` | Leaves the state above and returns to her routine. |

- `gesture` on a node (or variant) is sent when the node is spoken. `stance` on the pack is sent when the
  conversation opens; if it was sent, `stop` is sent when the conversation closes.
- One-off gestures work during the `talk` stance, and afterwards the NPC goes on talking.
- Any event from [Appendix B](#appendix-b-ai-events) is also accepted, with or without the `On` prefix
  (`"Sequencer_ActionOnce_Hello"`), and so is a numeric event hash. The `OnExtraReaction_*` events do nothing on many
  NPCs.
- Parley sends one event at a time, at least 1 second apart, so the first node's gesture arrives about a second after
  the stance.

## Conditions, actions and per-save variables

Variables are stored **per save** (in the BSX save data) and separately for each pack, as `parley.<pack>.<var>`. A
variable that was never set is `0`. Names use letters, digits, `_` and `.`; spaces inside conditions and actions are
ignored, so text values cannot contain spaces. Names starting with `_` are reserved for Parley.

**Conditions** (`if`): one condition, or a list in which all must pass.

| Condition | Passes when |
|---|---|
| `"met"` | `met` is not `0` (and not empty). |
| `"!met"` | `met` is `0` (or was never set). |
| `"mood=happy"` / `"mood!=happy"` | The value is / is not `happy` (text or number). |
| `"trust>=3"`, `"trust<=3"`, `"trust>3"`, `"trust<3"` | The numeric comparison holds (fails if either side is not a number). |

**Actions** (`do`): one action, or a list run in order.

| Action | Effect |
|---|---|
| `"met=1"`, `"mood=happy"` | Sets the variable to a number or a text. |
| `"trust+=1"`, `"trust-=2"` | Adds to or subtracts from the variable (a missing or non-numeric value counts as `0`). |

To use another pack's variable, write `other_pack:variable`, both in conditions (`"blacksmith:met"`) and in actions
(`"blacksmith:met=1"`).

## Loose lines

`on_approach` and `after_combat` are lines the NPC says outside a conversation. They only play a voice file (with
mouth movement) and run actions: no text, no native line, no gesture.

```json
"on_approach": { "if": "!greeted_today", "voice": "voice/hey.wav", "do": "greeted_today=1" },
"after_combat": { "voice": "voice/phew.wav", "volume": 0.8 }
```

Fields: `if`, `voice`, `volume`, `mouth`, `do`.

- `on_approach` is said when the player comes within 8 m of the NPC, at most once per approach (it can play again
  after the player has gone more than 30 m away). While the player stays near, it is tried again until its `if`
  passes.
- `after_combat` is said when a fight ends with the NPC within 8 m.
- Loose lines are at least 20 seconds apart and never play during a conversation.

## For BSX scripts: events and the API

Other BSX scripts (`lua_api` 4 or later) can follow Parley's conversations through bus events and drive them through
Parley's API, so a quest or companion mod can use Parley as its dialogue system.

**Events** (`bsx.bus.on`):

| Event | Data | When |
|---|---|---|
| `parley.started` | `{pack, npc, node}` | A conversation opened. `pack` is the main pack (`nil` for an NPC with only add-on packs), `node` the first node. |
| `parley.node` | `{pack, main_pack, npc, node}` | A node was shown. `pack` is the node's own pack. |
| `parley.page` | `{pack, main_pack, npc, node, page, pages}` | The player moved to the next [page](#pages-long-lines) of a node (`page` 2 or more of `pages`). The first page comes with `parley.node`. |
| `parley.choice` | `{pack, main_pack, npc, node, option, text, goto}` | Every answer the player picks. `pack` and `node` are the pack and node the answer belongs to, `option` its number in the list (1, 2, ...), `text` its text and `goto` its `goto` field (`nil` if it has none). |
| `parley.end` | `{pack, npc, reason}` | The conversation closed. `pack` is the main pack (`nil` with only add-on packs). `reason`: `"end"` (an option ended it), `"exit"` (the player pressed Esc), `"too_far"` (the player walked away), `"cutscene"` (a cutscene started or the world is loading), `"load"` (a save was loaded or the game went back to the title screen), `"api"` (a script closed it), `"error"` (a `goto` named a node that does not exist). |

`npc` is the NPC's internal name. `goto` is a Lua keyword, so read it as `e["goto"]`:

```lua
bsx.bus.on("parley.choice", function(e)
    if e.pack == "my_pack" and e["goto"] == "ring" then
        bsx.log("the player returned the ring")
    end
end)
```

**API** (`bsx.bus.call(name, data)`, which returns a table with `ok` and, when `ok` is `false`, `reason`):

| Call | Data | What it does |
|---|---|---|
| `parley.api.status` | none | Returns `{ok, version, open, npc, pack, node, node_pack, page, pages}` (`open` is `false` and the rest `nil` with no conversation; `page` and `pages` are 1 for a node without pages). |
| `parley.api.open` | `{npc, node}`, both optional | Opens a conversation with `npc` (internal name; default: the nearest NPC that has a pack) if she is within 10 m and no conversation is open. `node` (`"node"` of her main pack, or `"pack:node"`) replaces the `entry` rules. |
| `parley.api.goto` | `{node}` | Shows `node` (`"node"` of the main pack, `"pack:node"`, `"@hub"` or `"@back"`) in the open conversation. |
| `parley.api.close` | none | Closes the open conversation (reason `"api"`). |
| `parley.api.get` | `{pack, var}` | Returns `{ok, value}`: the pack's per-save variable (`0` if never set). |
| `parley.api.set` | `{pack, var, value}` | Sets the pack's per-save variable to a number or a text (names as in [conditions](#conditions-actions-and-per-save-variables); names starting with `_` are refused). |

```lua
-- A quest script lets the player ask Mira about the caravan once the quest has started.
bsx.bus.call("parley.api.set", {pack = "caravan_quest", var = "stage", value = 2})
```

Save variables belong to Parley's own BSX script: read and change them through the API, not with `bsx.save`.

## How a conversation opens and closes

There are three ways to open a conversation with a pack NPC:

1. **The "Talk" item in the Ctrl menu.** With the pack's data mod, the NPC gets a "Talk" item (with the game's own
   "Talk" text, in every language) in the menu that appears while the player holds Ctrl and targets her.
2. **The game's quick prompt.** Without Ctrl, the game shows the same item as a quick prompt near the NPC
   (`[T] Talk`).
3. **Parley's own prompt**, for NPCs without the item (`"ctrl_menu": false`): the NPC's name and `[F] Talk`, pinned
   to the NPC at chest height when the player targets or faces the NPC within 4 m. Change its text with `prompt`.
   (Pinning needs BSX to read the camera; where it cannot, as on game build 1.0.0.3850, the prompt is drawn at the
   bottom of the screen.)

The keys are set in `bin64\Parley\Parley.ini`:

```ini
[Keys]
CtrlMenuTalk=G   ; key the game gives the "Talk" item in the Ctrl menu
QuickTalk=T      ; key the game gives the item in the quick prompt (no Ctrl)
PromptTalk=F     ; key of Parley's own prompt
```

`CtrlMenuTalk` and `QuickTalk` must match the keys the game shows next to the item; change them only if the game
shows other keys. Within 5 m of an NPC that has the item, Parley takes those keys for itself: the item's own game
action never runs and the conversation opens instead.

Inside the dialogue window:

- **Up/Down** or **W/S** select an answer; **Enter**, **E**, **F** or **Space** confirm; **Esc** leaves.
- Mouse: moving over an answer selects it, left click confirms, the wheel moves the selection and right click leaves.
- Controller (Xbox controllers, and the others Steam Input presents as one): **D-pad** or **left stick** select,
  **A** confirms, **B** leaves. With a controller the conversation opens from the game's own "Talk" item; for NPCs
  without it, set `PromptButton` in `Parley.ini` (`[Gamepad]`) to open Parley's prompt. PlayStation controllers read
  directly by the game (its own DualSense support, with Steam Input off) are not seen by Parley.
- While the window is open, other keys, the mouse and the controller do not reach the game (Alt, Tab, Shift, the
  Windows key, Print Screen and F12 still work).

The conversation closes when the player picks an option that ends it or presses Esc, when the player stays more than
10 m away from the NPC for 2 seconds, when a cutscene starts or the world loads, and when a save is loaded.

## Testing a pack

**Keys for pack authors.** In `bin64\Parley\Parley.ini`, under `[Debug]`, set two keys you do not use in the game
(`F1` to `F12`, a letter or a digit; empty = off, the default):

```ini
[Debug]
OpenKey=F9      ; opens the conversation with the nearest NPC that has a pack (within 10 m)
InspectKey=F10  ; shows the internal name of the NPC you aim at (or face within 6 m) and copies it to the clipboard
```

Both show a short message at the top of the screen. `InspectKey` also says which packs the NPC already has; paste
the name into `npcs`. The settings are read when the game starts.

Two trigger files do the same without keys. Create them in
`bin64\BSX\scripts\parley\data\`; Parley checks for them once a second and deletes them.

- **`open.txt`** (empty): opens the conversation with the nearest pack NPC within 10 m. Useful to check texts,
  voices, variants and native lines.
- **`gesture.txt`** containing a gesture name, an AI event name or a hash (for example `wave` or
  `Sequencer_ActionOnce_Angry`): sends that gesture to the nearest pack NPC, without opening a conversation.

To check a native line type quickly, put it on the `start` node and use `open.txt`.

**Finding an NPC's name for `npcs`.** Create an empty **`inspect.txt`** in the same folder. While it exists, every NPC
you aim at (or, if nothing is targeted, the nearest one you face within 6 m) is written to **`inspected.txt`** there (`character_name`, a tab, and its key; newest last) and to the BSX
log. Copy the name into `npcs`, then delete `inspect.txt`.

### The pack report

Every time the game loads a pack (at start, and a few seconds after you save `dialogue.json`), Parley checks it and
writes **`report.txt`** next to your `dialogue.json` (`bin64\Parley\packs\<pack>\report.txt`). Read it after each
change. It lists:

- **errors**, which keep the pack from loading: invalid JSON, a missing `npcs` or `nodes`;
- **warnings**: a field Parley does not know (usually a typo, with a suggestion), a `goto` or `entry` rule naming a
  node that does not exist, a node no option or rule leads to, a condition or action that cannot be read, an unknown
  gesture or dialogue type, a voice file that is missing or not a playable WAV, a text that is neither a string nor
  a language table, a line too long for the window (split it into [pages](#pages-long-lines)), more voices or
  gestures than pages, a pack too big for the engine, an NPC claimed by two main packs;
- a summary: the NPCs, the nodes, the topics and which packs share each NPC.

The same lines go to the BSX log (they start with `parley:`). `bin64\Parley\Parley.log`, written by `Parley.asi` when
`Log=1` in `Parley.ini`, has the rest: pack copies, voices played, and which game features are on.

## Appendix A: dialogue types

Names and numbers accepted by `native_line` and `mouth` (the game's `aidialogtypeinfo` table). Whether an NPC has a
recorded line for a type depends on her voice.

```
Hello = 0, Hello_Guest = 1, Hello_Affinity = 2, Hello_Married = 3, Thank = 4, Light_Thank = 5, Bump = 6,
Bump_Angry = 7, Dead = 8, Glance = 9, Glance_Weak = 10, CheerUp = 11, CheerUpEND = 12, Blame = 13, BindBack = 14,
Warning = 15, Light_Warning = 16, BattleIng = 17, BattleIng_Graymane = 18, BattleStart = 19,
BattleStart_Graymane = 20, BattleIng_Reoccupation_Win = 21, BattleIng_Reoccupation_Lose = 22, Detect = 23, Give = 24,
Friendly_Hello = 25, Raining = 26, Surprise = 27, SafeZone = 28, SafeZone_Protect = 29, Shop_Sell = 30,
Shop_Sequencer = 31, Beggar = 32, Guard = 33, CatchedCriminal = 34, Reaction_Yes = 35, Reaction_WillDo = 36,
Reaction_Wait = 37, Reaction_Understood = 38, Reaction_ISee = 39, Reaction_No = 40, Reaction_Aware = 41,
Reaction_Warn = 42, Reaction_Sorry = 43, Reaction_Question_Situation = 44, Reaction_Question_Person = 45,
Reaction_Question_Object = 46, Reaction_Prompt = 47, Reaction_Give = 48, Reaction_NoWorries = 49,
Reaction_AreYouOk = 50, Reaction_WhatARelief = 51, Reaction_Soothing = 52, Reaction_MiniGameLeave = 53,
Reaction_MiniGame_rockpapersci = 54, Reaction_MiniGame_etc = 55, Reaction_etc = 56, Reaction_DLC_Ocean = 57,
Reply_Accept = 58, Reply_No = 59, Reply_Wait = 60, Waiting = 61, Reply_following = 62, Dev = 63, Ejecte = 64,
Expel = 65, Reaction_Attack = 66, Reaction_Hit = 67, Reaction_Hit_Down = 68, Reaction_RunFast = 69,
Reaction_Parkour = 70, Reaction_Drowning = 71, Reaction_VacuumCleaner_Catch = 72, Reaction_Umbrella_Stt = 73,
Reaction_Umbrella_Ing = 74, Reaction_Umbrella_End = 75, Reaction_Skateboard_Stt = 76, Reaction_Skateboard_Ing = 77,
Reaction_Skateboard_End = 78, PlayerCall = 79, StopCall = 80, FarCall = 81, PlayerRequest = 82, RaceLosing = 83,
RaceWinning = 84, ActionPoint_Once_Near = 85, ActionPoint_Loop = 86, MiniGame_Start = 87, MiniGame_Idle = 88,
MiniGame_Win = 89, MiniGame_Lose = 90, MiniGame_NoEntry = 91, MiniGame_Win_Congrats = 92, MiniGame_Horse_Race = 93,
MiniGame_Seotda_Idle = 94, MiniGame_Seotda_Shuffle = 95, MiniGame_Seotda_Win = 96, MiniGame_Seotda_Fake_Catch = 97,
MiniGame_Seotda_Fake_Catch_Success = 98, MiniGame_Seotda_Fake_Catch_Fail = 99, Management_Waiting = 100,
Management_Contentment = 101, Management_Dissatisfaction = 102, Management_Waiting_Pub = 103,
Management_Contentment_Pub = 104, Management_Dissatisfaction_Pub = 105, Management_Worker_Waiting = 106,
Management_Worker_CheerUp = 107, Management_Worker_Contentment = 108, Management_Worker_Hello = 109,
Management_Worker_Flattery = 110, Social_ToiletGoing = 111, Social_ToiletIn = 112, Social_Mirth = 113,
Social_Hungry = 114, Social_Stuffed = 115, Social_Thirst = 116, Social_Quench = 117, Social_Sleepiness = 118,
Social_Alertness = 119, VoyageDeparture = 120, VoyageArrival = 121, VoyageIng = 122, VoyageTyphoon = 123,
VoyageSighting = 124, VoyageFishing = 125, VoyageDeparture_Player = 126, VoyageArrival_Player = 127,
VoyageIng_Player = 128, VoyageTyphoon_Player = 129, VoyageSighting_Player = 130, VoyageFishing_Player = 131,
Affinity_Character = 132, Affinity_Faction = 133, Affinity_Node = 134, Affinity_Animal = 135, Affinity_Enemy = 136,
Affinity_Riding = 137, Affinity_Discover = 138, Affinity_Item = 139, Affinity_Collection = 140,
Affinity_Craftingrecipe = 141, Affinity_Quest = 142, Affinity_Visione_chip = 143, Affinity_Max = 144,
Affinity_High = 145, Affinity_Mid = 146, Affinity_Low = 147, Affinity_Negative = 148, MarryMe = 149, MarryYou = 150,
Hug = 151, Love_TalkTopic_Lyseleah_I = 152, Love_TalkTopic_Lyseleah_II = 153, Love_TalkTopic_Lyseleah_III = 154,
Love_TalkTopic_Lyseleah_IV = 155, Love_TalkTopic_Lyseleah_V = 156, Love_Success_Lyseleah_I = 157,
Love_Success_Lyseleah_II = 158, Love_Success_Lyseleah_III = 159, Love_Success_Lyseleah_IV = 160,
Love_Success_Lyseleah_V = 161, Love_TalkTopic_Bari_I = 162, Love_TalkTopic_Bari_II = 163,
Love_TalkTopic_Bari_III = 164, Love_TalkTopic_Bari_IV = 165, Love_TalkTopic_Bari_V = 166, Love_Success_Bari_I = 167,
Love_Success_Bari_II = 168, Love_Success_Bari_III = 169, Love_Success_Bari_IV = 170, Love_Success_Bari_V = 171,
Love_TalkTopic_Areciel_I = 172, Love_TalkTopic_Areciel_II = 173, Love_TalkTopic_Areciel_III = 174,
Love_TalkTopic_Areciel_IV = 175, Love_TalkTopic_Areciel_V = 176, Love_Success_Areciel_I = 177,
Love_Success_Areciel_II = 178, Love_Success_Areciel_III = 179, Love_Success_Areciel_IV = 180,
Love_Success_Areciel_V = 181, Love_TalkTopic_Elowen_I = 182, Love_TalkTopic_Elowen_II = 183,
Love_TalkTopic_Elowen_III = 184, Love_TalkTopic_Elowen_IV = 185, Love_TalkTopic_Elowen_V = 186,
Love_Success_Elowen_I = 187, Love_Success_Elowen_II = 188, Love_Success_Elowen_III = 189,
Love_Success_Elowen_IV = 190, Love_Success_Elowen_V = 191
```

## Appendix B: AI events

Event names accepted by `gesture` and `stance` besides the short names (the game's `aieventtableinfo` table; events
that move, kill or change quest phases are left out). Many of them only make sense for certain NPCs or situations.

```
OnReactPartyHello, OnReaction_PCSalute, OnTalkTree_Start, OnThanksToTarget, OnInteraction_Dialog_Start,
OnInteraction_Dialog_End, OnDialogRequest_Success, OnQuestDialogStart, OnAttractDialog_Start, OnAttractDialog_End,
OnDialog_Cancel, OnFreeTalkedToNpc, OnReceiveFreeTalkFromNpcStart, OnReceiveFreeTalkFromNpcEnd, OnDuelCrowdCheering,
OnSequencer_StnadUp, OnSequencer_ItemWait, OnSequencer_AiEnd, OnSequencer_AiEnd_IdleAction, OnSequencer_AiEnd_Wait,
OnSequencer_Wait, OnSequencer_Wait_NoReturn, OnSequencer_Crowd, OnSequencer_Wait_NearGround, OnSequencer_CrowdLookAt,
OnSequencer_Warning, OnSequencer_Nervous, OnSequencer_CheerUp, OnSequencer_Wait_QuestDialog, OnSequencer_TargetWait,
OnSequencer_TargetCrowd, OnSequencer_TargetTalk, OnSequencer_TargetCall, OnSequencer_TargetWarning,
OnSequencerRewardWait, OnSequencer_Begging, OnExtraReaction_CrowdWait_Gathering, OnExtraReaction_Warning_Fixed,
OnExtraReaction_CheerUp_Once, OnExtraReaction_CheerUpEnd_Once, OnExtraReaction_CheerUpLightEnd_Once,
OnExtraReaction_Thanks_Once_Fixed, OnExtraReaction_CheerUp_Loop, OnExtraReaction_CheerUpEnd_Loop,
OnExtraReaction_CheerUpLightEnd_Loop, OnExtraReaction_Thanks_Loop_Fixed, OnExtraReaction_AllyCheerEnemyFear,
OnExtraReaction_End_Disperse, OnExtraReaction_End_CheerUp, OnExtraReaction_End_CheerUpEnd,
OnExtraReaction_End_CheerUpLightEnd, OnChangeReaction_Crowd_Loop, OnChangeReaction_CheerUp_Loop,
OnChangeReaction_CheerUpLight_Loop, OnChangeReaction_CheerUpEnd_Loop, OnChangeReaction_Thanks_Loop,
OnChangeReaction_Warning_Loop, OnSequencer_CheerUp_Loop, OnSequencer_CheerUpEnd_Loop,
OnSequencer_CheerUpLightEnd_Loop, OnSequencer_Thanks_Loop_Fixed, OnSequencerReactFear, OnSequencerReactFearContinue,
OnSequencer_ActionOnce_Angry, OnSequencer_ActionOnce_Thanks, OnSequencer_ActionOnce_Hello,
OnSequencer_ActionOnce_Blame, OnSequencerTargetNearEmotionAction, OnSequencerTargetNearAround
```
