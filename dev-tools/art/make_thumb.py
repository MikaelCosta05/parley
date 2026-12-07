"""Parley thumbnail in the style of Crimson Desert's title screen: metallic gold title on black, subtitle on a dark
brush-stroke ribbon. Not the game's logo or emblem, only the look.

Run: dev-tools/art/.venv/Scripts/python.exe dev-tools/art/make_thumb.py
Output: dist/nexus/thumbnail_black.png and thumbnail_scene.png (1920x1080).
Fonts: Cinzel Decorative and Cinzel (SIL OFL, dev-tools/art/fonts).
"""
import random
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ART = Path(__file__).resolve().parent
OUT = ART.parents[1] / "dist" / "nexus"
FONTS = ART / "fonts"
W, H = 1920, 1080
random.seed(7)


def font_deco(size):
    return ImageFont.truetype(str(FONTS / "CinzelDecorative-Black.ttf"), size)


def font_cinzel(size, weight=700):
    f = ImageFont.truetype(str(FONTS / "Cinzel[wght].ttf"), size)
    f.set_variation_by_axes([weight])
    return f


def text_mask(text, font, spacing, pad=40):
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    widths = [probe.textlength(c, font=font) for c in text]
    w = int(sum(widths) + spacing * (len(text) - 1)) + pad * 2
    asc, desc = font.getmetrics()
    h = asc + desc + pad * 2
    m = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(m)
    x = pad
    for c, cw in zip(text, widths):
        d.text((x, pad), c, font=font, fill=255)
        x += cw + spacing
    return m.crop(m.getbbox()).crop((-pad, -pad, m.getbbox()[2] - m.getbbox()[0] + pad, m.getbbox()[3] - m.getbbox()[1] + pad))


