#!/usr/bin/env python3
"""Report upstream warnings and fail strict checks for broken local artifacts."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "site" / "catalog.json"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--strict", action="store_true", help="Exit 1 on broken local links")
    parser.add_argument("--report", action="store_true", help="Print markdown report")
    args = parser.parse_args()

    if not CATALOG.is_file():
        print("catalog.json missing")
        raise SystemExit(1)

    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    local_broken = [i for i in catalog.get("items") or [] if i.get("health") == "fail"]
    upstream = catalog.get("upstream_health") or {}
    upstream_broken = upstream.get("broken") or []

    lines = ["## Catalog health report", ""]
    if local_broken:
        lines.append(f"### Local raw URLs failed ({len(local_broken)})")
        for item in local_broken[:20]:
            lines.append(f"- `{item.get('id')}` — {item.get('url')}")
        lines.append("")
    upstream_failed = upstream.get("fail") or len(upstream_broken)
    if upstream_failed:
        lines.append(f"### Upstream script-path warnings ({upstream_failed})")
        for row in upstream_broken:
            lines.append(f"- {row.get('url')}")
        lines.append("")
    if not local_broken and not upstream_failed:
        lines.append("All checked links OK.")

    report = "\n".join(lines)
    if args.report:
        print(report)

    if upstream_failed:
        print(f"::warning::{upstream_failed} upstream script URL(s) unavailable. See catalog health report.")
    status = "FAIL" if local_broken else "WARN" if upstream_failed else "OK"
    print(f"health: {status} local={len(local_broken)} upstream={upstream_failed}")
    if args.strict and local_broken:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
