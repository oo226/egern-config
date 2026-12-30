#!/usr/bin/env python3
"""Download supplemental routing lists (Rabbit-Spec, app lists, Unbreak)."""

from __future__ import annotations

import ssl
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from paths import ROUTING_UPSTREAM

CTX = ssl.create_default_context()
MIRROR = "https://ghproxy.net/"

RABBIT_BASE = "https://raw.githubusercontent.com/Rabbit-Spec/Surge/Master/Rules"
MATRIX_UNBREAK = (
    "https://raw.githubusercontent.com/Centralmatrix3/Matrix-io/master/Ruleset/Egern/Unbreak.yaml"
)

EULAC_BASE = "https://raw.githubusercontent.com/eulac-dev/Proxy/refs/heads/main/Loon/Rules"
EULAC_LISTS = {
    "ResourceSite": f"{EULAC_BASE}/ResourceSite.lsr",
    "PanVod": f"{EULAC_BASE}/PanVod.lsr",
}

APP_LISTS = {
    "WeChat": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Loon/WeChat/WeChat.list",
    "Weibo": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Loon/Weibo/Weibo.list",
    "Bilibili": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Loon/BiliBili/BiliBili.list",
    "TikTok": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Loon/TikTok/TikTok.list",
    "Douyin": "https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/rule/Douyin.list",
    "RedBook": "https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/rule/RedBook.list",
    "KuaiShou": "https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/rule/KuaiShou.list",
    "Soul": "https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/rule/Soul.list",
    "Line": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Loon/Line/Line.list",
    "TestFlight": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Loon/TestFlight/TestFlight.list",
}


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "egern-config-sync/1.0"})
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=120) as resp:
            return resp.read()
    except Exception:
        mirror_url = MIRROR + url
        req = urllib.request.Request(mirror_url, headers={"User-Agent": "egern-config-sync/1.0"})
        with urllib.request.urlopen(req, context=CTX, timeout=120) as resp:
            return resp.read()


def mirror_file(url: str, dest: Path) -> str:
    try:
        data = fetch_bytes(url)
        head = data.decode("utf-8-sig").lstrip().lower()
        if not head or head.startswith(("<!doctype", "<html", "404: not found")):
            raise ValueError("invalid payload")
    except Exception as exc:
        if dest.is_file() and dest.stat().st_size > 0:
            return f"keep ({exc})"
        return f"skip ({exc})"

    dest.parent.mkdir(parents=True, exist_ok=True)
    temp = dest.with_name(dest.name + ".tmp")
    temp.write_bytes(data)
    temp.replace(dest)
    return "ok"


def main() -> None:
    sources = {
        "rabbit/China.list": f"{RABBIT_BASE}/China.list",
        "rabbit/ChinaCIDR.list": f"{RABBIT_BASE}/ChinaCIDR.list",
        **{f"eulac/{name}.lsr": url for name, url in EULAC_LISTS.items()},
        "matrix/Unbreak.yaml": MATRIX_UNBREAK,
        **{f"app-lists/{name}.list": url for name, url in APP_LISTS.items()},
    }
    totals = {"ok": 0, "keep": 0, "skip": 0}
    for name, url in sources.items():
        status = mirror_file(url, ROUTING_UPSTREAM / name)
        totals[status.split()[0]] += 1
        prefix = "" if status == "ok" else "::warning::"
        print(f"{prefix}{status}: {name}")
    print("routing supplements summary", " ".join(f"{k}={v}" for k, v in totals.items()))


if __name__ == "__main__":
    main()
