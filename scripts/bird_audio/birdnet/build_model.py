# Builds Audio ID's bundled, offline model and species table:
#  - BirdNET v3.0 (full, fp16, from a pinned revision of
#    tphakala/BirdNET-v3.0-Models) with its per-class tensors sliced to the
#    species iNaturalist has research-grade sound observations of, matched by
#    scientific name, or by a synonym where the two use
#    different names (BirdNET's Hyliola regilla is iNaturalist's Pseudacris
#    regilla). Weights go in ios/iNaturalistReactNative/audio_id.data<N>
#    files under 95 MB each (GitHub's limit is 100 MB) next to audio_id.onnx;
#    the Xcode project bundles audio_id.data0-1, so update it if the count changes.
#    The per-species head weights (~76M of the model's 105M) are stored as
#    int8 per class, which ORT turns back into fp16 at load (onnx_weights.py):
#    no detection changed on 400 recordings or 327 labeled field clips.
#    Its spectrogram Conv is replaced by an FFT (fft_frontend.py).
#  - src/components/AudioId/audioIdSpecies.json: [iNaturalist's scientific name, common name,
#    taxon ID (negative for a BirdNET species iNaturalist has no match for),
#    geomodel index or -1, 1 if a bird] per model output, and
#    BirdNET's name where the species also has another output. The app's
#    geomodel cutoff is 0.03 for birds; at that cutoff it dropped the true
#    species for 17% of insect and 3% of frog recordings, so other taxa use
#    0.0003 (eval_regions.py).
#  - ios/iNaturalistReactNative/audio_geo.onnx: the BirdNET geomodel, its
#    weights stored as int8 (no Audio ID detection changed on 400 recordings).
# Usage (from this directory): python3 build_model.py <repo root>
import collections, csv, io, json, os, re, sys, time, urllib.parse, urllib.request, zipfile
import numpy as np, onnx
from onnx import numpy_helper
from huggingface_hub import hf_hub_download
repo = sys.argv[1]; ios = f"{repo}/ios/iNaturalistReactNative"
sys.path.insert(0, f"{repo}/scripts"); sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from onnx_weights import store_int8
from fft_frontend import fft_frontend
from model_files import save_weights
HF, REV = "tphakala/BirdNET-v3.0-Models", "71e1ffb06c0323a3428536ac02f4ecc59742c4d6"
GEO, GEO_FILE = "sammlapp/BirdNET_GeoModel", "BirdNET+_Geomodel_V3.0.3_Global_12K"
TAXONOMY = "https://www.inaturalist.org/taxa/inaturalist-taxonomy.dwca.zip"

def get_json(url):
    for attempt in range(8):
        try:
            out = json.loads(urllib.request.urlopen(url, timeout=120).read()); time.sleep(1); return out
        except Exception as e: print("retry", e); time.sleep(6 * (attempt + 1))
    sys.exit(f"failed: {url}")
def download(url, path):
    if not os.path.exists(path): urllib.request.urlretrieve(url, path)
    return path

if not os.path.exists("inat_sound_species.json"):  # ~25 requests
    out = []
    for p in range(1, 30):
        r = json.loads(urllib.request.urlopen(
            "https://api.inaturalist.org/v1/observations/species_counts?sounds=true&quality_grade=research"
            f"&per_page=500&page={p}&locale=en", timeout=120).read())["results"]
        if not r: break
        out += [dict(id=x["taxon"]["id"], name=x["taxon"]["name"], common=x["taxon"].get("preferred_common_name"),
                     iconic=x["taxon"].get("iconic_taxon_name")) for x in r]
        time.sleep(1.5)
    json.dump(out, open("inat_sound_species.json", "w"))
sounds = json.load(open("inat_sound_species.json"))
inat = {s["name"]: s for s in sounds}
labels = [l.strip().split("_", 1) for l in open(hf_hub_download(HF, "full/birdnet-v3.0-preview3.1-labels-b1.txt", revision=REV))]
geo_labels = [l.split("\t") for l in open(hf_hub_download(GEO, f"{GEO_FILE}_Labels.txt"))]
geo_name = {l[1]: i for i, l in enumerate(geo_labels)}; geo_id = {int(l[0]): i for i, l in enumerate(geo_labels) if l[0].isdigit()}

