import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import open_clip
import torch
import umap
from PIL import Image
from sklearn.cluster import KMeans
from sklearn.preprocessing import StandardScaler, normalize

ROOT = Path(__file__).resolve().parent.parent
META_FILE = ROOT / "scripts" / "drive_files.json"
DATES_FILE = ROOT / "scripts" / "photo_dates.json"
RAW_DIR = ROOT / "data" / "thumbs_raw"
WEB_DIR = ROOT / "public" / "thumbs"
OUT_DIR = ROOT / "public" / "data"
OUT_FILE = OUT_DIR / "photos.json"
FOLDER_URL = "https://drive.google.com/drive/folders/1Cq6RKJcSRHILzEzNdkZ8gqJJH1_lqYgs"

# Off-topic outlier photos excluded from the wedding UMAP
EXCLUDED_NAMES = {
    "Familia_31.JPG", "Familia_32.JPG", "Familia_33.JPG", "Familia_34.JPG",
    "Familia_35.JPG", "Familia_36.JPG", "Familia_37.JPG", "Familia_39.JPG",
    "Familia_40.JPG", "Familia_41.JPG", "Familia_42.JPG", "Familia_43.JPG",
    "Familia_46.JPG", "Familia_47.JPG", "Familia_48.JPG", "Familia_49.JPG",
    "Familia_50.JPG",
}

OUT_DIR.mkdir(parents=True, exist_ok=True)

# Zero-shot labels for Spanish wedding gallery categorization
CATEGORY_PROMPTS = [
    ("Ceremonia", "wedding ceremony altar vows bride and groom exchange rings church or outdoor arch"),
    ("Retrato novios", "romantic portrait of bride and groom couple posing together wedding photography"),
    ("Familia y grupos", "large group photo of wedding guests family and friends smiling posing together"),
    ("Fiesta y baile", "wedding party reception dance floor people dancing celebrating lights night"),
    ("Recepción y brindis", "wedding reception dinner table toast champagne glasses speeches guests seated"),
    ("Detalles y decoración", "wedding details bouquet flowers rings cake table centerpiece invitation decor"),
    ("Preparativos", "bride or groom getting ready wedding dress suit shoes makeup preparation"),
]


