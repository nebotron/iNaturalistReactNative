---
name: sound
description: Download labeled Audio ID clips, evaluate accuracy, and explore ways to improve it.
---

Run `python3 scripts/bird_audio/eval_clips.py` (needs `pip install numpy onnxruntime` and
`ffmpeg`). It downloads every Audio ID label and clip from Firebase, reports the labeled
precision, re-runs `ios/iNaturalistReactNative/audio_id.onnx` on each clip and shows how many
right and wrong detections it would still report. `--windows` adds the scoring variants
(offset averaging, neighbouring runs) at 5x the model runs; use it only when exploring
those, since they haven't helped so far. Report the current
accuracy, then explore ways to improve it: scoring variants (offset averaging, consecutive
runs, thresholds, loudness gates), the geomodel weighting in
`src/components/AudioId/audioIdModel.ts`, the iNaturalist local rarity filter
(`audioIdLocalSpecies.ts`, checked by `scripts/bird_audio/eval_local.py`), and model changes (see
`scripts/bird_audio/birdnet/README.md`). Only ship a change if it drops wrong detections
without dropping right ones, and apply it in `audioIdSession.ts` / `AudioBirdId.m`. Leave
notes of what did and did not work at the end of this skill.

---

## Notes

### Setup

- Labels: `audio_id_labels/<id>` in the Firebase DB from `scripts/firebase_auth.py`
  (unauthenticated reads). Labels made before commit 3b430e1 have no `correct` field and no
  audio; the script derives `correct` from `labelTaxonId`. A label with `noOrganism: false`
  and no `labelTaxonId` means the user only said the ID was wrong.
- Audio: `audio_id_clips/<id>` holds `{format: "m4a", audioBase64}`, the 5 s window of the
  clip's best-scoring run. Decoded AAC is ~704 samples longer and shifted by encoder priming,
  so offset-0 scores differ from the logged confidence; one offset within 0–704 samples
  reproduces it (checked on 2 clips to ±0.01).
- Bird scores are the raw model output (`fuseScore` odds are 1 for birds). The app reports a
  species at ≥ 0.5 (`THRESHOLD` in `audioIdSession.ts`; 0.3 before session 3).

### Session 1 (7 clips with audio, all wrong)

- 23 labels: 4 right (none with audio), 19 wrong, 12 of them "no organism".
- Scores are very sensitive to alignment: shifting the window 1–22 ms moved Barred Owl from
  0.04 to 0.54 on a −50 dBFS clip. Several false positives are near-silent noise.
- mean3 still reported 3/7 wrong clips; requiring a neighbouring run ≥ 0.3 left 2/7; both
  together left 1/7 (Clay-colored Sparrow 0.78, which is stable, so the model is confidently
  wrong there). Nothing measured on right detections yet: there were none with audio, so
  no change shipped. Neighbour scores are low-biased (silence padding); saving ~7 s clips
  would let consecutive runs be tested on real audio.

### Session 2 (16 clips with audio: 3 right, 13 wrong)

- 32 labels: 7 right, 25 wrong. All 16 clips are still 5 s (no 15 s context clips yet).
- Right clips are all Steller's Jay (one user, one place), mean3 0.68–0.93 and nbr 0.67–0.96,
  so every variant keeps them. Still reported (right / wrong): raw 3/7, mean3 3/8, min3 3/6,
  nbr 3/6, both 3/5. Clay-colored Sparrow (4 clips) and Northern Flicker (2, 0.50 and 0.74)
  are the stable confident false positives; nothing in the scores separates them.
- Not shipped: `both`/`nbr` fit the "no right lost" rule here, but the README measured
  consecutive windows losing more recall than they gained on 923 recordings, and 3 right
  clips of one species can't outweigh that. mean3 would also triple inference.
- Tried, not useful: a loudness gate (right clips are −36 to −40 dBFS, wrong ones −18 to −50);
  a raised threshold (would need ~0.65, far above what the README eval supports); top-2 margin
  (most wrong clips have no runner-up above 0.05). Scoring each 2.5 s half (tiled to 5 s) and
  requiring both ≥ 0.3 dropped all 13 wrong and kept all 3 right, but only because the jays
  called throughout: it would drop any single short call, so don't ship it on this data.
- `eval_clips.py` now takes the centered 5 s window and real neighbouring runs from 15 s clips
  (checked on a synthetic 15 s clip: center scores match the 5 s clip). Re-run once those
  arrive; nbr on real neighbours is the next thing to measure.
