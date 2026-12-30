#!/usr/bin/env python3
"""Mirror full author repositories into Scripts/<id>/ and Modules/_upstream/<id>/."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.request
from pathlib import Path, PurePosixPath
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from paths import GITHUB_RAW_MAIN, MODULES, SIGNIN_SCRIPTS, UPSTREAM_CACHE

try:
    import yaml
except ImportError:
    yaml = None  # type: ignore

CONFIG = Path(__file__).with_name("author-repos.yaml")
CTX = ssl.create_default_context()
MIRROR = "https://ghproxy.net/"


def load_config() -> dict:
    if not yaml:
        raise SystemExit("PyYAML required")
    return yaml.safe_load(CONFIG.read_text(encoding="utf-8")) or {}


def _request_headers() -> dict[str, str]:
    headers = {
        "User-Agent": "egern-config-sync/1.0",
        "Accept": "application/vnd.github+json",
    }
    return headers


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers=_request_headers())
    if url.startswith("https://api.github.com/"):
        token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
        if token:
            req.add_unredirected_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(req, context=CTX, timeout=45) as resp:
            return resp.read()
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=45) as resp:
            return resp.read()
    except OSError:
        req = urllib.request.Request(MIRROR + url, headers=_request_headers())
        with urllib.request.urlopen(req, context=CTX, timeout=45) as resp:
            return resp.read()


def is_valid_payload(data: bytes) -> bool:
    if len(data) < 8:
        return False
    head = data[:512].lstrip().lower()
    return not (head.startswith((b"<!doctype", b"<html", b"404: not found")))


def list_tree(github: str, branch: str) -> list[dict]:
    api = f"https://api.github.com/repos/{github}/git/trees/{branch}?recursive=1"
    payload = json.loads(fetch_bytes(api))
    if not isinstance(payload.get("tree"), list) or payload.get("truncated"):
        raise RuntimeError(f"incomplete tree for {github}@{branch}")
    return payload["tree"]


def raw_url(github: str, branch: str, path: str) -> str:
    encoded = "/".join(quote(part, safe="") for part in path.split("/"))
    return f"https://raw.githubusercontent.com/{github}/{branch}/{encoded}"


def match_any(path: str, patterns: list[str]) -> bool:
    return any(re.fullmatch(p, path) for p in patterns)


def dest_script_path(repo: dict, upstream_path: str) -> Path:
    rel = upstream_path
    for prefix in repo.get("strip_script_prefixes") or []:
        if rel.startswith(prefix):
            rel = rel[len(prefix) :]
            break
    return SIGNIN_SCRIPTS / repo["dest_scripts"] / rel


def dest_module_path(repo: dict, upstream_path: str) -> Path:
    rel = upstream_path
    for prefix in repo.get("strip_module_prefixes") or []:
        if rel.startswith(prefix):
            rel = rel[len(prefix) :]
            break
    if repo.get("flat_module_names"):
        rel = PurePosixPath(upstream_path).name
    return UPSTREAM_CACHE / repo["id"] / PurePosixPath(rel)


def blob_id(data: bytes) -> str:
    # Compare the bytes with the Git tree, including the Git blob header.
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def mirror_file(url: str, dest: Path, github: str, expected: str) -> str:
    cached = dest.is_file() and dest.stat().st_size > 0
    if cached and blob_id(dest.read_bytes()) == expected:
        return "ok"
    try:
        data = fetch_bytes(url)
        if blob_id(data) != expected:
            # Raw branch URLs may still serve an earlier commit from the CDN.
            blob = json.loads(fetch_bytes(f"https://api.github.com/repos/{github}/git/blobs/{expected}"))
            data = base64.b64decode(blob["content"])
        if blob_id(data) != expected or not is_valid_payload(data):
            raise ValueError("invalid or mismatched Git blob")
    except Exception as exc:
        return f"keep ({exc})" if cached else f"skip ({exc})"
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return "ok"


def mirror_repo(repo: dict) -> tuple[int, int, int]:
    github = repo["github"]
    branch = repo["branch"]
    script_patterns = repo.get("include_scripts") or []
    module_patterns = repo.get("include_modules") or []

    try:
        tree = list_tree(github, branch)
    except Exception as exc:
        # Dead/private upstream (404) or API/mirror 403 must not kill daily sync.
        # Keep previously mirrored Scripts/<id>/ and Modules/_upstream/<id>/.
        print(f"::warning::repo {repo['id']}: SKIP tree ({github}@{branch}): {exc}")
        return 0, 0, 0

    ok = keep = fail = 0
    for entry in tree:
        path = entry.get("path", "")
        if entry.get("type") != "blob":
            continue

        dest: Path | None = None
        if script_patterns and match_any(path, script_patterns):
            dest = dest_script_path(repo, path)
        elif module_patterns and match_any(path, module_patterns):
            dest = dest_module_path(repo, path)
        if dest is None:
            continue

        result = mirror_file(raw_url(github, branch, path), dest, github, entry["sha"])
        if result == "ok":
            ok += 1
        elif result.startswith("keep"):
            keep += 1
            print(f"::warning::KEEP {dest} {result}")
        else:
            fail += 1
            print(f"::warning::SKIP {dest} {result}")

    print(f"repo {repo['id']}: ok={ok} kept={keep} fail={fail}")
    return ok, keep, fail


def main() -> None:
    data = load_config()
    total_ok = total_keep = total_fail = 0
    for repo in data.get("repos", []):
        if repo.get("enabled") is False:
            print(f"repo {repo.get('id', '?')}: disabled in author-repos.yaml")
            continue
        ok, keep, fail = mirror_repo(repo)
        total_ok += ok
        total_keep += keep
        total_fail += fail
    print(
        f"author-repos summary ok={total_ok} kept={total_keep} fail={total_fail} "
        f"base={GITHUB_RAW_MAIN}/Scripts/"
    )


if __name__ == "__main__":
    main()
