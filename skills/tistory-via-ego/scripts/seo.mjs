/** Offline SEO, ad and Lighthouse diagnostics. Results hold no page text or publisher IDs. */
import { address, read } from './html.mjs'

const ARTICLES = new Set(['Article', 'BlogPosting', 'NewsArticle'])
const LOADER = /\(\s*adsbygoogle\s*=\s*window\.adsbygoogle\s*\|\|\s*\[\]\s*\)\s*\.push\s*\(/
const SILENT = new Set(['script', 'style', 'noscript', 'template'])
const SAMPLE = new Set(['pre', 'code', 'textarea'])
const tidy = (s) => s.replace(/\s+/g, ' ').trim()
const isLoader = (url) => {
  const { hostname, path } = address(url)
  return hostname === 'pagead2.googlesyndication.com' && path === '/pagead/js/adsbygoogle.js'
}
// Same address apart from the fragment. An empty path and "/" are one page.
const identity = (url) => {
  const { scheme, host, path, query } = address(url)
  return [scheme, host, path || '/', query].join(' ')
}
function sellers(text) {
  if (!text || /<html/i.test(text.slice(0, 1000))) return null
  const ids = text.split(/\r?\n/).flatMap((line) => {
    const row = line.split('#')[0].split(',').map((x) => x.trim())
    return row[0].toLowerCase() === 'google.com' &&
      /^pub-\d{16}$/.test(row[1]) &&
      /^(?:DIRECT|RESELLER)$/i.test(row[2])
      ? [row[1]]
      : []
  })
  return new Set(ids)
}

/** Read one page or skin. Call report() for the findings. */
export function inspect(html, { url = '', header = '' } = {}) {
  const meta = {},
    n = {},
    publishers = new Set(),
    loaders = [],
    orphans = [],
    closers = [],
    schemas = []
  const all = (k) => meta[k] ?? []
  const add = (k, v) => (meta[k] ??= []).push(v)
  const count = (k) => (n[k] = (n[k] ?? 0) + 1)
  const publisher = (value) => {
    const id = /^(?:ca-)?(pub-\d{16})$/.exec(value.trim())?.[1]
    if (id) publishers.add(id)
    else count('client')
  }
  let head = false,
    inTitle = false,
    inScript = false,
    silent = 0,
    sample = 0,
    depth = 0,
    json = null,
    title = ''
  const body = []
  read(html, {
    start(tag, attributes, line) {
      const a = Object.fromEntries(attributes.map(([k, v]) => [k, v ?? '']))
      const classes = (a.class ?? '').split(/\s+/)
      if (SAMPLE.has(tag)) sample++
      if (tag === 'head') head = true
      if (tag === 'title' && head) {
        inTitle = true
        count('title')
      }
      if (SILENT.has(tag)) silent++
      if (tag === 'div') {
        if (depth) depth++
        else if (classes.some((x) => /^(?:contents_style|blogview_content|entry-content)$/.test(x)))
          depth = 1
      }
      if (tag === 'h1') count('h1')
      if (tag === 'meta' && head) {
        const name = (a.name || a.property || '').toLowerCase()
        add(name, (a.content ?? '').trim())
        if (name === 'google-adsense-account') publisher(a.content ?? '')
      }
      if (tag === 'link') {
        const rel = (a.rel ?? '').toLowerCase().split(/\s+/)
        if (rel.includes('canonical')) {
          if (head) add('canonical', a.href ?? '')
          else count('canonicalOutside')
        }
        if (rel.includes('alternate') && a.media && a.href) add('alternate', a.href)
      }
      if (tag === 'script') {
        inScript = true
        const src = a.src ?? ''
        if ((a.type ?? '').toLowerCase().split(';')[0].trim() === 'application/ld+json') json = []
        if (isLoader(src)) {
          loaders.push({ src, line })
          if (head) count('adHead')
          if (a.async === undefined || address(src).scheme === 'http') count('adAttributes')
          const { query } = address(src)
          for (const id of new URLSearchParams(query).getAll('client')) if (id) publisher(id)
        }
        if (src && head && a.async === undefined && a.defer === undefined && a.type !== 'module')
          count('blocking')
      }
      if (tag === 'ins' && classes.includes('adsbygoogle')) count('units')
      if (a['data-ad-client']) publisher(a['data-ad-client'])
      if (tag === 'img') {
        count('images')
        if (a.alt === undefined) count('missingAlt')
        if (!a.width || !a.height) count('dimensions')
      }
    },
    text(value, line) {
      if (!silent && !sample && LOADER.test(value))
        orphans.push(line + value.slice(0, value.indexOf('adsbygoogle')).split('\n').length - 1)
      if (json) json.push(value)
      if (inTitle) title += value
      if (depth && !silent) body.push(value)
    },
    end(tag, line) {
      if (SAMPLE.has(tag)) sample = Math.max(0, sample - 1)
      if (tag === 'script') {
        if (!inScript) closers.push(line)
        inScript = false
      }
      if (tag === 'title') inTitle = false
      if (tag === 'head') head = false
      if (tag === 'div' && depth) depth--
      if (SILENT.has(tag)) silent = Math.max(0, silent - 1)
      if (tag !== 'script' || !json) return
      try {
        const queue = [JSON.parse(json.join(''))].flat()
        while (queue.length) {
          const x = queue.pop()
          if (!x || typeof x !== 'object' || Array.isArray(x)) continue
          if (Array.isArray(x['@graph'])) queue.push(...x['@graph'])
          const types = [x['@type'] ?? []].flat()
          if (types.some((t) => typeof t === 'string' && ARTICLES.has(t.split('/').pop())))
            schemas.push(x)
        }
      } catch {
        count('invalidJson')
      }
      json = null
    },
  })
  title = tidy(title)
  const content = tidy(body.join(' '))
  const noindex = /\b(?:noindex|none)\b/i.test(
    [header, ...all('robots'), ...all('googlebot')].join(' '),
  )

  function report({ template = false, article = false, ads } = {}) {
    const review = []
    const warn = (found, code) => found && review.push(code)
    for (const k of ['description', 'canonical', 'og:title', 'og:url', 'og:description', 'viewport'])
      warn(all(k).length > 1, 'duplicate_' + k)
    warn(n.title > 1, 'duplicate_title')
    warn(!title, 'missing_title')
    const canonical = all('canonical')
    const unfilled = (s) => s.includes('[##_')
    if (template) {
      warn(title && !unfilled(title), 'check_static_title')
      warn(canonical.some((x) => x && !unfilled(x)), 'check_static_canonical')
    } else {
      warn(!all('description').some(Boolean), 'missing_description')
      warn(!canonical.some(Boolean), 'check_canonical')
      warn(noindex, 'check_noindex_intent')
      warn(!all('viewport').length, 'check_viewport')
      warn(
        unfilled([title, ...canonical, ...all('description'), ...all('og:title')].join('')),
        'unresolved_tokens',
      )
      warn(n.invalidJson, 'invalid_json_ld')
      warn(article && !schemas.length, 'check_article_schema')
      warn(article && schemas.length > 1, 'check_multiple_article_entities')
      warn(article && n.h1 !== 1, 'review_main_heading')
      warn(schemas.some((x) => !x.headline || !x.datePublished), 'check_article_fields')
      warn(
        canonical.some((x) => !/^https?$/.test(address(x).scheme) || !address(x).hostname),
        'canonical_not_absolute',
      )
      const shared = all('og:url')[0]
      warn(
        shared !== undefined && canonical.length && identity(shared) !== identity(canonical[0]),
        'check_og_identity',
      )
    }
    warn(n.canonicalOutside, 'canonical_outside_head')
    warn(
      all('viewport').some((v) =>
        /user-scalable\s*=\s*(?:no|0)\b|maximum-scale\s*=\s*1(?:\.0*)?\s*(?:,|$)/i.test(v),
      ),
      'zoom_restricted',
    )
    warn(orphans.length, 'ad_code_outside_script')
    warn(closers.length, 'orphan_script_close')
    warn(loaders.length > 1, 'review_multiple_loaders')
    warn(template && loaders.length && !n.units, 'review_standalone_loader')
    warn(n.adAttributes, 'check_loader_attributes')
    warn(n.client, 'check_client_format')
    warn(publishers.size > 1, 'distinguish_platform_publishers')
    warn(n.units && !loaders.length, 'check_dynamic_loader')
    const listed = sellers(ads)
    const revenue = html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/\[##_revenue_list_(upper|lower)_##\]/g)
    return {
      mode: template ? 'template' : 'response',
      review,
      title_count: n.title ?? 0,
      title_chars: [...title].length,
      headings: n.h1 ?? 0,
      description_lengths: all('description').map((s) => [...s].length),
      canonical_count: canonical.length,
      canonical_self:
        url && canonical.length === 1 ? identity(url) === identity(canonical[0]) : null,
      mobile_alternates: all('alternate').length,
      article_entities: schemas.length,
      noindex_signal: noindex,
      content_chars: [...content].length,
      images: n.images ?? 0,
      missing_alt: n.missingAlt ?? 0,
      check_image_dimensions: n.dimensions ?? 0,
      head_blocking_candidates: n.blocking ?? 0,
      ads: {
        loaders: loaders.length,
        loader_lines: loaders.map((x) => x.line),
        code_outside_script: orphans,
        extra_script_closers: closers,
        preserve_revenue_placeholders: [...new Set([...revenue].map((m) => m[1]))].sort(),
        in_head: n.adHead ?? 0,
        identical_repeats: loaders.length - new Set(loaders.map((x) => x.src)).size,
        units: n.units ?? 0,
        publisher_count: publishers.size,
        listed_in_supplied_file: listed && [...publishers].filter((x) => listed.has(x)).length,
        account_status: 'not_checked',
      },
    }
  }
  return { url, title, content, noindex, schemas, all, report }
}

/** Compare the desktop and mobile versions of one article. */
export function comparePages(pc, mobile) {
  const canonical = (p) => {
    const found = p.all('canonical')
    return found.length === 1 && found[0] ? identity(found[0]) : null
  }
  const [a, b] = [canonical(pc), canonical(mobile)]
  const pieces = (p) => {
    const s = [...p.content.replace(/\s/g, '')]
    return new Set(s.slice(0, -7).map((_, i) => s.slice(i, i + 8).join('')))
  }
  const [x, y] = [pieces(pc), pieces(mobile)]
  const common = [...x].filter((s) => y.has(s)).length
  const full = (u) => (URL.canParse(u, pc.url || undefined) ? new URL(u, pc.url || undefined).href : u)
  return {
    same_canonical: a && b ? a === b : null,
    same_noindex_signal: pc.noindex === mobile.noindex,
    same_title: pc.title === mobile.title,
    same_description: pc.all('description').join('\n') === mobile.all('description').join('\n'),
    article_entity_counts: [pc.schemas.length, mobile.schemas.length],
    mobile_alternate_matches: mobile.url
      ? pc.all('alternate').some((u) => identity(full(u)) === identity(full(mobile.url)))
      : null,
    text_overlap:
      x.size && y.size ? Number((common / (x.size + y.size - common)).toFixed(3)) : null,
  }
}

/** Pick the figures worth discussing out of one Lighthouse JSON report. */
export function lighthouse(raw) {
  const { audits } = raw
  if (raw.runtimeError || !audits || !Object.keys(audits).length)
    throw Error('Lighthouse 실행 실패 또는 형식 오류')
  const items = (key) => audits[key]?.details?.items ?? []
  const sum = (list, key) => list.reduce((s, x) => s + (x[key] ?? 0), 0)
  const requests = items('network-requests')
  const main = requests.find((x) => x.resourceType === 'Document')
  if ((main?.statusCode ?? 200) >= 400) throw Error('오류 페이지를 잰 보고서입니다')
  const shown = raw.finalDisplayedUrl ?? raw.finalUrl ?? ''
  return {
    device: raw.configSettings?.formFactor ?? null,
    redirected: raw.requestedUrl !== shown,
    mobile_path: address(shown).path.startsWith('/m/'),
    scores: Object.fromEntries(
      Object.entries(raw.categories ?? {}).flatMap(([k, v]) =>
        typeof v.score === 'number' ? [[k, Math.round(v.score * 100)]] : [],
      ),
    ),
    metrics: Object.fromEntries(
      [
        'first-contentful-paint',
        'largest-contentful-paint',
        'total-blocking-time',
        'cumulative-layout-shift',
        'total-byte-weight',
      ].map((k) => [k, audits[k]?.numericValue ?? null]),
    ),
    warning_count: raw.runWarnings?.length ?? 0,
    requests: requests.length,
    failed_seo: (raw.categories?.seo?.auditRefs ?? [])
      .map((x) => x.id)
      .filter((id) => audits[id]?.score === 0),
    font_bytes: sum(requests.filter((x) => x.resourceType === 'Font'), 'transferSize'),
    image_savings_bytes: audits['image-delivery-insight']
      ? sum(items('image-delivery-insight'), 'wastedBytes')
      : null,
    blocking_requests: audits['render-blocking-insight']
      ? items('render-blocking-insight').length
      : null,
    loader_statuses: requests.filter((x) => isLoader(x.url ?? '')).map((x) => x.statusCode ?? null),
    ad_zero_width_errors: audits['errors-in-console']
      ? items('errors-in-console').filter((x) =>
          /no slot size for availablewidth=0/i.test(x.description ?? ''),
        ).length
      : null,
  }
}
