import concurrent.futures
import json
import re
import time
from datetime import datetime
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
META_FILE = ROOT / "scripts" / "drive_files.json"
OUT_FILE = ROOT / "scripts" / "photo_dates.json"

DATE_RE = re.compile(rb"(20\d{2}):(0[1-9]|1[0-2]):(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d)")


def parse_best_exif_date(raw: bytes):
    matches = [m.group(0).decode("ascii") for m in DATE_RE.finditer(raw)]
    if not matches:
        return None
    # In JPEG EXIF, tag order is typically [ModifyDate, DateTimeOriginal, DateTimeDigitized]
    # Prefer the earliest plausible timestamp (actual capture time rather than later export/edit date).
    parsed = []
    for s in matches:
        try:
            dt = datetime.strptime(s, "%Y:%m:%d %H:%M:%S")
            parsed.append(dt)
        except ValueError:
            continue
    if not parsed:
        return None
    return min(parsed)


def fetch_one(item):
    fid = item["id"]
    url = f"https://drive.google.com/uc?export=download&id={fid}"
    for attempt in range(3):
        try:
            r = requests.get(
                url,
                headers={"Range": "bytes=0-98303", "User-Agent": "Mozilla/5.0"},
                allow_redirects=True,
                timeout=20,
            )
            if r.status_code in (200, 206) and r.content:
                dt = parse_best_exif_date(r.content)
                if dt:
                    return fid, dt.isoformat(), True
                return fid, None, True
        except Exception:
            time.sleep(0.5 * (attempt + 1))
    return fid, None, False


def main():
    items = json.loads(META_FILE.read_text(encoding="utf-8"))
    # Keep existing cache if present
    cache = {}
    if OUT_FILE.exists():
        cache = json.loads(OUT_FILE.read_text(encoding="utf-8"))

    todo = [it for it in items if it["id"] not in cache or cache[it["id"]] is None]
    print(f"Total items: {len(items)}, cached: {len(items) - len(todo)}, fetching: {len(todo)}")

    ok = 0
    found = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
        futs = [ex.submit(fetch_one, it) for it in todo]
        for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            fid, iso, success = fut.result()
            if success:
                ok += 1
            if iso:
                found += 1
                cache[fid] = iso
            elif fid not in cache:
                cache[fid] = None
            if i % 100 == 0 or i == len(todo):
                print(f"Progress: {i}/{len(todo)} (ok={ok}, with_date={found})", flush=True)

    OUT_FILE.write_text(json.dumps(cache, indent=2, ensure_ascii=False), encoding="utf-8")
    total_found = sum(1 for v in cache.values() if v)
    print(f"Saved {OUT_FILE}: {total_found}/{len(items)} photos have EXIF date/time")


if __name__ == "__main__":
    main()
