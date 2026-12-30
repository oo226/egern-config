#!/usr/bin/env python3
"""Download and merge ad-block modules into 模块/去广告净化合集.module."""

from __future__ import annotations

import re
import ssl
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from external_script_utils import apply_external_rewrites, load_rewrite_map
from paths import GITHUB_RAW_MAIN, MANIFEST, MIRRORED_SCRIPT_REWRITES, MODULES, ROOT, UPSTREAM_CACHE

try:
    import yaml
except ImportError:
    yaml = None  # type: ignore

CTX = ssl.create_default_context()
MIRROR = "https://ghproxy.net/"

MERGE_SECTIONS = (
    "General",
    "Rule",
    "URL Rewrite",
    "Header Rewrite",
    "Script",
    "MITM",
)

# Surge-only manifest may add Body Rewrite / Map Local via merge.merge_sections.
SECTION_PREPEND_PRIORITY_DEFAULT = frozenset({"Body Rewrite", "Map Local"})

HEADER_KEYS = ("#!name=", "#!desc=", "#!author=", "#!category=", "#!system=")

# Sign-in / scheduled tasks belong in cookie-collection or scripts/manifest — not adblock merge.
_CRON_SCRIPT_RE = re.compile(
    r"type\s*=\s*cron|"
    r"cronexp\s*=\s*[\"']?\{\{\{|"
    r"cronexp\s*=\s*\{CRONEXP\}|"
    r"^\s*\{\{\{[^=]+\}\}\}\s*=",
    re.IGNORECASE,
)
_SIGNIN_SECTION_COMMENTS = frozenset(
    {
        "# 定时签到",
        "# 签到",
        "# Sub-Store",
    }
)

# Fallback fixes when upstream modules reference deleted scripts
DEFAULT_SCRIPT_URL_FIXES = {
    "https://raw.githubusercontent.com/limbopro/Adblock4limbo/main/Adguard/cnys.js": (
        "https://raw.githubusercontent.com/limbopro/Adblock4limbo/main/Adguard/Adblock4limbo.js"
    ),
    "https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Bilibili/dist/bilibili.helper.v2.beta.js": (
        "https://raw.githubusercontent.com/kokoryh/Sparkle/master/dist/bilibili.json.js"
    ),
    "https://raw.githubusercontent.com/Maasea/sgmodule/master/Script/Bilibili/dist/bilibili.helper.beta.js": (
        "https://raw.githubusercontent.com/kokoryh/Sparkle/master/dist/bilibili.protobuf.response.js"
    ),
    "https://raw.githubusercontent.com/kokoryh/Sparkle/refs/heads/master/dist/bilibili.airborne.js": (
        "https://raw.githubusercontent.com/kokoryh/Sparkle/master/dist/bilibili.protobuf.request.js"
    ),
    "https://raw.githubusercontent.com/kokoryh/Sparkle/refs/heads/master/dist/bilibili.protobuf.js": (
        "https://raw.githubusercontent.com/kokoryh/Sparkle/master/dist/bilibili.protobuf.response.js"
    ),
    "https://raw.githubusercontent.com/chavyleung/scripts/master/rrtv/rrtv.cookie.js": (
        f"{GITHUB_RAW_MAIN}/Scripts/_stubs/noop.js"
    ),
    "https://raw.githubusercontent.com/chavyleung/scripts/master/zimuzu/zimuzu.cookie.js": (
        f"{GITHUB_RAW_MAIN}/Scripts/_stubs/noop.js"
    ),
}

# Narrow over-broad patterns that break unrelated API responses (e.g. alidrive vs device/session).
DEFAULT_SCRIPT_PATTERN_FIXES = (
    (
        "pattern=^https?:\\/\\/api\\.(aliyundrive|alipan)\\.com, script-path="
        f"{GITHUB_RAW_MAIN}/Scripts/chxm1023/advertising/alidrive.js",
        "pattern=^https?:\\/\\/api\\.(aliyundrive|alipan)\\.com\\/apps\\/v\\d\\/users\\/apps\\/widgets$, script-path="
        f"{GITHUB_RAW_MAIN}/Scripts/chxm1023/advertising/alidrive.js",
    ),
)

