"""G11 spike: pixel difference per module between the real backend and the replay screenshots.
Usage: python3 spikes/g11/diff.py <13|14>  (needs Pillow; spike tooling only)"""
import json, sys
from pathlib import Path
from PIL import Image, ImageChops

major = sys.argv[1]
here = Path(__file__).parent
rows = []
for real in sorted((here / f'rec-v{major}' / 'shots').glob('*.png')):
    replay = here / f'out-v{major}' / 'shots' / real.name
    if not replay.exists():
        rows.append((real.stem, 100.0)); continue
    a = Image.open(real).convert('L'); b = Image.open(replay).convert('L')
    diff = ImageChops.difference(a, b).point(lambda v: 255 if v > 24 else 0)
    rows.append((real.stem, round(100 * sum(diff.histogram()[255:]) / (a.width * a.height), 2)))
(here / f'out-v{major}' / 'pixel-diff.json').write_text(json.dumps(dict(rows), indent=2))
bad = [r for r in rows if r[1] > 1.0]
print(f'TYPO3 {major}: {len(rows) - len(bad)}/{len(rows)} screens within 1% pixel difference')
for name, pct in sorted(bad, key=lambda r: -r[1]): print(f'  {name}: {pct}%')
