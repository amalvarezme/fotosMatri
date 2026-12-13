import json
import tempfile
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "public" / "data" / "photos.json"
RAW_DIR = ROOT / "data" / "thumbs_raw"
OUT_GIF = ROOT / "public" / "resumen_boda.gif"

GIF_SIZE = (1280, 720)
GIF_COLORS = 256
GIF_FRAME_DURATION_MS = 1800
TITLE_DURATION_MS = 2800

SERIF_FONT_PATH = "/usr/share/fonts/truetype/noto/NotoSerifDisplay-Regular.ttf"
SERIF_ITALIC_PATH = "/usr/share/fonts/truetype/noto/NotoSerifDisplay-Italic.ttf"
SANS_FONT_PATH = "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"

GOLD = (217, 167, 106)
GOLD_SOFT = (182, 140, 92)
IVORY = (247, 241, 232)
MUTED = (186, 174, 158)
BG_DARK = (14, 13, 12)

STORY_ORDER = [
    "Preparativos",
    "Detalles y decoración",
    "Ceremonia",
    "Familia y grupos",
    "Retrato novios",
    "Recepción y brindis",
    "Fiesta y baile",
]


def fetch_highres(photo: dict, cache_dir: Path) -> Path:
    """Download high-res Drive preview (w1600) with fallback to local thumbnail."""
    dest = cache_dir / f"{photo['id']}.jpg"
    url = photo.get("previewUrl") or f"https://drive.google.com/thumbnail?id={photo['id']}&sz=w1600"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read()
        if data:
            dest.write_bytes(data)
            with Image.open(dest) as im:
                im.verify()
            return dest
    except Exception as exc:
        print(f"  Warning: high-res fetch failed for {photo['name']} ({exc}); using local thumb.")
    return RAW_DIR / f"{photo['id']}.jpg"


def make_frame(img_path: Path, size=GIF_SIZE) -> Image.Image:
    with Image.open(img_path) as src:
        src = ImageOps.exif_transpose(src).convert("RGB")
        # Ambient blurred background matching the frame aspect
        bg = ImageOps.fit(src, size, method=Image.Resampling.LANCZOS)
        blur_radius = max(18, round(size[0] * 0.025))
        bg = bg.filter(ImageFilter.GaussianBlur(radius=blur_radius))
        # Darken background slightly so foreground pops
        overlay = Image.new("RGB", size, (14, 13, 12))
        bg = Image.blend(bg, overlay, 0.42)

        # Foreground fitted inside frame preserving aspect ratio
        pad = max(28, round(size[0] * 0.032))
        fg = src.copy()
        fg.thumbnail((size[0] - pad * 2, size[1] - pad * 2), Image.Resampling.LANCZOS)
        x = (size[0] - fg.width) // 2
        y = (size[1] - fg.height) // 2

        # Soft gold hairline border around foreground photo
        draw = ImageDraw.Draw(bg)
        draw.rectangle([x - 2, y - 2, x + fg.width + 1, y + fg.height + 1], outline=(217, 167, 106), width=2)
        bg.paste(fg, (x, y))
        return bg


