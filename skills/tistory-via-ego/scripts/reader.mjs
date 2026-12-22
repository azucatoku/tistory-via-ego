import { visit, route, origin, natural, requireThat, changeMode, metadata, cm } from './common.mjs'
import { keepEmphasis } from './draft.mjs'
import { appendFile, readFile, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
const paths = {
  posts: 'posts',
  comments: 'comments',
  templates: 'templates',
  categories: 'category',
  statistics: 'statistics/blog',
  referrers: 'statistics/referrer',
}
export async function list(p, site, kind = 'posts', { page = 1, query = '', category } = {}) {
  requireThat(Object.hasOwn(paths, kind), '지원하지 않는 목록')
  const path = '/manage/' + paths[kind],
    args = {}
  if (['posts', 'comments', 'templates'].includes(kind)) args.page = natural(page)
  if (query || category) requireThat(kind === 'posts', '글 검색에만 조건을 사용하세요')
  if (query) Object.assign(args, { searchKeyword: query, searchType: 'title' })
  if (category) args.category = natural(category)
  await visit(p, site, path, args)
  await route(p, site, path)
  await p.waitForFunction(
    (k) => {
      const el = document.querySelector('#mArticle')
      const sel = {
        categories: '.list_order .wrap_name',
        statistics: '.count_visitor dd',
        referrers: '.list_rank li',
      }
      return (
        el &&
        !el.innerText.includes('로딩중') &&
        (!!el.querySelector(sel[k] || '.post_cont') || /없습니다|없어요|없음/.test(el.innerText))
      )
    },
    kind,
    { timeout: 9000 },
  )
  const result = await p.evaluate((k) => {
    const root = document.querySelector('#mArticle'),
      all = (s, x = root) => [...x.querySelectorAll(s)]
    const txt = (s, x = root) => x.querySelector(s)?.textContent.trim() || null
    let rows
    if (k === 'categories')
      rows = all('.list_order .wrap_name').map((x) => ({
        name: txt('.txt_name', x),
        count: txt('.txt_count', x),
        parent: txt(
          ':scope > .item_order .wrap_name .txt_name',
          x.closest('.list_sub')?.parentElement || document.createElement('div'),
        ),
      }))
    else if (k === 'statistics' || k === 'referrers')
      rows = all(k === 'statistics' ? '.count_visitor' : '.list_rank li').map((x) => ({
        label: txt('dt,.txt_g', x),
        value: txt('dd,.num_g', x),
        asOf: txt('.info_rate_date'),
      }))
    else
      rows = all('.post_cont').map((x) => {
        const li = x.closest('li'),
          a = x.querySelector('.link_cont'),
          id = li.querySelector('input[type=checkbox]')?.id.replace(/\D/g, '')
        const info = all('.txt_info', x).map((y) => y.textContent.trim())
        if (k === 'comments')
          return {
            id,
            postUrl: a?.href,
            comment: a?.textContent.trim(),
            postTitle: txt('.txt_info.fst', x),
            date: info.find((v) => /\d{4}[-.]/.test(v)),
          }
        return {
          id,
          title: a?.textContent.trim(),
          url: a?.href,
          category: txt('.txt_cate', x),
          categoryId: x.querySelector('a[href*="category="]')?.href.split('category=').pop(),
          visibility: txt('.btn_opt .txt_ellip', li),
          info,
        }
      })
    return {
      rows,
      total: txt('.tit_cont .txt_count'),
      next: all('a[href*="page="]').some(
        (x) =>
          Number(new URL(x.href).searchParams.get('page')) >
          Number(new URL(location.href).searchParams.get('page') || 1),
      ),
    }
  }, kind)
  requireThat(
    result.rows.every((r) => r.name || r.label || r.id),
    '목록 구조가 변경되었습니다',
  )
  return {
    site: origin(site),
    kind,
    page,
    query,
    category,
    captured: new Date().toISOString(),
    ...result,
  }
}
/** Open the edit screen of a published post and wait until it is filled in. */
export async function openEditor(p, site, id) {
  await visit(p, site, '/manage/post/' + natural(id))
  const url = await route(p, site, '/manage/newpost/' + natural(id))
  requireThat(url.searchParams.get('type') === 'post', '글 수정 화면이 아닙니다')
  await p.waitForFunction(
    () =>
      document.querySelector('.textarea_tit')?.value &&
      document.querySelector('#editor-mode-layer-btn-open')?.offsetWidth &&
      document.querySelector('#editor-tistory_ifr')?.contentDocument?.body?.innerHTML.length > 0,
  )
}
export const search = (p, site, query, opts) => list(p, site, 'posts', { ...opts, query })
export async function post(p, site, id, source = 'public') {
  id = natural(id)
  requireThat(
    ['public', 'editor', 'rendered'].includes(source),
    'public, rendered 또는 editor 필요',
  )
  const base = {
    site: origin(site),
    kind: 'post',
    id,
    source,
    url: origin(site) + '/' + id,
    captured: new Date().toISOString(),
  }
  if (source === 'editor') {
    await openEditor(p, site, id)
    const meta = await metadata(p)
    // The hidden HTML box holds the post as stored until the mode changes. The basic editor
    // has already dropped the attributes of <strong> and <em>, and would save it that way.
    const stored = await p.evaluate(
      () =>
        [...document.querySelectorAll('.ReactCodemirror > textarea')].find((x) => x.value.trim())
          ?.value ?? '',
    )
    await changeMode(p, 'HTML')
    const html = await cm(p)
    requireThat(html?.trim(), '빈 편집기')
    const kept = keepEmphasis(stored, html)
    const emphasis = kept === null ? 'lost' : kept === html ? undefined : 'kept'
    return { ...base, ...meta, html: kept ?? html, ...(emphasis && { emphasis }) }
  }
  if (source === 'public') {
    // Keep downloaded markup inert. No scripts, embedded images or comment widgets.
    requireThat(new URL(await p.url()).origin === base.site, '먼저 공개 블로그 홈을 여세요')
    const r = await p.fetch('/' + id, { credentials: 'omit', redirect: 'error', timeout: 45000 })
    requireThat(
      r.ok &&
        r.url === base.url &&
        typeof r.body === 'string' &&
        !/과도한 접근 요청|블로그 사용이 잠시 중단/.test(r.body.slice(0, 16000)),
      '공개 조회 실패 또는 접근 제한. 중단하세요',
    )
    const data = await p.evaluate(
      ({ raw, id }) => {
        const tpl = document.createElement('template')
        tpl.innerHTML = raw
        const d = tpl.content
        const meta = (key) =>
          d.querySelector('meta[property="' + key + '"]')?.getAttribute('content')
        // Tistory itself writes this into every page, so it does not depend on the skin.
        let entry = {}
        try {
          entry = JSON.parse(/\bT\.entryInfo\s*=\s*(\{[^<]*?\})\s*;/.exec(raw)?.[1] ?? '{}')
        } catch {}
        const known = meta('article:txid')?.split('_').pop() ?? entry.entryId
        if (String(known) !== id) return null
        const nodes = d.querySelectorAll('div.contents_style')
        if (nodes.length !== 1) return null
        const el = nodes[0],
          article = el.closest('article') || d
        // Outside an article element a plain tag list may be the sidebar's.
        const tagLinks = 'a[rel~=tag]' + (article === d ? '' : ',.tags a[href*="/tag/"]')
        // Preserve source spelling, including entities and spacing. Check the closing
        // boundary by re-parsing it in isolation before accepting this skin.
        const open = /<div\b[^>]*\bclass=["'][^"']*\bcontents_style\b[^"']*["'][^>]*>/gi
        const starts = [...raw.matchAll(open)]
        if (starts.length !== 1) return null
        const tail = raw.slice(starts[0].index + starts[0][0].length)
        const end = tail.search(/<\/div>\s*<!--\s*System - START\s*-->/i)
        if (end < 1) return null
        const body = tail.slice(0, end)
        const verify = document.createElement('template')
        verify.innerHTML = body
        if (verify.innerHTML !== el.innerHTML) return null
        return {
          title: meta('og:title') || article.querySelector('h1')?.textContent.trim(),
          category:
            entry.categoryLabel ||
            article.querySelector('span.category,.cate,.txt_category')?.textContent.trim(),
          tags: [
            ...new Set(
              [...article.querySelectorAll(tagLinks)]
                .map((a) => a.textContent.trim())
                .filter(Boolean),
            ),
          ],
          published: meta('article:published_time'),
          modified: meta('article:modified_time'),
          html: body,
        }
      },
      { raw: r.body, id },
    )
    requireThat(
      data?.title && data.html.trim(),
      '공개 글 ID 또는 본문 경계 불일치. 자동 대체하지 않습니다',
    )
    return { ...base, ...data }
  }
  await visit(p, site, '/' + id)
  await p.waitForFunction(
    () =>
      document.querySelector(
        '.contents_style,.tt_article_useless_p_margin,.entry-content,.article-view',
      ),
    undefined,
    { timeout: 8000 },
  )
  const data = await p.evaluate((id) => {
    const meta = (k) => document.querySelector('meta[property="' + k + '"]')?.content
    const tx = meta('article:txid')?.split('_').pop()
    if (tx ? tx !== id : location.pathname !== '/' + id) return null
    const root = [
      '.contents_style',
      '.tt_article_useless_p_margin',
      '.entry-content',
      '.article-view',
    ]
      .map((s) => document.querySelectorAll(s))
      .find((s) => s.length)
    if (root?.length !== 1) return null
    const article = root[0].closest('article') || document
    const tagLinks = 'a[rel~=tag]' + (article === document ? '' : ',.tags a[href*="/tag/"]')
    let label = null
    for (const { text } of document.scripts)
      label ??= /\bT\.entryInfo\s*=.*?"categoryLabel":("(?:[^"\\]|\\.)*")/.exec(text)?.[1] ?? null
    return {
      title: meta('og:title') || article.querySelector('h1')?.innerText,
      category:
        (label && JSON.parse(label)) ||
        article.querySelector('.category,.cate,.txt_category')?.innerText?.trim(),
      tags: [
        ...new Set(
          [...article.querySelectorAll(tagLinks)]
            .map((a) => a.textContent.trim())
            .filter(Boolean),
        ),
      ],
      published: meta('article:published_time'),
      modified: meta('article:modified_time'),
      html: root[0].innerHTML,
    }
  }, id)
  requireThat(data?.html && data.title, '글 ID 또는 스킨 본문이 불명확합니다')
  return { ...base, ...data }
}
// Check one observed public article link at a time, without credentials or redirects.
export async function links(p, site, { checkId } = {}) {
  const u = new URL(await p.url())
  requireThat(
    u.origin === origin(site) && !u.pathname.startsWith('/manage/'),
    '공개 본문에서만 실행',
  )
  const result = await p.evaluate(() => {
    const root = document.querySelector(
      '.contents_style,.tt_article_useless_p_margin,.entry-content,.article-view',
    )
    if (!root) return null
    const missing = [],
      internal = new Set(),
      external = new Set()
    let anchors = 0,
      invalid = 0
    for (const a of root.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href').trim()
      if (!href) {
        invalid++
        continue
      }
      try {
        const url = new URL(href, location.href)
        if (href.startsWith('#')) {
          anchors++
          if (!document.getElementById(decodeURIComponent(url.hash.slice(1)))) missing.push(href)
        } else if (/^https?:$/.test(url.protocol)) {
          if (url.origin === location.origin) internal.add(url.pathname)
          else external.add(url.hostname)
        } else if (!['mailto:', 'tel:'].includes(url.protocol)) invalid++
      } catch {
        invalid++
      }
    }
    return { anchors, missing, invalid, internal: [...internal], externalHosts: [...external] }
  })
  requireThat(result, '본문을 확인할 수 없습니다')
  if (checkId !== undefined) {
    const path = '/' + natural(checkId)
    requireThat(result.internal.includes(path), '본문 안의 같은 사이트 숫자 글 링크만 확인합니다')
    result.check = await p.evaluate(async (path) => {
      const r = await fetch(path, {
        method: 'HEAD',
        credentials: 'omit',
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      })
      return { path, status: r.status || null }
    }, path)
  }
  return result
}
// One append per successful read. Resume only within this specific run file.
export async function collect(p, site, ids, file, { source = 'public', limit = 3 } = {}) {
  requireThat(isAbsolute(file), '수집 파일은 로컬 절대 경로가 필요합니다')
  requireThat(Number.isInteger(limit) && limit > 0 && limit <= 5, '한 번에 1~5건')
  const done = new Set()
  const prior = await readFile(file, 'utf8').catch((e) => {
    if (e.code === 'ENOENT') return ''
    throw e
  })
  for (const line of prior
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter(Boolean)) {
    const x = JSON.parse(line)
    requireThat(
      x.site === origin(site) && x.source === source && x.kind === 'post',
      '기존 수집 파일의 블로그 또는 출처가 다릅니다',
    )
    done.add(natural(x.id))
  }
  const todo = [...new Set(ids.map(natural))].filter((id) => !done.has(id))
  const saved = []
  for (const id of todo.slice(0, limit)) {
    // Pace separate batches as well as requests in the current batch.
    if (saved.length || prior) {
      const delay = (saved.length ? 12000 : 21000) - (Date.now() - (await stat(file)).mtimeMs)
      if (delay > 0) await new Promise((r) => setTimeout(r, delay))
    }
    const row = await post(p, site, id, source)
    const prefix = !saved.length && prior && !prior.endsWith('\n') ? '\n' : ''
    await appendFile(file, prefix + JSON.stringify(row) + '\n', { encoding: 'utf8', mode: 0o600 })
    saved.push(id)
  }
  return { saved, remaining: todo.length - saved.length }
}
