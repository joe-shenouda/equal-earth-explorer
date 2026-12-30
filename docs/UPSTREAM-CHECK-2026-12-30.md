# Equal Earth upstream check: 30 December 2026

This note records the year-end verification of the pinned Natural Earth country layer and the content additions made on 30 December 2026.

## Pinned upstream source

| Field | Value |
| --- | --- |
| Repository | https://github.com/nvkelso/natural-earth-vector |
| File | `geojson/ne_50m_admin_0_countries.geojson` |
| Pinned commit | `ca96624a56bd078437bca8184e78163e5039ad19` |
| Pinned commit date | 2022-06-02T07:25:00Z |
| Pinned commit subject | marine for both #697 and #735 |
| Upstream default branch HEAD | `ca96624a56bd078437bca8184e78163e5039ad19` |
| Upstream HEAD date | 2022-06-02T07:25:00Z |
| Latest commit touching this file | `9380cca83db5f9aef52d5e762765100745f84b27` (2022-05-13T05:33:10Z, v5.1.1 DBF var char length fix) |
| Content SHA-256 at upstream HEAD | `3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb` |
| Content matches pinned SHA-256 | true |
| Upstream HEAD equals pinned commit | true |

Result: **upstream head equals pinned commit and content SHA is unchanged**. Matching content hashes alone would not prove there is no newer upstream commit, so the check also records the repository HEAD commit and the latest commit touching the file path. Both are stored in `data/upstream_check.json` and checked by `scripts/check.py`. Reproduce the network check with `python scripts/check_upstream.py`.

## Year-end content additions

- Country card surfaces unused Natural Earth properties: continent, subregion, ISO A2 and A3 codes, dated population estimate, dated GDP estimate in millions of USD, economy group and income group, alongside mapped area, entity type and sovereignty.
- Sentinel values: `-99` (numeric or string), empty strings and missing values are omitted from visible fields. ISO fields fall back to `ISO_A2_EH` and `ISO_A3_EH` when the default code is a sentinel; rows with no usable value stay hidden. A recorded population of 0 is shown as no resident population rather than as a missing sentinel. GDP values of 0 or `-99` are hidden.
- Size lab presets: Africa × Greenland, Canada × Greenland, China × Greenland, Australia × Greenland, India × Greenland and Japan × Greenland. Ratios are computed live from generalized spherical polygon areas.
- Sourced explainers in The story cover equal-area projections, reading the country data, Mercator versus Equal Earth in the distortion lens, and how the size lab computes ratios. Every explainer links to its source inline.
- No data is relabelled as 2027 data; the runtime pin and SHA-256 integrity check are unchanged.
