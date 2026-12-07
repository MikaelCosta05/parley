"""Nexus page art for Parley: header banner, main image and captioned gallery, from in-game screenshots.

Run with the art venv:  dev-tools/art/.venv/Scripts/python.exe dev-tools/art/make_art.py
Input: dev-tools/art/shots/*.png (1600x900 game captures). Output: dist/nexus/.
Fonts: Cinzel (SIL OFL, dev-tools/art/fonts) for titles, Georgia (Windows) for body text.
"""
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageEnhance

ART = Path(__file__).resolve().parent
SHOTS = ART / "shots"
OUT = ART.parents[1] / "dist" / "nexus"
CINZEL = str(ART / "fonts" / "Cinzel[wght].ttf")
GEORGIA_I = r"C:\Windows\Fonts\georgiai.ttf"
GOLD = (222, 196, 136)
GOLD_DARK = (150, 122, 70)
INK = (12, 10, 8)


WEIGHTS = {"Regular": 400, "Medium": 500, "SemiBold": 600, "Bold": 700, "Black": 900}


def cinzel(size, weight="Bold"):
    f = ImageFont.truetype(CINZEL, size)
    f.set_variation_by_axes([WEIGHTS[weight]])
    return f


def spaced_width(draw, text, font, spacing):
    return sum(draw.textlength(c, font=font) for c in text) + spacing * (len(text) - 1)


def draw_spaced(draw, xy, text, font, fill, spacing, shadow=None):
    x, y = xy
    for c in text:
        if shadow:
            draw.text((x + shadow[0], y + shadow[1]), c, font=font, fill=shadow[2])
        draw.text((x, y), c, font=font, fill=fill)
        x += draw.textlength(c, font=font) + spacing


def shadowed_text(img, xy, text, font, fill, spacing=0, blur=6, offset=(0, 3), alpha=200):
    """Text with a soft drop shadow (no glow): shadow layer blurred, then the text on top."""
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    draw_spaced(sd, (xy[0] + offset[0], xy[1] + offset[1]), text, font, (0, 0, 0, alpha), spacing)
    shadow = shadow.filter(ImageFilter.GaussianBlur(blur))
    img.alpha_composite(shadow)
    draw_spaced(ImageDraw.Draw(img), xy, text, font, fill, spacing)


def vertical_gradient(size, top_alpha, bottom_alpha, color=INK):
    w, h = size
    grad = Image.new("L", (1, h))
    for y in range(h):
        grad.putpixel((0, y), int(top_alpha + (bottom_alpha - top_alpha) * y / max(1, h - 1)))
    layer = Image.new("RGBA", size, color + (0,))
    layer.putalpha(grad.resize(size))
    return layer


def ornament_line(draw, cx, y, half, gap):
    """Two thin gold rules with a small diamond at their outer ends, leaving a gap in the middle."""
    for sign in (-1, 1):
        x0, x1 = cx + sign * gap, cx + sign * half
        draw.line([(min(x0, x1), y), (max(x0, x1), y)], fill=GOLD_DARK + (255,), width=2)
        d = 5
        draw.polygon([(x1, y - d), (x1 + d * sign, y), (x1, y + d), (x1 - d * sign, y)], fill=GOLD + (255,))


def header():
    src = Image.open(SHOTS / "c1.png").convert("RGB")
    crop = src.crop((0, 40, 1600, 440)).resize((1920, 480), Image.LANCZOS)
    crop = ImageEnhance.Color(crop).enhance(0.9)
    img = crop.convert("RGBA")
    # darken: overall veil, stronger towards the bottom and the edges, so the title reads on foliage and sky
    img.alpha_composite(Image.new("RGBA", img.size, INK + (70,)))
    img.alpha_composite(vertical_gradient(img.size, 40, 190))
    edge = Image.new("L", img.size, 0)
    ed = ImageDraw.Draw(edge)
    for i in range(160):
        a = int(150 * (1 - i / 160) ** 2)
        ed.rectangle([i, -1, img.width - 1 - i, img.height], outline=a)
    veil = Image.new("RGBA", img.size, INK + (0,))
    veil.putalpha(edge)
    img.alpha_composite(veil)

    d = ImageDraw.Draw(img)
    cx = img.width // 2
    title_font, sub_font, tag_font = cinzel(132, "Bold"), cinzel(30, "SemiBold"), ImageFont.truetype(GEORGIA_I, 28)
    title, sub = "PARLEY", "NPC DIALOGUE FRAMEWORK"
    tw = spaced_width(d, title, title_font, 18)
    shadowed_text(img, (cx - tw / 2, 108), title, title_font, GOLD + (255,), spacing=18, blur=8, offset=(0, 4))
    sw = spaced_width(d, sub, sub_font, 9)
    shadowed_text(img, (cx - sw / 2, 284), sub, sub_font, (236, 226, 204, 255), spacing=9, blur=4)
    ornament_line(ImageDraw.Draw(img), cx, 301, int(sw / 2) + 170, int(sw / 2) + 28)
    tag = "Skyrim-style conversations for Crimson Desert"
    tgw = d.textlength(tag, font=tag_font)
    shadowed_text(img, (cx - tgw / 2, 350), tag, tag_font, (214, 204, 186, 255), blur=4)
    return img.convert("RGB")


