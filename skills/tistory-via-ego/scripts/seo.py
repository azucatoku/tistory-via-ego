"""Read-only, offline SEO and ad diagnostics. No page content or publisher IDs in output."""

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit

PUBLISHER = re.compile(r"(?:ca-)?(pub-[0-9]{16})")
ARTICLE_TYPES = {"Article", "BlogPosting", "NewsArticle"}


def normalized(s):
    return re.sub(r"\s+", " ", s or "").strip()


def identity(u):
    p = urlsplit(u)
    return (p.scheme.lower(), p.netloc.lower(), p.path or "/", p.query)


def sellers(text):
    if not text or "<html" in text[:1000].lower():
        return None
    ids = set()
    for line in text.splitlines():
        row = [x.strip() for x in line.split("#")[0].split(",")]
        if (
            len(row) >= 3
            and row[0].lower() == "google.com"
            and row[2].upper() in ("DIRECT", "RESELLER")
        ):
            if re.fullmatch(r"pub-\d{16}", row[1]):
                ids.add(row[1])
    return ids


class Page(HTMLParser):
    def __init__(self, html, url="", header=""):
        super().__init__()
        self.url = url
        self.meta = defaultdict(list)
        self.count = Counter()
        self.ids = set()
        self.loaders = []
        self.revenue_slots = sorted(
            set(
                re.findall(
                    r"\[##_revenue_list_(upper|lower)_##\]",
                    re.sub(r"<!--.*?-->", "", html, flags=re.S),
                )
            )
        )
        self.direct_lines = []
        self.orphan_lines = []
        self.extra_closers = []
        self.in_script = False
        self.literal_depth = 0
        self.in_head = False
        self.in_title = False
        self.hidden = 0
        self.json_ld = None
        self.schemas = []
        self.title = ""
        self.depth = 0
        self.body = []
        self.feed(html)
        self.close()
        self.body = normalized(" ".join(self.body))
        self.title = normalized(self.title)
        self.noindex = bool(
            re.search(
                r"\b(noindex|none)\b",
                " ".join([header, *self.meta["robots"], *self.meta["googlebot"]]),
                re.I,
            )
        )

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        classes = a.get("class", "").split()
        if tag in ("pre", "code", "textarea"):
            self.literal_depth += 1
        if tag == "head":
            self.in_head = True
        if tag == "title" and self.in_head:
            self.in_title = True
            self.count["title"] += 1
        if tag in ("script", "style", "noscript", "template"):
            self.hidden += 1
        if tag == "div":
            if self.depth:
                self.depth += 1
            elif set(classes) & {"contents_style", "blogview_content", "entry-content"}:
                self.depth = 1
        if tag == "h1":
            self.count["h1"] += 1
        if tag == "meta" and self.in_head:
            name = (a.get("name") or a.get("property", "")).lower()
            self.meta[name].append(a.get("content", "").strip())
            if name == "google-adsense-account":
                self.publisher(a.get("content", ""))
        if tag == "link":
            rel = a.get("rel", "").lower().split()
            if "canonical" in rel:
                if self.in_head:
                    self.meta["canonical"].append(a.get("href", ""))
                else:
                    self.count["canonical_outside_head"] += 1
            if "alternate" in rel and a.get("media") and a.get("href"):
                self.meta["alternateMobile"].append(a["href"])
        if tag == "script":
            self.in_script = True
            src = a.get("src", "")
            p = urlsplit(src)
            if a.get("type", "").lower().split(";")[0].strip() == "application/ld+json":
                self.json_ld = []
            if (
                p.hostname == "pagead2.googlesyndication.com"
                and p.path == "/pagead/js/adsbygoogle.js"
            ):
                self.loaders.append(src)
                self.direct_lines.append(self.getpos()[0])
                if self.in_head:
                    self.count["ad_head"] += 1
                if "async" not in a:
                    self.count["ad_not_async"] += 1
                if p.scheme == "http":
                    self.count["ad_http"] += 1
                for val in parse_qs(p.query).get("client", []):
                    self.publisher(val)
            if (
                src
                and self.in_head
                and not ({"async", "defer"} & a.keys())
                and a.get("type") != "module"
            ):
                self.count["blocking_candidates"] += 1
        if tag == "ins" and "adsbygoogle" in classes:
            self.count["ad_units"] += 1
        if a.get("data-ad-client"):
            self.publisher(a["data-ad-client"])
        if tag == "img":
            self.count["images"] += 1
            if "alt" not in a:
                self.count["missing_alt"] += 1
            if not (a.get("width") and a.get("height")):
                self.count["check_dimensions"] += 1

    def publisher(self, value):
        m = PUBLISHER.fullmatch(value.strip())
        if m:
            self.ids.add(m[1])
        else:
            self.count["unresolved_client"] += 1

    def handle_data(self, s):
        if (
            not self.hidden
            and not self.literal_depth
            and re.search(
                r"\(\s*adsbygoogle\s*=\s*window\.adsbygoogle\s*\|\|\s*\[\]\s*\)\s*\.push\s*\(", s
            )
        ):
            self.orphan_lines.append(self.getpos()[0] + s[: s.index("adsbygoogle")].count("\n"))
        if self.json_ld is not None:
            self.json_ld.append(s)
        if self.in_title:
            self.title += s
        if self.depth and not self.hidden:
            self.body.append(s)

    def handle_endtag(self, tag):
        if tag in ("pre", "code", "textarea"):
            self.literal_depth = max(0, self.literal_depth - 1)
        if tag == "script":
            if not self.in_script:
                self.extra_closers.append(self.getpos()[0])
            self.in_script = False
        if tag == "title":
            self.in_title = False
        if tag == "head":
            self.in_head = False
        if tag == "div" and self.depth:
            self.depth -= 1
        if tag in ("script", "style", "noscript", "template"):
            self.hidden = max(0, self.hidden - 1)
        if tag == "script" and self.json_ld is not None:
            try:
                data = json.loads("".join(self.json_ld))
                stack = data if isinstance(data, list) else [data]
                while stack:
                    obj = stack.pop()
                    if not isinstance(obj, dict):
                        continue
                    graph = obj.get("@graph")
                    if isinstance(graph, list):
                        stack.extend(graph)
                    types = obj.get("@type", [])
                    if isinstance(types, str):
                        types = [types]
                    if isinstance(types, list) and any(
                        isinstance(t, str) and t.rsplit("/", 1)[-1] in ARTICLE_TYPES for t in types
                    ):
                        self.schemas.append(obj)
            except (ValueError, RecursionError):
                self.count["invalid_json_ld"] += 1
            self.json_ld = None

    def report(self, template=False, ads=None, article=False):
        issues = []
        m = self.meta

        def warn(cond, code):
            if cond:
                issues.append(code)

        for key in ("description", "canonical", "og:title", "og:url", "og:description", "viewport"):
            warn(len(m[key]) > 1, "duplicate_" + key)
        warn(self.count["title"] > 1, "duplicate_title")
        warn(not self.title, "missing_title")
        if template:
            warn(bool(self.title) and "[##_" not in self.title, "check_static_title")
            warn(any(x and "[##_" not in x for x in m["canonical"]), "check_static_canonical")
        else:
            warn(not any(m["description"]), "missing_description")
            warn(not any(m["canonical"]), "check_canonical")
            warn(self.noindex, "check_noindex_intent")
            warn(not m["viewport"], "check_viewport")
            warn(
                "[##_"
                in self.title
                + "".join(sum((m[k] for k in ("canonical", "description", "og:title")), [])),
                "unresolved_tokens",
            )
            warn(self.count["invalid_json_ld"], "invalid_json_ld")
            warn(article and not self.schemas, "check_article_schema")
            warn(article and len(self.schemas) > 1, "check_multiple_article_entities")
            warn(article and self.count["h1"] != 1, "review_main_heading")
            warn(
                any(not (x.get("headline") and x.get("datePublished")) for x in self.schemas),
                "check_article_fields",
            )
            warn(
                any(
                    urlsplit(u).scheme not in ("http", "https") or not urlsplit(u).hostname
                    for u in m["canonical"]
                ),
                "canonical_not_absolute",
            )
            warn(
                bool(m["og:url"] and m["canonical"])
                and identity(m["og:url"][0]) != identity(m["canonical"][0]),
                "check_og_identity",
            )
        warn(self.count["canonical_outside_head"], "canonical_outside_head")
        warn(
            any(
                re.search(
                    r"user-scalable\s*=\s*(?:no|0)\b|maximum-scale\s*=\s*1(?:\.0*)?\s*(?:,|$)",
                    v,
                    re.I,
                )
                for v in m["viewport"]
            ),
            "zoom_restricted",
        )
        warn(self.orphan_lines, "ad_code_outside_script")
        warn(self.extra_closers, "orphan_script_close")
        warn(len(self.loaders) > 1, "review_multiple_loaders")
        warn(template and self.loaders and not self.count["ad_units"], "review_standalone_loader")
        warn(self.count["ad_not_async"] or self.count["ad_http"], "check_loader_attributes")
        warn(self.count["unresolved_client"], "check_client_format")
        warn(len(self.ids) > 1, "distinguish_platform_publishers")
        warn(self.count["ad_units"] and not self.loaders, "check_dynamic_loader")
        ids = sellers(ads)
        return dict(
            mode="template" if template else "response",
            review=issues,
            title_count=self.count["title"],
            title_chars=len(self.title),
            headings=self.count["h1"],
            description_lengths=[len(s) for s in m["description"]],
            canonical_count=len(m["canonical"]),
            canonical_self=(
                identity(self.url) == identity(m["canonical"][0])
                if self.url and len(m["canonical"]) == 1
                else None
            ),
            mobile_alternates=len(m["alternateMobile"]),
            article_entities=len(self.schemas),
            noindex_signal=self.noindex,
            content_chars=len(self.body),
            images=self.count["images"],
            missing_alt=self.count["missing_alt"],
            check_image_dimensions=self.count["check_dimensions"],
            head_blocking_candidates=self.count["blocking_candidates"],
            ads=dict(
                loaders=len(self.loaders),
                loader_lines=self.direct_lines,
                code_outside_script=self.orphan_lines,
                extra_script_closers=self.extra_closers,
                preserve_revenue_placeholders=self.revenue_slots,
                in_head=self.count["ad_head"],
                identical_repeats=len(self.loaders) - len(set(self.loaders)),
                units=self.count["ad_units"],
                publisher_count=len(self.ids),
                listed_in_supplied_file=len(self.ids & ids) if ids is not None else None,
                account_status="not_checked",
            ),
        )


