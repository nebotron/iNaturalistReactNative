#!/bin/bash
# Rebuild everything in an empty directory with ~60 GB free: bash run.sh DIR
# About 3 hours on 4 cores and 16 GB, plus downloads. Needs:
# pip install torch numpy scipy pandas pyarrow rasterio pyogrio shapely h3 h5py hdf5plugin matplotlib pillow
# and Node 22.18 or later
set -euo pipefail
S=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"; cd "$1"; mkdir -p dl/{sinr,rivers,lakes,wc,ne,taxa,chelsa,lc,sage} work out
get() { [ -s "$2" ] || { curl -sSfL --retry 5 --retry-all-errors -o "$2.part" "$1" && mv "$2.part" "$2"; }; }

get "https://data.caltech.edu/records/b0wyb-tat89/files/data.zip?download=1" dl/sinr/data.zip
get https://data.hydrosheds.org/file/HydroRIVERS/HydroRIVERS_v10_shp.zip dl/rivers/r.zip
get https://data.hydrosheds.org/file/hydrolakes/HydroLAKES_polys_v10_shp.zip dl/lakes/l.zip
get https://geodata.ucdavis.edu/climate/worldclim/2_1/base/wc2.1_30s_elev.zip dl/wc/elev.zip
get https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip dl/ne/land.zip
get https://inaturalist-open-data.s3.amazonaws.com/taxa.csv.gz dl/taxa/taxa.csv.gz
for v in bio1 bio5 bio6 bio12 bio15 bio18 bio19 hurs_mean gst swe; do
  get https://os.zhdk.cloud.switch.ch/chelsav2/GLOBAL/climatologies/1981-2010/bio/CHELSA_${v}_1981-2010_V.2.1.tif dl/chelsa/$v.tif
done
get https://files.isric.org/soilgrids/latest/data_aggregated/1000m/phh2o/phh2o_0-5cm_mean_1000.tif dl/chelsa/phh2o_soil.tif
for v in Tree Crops Bare BuiltUp PermanentWater SeasonalWater; do
  get https://zenodo.org/api/records/3939050/files/PROBAV_LC100_global_v3.0.1_2019-nrt_$v-CoverFraction-layer_EPSG-4326.tif/content dl/lc/$v.tif
done
Z=https://zenodo.org/api/records/21297133/files
get $Z/eval_plot_metadata.csv/content dl/sage/plots.csv
get $Z/species_names.csv/content dl/sage/names.csv
for z in dl/*/*.zip; do unzip -qn "$z" -d "$(dirname "$z")"; done
python3 "$S/download_plots.py"

for x in observations expert_ranges expert_ranges_hex; do python3 "$S/$x.py"; done
for x in coast rivers lakes; do python3 "$S/water_masks.py" $x; done
python3 "$S/points.py"; python3 "$S/plots.py"
for p in "" sp_; do for x in clim:bio1,bio5,bio6,bio12,bio15,bio18,bio19,gst,swe,hurs_mean terrain coast river_big lake_big fresh; do
  python3 "$S/features.py" $x $p
done; done
for v in Tree Crops Bare BuiltUp PermanentWater SeasonalWater; do
  python3 "$S/landcover.py" $v; python3 "$S/landcover_features.py" $v
done
for x in assemble prep species_subsets; do python3 "$S/$x.py"; done

METHOD="--loss tg --inp env --alpha 0.5 --drop BuiltUp,Crops"
SMALL="--cols work/testcols.npy --steps 2500 --th 4"
python3 "$S/train.py" final $METHOD --full --steps 5000 --th 4
python3 "$S/train.py" t_tg $METHOD $SMALL
python3 "$S/train.py" t_uni_env --loss uni --inp env $SMALL
python3 "$S/train.py" t_uni_geo --loss uni --inp geo $SMALL
python3 "$S/evaluate.py" final --split dev --sub .1 --near --beta 0,2 --out out/dev.csv
python3 "$S/evaluate.py" final --split test --sub .1 --near --beta 0,2 --out out/test.csv
python3 "$S/evaluate.py" final,t_tg,t_uni_env,t_uni_geo --split test --sub .1 --near --beta 0,2 --only work/testcols.npy --out out/test_cmp.csv
python3 "$S/holdout.py" final 2
python3 "$S/yes_no.py" final 2 .1 .1
python3 "$S/export.py" final 2 1
python3 "$S/maps.py"
python3 "$S/export_app.py" out/species_range_model.npz out/species_range_pngs.bin
python3 "$S/check_app.py" out/species_range_pngs.bin
node "$S/pack_ranges.js" out/species_range_pngs.bin out/species_ranges.bin
curl -sS -o taxa.csv.gz https://inaturalist-open-data.s3.amazonaws.com/taxa.csv.gz
python3 "$S/export_counts.py" out/species_range_model.npz taxa.csv.gz out/species_counts.bin
