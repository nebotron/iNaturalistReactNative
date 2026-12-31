# Species range model

Predicts where each of 47,375 land and coastal species may be found, from globally available attributes of a
place (climate, water, terrain, soil, land cover). It is trained on iNaturalist records in a way that stops
"few people looked here" from being learned as "the species is not here".

```bash
bash run.sh DIR      # downloads everything, trains, scores, exports. ~60 GB of disk, 16 GB of memory
python3 predict.py DIR/out/species_range_model.npz at 47.6 -122.3 --top 20
python3 predict.py DIR/out/species_range_model.npz at 47.6 -122.3 --species "Ensatina eschscholtzii"
python3 predict.py DIR/out/species_range_model.npz map "Ensatina eschscholtzii" out.npy
```

`predict.py` needs only numpy. The bundle (60 MB) is not in git.

## In the app

`ios/iNaturalistReactNative/species_ranges.bin` (6.7 MB) holds a ready-made range image for 47,006 species, which
the species page unpacks and shades on its map (`src/sharedHelpers/speciesRanges.ts`). iOS only. To rebuild it (the
second step needs Node 22.18 or later, and checks that every image unpacks unchanged):

```bash
python3 export_app.py DIR/out/species_range_model.npz DIR/out/species_range_pngs.bin
node pack_ranges.js DIR/out/species_range_pngs.bin ../../ios/iNaturalistReactNative/species_ranges.bin
```

Pixels are 0.5° and use the average score of the land in them. That shades less than the point-by-point answers
below: 59% of an IUCN range is shaded (52% on unsampled land) and 80% of what's shaded is right; for eBird, 70%
(60%) and 80%. Pixels of 0.3° and 0.4° scored the same and made a bigger file. `check_app.py` measures this,
on the images before they're packed.

## Habitat detail

0.5° pixels can't show that a great blue heron keeps to shorelines, or a pika to high ground. Once the map is about 1°
wide or less, the app shades only the parts of a range whose land cover and terrain suit the species
(`src/sharedHelpers/speciesHabitats.ts`). For the tiles in view it downloads ESA WorldCover's 10 m map and elevation
(Terrain Tiles on AWS, zoom 10, ~80 KB a tile) and scores each pixel, natively, with 30 numbers per species from
`ios/iNaturalistReactNative/species_habitats.bin` (1.4 MB):

- what's there, how far the water's edge is, and what's within 500 m
- yearly mean temperature against the species' usual one: a 1° grid of what it would be at sea level (ERA5), less
  6.5 °C per km up
- slope, and height above or below the surroundings within 1 km (ridge or valley)

Offline, or for a species not in the file, the whole range stays shaded.

To rebuild it, in the data directory (~15 GB for the records, 17 GB of downloads that aren't kept, half an hour;
needs a C compiler, and `pip install rapidgzip rasterio opencv-python-headless requests numcodecs`):

```bash
curl -O https://inaturalist-open-data.s3.amazonaws.com/observations.csv.gz
python3 habitat_points.py ../../ios/iNaturalistReactNative/species_ranges.bin observations.csv.gz
python3 habitat_features.py
python3 habitat_terrain.py
python3 habitat_fit.py test
python3 habitat_fit.py export ../../ios/iNaturalistReactNative/species_habitats.bin
```

Each species' records are compared with other places people recorded something in the same 0.25° block. In the half of
the world kept out of the fit, a species' records outscore those places 65% of the time on average (10th to 90th
percentile of species: 56% to 78%), 72% of them are on shaded habitat, and so are 49% of the other places. For the
great blue heron it's 74%, 78% and 42%. The file has the 38,674 species that score 55% or more.

Temperature, slope and ridge or valley matter in mountains and hardly at all elsewhere. In a trial with WorldClim
temperatures, they took 1,998 species, scored only in blocks with over 300 m of relief, from 62% to 68%, and species of
flat areas from 64.4% to 65.0%. WorldClim itself can't be redistributed without permission, so the app has ERA5's.

The records are iNaturalist's own, so this isn't an independent test. Places nobody records in are guesses: pikas are
shaded on Mount Rainier's summit ice. Wide views miss some small ponds. The land cover doesn't tell salt water from
fresh, or one kind of forest from another.

## Hotspots

Wildlife Hotspots' "actual and predicted species" mode (`src/components/WildlifeHotspots/predictedSpecies.ts`) names
species a visit could turn up at a place. It takes the species in the search's own results, weighs each by how much of
it was recorded nearby, and by how much of the land cover and terrain within a hotspot's radius suits it, from
`species_habitats.bin`. A place is taken to have as many species as others where people have looked, so well-recorded
hotspots get none. It also tries places near the route where the search found nothing (`nearbyPlaces.ts`): those
where people have recorded other things, and, to counter the bias toward where people go, those on a road where
nobody has recorded anything, which 3 of the 10 suggestions are kept for. Those with the least recorded around them
are tried first. Species without a habitat in the file are never predicted.

How a species' odds fall with distance was fitted to what people found from 2023 on at 4,652 pieces of open US public
land with under 50 observations before then. There, models of this kind were a poor guide to which of several nearby
places is best: picking the place with the most species expected found no more new species than picking the nearest
one. Picking the place with the least recorded within 25 km found about 35% more species new to the area. So a
predicted species counts for half a recorded one, and at most half the suggestions are new places. How often the
species named are found has not been measured, and nor has how much is found where nobody has recorded anything.