# DualSubs etc. lose #!arguments when merged into collections — bake official defaults.
DEFAULT_ARGUMENT_PLACEHOLDER_FIXES = (
    ('Types="{{{Types}}}"', 'Types="Translate,External"'),
    ('Languages[0]="{{{Languages[0]}}}"', 'Languages[0]="AUTO"'),
    ('Languages[1]="{{{Languages[1]}}}"', 'Languages[1]="ZH-HANS"'),
    ('Vendor="{{{Vendor}}}"', 'Vendor="Google"'),
    ('LrcVendor="{{{LrcVendor}}}"', 'LrcVendor="NeteaseMusic"'),
    ('LogLevel="{{{LogLevel}}}"', 'LogLevel="WARN"'),
    ('Type="{{{Type}}}"', 'Type="Translate"'),
    ('Position="{{{Position}}}"', 'Position="Forward"'),
    ('ShowOnly="{{{ShowOnly}}}"', 'ShowOnly="false"'),
)

# Optional extra MITM excludes (manifest). hostname-disabled from upstream is merged automatically.
DEFAULT_MITM_HOSTNAME_EXCLUDES: frozenset[str] = frozenset()


def apply_script_url_fixes(text: str, fixes: dict[str, str]) -> str:
    if not fixes:
        return text
    for old, new in fixes.items():
        if old in text:
            text = text.replace(old, new)
    return text


def apply_script_pattern_fixes(text: str, fixes: tuple[tuple[str, str], ...]) -> str:
    for old, new in fixes:
        if old in text:
            text = text.replace(old, new)
    return text


def mirror_script_paths(text: str) -> str:
    for old, new in MIRRORED_SCRIPT_REWRITES:
        if old in text:
            text = text.replace(old, new)
    return apply_external_rewrites(text, load_rewrite_map())


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "egern-config-sync/1.0"})
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=120) as resp:
            data = resp.read()
    except Exception:
        mirror_url = MIRROR + url if not url.startswith(MIRROR) else url
        req = urllib.request.Request(mirror_url, headers={"User-Agent": "egern-config-sync/1.0"})
        with urllib.request.urlopen(req, context=CTX, timeout=120) as resp:
            data = resp.read()
    text = data.decode("utf-8", errors="replace")
    if not text.strip() or text.lstrip().lower().startswith(("<!doctype", "<html", "404: not found")):
        raise ValueError("upstream returned invalid module content")
    return text