- Geomodel weighting couldn't be checked: labels carry no location.

### Session 3 (117 labels: 20 right, all birds)

- Use the logged `confidence` in the labels for threshold work: it is the app's real score.
  Clips saved before 3d4ee64 were the newest audio when JS asked, so they lagged the scored
  window by inference + bridge time and often scored far lower (seals: 0.02–0.25 on the clip,
  0.31–0.75 logged). From 3d4ee64 on, clips are the exact window (15 s ones centered on it).
- Non-birds: all 74 labeled were wrong (46 Harbor Seal, 25 Red Fox). The geomodel odds boost
  ((geo / 0.037) ^ 0.4) tripled seal odds near Puget Sound. **Shipped** (1084833): no boost.
  Undoing it on the logged scores (Seattle geomodel, week 39) leaves 28 of 74; on the 700
  `eval_regions.py` recordings non-bird recall 0.777 → 0.754.
- **Shipped** at the user's call: threshold 0.5 (birds and non-birds). Field: right 20 → 18, wrong 23 → 8.
  Recordings: bird recall 0.949 → 0.937, wrong birds per recording 0.74 → 0.57 (0.4: 0.943,
  0.65; field drops 1 right, 5 wrong). A non-bird threshold of 0.5 (no boost) would leave 10 of
  74 wrong for recall 0.706; 0.7 leaves 3.
- To sweep thresholds offline, dump per-window scores and geomodel values for the
  `eval_regions.py` recordings once (~45 min on 4 CPUs), then rescore from the dump.

### Call localization

- `audio_id.onnx` also outputs `frames`: the second attention block's per-frame logits,
  [batch, species, 15] per 5 s window (1/3 s each; checked by planting a call at known
  offsets). `AudioBirdId.timeline` averages them over the last 16 runs into 1/3 s bins, and
  `findCall` (`audioIdSession.ts`) picks the call's span, saved as the clip's `call`. On the 62
  labeled 15 s clips it found a span in all 42 right ones, 2 s at the median (vs the 5 s
  window). No ground truth for spans yet: user trims before making an observation would be one.

### Activity gate for battery (not shipped)

- Idea: run the model every 1 s only while the 5 s window has sound above the background, every
  few seconds otherwise. `scripts/bird_audio/eval_gate.py` replays the live spectrogram's noise
  tracker (`ABSpectrogramColumn`) over the 323 labeled clips (154 right, 83 wrong reported at
  0.5) and checks whether each detection's window would still have been run.
- No setting works. Thresholds that lose no right detection (10 dB above the floor in 1-3
  bins) find 0% of 1 s steps quiet, so they save nothing; single-bin fluctuations always clear
  them. Requiring the sound to last 3-8 columns (~40-100 ms) helps little: 2% quiet costs 4-18
  right detections, 36% quiet costs 77. Every setting drops right detections much faster than
  wrong ones: many right calls are faint, while false positives are mostly loud.
- Quiet shares are a floor (clips only exist around detections), but a gate that drops right
  detections at any savings fails the "no right lost" rule regardless.
- Audio ID's power use goes down instead by running the model on CoreML / the Neural Engine
  (`-openAudioModel` in AudioBirdId.m, NeuralNetwork format, CPU only if it fails to open;
  look for "model provider" in the app log). The per-build CoreML-vs-CPU check it replaced
  matched scores to 0.0005 on all 32 builds it ran, so it was removed.

### Live vs. Identify (call-only) scores

- Identify on a clip makes an observation from the trimmed call (`findCall`'s span by default,
  2 s at the median), re-encoded to AAC by `trimClip`, and Suggestions scores it with
  `scoreSound`: one window, zero-padded to 5 s. Live scored 5 s of audio around the call.
- On 170 labeled 15 s clips (centered window as live, the call span re-encoded as Identify):
  scores differ by 0.15 on average and by > 0.25 on a quarter; the two disagree on ≥ 0.5 for
  22% and on the top species for 15%. No padding closes the gap: centering, tiling the call,
  sliding it across the window at 1 s or 1/3 s steps (max) all leave |d| 0.14–0.16. Skipping
  the AAC re-encode helps a little (0.15 → 0.14, sliding 0.14 → 0.12).
- The call alone is the better score: at 0.5 it keeps 101 of 105 right detections and 25 of
  65 wrong ones (live window: 100 / 44). On the logged confidences, of 149 reported, the call
  keeps 92 of 96 right and 18 of 53 wrong.
