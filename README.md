# Equal Earth Explorer

See the world fairly: explore a 3D globe and the Equal Earth equal-area map, compare countries at the same scale, and see what different projections do to size and shape.

**Project page:** [www.shenouda.nl/equal-earth-explorer](https://www.shenouda.nl/equal-earth-explorer/)  
**Live demo:** [www.shenouda.nl/equal-earth](https://www.shenouda.nl/equal-earth/)

[![CI](https://github.com/joe-shenouda/equal-earth-explorer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/joe-shenouda/equal-earth-explorer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/Live%20demo-online-2ea44f?style=flat-square)](https://www.shenouda.nl/equal-earth/)

![Equal Earth Explorer 3D globe with country labels and the Discover panel](screenshot.png)

## Features

- **Discover**: search 242 countries and territories, click the map or 3D globe, or use the keyboard-accessible directory. The country card shows mapped area, continent and subregion, ISO A2/A3 codes, dated population estimate, dated GDP estimate in USD millions, economy group, income group, entity type and the dataset sovereignty field. Missing `-99` sentinel values and empty fields are omitted; ISO fields fall back to `ISO_A2_EH` / `ISO_A3_EH`; a recorded population of 0 is shown as no resident population; GDP values of 0 or `-99` stay hidden.
- **Two linked views**: a 3D globe (WebGL) and the Equal Earth projection (Canvas), with drag/scroll/pinch, zoom buttons, fly-to, labels toggle, adjustable central meridian and fullscreen.
- **Size lab**: compare two places side by side at the same scale with their area ratio and six presets: Africa × Greenland (≈14×), Canada × Greenland, China × Greenland, Australia × Greenland, India × Greenland and Japan × Greenland. Ratios are computed live from generalized spherical polygon areas.
- **Distortion lens**: 4° spherical circles shown on Equal Earth (area preserved), Mercator (areas inflate toward the poles, clipped at ±85.05°) and the 3D globe, with an optional equal-area circle overlay.
- **The story and sourced explainers**: how Equal Earth was designed in 2018 by Bojan Šavrič, Tom Patterson and Bernhard Jenny, what equal area does and does not promise, how to read the Natural Earth fields and sentinel handling, Mercator versus Equal Earth in the distortion lens, how the size lab computes ratios, and a sources panel. Every explainer links to primary sources inline.
- **Privacy and accessibility**: Google Analytics (GA4) loads directly without a consent dialog, with a skip link, ARIA labels, reduced-motion support, mobile layout and touch gestures.

## Runtime data and libraries

The page fetches two runtime resources (internet required; a loading error shows a Retry state):

- `d3-geo@3.1.1` ES module from jsDelivr (`https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/+esm`, ISC licence).
- Natural Earth 1:50m Admin 0 countries GeoJSON (`nvkelso/natural-earth-vector`, public domain), pinned to commit `ca96624a56bd078437bca8184e78163e5039ad19` on both jsDelivr and the GitHub raw fallback. The page verifies the SHA-256 `3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb` before parsing and falls back to the second host when a fetch or integrity check fails.
- **Upstream check, 30 December 2026**: `scripts/check_upstream.py` recorded that the upstream repository HEAD is exactly the pinned commit `ca96624a56bd078437bca8184e78163e5039ad19` (2 June 2022, "marine for both #697 and #735"), the latest commit touching this file is `9380cca83db5f9aef52d5e762765100745f84b27` (13 May 2022, "v5.1.1 DBF var char length fix"), and the raw content SHA-256 at upstream HEAD equals the pinned SHA-256. Because equal hashes alone do not prove there is no newer upstream commit, both the repository HEAD commit and the latest file-touching commit are stored in `data/upstream_check.json` and validated by `scripts/check.py`. See `docs/UPSTREAM-CHECK-2026-12-30.md`.

Areas are calculated from generalized boundaries on a sphere, not official national area statistics. Population estimates are dated, not live.

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/index.template.html` | Page shell with `@@STYLES@@` and `@@SCRIPT@@` placeholders |
| `src/styles.css` | Stylesheet inlined by the build |
| `src/app.js` | Projection, globe, size lab, distortion lens, search and panel logic |
| `scripts/build.py` | Assembles `index.html` from `src/` |
| `scripts/check.py` | Build comparison, element-id coverage, metadata, runtime URL, sentinel handling and upstream-check invariants |
| `scripts/check_upstream.py` | Network check of upstream HEAD commit, latest file-touching commit and content SHA-256; writes `data/upstream_check.json` |
| `data/upstream_check.json` | Recorded 30 December 2026 upstream HEAD, file commit and content hash |
| `docs/UPSTREAM-CHECK-2026-12-30.md` | Year-end upstream verification report and content-change summary |
| `scripts/link_check.py` | Owned, runtime and source URL checker used by the monthly link-check workflow |

## Build and test

```bash
python scripts/build.py   # writes index.html
python scripts/check.py   # must exit 0
node --check src/app.js   # syntax check
python scripts/check_upstream.py   # optional network check; rewrites data/upstream_check.json
```

GitHub Actions runs the syntax check and `scripts/check.py` on every push and pull request. A monthly `Link check` workflow runs `scripts/link_check.py` against the owned URLs, the two pinned runtime URLs plus d3-geo, and the source links on the page. Hard 404/410/451 responses fail the check; bot blocks, rate limits and timeouts are reported as blocked or unverified.

## Year-end snapshot

On 30 December 2026 the year-end pass added the unused Natural Earth fields with sentinel handling, six size-lab presets, four sourced explainers in The story and the recorded upstream HEAD/content check. No runtime data or pin changed, and no 2027 data is claimed.

## Attribution and license

- Equal Earth projection: Bojan Šavrič, Tom Patterson, Bernhard Jenny (2018).
- Natural Earth: public domain (https://www.naturalearthdata.com/, terms at https://www.naturalearthdata.com/about/terms-of-use/).
- d3-geo: ISC licence.
- Application code: MIT (see [LICENSE](LICENSE)). Built by [Joseph Shenouda](https://www.shenouda.nl/).
