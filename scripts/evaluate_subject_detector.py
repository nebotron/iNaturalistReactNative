#!/usr/bin/env python3
"""
Evaluate and tune the iNaturalist subject detector using exported crop feedback.

Reads the crop feedback JSON (crop_training.json, pulled from Firebase via
scripts/pull_logs.py), downloads the original images, re-runs subject detection,
and evaluates how well
different padding values and detection strategies match the crops you actually chose.

Score = IoU of the AI crop with the crop you chose (0–1, higher = better),
counting only the part of each crop inside the image: the chosen crop is
logged clipped to the image, and a letterboxed AI crop shows no pixels past
its edges either.
Recall and precision are reported alongside it as diagnostics:
  recall    = fraction of the ground-truth crop (shrunk 8% per side) covered
              by the AI crop (must be ≈1.0 — the AI crop should always
              contain the subject)
  precision = fraction of the AI crop's square viewport that overlaps with
              ground truth (tightness; penalizes letterboxing; 1.0 = perfect fit)


Two detection algorithms are compared:
  current  — union of all detections (human ∪ animal ∪ all saliency objects)
             mirrors the current ImageCropper.m behaviour
  improved — if a human or animal is found, use only those boxes;
             fall back to saliency only when nothing is detected

Backends:
  yolo    — YOLOv8n + spectral-residual saliency (runs on Linux/macOS)
             pip install ultralytics pillow opencv-python-headless
  vision  — Apple Vision framework via PyObjC (macOS only)
             pip install pyobjc

Usage:
    python3 scripts/evaluate_subject_detector.py
    python3 scripts/evaluate_subject_detector.py crop_training.json
    python3 scripts/evaluate_subject_detector.py crop_feedback.json \\
        --backend vision --photos-dir ~/Desktop/inat-photos
    python3 scripts/evaluate_subject_detector.py crop_training.json \\
        --paddings 0.05,0.10,0.15,0.20,0.25,0.30

When no file is given the crop log is fetched live from Firebase Realtime
Database using CROP_LOG_FIREBASE_URL from .env.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

# ---------------------------------------------------------------------------
# Pure-Python helpers — replicate subjectBoundsToNormalizedCrop.ts
# ---------------------------------------------------------------------------

@dataclass
class Crop:
    x: float
    y: float
    w: float
    h: float


def clamp_crop(x: float, y: float, w: float, h: float,
               min_frac: float = 0.05) -> Crop:
    w = max(min_frac, min(1.0, w))
    h = max(min_frac, min(1.0, h))
    x = max(0.0, min(1.0 - w, x))
    y = max(0.0, min(1.0 - h, y))
    return Crop(x, y, w, h)


def bounds_to_crop(bx: float, by: float, bw: float, bh: float,
                   padding: float,
                   image_width: int = 0, image_height: int = 0) -> Crop:
    """Exact replica of subjectBoundsToNormalizedCrop.ts.

    When the padded subject exceeds the image dimensions, w or h may be > 1
    and x or y may be negative (letterbox case — caller shows black bars,
    split evenly because the crop is centred on the image, not the subject).
    """
    if bw <= 0 or bh <= 0:
        return Crop(0, 0, 1, 1)
    if image_width > 0 and image_height > 0:
        padded_w = bw * (1 + padding)
        padded_h = bh * (1 + padding)
        # No longer clamped to image dimensions — very large subjects letterbox.
        pixel_side = max(padded_w * image_width, padded_h * image_height)
        w = pixel_side / image_width
        h = pixel_side / image_height
        cx = bx + bw / 2
        cy = by + bh / 2
        # Clamp only when the crop fits within the image; letterbox around
        # the image's centre when it does not.
        x = (max(0.0, min(1.0 - w, cx - w / 2)) if w <= 1.0
             else (1.0 - w) / 2)
        y = (max(0.0, min(1.0 - h, cy - h / 2)) if h <= 1.0
             else (1.0 - h) / 2)
        return Crop(x, y, w, h)
    # Fallback when image dimensions are unavailable (normalized-space squaring)
    pad_w = bw * padding
    pad_h = bh * padding
    x = bx - pad_w / 2
    y = by - pad_h / 2
    w = bw + pad_w
    h = bh + pad_h
    side = max(w, h)
    cx = x + w / 2
    cy = y + h / 2
    x = cx - side / 2
    y = cy - side / 2
    return clamp_crop(x, y, side, side)


def intersection_area(a: Crop, b: Crop) -> float:
    x1 = max(a.x, b.x)
    y1 = max(a.y, b.y)
    x2 = min(a.x + a.w, b.x + b.w)
    y2 = min(a.y + a.h, b.y + b.h)
    if x2 <= x1 or y2 <= y1:
        return 0.0
    return (x2 - x1) * (y2 - y1)


def iou(a: Crop, b: Crop) -> float:
    inter = intersection_area(a, b)
    union = a.w * a.h + b.w * b.h - inter
    return inter / union if union > 0 else 0.0


RECALL_TRUTH_SHRINK = 0.08  # shrink ground truth 8% per side when scoring recall


def shrink_crop(c: Crop, frac: float = RECALL_TRUTH_SHRINK) -> Crop:
    """Inset a crop by `frac` of its own width/height on each side."""
    dx = c.w * frac
    dy = c.h * frac
    return Crop(c.x + dx, c.y + dy, max(0.0, c.w - 2 * dx), max(0.0, c.h - 2 * dy))


def recall(pred: Crop, truth: Crop) -> float:
    """Fraction of the (slightly shrunk) ground-truth crop covered by the predicted crop."""
    shrunk = shrink_crop(truth)
    truth_area = shrunk.w * shrunk.h
    if truth_area <= 0:
        return 0.0
    return intersection_area(pred, shrunk) / truth_area


def precision(pred: Crop, truth: Crop) -> float:
    """Fraction of the predicted crop's *square viewport* that overlaps with ground truth.

    The on-device viewport is always square, so a pred box whose w != h
    (i.e. would letterbox) is scored against the larger square it actually
    occupies on screen, not the smaller raw w*h product.
    """
    side = max(pred.w, pred.h)
    pred_area = side * side
    if pred_area <= 0:
        return 0.0
    return intersection_area(pred, truth) / pred_area


def clip_to_image(c: Crop) -> Crop:
    """The part of a crop inside the image — what a letterboxed crop shows."""
    x1, y1 = max(0.0, c.x), max(0.0, c.y)
    x2, y2 = min(1.0, c.x + c.w), min(1.0, c.y + c.h)
    return Crop(x1, y1, max(0.0, x2 - x1), max(0.0, y2 - y1))


def crop_score(pred: Crop, truth: Crop) -> float:
    """IoU with the chosen crop: rewards tight crops of small subjects as much as
    full coverage, which a recall-weighted score did not.

    Only pixels inside the image count. The chosen crop is logged as the
    visible square intersected with the image (imageZoomTransformToNormalizedRect
    clamps it to [0, 1]), so a predicted square that runs past the image edge
    is clipped the same way; otherwise its off-image letterbox area would
    count against it although the user sees exactly the same pixels."""
    return iou(clip_to_image(pred), truth)


# ---------------------------------------------------------------------------
# YOLO + spectral saliency detection backend (Linux / macOS)
# ---------------------------------------------------------------------------

# COCO class IDs that count as "animals" for iNaturalist purposes.
# Covers the species Apple's VNRecognizeAnimalsRequest targets plus common wildlife.
_YOLO_ANIMAL_CLASSES = {
    14,  # bird
    15,  # cat
    16,  # dog
    17,  # horse
    18,  # sheep
    19,  # cow
    20,  # elephant
    21,  # bear
    22,  # zebra
    23,  # giraffe
}
_YOLO_PERSON_CLASS = 0
_YOLO_MIN_CONF = 0.25

_yolo_model = None


def _get_yolo():
    global _yolo_model
    if _yolo_model is None:
        try:
            from ultralytics import YOLO  # type: ignore[import]
            _yolo_model = YOLO("yolov8n.pt")
        except ImportError:
            sys.exit(
                "ultralytics is required for the YOLO backend.\n"
                "  pip install ultralytics\n"
            )
    return _yolo_model


def _spectral_saliency_bounds(image_path: str) -> Optional[tuple[float, float, float, float]]:
    """
    Spectral Residual saliency (Hou & Zhang 2007) — a fast CPU-only approximation
    of attention-based saliency.  Returns (x, y, w, h) in top-left normalized coords,
    or None if no salient region is found.
    """
    try:
        import cv2
        import numpy as np
    except ImportError:
        return None

    img = cv2.imread(image_path)
    if img is None:
        return None

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    # Resize to fixed size for speed / stability
    size = 64
    small = cv2.resize(gray, (size, size))

    # Spectral residual
    fft = np.fft.fft2(small)
    log_mag = np.log(np.abs(fft) + 1e-8)
    # Smooth log magnitude with a 3×3 mean filter
    kernel = np.ones((3, 3), np.float32) / 9
    avg_log_mag = cv2.filter2D(log_mag, -1, kernel)
    residual = log_mag - avg_log_mag
    phase = np.angle(fft)
    # Reconstruct and compute saliency map
    sal = np.abs(np.fft.ifft2(np.exp(residual + 1j * phase))) ** 2
    sal = cv2.GaussianBlur(sal, (7, 7), 0)
    sal = (sal - sal.min()) / (sal.max() - sal.min() + 1e-8)

    thresh = sal.mean() + sal.std()
    mask = (sal > thresh).astype(np.uint8)
    if mask.sum() == 0:
        return None

    ys, xs = np.where(mask)
    x1, x2 = xs.min() / size, xs.max() / size
    y1, y2 = ys.min() / size, ys.max() / size

    bw = max(x2 - x1, 0.05)
    bh = max(y2 - y1, 0.05)
    return (x1, y1, bw, bh)


def _union_boxes(boxes: list[tuple[float, float, float, float]]) -> Optional[tuple[float, float, float, float]]:
    if not boxes:
        return None
    min_x = min(b[0] for b in boxes)
    min_y = min(b[1] for b in boxes)
    max_x = max(b[0] + b[2] for b in boxes)
    max_y = max(b[1] + b[3] for b in boxes)
    bw = max_x - min_x
    bh = max_y - min_y
    if bw <= 0 or bh <= 0:
        return None
    return (min_x, min_y, bw, bh)


def _run_yolo(image_path: str) -> tuple[list, list]:
    """Return (person_or_animal_boxes, all_boxes) as (x,y,w,h) normalized lists."""
    model = _get_yolo()
    results = model(image_path, verbose=False)[0]
    object_boxes = []
    for box in results.boxes:
        cls = int(box.cls)
        conf = float(box.conf)
        if conf < _YOLO_MIN_CONF:
            continue
        if cls != _YOLO_PERSON_CLASS and cls not in _YOLO_ANIMAL_CLASSES:
            continue
        x1, y1, x2, y2 = [float(v) for v in box.xyxyn[0]]
        object_boxes.append((x1, y1, x2 - x1, y2 - y1))
    return object_boxes


def detect_bounds_yolo_current(image_path: str) -> Optional[tuple[float, float, float, float]]:
    """
    Current algorithm: union of all object detections AND all saliency regions.
    Mirrors ImageCropper.m's detectSubjectBoundsUnionAll behaviour.
    """
    object_boxes = _run_yolo(image_path)
    sal = _spectral_saliency_bounds(image_path)
    all_boxes = list(object_boxes)
    if sal is not None:
        all_boxes.append(sal)
    return _union_boxes(all_boxes)


def detect_bounds_yolo_improved(image_path: str) -> Optional[tuple[float, float, float, float]]:
    """
    Improved algorithm: if any human/animal is detected, use only those boxes
    (skip saliency).  Fall back to saliency only when nothing specific is found.

    Rationale: saliency tends to return loose, background-inclusive bounds that
    expand the union unnecessarily when precise object detections already exist.
    """
    object_boxes = _run_yolo(image_path)
    if object_boxes:
        return _union_boxes(object_boxes)
    # Fallback: saliency only
    return _spectral_saliency_bounds(image_path)


# ---------------------------------------------------------------------------
# Apple Vision detection via PyObjC (macOS only)
# ---------------------------------------------------------------------------

def detect_bounds_vision(image_path: str) -> Optional[tuple[float, float, float, float]]:
    """
    Run the same Vision requests as ImageCropper.m and return the union
    bounding box as (x, y, width, height) in top-left normalised coords,
    or None if nothing was detected.
    """
    try:
        import objc  # noqa: F401
    except ImportError:
        sys.exit("PyObjC is required. Install with:  pip3 install pyobjc\n")

    import objc  # noqa: F401
    from Foundation import NSURL
    from Vision import (
        VNDetectHumanRectanglesRequest,
        VNGenerateAttentionBasedSaliencyImageRequest,
        VNImageRequestHandler,
    )
    try:
        from Vision import VNRecognizeAnimalsRequest
        has_animals = True
    except ImportError:
        has_animals = False

    url = NSURL.fileURLWithPath_(os.path.abspath(image_path))
    handler = VNImageRequestHandler.alloc().initWithURL_options_(url, {})

    human_req = VNDetectHumanRectanglesRequest.alloc().init()
    saliency_req = VNGenerateAttentionBasedSaliencyImageRequest.alloc().init()
    requests = [human_req, saliency_req]
    if has_animals:
        animal_req = VNRecognizeAnimalsRequest.alloc().init()
        requests.append(animal_req)

    success, _ = handler.performRequests_error_(requests, None)
    if not success:
        return None

    boxes: list[tuple[float, float, float, float]] = []

    for obs in (human_req.results() or []):
        bb = obs.boundingBox()
        boxes.append((bb.origin.x, bb.origin.y,
                      bb.size.width, bb.size.height))

    if has_animals:
        for obs in (animal_req.results() or []):
            if obs.confidence() < 0.3:
                continue
            bb = obs.boundingBox()
            boxes.append((bb.origin.x, bb.origin.y,
                          bb.size.width, bb.size.height))

    for obs in (saliency_req.results() or []):
        for rect_obs in (obs.salientObjects() or []):
            bb = rect_obs.boundingBox()
            boxes.append((bb.origin.x, bb.origin.y,
                          bb.size.width, bb.size.height))

    if not boxes:
        return None

    result = _union_boxes(boxes)
    if result is None:
        return None
    bx, by, bw, bh = result
    # Vision uses bottom-left origin; flip Y to top-left to match the app
    return (bx, 1.0 - by - bh, bw, bh)


# ---------------------------------------------------------------------------
# Image acquisition
# ---------------------------------------------------------------------------

INATURALIST_SIZE_RE = re.compile(
    r"(https://[^?]+/photos/\d+/)(square|small|medium|large|original)(\.jpe?g)",
    re.IGNORECASE,
)


def inaturalist_original_url(url: str) -> str:
    m = INATURALIST_SIZE_RE.match(url)
    return m.group(1) + "original" + m.group(3) if m else url


def open_data_mirror_url(url: str) -> Optional[str]:
    """static.inaturalist.org and inaturalist-open-data.s3.amazonaws.com serve
    the same /photos/{id}/{size}.{ext} path; the S3 host is reachable from
    more restrictive network environments where static.inaturalist.org is
    blocked. Returns None if the URL isn't on the legacy host."""
    if "static.inaturalist.org" not in url:
        return None
    return url.replace(
        "static.inaturalist.org", "inaturalist-open-data.s3.amazonaws.com", 1
    )


