"""Build public/resumen_boda.mp4 (1280x720 H.264) with intro + ALL 60 selected photos and smooth crossfades.

By default, synthesizes the original E-minor 6/8 wedding ballad from src/audio/balladSynth.ts
sized to match the entire video duration. You can also pass your own audio file via --audio.

Usage:
    /usr/bin/python3 scripts/build_video.py [--audio /path/to/music.mp3] [--ffmpeg /path/to/ffmpeg]
"""

import argparse
import json
import os
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np
from PIL import Image

from build_gif import (
    DATA_FILE,
    FRAME_SIZE,
    ROOT,
    fetch_all_highres,
    get_ordered_selected_photos,
    make_frame,
    make_title_frame,
)

OUT_MP4 = ROOT / "public" / "resumen_boda.mp4"
TITLE_SECONDS = 3.0
SLIDE_SECONDS = 2.0
FADE_SECONDS = 0.5
FPS = 30
SAMPLE_RATE = 44100

# Original slow 6/8 arpeggio progression matching src/audio/balladSynth.ts
CHORDS = [
    [82.41, 123.47, 164.81, 196.0, 246.94, 196.0],   # Em
    [65.41, 130.81, 164.81, 196.0, 246.94, 196.0],   # Cmaj7
    [98.0, 146.83, 196.0, 246.94, 293.66, 246.94],   # G
    [73.42, 146.83, 196.0, 220.0, 293.66, 220.0],    # Dsus4
    [82.41, 123.47, 164.81, 246.94, 329.63, 246.94], # Em
    [55.0, 110.0, 164.81, 196.0, 261.63, 196.0],     # Am7
    [65.41, 130.81, 164.81, 246.94, 261.63, 196.0],  # C
    [61.74, 123.47, 185.0, 220.0, 246.94, 185.0],    # B7sus4
]

MELODY = [
    329.63, None, None, 293.66, None, None,
    261.63, None, None, 246.94, None, None,
    293.66, None, None, 246.94, None, None,
    220.0, None, None, None, None, None,
    392.0, None, None, 329.63, None, None,
    261.63, None, None, 246.94, None, None,
    220.0, None, None, 196.0, None, None,
    185.0, None, None, None, None, None,
]


def _render_pluck(freq: float, dur: float, gain: float, warm: bool = False) -> np.ndarray:
    n = int(SAMPLE_RATE * dur)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    phase = 2.0 * np.pi * freq * t
    if warm:
        sig = np.sin(phase) + 0.18 * np.sin(2.0 * phase)
    else:
        sig = (
            np.sin(phase)
            + 0.34 * np.sin(2.0 * phase) * np.exp(-t * 2.2)
            + 0.14 * np.sin(3.0 * phase) * np.exp(-t * 3.8)
            + 0.05 * np.sin(4.0 * phase) * np.exp(-t * 5.2)
        )
    attack = np.minimum(1.0, t / 0.025)
    decay = np.exp(-t * (1.85 if warm else 1.45))
    return (sig * attack * decay * gain).astype(np.float64)


def _render_pad(freq: float, dur: float, gain: float) -> np.ndarray:
    n = int(SAMPLE_RATE * dur)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    sig = (
        0.55 * np.sin(2.0 * np.pi * freq * t)
        + 0.30 * np.sin(2.0 * np.pi * (freq * 1.003) * t)
        + 0.25 * np.sin(2.0 * np.pi * (freq * 2.0) * t)
        + 0.10 * np.sin(2.0 * np.pi * (freq * 3.0) * t)
    )
    attack = np.minimum(1.0, t / 0.55)
    release = np.minimum(1.0, (dur - t) / 0.65)
    env = np.clip(attack * release, 0.0, 1.0)
    return (sig * env * gain).astype(np.float64)


def synthesize_ballad_wav(out_path: Path, total_duration: float) -> Path:
    """Render a stereo 44.1 kHz WAV of the original E-minor 6/8 wedding ballad."""
    pad_tail = 1.0
    n_total = int(SAMPLE_RATE * (total_duration + pad_tail))
    left = np.zeros(n_total, dtype=np.float64)
    right = np.zeros(n_total, dtype=np.float64)

    step_sec = 0.46  # ~65 BPM dotted-quarter ballad feel
    bar_sec = step_sec * 6
    step = 0

    while step * step_sec < total_duration:
        t0 = step * step_sec
        start = int(t0 * SAMPLE_RATE)
        chord_idx = (step // 6) % len(CHORDS)
        note_idx = step % 6
        freq = CHORDS[chord_idx][note_idx]

        if note_idx == 0:
            pad = _render_pad(freq, bar_sec + 0.4, 0.11)
            end = min(n_total, start + len(pad))
            seg = pad[: end - start]
            left[start:end] += seg * 0.92
            right[start:end] += seg * 0.96

        pluck = _render_pluck(freq, 2.5 if note_idx == 0 else 1.75, 0.24 if note_idx == 0 else 0.16, warm=False)
        end = min(n_total, start + len(pluck))
        seg = pluck[: end - start]
        pan = 0.35 + 0.30 * (note_idx / 5.0)
        left[start:end] += seg * (1.0 - pan * 0.35)
        right[start:end] += seg * (0.65 + pan * 0.35)

        mel_freq = MELODY[step % len(MELODY)]
        if mel_freq is not None:
            mel = _render_pluck(mel_freq, 2.4, 0.16, warm=True)
            end = min(n_total, start + len(mel))
            seg = mel[: end - start]
            left[start:end] += seg * 0.88
            right[start:end] += seg * 0.94

        step += 1

    # Subtle stereo shimmer/reverb via multi-tap feedback delays
    taps = [(0.19, 0.22), (0.31, 0.16), (0.47, 0.11)]
    wet_l = left.copy()
    wet_r = right.copy()
    for delay_sec, level in taps:
        d = int(delay_sec * SAMPLE_RATE)
        if d < n_total:
            wet_l[d:] += right[:-d] * level
            wet_r[d:] += left[:-d] * level

    n_out = int(SAMPLE_RATE * total_duration)
    stereo = np.stack([wet_l[:n_out], wet_r[:n_out]], axis=1)

    peak = float(np.max(np.abs(stereo))) or 1.0
    stereo = stereo * (0.78 / peak)

    pcm = np.clip(stereo * 32767.0, -32767, 32767).astype(np.int16)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm.tobytes())
    return out_path


