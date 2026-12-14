/** A local SQLite archive of collected posts. It reads JSONL files and never opens a browser. */
import { open, readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { hash, requireThat as check } from './common.mjs'
import { decode, read, VOID } from './html.mjs'

const BLOCKS = new Set(
  'p h1 h2 h3 h4 h5 h6 li blockquote pre table figure hr div td th figcaption'.split(' '),
)
const HIDDEN = new Set(['script', 'style', 'noscript', 'template'])
const MEDIA = new Set(['img', 'video', 'audio', 'iframe', 'source', 'embed'])
const ATTACHED = new Set(['file', 'imagegrid', 'imageslide', 'opengraph', 'video'])
const TABLES = ['tags', 'blocks', 'links', 'media', 'styles']
const KINDS = 'categories comments templates statistics referrers drafts posts'.split(' ')
const FILTERS = 'site source category tag id query since before limit history'.split(' ')

const SPACE = /(?:[^\S\ufeff]|[\x1c-\x1f\x85])+/g
const clean = (s) => s.replace(SPACE, ' ').replace(/^ | $/g, '')
const size = (s) => [...s].length
// One stable spelling for comparing records. Archives from earlier versions use the same one.
export function dump(o) {
  if (Array.isArray(o)) return '[' + o.map(dump).join(', ') + ']'
  if (o && typeof o === 'object')
    return (
      '{' +
      Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ': ' + dump(o[k]))
        .join(', ') +
      '}'
    )
  return JSON.stringify(o ?? null)
}

/** Split post HTML into blocks, links, media and styles. */
export function parse({ html, url }) {
  const base = new URL(url)
  const blocks = [],
    links = [],
    media = [],
    styles = [],
    stack = []
  let words = [],
    hidden = 0
  const flush = () => {
    const text = clean(words.join(''))
    words = []
    if (!text) return
    const [tag, a] = stack.findLast(([tag]) => BLOCKS.has(tag)) ?? ['text', {}]
    blocks.push({
      tag,
      text,
      size: a['data-ke-size'] ?? null,
      anchor: a.id ?? null,
      style: a.style ?? null,
    })
  }
  // Read explicit metadata only. Keep ambiguous and older tokens as they are.
  const source = html.replace(/\[##_([A-Za-z]+)\|([\s\S]*?)_##\]/g, (token, kind, body) => {
    const item = { kind, url: null, alt: null, token }
    const raw = /^(?:[^|]*\|){3}([\s\S]*)$/.exec(body)?.[1]
    if (/^image(?:grid|slide)?$/i.test(kind) && raw !== undefined) {
      const meta = [raw, decode(raw)].reduce((found, text) => {
        if (found !== undefined) return found
        try {
          return JSON.parse(text)
        } catch {
          return undefined
        }
      }, undefined)
      const alt = (x) => (typeof x.alt === 'string' ? x.alt : null)
      const plain = (x) => x && typeof x === 'object' && !Array.isArray(x)
      if (plain(meta)) item.alt = alt(meta)
      else if (Array.isArray(meta) && meta.every(plain)) item.alts = meta.map(alt)
    }
    media.push(item)
    return ' '
  })
  read(source, {
    start(tag, attributes) {
      if (HIDDEN.has(tag)) hidden++
      if (hidden) return
      const a = Object.fromEntries(attributes)
      if (BLOCKS.has(tag)) flush()
      if (!VOID.has(tag)) stack.push([tag, a])
      if (tag === 'br') words.push('\n')
      if (tag === 'hr' || (a.id && BLOCKS.has(tag)))
        blocks.push({
          tag,
          text: '',
          size: a['data-ke-size'] ?? null,
          anchor: a.id ?? null,
          style: a['data-ke-style'] ?? null,
        })
      for (const key of ['style', 'data-ke-style', 'data-ke-size', 'data-ke-type'])
        if (a[key]) styles.push([tag, key, a[key]])
      if (tag === 'a' && a.href && URL.canParse(a.href, base)) {
        const to = new URL(a.href, base)
        if (/^https?:$/.test(to.protocol))
          links.push({
            kind: a.href.startsWith('#') ? 'anchor' : to.host === base.host ? 'internal' : 'external',
            url: to.href,
          })
      }
      if (MEDIA.has(tag))
        media.push({ kind: tag, url: a['data-src'] || a.src || null, alt: a.alt ?? null })
      if (ATTACHED.has(a['data-ke-type']))
        media.push({ kind: a['data-ke-type'], url: a['data-og-url'] ?? null, alt: null })
    },
    end(tag) {
      if (HIDDEN.has(tag)) return void (hidden = Math.max(0, hidden - 1))
      if (hidden) return
      if (BLOCKS.has(tag)) flush()
      const at = stack.findLastIndex(([x]) => x === tag)
      if (at !== -1) stack.length = at
    },
    text(value) {
      if (!hidden) words.push(value)
    },
  })
  flush()
  const text = blocks.flatMap((x) => (x.text ? [x.text] : [])).join('\n')
  return { blocks, links, media, styles, text }
}

