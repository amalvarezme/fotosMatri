import json
import tempfile
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "public" / "data" / "photos.json"
RAW_DIR = ROOT / "data" / "thumbs_raw"
OUT_GIF = ROOT / "public" / "resumen_boda.gif"

# Frame geometry shared across GIF & video builders
FRAME_SIZE = (1280, 720)
GIF_SIZE = (640, 360)
GIF_COLORS = 128
GIF_TITLE_DURATION_MS = 2200
GIF_SLIDE_DURATION_MS = 1300
GIF_FADE_STEPS = 2
GIF_FADE_STEP_MS = 110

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


def get_ordered_selected_photos(data: dict) -> list[dict]:
    """Return all selected photos sorted chronologically (matching HighlightReel.tsx)."""
    selected = [p for p in data["photos"] if p.get("selected")]
    has_dates = any(p.get("capturedAt") for p in selected)
    if has_dates:
        return sorted(
            selected,
            key=lambda p: (
                0 if p.get("capturedAt") else 1,
                p.get("capturedAt") or "",
                -(p.get("score") or 0.0),
            ),
        )
    ordered = []
    for cat in STORY_ORDER:
        group = [p for p in selected if p.get("category") == cat]
        group.sort(key=lambda p: (p.get("pickRank") or 999, -(p.get("score") or 0.0)))
        ordered.extend(group)
    seen = {p["id"] for p in ordered}
    ordered.extend([p for p in selected if p["id"] not in seen])
    return ordered


def fetch_highres(photo: dict, cache_dir: Path) -> Path:
    """Download high-res Drive preview (w1600) with fallback to local thumbnail."""
    dest = cache_dir / f"{photo['id']}.jpg"
    url = photo.get("previewUrl") or f"https://drive.google.com/thumbnail?id={photo['id']}&sz=w1600"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = resp.read()
        if data:
            dest.write_bytes(data)
            with Image.open(dest) as im:
                im.verify()
            return dest
    except Exception as exc:
        print(f"  Warning: high-res fetch failed for {photo['name']} ({exc}); using local thumb.")
    return RAW_DIR / f"{photo['id']}.jpg"


def fetch_all_highres(photos: list[dict], cache_dir: Path, max_workers: int = 8) -> list[tuple[dict, Path]]:
    """Download high-res images concurrently while preserving input order."""
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        paths = list(pool.map(lambda p: fetch_highres(p, cache_dir), photos))
    return [(p, path) for p, path in zip(photos, paths) if path.exists()]


def make_frame(img_path: Path, size=FRAME_SIZE) -> Image.Image:
    with Image.open(img_path) as src:
        src = ImageOps.exif_transpose(src).convert("RGB")
        # Ambient blurred background matching the frame aspect
        bg = ImageOps.fit(src, size, method=Image.Resampling.LANCZOS)
        blur_radius = max(14, round(size[0] * 0.025))
        bg = bg.filter(ImageFilter.GaussianBlur(radius=blur_radius))
        # Darken background slightly so foreground pops
        overlay = Image.new("RGB", size, BG_DARK)
        bg = Image.blend(bg, overlay, 0.42)

        # Foreground fitted inside frame preserving aspect ratio
        pad = max(16, round(size[0] * 0.032))
        fg = src.copy()
        fg.thumbnail((size[0] - pad * 2, size[1] - pad * 2), Image.Resampling.LANCZOS)
        x = (size[0] - fg.width) // 2
        y = (size[1] - fg.height) // 2

        # Soft gold hairline border around foreground photo
        draw = ImageDraw.Draw(bg)
        border_w = 2 if size[0] >= 900 else 1
        draw.rectangle([x - 2, y - 2, x + fg.width + 1, y + fg.height + 1], outline=GOLD, width=border_w)
        bg.paste(fg, (x, y))
        return bg