def download_image(url: str, dest: str) -> bool:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "iNat-crop-eval/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp, open(dest, "wb") as f:
            f.write(resp.read())
        return True
    except Exception as exc:
        print(f"  ↳ download failed: {exc}")
        return False


def resolve_image(key: str, photos_dir: Optional[Path], cache_dir: Path) -> Optional[str]:
    if key.startswith("file://"):
        local = key[len("file://"):]
        if os.path.isfile(local):
            return local
        if photos_dir:
            candidate = photos_dir / Path(local).name
            if candidate.is_file():
                return str(candidate)
        return None

    # A crop made while importing; pull_logs.py fetches its photo
    if key.startswith("import:"):
        cached = cache_dir / f"import-{key[len('import:'):]}.jpg"
        return str(cached) if cached.is_file() else None

    if key.startswith("/") and os.path.isfile(key):
        return key

    if "inaturalist" in key or "amazonaws.com" in key:
        orig_url = inaturalist_original_url(key)
        photo_id = re.search(r"/photos/(\d+)/", orig_url)
        name = (photo_id.group(1) if photo_id
                else re.sub(r"[^a-zA-Z0-9]", "_", orig_url)) + ".jpg"
        # Guard against junk entries (e.g. a bogus non-numeric photo id) whose
        # sanitized filename overflows the OS 255-char limit and would crash
        # every caller with "File name too long".
        if len(name) > 200:
            return None
        dest = cache_dir / name
        if dest.is_file():
            return str(dest)
        print(f"  Downloading {orig_url} …")
        if download_image(orig_url, str(dest)):
            return str(dest)
        # Fallback to the original URL size
        dest2 = cache_dir / (name[:-4] + "_fallback.jpg")
        if dest2.is_file():
            return str(dest2)
        if download_image(key, str(dest2)):
            return str(dest2)
        # Fallback to the S3 open-data mirror (reachable where the legacy
        # static.inaturalist.org host is blocked).
        mirror = open_data_mirror_url(orig_url) or open_data_mirror_url(key)
        if mirror:
            dest3 = cache_dir / (name[:-4] + "_mirror.jpg")
            if dest3.is_file():
                return str(dest3)
            print(f"  Trying open-data mirror {mirror} …")
            if download_image(mirror, str(dest3)):
                return str(dest3)
        return None

    return None


