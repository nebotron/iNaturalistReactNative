"""Figure: records, prediction and expert range for three test species."""

import numpy as np, matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import ListedColormap
from predict import Model, xyz
from scipy.spatial import cKDTree

m = Model("out/species_range_model.npz")
d = m.d
p = dict(np.load("work/prep.npz"))
iu = dict(np.load("work/iucn.npz"))
SP = [
    ("Hystrix indica", "Indian crested porcupine", (20, 110, 0, 55)),
    ("Meles leucurus", "Asian badger", (35, 150, 18, 72)),
    ("Erythrocebus patas", "Patas monkey", (-22, 54, -12, 34)),
]
near = cKDTree(xyz(p["hexlat"], p["hexlon"])).query(xyz(m.grid_lat, m.grid_lon), workers=4)[1]
S2 = "#666666"
LAND = "#ecebe8"
BL = "#257de0"
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10, "text.color": "#191919"})
f, ax = plt.subplots(3, 3, figsize=(14, 10.6), facecolor="white")
land = np.full(1800 * 3600, np.nan)
land[d["grid"]] = 1
land = land.reshape(1800, 3600)
for r, (la, co, e) in enumerate(SP):
    s = m.names[la.lower()]
    g = np.full(1800 * 3600, np.nan)
    g[d["grid"]] = m.margin(s, np.arange(len(d["grid"])))
    g = g.reshape(1800, 3600)
    c = d["rec"][d["rec_off"][s] : d["rec_off"][s + 1]]
    j = int(np.flatnonzero(iu["taxa"] == d["taxa"][s])[0])
    h = p["full2hex"][iu["idx"][iu["off"][j] : iu["off"][j + 1]]]
    h = h[h >= 0]
    inside = np.zeros(len(p["hexlat"]), bool)
    inside[h] = 1
    for k in range(3):
        a = ax[r, k]
        a.imshow(land, extent=(-180, 180, -90, 90), cmap=ListedColormap([LAND]), interpolation="nearest")
        if k == 0:
            a.scatter(
                -180 + (c % 1440 + 0.5) / 4,
                90 - (c // 1440 + 0.5) / 4,
                s=16,
                c=BL,
                edgecolors="white",
                linewidths=0.6,
            )
        if k == 1:
            a.imshow(
                np.where(g > 0, 1.0, np.nan),
                extent=(-180, 180, -90, 90),
                cmap=ListedColormap([BL]),
                interpolation="nearest",
            )
        if k == 2:
            x = np.full(1800 * 3600, np.nan)
            x[d["grid"][inside[near]]] = 1
            a.imshow(
                x.reshape(1800, 3600),
                extent=(-180, 180, -90, 90),
                cmap=ListedColormap([BL]),
                interpolation="nearest",
            )
        a.set_xlim(e[0], e[1])
        a.set_ylim(e[2], e[3])
        a.set_xticks([])
        a.set_yticks([])
        a.set_aspect(1 / np.cos(np.radians((e[2] + e[3]) / 2)), adjustable="box")
        for z in a.spines.values():
            z.set_visible(False)
        if r == 0:
            a.set_title(
                ["iNaturalist records", "Model: may occur", "Expert range map (IUCN)"][k],
                fontsize=13,
                loc="left",
                pad=26,
                weight="bold",
            )
        if k == 0:
            a.text(
                0, 1.02, f"{co}  ({len(c)} places recorded)", transform=a.transAxes, fontsize=10.5, color=S2
            )
f.suptitle(
    "Records, prediction and expert range for three test species",
    x=0.02,
    ha="left",
    fontsize=18,
    weight="bold",
    y=0.985,
)
f.text(
    0.02,
    0.012,
    "Species not used when choosing the method; the model never saw the expert maps. Blue = recorded / predicted / inside expert range. Grey = other land.",
    color=S2,
    fontsize=9.5,
)
f.subplots_adjust(left=0.02, right=0.98, top=0.88, bottom=0.04, wspace=0.04, hspace=0.12)
f.savefig("out/species_range_maps.png", dpi=130)
