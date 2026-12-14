"""Offline SQLite store. One JSON object per line, always UTF-8."""

import argparse
import csv
import hashlib
import json
import re
import sqlite3
import sys
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from statistics import median
from urllib.parse import urlsplit

from parse import parse


def dump(o):
    return json.dumps(o, ensure_ascii=False, sort_keys=True)


def init(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS blogs(site TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS collection_runs(run INTEGER PRIMARY KEY, file TEXT, time TEXT DEFAULT CURRENT_TIMESTAMP, records INTEGER);
    CREATE TABLE IF NOT EXISTS versions(v INTEGER PRIMARY KEY,site TEXT, id TEXT, source TEXT, captured TEXT,
      title TEXT,category TEXT,published TEXT,modified TEXT,url TEXT,html TEXT,text TEXT,hash TEXT,run INTEGER,
      UNIQUE(site,id,source,captured));
    CREATE INDEX IF NOT EXISTS history ON versions(site,id,source,captured);
    CREATE VIEW IF NOT EXISTS posts AS SELECT * FROM versions x WHERE v=(
      SELECT v FROM versions y WHERE y.site=x.site AND y.id=x.id AND y.source=x.source ORDER BY captured DESC LIMIT 1);
    CREATE TABLE IF NOT EXISTS snapshots(site TEXT,kind TEXT,captured TEXT,run INTEGER,data TEXT,PRIMARY KEY(site,kind,captured,data));
    CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(title,text,tokenize='trigram');
    """)
    for k in ("blocks", "tags", "links", "media", "styles"):
        db.execute(
            f"CREATE TABLE IF NOT EXISTS {k}(v INTEGER,seq INTEGER,data TEXT,PRIMARY KEY(v,seq))"
        )
    for k in ("categories", "comments", "templates", "statistics", "referrers", "drafts", "posts"):
        view = "inventory" if k == "posts" else k
        db.execute(f"""CREATE VIEW IF NOT EXISTS {view} AS SELECT site,captured,run,j.value AS data
                     FROM snapshots,json_each(snapshots.data,'$.rows') j WHERE kind='{k}'""")


def ingest(db, path):
    count = added = 0
    with db, open(path, encoding="utf-8-sig") as f:
        run = db.execute(
            "INSERT INTO collection_runs(file) VALUES(?)", (Path(path).name,)
        ).lastrowid
        for line in f:
            if not line.strip():
                continue
            r = json.loads(line)
            site, kind, t = r["site"], r["kind"], r["captured"]
            base = urlsplit(site)
            if (
                base.scheme != "https"
                or not base.hostname
                or base.username is not None
                or base.password is not None
                or base.path not in ("", "/")
                or base.query
                or base.fragment
            ):
                raise ValueError("expected HTTPS blog origin without credentials")
            if not t.endswith(("Z", "+00:00")):
                raise ValueError("UTC timestamp required")
            t = (
                datetime.fromisoformat(t.replace("Z", "+00:00"))
                .isoformat(timespec="microseconds")
                .replace("+00:00", "Z")
            )
            db.execute("INSERT OR IGNORE INTO blogs VALUES(?)", (site,))
            count += 1
            if kind != "post":
                if kind not in (
                    "categories",
                    "comments",
                    "templates",
                    "statistics",
                    "referrers",
                    "drafts",
                    "posts",
                ) or not isinstance(r["rows"], list):
                    raise ValueError("unknown snapshot")
                added += db.execute(
                    "INSERT OR IGNORE INTO snapshots VALUES(?,?,?,?,?)",
                    (site, kind, t, run, dump(r)),
                ).rowcount
                continue
            key = (site, str(r["id"]), r["source"])
            if (
                key[2] not in ("editor", "public", "rendered")
                or not key[1].isdigit()
                or not r["html"].strip()
            ):
                raise ValueError("invalid post")
            payload = {
                k: r.get(k) for k in ("title", "url", "category", "published", "modified", "html")
            }
            payload.update(site=site, id=key[1], source=key[2], tags=r.get("tags", []))
            if not isinstance(payload["tags"], list):
                raise ValueError("tags must be a list")
            fp = hashlib.sha256(dump(payload).encode()).hexdigest()
            last = db.execute(
                "SELECT hash FROM versions WHERE site=? AND id=? AND source=? AND captured<=? ORDER BY captured DESC LIMIT 1",
                (*key, t),
            ).fetchone()
            if last and last[0] == fp:
                continue
            d = parse(r)
            v = db.execute(
                "INSERT INTO versions VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    *key,
                    t,
                    r["title"],
                    r.get("category"),
                    r.get("published"),
                    r.get("modified"),
                    r["url"],
                    r["html"],
                    d["text"],
                    fp,
                    run,
                ),
            ).lastrowid
            db.execute(
                "INSERT INTO search_index(rowid,title,text) VALUES(?,?,?)",
                (v, r["title"], d["text"]),
            )
            for table, values in {**d, "tags": r.get("tags", [])}.items():
                if table == "text":
                    continue
                db.executemany(
                    f"INSERT INTO {table} VALUES(?,?,?)",
                    ((v, i, dump(x)) for i, x in enumerate(values)),
                )
            added += 1
        db.execute("UPDATE collection_runs SET records=? WHERE run=?", (count, run))
    return dict(records=count, added=added)


# Compare instants. Tistory publishes in KST while captures are stored in UTC.
WHEN = "COALESCE(instant(published),instant(captured))"
KST = timezone(timedelta(hours=9))


def instant(text):
    # A publication time without an offset was written by hand and means Korean time.
    try:
        t = datetime.fromisoformat((text or "").strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return (t if t.tzinfo else t.replace(tzinfo=KST)).timestamp()


def kst_midnight(day):
    try:
        return instant(date.fromisoformat(day).isoformat())
    except ValueError:
        raise ValueError(f"dates must be YYYY-MM-DD: {day}") from None


def select(db, a):
    conditions = []
    args = []
    for col in ("site", "source", "category", "id"):
        val = getattr(a, col, None)
        if val:
            conditions.append(col + "=?")
            args.append(val)
    for op, val in [(">=", a.since), ("<", a.before)]:
        if val:
            conditions.append(f"{WHEN} {op} ?")
            args.append(kst_midnight(val))
    if a.tag:
        conditions.append("EXISTS(SELECT 1 FROM tags WHERE tags.v=p.v AND data=?)")
        args.append(dump(a.tag))
    if a.query:
        if len(a.query) >= 3:
            conditions.append("v IN (SELECT rowid FROM search_index WHERE search_index MATCH ?)")
            args.append('"' + a.query.replace('"', '""') + '"')
        else:
            conditions.append("(instr(title,?) OR instr(text,?))")
            args.extend([a.query] * 2)
    table = "versions" if a.history else "posts"
    where = " WHERE " + " AND ".join(conditions) if conditions else ""
    sql = (
        f"SELECT * FROM {table} p"
        + where
        + f" ORDER BY {WHEN} DESC,captured DESC"
    )
    if a.limit:
        if a.limit < 1:
            raise ValueError("limit")
        sql += " LIMIT ?"
        args.append(a.limit)
    for row in db.execute(sql, args):
        r = dict(row)
        if a.cmd == "find":
            yield r
            continue
        for k in ("tags", "blocks", "links", "media", "styles"):
            r[k] = [
                json.loads(x[0])
                for x in db.execute(f"SELECT data FROM {k} WHERE v=? ORDER BY seq", (r["v"],))
            ]
        r["kind"] = "post"
        yield r


def profile(records, include_samples=False):
    sizes = []
    endings = Counter()
    styles = Counter()
    shape = Counter()
    samples = []
    used = []
    for r in records:
        used.append([r["id"], r["source"], r["hash"][:12]])
        styles.update(
            tuple(x)
            for x in r["styles"]
            if not re.search(r"url\s*\(|https?://|credential=|signature=", x[2], re.I)
        )
        shape.update([" > ".join(x["tag"] for x in r["blocks"] if x["text"])[:360]])
        paras = [x["text"] for x in r["blocks"] if x["tag"] == "p" and len(x["text"]) > 24]
        if include_samples and paras and len(samples) < 6:
            samples.append([r["id"], paras[0][:180], max(paras, key=len)[:240], paras[-1][-160:]])
        for s in paras:
            for sentence in re.split(r"(?<=[.!?])\s+", s):
                sizes.append(len(sentence))
                m = re.search(
                    r"(?:습니다|입니다|합니다|합니다만|됩니다|네요|어요|아요|죠|세요|니다|요|다)(?=[.!?]*$)",
                    sentence,
                )
                if m:
                    endings[m[0]] += 1
    return dict(
        used=used,
        median_sentence_chars=median(sizes) if sizes else None,
        endings=endings.most_common(20),
        styles=styles.most_common(30),
        structures=shape.most_common(5),
        samples=samples[:6],
    )


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("db")
    sub = cli.add_subparsers(dest="cmd", required=True)
    sub.add_parser("import").add_argument("files", nargs="+")
    for cmd in ("find", "profile", "export"):
        p = sub.add_parser(cmd)
        for k in "site category tag query id since before".split():
            p.add_argument("--" + k)
        p.add_argument("--source", choices=["public", "editor", "rendered"])
        p.add_argument("--limit", type=int)
        p.add_argument("--history", action="store_true")
        if cmd == "profile":
            p.add_argument(
                "--samples", action="store_true", help="include private excerpts for local review"
            )
        if cmd == "export":
            p.add_argument("output")
            p.add_argument(
                "--kind",
                choices="post posts comments templates drafts statistics referrers categories".split(),
                default="post",
            )
    a = cli.parse_args()
    if a.cmd == "import":
        db = sqlite3.connect(a.db)
        init(db)
        for path in a.files:
            print(dump(ingest(db, path)))
        return
    if not Path(a.db).is_file():
        raise FileNotFoundError(f"no database at {a.db}. Run import first")
    db = sqlite3.connect(Path(a.db).resolve().as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    db.create_function("instant", 1, instant, deterministic=True)
    rows = select(db, a)
    if a.cmd == "profile":
        if not a.site or not a.source:
            cli.error("profile requires --site and --source")
        print(dump(profile(rows, a.samples)))
    elif a.cmd == "find":
        for r in rows:
            print(
                dump(
                    {
                        k: r[k]
                        for k in (
                            "site",
                            "id",
                            "title",
                            "source",
                            "category",
                            "published",
                            "v",
                            "captured",
                        )
                    }
                )
            )
    else:
        if a.kind != "post":
            if any(
                (a.category, a.tag, a.id, a.source, a.since, a.before, a.limit, a.history, a.query)
            ):
                cli.error("snapshot exports support --site only")
            rows = (
                json.loads(x[0])
                for x in db.execute(
                    "SELECT data FROM snapshots WHERE kind=? AND (? IS NULL OR site=?) ORDER BY captured",
                    (a.kind, a.site, a.site),
                )
            )
        ext = Path(a.output).suffix.lower()
        if ext not in (".csv", ".json", ".jsonl"):
            cli.error("use .csv .json .jsonl")
        with open(
            a.output, "x", encoding="utf-8-sig" if ext == ".csv" else "utf-8", newline=""
        ) as f:
            if ext == ".json":
                json.dump(list(rows), f, ensure_ascii=False)
            elif ext == ".jsonl":
                for r in rows:
                    f.write(dump(r) + "\n")
            else:
                w = csv.writer(f)
                if a.kind != "post":
                    rows = (
                        {
                            "kind": x["kind"],
                            "site": x["site"],
                            "captured": x["captured"],
                            "data": dump(row),
                        }
                        for x in rows
                        for row in x["rows"]
                    )
                for i, r in enumerate(rows):
                    if not i:
                        w.writerow(r.keys())
                    w.writerow(
                        [
                            dump(v)
                            if isinstance(v, list)
                            else "'" + v
                            if isinstance(v, str) and v.lstrip().startswith(("=", "+", "-", "@"))
                            else v
                            for v in r.values()
                        ]
                    )


if __name__ == "__main__":
    try:
        main()
    except KeyError as e:
        sys.exit(f"store.py: missing field {e}")
    except (OSError, ValueError, sqlite3.Error) as e:
        sys.exit(f"store.py: {type(e).__name__}: {e}")
