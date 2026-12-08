# Parley's CDAL site pack

The game functions Parley.asi calls (see `asi/game_addresses.h`), listed in `pack.json` and signed with the pack tool
of the [CDAL SDK](https://github.com/cdal-dev/CDAL/releases) (guide: CDAL's `docs/guides/PACKS.md`).

- `pack.json`: the sites, with their addresses on the reference build (1.0.0.3850).
- `db/`: the signatures and the addresses for each game build the tool has seen. Keep it in git.
- `dist/parley/`: what players get, in `bin64\CDAL\packs\parley\` (`tools/package_release.py` adds it to the main
  archive).
- `parley-ids.hpp`: the pack's ids (Parley.asi looks them up by name instead).

After a game update, with the new game installed, from the SDK's `python` folder (Python 3.10+, `pip install capstone
numpy`):

```
python -m cdal_tools pack update <repo>\asi\cdal_pack --image "<game>\bin64\CrimsonDesert.exe"
```

It finds every site in the new build and says which ones kept their code (verified), changed or were not found
(`reports\<build>.md`). Ship the new `dist\parley\` files: no new Parley.asi is needed unless a site changed. Until
then, players on the new build keep the AI events (gestures) if CDAL's scan at start finds those functions with the
first bytes Parley expects; lip movement and native lines (a function inside the protector's VM, with no stable
bytes) and the send-queue observer (it needs a verified push function) wait for the updated pack.
