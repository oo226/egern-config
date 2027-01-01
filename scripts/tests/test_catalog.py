"""Offline regression tests. Run: python3 -m unittest discover -s scripts/tests -v"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import quote

import yaml

SCRIPTS = Path(__file__).resolve().parents[1]
RAW = "https://raw.githubusercontent.com/oo226/egern-config/refs/heads/main/Modules/"
IRINGO = ["iringo-mitm.yaml", "iringo-maps.sgmodule", "iringo-weather.sgmodule",
          "iringo-location.sgmodule", "iringo-others.sgmodule"]
COLLISIONS = [
    "fmz200/blockAds.module", "fmz200-blockAds.module",
    "limbopro/Adblock4limbo.module", "limbopro/Adblock4limbo.sgmodule",
    "limbopro-Adblock4limbo.sgmodule", "limbopro/YouTubeAds.module",
    "limbopro/YouTubeAds.sgmodule",
]


class CatalogTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.catalog = self.root / "site/catalog.json"
        scripts = self.root / "scripts"
        scripts.mkdir()
        for name in ("generate-catalog.py", "check-catalog-health.py", "paths.py",
                     "external_script_utils.py", "catalog-meta.yaml"):
            shutil.copyfile(SCRIPTS / name, scripts / name)
        (self.root / "publish").mkdir()
        shutil.copyfile(SCRIPTS.parent / "publish/manifest.yaml", self.root / "publish/manifest.yaml")
        (self.root / "DISCLAIMER.md").write_text("# Test")
        (self.root / "Egern.yaml").write_text("modules: []")
        paths = IRINGO + ["_upstream/" + p for p in COLLISIONS] + [
            "adblock-collection.module", "unlock-collection.module",
            "中文 空格.sgmodule", "long" * 35 + ".module",
        ]
        for rel in paths:
            path = self.root / "Modules" / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            data = "name: MITM" if rel.endswith(".yaml") else '#!name=Test "one": two'
            path.write_text(data, encoding="utf-8")
        self.run_script("generate-catalog.py")
        self.data = json.loads(self.catalog.read_text(encoding="utf-8"))
        self.bundle = self.data["bundles"][0]

    def run_script(self, name, *args, status=0, seed="1"):
        result = subprocess.run(
            [sys.executable, str(self.root / "scripts" / name), *args],
            cwd=self.root, capture_output=True, text=True,
            env={**os.environ, "PYTHONHASHSEED": seed},
        )
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode, status, output)
        return output

    def check(self, status=1, strict=True):
        self.catalog.write_text(json.dumps(self.data), encoding="utf-8")
        args = ["--report", "--strict"] if strict else ["--report"]
        return self.run_script("check-catalog-health.py", *args, status=status)

    def test_iringo_and_other_metadata_references(self):
        self.assertEqual(self.bundle["id"], "iringo-full")
        ids = ["iringo-mitm", "up-iringo-maps", "up-iringo-weather",
               "up-iringo-location", "up-iringo-others"]
        self.assertEqual(self.bundle["item_ids"], ids)
        urls = [RAW + name for name in IRINGO]
        self.assertEqual(self.bundle["add_urls"],
                         ["egern:///modules/new?url=" + quote(url, safe="") for url in urls])
        rows = yaml.safe_load(self.bundle["modules_yaml"])["modules"]
        self.assertEqual([r["url"] for r in rows], urls)
        self.assertTrue(all(r["enabled"] is False for r in rows))
        self.assertEqual([r.get("update_interval") for r in rows], [None] + [86400] * 4)
        items = {i["id"]: i for i in self.data["items"]}
        self.assertEqual(items["iringo-mitm"]["requires"], ids[1:4])
        self.assertEqual(self.data["onboarding"][1]["url"], RAW + "adblock-collection.module")
        self.assertIn("up-unlock-collection", [i["id"] for i in self.data["quick_start"]])
        self.assertIn("health: OK", self.check(0))

    def test_collision_paths_and_legacy_links_survive_across_processes(self):
        items = self.data["items"]
        self.assertEqual(len({i["id"] for i in items}), len(items))
        self.assertEqual(len({i["share_url"] for i in items}), len(items))
        by_path = {i["path"]: i for i in items}
        for rel in COLLISIONS + ["中文 空格.sgmodule"]:
            path = rel if rel.startswith("中文") else "_upstream/" + rel
            item = by_path["Modules/" + path]
            self.assertEqual(item["url"], RAW + quote(path))
            self.assertEqual(item["add_url"], "egern:///modules/new?url=" + quote(item["url"], safe=""))
            self.assertTrue(item["share_url"].endswith("#id=" + item["id"]))
            if rel.endswith(".module") and "/" in rel:
                self.assertEqual(item["id"], "up-_upstream-" + rel[:-7].replace("/", "-"))
        self.assertEqual(by_path["Modules/中文 空格.sgmodule"]["id"], "up-中文 空格")
        self.run_script("generate-catalog.py", seed="999")
        self.assertEqual(json.loads(self.catalog.read_text(encoding="utf-8"))["items"], items)

    def test_missing_module_does_not_overwrite_last_catalog(self):
        before = self.catalog.read_bytes()
        (self.root / "Modules/iringo-weather.sgmodule").unlink()
        output = self.run_script("generate-catalog.py", status=1)
        self.assertIn("iringo-full", output)
        self.assertIn("iringo-weather", output)
        self.assertEqual(before, self.catalog.read_bytes())

    def test_exact_id_takes_precedence_over_upstream_fallback(self):
        (self.root / "Modules/iringo-maps.yaml").write_text("name: Local")
        self.run_script("generate-catalog.py")
        data = json.loads(self.catalog.read_text(encoding="utf-8"))
        self.assertEqual(data["bundles"][0]["item_ids"][1], "iringo-maps")
        self.assertIn("up-iringo-maps", [i["id"] for i in data["items"]])

    def test_repeated_alias_rejected_at_generation(self):
        meta = self.root / "scripts/catalog-meta.yaml"
        cfg = yaml.safe_load(meta.read_text(encoding="utf-8"))
        cfg["bundles"][0]["item_ids"].append("up-iringo-maps")
        meta.write_text(yaml.safe_dump(cfg), encoding="utf-8")
        self.assertIn("repeated item_ids", self.run_script("generate-catalog.py", status=1))

    def test_checker_rejects_missing_add_url_and_broken_dependency(self):
        items = {i["id"]: i for i in self.data["items"]}
        del items["up-iringo-location"]["add_url"]
        items["iringo-mitm"]["requires"].append("absent")
        output = self.check()
        self.assertIn("up-iringo-location", output)
        self.assertIn("missing requires id absent", output)

    def test_checker_rejects_old_snapshot_errors(self):
        self.data["items"].append(self.data["items"][0])
        self.bundle["item_ids"][1] = "iringo-maps"
        self.bundle["add_urls"] = self.bundle["add_urls"][:1]
        output = self.check()
        for message in ["duplicate item id", "iringo-maps", "add_urls", "iringo-full"]:
            self.assertIn(message, output)
        self.assertIn("health: FAIL", self.check(0, strict=False))

    def test_checker_rejects_reordered_links_and_invalid_yaml(self):
        self.bundle["add_urls"].reverse()
        self.assertIn("add_urls", self.check())
        self.bundle["add_urls"].reverse()
        rows = yaml.safe_load(self.bundle["modules_yaml"])["modules"]
        for source in ("modules: [", "", yaml.safe_dump({"modules": rows[::-1]}),
                       yaml.safe_dump({"modules": rows[:1]})):
            self.bundle["modules_yaml"] = source
            self.assertIn("modules_yaml", self.check())

    def test_local_failures_remain_fatal_upstream_only_warns(self):
        self.data["upstream_health"] = {"fail": 1}
        self.assertIn("health: WARN", self.check(0))
        self.data["items"][0]["health"] = "fail"
        self.assertIn("health: FAIL", self.check())


if __name__ == "__main__":
    unittest.main()
