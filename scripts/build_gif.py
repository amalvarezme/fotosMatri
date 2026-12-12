import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "public" / "data" / "photos.json"
RAW_DIR = ROOT / "data" / "thumbs_raw"
OUT_GIF = ROOT / "public" / "resumen_boda.gif"

STORY_ORDER = [
    "Preparativos",
    "Detalles y decoración",
    "Ceremonia",
    "Familia y grupos",
    "Retrato novios",
    "Recepción y brindis",
    "Fiesta y baile",
]


def make_frame(img_path: Path, size=(640, 360)) -> Image.Image:
    with Image.open(img_path) as src:
        src = src.convert("RGB")
        # Ambient blurred background matching the frame aspect
        bg = ImageOps.fit(src, size, method=Image.Resampling.LANCZOS)
        bg = bg.filter(ImageFilter.GaussianBlur(radius=18))
        # Darken background slightly so foreground pops
        overlay = Image.new("RGB", size, (14, 13, 12))
        bg = Image.blend(bg, overlay, 0.42)

        # Foreground fitted inside frame preserving aspect ratio
        fg = src.copy()
        fg.thumbnail((size[0] - 28, size[1] - 28), Image.Resampling.LANCZOS)
        x = (size[0] - fg.width) // 2
        y = (size[1] - fg.height) // 2

        # Soft gold hairline border around foreground photo
        draw = ImageDraw.Draw(bg)
        draw.rectangle([x - 2, y - 2, x + fg.width + 1, y + fg.height + 1], outline=(217, 167, 106), width=1)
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
    print(f"Building animated GIF with {len(chosen)} highlights...")

    frames = []
    for p in chosen:
        img_path = RAW_DIR / f"{p['id']}.jpg"
        if not img_path.exists():
            continue
        frame = make_frame(img_path, size=(560, 320))
        frames.append(frame.convert("P", palette=Image.Palette.ADAPTIVE, colors=128))

    if not frames:
        raise RuntimeError("No frames created")

    # 1.8s per photo, looping forever
    frames[0].save(
        OUT_GIF,
        save_all=True,
        append_images=frames[1:],
        duration=1800,
        loop=0,
        optimize=True,
    )
    print(f"Saved {OUT_GIF} ({OUT_GIF.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
