#!/usr/bin/env python3
"""Pin 动卡空间 + 得力e+ splash rules after daily adblock merge.

Daily upstream merge rebuilds Modules/adblock-collection.module and can wipe
hand-tuned dongka/deli pins. Wire after apply-nb-ads-patch.py so every sync
run re-applies the known-good state:

- 动卡：ecitic scene-info / ump adv（citicbank 通配保持注释，避免拦金额）
- 得力：只假空 disposal/开屏路径（勿空 homepage_config）；素材 CDN REJECT；勿 MITM 假回广点通
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADBLOCK_FILES = (
    ROOT / "Modules" / "adblock-collection.module",
    ROOT / "surge" / "Modules" / "adblock-collection.module",
)

# Stable markers — publish-surge refuses to overwrite surge without these.
MARKER_REWRITE = "# >>> CRITICAL dongka/deli (pinned top"
MARKER_MAP_DELI = "# >>> CRITICAL deli disposal ads"
MARKER_MAP_DONGKA = "# >>> CRITICAL dongka scene-info"
MARKER_RULE_DELI = "# 得力e+：素材 CDN 硬拒"

REQUIRED_MARKERS = (
    MARKER_REWRITE,
    MARKER_MAP_DELI,
    MARKER_MAP_DONGKA,
    MARKER_RULE_DELI,
    r"v2-app\.delicloud\.com\/api\/v3\.0\/disposal\/(banner|popup)\/query",
    r"ump-net-app\/ump-net-app\/adv",
    r"m\.creditcard\.ecitic\.com",
    "DOMAIN-SUFFIX,ugdtimg.com,REJECT-DROP",
    "DOMAIN-SUFFIX,ugdtimg.com,REJECT-DROP",
    "DOMAIN-KEYWORD,delicloud-operate,REJECT,pre-matching # @keep",
)

RULE_BLOCK = """# 得力e+：素材 CDN 硬拒；GDT/tuia API 勿 DOMAIN-REJECT
DOMAIN-SUFFIX,ugdtimg.com,REJECT-DROP,pre-matching
DOMAIN-SUFFIX,gdtimg.com,REJECT-DROP,pre-matching
DOMAIN,pgdt.ugdtimg.com,REJECT-DROP,pre-matching
DOMAIN,pgdt.gtimg.cn,REJECT-DROP,pre-matching
DOMAIN-KEYWORD,delicloud-operate-manager,REJECT,pre-matching # @keep
DOMAIN-KEYWORD,delicloud-operate,REJECT,pre-matching # @keep
DOMAIN-KEYWORD,delicloud-ad,REJECT,pre-matching # @keep
"""

REWRITE_BLOCK = r"""# >>> CRITICAL dongka/deli (pinned top, 2026-12-03 pin)
# [保留注释] citicbank scene-info 通配会拦金额，以后再开
# "^https?:\/\/m\.creditcard\.citicbank\.cn\/.*scene-info.*" - reject
# ^https?:\/\/m\.creditcard\.citicbank\.cn\/.*scene-info.* - reject
# ^https?:\/\/m\.creditcard\.citicbank\.cn\/citiccard\/mbk\/dkkj-gateway\/.*scene-info.* - reject-dict
# ^https?:\/\/m\.creditcard\.(ecitic\.com|citicbank\.cn)\/.*scene-info.* - reject

