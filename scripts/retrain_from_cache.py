#!/usr/bin/env python3
"""
Fine-tune YOLOv8 subject detector using cached images and crop_training.json.

Uses the local crop_training.json (see scripts/pull_logs.py) and the image
cache at /tmp/inat_eval_cache.

Usage:
    python3 scripts/retrain_from_cache.py [--epochs 100] [--base yolov8s-worldv2.pt]
"""

from __future__ import annotations

import argparse
import json
import random
import shutil
import sys
from pathlib import Path

import onnx
import yaml

sys.path.insert(0, str(Path(__file__).parent))
from evaluate_subject_detector import resolve_image, get_image_size
from onnx_weights import store_fp16

REPO_ROOT = Path(__file__).parent.parent
CACHE_DIR = Path("/tmp/inat_eval_cache")
OUT_DIR = Path("/tmp/inat_finetune_local")
SEED = 42


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--epochs", type=int, default=100,
                        help="Number of training epochs (default: 100)")
    parser.add_argument("--base", default="yolov8n.pt",
                        help="Base model to fine-tune (default: yolov8n.pt — "
                             "matches the deployed yolov8n.onnx output [1,5,8400])")
    parser.add_argument("--warm-start", action="store_true",
                        help="Fine-tune from the deployed yolov8n.onnx weights instead "
                             "of --base. Starting from stock COCO throws away every "
                             "earlier round of fine-tuning and needs far more epochs "
                             "to catch up.")
    parser.add_argument("--batch", type=int, default=8,
                        help="Batch size (default: 8)")
    parser.add_argument("--patience", type=int, default=20,
                        help="Early stopping patience (default: 20)")
    parser.add_argument("--json", default=str(REPO_ROOT / "crop_training.json"),
                        help="Path to crop_training.json")
    parser.add_argument("--imports", default=None,
                        help="Also train on these crops made while importing photos: "
                             "import_crops_train.json, from pull_logs.py")
    parser.add_argument("--no-install", action="store_true",
                        help="Skip installing the exported ONNX over the deployed model")
    parser.add_argument("--heldout-urls", default=None,
                        help="File with one URL per line; matching images are "
                             "forced into the val split (for honest old-vs-new "
                             "comparison on images the old model never saw)")
    parser.add_argument("--heldout-tail", type=int, default=0,
                        help="Hold out the last N entries in crop-log order. The log "
                             "is chronological, so its tail is the only slice no "
                             "previously shipped model can have trained on — the one "
                             "honest ground for an old-vs-new comparison.")
    parser.add_argument("--lr0", type=float, default=1e-4, help="Initial learning rate")
    parser.add_argument("--scale", type=float, default=0.25,
                        help="Scale augmentation gain (default 0.25; the ultralytics "
                             "0.5 shifts subject-size statistics away from device)")
    parser.add_argument("--translate", type=float, default=0.05,
                        help="Translation augmentation gain (default 0.05)")
    parser.add_argument("--small-oversample", type=int, default=0,
                        help="Extra copies of each training image whose subject's longer "
                             "side is under --small-frac of the image's longer edge. Small "
                             "subjects are a minority of the log and the detector is least "
                             "confident on them.")
    parser.add_argument("--small-frac", type=float, default=0.15)
    parser.add_argument("--no-val", action="store_true",
                        help="Skip ultralytics validation each epoch (score checkpoints "
                             "with score_checkpoint.py instead; its mAP is not the crop "
                             "metric anyway)")
    parser.add_argument("--cls", type=float, default=0.5,
                        help="Classification loss gain (ultralytics default 0.5)")
    args = parser.parse_args()

    json_path = Path(args.json)
    raw = json.loads(json_path.read_text())
    if isinstance(raw, list):
        entries = raw
    else:
        entries = [v.get("crop", v) for v in raw.values() if v.get("crop")]

    print(f"Loaded {len(entries)} entries from {json_path}")

    import_entries = json.loads(Path(args.imports).read_text()) if args.imports else []
    if any(e["held_out"] for e in import_entries):
        sys.exit(f"{args.imports} has held-out crops in it; use import_crops_train.json.")

    resolved = []
    for entry in entries + import_entries:
        if isinstance(entry, dict) and "x" in entry:
            c = entry
        elif isinstance(entry, dict) and "crop" in entry:
            c = entry["crop"]
        else:
            continue

        url = entry.get("url", "")
        img_path = resolve_image(url, None, CACHE_DIR)
        if img_path is None:
            continue

        cx = c["x"] + c["w"] / 2
        cy = c["y"] + c["h"] / 2
        w = c["w"]
        h = c["h"]
        cx = max(0.0, min(1.0, cx))
        cy = max(0.0, min(1.0, cy))
        w = max(0.01, min(1.0, w))
        h = max(0.01, min(1.0, h))
        resolved.append((img_path, cx, cy, w, h, url))

    print(f"Resolved {len(resolved)} images from cache.\n")

    if len(resolved) < 50:
        sys.exit(f"Too few images ({len(resolved)}). Run evaluate_subject_detector.py first "
                 "to populate the cache at /tmp/inat_eval_cache.")

    # Kept out of the split below, which is of the crop log alone
    imports = [r for r in resolved if r[5].startswith("import:")]
    resolved = [r for r in resolved if not r[5].startswith("import:")]

    random.seed(SEED)
    if args.heldout_tail:
        # Split before shuffling — the log's order is its chronology.
        val_entries = resolved[-args.heldout_tail:]
        train_entries = resolved[:-args.heldout_tail]
        random.shuffle(train_entries)
        Path("/tmp/heldout_tail_urls.txt").write_text(
            "\n".join(r[5] for r in val_entries) + "\n")
    elif args.heldout_urls:
        random.shuffle(resolved)
        heldout = set(Path(args.heldout_urls).read_text().split())
        val_entries = [r for r in resolved if r[5] in heldout]
        train_entries = [r for r in resolved if r[5] not in heldout]
    else:
        # 85/15 split
        random.shuffle(resolved)
        split = int(len(resolved) * 0.85)
        train_entries = resolved[:split]
        val_entries = resolved[split:]
    if imports:
        train_entries = train_entries + imports
        random.shuffle(train_entries)
        print(f"Added {len(imports)} import crops to train on")
    if args.small_oversample:
        small = []
        for r in train_entries:
            iw, ih = get_image_size(r[0])
            if iw and ih and max(r[3] * iw, r[4] * ih) / max(iw, ih) < args.small_frac:
                small.append(r)
        train_entries = train_entries + small * args.small_oversample
        random.shuffle(train_entries)
        print(f"Oversampled {len(small)} small-subject images ×{args.small_oversample}")
    print(f"Train: {len(train_entries)}, Val: {len(val_entries)}")

    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    manifest = {}
    for split_name, items in [("train", train_entries), ("val", val_entries)]:
        (OUT_DIR / "images" / split_name).mkdir(parents=True)
        (OUT_DIR / "labels" / split_name).mkdir(parents=True)
        for i, (img_path, cx, cy, w, h, url) in enumerate(items):
            dst_img = OUT_DIR / "images" / split_name / f"{i:05d}.jpg"
            shutil.copy2(img_path, dst_img)
            label_path = OUT_DIR / "labels" / split_name / f"{i:05d}.txt"
            label_path.write_text(f"0 {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}\n")
            manifest[f"{split_name}/{i:05d}.jpg"] = url
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2))

    data_yaml = {
        "path": str(OUT_DIR),
        "train": "images/train",
        "val": "images/val",
        "nc": 1,
        "names": ["subject"],
    }
    (OUT_DIR / "data.yaml").write_text(yaml.dump(data_yaml))
    print(f"Dataset written to {OUT_DIR}/\n")

    print(f"Fine-tuning {args.base} for {args.epochs} epochs …")
    from ultralytics import YOLO
    import torch

    if args.warm_start:
        from onnx_to_pt import onnx_to_pt
        base_model = str(onnx_to_pt(REPO_ROOT / "ios/iNaturalistReactNative/yolov8n.onnx",
                                    Path("/tmp/deployed_warmstart.pt")))
    else:
        # Resolve base model path — allow local files
        base_path = REPO_ROOT / args.base
        base_model = str(base_path) if base_path.exists() else args.base
    print(f"Base model: {base_model}\n")

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    print(f"Training device: {device}\n")

    model = YOLO(base_model)
    model.train(
        data=str(OUT_DIR / "data.yaml"),
        epochs=args.epochs,
        imgsz=640,
        batch=args.batch,
        device=device,
        # Explicit optimizer: 'auto' (the default) silently discards lr0 and
        # picks 2e-3, which is far too hot for a warm start.
        optimizer="AdamW",
        lr0=args.lr0,
        lrf=0.05,
        scale=args.scale,
        translate=args.translate,
        weight_decay=0.0005,
        warmup_epochs=0.5,
        # Every crop-log image has exactly one subject; mosaic composites four
        # of them and shifts the scale statistics away from what runs on device.
        mosaic=0.0,
        cls=args.cls,
        patience=args.patience,
        seed=SEED,
        verbose=True,
        project="/tmp/inat_train_local",
        name="run",
        exist_ok=True,
        single_cls=True,
        save_period=1,
        val=not args.no_val,
    )

    weights_dir = Path("/tmp/inat_train_local/run/weights")
    best_pt = weights_dir / ("last.pt" if args.no_val else "best.pt")
    if not best_pt.exists():
        sys.exit(f"Training finished but best.pt not found at {best_pt}")

    print(f"\nBest checkpoint: {best_pt}")
    print("Exporting to ONNX (float32) …")

    trained = YOLO(str(best_pt))
    export_path = trained.export(
        format="onnx",
        imgsz=640,
        # ImageCropper.m runs views on canvases smaller than 640×640.
        dynamic=True,
        simplify=True,
        opset=12,
    )
    print(f"Exported: {export_path}")

    if args.no_install:
        print(f"--no-install: leaving deployed model untouched (export at {export_path})")
        return
    dest = REPO_ROOT / "ios/iNaturalistReactNative/yolov8n.onnx"
    # Bundled with fp16 weights, half the size; the crop score was identical
    # (onnx_weights.py). ORT casts them back to fp32 when it loads the model.
    model = onnx.load(export_path)
    store_fp16(model)
    onnx.save(model, dest)
    print(f"Installed to {dest} (fp16 weights)")
    print(f"Model size: {dest.stat().st_size / 1e6:.1f} MB\n")
    print("Done! Run scripts/eval_onnx_variants.py to evaluate the new model.")


if __name__ == "__main__":
    main()