# ---------------------------------------------------------------------------
# Evaluation
# ---------------------------------------------------------------------------

def get_image_size(image_path: str) -> tuple[int, int]:
    """Return (width, height) of the image, or (0, 0) on failure."""
    try:
        from PIL import Image as PILImage  # type: ignore[import]
        with PILImage.open(image_path) as img:
            return img.size  # (width, height)
    except Exception:
        pass
    try:
        import objc  # noqa: F401
        from Foundation import NSURL
        from ImageIO import CGImageSourceCreateWithURL, CGImageSourceCopyPropertiesAtIndex
        url = NSURL.fileURLWithPath_(os.path.abspath(image_path))
        src = CGImageSourceCreateWithURL(url, None)
        if src:
            props = CGImageSourceCopyPropertiesAtIndex(src, 0, None)
            if props:
                w = props.get("PixelWidth", 0)
                h = props.get("PixelHeight", 0)
                if w and h:
                    return int(w), int(h)
    except Exception:
        pass
    return (0, 0)


@dataclass
class EvalEntry:
    key: str
    truth: Crop
    kept: bool
    bounds_current: Optional[tuple[float, float, float, float]]
    bounds_improved: Optional[tuple[float, float, float, float]]
    image_width: int = 0
    image_height: int = 0


@dataclass
class PaddingResult:
    padding: float
    mean_recall: float
    mean_precision: float
    mean_score: float
    pct_full_recall: float
    scores: list[float] = field(default_factory=list)


