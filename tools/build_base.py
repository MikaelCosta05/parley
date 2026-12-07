"""Builds the "Parley - Base" data mod for Definitive Mod Manager (DMM).

Usage:  python -I tools/build_base.py [--game <Crimson Desert folder>] [--out <folder>] [--report <file>]
        (default out: <game>/mods/Parley - Base)

Reads the game archives with tools/game_archive.py (standard library only; no dmm_parser). The mod does two things,
for every NPC in the game, so dialogue packs never need game data:

1. The "Talk" interaction (interactioninfo): a clone of CheekKiss (1000370, already shown in the Ctrl menu) as key
   1950001, named with the game's own "Talk" string (every language). Each pack's own small data mod adds 1950001 to
   its NPCs. Choosing it sends an interaction request that Parley.asi sees and turns into "open the conversation".

2. Mouth support for voice files. While a pack's WAV plays, Parley.asi makes the NPC say short native "carrier" lines
   (Hello, repeated; NPCs refuse Thank mid-conversation) with its native sound muted, only for the face animation. A
   face animation exists only when the line has a .paa in
   character/motion/1_pc/<body>/99_autofacial/<voice language>/<voice>_<line>.paa (most generic voices have none).
   So, for every carrier line of every voice, in every voice language, without a .paa, this mod adds one borrowed
   from another short line of the same body and language (a .paa only stores the skeleton motion and its length, not
   which line it belongs to). A voice's body comes from its own .paa files, else from the race/sex token of its name
   (nhm, nhw, nom...); children and races without face animation are skipped. DMM mounts only one language folder of
   a variant that holds several, so there is one variant per voice language (the player picks the game's voice
   language), plus "Talk only" (no lip movement, no subtitle change). The text of the carrier lines becomes " " in every language, so
   the game's own subtitle does not show over Parley's (the subtitle must stay "on": with is_show_subtitle = 0 the
   face animation is cut too). Side effect: those lines lose their subtitle everywhere in the game.
"""
from __future__ import annotations

import argparse
import collections
import json
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import game_archive as ga  # noqa: E402

VERSION = "0.5.0"
AUTHOR = "Mikael0"
GAME_VERSION, GAME_BUILD = "2.06.01", "1.0.0.3850"
MOD = "Parley - Base"
TALK_KEY, TALK_SOURCE, TALK_NAME_INDEX = 1950001, 1000370, 743029342304
CARRIER_TYPES = ("hello",)                  # must match the ASI's "auto" carrier list (Thank is refused mid-talk)
AI_TEXT_CATEGORY = 31                        # category of the AI dialogue lines in localizationstring_*.paloc
BLANK = " "
MAIN_BODIES = ("2_phw", "1_phm")
# Voice names carry race and sex ("nhm" human male, "nhw" human female, "nom"/"ngm" use the human male body...):
# race -> (male body, female body); None = no face animation for that race (or unknown).
RACE_BODIES = {"h": ("1_phm", "2_phw"), "g": ("1_phm", "2_phw"), "o": ("1_phm", "2_phw"), "t": ("14_ptm", None),
               "d": (None, None)}
LANG_LABELS = {"english(us)": "English", "korean": "Korean", "chinese(prc)": "Chinese", "portuguese(br)":
               "Portuguese (Brazil)", "french": "French", "german": "German", "japanese": "Japanese",
               "spanish(es)": "Spanish", "spanish(mx)": "Spanish (Mexico)", "russian": "Russian"}
LINE = re.compile(r"^(.+?)_(aidialogstringinfo(?:group)?_([a-z_]+?)_\d+)$")
KINDS = {  # kind -> (archive folder prefix, file suffix)
    "paa": ("character/motion/1_pc", ".paa"),
    "lod": ("character/motion/motion_lod__/1_pc", "_lod.paa"),
    "meta": ("actionchart/bin__/animmeta/1_pc", ".paa_metabin"),
}
DESCRIPTION = (
    "Required base for Parley, the NPC dialogue framework: Skyrim-style conversations with branching choices, "
    "custom voice lines and gestures for Crimson Desert NPCs. Adds the \"Talk\" option used by Parley dialogue "
    "packs and lets NPCs move their lips while a pack's custom voice plays. Needs Parley.asi and the Parley BSX "
    "engine. Pick the variant of your game's voice language. Note: the game's short passing \"hello\" lines lose "
    "their subtitles (the voice still plays); the \"Talk only\" variant changes no subtitles and has no lip movement."
)


