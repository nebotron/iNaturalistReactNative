# Audio ID model (BirdNET v3.0, worldwide, offline)

Audio ID runs **BirdNET+ V3.0 developer preview 3.1** (K. Lisa Yang Center for
Conservation Bioacoustics, Cornell University; Chemnitz University of
Technology; Museum für Naturkunde Berlin), "Powered by BirdNET", licensed
CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), from the full
fp16 ONNX export at https://huggingface.co/tphakala/BirdNET-v3.0-Models.
Changes: the classifier heads are sliced to the 8,436 outputs, for species that iNaturalist
has research-grade sound observations of (birds, frogs, insects, mammals), those
per-species heads (~76M of the 105M weights) are stored as int4 with one scale
per 16 weights, the encoder's weights are stored as int8, and the encoder calculates in fp32.
The result, `ios/iNaturalistReactNative/audio_id.onnx`, is under the same license. The bundled BirdNET geomodel
(`audio_geo.onnx`, V3.0.3, https://huggingface.co/sammlapp/BirdNET_GeoModel)
drops species unlikely at the user's place and week when location is available;
its weights are stored as int8.
Everything runs on device with no network. Poaching and military use are
prohibited by BirdNET's terms of use.

Rebuild and check (from this directory):

    python3 build_model.py <repo>     # model, data files, geomodel, audioIdSpecies.json
    python3 heads_int4.py <repo> <clips>  # heads to int4, encoder to int8; see its header
    python3 compute_fp32.py <repo>    # encoder calculates in fp32, all in one file; last
    python3 build_splits.py <repo>    # audioIdSplits.json, for species iNaturalist split
    python3 eval_regions.py <repo>    # small accuracy check -> report_regions.json

## Weight storage

The encoder's int8 weights are a file-size measure only:
`scripts/onnx_weights.py` follows each with a DequantizeLinear node that ONNX
Runtime folds while loading (with `session.disable_quant_qdq`, set in
`AudioBirdId.m`), before CoreML takes its part of the graph.

The heads' int4 weights stay int4 in memory: `heads_int4.py` stores them with
DequantizeLinear too, and `compute_fp32.py` then has ONNX Runtime's
MatMulNBits multiply by them directly. On a desktop CPU, against folding them,
loading peaks at 0.32 GB instead of 1.1, the session holds 0.33 GB instead of
0.58 after a run and opens in 0.3 s instead of 1, and a run takes as long (~100
ms). On 522 field clips no species' score crossed 0.5: 191 right and 142 wrong
detections before and after.

`build_model.py` stores the heads as int8. Rounding them moved scores by under
0.008 and changed no recording's or
labeled field clip's detections at 0.5 (400 recent recordings from the sets
below, 3,255 windows; 327 field clips). That cut the bundled weights from 210 MB to
135 MB and the geomodel from 14 MB to 7.4 MB.

`heads_int4.py` then takes the heads to int4, which cuts the bundled weights
from 131 MB to 101 MB. Rounding straight to int4 lost 9 detections against 4
gained, so it adjusts the later weights for each one's rounding error (GPTQ),
steered by the heads' inputs on the labeled field clips. It costs a little
accuracy. At 0.5 on 697 of the recordings below (3,445 windows), against the
int8 heads: 7 of 509 right species lost and none gained (recall 0.730 to
0.720), wrong species 265 to 260, top-1 0.735 to 0.736, no score moved by over
0.05, and every changed detection was within 0.02 of the threshold. The field
clips' 194 right and 138 wrong detections didn't change.

It also stores the encoder as int8 (one scale per output channel), from 101 MB
to 76 MB. At 0.5 on 700 of the recordings below (up to two windows each, 1,356
in all), right species stayed at 476 with none lost or gained, wrong ones went
from 237 to 236 and top-1 from 493 to 492; the largest score change was 0.16
(99th percentile 0.06). On 522 field clips, right detections went from 194 to
192 and wrong ones from 138 to 137. Loading peaks ~160 MB higher on a desktop
CPU. Most of the change comes from the encoder's first quarter: leaving that as
fp16 costs 6 MB and keeps field-clip scores within 0.04. To go back to int8
heads and an fp16 encoder, run `build_model.py` alone.

