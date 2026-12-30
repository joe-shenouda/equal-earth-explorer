#!/usr/bin/env python3
"""Repository checks for Equal Earth Explorer."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build

errors = []


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        errors.append(msg)


def main():
    index = (ROOT / "index.html").read_text(encoding="utf-8")
    js = (ROOT / "src" / "app.js").read_text(encoding="utf-8")

    check(build.render_index() == index, "index.html matches src/ build output")
    check(index.count("<h1") == 1, "index.html has exactly one <h1>")
    html_ids = set(re.findall(r'\bid="([^"]+)"', index))
    used_ids = set(re.findall(r"\$\('([^']+)'\)", js)) | set(re.findall(r"getElementById\('([^']+)'\)", js))
    missing = sorted(used_ids - html_ids)
    check(not missing, f"every element id used by app.js exists in index.html ({len(used_ids)} ids)" + (f" missing: {missing}" if missing else ""))

    for needle in [
        '<link rel="canonical" href="https://www.shenouda.nl/equal-earth/">',
        "Equal Earth Explorer — A World in Proportion",
        "Explore a 3D globe and the Equal Earth map",
        'id="viewer"', 'id="scene"', 'id="globe"', 'id="comparison"', 'id="countrySelect"', 'id="privacy"',
        "G-DYDFW7EL6L", "Also published on shenouda.nl", "All 213 projects",
    ]:
        check(needle in index, "index.html contains " + needle)
    for needle in [
        "https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/+esm",
        "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_admin_0_countries.geojson",
        "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson",
    ]:
        check(needle in js, "app.js references runtime data URL " + needle)
    check("@@STYLES@@" not in index and "@@SCRIPT@@" not in index, "no template placeholders left")
    ld = re.search(r'<script type="application/ld\+json">(.*?)</script>', index, re.S)
    check(bool(ld) and "Equal Earth" in ld.group(1), "JSON-LD block present")

    print(f"ids_used={len(used_ids)} app_js={len(js)} chars")
    print("ERRORS:", len(errors))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