def _evaluate_one(entries: list[EvalEntry], paddings: list[float],
                  use_improved: bool) -> list[PaddingResult]:
    detected = [e for e in entries
                if (e.bounds_improved if use_improved else e.bounds_current) is not None]
    results = []
    for pad in paddings:
        preds = []
        for e in detected:
            b = e.bounds_improved if use_improved else e.bounds_current
            preds.append(bounds_to_crop(*b, pad, e.image_width, e.image_height))  # type: ignore[arg-type]
        recalls = [recall(p, e.truth) for p, e in zip(preds, detected)]
        precisions = [precision(p, e.truth) for p, e in zip(preds, detected)]
        scores = [crop_score(p, e.truth) for p, e in zip(preds, detected)]
        n = len(scores)
        mean_r = sum(recalls) / n if n else 0.0
        mean_p = sum(precisions) / n if n else 0.0
        mean_s = sum(scores) / n if n else 0.0
        pct_full = sum(1 for r in recalls if r >= 0.999) / n * 100 if n else 0.0
        results.append(PaddingResult(pad, mean_r, mean_p, mean_s, pct_full, scores))
    return results


def evaluate(entries: list[EvalEntry], paddings: list[float]) -> tuple[list[PaddingResult], list[PaddingResult]]:
    n_cur = sum(1 for e in entries if e.bounds_current is not None)
    n_imp = sum(1 for e in entries if e.bounds_improved is not None)
    print(f"Detection succeeded — current: {n_cur}/{len(entries)}, improved: {n_imp}/{len(entries)}\n")
    return (
        _evaluate_one(entries, paddings, use_improved=False),
        _evaluate_one(entries, paddings, use_improved=True),
    )


