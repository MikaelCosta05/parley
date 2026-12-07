"""Builds the release archives of Parley into dist/release/.

Usage: python -I tools/package_release.py
Needs: asi/build/Parley.asi (asi\build_msvc.bat: the release build is Microsoft Visual C++), dist/Parley - Base (tools/build_base.py --out "dist/Parley - Base")
       and dist/Parley - Monk (tools/make_pack_mod.ps1 on packs/example_monk).

Archives (paths inside them follow the game folder, so players extract them straight into it):
- Parley-<version>.zip: Parley.asi, the BSX engine, the packs folder with the example pack, "Parley - Base" with
  its "Talk only" variant, the example's data mod, and the docs and license in bin64/Parley/. No scripts: the
  pack tool (tools/make_pack_mod.ps1) stays in the source repository.
- Parley-<version>-Base-<Language>-voice.zip: one "Parley - Base" variant (lip movement for that voice language).
"""
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = "0.5.2"
BASE_VERSION = "0.5.0"   # the Parley - Base archives only change when tools/build_base.py does
OUT = ROOT / "dist" / "release"
BASE = ROOT / "dist" / "Parley - Base"
EXAMPLE_MOD = ROOT / "dist" / "Parley - Monk"


def add(z: zipfile.ZipFile, src: Path, arc: str):
    if src.is_dir():
        for f in sorted(p for p in src.rglob("*") if p.is_file()):
            z.write(f, f"{arc}/{f.relative_to(src).as_posix()}")
    else:
        z.write(src, arc)


def check_asi(path: Path):
    """The released ASI must be the Visual C++ build of this version, without system-wide hooks."""
    data = path.read_bytes()
    pe = int.from_bytes(data[0x3C:0x40], "little")
    if data[:2] != b"MZ" or b"Rich" not in data[0x80:pe]:
        raise SystemExit(f"{path} is not a Visual C++ build: run asi\\build_msvc.bat")
    if VERSION.encode("utf-16-le") not in data:
        raise SystemExit(f"{path} does not carry version {VERSION}: rebuild it")
    if b"SetWindowsHookEx" in data:
        raise SystemExit(f"{path} imports SetWindowsHookEx")


def main():
    for need in (ROOT / "asi/build/Parley.asi", BASE / "Talk only", EXAMPLE_MOD):
        if not need.exists():
            raise SystemExit(f"missing: {need}")
    check_asi(ROOT / "asi/build/Parley.asi")
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob(f"Parley-{VERSION}.zip"):
        old.unlink()

    main_zip = OUT / f"Parley-{VERSION}.zip"
    with zipfile.ZipFile(main_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        add(z, ROOT / "asi/build/Parley.asi", "bin64/Parley.asi")
        add(z, ROOT / "bsx/parley/main.lua", "bin64/BSX/scripts/parley/main.lua")
        add(z, ROOT / "bsx/parley/script.json", "bin64/BSX/scripts/parley/script.json")
        add(z, ROOT / "packs/example_monk", "bin64/Parley/packs/example_monk")
        for doc in ("README.md", "LICENSE", "CHANGELOG.md", "THIRD_PARTY_NOTICES.md"):
            add(z, ROOT / doc, f"bin64/Parley/{doc}")
        for doc in ("MODDING.md", "PACK_FORMAT.md", "PROTOCOL.md"):
            add(z, ROOT / "docs" / doc, f"bin64/Parley/docs/{doc}")
        add(z, BASE / "modinfo.json", "mods/Parley - Base/modinfo.json")
        add(z, BASE / "Talk only", "mods/Parley - Base/Talk only")
        add(z, EXAMPLE_MOD, f"mods/{EXAMPLE_MOD.name}")
    print(f"{main_zip.name}: {main_zip.stat().st_size / 1048576:.1f} MiB")

    for variant in sorted(p for p in BASE.iterdir() if p.is_dir() and p.name.endswith(" voice")):
        name = OUT / f"Parley-{BASE_VERSION}-Base-{variant.name.replace(' (', '-').replace(')', '').replace(' ', '-')}.zip"
        with zipfile.ZipFile(name, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            add(z, BASE / "modinfo.json", "mods/Parley - Base/modinfo.json")
            add(z, variant, f"mods/Parley - Base/{variant.name}")
        print(f"{name.name}: {name.stat().st_size / 1048576:.1f} MiB")


if __name__ == "__main__":
    main()