def scan(game: Path):
    """Voice lines (wem) per voice language, face animations per (kind, body, language, name), text languages."""
    wem = collections.defaultdict(set)
    anim = {}
    text_langs = set()

    def keep(p: str) -> bool:
        return (p.startswith("sound/windows/") and "_aidialogstringinfo" in p and p.endswith(".wem")) or \
            "/99_autofacial/" in p or p.startswith("gamedata/stringtable/binary__/")

    for pamt in ga.packages(game):
        for e in ga.read_index(pamt, keep):
            p = e.path.lower()
            if p.startswith("sound/windows/"):
                wem[p.split("/")[2]].add(e.name.lower()[:-4])
            elif p.startswith("gamedata/stringtable/binary__/"):
                text_langs.add(p.split("/")[3])
            else:
                folder, name = p.rsplit("/", 1)
                parts = folder.split("/")
                lang, body = parts[-1], parts[-3]
                for kind, (prefix, suffix) in KINDS.items():
                    if folder.startswith(prefix + "/") and name.endswith(suffix):
                        anim[(kind, body, lang, name[:-len(suffix)])] = e
                        break
    return wem, anim, text_langs


def complete(anim, body, lang, name):
    return all((k, body, lang, name) in anim for k in KINDS)


def donor(anim, body, lang, voice, kind, cache={}):
    """A short line to borrow from: same voice and type, else same voice, else the middle Hello of the body."""
    key = (body, lang, voice, kind)
    if key not in cache:
        cands = sorted((n, m.group(1), m.group(3)) for (k, b, L, n) in anim
                       if k == "paa" and b == body and L == lang and (m := LINE.match(n)) and complete(anim, b, L, n))
        cache[key] = None
        for rule in (lambda v, t: v == voice and t == kind, lambda v, t: v == voice, lambda v, t: t == "hello"):
            hits = [n for n, v, t in cands if rule(v, t)]
            if hits:
                cache[key] = hits[len(hits) // 2]
                break
    return cache[key]


def bodies_for(voice: str, known: dict) -> list:
    """Body folders whose face animations a voice uses: the one its own .paa files are in, else from the race/sex
    token of its name; children and races without face animation get none; unknown uniques get both main bodies."""
    if voice in known:
        return known[voice][:1]
    tokens = voice.split("_")
    if "child" in tokens:
        return []
    for tok in tokens:
        m = re.fullmatch(r"n([a-z])([mw])", tok)
        if m and m.group(1) in RACE_BODIES:
            body = RACE_BODIES[m.group(1)][0 if m.group(2) == "m" else 1]
            return [body] if body else []
    return list(MAIN_BODIES)


def write_variant(root: Path, label: str, info: dict, targets: list):
    variant = root / label
    variant.mkdir(parents=True, exist_ok=True)
    (variant / "modinfo.json").write_text(json.dumps(dict(info, exclude_files=[]), indent=2) + "\n", encoding="utf-8")
    field = {"modinfo": info, "format": 3, "format_minor": 1, "targets": targets}
    (variant / "Parley.field.json").write_text(json.dumps(field, separators=(",", ":")) + "\n", encoding="utf-8")
    return variant


def build(game: Path, out: Path, report: Path | None):
    print("reading the game archives...")
    wem, anim, text_langs = scan(game)
    print(f"{sum(map(len, wem.values()))} voice lines in {len(wem)} voice languages, {len(anim)} face animation "
          f"files, {len(text_langs)} text languages")
    if out.exists():
        shutil.rmtree(out)

    counts = collections.Counter()
    for (k, b, L, n) in anim:
        m = LINE.match(n)
        if k == "paa" and m:
            counts[(m.group(1), b)] += 1
    known = collections.defaultdict(list)
    for (voice, b), _ in counts.most_common():
        known[voice].append(b)

    # Carrier lines (every voice, every voice language) and the borrowed animations, grouped by voice language.
    blank, plan, missing, skipped = set(), collections.defaultdict(list), [], set()
    for lang, names in sorted(wem.items()):
        for line in sorted(names):
            m = LINE.match(line)
            if not m or m.group(3) not in CARRIER_TYPES:
                continue
            voice, key, kind = m.group(1), m.group(2), m.group(3)
            blank.add(key)
            bodies = bodies_for(voice, known)
            if not bodies:
                skipped.add(voice)
            for body in bodies:
                if complete(anim, body, lang, line):
                    continue
                src = donor(anim, body, lang, voice, kind)
                if src:
                    plan[lang].append((body, line, src))
                else:
                    missing.append(f"{body}/{lang}/{line}")

    talk = {"op": "clone_record", "source_key": TALK_SOURCE, "new_key": TALK_KEY, "patches": [
        {"path": "string_key", "new": "Parley_Talk"},
        {"path": "interaction_type", "new": 0},
        {"path": "interaction_name.index", "new": TALK_NAME_INDEX},
        {"path": "interaction_name.default", "new": "Talk"},
        {"path": "cond_data_list", "new": []},
    ]}
    texts = [{"op": "set", "key": AI_TEXT_CATEGORY, "entry": k, "field": "value", "new": BLANK} for k in sorted(blank)]
    talk_target = {"file": "interactioninfo.pabgb", "intents": [talk]}
    text_targets = [{"file": f"localizationstring_{L}.paloc", "intents": texts} for L in sorted(text_langs)]
    info = {"title": MOD, "name": MOD, "version": VERSION, "author": AUTHOR, "description": DESCRIPTION,
            "game_version": GAME_VERSION, "game_build": GAME_BUILD, "requires": [], "requires_dlc": False}
    (out).mkdir(parents=True, exist_ok=True)
    (out / "modinfo.json").write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")

    # One DMM variant per voice language (the player picks the one matching the game's voice language), plus
    # "Talk only" (no lip movement, no subtitle changes).
    lines, total = [], 0
    for lang in sorted(wem):
        label = f"{LANG_LABELS.get(lang, lang)} voice"
        variant = write_variant(out, label, info, [talk_target] + text_targets)
        copied = {}
        for body, line, src in plan.get(lang, []):
            for k, (prefix, suffix) in KINDS.items():
                entry = anim[(k, body, lang, src)]
                data = copied.get(id(entry))
                if data is None:
                    data = copied[id(entry)] = ga.read_file(entry)
                target = variant / "files" / prefix / body / "99_autofacial" / lang / (line + suffix)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
                total += len(data)
            lines.append(f"{body}\t{lang}\t{line}\t<- {src}")
        size = sum(f.stat().st_size for f in variant.rglob("*") if f.is_file())
        print(f"  {label}: {len(plan.get(lang, []))} animations borrowed, {size / 1048576:.1f} MiB")
    write_variant(out, "Talk only", dict(info, description="Parley base without lip movement: only the Talk option."),
                  [talk_target])
    print(f"{out}: {len(blank)} carrier lines blanked in {len(text_langs)} text languages; {total / 1048576:.1f} MiB "
          f"of animations; {len(missing)} without a donor; no face animation for {len(skipped)} voices")
    if report:
        report.write_text("\n".join(lines + ["", "# no donor:"] + missing + ["", "# no face animation:"]
                                     + sorted(skipped)) + "\n", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--game", type=Path, default=None)
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--report", type=Path, default=None)
    a = ap.parse_args()
    game = a.game or ga.find_game()
    if not game:
        sys.exit("Crimson Desert not found; pass --game <folder>")
    build(game, a.out or game / "mods" / MOD, a.report)


if __name__ == "__main__":
    main()
