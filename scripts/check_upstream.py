#!/usr/bin/env python3
"""Check the pinned Natural Earth file against current upstream HEAD and content SHA.

Records both the repository HEAD commit and the latest commit that touched the
GeoJSON path, plus the raw SHA-256 at HEAD. A matching content hash alone does
not prove there is no newer upstream commit, so the commit metadata is stored
next to the hash in data/upstream_check.json.

Usage: python scripts/check_upstream.py
"""
from __future__ import annotations

import gzip
import hashlib
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "upstream_check.json"
REPO = "nvkelso/natural-earth-vector"
PATH = "geojson/ne_50m_admin_0_countries.geojson"
PINNED_COMMIT = "ca96624a56bd078437bca8184e78163e5039ad19"
PINNED_SHA256 = "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb"
HEADERS = {"User-Agent": "equal-earth-explorer-upstream-check/1.0", "Accept": "application/vnd.github+json"}


def get_json(url: str):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))


def fetch_raw(ref: str) -> bytes:
    url = "https://raw.githubusercontent.com/%s/%s/%s" % (REPO, ref, PATH)
    req = urllib.request.Request(url, headers={"User-Agent": HEADERS["User-Agent"], "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=90) as response:
        raw = response.read()
        if response.headers.get("Content-Encoding", "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        return raw


def commit_summary(item: dict) -> dict:
    return {
        "commit": item.get("sha"),
        "date": (item.get("commit") or {}).get("committer", {}).get("date"),
        "subject": ((item.get("commit") or {}).get("message") or "").splitlines()[0] if (item.get("commit") or {}).get("message") else "",
    }


def main() -> int:
    repo = get_json("https://api.github.com/repos/" + REPO)
    branch = repo.get("default_branch") or "master"
    head = get_json("https://api.github.com/repos/" + REPO + "/commits/" + branch)
    latest_path = get_json("https://api.github.com/repos/" + REPO + "/commits?path=" + PATH + "&per_page=1")
    pinned = get_json("https://api.github.com/repos/" + REPO + "/commits/" + PINNED_COMMIT)
    raw_head = fetch_raw(branch)
    head_sha = hashlib.sha256(raw_head).hexdigest()
    raw_pinned = fetch_raw(PINNED_COMMIT)
    pinned_sha = hashlib.sha256(raw_pinned).hexdigest()
    if pinned_sha != PINNED_SHA256:
        raise SystemExit("pinned commit content SHA changed unexpectedly: " + pinned_sha)
    if head_sha != pinned_sha:
        state = "content_differs_at_upstream_head"
    elif head.get("sha") == PINNED_COMMIT:
        state = "upstream head equals pinned commit and content SHA is unchanged"
    else:
        state = "no newer commit touches the file path since the pin and content SHA is unchanged"
    latest_path_commit = commit_summary(latest_path[0]) if isinstance(latest_path, list) and latest_path else {}
    out = {
        "schema": 1,
        "checked": "2026-12-30",
        "repository": "https://github.com/" + REPO,
        "path": PATH,
        "defaultBranch": branch,
        "pinnedCommit": PINNED_COMMIT,
        "pinnedCommitDate": (pinned.get("commit") or {}).get("committer", {}).get("date"),
        "pinnedCommitSubject": ((pinned.get("commit") or {}).get("message") or "").splitlines()[0],
        "upstreamHeadCommit": head.get("sha"),
        "upstreamHeadDate": (head.get("commit") or {}).get("committer", {}).get("date"),
        "upstreamHeadSubject": ((head.get("commit") or {}).get("message") or "").splitlines()[0],
        "latestCommitTouchingFile": latest_path_commit,
        "contentSha256": head_sha,
        "pinnedContentSha256": pinned_sha,
        "contentMatchesPinned": head_sha == pinned_sha,
        "upstreamHeadEqualsPinned": head.get("sha") == PINNED_COMMIT,
        "newerUpstreamCommitThanPinned": head.get("sha") != PINNED_COMMIT,
        "newerFileCommitThanPin": False if not latest_path_commit else (
            (latest_path_commit.get("commit") != PINNED_COMMIT and
             str(latest_path_commit.get("date") or "") > str((pinned.get("commit") or {}).get("committer", {}).get("date") or ""))),
        "state": state,
        "note": "Both the repository HEAD commit and the latest commit touching this path are recorded; matching content hashes alone do not prove there is no newer upstream commit.",
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("UPSTREAM CHECK: head=%s pinned=%s content_match=%s state=%s" % (
        str(out["upstreamHeadCommit"])[:12], PINNED_COMMIT[:12], out["contentMatchesPinned"], state))
    return 0


if __name__ == "__main__":
    sys.exit(main())
