"""Offline checks for a post fragment or Tistory skin. Never evaluate input or fetch URLs."""

import argparse
import json
import re
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

from parse import VOID

BODY = "[##_article_rep_desc_##]"
TOKEN = re.compile(r"\[##_[A-Za-z0-9_.-]+?_##\]")
GROUP = re.compile(r"<(/?)(s_[\w.-]+)\b[^>]*>", re.I)
# Same rule as writer.mjs. Only a YouTube player inside Tistory's own video figure.
VIDEO = re.compile(
    r"https://www\.youtube(?:-nocookie)?\.com/embed/[\w-]{11}(?:\?start=\d+)?", re.ASCII
)
VIDEO_ATTRS = {"src", "width", "height", "title", "frameborder", "allowfullscreen"}
RISKY = {
    "script",
    "object",
    "embed",
    "iframe",
    "form",
    "input",
    "button",
    "style",
    "link",
    "meta",
    "base",
    "svg",
    "math",
    "template",
}


class Scan(HTMLParser):
    def __init__(self, skin):
        super().__init__(convert_charrefs=True)
        self.skin = skin
        self.bindings = []
        self.markers = []
        self.slots = []
        self.ids = Counter()
        self.anchors = []
        self.headings = []
        self.tables = []
        self.issues = []
        self.seen = Counter()
        self.alts = Counter()
        self.stack = []

    def issue(self, code, level="error", line=None):
        self.issues.append(
            dict(code=code, level=level, line=self.getpos()[0] if line is None else line)
        )

    def groups(self, html):
        # A conditional Tistory tag may appear between ordinary HTML attributes.
        # Validate it before HTMLParser, then blank it without moving line numbers.
        def mask(match):
            return re.sub(r"[^\r\n]", " ", match[0])

        source = re.sub(r"<!--.*?-->", mask, html, flags=re.S)
        stack = []
        for m in re.finditer(GROUP.pattern + "|" + TOKEN.pattern, source, flags=re.I):
            tag = m[2]
            if tag is None:
                self.markers.append(("token", m[0], tuple(stack)))
                if m[0] == BODY:
                    if not {
                        "s_article_rep",
                        "s_page_rep",
                        "s_notice_rep",
                        "s_article_protected",
                    }.intersection(stack):
                        self.issue("body_outside_article", line=source[: m.start()].count("\n") + 1)
                continue
            tag = tag.lower()
            self.markers.append(("close" if m[1] else "open", tag))
            if m[1]:
                if not stack or stack.pop() != tag:
                    self.issue("unbalanced_group", line=source[: m.start()].count("\n") + 1)
            else:
                if tag == "s_t3":
                    self.seen[tag] += 1
                stack.append(tag)
        if stack:
            self.issue("unbalanced_group")
        return GROUP.sub(mask, source)

    def tokens(self, value, where):
        for match in TOKEN.finditer(value):
            self.bindings.append((match[0], where))
            if match[0] == BODY and where == "text":
                self.slots.append(self.getpos())

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        line = self.getpos()[0]
        self.seen[tag] += 1
        parent = self.stack[-1] if self.stack else ("", None)
        video = (
            tag == "iframe"
            and parent == ("figure", "video")
            and VIDEO.fullmatch(a.get("src") or "")
            and a.keys() <= VIDEO_ATTRS
        )
        if tag not in VOID:
            self.stack.append((tag, a.get("data-ke-type")))
        if self.skin:
            for k, v in attrs:
                self.tokens(v or "", tag + "." + k)
            if tag == "html" and not (a.get("lang") or "").strip():
                self.issue("html_lang", "warning")
            if tag == "meta" and (a.get("name") or "").lower() == "viewport":
                self.seen["viewport"] += 1
                setting = (a.get("content") or "").lower()
                if not re.search(r"width\s*=\s*device-width", setting):
                    self.issue("viewport_width", "warning")
                if re.search(
                    r"user-scalable\s*=\s*(no|0)\b|maximum-scale\s*=\s*1(?:\.0+)?(?:,|\s|$)",
                    setting,
                ):
                    self.issue("zoom_restricted", "warning")
            if tag == "link" and re.search(r"(?:^|/)style\.css(?:[?#]|$)", a.get("href") or ""):
                self.seen["style_link"] += 1
        elif (tag in RISKY and not video) or tag in ("body", "html", "head") or tag.startswith("s_"):
            self.issue("not_article_markup")
        if len(a) != len(attrs):
            self.issue("duplicate_attribute")
        for k, v in attrs:
            v = v or ""
            if (
                k.startswith("on")
                or k in ("srcdoc", "srcset")
                or (k == "data-ke-type" and v == "html")
            ):
                self.issue("active_attribute", "warning" if self.skin else "error")
            if k in ("href", "src", "data-src", "xlink:href"):
                if re.match(r"(?:javascript|vbscript|data):", re.sub(r"\s", "", v), re.I):
                    self.issue("unsafe_url")
                if re.search(r"[?&](credential|signature|access_token)=", v, re.I):
                    self.issue("temporary_url")
                if v.lower().startswith("http://"):
                    self.issue("mixed_content", "warning")
            if k == "style":
                if not self.skin and re.search(r"url\s*\(|expression\s*\(|@import", v, re.I):
                    self.issue("active_style")
                self.css(v, line)
        ident = a.get("id")
        if ident and not TOKEN.search(ident):
            self.ids[ident] += 1
            if self.ids[ident] > 1:
                self.issue("duplicate_id", "warning" if self.skin else "error")
        if tag == "a":
            href = a.get("href") or ""
            if href.startswith("#") and not self.skin:
                self.anchors.append((unquote(href[1:]), line))
            if a.get("target") == "_blank" and "noopener" not in (a.get("rel") or "").split():
                self.issue("new_window_rel", "warning")
        if tag == "img":
            alt = a.get("alt")
            if alt is None:
                self.alts["missing"] += 1
                self.issue("missing_alt", "warning" if self.skin else "error")
            elif alt == "":
                self.alts["empty"] += 1
                self.issue("confirm_decorative", "warning")
            elif not alt.strip():
                self.issue("blank_alt")
            else:
                self.alts["described"] += 1
            if not (a.get("src") or a.get("data-src") or a.get("srcset")):
                self.issue("missing_src")
            if not (a.get("width") and a.get("height")):
                self.issue("image_dimensions", "warning")
        if tag == "iframe" and not a.get("title"):
            self.issue("iframe_title", "warning")
        if re.fullmatch(r"h[1-6]", tag):
            level = int(tag[1])
            if not self.skin and level == 1:
                self.issue("body_h1", "warning")
            if self.headings and level > self.headings[-1] + 1:
                self.issue("heading_jump", "warning")
            self.headings.append(level)
        if tag == "table":
            self.tables.append([line, False, False])
        if self.tables and tag in ("caption", "th"):
            self.tables[-1][1 if tag == "caption" else 2] = True

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break
        if tag == "table" and self.tables:
            line, caption, headers = self.tables.pop()
            if not caption:
                self.issue("table_caption", "warning", line)
            if not headers:
                self.issue("table_headers", "warning", line)

    def handle_data(self, data):
        if self.skin:
            self.tokens(data, self.cdata_elem or "text")

    def css(self, css, first=1):
        # Hints only. Cascading, breakpoints and computed contrast require layout.
        for pattern, code in [
            (r"(?<![-\w])(?:min-)?width\s*:\s*(?:3[2-9]\d|[4-9]\d{2}|\d{4,})px", "fixed_width"),
            (r"outline\s*:\s*(?:none|0)\b", "check_focus"),
            (r"overflow-x\s*:\s*(?:hidden|clip)\b", "clipped_overflow"),
            (r"(?:@import\b|url\(\s*['\"]?(?:https?:)?//)", "remote_css"),
        ]:
            for m in re.finditer(pattern, css, re.I):
                self.issue(code, "warning", first + css[: m.start()].count("\n"))

    def run(self, html, css="", base=None):
        self.feed(self.groups(html) if self.skin else html)
        self.close()
        if self.tables:
            self.issue("unclosed_table")
        for ident, line in self.anchors:
            if self.ids[ident] != 1:
                self.issue("broken_anchor", line=line)
        if self.skin:
            if self.seen["s_t3"] != 1:
                self.issue("s_t3_count")
            if not self.slots:
                self.issue("missing_article_body")
            if not self.seen["viewport"]:
                self.issue("missing_viewport", "warning")
            if not self.seen["style_link"]:
                self.issue("check_css_link", "warning")
            if not self.seen["title"]:
                self.issue("missing_title", "warning")
            if base is not None:
                other = Scan(True)
                other.run(base)
                if other.markers != self.markers or other.bindings != self.bindings:
                    self.issue("skin_markers_changed")
            self.css(css)
        else:
            if not html.strip():
                self.issue("empty_article")
            if "[##_" in html:
                self.issue("editor_tokens_in_new_article")
        return dict(
            ok=not any(i["level"] == "error" for i in self.issues),
            issues=self.issues,
            images=dict(self.alts),
            headings=self.headings,
            body_slots=len(self.slots),
            markers=len(self.markers),
        )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("kind", choices=["article", "skin"])
    cli.add_argument("html", type=Path)
    cli.add_argument("--css", type=Path)
    cli.add_argument("--base", type=Path, help="unchanged skin.html")
    a = cli.parse_args()
    if a.kind == "article" and (a.css or a.base):
        cli.error("skin options require skin")

    def read(path):
        return path.read_bytes().decode("utf-8")

    html = read(a.html)
    css = read(a.css) if a.css else ""
    result = Scan(a.kind == "skin").run(html, css, read(a.base) if a.base else None)
    if a.kind == "skin":
        from seo import analyze

        result["templateSignals"] = analyze(html, template=True)
    print(json.dumps(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as e:
        print(f"frontend.py: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(2)
