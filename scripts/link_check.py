#!/usr/bin/env python3
"""Check owned page URLs, runtime data URLs and source links for Equal Earth Explorer.

Hard-dead responses (404/410/451) fail required checks. Bot protection, rate
limits, timeouts and server errors are reported as blocked/unverified.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import socket
import ssl
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
DEAD = {404, 410, 451}
BLOCKED = {401, 402, 403, 406, 418, 429, 999}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/json;q=0.9,*/*;q=0.8"})
    try:
        with urllib.request.urlopen(req, timeout=25, context=ssl.create_default_context()) as r:
            status = r.status; final = r.geturl()
            try: r.read(512)
            except Exception: pass
        return status, final, None
    except urllib.error.HTTPError as e:
        return e.code, (e.geturl() if hasattr(e, "geturl") else url), None
    except (urllib.error.URLError, socket.timeout, TimeoutError, ssl.SSLError, OSError) as e:
        return None, url, type(e).__name__ + ": " + str(e)[:160]
    except Exception as e:
        return None, url, type(e).__name__ + ": " + str(e)[:160]


def classify(status, err):
    if err or status is None: return "unverified"
    if 200 <= status < 300: return "ok"
    if status in DEAD: return "dead"
    if status in BLOCKED: return "blocked"
    return "unverified"


def check(item):
    kind, url = item
    status, final, err = fetch(url)
    if err or status in (429, 503):
        time.sleep(1.5)
        status, final, err = fetch(url)
    return {"kind": kind, "url": url, "status": status, "final": final, "error": err, "state": classify(status, err)}


def collect():
    template = (ROOT / "src" / "index.template.html").read_text(encoding="utf-8")
    app = (ROOT / "src" / "app.js").read_text(encoding="utf-8")
    urls = set(re.findall(r"https?://[^\s\"'<>)]+", template))
    urls |= set(re.findall(r"https?://[^\s\"'<>)]+", app))
    items = []
    owned, runtime, sources = set(), set(), set()
    for u in sorted(urls):
        u = u.rstrip(".,;")
        if "shenouda.nl" in u or "github.com/joe-shenouda/equal-earth-explorer" in u or "joe-shenouda.github.io/equal-earth-explorer" in u:
            owned.add(u)
        elif "cdn.jsdelivr.net/npm/d3-geo" in u or "ne_50m_admin_0_countries.geojson" in u:
            runtime.add(u)
        elif u.startswith("http"):
            sources.add(u)
    owned |= {"https://www.shenouda.nl/equal-earth/", "https://www.shenouda.nl/equal-earth-explorer/", "https://github.com/joe-shenouda/equal-earth-explorer", "https://joe-shenouda.github.io/equal-earth-explorer/"}
    runtime |= {"https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/+esm", "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_50m_admin_0_countries.geojson", "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_50m_admin_0_countries.geojson"}
    items += [("owned", u) for u in sorted(owned)]
    items += [("runtime", u) for u in sorted(runtime)]
    items += [("source", u) for u in sorted(sources - owned - runtime)]
    return items


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--output", default="link-report.json")
    ap.add_argument("--workers", type=int, default=10)
    args = ap.parse_args()
    items = collect()
    counts = Counter(k for k, _ in items)
    print("checking %d URLs (owned=%d runtime=%d source=%d)" % (len(items), counts.get("owned", 0), counts.get("runtime", 0), counts.get("source", 0)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        results = list(ex.map(check, items))
    results.sort(key=lambda r: (r["kind"], r["url"]))
    summary = Counter((r["kind"], r["state"]) for r in results)
    report = {"generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "counts": {"%s_%s" % k: v for k, v in sorted(summary.items())}, "results": results}
    Path(args.output).write_text(json.dumps(report, indent=1), encoding="utf-8")
    print("SUMMARY", dict(sorted(summary.items())))
    dead = [r for r in results if r["state"] == "dead" and r["kind"] in ("owned", "runtime", "source")]
    for r in dead: print("  DEAD [%s] %s HTTP %s" % (r["kind"], r["url"], r["status"]))
    print("dead=%d report=%s" % (len(dead), args.output))
    return 1 if dead else 0


if __name__ == "__main__":
    sys.exit(main())