- **Shipped**: clips store `callConfidence` (`scoreTrim` in `audioIdSession.ts`, the same
  trim + `scoreSound` Identify runs), shown in the history and on the clip page (which rescores
  as the trim changes), and uploaded with labels. Suggestions also now takes the geomodel
  week from `observed_on_string`, which new local observations have instead of
  `time_observed_at`. Not shipped: dropping detections whose call scores < 0.5 (would lose 4
  right of 96, which breaks the "no right lost" rule; the user's call).
  Shipped as 87be35f (alerts waited for the check, 5 s or more), then reverted at the user's
  call; don't re-ship without asking.

### Model size (int8 head weights, shipped)

- The per-species heads (`att_block*`, `head.`) are 76M of the 105M weights. Storing them
  as int8 per species (`scripts/onnx_weights.py`, called by `build_model.py`) took the
  weights from 210 to 135 MB with no detection change at 0.5 on 400 recordings or 327
  field clips; the geomodel went to int8 too (14 to 7.4 MB, no detection change).
- **Shipped** later: int4 heads with GPTQ rounding (131 to 101 MB; plain rounding was -9/+4),
  then int8 on the encoder at the user's call (101 to 76 MB; field clips 194 to 192 right, 138
  to 137 wrong; recordings unchanged at 476 right). Most of that change comes from the
  encoder's first quarter, which could go back to fp16 for 6 MB. Finer int8 scales (per 16-64
  weights) were no better, and 6 bits lost more. ORT folds the int8 weights back to fp16 at load
  (`session.disable_quant_qdq` in `AudioBirdId.m`), so CoreML and power use see the same
  graph; the cost is ~0.4 s more session load and ~100 MB more peak memory while loading.
  Cast/Mul nodes instead of DequantizeLinear needed no setting but peaked ~370 MB higher.
- eval_clips.py / eval_regions.py sessions don't set that entry, so ORT dequantizes per run
  there: same scores, just slower.
- The model returns NaN for every species on clipped input (samples at or beyond +/-1.0;
  6 of 3,255 windows, from 2 recordings), quantized or not. `isHeard` is false for NaN, so it
  only blanks those windows, but clamping the input to [-1, 1] before the run may fix it.

### Cheaper inference (session 5)

- On the device that logged it, CoreML failed to open, so Audio ID runs on 2 CPU cores
  (26% CPU while listening in MetricKit). `AudioBirdId.m` now logs ORT's error with the
  "model provider" line; read it before anything else, since the Neural Engine would cut
  power far more than any change below.
- Per window: 8.1 GMAC, 74% encoder, 16% spectrogram front end, 9% species heads.
- **Shipped:** STFT front end (`fft_frontend.py`, see the README). Recall unchanged, one
  wrong detection fewer on recordings, field clips +1 right / -1 wrong; 8.4 MB smaller.
- Not shipped: int8 compute for the encoder (static, calibrated on 100 windows 15-20 s
  into the eval recordings): wrong species per recording 0.40 -> 0.69, recall 0.745 ->
  0.723, field clips 49 -> 69 wrong kept, for only ~14% speed. Keeping the head weights
  int8 in memory (no `session.disable_quant_qdq`) saves 210 MB resident but costs ~13% per
  run; MetricKit shows no memory kills, so the weights are folded to fp16 at load.
- Desktop x86 timings mislead for this model: ORT has no fast fp16 Gemm there, so fc1/fc2
  (58 MMAC) took 74% of the time. Count MACs or measure on device.
- The fp32 model differs from the shipped fp16 one by up to 0.15 per score: the model is
  sensitive to precision, so compare variants against the fp16 model, not fp32.

### Session 6: local iNaturalist data, time scoring, noise models

- 528 labels: 225 right, 303 wrong (precision 0.43); 512 with audio (356 of them 15 s). Re-run
  at 0.5: 193 right / 133 wrong still reported. 356 labels now carry a location (0.1 deg is
  enough: they come from ~14 half-degree cells, mostly Seattle and LA/Ventura).
- Red Fox is the biggest error: 85 labels, none right, 47 of the 133 still reported. Harbor
  Seal is next (9). Right non-birds: 5 California Sea Lions (0.52-0.84).