# iNaturalist species whose name BirdNET doesn't have: look for their synonyms
# in its labels.
label_names = {name for name, _ in labels}
if not os.path.exists("inat_synonyms.json"):  # ~155 requests
    ids = [s["id"] for s in sounds if s["name"] not in label_names]; out = {}
    for i in range(0, len(ids), 30):
        url = f"https://api.inaturalist.org/v1/taxa/{','.join(map(str, ids[i:i + 30]))}?all_names=true"
        for t in get_json(url)["results"]: out[t["id"]] = [n["name"] for n in t.get("names") or [] if n.get("locale") == "sci"]
    json.dump(out, open("inat_synonyms.json", "w"))
synonyms = json.load(open("inat_synonyms.json")); found = {}
for s in sounds:
    if s["name"] in label_names: continue
    for name in set(synonyms.get(str(s["id"]), [])) & label_names - set(inat): found.setdefault(name, []).append(s)
# Checked by hand, as iNaturalist doesn't record where these names went. Add to
# this rather than matching on similar names.
KNOWN = {"Hyliola regilla": "Pseudacris regilla", "Ranoidea caerulea": "Pelodryas caerulea"}
for name, now in KNOWN.items():
    if name not in inat: found[name] = [inat[now]]
for name, matches in sorted(found.items()):
    # A name that belongs to several iNaturalist species says too little
    if len(matches) > 1: print("ambiguous:", name, [s["name"] for s in matches]); continue
    inat[name] = matches[0]; print("synonym:", name, "->", matches[0]["name"])

# BirdNET names that aren't a current iNaturalist taxon: ask iNaturalist where
# each went. Most were lumped (Empidonax occidentalis into E. difficilis).
with zipfile.ZipFile(download(TAXONOMY, "inat_taxonomy.zip")) as z:
    active, bird_genera = {}, set()
    for r in csv.DictReader(io.TextIOWrapper(z.open("taxa.csv"), "utf8")):
        active[r["scientificName"]] = (int(r["id"]), r["taxonRank"])
        if r["class"] == "Aves": bird_genera.add(r["genus"])
active.update({s["name"]: (s["id"], "species") for s in sounds})  # newer than the monthly export
unknown = [name for name, _ in labels if name not in inat and name not in active]
renamed = json.load(open("inat_renamed.json")) if os.path.exists("inat_renamed.json") else {}
for name in unknown:  # one request each, ~250
    if name in renamed: continue
    renamed[name] = [[t["id"], t["name"], t["rank"], t["is_active"], t.get("current_synonymous_taxon_ids"), t.get("matched_term")]
                     for t in get_json("https://api.inaturalist.org/v1/taxa?per_page=30&is_active=any&q=" + urllib.parse.quote(name))["results"]]
    json.dump(renamed, open("inat_renamed.json", "w"))
name_of = {i: n for n, (i, _) in active.items()}
def current_species(name):
    """The current iNaturalist species name BirdNET's `name` belongs to, or None."""
    results = renamed[name]
    into = {i for _, n, _, is_active, ids, _ in results if n == name and not is_active for i in ids or []}
    names = {name_of.get(i) for i in into}
    # else a current taxon with it as a synonym
    names = names or {n for _, n, rank, is_active, _, term in results if is_active and term == name and rank in ("species", "subspecies")}
    species = {" ".join(n.split()[:2]) for n in names if n}
    return species.pop() if len(species) == 1 else None
by_name = {s["name"]: s for s in sounds}
# Names iNaturalist has no answer for keep a row of their own, as BirdNET has
# them: not matched to a similar name, and not left out. They have no taxon, so
# their ID is negative, from their place in BirdNET's labels.
position = {name: i for i, (name, _) in enumerate(labels)}
for name in unknown:
    now = current_species(name)
    if now in by_name: inat[name] = by_name[now]; print("renamed:", name, "->", now)
    elif now in active: print("no sounds, left out:", name, "->", now)
    else:
        inat[name] = dict(id=-1 - position[name], name=name, common=labels[position[name]][1],
                          iconic="Aves" if name.split()[0] in bird_genera else None)
        print("no match, kept as BirdNET's:", name, "| iNaturalist has", [t[1] for t in renamed[name]][:5])
