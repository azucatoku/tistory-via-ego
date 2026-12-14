"""No account, files from a real blog, or live network required."""

import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/tistory-via-ego/scripts"
sys.path.insert(0, str(SCRIPTS))
from frontend import Scan
from parse import parse
from seo import Page, compare_pages, lighthouse

SITE = "https://blog.example.invalid"
BASE = """<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width">
<title>[##_page_title_##]</title><link rel="stylesheet" href="./style.css"></head>
<body><s_t3><s_article_rep><s_permalink_article_rep><div class="entry-content">
[##_article_rep_desc_##]</div></s_permalink_article_rep></s_article_rep></s_t3></body></html>"""
HEAD = (
    '<head><title>기록</title><link rel="canonical" href="'
    + SITE
    + '/42"><meta name="description" content="원문"><meta name="viewport" content="width=device-width"></head>'
)
BODY = '<div class="contents_style"><h1>글</h1><p>차이를 탐지하기 위한 예시 본문입니다.</p></div>'


class Frontend(unittest.TestCase):
    def test_structure(self):
        self.assertTrue(Scan(True).run(BASE, base=BASE)["ok"])
        for text in [
            "<s_t3>",
            "[##_article_rep_desc_##]",
            "[##_page_title_##]",
            "</s_permalink_article_rep>",
        ]:
            self.assertFalse(Scan(True).run(BASE.replace(text, ""), base=BASE)["ok"])
        shifted = BASE.replace("[##_article_rep_desc_##]", "").replace(
            "</s_article_rep>", "[##_article_rep_desc_##]</s_article_rep>"
        )
        self.assertIn(
            "skin_markers_changed",
            {i["code"] for i in Scan(True).run(shifted, base=BASE)["issues"]},
        )

    def test_read_only_skin_cli(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "skin.html").write_text(BASE, encoding="utf-8")
            (folder / "style.css").write_text(
                ".page { width:780px; outline:none }", encoding="utf-8"
            )

            def snapshot():
                return {x.name: x.read_bytes() for x in folder.iterdir()}

            before = snapshot()
            args = [
                sys.executable,
                "-B",
                str(SCRIPTS / "frontend.py"),
                "skin",
                "skin.html",
                "--css",
                "style.css",
            ]
            res = subprocess.run(args, cwd=folder, check=True, capture_output=True)
            found = json.loads(res.stdout)
            self.assertTrue(found["ok"])
            self.assertEqual({"fixed_width", "check_focus"}, {i["code"] for i in found["issues"]})
            self.assertEqual(found["templateSignals"]["mode"], "template")
            self.assertNotEqual(
                subprocess.run(
                    args + ["--prepare", "candidate"], cwd=folder, capture_output=True
                ).returncode,
                0,
            )
            self.assertEqual(before, snapshot())

    def test_fragment(self):
        data = Scan(False).run(
            '<h2>A</h2><h4 id="b">B</h4><img src="/a"><a href="#a">A</a><p id="b">C</p><table><tr><td>1</td></tr></table><p onclick="x()">x</p>'
        )
        self.assertFalse(data["ok"])
        self.assertTrue(
            {
                "missing_alt",
                "heading_jump",
                "duplicate_id",
                "broken_anchor",
                "active_attribute",
                "table_headers",
                "table_caption",
            }
            <= {i["code"] for i in data["issues"]}
        )
        self.assertTrue(
            Scan(False).run(
                '<img src="/a" alt=""><a href="#%EA%B0%80">이동</a><h2 id="가">가</h2>'
            )["ok"]
        )

    def test_mobile_path_alone_is_neutral(self):
        pc = Page(HEAD + BODY, SITE + "/42")
        mob = Page(HEAD + BODY.replace("contents_style", "blogview_content"), SITE + "/m/42")
        self.assertEqual(mob.report()["review"], pc.report()["review"])
        pair = compare_pages(pc, mob)
        self.assertTrue(pair["same_canonical"])
        self.assertEqual(pair["text_overlap"], 1)
        self.assertFalse(mob.report()["canonical_self"])
        self.assertTrue(compare_pages(pc, Page(HEAD + BODY, SITE + "/42"))["same_title"])

    def test_conflicts(self):
        doc = HEAD.replace(
            "</head>",
            '<meta name="description" content="추가"><script type="application/ld+json">{bad}</script></head>',
        )
        other = Page(doc.replace("/42", "/43") + BODY, SITE + "/m/42", "noindex")
        self.assertTrue(
            {"duplicate_description", "check_noindex_intent", "invalid_json_ld"}
            <= set(other.report()["review"])
        )
        pair = compare_pages(Page(HEAD + BODY), other)
        self.assertFalse(pair["same_canonical"])
        self.assertFalse(pair["same_noindex_signal"])

    def test_structured_data(self):
        schema = json.dumps(
            {
                "@graph": [
                    {"@type": ["BlogPosting"], "headline": "글", "datePublished": "2026-01-01"}
                ]
            }
        )
        page = Page(HEAD + '<script type="application/ld+json">' + schema + "</script>" + BODY)
        self.assertEqual(page.report(article=True)["article_entities"], 1)

    def test_ads_no_identifiers_or_approval_claim(self):
        pub = "pub-" + "1" * 16
        loader = (
            '<script async src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-'
            + pub
            + '"></script>'
        )
        p = Page(
            HEAD + loader * 2 + '<ins class="adsbygoogle" data-ad-client="ca-' + pub + '"></ins>'
        )
        r = p.report(ads="google.com, " + pub + ", DIRECT # demo")
        self.assertEqual(r["ads"]["listed_in_supplied_file"], 1)
        self.assertEqual(r["ads"]["identical_repeats"], 1)
        self.assertIsNone(p.report()["ads"]["listed_in_supplied_file"])
        self.assertEqual(r["ads"]["account_status"], "not_checked")
        self.assertNotIn(pub, json.dumps(r))

    def test_skin_condition_inside_tag_and_multiple_body_contexts(self):
        sample = BASE.replace(
            "<body>",
            '<body><span<s_if_var_tone> style="color:[##_var_tone_##]"</s_if_var_tone>>X</span>',
        ).replace(
            "<s_article_rep>", "<s_page_rep>[##_article_rep_desc_##]</s_page_rep><s_article_rep>"
        )
        r = Scan(True).run(sample)
        self.assertTrue(r["ok"])
        self.assertEqual(r["body_slots"], 2)

    def test_orphan_ads_are_separate_from_reactivation_slots(self):
        code = "(adsbygoogle = window.adsbygoogle || []).push({});"
        html = BASE.replace(
            "[##_article_rep_desc_##]", "[##_article_rep_desc_##]\n" + code + "\n</script>"
        ).replace(
            "<s_t3>",
            '<s_t3>[##_revenue_list_upper_##]<script src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js" async></script>[##_revenue_list_lower_##]',
        )
        found = Page(html).report(template=True)
        self.assertIn("ad_code_outside_script", found["review"])
        self.assertIn("orphan_script_close", found["review"])
        self.assertIn("review_standalone_loader", found["review"])
        self.assertEqual(found["ads"]["preserve_revenue_placeholders"], ["lower", "upper"])
        self.assertEqual(
            Page("<code>" + code + "</code>").report()["ads"]["code_outside_script"], []
        )
        self.assertEqual(
            Page("<script>" + code + "</script>").report()["ads"]["code_outside_script"], []
        )

    def test_ad_code_shown_as_an_example_is_not_an_ad(self):
        call = "(adsbygoogle = window.adsbygoogle || []).push({});"
        sample = f'<pre><code><span class="k">var</span> {call}</code></pre>'
        self.assertEqual(Page(sample).report()["ads"]["code_outside_script"], [])
        self.assertEqual(Page(sample + "\n" + call).report()["ads"]["code_outside_script"], [2])

    def test_video_player_needs_its_own_figure(self):
        player = '<iframe src="https://www.youtube.com/embed/abcdefghijk" width="560"></iframe>'
        wrap = '<figure data-ke-type="video">{}</figure>'.format
        codes = lambda html: {i["code"] for i in Scan(False).run(html)["issues"]}
        self.assertNotIn("not_article_markup", codes(wrap(player)))
        captioned = wrap("<figcaption>제목</figcaption><br>" + player)
        self.assertNotIn("not_article_markup", codes(captioned))
        for html in (
            player,
            wrap(player.replace("youtube.com", "youtube.com.evil.invalid")),
            wrap(player.replace("width", 'allow="camera" width')),
            wrap("<p>" + player + "</p>"),
        ):
            self.assertIn("not_article_markup", codes(html))

    def test_lighthouse(self):
        r = lighthouse(
            {
                "requestedUrl": SITE + "/42",
                "finalDisplayedUrl": SITE + "/m/42",
                "audits": {
                    "errors-in-console": {
                        "details": {
                            "items": [
                                {"description": "TagError: No slot size for availableWidth=0"}
                            ]
                        }
                    }
                },
            }
        )
        self.assertEqual(r["ad_zero_width_errors"], 1)
        self.assertTrue(r["redirected"] and r["mobile_path"])
        self.assertIsNone(r["metrics"]["largest-contentful-paint"])
        with self.assertRaises(ValueError):
            lighthouse({"runtimeError": {"code": "error"}})

    def test_editor_attachment_metadata(self):
        html = '[##_Image|key|CDM|1.3|{"alt":"사진"}_##][##_ImageGrid|a,b|CDM|1.3|[{"alt":""},{"alt":"다음"}]_##][##_Image|alt-unknown_##]'
        m = parse({"html": html, "url": SITE})["media"]
        self.assertEqual(m[0]["alt"], "사진")
        self.assertEqual(m[1]["alts"], ["", "다음"])
        self.assertIsNone(m[2]["alt"])
        self.assertEqual("".join(x["token"] for x in m), html)


if __name__ == "__main__":
    unittest.main()