async function connect(file, readOnly) {
  const { DatabaseSync } = await import('node:sqlite')
  if (readOnly)
    check(
      await stat(file).then(
        (x) => x.isFile(),
        () => false,
      ),
      'DB 파일이 없습니다. 먼저 import를 실행하세요: ' + file,
    )
  const db = new DatabaseSync(file, { readOnly })
  db.function('instant', { deterministic: true }, (text) => instant(text))
  return db
}
function prepare(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blogs(site TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS collection_runs(run INTEGER PRIMARY KEY, file TEXT,
      time TEXT DEFAULT CURRENT_TIMESTAMP, records INTEGER);
    CREATE TABLE IF NOT EXISTS versions(v INTEGER PRIMARY KEY, site TEXT, id TEXT, source TEXT,
      captured TEXT, title TEXT, category TEXT, published TEXT, modified TEXT, url TEXT, html TEXT,
      text TEXT, hash TEXT, run INTEGER, UNIQUE(site, id, source, captured));
    CREATE INDEX IF NOT EXISTS history ON versions(site, id, source, captured);
    CREATE VIEW IF NOT EXISTS posts AS SELECT * FROM versions x WHERE v = (
      SELECT v FROM versions y WHERE y.site = x.site AND y.id = x.id AND y.source = x.source
      ORDER BY captured DESC LIMIT 1);
    CREATE TABLE IF NOT EXISTS snapshots(site TEXT, kind TEXT, captured TEXT, run INTEGER,
      data TEXT, PRIMARY KEY(site, kind, captured, data));
    CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(title, text, tokenize='trigram');
  `)
  for (const k of TABLES)
    db.exec(
      `CREATE TABLE IF NOT EXISTS ${k}(v INTEGER, seq INTEGER, data TEXT, PRIMARY KEY(v, seq))`,
    )
  for (const k of KINDS)
    db.exec(`CREATE VIEW IF NOT EXISTS ${k === 'posts' ? 'inventory' : k} AS
      SELECT site, captured, run, j.value AS data
      FROM snapshots, json_each(snapshots.data, '$.rows') j WHERE kind = '${k}'`)
}

function utc(text) {
  const t = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d{1,6})\d*)?(?:Z|\+00:00)$/.exec(text)
  check(t && !Number.isNaN(Date.parse(t[1] + 'T' + t[2] + 'Z')), 'captured는 UTC 시각이어야 합니다')
  return t[1] + 'T' + t[2] + '.' + (t[3] ?? '').padEnd(6, '0') + 'Z'
}
function record(line) {
  const r = JSON.parse(line)
  const need = (...keys) => {
    const missing = keys.filter((k) => r[k] === undefined || r[k] === null)
    check(!missing.length, '빠진 항목: ' + missing.join(', '))
  }
  need('site', 'kind', 'captured')
  const u = URL.canParse(r.site) && new URL(r.site)
  check(
    u &&
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      u.pathname === '/' &&
      !u.search &&
      !u.hash,
    'site는 HTTPS 블로그 주소여야 합니다',
  )
  r.captured = utc(r.captured)
  if (r.kind !== 'post') {
    check(KINDS.includes(r.kind) && Array.isArray(r.rows), '알 수 없는 kind 또는 rows')
    return r
  }
  need('id', 'source', 'title', 'url', 'html')
  r.id = String(r.id)
  r.tags ??= []
  check(
    ['editor', 'public', 'rendered'].includes(r.source) && /^\d+$/.test(r.id) && r.html.trim(),
    'id, source 또는 html 확인',
  )
  check(Array.isArray(r.tags), 'tags는 배열이어야 합니다')
  return r
}

/** Add JSONL files. One bad record leaves the archive as it was before that file. */
export async function importPosts({ db: file, files }) {
  check(Array.isArray(files) && files.length, 'files에 JSONL 파일을 적으세요')
  // Read first, so a wrong path does not leave an empty archive behind.
  const sources = []
  for (const path of files) sources.push([path, await readFile(path, 'utf8')])
  const db = await connect(file, false)
  try {
    prepare(db)
    const result = []
    for (const [path, text] of sources) {
      db.exec('BEGIN')
      try {
        result.push({ file: basename(path), ...ingest(db, path, text) })
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    }
    return { imported: result }
  } finally {
    db.close()
  }
}
function ingest(db, path, text) {
  const run = db
    .prepare('INSERT INTO collection_runs(file) VALUES(?)')
    .run(basename(path)).lastInsertRowid
  const previous = db.prepare(
    'SELECT hash FROM versions WHERE site=? AND id=? AND source=? AND captured<=? ORDER BY captured DESC LIMIT 1',
  )
  const version = db.prepare(
    'INSERT INTO versions VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  )
  const index = db.prepare('INSERT INTO search_index(rowid,title,text) VALUES(?,?,?)')
  const snapshot = db.prepare('INSERT OR IGNORE INTO snapshots VALUES(?,?,?,?,?)')
  const blog = db.prepare('INSERT OR IGNORE INTO blogs VALUES(?)')
  const parts = Object.fromEntries(
    TABLES.map((k) => [k, db.prepare(`INSERT INTO ${k} VALUES(?,?,?)`)]),
  )
  let records = 0,
    added = 0
  const lines = text.replace(/^\ufeff/, '').split('\n')
  for (const [n, line] of lines.entries()) {
    if (!line.trim()) continue
    let r
    try {
      r = record(line)
    } catch (e) {
      throw Error(basename(path) + ' ' + (n + 1) + '번째 줄: ' + e.message)
    }
    blog.run(r.site)
    records++
    if (r.kind !== 'post') {
      // Keep the record as collected, including its own time format.
      const { captured } = r
      const data = dump(JSON.parse(line))
      added += Number(snapshot.run(r.site, r.kind, captured, run, data).changes)
      continue
    }
    const { site, id, source, title, url, html, tags } = r
    const [category, published, modified] = ['category', 'published', 'modified'].map(
      (k) => r[k] ?? null,
    )
    const digest = hash(
      dump({ site, id, source, title, url, category, published, modified, html, tags }),
    )
    if (previous.get(site, id, source, r.captured)?.hash === digest) continue
    const d = parse(r)
    const v = version.run(
      ...[site, id, source, r.captured, title, category, published, modified],
      ...[url, html, d.text, digest, run],
    ).lastInsertRowid
    index.run(v, title, d.text)
    for (const k of TABLES)
      (k === 'tags' ? tags : d[k]).forEach((x, i) => parts[k].run(v, i, dump(x)))
    added++
  }
  db.prepare('UPDATE collection_runs SET records=? WHERE run=?').run(records, run)
  return { records, added }
}

// Compare instants. Tistory publishes in Korean time while captures are stored in UTC.
// A publication time without an offset was written by hand and means Korean time.
export function instant(text) {
  const t = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:?\d\d)?)?$/i.exec(
    (text ?? '').trim(),
  )
  const ms = t ? Date.parse(t[1] + 'T' + (t[2] ?? '00:00') + (t[3] ?? '+09:00')) : NaN
  return Number.isNaN(ms) ? null : ms / 1000
}
const WHEN = 'COALESCE(instant(published), instant(captured))'
function where(f) {
  for (const k of Object.keys(f))
    check(FILTERS.includes(k), '모르는 조건: ' + k + '. 쓸 수 있는 조건: ' + FILTERS.join(', '))
  const tests = [],
    values = []
  const add = (sql, ...x) => {
    tests.push(sql)
    values.push(...x)
  }
  for (const k of ['site', 'source', 'category', 'id']) if (f[k]) add(k + ' = ?', String(f[k]))
  for (const [k, op] of [
    ['since', '>='],
    ['before', '<'],
  ])
    if (f[k]) {
      const day = /^\d{4}-\d\d-\d\d$/.test(f[k]) ? instant(f[k]) : null
      check(day !== null, k + '는 2026-01-31처럼 쓰세요')
      add(`${WHEN} ${op} ?`, day)
    }
  if (f.tag) add('EXISTS(SELECT 1 FROM tags WHERE tags.v = p.v AND data = ?)', dump(f.tag))
  if (f.query && size(f.query) >= 3)
    add(
      'v IN (SELECT rowid FROM search_index WHERE search_index MATCH ?)',
      '"' + f.query.replaceAll('"', '""') + '"',
    )
  else if (f.query) add('(instr(title, ?) OR instr(text, ?))', f.query, f.query)
  check(f.limit === undefined || (Number.isInteger(f.limit) && f.limit > 0), 'limit는 양의 정수')
  return {
    from: (f.history ? 'versions' : 'posts') + ' p' + (tests.length ? ' WHERE ' + tests.join(' AND ') : ''),
    values,
  }
}
function* select(db, filters) {
  const { from, values } = where(filters)
  const parts = TABLES.map((k) => [k, db.prepare(`SELECT data FROM ${k} WHERE v=? ORDER BY seq`)])
  const rows = db.prepare(
    `SELECT * FROM ${from} ORDER BY ${WHEN} DESC, captured DESC LIMIT ?`,
  )
  for (const row of rows.iterate(...values, filters.limit ?? -1)) {
    const r = { ...row }
    for (const [k, q] of parts) r[k] = q.all(r.v).map((x) => JSON.parse(x.data))
    yield { ...r, kind: 'post' }
  }
}
async function reading(file, work) {
  const db = await connect(file, true)
  try {
    return await work(db)
  } finally {
    db.close()
  }
}

/** Newest posts first, twenty unless limit says otherwise. */
export const find = ({ db: file, ...filters }) =>
  reading(file, (db) => {
    const { from, values } = where(filters)
    const { total } = db.prepare(`SELECT count(*) AS total FROM ${from}`).get(...values)
    const posts = db
      .prepare(
        `SELECT id, title, category, published, source, site, captured FROM ${from}
         ORDER BY ${WHEN} DESC, captured DESC LIMIT ?`,
      )
      .all(...values, filters.limit ?? 20)
      .map((x) => ({ ...x }))
    return { total, posts }
  })

/** How the posts are written: sentence length, endings, styles and structure. */
export const profile = ({ db: file, samples: wanted = false, ...filters }) =>
  reading(file, (db) => {
    check(filters.site && filters.source, 'profile에는 site와 source가 필요합니다')
    const lengths = [],
      used = [],
      samples = []
    const tally = () => new Map()
    const endings = tally(),
      styles = tally(),
      structures = tally()
    const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)
    const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n)
    for (const r of select(db, filters)) {
      used.push([r.id, r.source, r.hash.slice(0, 12)])
      for (const x of r.styles)
        if (!/url\s*\(|https?:\/\/|credential=|signature=/i.test(x[2])) count(styles, dump(x))
      const shape = r.blocks.flatMap((x) => (x.text ? [x.tag] : [])).join(' > ')
      count(structures, shape.slice(0, 360))
      const paragraphs = r.blocks.flatMap((x) =>
        x.tag === 'p' && size(x.text) > 24 ? [x.text] : [],
      )
      if (wanted && paragraphs.length && samples.length < 6) {
        const longest = paragraphs.reduce((a, b) => (size(b) > size(a) ? b : a))
        const cut = (s, ...at) => [...s].slice(...at).join('')
        samples.push([
          r.id,
          cut(paragraphs[0], 0, 180),
          cut(longest, 0, 240),
          cut(paragraphs.at(-1), -160),
        ])
      }
      for (const sentence of paragraphs.flatMap((s) => s.split(/(?<=[.!?])\s+/))) {
        lengths.push(size(sentence))
        const end =
          /(?:습니다|입니다|합니다|합니다만|됩니다|네요|어요|아요|죠|세요|니다|요|다)(?=[.!?]*$)/.exec(
            sentence,
          )
        if (end) count(endings, end[0])
      }
    }
    lengths.sort((a, b) => a - b)
    const mid = lengths.length / 2
    return {
      used,
      median_sentence_chars: lengths.length
        ? (lengths[Math.ceil(mid) - 1] + lengths[Math.floor(mid)]) / 2
        : null,
      endings: top(endings, 20),
      styles: top(styles, 30).map(([x, n]) => [JSON.parse(x), n]),
      structures: top(structures, 5),
      samples,
    }
  })

/** Write to a new file. An existing one is never replaced. */
export const exportPosts = ({ db: file, output, kind = 'post', ...filters }) =>
  reading(file, async (db) => {
    const type = extname(String(output)).toLowerCase()
    check(['.jsonl', '.json', '.csv'].includes(type), 'output은 .jsonl, .json, .csv 중 하나로 쓰세요')
    check(kind === 'post' || KINDS.includes(kind), 'kind 확인: post, ' + KINDS.join(', '))
    let rows
    if (kind === 'post') {
      where(filters)
      rows = select(db, filters)
    } else {
      check(
        Object.keys(filters).every((k) => k === 'site'),
        '목록을 내보낼 때는 site 조건만 쓸 수 있습니다',
      )
      rows = db
        .prepare(
          'SELECT data FROM snapshots WHERE kind = ? AND (? IS NULL OR site = ?) ORDER BY captured',
        )
        .all(kind, filters.site ?? null, filters.site ?? null)
        .map((x) => JSON.parse(x.data))
      if (type === '.csv')
        rows = rows.flatMap((x) =>
          x.rows.map((row) => ({
            kind: x.kind,
            site: x.site,
            captured: x.captured,
            data: dump(row),
          })),
        )
    }
    const out = await open(output, 'wx').catch((e) => {
      throw e.code === 'EEXIST' ? Error('이미 있는 파일입니다. 다른 이름을 쓰세요: ' + output) : e
    })
    let count = 0
    try {
      if (type === '.csv') await out.write('\ufeff')
      if (type === '.json') await out.write('[')
      for (const r of rows) {
        if (type === '.csv') {
          if (!count) await out.write(csv(Object.keys(r)))
          await out.write(csv(Object.values(r)))
        } else if (type === '.json') await out.write((count ? ', ' : '') + dump(r))
        else await out.write(dump(r) + '\n')
        count++
      }
      if (type === '.json') await out.write(']')
    } finally {
      await out.close()
    }
    return { file: output, count }
  })
// A leading apostrophe keeps a spreadsheet from running a cell as a formula.
const csv = (values) =>
  values
    .map((v) => (v && typeof v === 'object' ? dump(v) : String(v ?? '')))
    .map((v, i) => (typeof values[i] === 'string' && /^\s*[=+\-@]/.test(v) ? "'" + v : v))
    .map((v) => (/[",\r\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v))
    .join(',') + '\r\n'