geo_model = onnx.load(hf_hub_download(GEO, f"{GEO_FILE}_FP16.onnx"))
store_int8(geo_model); onnx.save(geo_model, f"{ios}/audio_geo.onnx")

# Species the last build had that iNaturalist has no such sounds of any more
# (most after a taxon change) stay, if their taxon is still active.
bundled = {s[2]: s for s in json.load(open(f"{repo}/src/components/AudioId/audioIdSpecies.json"))}
have = {s["id"] for s in inat.values()}
gone = [s for s in bundled.values() if s[2] not in have and s[0] in label_names and s[0] not in inat]
for i in range(0, len(gone), 30):
    url = "https://api.inaturalist.org/v1/taxa/" + ",".join(str(s[2]) for s in gone[i:i + 30])
    for t in get_json(url)["results"]:
        old = bundled[t["id"]]
        if t["is_active"]: inat[old[0]] = dict(id=old[2], name=old[0], common=old[1], iconic=t["iconic_taxon_name"])
        print("kept:" if t["is_active"] else "retired:", old[0])

# Several BirdNET names can be one iNaturalist species. Each keeps its output;
# all but one, the one with iNaturalist's name if any, also list BirdNET's name.
names_of = {}
for name, _ in labels:
    if name in inat: names_of.setdefault(inat[name]["id"], []).append(name)
idx, species = [], []
for i, (name, common) in enumerate(labels):
    s = inat.get(name)
    if not s: continue
    names = names_of[s["id"]]
    main = s["name"] if s["name"] in names else names[0]
    idx.append(i)
    g = next((g for g in (geo_id.get(s["id"]), geo_name.get(s["name"]), geo_name.get(name)) if g is not None), -1)
    species.append([s["name"], s["common"] or common, s["id"], g, int(s["iconic"] == "Aves")]
                   + ([name] if name != main else []))
    if name != main: print("shares its species:", name, "->", s["name"])
left_out = collections.Counter(active.get(name, (0, "no current taxon"))[1] for name, _ in labels if name not in inat)
print("left out, by iNaturalist rank (species have no research-grade sounds):", dict(left_out))
json.dump(species, open(f"{repo}/src/components/AudioId/audioIdSpecies.json", "w"), separators=(",", ":"))

m = onnx.load(hf_hub_download(HF, "full/birdnet-v3.0-preview3.1-fp16-b1.onnx", revision=REV)); g = m.graph
N = g.output[0].type.tensor_type.shape.dim[1].dim_value; idx = np.array(idx)
for i, t in enumerate(g.initializer):  # per-class tensors: attention/classification convs, linear head
    a = numpy_helper.to_array(t)
    if a.ndim and a.shape[0] == N and t.name.startswith(("att_block", "head.")):
        g.initializer[i].CopyFrom(numpy_helper.from_array(a[idx], t.name))
del g.value_info[:]
g.output[0].type.tensor_type.shape.dim[1].dim_value = len(idx)
for o in list(g.output[1:]): g.output.remove(o)
# Per-frame logits of the second attention block, [batch, species, 15] per 5 s
# window, for finding when in a clip the species calls (AudioBirdId timeline).
g.node.append(onnx.helper.make_node("Cast", ["/cla_1/Conv_output_0"], ["frames"], to=onnx.TensorProto.FLOAT))
frames = onnx.helper.make_tensor_value_info("frames", onnx.TensorProto.FLOAT, [None, len(idx), None])
frames.type.tensor_type.shape.dim[0].CopyFrom(g.output[0].type.tensor_type.shape.dim[0])
g.output.append(frames)
fft_frontend(m)
store_int8(m, ["att_block.", "att_block2.", "head."])
n = save_weights(m, ios)
print(len(species), "species,", n, "weight files; now run heads_int4.py, or the app is ~30 MB bigger")