- **Shipped: local rarity filter** (`audioIdLocalSpecies.ts`, `RARE_PER_100K` =
  10). After the session is located it fetches one
  species_counts page (500) per group (birds, mammals, frogs, insects) within 50 km, cached per
  0.1 deg cell for 30 days, and leaves out species under 10 per 100,000 of their group's
  observations there. Exempt: split taxa (`modelName`), groups with < 10,000 observations
  nearby, and species missing from a full page unless even its last species is rare.
  Field (re-run >= 0.5, located): -0 right / -16 wrong; logged >= 0.5: -0 / -33. Holdout (300
  research-grade sound observations from the eval_regions sets, own observation not counted):
  1 true species lost (a vagrant Plumbeous Vireo in Seattle) at 5, 10 and 20 per 100k; 3 at 30.
- Count cuts and 10 km radii don't generalize: field data is common species in well-sampled
  cities. At 10 km, "< 5 observations nearby" dropped 76 wrong / 0 right in the field but
  would have dropped the true species of 20% of holdout recordings (43% of European
  insects). At 50 km, count < 5 loses 1%, < 20 loses 4%; the share (count / group total)
  is what scales with sampling effort. A +-1 month window looked strong (50 km < 10: -66
  wrong) but 44 of those were Red Fox in 2 cells; not holdout-checked, not shipped.
- Time scoring on the 15 s clips (5 s windows every 0.5 s; app runs are 2.5 s apart), at a cut
  that loses 5% of right (8 of 152): center score (= threshold) drops 36 of 137 wrong, max of
  runs 35, area under 5 runs 51, neighbouring run 62, mean of 3 runs 47, fraction of 0.5 s
  windows >= 0.5 73 (needs 5x inference), peak frame prob 57. Seconds of frames with logit > 0
  barely separates (2 right / 27 wrong at its best cut). None drops wrong without losing right.
- BirdNET v3's own human classes (`Homo sapiens_human`, `Human vocal`, cut from the bundled
  heads) score ~0 on every clip, even with speech: useless as a noise gate.
- YAMNet (AudioSet, 4 MB tflite, 20 s for all clips on CPU): speech, wind, rustle and
  footsteps don't separate right from wrong. Breathing-type classes (Breathing, Sigh, Gasp,
  Snoring) flag Red Fox false positives: the user's own breathing heard as a fox (top
  clips 0.5-0.94 Breathing, all fox). "Sigh" above every right clip's max drops 28 wrong;
  but most fox clips score low, a right crow hit 0.41 Snoring and a right jay 0.33
  Breathing, so the margin is thin. Not shipped; a candidate if more fox labels confirm it.
- Learned verifier (logistic regression on the BirdNET 1280-d embedding, species-grouped
  CV): drops 45 wrong at 0 right lost, but 42 are Red Fox and its least confident rights are
  the sea lions: it learned "non-birds are wrong". Not shipped.
- A non-bird threshold of 0.7 leaves 13 of 69 wrong non-birds (7 of 47 foxes) but keeps only 3
  of 5 right sea lions; 0.8: 5 wrong, 2 right. The user's call.
- Not applied to Identify / Suggestions (`SoundSuggestionsContainer`), which still use the
  geomodel alone.


### Session 7: combining scores over time (confirm rule shipped)

- Every number here is "honest": cuts and models fit on training folds, tested on held-out
  species (GroupKFold by predicted species, 5-10 repeats). In-sample cuts overstated J by
  0.02-0.4, and a two-cut rule searched on the labels (neighbour OR peak frame: 45 wrong for
  0 right) fell to J 0.44 vs 0.47 for the neighbour run alone.
