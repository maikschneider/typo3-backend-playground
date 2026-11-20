# G12 spike: module iframe of the static demo (Chromium) vs the real backend recorded by G11, same method as
# spikes/g11/diff.py (grayscale difference > 24, share of pixels). python3 spikes/g12/compare.py <13|14>
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops

major = sys.argv[1] if len(sys.argv) > 1 else "14"
root = Path(__file__).resolve().parents[2]
real = root / "spikes" / "g11" / f"rec-v{major}" / "shots"
shots = root / ".cache" / "g12" / f"shots-v{major}"
lst = "records" if major == "14" else "web_list"
# step key (sanitized) → G11 shot of the same document in the real backend
pairs = {
    "web_layout": "web_layout.png",
    f"{lst}_id_192": f"{lst}_id_192.png",
    "media_management": "media_management.png",
    "web_layout_tree_1_1_": "web_layout_tree_1_1_.png",
    "web_layout_tree_2_192_": "web_layout_id_192.png",
    f"{lst}_tree_1_1_": f"{lst}_tree_1_1_.png",
    f"{lst}_tree_2_192_": f"{lst}_id_192.png",
    # id 7 is the third tree node on 14 and the second on 13
    "cold_deep_link_web_layout_id_7": next(
        (name for name in ("web_layout_tree_3_7_.png", "web_layout_tree_2_7_.png") if (real / name).exists()),
        "web_layout_tree_3_7_.png",
    ),
}


def ratio(a: Path, b: Path) -> float:
    one = Image.open(a).convert("L")
    two = Image.open(b).convert("L")
    if one.size != two.size:
        two = two.resize(one.size)
    diff = ImageChops.difference(one, two).point(lambda value: 255 if value > 24 else 0)
    return sum(1 for value in diff.getdata() if value) / (one.size[0] * one.size[1])


rows = []
for shot in sorted(shots.glob("chromium-*.png")):
    run, _, key = shot.stem.partition("__")
    if key not in pairs:
        continue
    reference = real / pairs[key]
    if not reference.exists():
        rows.append({"run": run, "key": key, "ratio": None})
        continue
    rows.append({"run": run, "key": key, "ratio": round(ratio(reference, shot) * 100, 2)})

(root / ".cache" / "g12" / f"pixels-v{major}.json").write_text(json.dumps(rows, indent=2))
measured = [row for row in rows if row["ratio"] is not None]
within = [row for row in measured if row["ratio"] <= 1]
print(f"TYPO3 {major}: {len(within)}/{len(measured)} Chromium screens within 1 % of the real backend ({len(rows) - len(measured)} without reference)")
for row in rows:
    if row["ratio"] is None or row["ratio"] > 1:
        print(f"  {row['run']} {row['key']}: {row['ratio']}%")