def _best(results: list[PaddingResult]) -> PaddingResult:
    return max(results, key=lambda r: r.mean_score)


def print_report(cur_results: list[PaddingResult], imp_results: list[PaddingResult],
                 entries: list[EvalEntry], current_padding: float) -> None:
    kept = sum(1 for e in entries if e.kept)
    print("=" * 80)
    print(f"Total: {len(entries)}  |  Photo kept: {kept} ({kept/len(entries)*100:.0f}%)")
    print(f"Score = IoU with the chosen crop  "
          f"(recall = % of truth inside AI crop; precision = % of AI crop inside truth)")
    print("=" * 80)

    for label, results in [("CURRENT algorithm (union all)", cur_results),
                           ("IMPROVED algorithm (saliency as fallback)", imp_results)]:
        best = _best(results)
        print(f"\n── {label} ──")
        print(f"  {'Padding':>8}  {'Recall':>8}  {'Precision':>10}  {'Score':>7}  {'100% recall':>12}")
        print("  " + "-" * 55)
        for r in results:
            cur = " ◀ current" if abs(r.padding - current_padding) < 1e-6 else ""
            star = " ★ BEST" if r is best else ""
            print(f"  {r.padding:>8.2f}  {r.mean_recall:>8.3f}  {r.mean_precision:>10.3f}  "
                  f"{r.mean_score:>7.3f}  {r.pct_full_recall:>9.1f}%{cur}{star}")
        print(f"\n  Best padding: {best.padding}  "
              f"(recall={best.mean_recall:.3f}, precision={best.mean_precision:.3f}, "
              f"score={best.mean_score:.3f})")

    best_cur = _best(cur_results)
    best_imp = _best(imp_results)
    delta = best_imp.mean_score - best_cur.mean_score
    delta_r = best_imp.mean_recall - best_cur.mean_recall
    delta_p = best_imp.mean_precision - best_cur.mean_precision

    print("\n" + "=" * 80)
    print("SUMMARY — best padding for each algorithm")
    print(f"  Current  : padding={best_cur.padding}  "
          f"score={best_cur.mean_score:.3f}  "
          f"recall={best_cur.mean_recall:.3f}  precision={best_cur.mean_precision:.3f}")
    print(f"  Improved : padding={best_imp.padding}  "
          f"score={best_imp.mean_score:.3f}  "
          f"recall={best_imp.mean_recall:.3f}  precision={best_imp.mean_precision:.3f}")
    sign = "+" if delta >= 0 else ""
    print(f"  Δ score  : {sign}{delta:.3f}  "
          f"(Δ recall {sign}{delta_r:.3f}, Δ precision {sign}{delta_p:.3f})")

    if delta > 0:
        print(f"\nRecommendation: adopt the improved algorithm and set padding → {best_imp.padding}")
        print("  src/sharedHelpers/subjectDetectionModels.ts  (SUBJECT_DETECTION_MODEL_PADDING)")
        print("  ios/iNaturalistReactNative/ImageCropper.m   (detectSubjectBoundsUnionAll)")
    elif abs(delta) < 0.005:
        print("\nAlgorithms perform similarly; no change needed beyond padding.")
    else:
        print("\nCurrent algorithm is better; consider keeping it.")
    print()