def find_ffmpeg(explicit: str | None) -> str:
    if explicit:
        return explicit
    env_bin = os.environ.get("FFMPEG_BIN")
    if env_bin:
        return env_bin
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    raise SystemExit(
        "ffmpeg no está instalado en este sistema. Instálalo (p. ej. `sudo apt install ffmpeg`) o pasa `--ffmpeg /ruta/a/ffmpeg`."
    )


def main():
    parser = argparse.ArgumentParser(description="Build 1280x720 MP4 with intro + all 60 photos and crossfades.")
    parser.add_argument(
        "--audio",
        type=Path,
        default=None,
        help="Optional path to an audio file (MP3/M4A/WAV). Defaults to synthesized wedding ballad.",
    )
    parser.add_argument("--ffmpeg", type=str, default=None, help="Optional path to ffmpeg binary.")
    parser.add_argument("--out", type=Path, default=OUT_MP4, help="Output MP4 path.")
    parser.add_argument("--title-seconds", type=float, default=TITLE_SECONDS)
    parser.add_argument("--slide-seconds", type=float, default=SLIDE_SECONDS)
    parser.add_argument("--fade-seconds", type=float, default=FADE_SECONDS)
    args = parser.parse_args()

    ffmpeg = find_ffmpeg(args.ffmpeg)
    if args.audio is not None and not args.audio.exists():
        raise SystemExit(f"No se encontró el archivo de audio: {args.audio}")

    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    chosen = get_ordered_selected_photos(data)
    print(f"Building {FRAME_SIZE[0]}x{FRAME_SIZE[1]} MP4 with intro + all {len(chosen)} photos and {args.fade_seconds}s crossfades...")

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        items = fetch_all_highres(chosen, tmp_dir)
        print(f"  Fetched {len(items)}/{len(chosen)} high-res images.")

        slides: list[tuple[np.ndarray, int]] = []
        title_frames = max(1, round(args.title_seconds * FPS))
        slide_frames = max(1, round(args.slide_seconds * FPS))
        fade_frames = max(0, round(args.fade_seconds * FPS))

        slides.append((np.asarray(make_title_frame(size=FRAME_SIZE), dtype=np.uint8), title_frames))
        for p, img_path in items:
            slides.append((np.asarray(make_frame(img_path, size=FRAME_SIZE), dtype=np.uint8), slide_frames))

        if len(slides) <= 1:
            raise RuntimeError("No photo slides created")

        total_frames = sum(n for _, n in slides) + fade_frames * (len(slides) - 1)
        total_duration = total_frames / FPS
        fade_out_start = max(0.0, total_duration - 2.5)
        print(f"  Timeline: {len(slides) - 1} photos + intro, {total_frames} frames (~{total_duration:.1f}s)")

        if args.audio is not None:
            audio_path = args.audio
            print(f"  Audio: {audio_path}")
        else:
            audio_path = synthesize_ballad_wav(tmp_dir / "ballad.wav", total_duration)
            print(f"  Audio: synthesized E-minor 6/8 ballad ({total_duration:.1f}s)")

        w, h = FRAME_SIZE
        cmd = [
            ffmpeg,
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{w}x{h}",
            "-r",
            str(FPS),
            "-i",
            "-",
            "-stream_loop",
            "-1",
            "-i",
            str(audio_path),
            "-t",
            f"{total_duration:.3f}",
            "-vf",
            "format=yuv420p",
            "-af",
            f"afade=t=in:st=0:d=1.5,afade=t=out:st={fade_out_start:.3f}:d=2.5",
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "21",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-shortest",
            "-movflags",
            "+faststart",
            str(args.out),
        ]

        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        assert proc.stdin is not None
        try:
            for idx, (arr, hold_n) in enumerate(slides):
                raw_bytes = arr.tobytes()
                for _ in range(hold_n):
                    proc.stdin.write(raw_bytes)
                if idx + 1 < len(slides) and fade_frames > 0:
                    a_f = arr.astype(np.float32)
                    b_f = slides[idx + 1][0].astype(np.float32)
                    for step in range(1, fade_frames + 1):
                        alpha = step / (fade_frames + 1)
                        blended = np.clip(a_f * (1.0 - alpha) + b_f * alpha, 0, 255).astype(np.uint8)
                        proc.stdin.write(blended.tobytes())
        finally:
            proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"ffmpeg failed with exit code {ret}")

        print(f"Saved {args.out} ({args.out.stat().st_size / 1e6:.2f} MB, {len(slides) - 1} photos + intro, ~{total_duration:.1f}s)")


if __name__ == "__main__":
    main()