def corner_shade(size, width, height, alpha):
    """Dark shade in the top-left corner: strongest at the corner, fading right and down (keeps the scene)."""
    h = Image.new("L", (width, 1))
    h.putdata([int(255 * (1 - x / (width - 1))) for x in range(width)])     # 255 at the left edge -> 0 at width
    h = h.resize((width, height))
    v = Image.new("L", (1, height))
    v.putdata([int(255 * (1 - y / (height - 1))) for y in range(height)])   # 255 at the top -> 0 at height
    v = v.resize((width, height))
    m = ImageChops.multiply(h, v).point(lambda p: int(alpha * (p / 255) ** 0.7))
    mask = Image.new("L", size, 0)
    mask.paste(m, (0, 0))
    layer = Image.new("RGBA", size, INK + (0,))
    layer.putalpha(mask)
    return layer


def caption_band(img, text, sub=None):
    """Dark band across the top with a gold Cinzel caption (and an optional Georgia italic line)."""
    img = img.convert("RGBA")
    img.alpha_composite(corner_shade(img.size, 1500, 300, 245))
    f = cinzel(46, "SemiBold")
    shadowed_text(img, (64, 40), text, f, GOLD + (255,), spacing=2, blur=5)
    if sub:
        shadowed_text(img, (66, 104), sub, ImageFont.truetype(GEORGIA_I, 28), (226, 218, 200, 255), blur=4)
    return img.convert("RGB")


def brand(img):
    """Small PARLEY mark in the top-left corner (main image)."""
    img = img.convert("RGBA")
    img.alpha_composite(corner_shade(img.size, 1350, 320, 245))
    f = cinzel(64, "Bold")
    shadowed_text(img, (64, 34), "PARLEY", f, GOLD + (255,), spacing=8, blur=6)
    d = ImageDraw.Draw(img)
    w = spaced_width(d, "PARLEY", f, 8)
    shadowed_text(img, (66, 112), "NPC Dialogue Framework for Crimson Desert", ImageFont.truetype(GEORGIA_I, 28),
                  (226, 218, 200, 255), blur=4)
    d.line([(66, 106), (66 + w, 106)], fill=GOLD_DARK + (255,), width=2)
    return img.convert("RGB")


def full(name):
    return Image.open(SHOTS / name).convert("RGB").resize((1920, 1080), Image.LANCZOS)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    header().save(OUT / "header_1920x480.png", optimize=True)
    brand(full("d1.png")).save(OUT / "01_main_dialogue.png", optimize=True)
    caption_band(full("d2.png"), "Branching conversations", "Every pack is a plain dialogue.json anyone can write").save(
        OUT / "02_branching.png", optimize=True)
    caption_band(full("d3.png"), "NPCs that react", "Gestures, voice lines with lip movement, per-save memory").save(
        OUT / "03_reactions.png", optimize=True)
    caption_band(full("c2.png"), "Talk, like a native interaction", "From the Ctrl menu, the quick prompt or Parley's own prompt").save(
        OUT / "04_talk_prompt.png", optimize=True)
    for p in sorted(OUT.glob("*.png")):
        print(p.name, Image.open(p).size, round(p.stat().st_size / 1048576, 1), "MiB")


if __name__ == "__main__":
    main()