def _load_font(path: str, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.truetype(path, size=size)
    except OSError:
        return ImageFont.load_default()


def make_title_frame(size=GIF_SIZE) -> Image.Image:
    """Create an elegant dark & gold wedding intro slide."""
    w, h = size
    # Warm radial glow over deep espresso base
    base = Image.new("RGB", size, BG_DARK)
    glow = Image.new("RGB", size, BG_DARK)
    gdraw = ImageDraw.Draw(glow)
    rx, ry = int(w * 0.42), int(h * 0.46)
    cx, cy = w // 2, h // 2
    gdraw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=(46, 36, 26))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(60, w // 12)))
    base = Image.blend(base, glow, 0.85)

    draw = ImageDraw.Draw(base)

    # Outer & inner gold hairline frames
    m1 = max(26, round(w * 0.032))
    m2 = m1 + 12
    draw.rectangle([m1, m1, w - m1, h - m1], outline=GOLD_SOFT, width=2)
    draw.rectangle([m2, m2, w - m2, h - m2], outline=(110, 86, 58), width=1)

    # Subtle corner diamonds
    d = 6
    for px, py in [(m1, m1), (w - m1, m1), (m1, h - m1), (w - m1, h - m1)]:
        draw.polygon([(px, py - d), (px + d, py), (px, py + d), (px - d, py)], fill=GOLD)

    label_font = _load_font(SANS_FONT_PATH, round(h * 0.029))
    title_font = _load_font(SERIF_FONT_PATH, round(h * 0.118))
    date_font = _load_font(SERIF_ITALIC_PATH, round(h * 0.062))
    sub_font = _load_font(SANS_FONT_PATH, round(h * 0.027))

    label = "N U E S T R A   B O D A"
    title = "Boda Angie & Andrés"
    date_text = "19 · 09 · 2026"
    subtitle = "Selección de momentos"

    def draw_centered(text: str, y_pos: int, font, fill):
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        draw.text(((w - tw) // 2 - bbox[0], y_pos - th // 2 - bbox[1]), text, font=font, fill=fill)

    draw_centered(label, round(h * 0.31), label_font, GOLD)
    draw_centered(title, round(h * 0.455), title_font, IVORY)

    # Divider line with center diamond
    div_y = round(h * 0.565)
    half_line = round(w * 0.14)
    draw.line([(cx - half_line, div_y), (cx - 16, div_y)], fill=GOLD, width=2)
    draw.line([(cx + 16, div_y), (cx + half_line, div_y)], fill=GOLD, width=2)
    draw.polygon([(cx, div_y - 6), (cx + 6, div_y), (cx, div_y + 6), (cx - 6, div_y)], fill=GOLD)

    draw_centered(date_text, round(h * 0.65), date_font, GOLD)
    draw_centered(subtitle, round(h * 0.74), sub_font, MUTED)

    return base


def main():
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    selected = [p for p in data["photos"] if p["selected"]]

    # Pick up to 3 top-ranked photos per category in story order (max ~18 frames)
    chosen = []
    for cat in STORY_ORDER:
        cat_photos = [p for p in selected if p["category"] == cat]
        cat_photos.sort(key=lambda p: (p["pickRank"] or 999, -p["score"]))
        chosen.extend(cat_photos[:3])

    chosen = chosen[:18]
    print(f"Building {GIF_SIZE[0]}x{GIF_SIZE[1]} animated GIF ({GIF_COLORS} colors) with intro + {len(chosen)} highlights...")

    def to_gif_frame(img: Image.Image) -> Image.Image:
        return img.quantize(
            colors=GIF_COLORS,
            method=Image.Quantize.MEDIANCUT,
            dither=Image.Dither.FLOYDSTEINBERG,
        )

    frames = [to_gif_frame(make_title_frame(size=GIF_SIZE))]
    durations = [TITLE_DURATION_MS]
    print("  Frame 0 (intro): Boda Angie & Andrés · 19 · 09 · 2026")

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        for p in chosen:
            img_path = fetch_highres(p, tmp_dir)
            if not img_path.exists():
                print(f"  Skipping missing {p['name']}")
                continue
            with Image.open(img_path) as im:
                w, h = im.size
            print(f"  Frame {len(frames)}/{len(chosen)}: {p['name']} ({w}x{h})")
            frame = make_frame(img_path, size=GIF_SIZE)
            frames.append(to_gif_frame(frame))
            durations.append(GIF_FRAME_DURATION_MS)

    if len(frames) <= 1:
        raise RuntimeError("No photo frames created")

    # Intro 2.8s + 1.8s per photo, looping forever
    frames[0].save(
        OUT_GIF,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )
    print(f"Saved {OUT_GIF} ({OUT_GIF.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
