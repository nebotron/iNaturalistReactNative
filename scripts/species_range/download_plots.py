"""Fetch only the evaluation files from the 3.8 GB SAGE archive, by byte range."""

import subprocess, tarfile, re

U = "https://zenodo.org/api/records/21297133/files/sage_benchmark_data.tar/content"


def rng(a, b, out=None):
    for _ in range(4):
        p = subprocess.run(
            ["curl", "-sSfL", "-r", f"{a}-{b}", U] + (["-o", out] if out else []), capture_output=True
        )
        if p.returncode == 0:
            return p.stdout
    raise SystemExit(p.stderr)


pos = 0
want = []
while pos < 3848519680:
    h = rng(pos, pos + 511)
    if h.strip(b"\x00") == b"":
        break
    t = tarfile.TarInfo.frombuf(h, "utf-8", "replace")
    print(t.name, t.size, flush=True)
    if re.search(
        "eval_targets|eval_location|val_indices|test_indices|targets/species_names|species_properties", t.name
    ):
        want.append((t.name.replace("/", "__"), pos + 512, t.size))
    pos += 512 + (t.size + 511) // 512 * 512
for n, a, s in want:
    rng(a, a + s - 1, f"dl/sage/{n}")
    print("got", n, s)