def load_manifest(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    if yaml:
        return yaml.safe_load(text) or {}
    raise SystemExit("PyYAML required: pip install pyyaml")


def parse_module(text: str) -> tuple[list[str], dict[str, list[str]]]:
    header: list[str] = []
    sections: dict[str, list[str]] = {}
    current: str | None = None
    in_header = True

    for line in text.splitlines():
        if in_header:
            if line.startswith("[") and line.endswith("]"):
                in_header = False
                current = line[1:-1]
                sections.setdefault(current, [])
                continue
            if line.startswith("#!") or not line.strip():
                header.append(line)
            continue

        if line.startswith("[") and line.endswith("]"):
            current = line[1:-1]
            sections.setdefault(current, [])
            continue
        if current is not None:
            sections[current].append(line)

    return header, sections


def rule_key(line: str) -> str | None:
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return None
    if " - " in stripped:
        return stripped.rsplit(" - ", 1)[0].strip().strip('"').strip("'")
    return stripped


def is_cron_or_signin_script(line: str) -> bool:
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return False
    return bool(_CRON_SCRIPT_RE.search(stripped))


def filter_cron_scripts(lines: list[str]) -> list[str]:
    filtered: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped in _SIGNIN_SECTION_COMMENTS:
            continue
        if is_cron_or_signin_script(line):
            continue
        filtered.append(line)
    return filtered


def script_key(line: str) -> str | None:
    """Dedupe key: name + type + pattern (must not collapse request vs response)."""
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return None
    name_m = re.match(r"^([^=]+?)\s*=", stripped)
    type_m = re.search(r"type\s*=\s*([^,\s]+)", stripped, re.IGNORECASE)
    pattern_m = re.search(r"pattern\s*=\s*(\"[^\"]+\"|'[^']+'|[^,]+)", stripped, re.IGNORECASE)
    parts: list[str] = []
    if name_m:
        parts.append(name_m.group(1).strip().lower())
    if type_m:
        parts.append(type_m.group(1).strip().lower())
    if pattern_m:
        parts.append(pattern_m.group(1).strip("\"'"))
    if len(parts) >= 2:
        return "|".join(parts)
    return stripped


def parse_hostnames(line: str) -> list[str]:
    if "=" not in line:
        return []
    rhs = line.split("=", 1)[1].strip()
    rhs = rhs.replace("%APPEND%", "").replace("%INSERT%", "").strip()
    return [h.strip() for h in rhs.split(",") if h.strip()]


def filter_skip_proxy_line(line: str, excludes: frozenset[str]) -> str | None:
    """Drop excluded hosts from a skip-proxy line; return None if empty."""
    if not excludes or "=" not in line:
        return line
    prefix, rhs = line.split("=", 1)
    mode = "%APPEND%"
    raw = rhs.strip()
    if raw.upper().startswith("%INSERT%"):
        mode = "%INSERT%"
        raw = raw[len("%INSERT%") :].strip()
    elif raw.upper().startswith("%APPEND%"):
        mode = "%APPEND%"
        raw = raw[len("%APPEND%") :].strip()
    hosts = [h.strip() for h in raw.split(",") if h.strip()]
    kept = [h for h in hosts if not any(host_matches_exclude(h, ex) for ex in excludes)]
    if not kept:
        return None
    return f"{prefix.strip()} = {mode} " + ", ".join(kept)


def normalize_mitm_hostname(host: str) -> str:
    return host.replace("%INSERT%", "").strip()


def host_matches_exclude(host: str, exclude: str) -> bool:
    norm = normalize_mitm_hostname(host).lower()
    ex = exclude.lower().strip()
    if ex.startswith("*."):
        suffix = ex[1:]
        return norm.endswith(suffix) or norm == ex[2:]
    return norm == ex


def filter_mitm_hostnames(hosts: set[str], excludes: frozenset[str]) -> set[str]:
    return {
        host
        for host in hosts
        if not any(host_matches_exclude(host, ex) for ex in excludes)
    }


def line_matches_content_exclude(line: str, excludes: frozenset[str]) -> bool:
    """True if a non-comment rule/rewrite line should be dropped (substring match)."""
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return False
    lower = stripped.lower()
    # URL Rewrite often escapes dots (dns\.weixin\.qq\.com); match both forms.
    unescaped = lower.replace("\\", "")
    for ex in excludes:
        needle = ex.lower().strip()
        if not needle:
            continue
        if needle in lower or needle in unescaped:
            return True
    return False


def filter_content_lines(lines: list[str], excludes: frozenset[str]) -> list[str]:
    if not excludes:
        return lines
    return [line for line in lines if not line_matches_content_exclude(line, excludes)]


def parse_mitm_hosts_from_line(line: str) -> tuple[set[str], set[str]]:
    """Return (active_hosts, disabled_hosts) from a MITM hostname line."""
    stripped = line.strip()
    lower = stripped.lower()
    if lower.startswith("hostname-disabled"):
        return set(), set(parse_hostnames(stripped))
    if lower.startswith("hostname"):
        return set(parse_hostnames(stripped)), set()
    return set(), set()


def format_hostnames(hosts: set[str], *, priority_hosts: tuple[str, ...] = ()) -> str:
    priority = [h for h in priority_hosts if h in hosts]
    rest = sorted((hosts - set(priority)), key=str.lower)
    return "hostname = %APPEND% " + ", ".join(priority + rest)


def merge_general_lines(
    primary: list[str],
    supplements: list[list[str]],
    *,
    skip_proxy_excludes: frozenset[str] = frozenset(),
    content_line_excludes: frozenset[str] = frozenset(),
    drop_general_keys: frozenset[str] = frozenset(),
) -> list[str]:
    """Merge [General] lines.

    drop_general_keys: drop these keys entirely (e.g. skip-proxy / always-real-ip).
    Keep them only in the profile (Surge.conf / Egern.yaml) to avoid stacking
    Fries-sized lists from every module and tripping iOS truncation / memory WARN.
    """
    drop_keys = {k.lower().strip() for k in drop_general_keys if k and str(k).strip()}
    force_hosts: set[str] = set()
    skip_proxy: list[str] = []
    other: list[str] = []

    def dropped(key: str) -> bool:
        return key in drop_keys

    for lines in [primary, *supplements]:
        for line in lines:
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            lower = stripped.lower()
            key = lower.split("=", 1)[0].strip()
            if dropped(key):
                continue
            if lower.startswith("force-http-engine-hosts"):
                force_hosts.update(parse_hostnames(stripped))
            elif lower.startswith("skip-proxy"):
                filtered = filter_skip_proxy_line(stripped, skip_proxy_excludes)
                if filtered:
                    skip_proxy.append(filtered)
            else:
                other.append(stripped)

    if content_line_excludes:
        force_hosts = {
            h
            for h in force_hosts
            if not any(ex.lower() in h.lower() for ex in content_line_excludes if ex.strip())
        }
        other = filter_content_lines(other, content_line_excludes)

    merged: list[str] = []
    if force_hosts and not dropped("force-http-engine-hosts"):
        merged.append(
            "force-http-engine-hosts = %APPEND% " + ", ".join(sorted(force_hosts, key=str.lower))
        )
    if not dropped("skip-proxy"):
        merged.extend(skip_proxy)
    merged.extend(other)
    return merged


def merge_section(
    section: str,
    primary_lines: list[str],
    supplement_blocks: list[tuple[str, list[str]]],
    *,
    exclude_cron_scripts: bool = False,
    mitm_hostname_excludes: frozenset[str] = DEFAULT_MITM_HOSTNAME_EXCLUDES,
    skip_proxy_excludes: frozenset[str] = frozenset(),
    content_line_excludes: frozenset[str] = frozenset(),
    drop_general_keys: frozenset[str] = frozenset(),
    mitm_priority_hosts: tuple[str, ...] = (),
    priority_supplements: tuple[str, ...] = (),
    prepend_sections: frozenset[str] = frozenset(),
) -> list[str]:
    if section == "General":
        supp_lines = [lines for _, lines in supplement_blocks]
        return merge_general_lines(
            primary_lines,
            supp_lines,
            skip_proxy_excludes=skip_proxy_excludes,
            content_line_excludes=content_line_excludes,
            drop_general_keys=drop_general_keys,
        )

    if section == "MITM":
        hosts: set[str] = set()
        disabled_hosts: set[str] = set()
        comments: list[str] = []
        for line in primary_lines:
            if line.strip().startswith("#") or not line.strip():
                comments.append(line)
                continue
            active, disabled = parse_mitm_hosts_from_line(line)
            hosts.update(active)
            disabled_hosts.update(disabled)
        for _, lines in supplement_blocks:
            for line in lines:
                if line.strip().startswith("#") or not line.strip():
                    continue
                active, disabled = parse_mitm_hosts_from_line(line)
                hosts.update(active)
                disabled_hosts.update(disabled)
        if not hosts:
            return primary_lines
        effective_excludes = mitm_hostname_excludes | {
            normalize_mitm_hostname(h) for h in disabled_hosts
        }
        hosts = filter_mitm_hostnames(hosts, effective_excludes)
        if not hosts:
            return comments
        return comments + [format_hostnames(hosts, priority_hosts=mitm_priority_hosts)]

    seen: set[str] = set()
    output: list[str] = []
    # Drop known-harmful reject/rewrite lines (e.g. WeChat HTTPDNS) before dedupe.
    primary_lines = filter_content_lines(primary_lines, content_line_excludes)
    supplement_blocks = [
        (name, filter_content_lines(lines, content_line_excludes))
        for name, lines in supplement_blocks
    ]

    priority_set = {n for n in priority_supplements if n}
    prepend = section in prepend_sections and priority_set
    priority_blocks = (
        [(n, lines) for n, lines in supplement_blocks if n in priority_set] if prepend else []
    )
    rest_blocks = (
        [(n, lines) for n, lines in supplement_blocks if n not in priority_set]
        if prepend
        else list(supplement_blocks)
    )

    def append_unique_block(source_name: str, lines: list[str]) -> None:
        unique: list[str] = []
        for line in lines:
            key = rule_key(line) if section != "Script" else script_key(line)
            if not key:
                unique.append(line)
                continue
            if key in seen:
                continue
            seen.add(key)
            unique.append(line)
        if unique:
            if output and output[-1].strip():
                output.append("")
            output.append(f"# >>> merged from {source_name} (unique only)")
            output.extend(unique)

    for source_name, lines in priority_blocks:
        append_unique_block(source_name, lines)

    for line in primary_lines:
        key = rule_key(line) if section != "Script" else script_key(line)
        if key:
            seen.add(key)
        output.append(line)

    for source_name, lines in rest_blocks:
        append_unique_block(source_name, lines)

    if section == "Script" and exclude_cron_scripts:
        output = filter_cron_scripts(output)

    return output


def build_merged_module(
    primary_text: str,
    supplements: list[tuple[str, str]],
    *,
    header_lines: list[str] | None = None,
    primary_name: str | None = None,
    primary_desc: str | None = None,
    exclude_cron_scripts: bool = False,
    mitm_hostname_excludes: frozenset[str] = DEFAULT_MITM_HOSTNAME_EXCLUDES,
    skip_proxy_excludes: frozenset[str] = frozenset(),
    content_line_excludes: frozenset[str] = frozenset(),
    drop_general_keys: frozenset[str] = frozenset(),
    mitm_priority_hosts: tuple[str, ...] = (),
    priority_supplements: tuple[str, ...] = (),
    prepend_sections: frozenset[str] = frozenset(),
    merge_sections: tuple[str, ...] = MERGE_SECTIONS,
) -> str:
    primary_header, primary_sections = parse_module(primary_text)

    supp_parsed: list[tuple[str, dict[str, list[str]]]] = []
    for name, text in supplements:
        _, sections = parse_module(text)
        supp_parsed.append((name, sections))

    # Preserve primary-only sections verbatim (Body Rewrite, Map Local, etc.)
    all_section_names: list[str] = []
    for name in primary_sections:
        if name not in all_section_names:
            all_section_names.append(name)
    for _, sections in supp_parsed:
        for name in sections:
            if name not in all_section_names:
                all_section_names.append(name)

    merge_header = header_lines or [
        "# AUTO-MERGED by scripts/merge-adblock-modules.py",
        "# 类型: 模块 — 去广告/去开屏/净化（URL Rewrite + MITM + Script）",
        "# Primary: fmz200 blockAds | Supplements: blackmatrix7 + 本仓库 NB/银行补全",
        "# Do not edit manually. Updated by GitHub Actions after upstream sync.",
        "",
    ]

    # Surge reads #!name from the top of the file — keep metadata BEFORE comments.
    refreshed_header: list[str] = []
    saw_name = False
    saw_desc = False
    for line in primary_header:
        if line.startswith("#!name="):
            saw_name = True
            refreshed_header.append(f"#!name={primary_name}" if primary_name else line)
        elif line.startswith("#!desc="):
            saw_desc = True
            if primary_desc:
                refreshed_header.append(f"#!desc={primary_desc}")
            elif primary_desc is None and header_lines:
                refreshed_header.append(line)
            else:
                refreshed_header.append(
                    "#!desc=多源合并去重：奶思 + blackmatrix7 + 银行税务NB（Actions 每日同步）"
                )
        else:
            refreshed_header.append(line)
    if primary_name and not saw_name:
        refreshed_header.insert(0, f"#!name={primary_name}")
    if primary_desc and not saw_desc:
        insert_at = 1 if refreshed_header and refreshed_header[0].startswith("#!name=") else 0
        refreshed_header.insert(insert_at, f"#!desc={primary_desc}")

    out_lines = refreshed_header + [""] + merge_header

    for section in all_section_names:
        primary_lines = primary_sections.get(section, [])
        if section not in merge_sections:
            if not primary_lines:
                continue
            out_lines.append(f"[{section}]")
            out_lines.extend(primary_lines)
            out_lines.append("")
            continue

        supplement_blocks = [
            (name, sections.get(section, []))
            for name, sections in supp_parsed
            if sections.get(section)
        ]
        merged_lines = merge_section(
            section,
            primary_lines,
            supplement_blocks,
            exclude_cron_scripts=exclude_cron_scripts,
            mitm_hostname_excludes=mitm_hostname_excludes,
            skip_proxy_excludes=skip_proxy_excludes,
            content_line_excludes=content_line_excludes,
            drop_general_keys=drop_general_keys,
            mitm_priority_hosts=mitm_priority_hosts,
            priority_supplements=priority_supplements,
            prepend_sections=prepend_sections,
        )
        if not merged_lines:
            continue
        out_lines.append(f"[{section}]")
        out_lines.extend(merged_lines)
        out_lines.append("")

    while out_lines and not out_lines[-1].strip():
        out_lines.pop()

    return "\n".join(out_lines) + "\n"


def main() -> None:
    manifest_path = Path(sys.argv[1]) if len(sys.argv) > 1 else MANIFEST
    data = load_manifest(manifest_path)
    merge_cfg = data.get("merge") or {}
    output_name = merge_cfg.get("output", "adblock-collection.module")
    output_path = Path(str(output_name))
    if not output_path.is_absolute():
        # "surge/Modules/foo.module" → repo root; bare filename → Modules/
        output_path = (
            (ROOT / output_path)
            if "/" in str(output_name) or "\\" in str(output_name)
            else (MODULES / output_path)
        )
    header_lines = merge_cfg.get("header_lines")
    primary_name = merge_cfg.get("primary_name")
    primary_desc = merge_cfg.get("primary_desc")
    exclude_cron_scripts = bool(merge_cfg.get("exclude_cron_scripts", False))
    mitm_hostname_excludes = frozenset(
        merge_cfg.get("mitm_hostname_excludes") or DEFAULT_MITM_HOSTNAME_EXCLUDES
    )
    skip_proxy_excludes = frozenset(merge_cfg.get("skip_proxy_excludes") or ())
    content_line_excludes = frozenset(merge_cfg.get("content_line_excludes") or ())
    drop_general_keys = frozenset(
        str(x).strip() for x in (merge_cfg.get("drop_general_keys") or []) if str(x).strip()
    )
    mitm_priority_hosts = tuple(
        str(x).strip()
        for x in (merge_cfg.get("mitm_priority_hosts") or ())
        if str(x).strip()
    )
    priority_supplements = tuple(
        str(x).strip()
        for x in (merge_cfg.get("priority_supplements") or ())
        if str(x).strip()
    )
    prepend_raw = merge_cfg.get("prepend_sections")
    if prepend_raw is None:
        prepend_sections = (
            SECTION_PREPEND_PRIORITY_DEFAULT if priority_supplements else frozenset()
        )
    else:
        prepend_sections = frozenset(str(x).strip() for x in prepend_raw if str(x).strip())
    merge_sections_raw = merge_cfg.get("merge_sections")
    if merge_sections_raw:
        merge_sections = tuple(str(x).strip() for x in merge_sections_raw if str(x).strip())
    else:
        merge_sections = MERGE_SECTIONS
    script_url_fixes = {**DEFAULT_SCRIPT_URL_FIXES, **(merge_cfg.get("script_url_fixes") or {})}
    script_pattern_fixes = (
        tuple(merge_cfg.get("script_pattern_fixes") or ())
        + DEFAULT_SCRIPT_PATTERN_FIXES
        + DEFAULT_ARGUMENT_PLACEHOLDER_FIXES
        + tuple(
            (str(k), str(v))
            for k, v in (merge_cfg.get("argument_placeholder_fixes") or {}).items()
        )
    )

    UPSTREAM_CACHE.mkdir(parents=True, exist_ok=True)

    modules = data.get("modules", [])
    if not modules:
        raise SystemExit("no modules in manifest")

    loaded: list[tuple[str, str, str]] = []
    for item in modules:
        name = item["name"]
        cache_name = item.get("cache") or item.get("file") or f"{name}.module"
        if item.get("local"):
            local_path = MODULES / cache_name
            if not local_path.is_file() or not local_path.stat().st_size:
                print(f"::warning::SKIP missing local module {local_path}")
                continue
            text = local_path.read_text(encoding="utf-8")
            text = apply_script_pattern_fixes(text, script_pattern_fixes)
            print(f"OK local {name} <- {local_path.name}")
        else:
            cache_path = UPSTREAM_CACHE / cache_name
            try:
                text = fetch(item["upstream"])
            except Exception as exc:
                if not cache_path.is_file() or not cache_path.stat().st_size:
                    print(f"::warning::SKIP upstream {name} without cache: {exc}")
                    continue
                text = cache_path.read_text(encoding="utf-8")
                text = apply_script_pattern_fixes(text, script_pattern_fixes)
                print(f"::warning::KEEP upstream {name} <- cache ({exc})")
            else:
                text = apply_script_url_fixes(text, script_url_fixes)
                text = apply_script_pattern_fixes(text, script_pattern_fixes)
                text = mirror_script_paths(text)
                cache_path.write_text(text, encoding="utf-8")
                print(f"OK upstream {name} -> {cache_path.name}")
        loaded.append((name, item.get("role", "supplement"), text))

    # Never promote a supplement to primary after a network failure.
    if not loaded or (any(m.get("role") == "primary" for m in modules)
                      and not any(row[1] == "primary" for row in loaded)):
        print(f"::warning::No usable primary for {output_path.name}, leaving previous output intact")
        return
    primary = next((x for x in loaded if x[1] == "primary"), loaded[0])
    supplements = [
        (n, t) for n, role, t in loaded if (n, role, t) != primary and role != "skip"
    ]

    merged = build_merged_module(
        primary[2],
        supplements,
        header_lines=header_lines,
        primary_name=str(primary_name).strip() if primary_name else None,
        primary_desc=primary_desc,
        exclude_cron_scripts=exclude_cron_scripts,
        mitm_hostname_excludes=mitm_hostname_excludes,
        skip_proxy_excludes=skip_proxy_excludes,
        content_line_excludes=content_line_excludes,
        drop_general_keys=drop_general_keys,
        mitm_priority_hosts=mitm_priority_hosts,
        priority_supplements=priority_supplements,
        prepend_sections=prepend_sections,
        merge_sections=merge_sections,
    )
    merged = apply_script_url_fixes(merged, script_url_fixes)
    merged = apply_script_pattern_fixes(merged, script_pattern_fixes)
    merged = mirror_script_paths(merged)
    if output_path == MODULES / "unlock-collection.module":
        from sync_script_hub import include_hub

        merged = include_hub(merged)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(merged, encoding="utf-8")
    print(f"wrote {output_path.relative_to(ROOT)} ({len(merged.splitlines())} lines)")

    # 整域 DOMAIN/IP REJECT → 并入 Reject-Merged；合集只留 MITM/改写/Script/AND
    divert_to = merge_cfg.get("divert_domain_reject_to")
    strip_only = bool(merge_cfg.get("divert_domain_reject_strip_only", False))
    if divert_to or strip_only:
        from divert_adblock_domain_reject import (  # noqa: WPS433
            divert_module_text,
            merge_into_reject_merged,
        )

        text = output_path.read_text(encoding="utf-8")
        new_text, new_sets, stats = divert_module_text(text)
        output_path.write_text(new_text, encoding="utf-8")
        print(
            f"divert Rule DOMAIN/IP REJECT: diverted={stats['diverted']} "
            f"kept={stats['kept_rule']} dual={stats.get('kept_dual', 0)} "
            f"new={sum(len(v) for v in new_sets.values())}"
        )
        if not strip_only:
            n = merge_into_reject_merged(new_sets)
            print(f"merged into Reject-Merged.yaml (+{n} new)")


if __name__ == "__main__":
    main()