## Attributes

| Kind | Attribute | Source |
|---|---|---|
| Temperature | yearly mean, warmest-month high, coldest-month low, growing-season mean | CHELSA 2.1, 1981-2010, 1 km |
| Moisture | yearly, summer and winter rain, rain seasonality, snow, humidity | CHELSA 2.1 |
| Fresh water | distance to any (river of 1 m³/s or more, lake of 0.1 km² or more), to a large river (100 m³/s), to a large lake (10 km²) | HydroRIVERS, HydroLAKES |
| Salt water | distance to the coast | Natural Earth 1:10m |
| Terrain, soil | elevation, ruggedness, soil acidity | WorldClim, SoilGrids |
| Land cover | trees, bare ground, permanent and seasonal water, in the 1 km cell and within ~5 km | Copernicus LC100, 2019 |

Built-up land and crops were left out: they describe where people are. Removing them did not lower accuracy.

## Handling sampling bias

- One record per species per 1 km cell, at most 1,000 cells per species.
- "Absences" come only from places where people recorded something (target-group background), so effort
  is present on both sides and cancels out.
- Heavily visited 1° blocks are down-weighted by the square root of their number of visited cells.
- Final score = attribute score − 2 · ln(1 + km to the nearest record / 200). This keeps species off other
  continents with a suitable climate. It uses raw records, so it brings back a little of the bias;
  results are given with and without it.

## Accuracy

Scored on data that is not from iNaturalist, for species never used to choose the method. AP (average precision)
is the strict score: 1 is perfect, and guessing scores the share of places occupied. AUC is the chance that an
occupied place outranks an empty one. "Unsampled" means hexagons (~250 km²) with no iNaturalist record of
anything, 76% of all land.

Attribute scores, then the final score:

| Test set | Species | Nearest record AUC / AP | Attributes only AUC / AP | Final AUC / AP |
|---|---|---|---|---|
| IUCN expert ranges | 1,218 | .992 / .759 | .986 / .655 | **.993 / .803** |
| - unsampled land | | .991 / .735 | .983 / .614 | **.992 / .782** |
| eBird Status & Trends | 268 | .912 / .733 | .950 / .833 | **.957 / .861** |
| - unsampled land | | .906 / .703 | .939 / .796 | **.948 / .839** |
| Vegetation plots (sPlotOpen) | 1,739 | .925 / .107 | .956 / .128 | **.956 / .136** |

Within 500 km of real presences (telling apart nearby places), AUC goes from .837 (nearest record) to .881 on
IUCN, .753 to .875 on eBird, and .708 to .800 on plots.

**Effect of the bias correction.** Three models trained the same way on the same 2,464 species, AP on unsampled land,
attribute scores without the distance term / with it:

| Model | IUCN | eBird |
|---|---|---|
| Coordinates only, uncorrected | .694 / .753 | .711 / .738 |
| Attributes, uncorrected | .483 / .737 | .694 / .780 |
| Attributes, corrected | .594 / **.789** | .784 / **.837** |

**Yes/no answers.** The cut-off is the 1st percentile of a species' attribute score at its own records:

| Test set | Correct | Found (sensitivity) | Found on unsampled land | Yes answers that are right | Empty places rejected |
|---|---|---|---|---|---|
| IUCN | 98.4% | 69% | 60% | 75% | 99.5% |
| eBird | 89.1% | 81% | 70% | 75% | 92.6% |

"Correct" is flattered by most places being empty (97% for IUCN).

**Every group**, on iNaturalist records from 2° blocks kept out of training, AUC within 500 km, nearest record
then final: birds .63/.77, mammals .65/.74, reptiles .64/.72, amphibians .67/.73, ray-finned fishes .66/.85,
insects .65/.74, arachnids .66/.77, molluscs .66/.88, plants .69/.82, fungi .74/.84. These records carry
iNaturalist's own bias; they are the only check on insects, fungi and other groups without global range data.

## Limits

- The model misses parts of ranges where the species has few records: about 40% of unsampled IUCN range.
  It leans towards saying no.
- Suitable places the species never reached can still be predicted. The patas monkey map, for example,
  wrongly includes parts of southern central Africa.
- The score ranks places. It is not a probability of seeing the species.
- IUCN ranges are drawn smooth and include unsuitable patches; plots miss species that were present.
- Records run through about 2022 (the SINR training set). Open ocean is not covered.
- `predict.py` looks attributes up on a 0.1° (~11 km) grid; scores above used 1 km attributes, so
  its answers near coasts, rivers and mountains are coarser.
- `run.sh` as a whole has not been run from an empty directory; its steps were run one at a time.
- `species_subsets.py` draws a different sample of development species from the one first used to pick the
  method. The test sample is identical.

Code and training data follow SINR (Cole et al., 2023, "Spatial Implicit Neural Representations for Global-Scale
Species Mapping"), which also packages the IUCN and eBird sets. Those two were only used
for scoring. Check each source's licence before shipping anything built on it.