# ---------------------------------------------------------------------------
# Firebase / .env helpers
# ---------------------------------------------------------------------------

_REPO_ROOT = Path(__file__).parent.parent


def _fetch_firebase(base_url: str) -> list:
    from firebase_auth import firebase_auth_query
    url = f"{base_url.rstrip('/')}/crop_log.json"
    print(f"Fetching crop log from {url} …")
    url += firebase_auth_query()
    req = urllib.request.Request(url, headers={"User-Agent": "iNat-crop-eval/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        data = json.loads(r.read())
    if data is None:
        sys.exit("Firebase returned null — no crop log data found.")
    if isinstance(data, dict):
        # Url-keyed object (value carries the url): keep the values.
        data = [v for v in data.values() if isinstance(v, dict) and "url" in v]
    print(f"  Got {len(data)} entries.\n")
    return data


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("feedback_json", nargs="?",
                        help="Path to crop_training.json (omit to read from Firebase)")
    parser.add_argument("--photos-dir", metavar="DIR",
                        help="Folder of Apple Photos exports (for file:// entries)")
    parser.add_argument("--paddings",
                        default="0.00,0.05,0.08,0.10,0.12,0.15,0.18,0.20,0.25,0.30",
                        help="Comma-separated padding values to test")
    parser.add_argument("--cache-dir", default=None,
                        help="Cache directory for downloaded images")
    parser.add_argument("--current-padding", type=float, default=0.0,
                        help="Padding currently in use (marks it in the report)")
    parser.add_argument("--backend", choices=["yolo", "vision"], default="yolo",
                        help="Detection backend: yolo (Linux/macOS) or vision (macOS only)")
    args = parser.parse_args()

    paddings = [float(p.strip()) for p in args.paddings.split(",")]
    photos_dir = Path(args.photos_dir).expanduser() if args.photos_dir else None

    if args.feedback_json:
        with open(args.feedback_json) as f:
            raw = json.load(f)
    else:
        from firebase_auth import firebase_base_url, load_env
        load_env()
        base_url = firebase_base_url()
        raw = _fetch_firebase(base_url)

    # Support two formats:
    #   1. Array of {url, x, y, w, h}  (crop_training.json / Firebase)
    #   2. Object keyed by URL with {crop: {x,y,w,h}, kept: bool}  (old feedback export)
    #   3. Object keyed by url with {url, x, y, w, h}  (Firebase log)
    if isinstance(raw, dict) and any(
        isinstance(v, dict) and "url" in v for v in raw.values()
    ):
        raw = [v for v in raw.values() if isinstance(v, dict) and "url" in v]
    if isinstance(raw, list):
        entries_raw = [(entry["url"], {"crop": entry, "kept": True}) for entry in raw]
    else:
        entries_raw = [
            (key, val) for key, val in raw.items()
            if val.get("crop") is not None
        ]
    print(f"Loaded {len(entries_raw)} entries with crop data.\n")

    if args.backend == "vision":
        detect_current = detect_bounds_vision
        detect_improved = detect_bounds_vision  # vision backend: only one algo
    else:
        detect_current = detect_bounds_yolo_current
        detect_improved = detect_bounds_yolo_improved

    with tempfile.TemporaryDirectory() as tmp:
        cache_dir = Path(args.cache_dir) if args.cache_dir else Path(tmp)
        cache_dir.mkdir(parents=True, exist_ok=True)

        eval_entries: list[EvalEntry] = []
        skipped = 0

        for i, (key, val) in enumerate(entries_raw, 1):
            c = val["crop"]
            truth = Crop(c["x"], c["y"], c["w"], c["h"])
            kept = bool(val.get("kept", True))
            short_key = key[-60:] if len(key) > 60 else key
            print(f"[{i}/{len(entries_raw)}] {short_key}")
            image_path = resolve_image(key, photos_dir, cache_dir)
            if not image_path:
                print("  ↳ image not found, skipping")
                skipped += 1
                continue
            img_w, img_h = get_image_size(image_path)
            bounds_cur = detect_current(image_path)
            if args.backend == "yolo":
                bounds_imp = detect_improved(image_path)
            else:
                bounds_imp = bounds_cur  # same for vision backend
            if bounds_cur is None:
                print("  ↳ current: no detection")
            if bounds_imp is None:
                print("  ↳ improved: no detection")
            eval_entries.append(
                EvalEntry(key, truth, kept, bounds_cur, bounds_imp, img_w, img_h)
            )

        if skipped:
            print(f"\nSkipped {skipped} entries (image not found).")
        if not eval_entries:
            sys.exit("No images could be evaluated.")

        cur_results, imp_results = evaluate(eval_entries, paddings)
        print_report(cur_results, imp_results, eval_entries, current_padding=args.current_padding)

        # CSV export
        csv_path = (Path(args.feedback_json).with_suffix(".eval.csv")
                    if args.feedback_json
                    else _REPO_ROOT / "crop_training.eval.csv")
        with open(csv_path, "w") as csvf:
            header = "key,truth_x,truth_y,truth_w,truth_h,kept,detected_cur,detected_imp"
            for p in paddings:
                header += f",cur_recall_{p:.2f},cur_prec_{p:.2f},cur_score_{p:.2f}"
                header += f",imp_recall_{p:.2f},imp_prec_{p:.2f},imp_score_{p:.2f}"
            csvf.write(header + "\n")
            for e in eval_entries:
                row = (f"{e.key},{e.truth.x:.4f},{e.truth.y:.4f},"
                       f"{e.truth.w:.4f},{e.truth.h:.4f},{int(e.kept)},"
                       f"{int(e.bounds_current is not None)},"
                       f"{int(e.bounds_improved is not None)}")
                for p in paddings:
                    if e.bounds_current is not None:
                        pred_c = bounds_to_crop(*e.bounds_current, p, e.image_width, e.image_height)
                        row += (f",{recall(pred_c, e.truth):.4f}"
                                f",{precision(pred_c, e.truth):.4f}"
                                f",{crop_score(pred_c, e.truth):.4f}")
                    else:
                        row += ",,,"
                    if e.bounds_improved is not None:
                        pred_i = bounds_to_crop(*e.bounds_improved, p, e.image_width, e.image_height)
                        row += (f",{recall(pred_i, e.truth):.4f}"
                                f",{precision(pred_i, e.truth):.4f}"
                                f",{crop_score(pred_i, e.truth):.4f}")
                    else:
                        row += ",,,"
                csvf.write(row + "\n")
        print(f"Per-entry CSV: {csv_path}\n")


if __name__ == "__main__":
    main()
