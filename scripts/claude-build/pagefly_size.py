"""PageFly body size of every page in .pagefly files — the number the PageFly
editor's "PageFly body" counter shows (items' data + type, styles, page
customCSS), not the size of the zip on disk. PageFly refuses a page past
256 KB; Claude Build keeps every page under LIMIT_KB for headroom.

    python3 scripts/claude-build/pagefly_size.py out/*.pagefly

Prints one line per page and exits 1 when any page is over the limit.
"""
import json
import sys
import zipfile

LIMIT_KB = 220

strip = lambda o: {k: v for k, v in o.items() if k not in ("__v", "createdAt", "updatedAt")}
size = lambda o: len(json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode())

over = False
for f in sys.argv[1:]:
    with zipfile.ZipFile(f) as z:
        for n in z.namelist():
            d = json.loads(z.read(n))
            items = sum(size({k: v for k, v in i.items() if k in ("data", "type")}) for i in d.get("items", []))
            styles = sum(size(strip(s)) for s in d.get("styles", []))
            css = len((d.get("customCSS") or "").encode())
            kb = (items + styles + css) / 1024
            bad = kb >= LIMIT_KB
            over |= bad
            print(f"{'OVER' if bad else 'ok  '} {kb:6.1f} KB  {f.split('/')[-1]} · {n}")
sys.exit(1 if over else 0)
