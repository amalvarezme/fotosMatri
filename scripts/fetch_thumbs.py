import concurrent.futures
import json
import os
import re
import time
from pathlib import Path

import gdown
import requests
from PIL import Image

FOLDER_URL = "https://drive.google.com/drive/folders/1Cq6RKJcSRHILzEzNdkZ8gqJJH1_lqYgs"
ROOT = Path(__file__).resolve().parent.parent
META_FILE = ROOT / "scripts" / "drive_files.json"
RAW_DIR = ROOT / "data" / "thumbs_raw"
WEB_DIR = ROOT / "public" / "thumbs"

RAW_DIR.mkdir(parents=True, exist_ok=True)
WEB_DIR.mkdir(parents=True, exist_ok=True)


def infer_series(name: str) -> str:
    if name.startswith("A&A"):
        return "A&A"
    if name.startswith("BodaA&A"):
        return "BodaA&A"
    if name.startswith("Familia"):
        return "Familia"
    prefix = re.split(r"[\s_\-.]", name)[0]
    return prefix or "Otros"


def load_or_fetch_list():
    if META_FILE.exists():
        data = json.loads(META_FILE.read_text(encoding="utf-8"))
        if data:
            print(f"Loaded {len(data)} entries from {META_FILE}")
            return data

    print("Listing Drive folder...")
    files = gdown.download_folder(FOLDER_URL, skip_download=True, quiet=True)
    data = []
    for f in files:
        name = Path(f.path).name
        data.append(
            {
                "id": f.id,
                "name": name,
                "path": f.path,
                "series": infer_series(name),
            }
        )
    data.sort(key=lambda x: x["name"])
    META_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {len(data)} entries to {META_FILE}")
    return data


def download_one(item):
    fid = item["id"]
    raw_path = RAW_DIR / f"{fid}.jpg"
    web_path = WEB_DIR / f"{fid}.webp"

    if raw_path.exists() and web_path.exists() and raw_path.stat().st_size > 1000 and web_path.stat().st_size > 500:
        return (fid, True, "cached")

    urls = [
        f"https://lh3.googleusercontent.com/d/{fid}=w512",
        f"https://drive.google.com/thumbnail?id={fid}&sz=w512",
    ]
    last_err = None
    for attempt in range(4):
        url = urls[attempt % len(urls)]
        try:
            r = requests.get(url, timeout=25, headers={"User-Agent": "Mozilla/5.0"})
            if r.status_code == 200 and r.headers.get("Content-Type", "").startswith("image"):
                raw_path.write_bytes(r.content)
                with Image.open(raw_path) as im:
                    im = im.convert("RGB")
                    im.thumbnail((320, 320), Image.Resampling.LANCZOS)
                    im.save(web_path, format="WEBP", quality=76, method=4)
                return (fid, True, "ok")
            last_err = f"HTTP {r.status_code} {r.headers.get('Content-Type')}"
        except Exception as e:
            last_err = str(e)
        time.sleep(0.8 * (attempt + 1))
    return (fid, False, last_err or "unknown error")


def main():
    items = load_or_fetch_list()
    total = len(items)
    series_counts = {}
    for it in items:
        series_counts[it["series"]] = series_counts.get(it["series"], 0) + 1
    print("Series breakdown:", series_counts)

    ok = 0
    failed = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(download_one, it) for it in items]
        for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            fid, success, msg = fut.result()
            if success:
                ok += 1
            else:
                failed.append((fid, msg))
            if i % 100 == 0 or i == total:
                print(f"Progress: {i}/{total} (ok={ok}, failed={len(failed)})", flush=True)

    if failed:
        print(f"Failed ({len(failed)}):", failed[:10])
    web_bytes = sum(p.stat().st_size for p in WEB_DIR.glob("*.webp"))
    print(f"Done. WebP thumbs size: {web_bytes / 1e6:.2f} MB across {len(list(WEB_DIR.glob('*.webp')))} files")


if __name__ == "__main__":
    main()