def gradient(size, stops):
    """Vertical gradient through (position 0..1, (r, g, b)) stops."""
    w, h = size
    col = Image.new("RGB", (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
            if p0 <= t <= p1:
                k = (t - p0) / max(1e-6, p1 - p0)
                col.putpixel((0, y), tuple(int(c0[i] + (c1[i] - c0[i]) * k) for i in range(3)))
                break
    return col.resize(size)


def shift(img, dx, dy):
    return ImageChops.offset(img, dx, dy)


def gold_text(text, font, spacing):
    """Metallic gold text with bevel, thin dark outline and drop shadow; returns RGBA."""
    mask = text_mask(text, font, spacing)
    size = mask.size
    # glyph-height band for the metal gradient (bright top, dark horizon line, warm bottom)
    bbox = mask.getbbox()
    top, bottom = bbox[1], bbox[3]
    stops = [(0.0, (255, 246, 205)), (0.30, (232, 200, 122)), (0.48, (170, 128, 58)), (0.52, (120, 86, 36)),
             (0.56, (214, 178, 104)), (0.80, (178, 138, 66)), (1.0, (104, 74, 32))]
    metal = Image.new("RGB", size, (0, 0, 0))
    metal.paste(gradient((size[0], bottom - top), stops), (0, top))
    noise = Image.effect_noise(size, 22).convert("RGB")
    metal = ImageChops.blend(metal, ImageChops.multiply(metal, noise.point(lambda v: 200 + v // 5)), 0.35)

    out = Image.new("RGBA", size, (0, 0, 0, 0))
    # drop shadow and outline
    shadow = mask.filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.85))
    out.paste((0, 0, 0, 255), (0, 8), shadow)
    outline = mask.filter(ImageFilter.MaxFilter(5))
    out.paste((24, 16, 6, 255), (0, 0), outline)
    # metal fill
    out.paste(metal, (0, 0), mask)
    # bevel: light on top-left edges, shade on bottom-right edges
    hl = ImageChops.subtract(mask, shift(mask, 3, 3)).filter(ImageFilter.GaussianBlur(1.2))
    sh = ImageChops.subtract(mask, shift(mask, -3, -3)).filter(ImageFilter.GaussianBlur(1.2))
    out.paste((255, 250, 225), (0, 0), hl.point(lambda v: int(v * 0.85)))
    out.paste((58, 38, 12), (0, 0), sh.point(lambda v: int(v * 0.75)))
    return out


def smooth_noise(n, step, amp):
    pts = [random.uniform(-amp, amp) for _ in range(n // step + 3)]
    out = []
    for i in range(n):
        k, f = divmod(i, step)
        t = f / step
        t = t * t * (3 - 2 * t)
        out.append(pts[k] * (1 - t) + pts[k + 1] * t)
    return out


def brush_ribbon(width, height):
    """Dark brush stroke drawn bristle by bristle: each horizontal fibre starts and ends at its own place (ragged,
    dry-brush ends), fibres near the edges are shorter and broken, and the band wavers gently. Returns RGBA."""
    pad = 40
    w, h = width + pad * 2, height + pad * 2
    mask = Image.new("L", (w, h), 0)
    tex = Image.new("RGB", (w, h), (0, 0, 0))
    md, td = ImageDraw.Draw(mask), ImageDraw.Draw(tex)
    wave = smooth_noise(w, 160, height * 0.06)
    cy = h / 2
    rows = int(height * 1.15)
    for r in range(rows):
        t = abs(r - rows / 2) / (rows / 2)                     # 0 at the centre line, 1 at the edges
        if t > 0.92 and random.random() < 0.5:
            continue
        edge_cut = (t ** 3) * width * 0.22                     # edge fibres are shorter
        x0 = pad + random.uniform(0, width * 0.07) + edge_cut * random.uniform(0.3, 1.0)
        x1 = pad + width - random.uniform(0, width * 0.09) - edge_cut * random.uniform(0.3, 1.0)
        shade = random.randint(44, 84)
        col = (shade + 16, int(shade * 0.80) + 8, int(shade * 0.56) + 4)
        alpha = int(255 * (1.0 - 0.45 * t) * random.uniform(0.75, 1.0))
        # break some fibres into pieces (dry brush), more often towards the edges and the ends
        x = x0
        while x < x1:
            seg = random.uniform(width * 0.15, width * 0.9) * (1 - 0.6 * t)
            xe = min(x1, x + seg)
            ys = cy - rows / 2 + r
            pts = [(xx, ys + wave[int(xx)]) for xx in range(int(x), int(xe), 24)] + [(xe, ys + wave[min(w - 1, int(xe))])]
            if len(pts) > 1:
                md.line(pts, fill=alpha, width=1)
                td.line(pts, fill=col, width=1)
            x = xe + random.uniform(2, 40) * (0.3 + t)
    mask = mask.filter(ImageFilter.GaussianBlur(0.7))
    tex = tex.filter(ImageFilter.GaussianBlur(0.5))
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(tex, (0, 0), mask)
    # faint warm dust on the upper edge, like the ribbon of the game's title screen
    rim = ImageChops.subtract(mask, shift(mask, 0, 4)).filter(ImageFilter.GaussianBlur(1)).point(lambda v: int(v * 0.45))
    out.paste((176, 136, 72), (0, 0), rim)
    return out


def spaced_text_rgba(text, font, spacing, color, shadow=True):
    m = text_mask(text, font, spacing, pad=12)
    out = Image.new("RGBA", m.size, (0, 0, 0, 0))
    if shadow:
        out.paste((0, 0, 0, 255), (0, 2), m.filter(ImageFilter.GaussianBlur(2)))
    out.paste(color, (0, 0), m)
    return out


def logo(base):
    """Title, ribbon and tagline centred on base (RGBA, W x H)."""
    title = gold_text("PARLEY", font_deco(250), 34)
    base.alpha_composite(title, ((W - title.width) // 2, 300))
    ribbon = brush_ribbon(1360, 118)
    ry = 300 + title.height - 48
    base.alpha_composite(ribbon, ((W - ribbon.width) // 2, ry))
    sub = spaced_text_rgba("NPC DIALOGUE FRAMEWORK", font_cinzel(46, 700), 12, (236, 214, 160, 255))
    base.alpha_composite(sub, ((W - sub.width) // 2, ry + (ribbon.height - sub.height) // 2 + 2))
    tag = spaced_text_rgba("FOR CRIMSON DESERT", font_cinzel(30, 600), 14, (150, 132, 100, 255))
    base.alpha_composite(tag, ((W - tag.width) // 2, ry + ribbon.height + 18))
    return base


def vignette(size, strength):
    w, h = size
    m = Image.radial_gradient("L").resize((w, int(h * 1.35))).crop((0, int(h * 0.175), w, int(h * 0.175) + h))
    m = m.point(lambda v: int(min(255, v * strength)))
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    layer.putalpha(m)
    return layer


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # 1) black, like the title screen: a faint warm lift in the middle so the gold has depth
    black = Image.new("RGBA", (W, H), (0, 0, 0, 255))
    warm = Image.new("RGBA", (W, H), (22, 16, 9, 255))
    black = Image.composite(black, warm, Image.radial_gradient("L").resize((W, H)).point(lambda v: min(255, v * 2)))
    logo(black).convert("RGB").save(OUT / "thumbnail_black.png", optimize=True)
    # 2) the game scene, very dark behind the same logo
    # upper part of the scene only (the game's HUD and prompts sit lower), softly blurred: atmosphere, not detail
    scene = Image.open(ART / "shots" / "c1.png").convert("RGB").crop((60, 0, 1220, 652)).resize((W, H), Image.LANCZOS)
    scene = scene.filter(ImageFilter.GaussianBlur(5))
    scene = ImageEnhance.Brightness(ImageEnhance.Color(scene).enhance(0.7)).enhance(0.32).convert("RGBA")
    scene.alpha_composite(vignette((W, H), 1.6))
    logo(scene).convert("RGB").save(OUT / "thumbnail_scene.png", optimize=True)
    for p in ("thumbnail_black.png", "thumbnail_scene.png"):
        print(p, round((OUT / p).stat().st_size / 1048576, 1), "MiB")


if __name__ == "__main__":
    main()
