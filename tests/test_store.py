"""Exercise the public CLI in a disposable directory using only invented data."""

import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

SCRIPT = Path(__file__).resolve().parents[1] / "skills/tistory-via-ego/scripts/store.py"
SITE = "https://blog.example.invalid"
TEXT = "아침에 흙을 살펴보니 어제보다 색이 조금 더 옅어졌습니다."
POST = {
    "kind": "post",
    "site": SITE,
    "id": "42",
    "source": "public",
    "captured": "2026-01-01T00:00:00Z",
    "url": SITE + "/42",
    "title": "가상의 화분 기록",
    "tags": ["기록"],
    "html": f'<p data-ke-size="size16">{TEXT}</p><img src="/leaf.png">',
}


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)

    def run_cli(self, *args, db="blog.db", success=True):
        run = subprocess.run(
            [sys.executable, "-B", str(SCRIPT), db, *args],
            cwd=self.path,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
        )
        self.assertEqual(run.returncode == 0, success, run.stderr)
        return [json.loads(line) for line in run.stdout.splitlines()]

    def ingest(self, *posts, success=True):
        data = "".join(json.dumps(p, ensure_ascii=False) + "\n" for p in posts)
        (self.path / "run.jsonl").write_text(data, encoding="utf-8")
        return self.run_cli("import", "run.jsonl", success=success)

    def test_reimport_history_and_roundtrip(self):
        later = dict(POST, captured="2026-01-02T00:00:00Z", html="<p>둘째 날입니다.</p>")
        self.assertEqual(self.ingest(POST, later)[0]["added"], 2)
        self.assertEqual(self.ingest(POST, later)[0]["added"], 0)
        self.assertEqual(len(self.run_cli("find", "--query", "둘째")), 1)
        self.assertFalse(self.run_cli("find", "--query", "아침에"))
        self.assertEqual(len(self.run_cli("find", "--history", "--query", "아침에")), 1)
        self.run_cli("export", "archive.jsonl", "--history")
        exported = (self.path / "archive.jsonl").read_text(encoding="utf-8").splitlines()
        original = json.loads(exported[-1])
        self.assertEqual(original["html"], POST["html"])
        self.assertEqual(original["media"][0]["url"], "/leaf.png")
        result = self.run_cli("import", "archive.jsonl", db="copy.db")
        self.assertEqual(result[0]["added"], 2)
        self.run_cli("export", "archive.jsonl", success=False)

    def test_independent_sources_and_private_samples(self):
        self.ingest(*(dict(POST, source=s) for s in ("public", "rendered", "editor")))
        self.assertEqual(len(self.run_cli("find", "--tag", "기록")), 3)
        args = ["profile", "--site", SITE, "--source", "public"]
        profile = self.run_cli(*args)[0]
        self.assertEqual(profile["samples"], [])
        self.assertNotIn(TEXT, str(profile))
        self.assertEqual(len(profile["used"]), 1)
        self.assertIn(TEXT, str(self.run_cli(*args, "--samples")))

    def test_dates_are_korean_days_whichever_clock_was_recorded(self):
        # 23:59 and 00:00 KST on either side of January 2nd, once per kind of timestamp.
        rows = {
            "1": dict(published="2026-01-01T23:59:00+09:00"),
            "2": dict(published="2026-01-02T00:00:00+09:00"),
            "3": dict(captured="2026-01-01T14:59:00Z"),
            "4": dict(captured="2026-01-01T15:00:00Z"),
            # Without an offset a publication time is Korean time.
            "5": dict(published="2026-01-01T23:59:00"),
            "6": dict(published="2026-01-02"),
        }
        self.ingest(*(dict(POST, id=i, **row) for i, row in rows.items()))
        found = lambda *args: sorted(r["id"] for r in self.run_cli("find", *args))
        self.assertEqual(found("--since", "2026-01-02"), ["2", "4", "6"])
        self.assertEqual(found("--before", "2026-01-02"), ["1", "3", "5"])
        newest = [r["id"] for r in self.run_cli("find")]
        self.assertEqual(set(newest[:3]), {"2", "4", "6"})

    def test_expected_mistakes_are_one_line(self):
        self.ingest(POST)
        (self.path / "bad.jsonl").write_text('{"kind":"post"}\n', encoding="utf-8")
        for args in (
            ["missing.db", "find"],
            ["blog.db", "import", "missing.jsonl"],
            ["blog.db", "import", "bad.jsonl"],
            ["blog.db", "find", "--since", "2026-1"],
        ):
            run = subprocess.run(
                [sys.executable, "-B", str(SCRIPT), *args],
                cwd=self.path,
                capture_output=True,
                encoding="utf-8",
                errors="replace",
            )
            self.assertEqual(run.returncode, 1)
            self.assertEqual(len(run.stderr.strip().splitlines()), 1, run.stderr)
        self.assertFalse((self.path / "missing.db").exists())

    def test_invalid_record_rolls_back_the_batch(self):
        self.ingest(POST, dict(POST, source="other"), success=False)
        self.assertEqual(self.run_cli("find"), [])


if __name__ == "__main__":
    unittest.main()