"^https?:\/\/ump\.sz\.creditcard\.ecitic\.com\/citiccard\/cm-ump\/ump-gateway\/ump-net-app\/ump-net-app\/adv" - reject
"^https?:\/\/ump\.szcdn\.creditcard\.ecitic\.com\/ump\/img\/" - reject
^https?:\/\/ump\.szcdn\.creditcard\.ecitic\.com\/ump\/img\/ - reject
"^https?:\/\/m\.creditcard\.ecitic\.com\/.*scene-info.*" - reject
^https?:\/\/m\.creditcard\.ecitic\.com\/.*scene-info.* - reject
^https?:\/\/m\.creditcard\.ecitic\.com\/citiccard\/mbk\/dkkj-gateway-h5\/.*scene-info.* - reject-dict
# 得力：GDT/tuia API 假空 {}；disposal 空；勿空 homepage_config
"^https?:\/\/.*\.gdt\.qq\.com\/" - reject-dict
"^https?:\/\/(sdk|sdkquic)\.e\.qq\.com\/" - reject-dict
"^https?:\/\/.*\.tuia\.cn\/" - reject-dict
"^https?:\/\/v2-app\.delicloud\.com\/api\/v3\.0\/disposal\/(banner|popup)\/query" - reject-dict
"^https?:\/\/v2-app\.delicloud\.com\/api\/v[23]\.[0-9]+\/org\/nt\/shouldEnterGuideFlow" - reject-dict
"^https?:\/\/(v2-app|qt-api|h5|api)\.delicloud\.com\/.*(splash|startup|launch|open[Ss]creen|welcome|home_title_ad|adslot|creative|/ad/|/ads/|shouldEnterGuideFlow)" - reject-dict
"^https?:\/\/[^/]*\.delicloud\.com\/.*(splash|startup|launch|open[Ss]creen|welcome|home_title_ad|adslot|/ad/|/ads/|shouldEnterGuideFlow)" - reject-dict
"""

MAP_LOCAL_BLOCK = r"""# >>> CRITICAL deli disposal ads（勿 Map Local homepage_config，会吃主页按钮）
^https?:\/\/v2-app\.delicloud\.com\/api\/v3\.0\/disposal\/(banner|popup)\/query.* data-type=text data="{}" status-code=200 header="Content-Type:application/json"
^https?:\/\/v2-app\.delicloud\.com\/api\/v[23]\.[0-9]+\/org\/nt\/shouldEnterGuideFlow.* data-type=text data="{\\"code\\":0,\\"data\\":false}" status-code=200 header="Content-Type:application/json"
^https?:\/\/.*\.gdt\.qq\.com\/.* data-type=text data="{}" status-code=200 header="Content-Type:application/json"
^https?:\/\/(sdk|sdkquic)\.e\.qq\.com\/.* data-type=text data="{}" status-code=200 header="Content-Type:application/json"
# >>> CRITICAL dongka scene-info (pinned top)
# [保留注释] citicbank Map Local
# ^https?:\/\/m\.creditcard\.citicbank\.cn\/.*scene-info.* data-type=text data="{}" status-code=200 header="Content-Type:application/json"
^https?:\/\/m\.creditcard\.ecitic\.com\/.*scene-info.* data-type=text data="{}" status-code=200 header="Content-Type:application/json"
^https?:\/\/ump\.sz\.creditcard\.ecitic\.com\/citiccard\/cm-ump\/ump-gateway\/ump-net-app\/ump-net-app\/adv.* data-type=text data="{}" status-code=200 header="Content-Type:application/json"
^https?:\/\/ump\.szcdn\.creditcard\.ecitic\.com\/ump\/img\/.* data-type=text data=" " status-code=200
"""

MITM_HOSTS = (
    "v2-app.delicloud.com",
    "*.delicloud.com",
    "*.gdt.qq.com",
    "sdk.e.qq.com",
    "sdkquic.e.qq.com",
    "*.tuia.cn",
    "m.creditcard.ecitic.com",
    "ump.sz.creditcard.ecitic.com",
    "ump.szcdn.creditcard.ecitic.com",
)


def _write_if_changed(path: Path, text: str) -> None:
    old = path.read_text(encoding="utf-8") if path.is_file() else None
    if old == text:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    print(f"updated {path.relative_to(ROOT)}")


def _replace_block(text: str, start_marker: str, end_patterns: list[str], block: str) -> str:
    """Replace an existing marked block, or no-op if missing (caller inserts)."""
    start = text.find(start_marker)
    if start < 0:
        return text
    rest = text[start:]
    end = len(rest)
    for pat in end_patterns:
        m = re.search(pat, rest[len(start_marker) :], re.M)
        if m:
            end = len(start_marker) + m.start()
            break
    return text[:start] + block.rstrip() + "\n" + rest[end:].lstrip("\n")


def _ensure_rule_block(text: str) -> str:
    if MARKER_RULE_DELI in text:
        return _replace_block(
            text,
            MARKER_RULE_DELI,
            [
                r"^# heat\d+",
                r"^DOMAIN-SUFFIX,takuad",
                r"^# NBPro",
                r"^DOMAIN,open\.e\.kuaishou",
                r"^DOMAIN-SUFFIX,adintl",
            ],
            RULE_BLOCK,
        )
    # Drop older deli splash domain variants we used during experiments (once).
    text = re.sub(
        r"\n# 得力e\+ /(?!复原昨天秒进)[^\n]*\n(?:DOMAIN[^\n]*\n|# [^\n]*\n)*",
        "\n",
        text,
        count=1,
    )
    text = re.sub(
        r"\n# 得力/开屏三方广告[^\n]*\n(?:DOMAIN[^\n]*\n)*",
        "\n",
        text,
        count=1,
    )
    # Avoid duplicating standalone delicloud @keep lines after we embed them.
    for line in (
        "DOMAIN-KEYWORD,delicloud-operate-manager,REJECT,pre-matching # @keep",
        "DOMAIN-KEYWORD,delicloud-operate,REJECT,pre-matching # @keep",
        "DOMAIN-KEYWORD,delicloud-ad,REJECT,pre-matching # @keep",
    ):
        text = text.replace("\n" + line + "\n", "\n")
    # Insert at top of [Rule]
    return re.sub(r"(^\[Rule\]\s*\n)", r"\1" + RULE_BLOCK + "\n", text, count=1, flags=re.M)


def _ensure_rewrite_block(text: str) -> str:
    if MARKER_REWRITE in text:
        return _replace_block(
            text,
            MARKER_REWRITE,
            [r"^# heat\d+", r"^# >>>>>>>>>>>>>>>", r"^# > 12123", r"^# >>>>>>>>>>>>>>> ✅"],
            REWRITE_BLOCK,
        )
    return re.sub(
        r"(^\[URL Rewrite\]\s*\n)",
        r"\1" + REWRITE_BLOCK + "\n",
        text,
        count=1,
        flags=re.M,
    )


def _ensure_map_local_block(text: str) -> str:
    if MARKER_MAP_DELI in text:
        return _replace_block(
            text,
            MARKER_MAP_DELI,
            [
                r"^# 微信公众号",
                r"^# NB助手",
                r"^# heat\d+",
                r"^# >>> CRITICAL (?!deli disposal|dongka scene)",
            ],
            MAP_LOCAL_BLOCK,
        )
    return re.sub(
        r"(^\[Map Local\]\s*\n)",
        r"\1" + MAP_LOCAL_BLOCK + "\n",
        text,
        count=1,
        flags=re.M,
    )


def _ensure_mitm(text: str) -> str:
    m = re.search(r"^(hostname\s*=\s*%APPEND%\s*)(.+)$", text, re.M)
    if not m:
        return text
    prefix, hosts = m.group(1), m.group(2)
    parts = [p.strip() for p in hosts.split(",") if p.strip()]
    missing = [h for h in MITM_HOSTS if h not in parts]
    if not missing:
        return text
    for host in reversed(missing):
        parts.insert(0, host)
    new_line = prefix + ", ".join(parts)
    return text[: m.start()] + new_line + text[m.end() :]


def _strip_bad_gdt_fake(text: str) -> str:
    """Remove experimental whole-domain GDT Map Local / rewrite that caused wait/crash."""
    text = re.sub(
        r"\n# >>> CRITICAL deli/GDT[^\n]*\n(?:\^https\?:\\/\\/[^\n]*\n)+",
        "\n",
        text,
    )
    text = re.sub(
        r'\n# 得力开屏秒跳 v\d+[^\n]*\n(?:"?\^https\?:\\/\\/[^\n]*gdt\.qq[^\n]*\n)+'
        r'(?:"?\^https\?:\\/\\/[^\n]*e\.qq[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*tuia[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*1rtb[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*toponad[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*ugdtimg[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*gdtimg[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*gtimg[^\n]*\n)*'
        r'(?:"?\^https\?:\\/\\/[^\n]*statisticslinks[^\n]*\n)*',
        "\n",
        text,
    )
    return text


def patch_module_text(text: str) -> str:
    text = _strip_bad_gdt_fake(text)
    # Never keep active homepage_config empties (kills home buttons).
    text = "\n".join(
        ("# " + line + "  # 勿空：主页按钮") if (
            "homepage_config" in line and "reject" in line and not line.lstrip().startswith("#")
        ) else line
        for line in text.splitlines()
    ) + ("\n" if text.endswith("\n") else "")
    text = _ensure_rule_block(text)
    text = _ensure_rewrite_block(text)
    text = _ensure_map_local_block(text)
    text = _ensure_mitm(text)
    return text


def verify(path: Path, text: str) -> None:
    for line in text.splitlines():
        if "homepage_config" in line and "reject" in line and not line.lstrip().startswith("#"):
            raise SystemExit(f"{path.name} still empties homepage_config (kills home buttons)")
        if "homepage_config" in line and "data-type=text" in line and not line.lstrip().startswith("#"):
            raise SystemExit(f"{path.name} still Map Locals homepage_config")
    missing = [m for m in REQUIRED_MARKERS if m not in text]
    if missing:
        raise SystemExit(
            f"{path.name} missing dongka/deli markers:\n- " + "\n- ".join(missing)
        )
    # Must NOT fake whole-domain GDT JSON (AnyThink crash / splash wait).
    if re.search(
        r'^[^#\n]*\^\^?https\?:\\/\\/\.\*\\.gdt\\.qq\\.com\\/.*data-type=text',
        text,
        re.M,
    ):
        raise SystemExit(f"{path.name} still has whole-domain GDT Map Local")
    if "citicbank.cn/.*scene-info" in text and not re.search(
        r"^#.*citicbank\.cn/.*scene-info", text, re.M
    ):
        # Active (uncommented) citicbank scene-info is dangerous for amounts.
        for line in text.splitlines():
            if "citicbank.cn" in line and "scene-info" in line and not line.lstrip().startswith("#"):
                raise SystemExit(f"{path.name} has active citicbank scene-info (must stay commented)")


def main() -> None:
    touched = 0
    for path in ADBLOCK_FILES:
        if not path.is_file():
            print(f"skip missing {path.relative_to(ROOT)}")
            continue
        old = path.read_text(encoding="utf-8")
        new = patch_module_text(old)
        verify(path, new)
        if new != old:
            _write_if_changed(path, new)
            touched += 1
        else:
            print(f"ok {path.relative_to(ROOT)} (already pinned)")
    print(f"apply-dongka-deli-pin: done ({touched} file(s) changed)")


if __name__ == "__main__":
    main()
