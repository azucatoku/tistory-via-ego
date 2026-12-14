"""Pure parsing. No browser or database access."""

import json
import re
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

TOKEN = re.compile(r"\[##_([A-Za-z]+)\|([\s\S]*?)_##\]")
BLOCK = set("p h1 h2 h3 h4 h5 h6 li blockquote pre table figure hr div td th figcaption".split())
VOID = set("img br hr input meta link source area base col embed param track wbr".split())


def clean(s):
    return re.sub(r"\s+", " ", s).strip()


class Body(HTMLParser):
    def __init__(self, url):
        super().__init__(convert_charrefs=True)
        self.url, self.stack = url, []
        self.blocks, self.links, self.media = [], [], []
        self.text, self.styles = [], []
        self.hidden = 0

    def flush(self):
        s = clean("".join(self.text))
        if s:
            tag, attrs = next(((k, a) for k, a in reversed(self.stack) if k in BLOCK), ("text", {}))
            self.blocks.append(
                dict(
                    tag=tag,
                    text=s,
                    size=attrs.get("data-ke-size"),
                    anchor=attrs.get("id"),
                    style=attrs.get("style"),
                )
            )
        self.text = []

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "template"):
            self.hidden += 1
        if self.hidden:
            return
        a = dict(attrs)
        if tag in BLOCK:
            self.flush()
        if tag not in VOID:
            self.stack.append((tag, a))
        if tag == "br":
            self.text.append("\n")
        if tag == "hr" or (a.get("id") and tag in BLOCK):
            self.blocks.append(
                dict(
                    tag=tag,
                    anchor=a.get("id"),
                    size=a.get("data-ke-size"),
                    style=a.get("data-ke-style"),
                    text="",
                )
            )
        for key in ("style", "data-ke-style", "data-ke-size", "data-ke-type"):
            if a.get(key):
                self.styles.append([tag, key, a[key]])
        if tag == "a" and a.get("href"):
            value = a["href"]
            try:
                u = urlsplit(urljoin(self.url, value))
                if u.scheme in ("http", "https"):
                    typ = (
                        "anchor"
                        if value.startswith("#")
                        else "internal"
                        if u.netloc == urlsplit(self.url).netloc
                        else "external"
                    )
                    self.links.append(dict(kind=typ, url=u.geturl()))
            except ValueError:
                pass
        if tag in ("img", "video", "audio", "iframe", "source", "embed"):
            self.media.append(
                dict(kind=tag, url=a.get("data-src") or a.get("src"), alt=a.get("alt"))
            )
        if a.get("data-ke-type") in ("file", "imagegrid", "imageslide", "opengraph", "video"):
            self.media.append(dict(kind=a["data-ke-type"], url=a.get("data-og-url"), alt=None))

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "template"):
            self.hidden = max(0, self.hidden - 1)
            return
        if self.hidden:
            return
        if tag in BLOCK:
            self.flush()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, s):
        if not self.hidden:
            self.text.append(s)


def parse(row):
    doc = Body(row["url"])

    def attachment(m):
        item = dict(kind=m[1], url=None, alt=None, token=m[0])
        # Read explicit metadata only. Preserve ambiguous and legacy tokens unchanged.
        if m[1].lower() in {"image", "imagegrid", "imageslide"}:
            raw = m[2].split("|", 3)
            if len(raw) == 4:
                try:
                    try:
                        meta = json.loads(raw[3])
                    except ValueError:
                        meta = json.loads(unescape(raw[3]))
                    if isinstance(meta, dict) and isinstance(meta.get("alt"), str):
                        item["alt"] = meta["alt"]
                    elif isinstance(meta, list) and all(isinstance(x, dict) for x in meta):
                        item["alts"] = [
                            x.get("alt") if isinstance(x.get("alt"), str) else None for x in meta
                        ]
                except (ValueError, RecursionError):
                    pass
        doc.media.append(item)
        return " "

    doc.feed(TOKEN.sub(attachment, row["html"]))
    doc.close()
    doc.flush()
    return dict(
        blocks=doc.blocks,
        links=doc.links,
        media=doc.media,
        styles=doc.styles,
        text="\n".join(x["text"] for x in doc.blocks if x["text"]),
    )
