"""Refresh the stable Script Hub mirror without executing upstream code."""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE = Path("Modules/unlock-collection.module")
HUB = Path("Scripts/ScriptHub")
MIRROR = ROOT / "surge" / HUB
RAW = "https://raw.githubusercontent.com/Script-Hub-Org/Script-Hub/main/"
LOCAL = "https://raw.githubusercontent.com/oo226/egern-config/refs/heads/surge/Scripts/ScriptHub/"
INDEX = "https://raw.githubusercontent.com/luestr/IconResource/main/KeLee_icon.json"
ENTRIES = ("script-hub.js", "Rewrite-Parser.js", "rule-parser.js", "script-converter.js")
HELPERS = ("body-rewrite.js", "echo-response.js", "replace-body.js", "replace-header.js")
ASSETS = ("assets/icon.png", "assets/icon-dark.png")
CREDIT = "# Script Hub 正式版 · @小白脸 @xream @keywos @ckyb"
NOTICE = "# 镜像说明 https://github.com/oo226/egern-config/tree/surge/Scripts/ScriptHub"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def include_hub(module, rules=None):
    """Only modify the Hub block and its own arguments/hosts. Safe after a fresh merge."""
    if rules is None:
        published = (ROOT / "surge" / MODULE).read_text(encoding="utf-8")
        rules = [x for x in published.splitlines() if x.startswith("Script Hub: ")]
    require(len(rules) == 4 and all("script-path=" + LOCAL in x for x in rules), "bad Hub rules")
    lines = module.split("\n")

    def one(prefix):
        matches = [i for i, line in enumerate(lines) if line.startswith(prefix)]
        require(len(matches) == 1, "expected one " + prefix)
        return matches[0]

    i = one("#!desc=")
    if "Script Hub" not in lines[i]:
        lines[i] += " · Script Hub 正式版 https://script.hub/"
    i = one("#!arguments ")
    if not re.search(r"(?:,|=\s*)Notify:", lines[i]):
        lines[i] += ',Notify:"开启通知"'
    i = one("#!arguments-desc ")
    if "【Script Hub】" not in lines[i]:
        lines[i] += r"\n\n【Script Hub】\nNotify:\nScriptHub通知设置, 可选 开启通知, 关闭通知, 跟随链接"
    for key in ("force-http-engine-hosts", "hostname"):
        prefix = key + " = %APPEND% "
        i = one(prefix)
        values = [v.strip() for v in lines[i][len(prefix):].split(",")]
        missing = [v for v in ("script.hub", "*.script.hub") if v not in values]
        if missing:
            if key == "hostname":
                lines[i] = prefix + ", ".join(missing) + ", " + lines[i][len(prefix):]
            else:
                lines[i] += ", " + ", ".join(missing)
    pos = one("[Script]") + 1
    old = [i for i, v in enumerate(lines) if v.startswith("Script Hub: ")]
    if old:
        require(old == list(range(old[0], old[0] + 4)) and old[0] >= pos, "unexpected Hub block")
        lines[old[0]:old[-1] + 1] = rules
    else:
        lines[pos:pos] = [CREDIT, NOTICE, *rules, ""]
    return "\n".join(lines)


def adapt(name, source):
    if name not in ("Rewrite-Parser.js", "script-hub.js"):
        return source
    text = source.decode().replace(RAW, LOCAL).replace(INDEX, LOCAL + "icons/KeLee_icon.json")
    if name == "Rewrite-Parser.js":
        text = text.replace("'Parser_Kelee_icon'", "'oo226_ScriptHub_KeLee_v1'")
        # Keep the local default sticker set even when the old library preference was set.
        if "github.com/Toperlock/Quantumult" in text:
            text, n = re.subn(
                r"(?m)^const iconLibrary1 = [^\n]+\nconst iconLibrary2 = [^\n]+\nconst iconFormat = [^\n]+\n\n",
                "", text, count=1)
            require(n == 1, "unexpected icon preferences")
            start = text.index("  const stickerStartNum =")
            stop = text.index("\n}", start)
            require("github.com/Toperlock/Quantumult" in text[start:stop], "unexpected icon source")
            text = (text[:start] + "  // 只使用镜像内的默认随机图标集。\n"
                    "  const stickerNumber = 1001 + Math.floor(Math.random() * 100)\n"
                    "  randomicon = '" + LOCAL + "icon/Doraemon/Doraemon-' + stickerNumber + '.png'"
                    + text[stop:])
    # Keep upstream credit and documentation links. Runtime resources must be local.
    for url in re.findall(r"https?://raw\.githubusercontent\.com/[^'\"\s]+", text):
        require(url.startswith(LOCAL), "new external resource in " + name)
    require("github.com/Toperlock/Quantumult" not in text, "external random icon")
    return ("// 2026-12-30 · oo226/egern-config · 将内置资源改为仓库内的镜像。来源及许可见本目录 README.md。\n" + text).encode()


def build(upstream):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(upstream), *args])
    revision = git("rev-parse", "HEAD").decode().strip()
    require(re.fullmatch(r"[0-9a-f]{40}", revision), "invalid upstream HEAD")

    def read(path):
        data = git("show", revision + ":" + path)
        require(len(data) > 100 and not data.lstrip().lower().startswith(b"<!doctype"), path)
        return data

    spec = read("modules/script-hub.surge.sgmodule").decode()
    rules = []
    for line in spec.splitlines():
        if not line.startswith("Script Hub: "):
            continue
        require("type=http-request," in line and r"pattern=^https?:\/\/script\.hub\/" in line,
                "unexpected request scope")
        match = re.search(r"script-path=([^,\s]+)", line)
        require(match and match[1] in [RAW + name for name in ENTRIES], "unknown script entry")
        require(line.count("script-path=") == 1, "ambiguous Script Hub rule")
        url = match[1].replace(RAW, LOCAL) + "?v=" + revision[:12]
        rules.append(line.replace(match[1], url))
    require(len(rules) == 4 and all(any(LOCAL + name + "?" in r for r in rules) for name in ENTRIES),
            "incomplete Script Hub module")

    files = {}
    for name in (*ENTRIES, *("scripts/" + f for f in HELPERS), *ASSETS, "LICENSE"):
        data = adapt(name, read(name))
        if name.endswith(".js"):
            subprocess.run(["node", "--check", "-"], input=data, check=True)
        if name.endswith(".png"):
            require(data.startswith(b"\x89PNG\r\n\x1a\n"), "invalid " + name)
        files[name] = data
    for name in HELPERS:
        require((LOCAL + "scripts/" + name).encode() in files["Rewrite-Parser.js"], "missing " + name)
    for name in ASSETS:
        require((LOCAL + name).encode() in files["script-hub.js"], "missing " + name)
    files["UPSTREAM"] = (revision + "\n").encode()
    return files, rules


def refresh(upstream, main_worktree, surge_worktree):
    files, rules = build(upstream)
    updates = {}
    for base in (ROOT, ROOT / "surge", main_worktree, surge_worktree):
        path = base / MODULE
        updates[path] = include_hub(path.read_text(encoding="utf-8"), rules).encode()
    for base in (MIRROR, surge_worktree / HUB):
        for name, data in files.items():
            updates[base / name] = data
    for path, data in updates.items():
        if not path.exists() or path.read_bytes() != data:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            print("updated", path)
    print("Script Hub stable", files["UPSTREAM"].decode().strip())


if __name__ == "__main__":
    refresh(*(Path(v).resolve() for v in sys.argv[1:]))