- ~30 features from what the app already computes (runs every 2.5 s and their 1/3 s frames,
  merged as AudioBirdId's timeline does). Sharp, repeated evidence wins: second-highest run,
  runs with a frame >= 0.9, timeline peak minus median. Integrated evidence loses: area under
  the runs (J 0.38), timeline area / seconds >= 0.5 / burst count (J < 0): false positives
  (fox-as-breathing, steady noise) are long and moderate. Trees and boosting did no better
  than one-cut rules on 273 clips.
- Waiting matters more than the scorer: with no later run, nothing is worth much (net +7 at
  best); one later run (2.5 s) gets it all; a second adds nothing.
- At the user's weighting (a right lost costs 3 wrong dropped), no added CPU and <= 3 s of
  alert delay: neighbouring run >= 0.45 (net +47 ± 4: ~10 of 194 right lost, ~78 of 133 wrong
  dropped) over a 3-input logistic (+51 ± 13, within noise, more variance) and second-highest
  run (+45). Raising the threshold is net negative (-36). 0.5 for the neighbour loses 19 right.
- **Shipped** (`CONFIRM_SCORE` in `audioIdSession.ts`): a detection counts when the run before
  or after scores >= 0.45; otherwise it waits one run (~2.5 s; inference is ~100 ms, max 128
  ms in the log). Native minScore is lowered to 0.45 so those scores arrive. The summary log
  line counts `unconfirmed` detections.
- Recordings (300 research-grade, eval_regions sets, model every 2.5 s, two phases, geomodel):
  recall 0.650 -> 0.585, wrong species per recording 0.38 -> 0.27. Under 10 s (mostly trimmed
  to one call): recall 0.717 -> 0.566, net -35 per 100; 10-30 s: recall -1.6 to -2 points,
  wrong -26%, net +6/+7 per 100. Single-call birds are the cost; if field `unconfirmed` counts
  or new labels show right ones lost, revisit.

### Session 8: species lost to naming (shipped)

- A Pacific chorus frog observation went undetected because the species wasn't in the app:
  BirdNET calls it *Hyliola regilla*, iNaturalist *Pseudacris regilla*, and `build_model.py`
  matched exact names. The full model scores that clip 0.85. When a species is never detected,
  check `audioIdSpecies.json` for it before tuning anything.
- `build_model.py` now follows iNaturalist's synonyms (`/v1/taxa/<ids>?all_names=true`), then
  the same epithet plus English name (session 9 replaced that with a hand-checked list). 148 species gained
  that way (Hairy Woodpecker, Evening Grosbeak, 60-odd frogs), 89 with their first
  research-grade sounds: 7,994 -> 8,230 outputs, 2 MB more weights.
- 30 bundled taxon IDs had been retired by genus moves (Pacific, Winter and Eurasian Wren, the
  buntings), so the local rarity filter saw no observations of them and dropped them. Rebuilding
  fixed those. It will happen again: rebuild when iNaturalist moves common species.
- 490 research-grade recordings (created from June 2026, 7 regions; threshold and confirm rule,
  geomodel, runs every 2.5 s, no local rarity filter): right 260 -> 348, wrong species 139 -> 145.
  Western US frogs 2 -> 60 of 70, eastern Australian frogs 28 -> 47, others +0 to +4. On 523
  labeled field clips the new species add one detection (Hairy Woodpecker 0.56, on a clip whose
  Wild Turkey ID was wrong).
- (House Swift, merged into Little Swift, was left out here; session 9 restored it.)
- `build_splits.py` was not re-run for the new species. Saved clips of the 30 retired taxa keep
  their old ID, so their trim score no longer updates.
- iNaturalist and Hugging Face both rate-limit; the synonym lookup takes ~5 minutes.

### Session 9: name mismatches no longer drop a species (shipped)

- `build_model.py` also asks iNaturalist where each BirdNET name that isn't a current taxon went
  (252 of them; most were lumped). Several BirdNET names can now be one iNaturalist species: each
  keeps its output (8,436 in all) and any of them reports it. Left out: 3,014 current species
  without research-grade sounds, genera and families.
- The user's rule: when there is no match, don't guess from similar or likely species; add a row
  for the BirdNET species. So only links iNaturalist records count, plus the hand-checked `KNOWN`
  pairs, and the 58 other names have rows with BirdNET's names and a negative taxon ID (`hasTaxon`
  in `audioIdModel.ts`), with no location filter. They added no detection on the 523 field clips.
- Most lumped names' outputs are dormant: on 14 recordings each, Audubon's Warbler, American
  Green-winged Teal, Cordilleran Flycatcher and the western Fox Sparrows peaked at 0.02-0.14 while
  the main name scored 0.9+. House Swift is the exception (*Apus nipalensis*, now in *A. affinis*):
  0 -> 9 of 14 East Asian recordings. No detection changed on the 490 recordings or 523 field clips.
- Taxon IDs retired after a build: `withCurrentTaxa` (`audioIdLocalSpecies.ts`) looks up species
  with geomodel >= 0.1 here but no observations within 50 km, and follows a retired ID to its
  single successor before the rarity filter runs. In 6 cities, with the old table, those at the top
  were nearly all taxonomy mismatches (Pacific Wren 0.99 in Seattle, Eurasian Wren 1.0 in London).
  Active ones are still dropped. Live listening only: Suggestions uses the bundled IDs.