`compute_fp32.py` stores each int4 block's scale as a byte, a fraction of its
species' largest, from 76.7 MB to 71.8 MB. On 522 field clips (ONNX Runtime 1.29)
no species' score moved by over 0.0013 and none crossed 0.5: 191 right and 142
wrong detections before and after. Loading and running take the same time and
memory, since ONNX Runtime expands the scales while loading either way.

## CoreML

CoreML took none of the fp16 model's operations, so `compute_fp32.py` has all but
the per-species heads' products calculate in fp32 on CoreML, from the same stored weights, in one file
(ONNX Runtime can't give CoreML weights kept in others). On Intel Macs, with ONNX
Runtime 1.26, CoreML then took 560 of 585 operations and scores matched the CPU's to
0.001. Opening it for the first time took 4-9 s, wrote 195 MB and peaked at 0.8 GB;
after that it opened in about 2 s. It held ~350 MB, against 414 MB for the fp16
model. Those Macs have no Neural Engine, so a run cost no less there; each
phone compares the two itself before using CoreML (`AudioModelTrial.h`).

On 523 labeled field clips on the CPU, against the fp16 model, right detections went
from 192 to 191 and wrong ones from 137 to 142. The fp16 model had no scores at all
(NaN) for 4 of the clips, which are 3 of those wrong ones; the fp32 one scores every
clip.

## Spectrogram front end

BirdNET computes its spectrogram with a Conv whose 2,050 filters are a
2048-point windowed DFT (1.3 billion multiply-adds per 5 s window, 16% of the
model's). `fft_frontend.py` replaces it with an ONNX STFT, which ONNX Runtime
computes by FFT in fp32, and drops its 8.4 MB of filter weights. Scores moved
by under 0.07 on the 3,255 windows and 0.2 on one field clip; recall was
unchanged, there was one wrong detection fewer on the recordings, and on the
field clips one more right and one fewer wrong. Both front ends are equally
close to the model run in fp32 (mean difference 0.0036 and 0.0037), so the
changes are rounding, not a better or worse spectrogram. On a desktop CPU it
took the front end from 26 to 17 ms per run; ONNX Runtime's FFT is not fast
(~54 us per frame), so vDSP in AudioBirdId.m feeding the model a spectrogram
would cut more. CoreML has no STFT, so with CoreML the front end stays on the
CPU.

## Species iNaturalist names differently

BirdNET and iNaturalist often use different scientific names, and matching on
the name alone silently left out over 300 of them, among them the Pacific
chorus frog (*Hyliola regilla* / *Pseudacris regilla*), most of the West
Coast's frog recordings, the Hairy Woodpecker and the Cordilleran Flycatcher.
`build_model.py` matches, in order:

1. the name itself;
2. iNaturalist's synonyms of each species it has sounds of;
3. `KNOWN`, two pairs checked by hand (iNaturalist doesn't list *Hyliola*);
4. where iNaturalist says a retired name went.

Where that makes several BirdNET names one iNaturalist species (iNaturalist
lumped them), each keeps its output and the app reports the species when any of
them is heard; those rows of `audioIdSpecies.json` end with BirdNET's name.

A name with no match is never matched to a similar one. It gets a row of its
own with BirdNET's names, a negative taxon ID and no location filter: the app
lists it and saves its clips, but it has no species page, an observation made
from it gets no taxon, and Suggestions leaves it out. There were 58 in December
2026, among them subspecies BirdNET treats as species (Audubon's Warbler),
hybrids and domestic animals. The build prints every match and non-match.

iNaturalist also retires taxon IDs after a build (30 by December 2026, such as
the Pacific Wren's). The local rarity filter used to drop those species, as
nobody observes the old ID. `withCurrentTaxa` in `audioIdLocalSpecies.ts` now
looks up species the geomodel finds likely that have no observations nearby,
and uses the taxon each has become. Rebuilding still fixes them everywhere,
including offline.

## Species iNaturalist has split

BirdNET's taxonomy predates some of iNaturalist's splits, and build_model.py
matches the two by name, so a split species maps to the daughter
that kept its name: every Marsh Wren became an Eastern Marsh Wren, every
Warbling Vireo an Eastern Warbling Vireo. `build_splits.py` lists each BirdNET
species with a committed iNaturalist split whose daughter species BirdNET
lacks (88 in November 2026), with up to 600 research-grade observation points
per candidate. The app gives a detection the candidate observed nearest the
user, or the candidates' nearest common ancestor (usually the genus) without a
location or where another candidate is observed within 75 km. Two species,
*Scinax nebulosus* and *Platymantis dorsalis*, had their taxon IDs retired by
out-of-place splits, so they depend on it. Re-run it whenever iNaturalist
commits more splits.

## Accuracy (`report_regions.json`)

Run as the app ran until November 2026, when it went from a window every
second to one every 2.5 s to halve its CPU (not yet re-measured): 5 s
windows every second, the geomodel filter, and a
species counts as heard in a window when it scores 0.3+ and is the window's
top species or scores 0.7+. On the same 923 recordings (600 from
the Seattle area, 323 from the sets below), that top-species rule cut wrong
species per recording from 1.17 to 0.83 (Seattle) and 0.86 to 0.65 (others)
while recall went from 0.927 to 0.925 and 0.920 to 0.916. Raising the
threshold, stricter geomodel cutoffs, a score ratio to the top species, and
requiring consecutive windows all lost more recall for less gain.

| set | n | recall | precision | other species / rec. | top-1 |
|---|---|---|---|---|---|
| Seattle eval sample (before weighting) | 600 | 0.925 | 0.528 | 0.83 | 0.810 |
| birds, Seattle area | 70 | 0.986 | 0.645 | 0.54 | 0.914 |
| birds, California | 70 | 0.886 | 0.449 | 1.09 | 0.700 |
| birds, eastern US | 70 | 0.957 | 0.626 | 0.57 | 0.800 |
| birds, Britain | 70 | 0.971 | 0.660 | 0.50 | 0.857 |
| birds, eastern Australia | 70 | 0.971 | 0.459 | 1.14 | 0.900 |
| frogs, eastern US | 70 | 0.943 | 0.617 | 0.59 | 0.843 |
| frogs, western US | 70 | 0.543 | 0.521 | 0.50 | 0.486 |
| insects, eastern US | 70 | 0.829 | 0.699 | 0.36 | 0.814 |
| insects, Europe | 70 | 0.700 | 0.653 | 0.37 | 0.700 |
| mammals, North America | 70 | 0.857 | 0.645 | 0.47 | 0.843 |

Recordings carry one label, so some "other species" are real background
animals; the geomodel filter dropped the true species for 3 recordings, all
non-bird (2 eastern US insects, 1 western US frog).

Non-birds score lower in the geomodel (Hoary Marmot at Mount Rainier is
0.01-0.03), so they use a 0.0003 cutoff, which still drops species from the
wrong region (Chimpanzee there is 0.0). On 560 recordings of mammals, frogs and
insects (North America, Europe, eastern Australia), it cut wrong non-bird
species per recording from 0.28 to 0.17 and lost 3 of 372 true detections (two
western US frogs the geomodel misplaces); 0.03 lost 15.

Non-bird audio odds are also multiplied by (geomodel score / 0.037) ^ 0.4, so
a sound that is common at the user's place and week needs less audio evidence.
Tuned on 900 recordings (March-August 2025) and checked on the 700 in the
table (from September 2025), it raised non-bird recall from 0.751 to 0.774 and
cut their wrong species per recording from 0.46 to 0.45; bird recordings were
unchanged (0.77 to 0.78 wrong species). The same weighting for birds did no
better than raising their threshold.

That weighting was removed (October 2026): in the field it multiplied Harbor
Seal odds by about 3 near Puget Sound, and all 74 non-bird detections users
labeled were wrong (46 Harbor Seal, 25 Red Fox). Without it, 28 of the 74 would
still have been reported; on the 700 recordings non-bird recall went from
0.777 to 0.754.
