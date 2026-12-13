import json
import tempfile
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "public" / "data" / "photos.json"
RAW_DIR = ROOT / "data" / "thumbs_raw"
OUT_GIF = ROOT / "public" / "resumen_boda.gif"

GIF_SIZE = (1280, 720)
GIF_COLORS = 256
GIF_FRAME_DURATION_MS = 1800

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
    print(f"Building {GIF_SIZE[0]}x{GIF_SIZE[1]} animated GIF ({GIF_COLORS} colors) with {len(chosen)} highlights...")

    frames = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        for p in chosen:
            img_path = fetch_highres(p, tmp_dir)
            if not img_path.exists():
                print(f"  Skipping missing {p['name']}")
                continue
            with Image.open(img_path) as im:
                w, h = im.size
            print(f"  Frame {len(frames) + 1}/{len(chosen)}: {p['name']} ({w}x{h})")
            frame = make_frame(img_path, size=GIF_SIZE)
            frames.append(
                frame.quantize(
                    colors=GIF_COLORS,
                    method=Image.Quantize.MEDIANCUT,
                    dither=Image.Dither.FLOYDSTEINBERG,
                )
            )

    if not frames:
        raise RuntimeError("No frames created")

    # 1.8s per photo, looping forever
    frames[0].save(
        OUT_GIF,
        save_all=True,
        append_images=frames[1:],
        duration=GIF_FRAME_DURATION_MS,
        loop=0,
        optimize=True,
    )
    print(f"Saved {OUT_GIF} ({OUT_GIF.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