def _load_font(path: str, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.truetype(path, size=size)
    except OSError:
        return ImageFont.load_default()


def make_title_frame(size=FRAME_SIZE) -> Image.Image:
    """Create an elegant dark & gold wedding intro slide."""
    w, h = size
    base = Image.new("RGB", size, BG_DARK)
    glow = Image.new("RGB", size, BG_DARK)
    gdraw = ImageDraw.Draw(glow)
    rx, ry = int(w * 0.42), int(h * 0.46)
    cx, cy = w // 2, h // 2
    gdraw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=(46, 36, 26))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(32, w // 12)))
    base = Image.blend(base, glow, 0.85)

    draw = ImageDraw.Draw(base)

    # Outer & inner gold hairline frames
    m1 = max(16, round(w * 0.032))
    m2 = m1 + max(6, round(w * 0.009))
    border_w = 2 if w >= 900 else 1
    draw.rectangle([m1, m1, w - m1, h - m1], outline=GOLD_SOFT, width=border_w)
    draw.rectangle([m2, m2, w - m2, h - m2], outline=(110, 86, 58), width=1)

    d = max(4, round(w * 0.005))
    for px, py in [(m1, m1), (w - m1, m1), (m1, h - m1), (w - m1, h - m1)]:
        draw.polygon([(px, py - d), (px + d, py), (px, py + d), (px - d, py)], fill=GOLD)

    label_font = _load_font(SANS_FONT_PATH, max(10, round(h * 0.029)))
    title_font = _load_font(SERIF_FONT_PATH, max(24, round(h * 0.118)))
    date_font = _load_font(SERIF_ITALIC_PATH, max(14, round(h * 0.062)))
    sub_font = _load_font(SANS_FONT_PATH, max(10, round(h * 0.027)))

    label = "N U E S T R A   B O D A"
    title = "Boda Angie & Andrés"
    date_text = "19 · 09 · 2026"
    subtitle = "Selección de 60 momentos"

    def draw_centered(text: str, y_pos: int, font, fill):
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        draw.text(((w - tw) // 2 - bbox[0], y_pos - th // 2 - bbox[1]), text, font=font, fill=fill)

    draw_centered(label, round(h * 0.31), label_font, GOLD)
    draw_centered(title, round(h * 0.455), title_font, IVORY)

    div_y = round(h * 0.565)
    half_line = round(w * 0.14)
    gap = max(10, round(w * 0.012))
    draw.line([(cx - half_line, div_y), (cx - gap, div_y)], fill=GOLD, width=border_w)
    draw.line([(cx + gap, div_y), (cx + half_line, div_y)], fill=GOLD, width=border_w)
    draw.polygon([(cx, div_y - d), (cx + d, div_y), (cx, div_y + d), (cx - d, div_y)], fill=GOLD)

    draw_centered(date_text, round(h * 0.65), date_font, GOLD)
    draw_centered(subtitle, round(h * 0.74), sub_font, MUTED)

    return base


def _to_gif_frame(img: Image.Image, colors: int = GIF_COLORS) -> Image.Image:
    return img.quantize(
        colors=colors,
        method=Image.Quantize.MEDIANCUT,
        dither=Image.Dither.FLOYDSTEINBERG,
    )


def main():
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    chosen = get_ordered_selected_photos(data)
    print(
        f"Building {GIF_SIZE[0]}x{GIF_SIZE[1]} GIF ({GIF_COLORS} colors) "
        f"with intro + all {len(chosen)} photos and {GIF_FADE_STEPS}-step crossfades..."
    )

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        items = fetch_all_highres(chosen, tmp_dir)
        print(f"  Fetched {len(items)}/{len(chosen)} images.")

        slides: list[tuple[Image.Image, int]] = [(make_title_frame(size=GIF_SIZE), GIF_TITLE_DURATION_MS)]
        for p, img_path in items:
            slides.append((make_frame(img_path, size=GIF_SIZE), GIF_SLIDE_DURATION_MS))

        frames: list[Image.Image] = []
        durations: list[int] = []
        for idx, (slide_img, hold_ms) in enumerate(slides):
            frames.append(_to_gif_frame(slide_img))
            durations.append(hold_ms)
            if idx + 1 < len(slides):
                next_img = slides[idx + 1][0]
                for step in range(1, GIF_FADE_STEPS + 1):
                    alpha = step / (GIF_FADE_STEPS + 1)
                    blended = Image.blend(slide_img, next_img, alpha)
                    frames.append(_to_gif_frame(blended))
                    durations.append(GIF_FADE_STEP_MS)

    if len(frames) <= 1:
        raise RuntimeError("No photo frames created")

    frames[0].save(
        OUT_GIF,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )
    total_s = sum(durations) / 1000.0
    print(
        f"Saved {OUT_GIF} ({OUT_GIF.stat().st_size / 1e6:.2f} MB, "
        f"{len(slides) - 1} photos + intro, {len(frames)} frames, ~{total_s:.1f}s)"
    )


if __name__ == "__main__":
    main()