def analyze(html, template=False):
    return Page(html).report(template)


def compare_pages(pc, mobile):
    def unique_canonical(p):
        v = p.meta["canonical"]
        return identity(v[0]) if len(v) == 1 and v[0] else None

    a, b = unique_canonical(pc), unique_canonical(mobile)
    left = re.sub(r"\s", "", pc.body)
    right = re.sub(r"\s", "", mobile.body)

    def shingles(s):
        return {s[i : i + 8] for i in range(len(s) - 7)}

    x, y = shingles(left), shingles(right)
    return dict(
        same_canonical=a == b if a and b else None,
        same_noindex_signal=pc.noindex == mobile.noindex,
        same_title=pc.title == mobile.title,
        same_description=pc.meta["description"] == mobile.meta["description"],
        article_entity_counts=[len(pc.schemas), len(mobile.schemas)],
        mobile_alternate_matches=any(
            identity(urljoin(pc.url, u)) == identity(mobile.url) for u in pc.meta["alternateMobile"]
        )
        if mobile.url
        else None,
        text_overlap=round(len(x & y) / len(x | y), 3) if x and y else None,
    )


def lighthouse(raw):
    if raw.get("runtimeError") or not raw.get("audits"):
        raise ValueError("Lighthouse 실행 실패 또는 형식 오류")
    audits = raw["audits"]

    def items(key):
        return (audits.get(key, {}).get("details") or {}).get("items", [])

    def loader(r):
        u = urlsplit(r.get("url", ""))
        return (
            u.hostname == "pagead2.googlesyndication.com" and u.path == "/pagead/js/adsbygoogle.js"
        )

    req = items("network-requests")
    main = [r for r in req if r.get("resourceType") == "Document"]
    if main and main[0].get("statusCode", 200) >= 400:
        raise ValueError("오류 페이지입니다")
    zero_width = sum(
        "no slot size for availablewidth=0" in x.get("description", "").lower()
        for x in items("errors-in-console")
    )
    metrics = {
        key: audits.get(key, {}).get("numericValue")
        for key in (
            "first-contentful-paint",
            "largest-contentful-paint",
            "total-blocking-time",
            "cumulative-layout-shift",
            "total-byte-weight",
        )
    }
    return dict(
        device=raw.get("configSettings", {}).get("formFactor"),
        redirected=raw.get("requestedUrl") != raw.get("finalDisplayedUrl", raw.get("finalUrl")),
        mobile_path=urlsplit(
            raw.get("finalDisplayedUrl") or raw.get("finalUrl", "")
        ).path.startswith("/m/"),
        scores={
            k: round(v["score"] * 100)
            for k, v in raw.get("categories", {}).items()
            if isinstance(v.get("score"), (int, float))
        },
        metrics=metrics,
        warning_count=len(raw.get("runWarnings", [])),
        requests=len(req),
        failed_seo=[
            r["id"]
            for r in raw.get("categories", {}).get("seo", {}).get("auditRefs", [])
            if audits.get(r["id"], {}).get("score") == 0
        ],
        font_bytes=sum(x.get("transferSize", 0) for x in req if x.get("resourceType") == "Font"),
        image_savings_bytes=sum(x.get("wastedBytes", 0) for x in items("image-delivery-insight"))
        if "image-delivery-insight" in audits
        else None,
        blocking_requests=len(items("render-blocking-insight"))
        if "render-blocking-insight" in audits
        else None,
        loader_statuses=[x.get("statusCode") for x in req if loader(x)],
        ad_zero_width_errors=zero_width if "errors-in-console" in audits else None,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="kind", required=True)
    page = sub.add_parser("page")
    page.add_argument("html", type=Path)
    page.add_argument("--url", default="")
    page.add_argument("--article", action="store_true")
    page.add_argument("--mobile", type=Path)
    page.add_argument("--mobile-url", default="")
    page.add_argument("--ads", type=Path)
    page.add_argument("--robots-header", default="")
    page.add_argument("--mobile-robots-header", default="")
    lh = sub.add_parser("lighthouse")
    lh.add_argument("reports", nargs="+", type=Path)
    a = parser.parse_args()

    def read(f):
        return f.read_text(encoding="utf-8-sig")

    if a.kind == "lighthouse":
        output = [lighthouse(json.loads(read(f))) for f in a.reports]
    else:
        ads = read(a.ads) if a.ads else None
        pc = Page(read(a.html), a.url, a.robots_header)
        output = {"primary": pc.report(ads=ads, article=a.article)}
        if a.mobile:
            mobile = Page(read(a.mobile), a.mobile_url, a.mobile_robots_header)
            output.update(
                mobile=mobile.report(ads=ads, article=a.article), pair=compare_pages(pc, mobile)
            )
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as e:
        sys.exit(f"seo.py: {type(e).__name__}: {e}")
