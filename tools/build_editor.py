"""Builds the single-file pack editor for downloads: everything in editor/ inlined into one HTML page.

Usage: python -I tools/build_editor.py [--version 0.6.0] [--out dist/release]
Writes Parley-Editor-<version>.zip with "Parley Pack Editor.html" (styles and scripts inlined: no .js files, which
Windows could run with its script host) and a plain-text read-me. The editor in editor/ stays the source.
"""
import argparse
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDITOR = ROOT / "editor"

README = """Parley Pack Editor {version}
========================

A visual editor for Parley dialogue packs (Crimson Desert): build the conversation as a graph, pick NPCs by their
in-game names, add voices from any audio file, check the pack, play the conversation, and export the finished mod as
one zip to extract into the game folder.

How to open it
- Double-click "Parley Pack Editor.html": it opens in your web browser.
- It works offline and nothing is uploaded anywhere: your files stay on your PC.
- Chrome or Edge are recommended (they can save straight into your pack folder); other browsers download the file.

The editor's interface comes in 14 languages (menu at the top right).
Guide for pack authors: docs/MODDING.md in the Parley download, or https://github.com/MikaelCosta05/parley
"""


def single_file() -> str:
    html = (EDITOR / "index.html").read_text(encoding="utf-8")

    def css(match):
        return "<style>\n" + (EDITOR / match.group(1)).read_text(encoding="utf-8") + "\n</style>"

    def js(match):
        code = (EDITOR / match.group(1)).read_text(encoding="utf-8")
        if re.search(r"</script|<!--|<script", code, re.I):
            raise SystemExit(f"editor/{match.group(1)} contains a script or comment tag: it cannot be inlined as is")
        return "<script>\n" + code + "\n</script>"

    html, n_css = re.subn(r'<link rel="stylesheet" href="([\w.-]+)">', css, html)
    html, n_js = re.subn(r'<script src="([\w.-]+)"></script>', js, html)
    if n_css != 1 or n_js < 1 or re.search(r'(src|href)="(?!#|https?:|data:)[^"]+\.(js|css)"', html):
        raise SystemExit("editor/index.html: unexpected stylesheet or script tags")
    return html


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True)
    ap.add_argument("--out", type=Path, default=ROOT / "dist" / "release")
    a = ap.parse_args()
    html = single_file()
    a.out.mkdir(parents=True, exist_ok=True)
    out = a.out / f"Parley-Editor-{a.version}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr("Parley Pack Editor.html", html.encode("utf-8"))
        z.writestr("Parley Pack Editor - README.txt", README.format(version=a.version).replace("\n", "\r\n"))
    print(f"{out.name}: {out.stat().st_size / 1048576:.1f} MiB (page {len(html.encode('utf-8')) / 1048576:.1f} MiB)")


if __name__ == "__main__":
    main()