def compute_quality(img_path: Path):
    with Image.open(img_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        gray = np.asarray(rgb.convert("L"), dtype=np.float32)

    # Sharpness via discrete 2D Laplacian variance
    if gray.shape[0] > 2 and gray.shape[1] > 2:
        lap = (
            -4.0 * gray[1:-1, 1:-1]
            + gray[:-2, 1:-1]
            + gray[2:, 1:-1]
            + gray[1:-1, :-2]
            + gray[1:-1, 2:]
        )
        sharp = float(lap.var())
    else:
        sharp = 0.0

    # Exposure balance: peak near mean brightness ~125
    mean_lum = float(gray.mean())
    exposure = max(0.0, 1.0 - abs(mean_lum - 128.0) / 128.0)

    # Contrast via RMS std
    contrast = min(1.0, float(gray.std()) / 64.0)
    return sharp, exposure, contrast, w, h


def robust_norm(arr: np.ndarray) -> np.ndarray:
    lo, hi = np.percentile(arr, [5, 95])
    if hi - lo < 1e-8:
        return np.zeros_like(arr, dtype=np.float32)
    return np.clip((arr - lo) / (hi - lo), 0.0, 1.0).astype(np.float32)


def main():
    items = json.loads(META_FILE.read_text(encoding="utf-8"))
    valid_items = []
    for it in items:
        if it["name"] in EXCLUDED_NAMES:
            continue
        raw_path = RAW_DIR / f"{it['id']}.jpg"
        web_path = WEB_DIR / f"{it['id']}.webp"
        if raw_path.exists() and web_path.exists():
            valid_items.append(it)
    print(f"Processing {len(valid_items)}/{len(items)} valid photos...")

    # 1. Quality metrics (sharpness, exposure, contrast)
    sharps, exposures, contrasts, dims = [], [], [], []
    for it in valid_items:
        s, e, c, w, h = compute_quality(RAW_DIR / f"{it['id']}.jpg")
        sharps.append(np.log1p(max(0.0, s)))
        exposures.append(e)
        contrasts.append(c)
        dims.append((w, h))

    sharp_n = robust_norm(np.array(sharps, dtype=np.float32))
    exp_n = np.array(exposures, dtype=np.float32)
    con_n = np.array(contrasts, dtype=np.float32)

    # 2. CLIP embeddings
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"Loading OpenCLIP ViT-B-32 on {device}...")
    model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained="laion2b_s34b_b79k")
    model = model.to(device).eval()
    tokenizer = open_clip.get_tokenizer("ViT-B-32")

    # Zero-shot text features
    text_tokens = tokenizer([p[1] for p in CATEGORY_PROMPTS]).to(device)
    with torch.no_grad():
        text_features = model.encode_text(text_tokens)
        text_features = text_features / text_features.norm(dim=-1, keepdim=True)

    batch_size = 64
    emb_list = []
    for start in range(0, len(valid_items), batch_size):
        batch_items = valid_items[start : start + batch_size]
        imgs = []
        for it in batch_items:
            with Image.open(RAW_DIR / f"{it['id']}.jpg") as im:
                imgs.append(preprocess(im.convert("RGB")))
        tensor = torch.stack(imgs).to(device)
        with torch.no_grad():
            feats = model.encode_image(tensor)
            feats = feats / feats.norm(dim=-1, keepdim=True)
            emb_list.append(feats.cpu().numpy())
        if (start + batch_size) % 256 == 0 or start + batch_size >= len(valid_items):
            print(f"Embedded {min(start + batch_size, len(valid_items))}/{len(valid_items)}", flush=True)

    embeddings = np.vstack(emb_list).astype(np.float32)
    embeddings_norm = normalize(embeddings)

    # Zero-shot category assignment
    sims = embeddings_norm @ text_features.cpu().numpy().T
    cat_indices = sims.argmax(axis=1)
    categories = [CATEGORY_PROMPTS[i][0] for i in cat_indices]

    # CLIP semantic people/smiling/sharp-portrait bonus (more robust than Haar on candid wedding photos)
    bonus_prompts = [
        "clear smiling human faces portrait bride groom guests looking at camera",
        "no people empty room blurry out of focus dark motion blur",
    ]
    with torch.no_grad():
        bonus_tok = tokenizer(bonus_prompts).to(device)
        bonus_feat = model.encode_text(bonus_tok)
        bonus_feat = bonus_feat / bonus_feat.norm(dim=-1, keepdim=True)
    b_sims = embeddings_norm @ bonus_feat.cpu().numpy().T
    face_bonus = robust_norm(b_sims[:, 0] - b_sims[:, 1])
    face_counts = [1 if fb > 0.55 else 0 for fb in face_bonus]
    quality = 0.45 * sharp_n + 0.20 * exp_n + 0.15 * con_n + 0.20 * face_bonus

    # Zero-shot animal/pet score for post-wedding-at-home photos
    pet_prompts = [
        "happy couple or family at home with pet dog or cat animal in the photo",
        "people posing with no dogs cats pets or animals",
    ]
    with torch.no_grad():
        pet_tok = tokenizer(pet_prompts).to(device)
        pet_feat = model.encode_text(pet_tok)
        pet_feat = pet_feat / pet_feat.norm(dim=-1, keepdim=True)
    p_sims = embeddings_norm @ pet_feat.cpu().numpy().T
    pet_scores = robust_norm(p_sims[:, 0] - p_sims[:, 1])

    # 3. Combine CLIP visual embeddings with standardized date/time features for UMAP 2D
    dates_map = {}
    if DATES_FILE.exists():
        dates_map = json.loads(DATES_FILE.read_text(encoding="utf-8"))

    timestamps = []
    hours = []
    captured_strs = []
    for it in valid_items:
        iso = dates_map.get(it["id"])
        captured_strs.append(iso)
        if iso:
            dt = datetime.fromisoformat(iso)
            timestamps.append(dt.timestamp())
            hours.append(dt.hour + dt.minute / 60.0 + dt.second / 3600.0)
        else:
            timestamps.append(np.nan)
            hours.append(np.nan)

    ts_arr = np.array(timestamps, dtype=np.float64)
    hr_arr = np.array(hours, dtype=np.float64)
    valid_ts = np.isfinite(ts_arr)
    n_with_date = int(valid_ts.sum())
    print(f"EXIF timestamps available for {n_with_date}/{len(valid_items)} photos")

    if n_with_date > 0:
        med_ts = float(np.nanmedian(ts_arr))
        med_hr = float(np.nanmedian(hr_arr))
        ts_filled = np.where(valid_ts, ts_arr, med_ts)
        hr_filled = np.where(valid_ts, hr_arr, med_hr)
        # Robustly standardize linear timeline so a different day doesn't dominate intra-wedding hours
        ts_scaled = StandardScaler().fit_transform(ts_filled.reshape(-1, 1))
        ts_scaled = np.clip(ts_scaled, -2.5, 2.5)
        # Cyclical time-of-day encoding (captures ceremony afternoon vs reception evening vs night party)
        angle = 2.0 * np.pi * (hr_filled / 24.0)
        hr_sin = np.sin(angle).reshape(-1, 1)
        hr_cos = np.cos(angle).reshape(-1, 1)
        time_feats = np.hstack([ts_scaled * 0.45, hr_sin * 0.35, hr_cos * 0.35]).astype(np.float32)
        umap_input = normalize(np.hstack([embeddings_norm, time_feats]))
        print("UMAP input: CLIP visual embeddings + weighted date/time features")
    else:
        umap_input = embeddings_norm

    print("Computing UMAP 2D projection (n_neighbors=40)...")
    reducer = umap.UMAP(
        n_components=2,
        n_neighbors=40,
        min_dist=0.18,
        metric="cosine",
        random_state=42,
    )
    coords = reducer.fit_transform(umap_input)

    # Apply StandardScaler independently on X and Y to balance both axes,
    # then symmetrically center and fill [-0.92, 0.92].
    scaler = StandardScaler()
    coords_std = scaler.fit_transform(coords)
    c_min = coords_std.min(axis=0)
    c_max = coords_std.max(axis=0)
    center = (c_min + c_max) / 2.0
    half_span = np.maximum((c_max - c_min) / 2.0, 1e-6)
    coords_norm = ((coords_std - center) / half_span) * 0.92
    print(
        f"UMAP raw std=({coords.std(axis=0)[0]:.3f}, {coords.std(axis=0)[1]:.3f}) -> "
        f"StandardScaler centered bounds: x=[{coords_norm[:,0].min():.3f}, {coords_norm[:,0].max():.3f}], "
        f"y=[{coords_norm[:,1].min():.3f}, {coords_norm[:,1].max():.3f}]"
    )

    # 4. 60 diverse representative picks prioritizing:
    # Retrato novios, Familia y grupos, Preparativos, Ceremonia, Fiesta y baile
    n_picks = min(60, len(valid_items))
    print(f"Selecting {n_picks} representative photos (prioritizing key wedding moments)...")
    km60 = KMeans(n_clusters=n_picks, n_init=20, random_state=42)
    fine_labels = km60.fit_predict(embeddings_norm)
    centers60 = normalize(km60.cluster_centers_)

    PRIORITY_WEIGHT = {
        "Retrato novios": 1.0,
        "Ceremonia": 1.0,
        "Familia y grupos": 1.0,
        "Fiesta y baile": 0.95,
        "Preparativos": 0.9,
        "Recepción y brindis": 0.45,
        "Detalles y decoración": 0.35,
    }
    CATEGORY_QUOTAS = {
        "Familia y grupos": 12,
        "Retrato novios": 14,
        "Ceremonia": 12,
        "Fiesta y baile": 10,
        "Preparativos": 9,
        "Recepción y brindis": 2,
        "Detalles y decoración": 1,
    }

    # First, pick best representative per fine cluster (visual diversity)
    cluster_best = {}
    for c in range(n_picks):
        idxs = np.where(fine_labels == c)[0]
        if len(idxs) == 0:
            continue
        cent_sim = embeddings_norm[idxs] @ centers60[c]
        cs_min, cs_max = cent_sim.min(), cent_sim.max()
        cent_n = (cent_sim - cs_min) / (cs_max - cs_min + 1e-8)
        cat_w = np.array([PRIORITY_WEIGHT.get(categories[i], 0.5) for i in idxs], dtype=np.float32)
        combined = 0.36 * cent_n + 0.36 * quality[idxs] + 0.14 * face_bonus[idxs] + 0.14 * cat_w
        best_local = int(np.argmax(combined))
        best_idx = int(idxs[best_local])
        cluster_best[c] = (float(combined[best_local]), best_idx)

    selected_idx = set()
    chosen_list = []

    # Step A: Guarantee at least 6 post-wedding-at-home photos (series == "Familia" / 2026-10-26),
    # prioritizing those with dogs/cats/pets + highest visual quality.
    post_wedding_idxs = [i for i, it in enumerate(valid_items) if it["series"] == "Familia"]
    if post_wedding_idxs:
        post_ranked = sorted(
            [
                (0.55 * float(pet_scores[i]) + 0.45 * float(quality[i]), i)
                for i in post_wedding_idxs
            ],
            reverse=True,
        )
        for sc, idx in post_ranked[:6]:
            selected_idx.add(idx)
            chosen_list.append((sc + 0.25, idx))
        print(
            "Forced post-wedding (Familia) picks:",
            [(valid_items[idx]["name"], round(float(pet_scores[idx]), 2), round(float(quality[idx]), 2)) for _, idx in post_ranked[:6]],
        )

    # Step B: Fill priority quotas using diverse cluster representatives first, then highest-quality remaining photos
    for cat, quota in CATEGORY_QUOTAS.items():
        if quota <= 0:
            continue
        already_in_cat = sum(1 for i in selected_idx if categories[i] == cat)
        target_for_cat = max(quota, already_in_cat)
        # Cluster reps of this category
        rep_candidates = sorted(
            [(sc, idx) for sc, idx in cluster_best.values() if categories[idx] == cat and idx not in selected_idx],
            reverse=True,
        )
        picked_for_cat = already_in_cat
        for sc, idx in rep_candidates:
            if picked_for_cat >= target_for_cat or len(selected_idx) >= n_picks:
                break
            selected_idx.add(idx)
            chosen_list.append((sc + 0.25 * float(quality[idx]), idx))
            picked_for_cat += 1

        # If category needs more picks to reach its quota, take best remaining photos in that category
        if picked_for_cat < target_for_cat and len(selected_idx) < n_picks:
            extra_candidates = sorted(
                [(float(quality[i] + 0.2 * face_bonus[i]), i) for i in range(len(valid_items)) if categories[i] == cat and i not in selected_idx],
                reverse=True,
            )
            for sc, idx in extra_candidates:
                if picked_for_cat >= target_for_cat or len(selected_idx) >= n_picks:
                    break
                selected_idx.add(idx)
                chosen_list.append((sc, idx))
                picked_for_cat += 1

    # Top up to n_picks if still short
    if len(selected_idx) < n_picks:
        rest = sorted(
            [(float(quality[i] + 0.15 * PRIORITY_WEIGHT.get(categories[i], 0.5)), i) for i in range(len(valid_items)) if i not in selected_idx],
            reverse=True,
        )
        for sc, idx in rest:
            if len(selected_idx) >= n_picks:
                break
            selected_idx.add(idx)
            chosen_list.append((sc, idx))

    chosen_list.sort(reverse=True)
    pick_rank_map = {idx: rank for rank, (_, idx) in enumerate(chosen_list, 1)}
    picked_cat_summary = {}
    for idx in selected_idx:
        picked_cat_summary[categories[idx]] = picked_cat_summary.get(categories[idx], 0) + 1
    print("Initial 60 picks breakdown:", picked_cat_summary)

    # Broad clusters (k=8) for optional color mode
    km_broad = KMeans(n_clusters=8, n_init=15, random_state=42)
    broad_labels = km_broad.fit_predict(embeddings_norm)

    # Build output JSON
    cat_counts = {}
    series_counts = {}
    photos = []
    for i, it in enumerate(valid_items):
        w, h = dims[i]
        cat = categories[i]
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        series_counts[it["series"]] = series_counts.get(it["series"], 0) + 1
        photos.append(
            {
                "id": it["id"],
                "name": it["name"],
                "series": it["series"],
                "x": round(float(coords_norm[i, 0]), 5),
                "y": round(float(coords_norm[i, 1]), 5),
                "cluster": int(broad_labels[i]),
                "fineCluster": int(fine_labels[i]),
                "category": cat,
                "selected": i in selected_idx,
                "pickRank": pick_rank_map.get(i),
                "score": round(float(quality[i]), 4),
                "sharpness": round(float(sharp_n[i]), 4),
                "faces": int(face_counts[i]),
                "aspect": round(float(w / max(h, 1)), 4),
                "thumb": f"thumbs/{it['id']}.webp",
                "previewUrl": f"https://drive.google.com/thumbnail?id={it['id']}&sz=w1600",
                "driveUrl": f"https://drive.google.com/file/d/{it['id']}/view",
                "capturedAt": captured_strs[i],
            }
        )

    payload = {
        "title": "Boda Angie & Andrés",
        "subtitle": "Explorador UMAP de 882 fotografías y selección curada de 60 momentos",
        "folderUrl": FOLDER_URL,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "total": len(photos),
        "defaultSelectedCount": len(selected_idx),
        "series": [{"name": k, "count": v} for k, v in sorted(series_counts.items())],
        "categories": [{"name": p[0], "count": cat_counts.get(p[0], 0)} for p in CATEGORY_PROMPTS if cat_counts.get(p[0], 0) > 0],
        "photos": photos,
    }

    OUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT_FILE} ({OUT_FILE.stat().st_size / 1e3:.1f} KB)")
    print(f"Selected: {len(selected_idx)} | Categories: {cat_counts}")


if __name__ == "__main__":
    main()
