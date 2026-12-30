#!/usr/bin/env python3
"""Repository checks for Equal Earth Explorer."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build

errors = []

COMMIT = "ca96624a56bd078437bca8184e78163e5039ad19"
NATURAL_EARTH_SHA256 = "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb"


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        errors.append(msg)


def main():
    index = (ROOT / "index.html").read_text(encoding="utf-8")
    js = (ROOT / "src" / "app.js").read_text(encoding="utf-8")
    upstream = json.loads((ROOT / "data" / "upstream_check.json").read_text(encoding="utf-8"))

    check(build.render_index() == index, "index.html matches src/ build output")
    check(index.count("<h1") == 1, "index.html has exactly one <h1>")
    html_ids = set(re.findall(r'\bid="([^"]+)"', index))
    used_ids = set(re.findall(r"\$\('([^']+)'\)", js)) | set(re.findall(r"getElementById\('([^']+)'\)", js))
    missing = sorted(used_ids - html_ids)
    check(not missing, f"every element id used by app.js exists in index.html ({len(used_ids)} ids)" + (f" missing: {missing}" if missing else ""))

    for needle in [
        '<link rel="canonical" href="https://www.shenouda.nl/equal-earth/">',
        "Equal Earth Explorer: A World in Proportion",
        "Explore a 3D globe and the Equal Earth map",
        'id="viewer"', 'id="scene"', 'id="globe"', 'id="comparison"', 'id="countrySelect"',
        'id="rowContinent"', 'id="rowIso"', 'id="rowPopulation"', 'id="rowGdp"', 'id="rowEconomy"', 'id="rowIncome"',
        'id="countryContinent"', 'id="countryIso"', 'id="countryGdp"', 'id="countryEconomy"', 'id="countryIncome"',
        'data-preset="canada"', 'data-preset="china"', 'data-preset="australia"', 'data-preset="india"', 'data-preset="japan"',
        'id="explainer-equal-area"', 'id="explainer-geography"', 'id="explainer-mercator"', 'id="explainer-sizelab"',
        "ISO_A2_EH", "ISO_A3_EH", "Sentinel",
        "G-DYDFW7EL6L", "Also published on shenouda.nl", "All 213 projects",
    ]:
        check(needle in index, "index.html contains " + needle)
    for needle in [
        "https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/+esm",
        "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@" + COMMIT + "/geojson/ne_50m_admin_0_countries.geojson",
        "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/" + COMMIT + "/geojson/ne_50m_admin_0_countries.geojson",
    ]:
        check(needle in js, "app.js references pinned runtime data URL " + needle)
    check(NATURAL_EARTH_SHA256 in js, "app.js checks the pinned Natural Earth SHA-256")
    check("@@STYLES@@" not in index and "@@SCRIPT@@" not in index, "no template placeholders left")
    ld = re.search(r'<script type="application/ld\+json">(.*?)</script>', index, re.S)
    check(bool(ld) and "Equal Earth" in ld.group(1), "JSON-LD block present")
    check("gtag('config', 'G-DYDFW7EL6L')" in index, "GA4 loads directly with gtag config")
    for forbidden in ["Optional analytics", "Allow analytics", "No thanks", "privacyTitle", "privacyButton", "denyAnalytics", "allowAnalytics", "ee-analytics", "consent', 'default'", "analytics_storage"]:
        check(forbidden not in index and forbidden not in js, "analytics consent UI removed: " + forbidden)
    check("gtag('consent'" not in index and "analyticsPreference" not in js, "no consent-mode gate remains in HTML or JavaScript")
    check("\u2014" not in index and "\u2013" not in index, "no em/en dash characters in index.html")

    # Upstream HEAD and content check
    check(upstream.get("pinnedCommit") == COMMIT and upstream.get("contentSha256") == NATURAL_EARTH_SHA256,
          "upstream check pins the same commit and content SHA-256 as the runtime loader")
    check(bool(re.fullmatch(r"[0-9a-f]{40}", str(upstream.get("upstreamHeadCommit", "")))) and
          bool(re.fullmatch(r"[0-9a-f]{40}", str(upstream.get("latestCommitTouchingFile", {}).get("commit", "")))),
          "upstream check records repository HEAD and latest file-touching commit")
    check(upstream.get("contentMatchesPinned") is True and
          upstream.get("upstreamHeadEqualsPinned") == (upstream.get("upstreamHeadCommit") == COMMIT) and
          upstream.get("newerUpstreamCommitThanPinned") == (upstream.get("upstreamHeadCommit") != COMMIT),
          "upstream check truthfully records HEAD vs pinned commit and content match")
    check(upstream.get("checked") == "2026-12-30" and (ROOT / "docs" / "UPSTREAM-CHECK-2026-12-30.md").exists(),
          "30 December 2026 upstream check note exists")
    for expl in ["explainer-equal-area", "explainer-geography", "explainer-mercator", "explainer-sizelab"]:
        block = re.search(r'<section id="' + expl + r'">(.*?)</section>', index, re.S)
        check(bool(block) and "<a href=\"https://" in block.group(1), expl + " links a primary source inline")
    check("cleanValue(p.ISO_A2) || cleanValue(p.ISO_A2_EH)" in js and "rawGdp !== null && rawGdp > 0" in js,
          "app.js applies sentinel cleaning and ISO EH fallback")
    check("f.entityType = cleanValue(p.TYPE)" in js and "f.type = cleanValue(p.TYPE)" not in js,
          "app.js stores Natural Earth TYPE as entityType without overwriting GeoJSON Feature type")

    print(f"ids_used={len(used_ids)} app_js={len(js)} chars")
    print("ERRORS:", len(errors))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
