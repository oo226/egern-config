#!/usr/bin/env python3
"""Report upstream warnings and fail strict checks for broken local artifacts."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "site" / "catalog.json"


def integrity_errors(catalog: dict) -> list[str]:
    """Validate published IDs literally. An alias here would hide broken exports."""
    errors = []
    index = {}
    for item in catalog.get("items") or []:
        iid = item.get("id")
        if not isinstance(iid, str) or not iid.strip():
            errors.append(f"invalid item id: {item.get('path')}")
        elif iid in index:
            errors.append(f"duplicate item id {iid}: {index[iid].get('path')} / {item.get('path')}")
        else:
            index[iid] = item

    for item in index.values():
        for ref in item.get("requires") or []:
            if ref not in index:
                errors.append(f"{item['id']}: missing requires id {ref}")

    for bundle in catalog.get("bundles") or []:
        label = f"bundle {bundle.get('id')}"
        ids = bundle.get("item_ids")
        if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
            errors.append(f"{label}: invalid or empty item_ids")
            continue
        if len(ids) != len(set(ids)):
            errors.append(f"{label}: repeated item_ids")
        members = []
        for iid in ids:
            item = index.get(iid, {})
            if item.get("kind") != "module" or not item.get("url") or not item.get("add_url"):
                errors.append(f"{label}: missing or non-importable module {iid}")
            members.append(item)
        if bundle.get("add_urls") != [i.get("add_url") for i in members]:
            errors.append(f"{label}: add_urls do not match item_ids in order")
        source = bundle.get("modules_yaml")
        try:
            doc = yaml.safe_load(source) if isinstance(source, str) else None
        except yaml.YAMLError:
            doc = None
        rows = doc.get("modules") if isinstance(doc, dict) else None
        if (
            not isinstance(rows, list)
            or not all(isinstance(row, dict) for row in rows)
            or [row.get("url") for row in rows] != [i.get("url") for i in members]
        ):
            errors.append(f"{label}: modules_yaml URLs do not match item_ids in order")
    return errors


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--strict", action="store_true", help="Exit 1 on broken local links or catalog integrity errors")
    parser.add_argument("--report", action="store_true", help="Print markdown report")
    args = parser.parse_args()

    if not CATALOG.is_file():
        print("catalog.json missing")
        raise SystemExit(1)

    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    errors = integrity_errors(catalog)
    local_broken = [i for i in catalog.get("items") or [] if i.get("health") == "fail"]
    upstream = catalog.get("upstream_health") or {}
    upstream_broken = upstream.get("broken") or []

    lines = ["## Catalog health report", ""]
    if errors:
        lines.append(f"### Catalog integrity errors ({len(errors)})")
        lines.extend(f"- {error}" for error in errors[:30])
        lines.append("")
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
    if not errors and not local_broken and not upstream_failed:
        lines.append("All checked links OK.")

    report = "\n".join(lines)
    if args.report:
        print(report)

    if upstream_failed:
        print(f"::warning::{upstream_failed} upstream script URL(s) unavailable. See catalog health report.")
    status = "FAIL" if errors or local_broken else "WARN" if upstream_failed else "OK"
    print(f"health: {status} local={len(local_broken)} upstream={upstream_failed} integrity={len(errors)}")
    if args.strict and (errors or local_broken):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
