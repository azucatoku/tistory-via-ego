/** Pure helpers for composing and comparing drafts. No browser or file access. */
import { basename, extname, isAbsolute } from 'node:path'
import { hash, requireThat as check } from './common.mjs'
import { decode, opensEntity } from './html.mjs'
import { confirmImages, validateAlt, validateImageLink } from './images.mjs'

export { hash }
export const safeName = (s) =>
  typeof s === 'string' && s.length > 0 && s === s.trim() && !/[\r\n\0]/.test(s)
// Tistory may keep a tag in the letter case that was used first, so "Codex" can return as "codex".
export const tagKey = (tag) => tag.normalize('NFC').toLowerCase()
export const uniqueTags = (tags) => new Set(tags.map(tagKey)).size === tags.length
const tagSort = (tags) => tags.map(tagKey).sort()
export const sameTags = (a, b) => JSON.stringify(tagSort(a)) === JSON.stringify(tagSort(b))

// A numbered empty paragraph marks where an uploaded photo belongs in the manuscript.
const SLOT = /<p data-tc-photo="(\d+)"><\/p>/g
const photoName = (file) => basename(file).normalize('NFC')
export function validatePhotos(html, photos = []) {
  const slots = [...html.matchAll(SLOT)].map((m) => Number(m[1]))
  check(
    Array.isArray(photos) &&
      slots.length === photos.length &&
      slots.every((n, i) => n === i + 1) &&
      (html.match(/data-tc-photo/g) || []).length === slots.length,
    '사진 자리 표시와 photos의 개수·번호(1부터 순서대로)를 맞추세요',
  )
  photos.forEach(({ file, alt, caption, width, link } = {}, i) => {
    const label = i + 1 + '번째 사진: '
    check(typeof file === 'string' && isAbsolute(file), label + '로컬 파일의 절대 경로 필요')
    check(/^\.(png|webp|gif|jpe?g)$/i.test(extname(file)), label + '사진 형식 확인')
    check(typeof alt === 'string', label + '대체텍스트 필요. 장식용만 alt에 빈 문자열을 쓰세요')
    try {
      validateAlt(alt)
      validateImageLink(link)
      check(!link || alt.trim(), '링크가 있는 사진은 대체텍스트가 필요합니다')
    } catch (e) {
      throw Error(label + e.message)
    }
    check(caption === undefined || safeName(caption), label + '캡션은 한 줄로 쓰세요')
    check(
      width === undefined || (Number.isInteger(width) && width > 0),
      label + '너비는 양의 정수',
    )
  })
  check(
    new Set(photos.map((x) => photoName(x.file))).size === photos.length,
    '이름이 같은 사진이 있습니다. 파일 이름을 서로 다르게 바꾸세요',
  )
}

export function validateDraft({ title, category, tags = [], html, photos, linkCards = [] }) {
  check(safeName(title), '한 줄 제목 필요')
  check(category === undefined || safeName(category), '카테고리 이름 확인')
  check(
    Array.isArray(tags) &&
      tags.length <= 10 &&
      tags.every((t) => safeName(t) && !/[#,]/.test(t)) &&
      uniqueTags(tags),
    '태그는 중복 없이 최대 10개입니다. 대소문자만 다른 태그는 같은 태그입니다',
  )
  check(
    typeof html === 'string' && html.trim() && !/\[##_|_##\]/.test(html),
    '본문이 비었거나 기존 첨부 토큰이 있습니다',
  )
  validatePhotos(html, photos)
  check(Array.isArray(linkCards), 'linkCards는 글 끝에 붙일 링크 카드 주소 목록입니다')
  const seen = new Set()
  for (const link of linkCards) {
    check(
      typeof link === 'string' && /^https?:\/\/[^\s<>"\\]+$/i.test(link) && URL.canParse(link) &&
        !/[?&](?:credential|signature|access_token)=/i.test(link),
      '링크 카드에는 공개 글의 http 또는 https 주소를 쓰세요',
    )
    const url = new URL(link)
    check(!url.username && !url.password && !seen.has(url.href), '링크 카드 주소 중복 또는 인증 정보 확인')
    seen.add(url.href)
  }
  check(!seen.size || !/data-ke-type=["']opengraph["']/i.test(html), '링크 카드는 linkCards에만 넣으세요')
}

// Allow a short outline as an alternative to hand-authored HTML. Text never becomes markup.
const entities = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
function escape(s) {
  check(typeof s === 'string' && s.trim() && !s.includes('\0'), '빈 문단 또는 잘못된 입력')
  return entities(s.trim()).replace(/\r\n?|\n/g, '<br />')
}
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const HREF = /^(?:https?:\/\/|mailto:|#)[^\s"<>]+$/i
// Keep the spaces between fragments. Only a plain string is trimmed.
function fragment(x) {
  const part = typeof x === 'string' ? { text: x } : x
  check(
    part &&
      typeof part.text === 'string' &&
      part.text &&
      !part.text.includes('\0') &&
      Object.keys(part).every((k) => ['text', 'b', 'href', 'color', 'bg'].includes(k)),
    '글 조각은 문자열 또는 {text, b, href, color, bg}로 쓰세요',
  )
  for (const k of ['color', 'bg'])
    check(part[k] === undefined || COLOR.test(part[k]), '색상은 #ee2323 형식으로 쓰세요')
  check(
    part.href === undefined ||
      (HREF.test(part.href) && !/[?&](?:credential|signature|access_token)=/i.test(part.href)),
    '링크 주소를 확인하세요',
  )
  let out = entities(part.text).replace(/\r\n?|\n/g, '<br />')
  if (part.b) out = '<b>' + out + '</b>'
  const style = [part.color && 'color: ' + part.color, part.bg && 'background-color: ' + part.bg]
    .filter(Boolean)
    .join('; ')
  if (style) out = '<span style="' + style + ';">' + out + '</span>'
  return part.href ? '<a href="' + entities(part.href) + '">' + out + '</a>' : out
}
function inline(x) {
  if (!Array.isArray(x)) return typeof x === 'string' ? escape(x) : fragment(x)
  check(x.length && x.some((s) => (s?.text ?? s)?.trim?.()), '빈 문단 또는 잘못된 입력')
  return x.map(fragment).join('')
}
const cell = (x) => (x === '' ? '' : escape(typeof x === 'number' ? String(x) : x))
const list = (tag, items) =>
  '<' + tag + '>' + items.map((s) => '<li>' + inline(s) + '</li>').join('') + '</' + tag + '>'

export const VIDEO =
  /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/[\w-]{11}(?:\?start=\d+)?$/
function videoBlock(url) {
  const id =
    typeof url === 'string' &&
    (/^[\w-]{11}$/.exec(url)?.[0] ||
      /^https:\/\/(?:(?:www|m)\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(
        url,
      )?.[1])
  check(id, '유튜브 주소 또는 11자 영상 ID를 확인하세요')
  return (
    '<figure data-ke-type="video" data-ke-style="alignCenter"><iframe src="https://www.youtube.com/embed/' +
    id +
    '" width="560" height="315" frameborder="0" allowfullscreen="true"></iframe></figure>'
  )
}
function tableBlock({ caption, headers, rows }, bare = false) {
  check(
    safeName(caption) &&
      Array.isArray(headers) &&
      headers.length &&
      Array.isArray(rows) &&
      rows.length &&
      rows.every((r) => Array.isArray(r) && r.length === headers.length),
    '표의 제목과 열 수를 확인하세요',
  )
  const head = headers.map((x) => '<th scope="col">' + escape(x) + '</th>').join('')
  const body = rows
    .map((row) => '<tr>' + row.map((x) => '<td>' + cell(x) + '</td>').join('') + '</tr>')
    .join('')
  const table =
    '<table><caption>' +
    escape(caption) +
    '</caption><thead><tr>' +
    head +
    '</tr></thead><tbody>' +
    body +
    '</tbody></table>'
  if (bare) return table
  return '<div class="tc-scroll" role="region" aria-label="' + escape(caption) +
    '" tabindex="0" style="max-width:100%;overflow-x:auto">' + table + '</div>'
}

// A table by number, or an explicitly requested rebuild of a table-based document.
// Never accept replacement HTML or silently discard embedded media.
export function editTables(source, spec) {
  const tables = [...source.matchAll(/<table\b[^>]*>[\s\S]*?<\/table\s*>/gi)]
  const count = (s, tag) => s.match(new RegExp('<' + tag + '\\b', 'gi'))?.length ?? 0
  check(
    tables.length && tables.length === count(source, 'table') &&
      tables.length === (source.match(/<\/table\s*>/gi)?.length ?? 0) &&
      !fragile(source).length && !/<!--|\[##_|<\/?(?:iframe|img|video|audio|input|template)\b/i.test(source),
    '첨부나 중첩 표가 없는 일반 표 문서를 확인하세요',
  )
  const keys = Object.keys(spec ?? {})
  const summary = (s) => '표 ' + count(s, 'table') + '개, 머리글 포함 ' + count(s, 'tr') + '행, 링크 ' + count(s, 'a') + '개'
  let html, item, before, after
  if (spec?.whole === true) {
    const { blocks, expect } = spec
    check(keys.every((k) => ['whole', 'expect', 'blocks'].includes(k)) &&
      expect === tables.length && Array.isArray(blocks) && blocks.some((b) => b?.table) &&
      blocks.every((b) => typeof b === 'string' || Array.isArray(b) || b?.p || b?.heading || b?.table),
    '표 문서 전체 교체에는 기존 표 개수와 문단·소제목·표를 적으세요')
    check(!/<(?!\/?(?:p|br|hr|div|span|a|h[1-6]|b|i|u|strong|em|ul|ol|li|table|caption|thead|tbody|tfoot|tr|th|td|col|colgroup)\b|figure\b[^>]*data-ke-type="opengraph"|\/figure>)[a-z/!]/i.test(source),
      '일반 표 문서와 링크 카드만 전체 교체할 수 있습니다')
    html = compose({ title: '표', blocks }).html
    item = '본문 전체 교체 (기존 문단·링크 카드 포함)'
    before = summary(source)
    after = summary(html)
  } else {
    const { index, table } = spec ?? {}
    check(keys.every((k) => ['index', 'table'].includes(k)) && table &&
      Number.isInteger(index) && index >= 1 && index <= tables.length, '바꿀 표 번호와 내용을 확인하세요')
    const { index: at, 0: old } = tables[index - 1]
    const next = tableBlock(table, true)
    html = source.slice(0, at) + next + source.slice(at + old.length)
    item = index + '번째 표 교체'
    before = summary(old)
    after = summary(next)
  }
  check(!/\[##_|_##\]/.test(html) && html !== source, '표 변경 내용이나 첨부 기호를 확인하세요')
  return { html, changes: [{ item, before, after }] }
}

export function compose({ title, category, tags = [], blocks, toc = false, linkCards }) {
  check(Array.isArray(blocks) && blocks.some((b) => b !== ''), '문단이 필요합니다')
  const photos = []
  // Deeper headings stay out of the contents list.
  const listed = (b) => (b.level ?? 3) <= 3
  const headings = blocks.filter(
    (b) => b && typeof b === 'object' && Object.hasOwn(b, 'heading') && listed(b),
  )
  check(!toc || headings.length, '목차에 넣을 소제목이 없습니다')
  const menu = toc
    ? '<div role="navigation" aria-label="목차"><ol>' +
      headings
        .map(
          ({ heading }, i) =>
            '<li><a href="#tc-part-' + (i + 1) + '">' + escape(heading) + '</a></li>',
        )
        .join('') +
      '</ol></div>\n'
    : ''
  let seq = 0
  const html =
    menu +
    blocks
      .map((b) => {
        // The editor writes an empty line this way.
        if (b === '') return '<p data-ke-size="size16">&nbsp;</p>'
        if (typeof b === 'string' || Array.isArray(b))
          return '<p data-ke-size="size16">' + inline(b) + '</p>'
        const keys = b && typeof b === 'object' ? Object.keys(b) : []
        const option = { heading: 'level', p: 'size' }
        const main = keys.filter((k) => !Object.values(option).includes(k))
        check(
          main.length === 1 && keys.every((k) => k === main[0] || k === option[main[0]]),
          '문단마다 형식 하나만 지정하세요',
        )
        if (Object.hasOwn(b, 'heading')) {
          const level = b.level ?? 3
          check([2, 3, 4].includes(level), '소제목 단계는 2, 3, 4 중에서 고르세요')
          return (
            '<h' +
            level +
            ' data-ke-size="size' +
            { 2: 26, 3: 23, 4: 20 }[level] +
            '"' +
            (toc && listed(b) ? ' id="tc-part-' + ++seq + '"' : '') +
            '>' +
            escape(b.heading) +
            '</h' +
            level +
            '>'
          )
        }
        if (Object.hasOwn(b, 'p')) {
          check([undefined, 14, 16, 18].includes(b.size), '글자 크기는 14, 16, 18 중에서 고르세요')
          return '<p data-ke-size="size' + (b.size ?? 16) + '">' + inline(b.p) + '</p>'
        }
        if (Object.hasOwn(b, 'image')) {
          photos.push({ ...b.image })
          return '<p data-tc-photo="' + photos.length + '"></p>'
        }
        if (Object.hasOwn(b, 'youtube')) return videoBlock(b.youtube)
        if (Object.hasOwn(b, 'table')) return tableBlock(b.table)
        if (Object.hasOwn(b, 'code')) {
          check(
            typeof b.code === 'string' && b.code.trim() && !b.code.includes('\0'),
            '코드 내용을 확인하세요',
          )
          return (
            '<pre tabindex="0" style="max-width:100%;overflow-x:auto"><code>' +
            b.code.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
            '</code></pre>'
          )
        }
        if (Object.hasOwn(b, 'quote'))
          return (
            '<blockquote data-ke-style="style2"><p data-ke-size="size16">' +
            inline(b.quote) +
            '</p></blockquote>'
          )
        if (Array.isArray(b.list) && b.list.length) return list('ul', b.list)
        if (Array.isArray(b.ol) && b.ol.length) return list('ol', b.ol)
        throw Error(
          '지원 형식은 문자열, 글 조각 배열, p, heading, quote, list, ol, table, code, image, youtube입니다',
        )
      })
      .join('\n')
  const draft = { title, category, tags, html, ...(photos.length && { photos }) }
  if (linkCards !== undefined) draft.linkCards = linkCards
  validateDraft(draft)
  return draft
}

const tokens = (s) => s.match(/\[##_[\s\S]*?_##\]/g) || []
export function insert(old, html, { before, after, replace } = {}) {
  check(
    typeof html === 'string' && html.trim() && !/\[##_|_##\]/.test(html),
    '기존 첨부 토큰은 재사용할 수 없습니다',
  )
  const target = before ?? after ?? replace
  check(
    [before, after, replace].filter((x) => x !== undefined).length <= 1,
    '위치는 한 곳만 지정하세요',
  )
  if (target !== undefined)
    check(
      typeof target === 'string' && target && old.split(target).length === 2,
      '한 곳만 일치하는 구간 필요',
    )
  else
    check(
      !old.trim() || /^<p[^>]*>(?:&nbsp;|<br\s*\/?>)?<\/p>$/i.test(old.trim()),
      '기존 본문이 있습니다. 한 구간을 지정하세요',
    )
  const value = (
    target === undefined
      ? html
      : old.replace(target, () => (before ? html + target : after ? target + html : html))
  ).replace(/\r\n?/g, '\n')
  check(
    JSON.stringify(tokens(old)) === JSON.stringify(tokens(value)),
    '첨부 토큰을 편집할 수 없습니다',
  )
  return value
}

// Move freshly uploaded photos from an otherwise empty body to their places in the manuscript.
// Tokens are copied unchanged. The file name and description tie each one to its slot.
export function weave(old, html, photos) {
  validatePhotos(html, photos)
  const found = tokens(old)
  check(
    !/\[##_|_##\]/.test(html) &&
      !found
        .reduce((s, t) => s.replace(t, () => ''), old)
        .replace(/<\/?p[^>]*>|<br\s*\/?>|&nbsp;|\s/gi, ''),
    '사진만 있는 새 본문에서만 배치할 수 있습니다',
  )
  check(found.length === photos.length, '올린 사진 수가 원고와 다릅니다')
  const byName = new Map()
  for (const token of found) {
    const raw = /^\[##_Image\|(?:[^|]*\|){3}([\s\S]*)_##\]$/.exec(token)?.[1]
    let meta
    try {
      meta = JSON.parse(raw)
    } catch {
      throw Error('사진 표기 형식이 바뀌었습니다. 배치를 중단합니다')
    }
    const name = decode(String(meta.filename ?? '')).normalize('NFC')
    check(name && !byName.has(name), '올린 사진의 파일 이름을 구분할 수 없습니다')
    byName.set(name, { token, meta })
  }
  const ordered = photos.map(({ file, alt, caption }, i) => {
    const hit = byName.get(photoName(file))
    check(
      hit &&
        // Tistory stores curly quotes and similar characters as entities such as &ldquo;.
        decode(hit.meta.alt ?? '') === alt &&
        decode(hit.meta.caption ?? '') === (caption ?? ''),
      i + 1 + '번째 사진의 파일·대체텍스트·캡션이 원고와 다릅니다',
    )
    return hit.token
  })
  return html
    .replace(SLOT, (_, n) => '<p>' + ordered[n - 1] + '</p>')
    .replace(/\r\n?/g, '\n')
}

// The manuscript as the editor will hold it, before any upload. Only the photo ids are made up.
export const sketch = ({ html, photos = [] }) =>
  html.replace(SLOT, (_, n) => {
    const caption = entities(photos[n - 1].caption ?? '')
    return '<p>[##_Image|kage@slot/' + n + '/|||' + JSON.stringify({ caption }) + '_##]</p>'
  })
// Names one manuscript without keeping any of it.
export const manuscriptId = ({ title, html, photos = [] }) =>
  hash(JSON.stringify([title, html, photos]))
/**
 * Tistory cuts a long autosave off, even inside a tag, an entity or a photo. Say whether found is
 * the beginning of whole. Both list [kind, value] as outline() does, with photo ids hashed. Only a
 * piece broken by the cut may differ, and it must still fit what the manuscript has there.
 */
export function isBeginning(found, whole, html) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const n = found.length - 1
  if (n < 0 || !same(found.slice(0, n), whole.slice(0, n))) return false
  const last = found[n]
  if (same(last, whole[n])) return true
  if (last[0] !== 'text') return false
  const inText = whole[n]?.[0] === 'text'
  const text = inText ? whole[n][1] : ''
  if (text.startsWith(last[1])) return true
  const photo = whole[inText ? n + 1 : n]
  const broken = (pattern, fits) => {
    const at = last[1].search(pattern)
    return at !== -1 && text.startsWith(last[1].slice(0, at)) && fits(last[1].slice(at), text.slice(at))
  }
  return (
    // Blank characters are not in the text, so a cut "&nbsp;" has nothing to be compared with.
    broken(/&[#\w]*$/, (piece, rest) =>
      opensEntity(piece, rest[0]) || (piece !== '&' && '&nbsp;'.startsWith(piece))) ||
    broken(/<[^<>]*$/, (piece) => html.replace(/\s/g, '').includes(piece)) ||
    broken(/\[(?:#(?:#(?:_.*)?)?)?$/s, (piece, rest) => {
      if (rest || photo?.[0] !== 'img') return false
      const id = /^\[##_Image\|kage@([^/]+\/[^/]+)\//.exec(piece)?.[1]
      if (id) return hash(id) === photo[1]
      return '[##_Image|kage@'.startsWith(piece) || /^\[##_Image\|kage@[^/]+(?:\/[^/]*)?$/.test(piece)
    })
  )
}

// Exclude only volatile CDN authentication fields from the second digest.
function unsigned(paths) {
  return paths
    .split(',')
    .map((part) => {
      const pos = part.indexOf('?')
      if (pos === -1) return part
      const params = part.slice(pos + 1).split(/&(?:amp;)?/)
      if (!params.some((x) => /^credential=/i.test(x))) return part
      const keep = params.filter(
        (x) => !/^(credential|expires|allow_ip|allow_referer|signature)=/i.test(x),
      )
      return part.slice(0, pos) + (keep.length ? '?' + keep.join('&') : '')
    })
    .join(',')
}
export const stable = (html) =>
  html.replace(
    /(\[##_(?:Image(?:Grid|Slide)?|File)\|)([^|]+)/gi,
    (_, prefix, paths) => prefix + unsigned(paths),
  )
export function fingerprint(site, metadata, html) {
  return {
    site,
    title: metadata.title,
    category: metadata.category,
    tags: tagSort(metadata.tags),
    length: html.length,
    hash: hash(html),
    stableHash: hash(stable(html)),
  }
}
export function compare(expected, actual) {
  const changed = ['site', 'title', 'category', 'tags', 'stableHash'].filter(
    (k) => JSON.stringify(actual[k]) !== JSON.stringify(expected[k]),
  )
  return { ok: changed.length === 0, byteExact: actual.hash === expected.hash, changed }
}
export function checkPreviews(title, desktop, mobile, { images = 0, files = 0, media, imageLinks, linkCards } = {}) {
  for (const [label, x] of [
    ['PC', desktop],
    ['모바일', mobile],
  ]) {
    check(
      x.title.includes(title) && x.width > 0 && (x.textLength > 0 || x.images || x.files || x.videos),
      label + ' 본문 또는 제목 확인 필요',
    )
    check(x.textMatches === true, label + ' 미리보기 본문 불일치')
    if (linkCards?.length)
      check(
        JSON.stringify(x.linkCards) === JSON.stringify(linkCards) && !x.bareCardUrl,
        label + ' 링크 카드 주소·순서 또는 중복 주소 줄을 확인하세요',
      )
    for (const [index, link] of Object.entries(imageLinks ?? {}))
      check(x.imageLinks?.[index] === link, label + ' ' + (Number(index) + 1) + '번째 사진 링크 또는 새 창 설정 불일치')
    if (media)
      check(
        media.length === x.images && confirmImages(media, x.media ?? []),
        label + ' 사진 순서 또는 대체텍스트 불일치',
      )
    check(x.flowMatches === true, label + ' 글·사진·영상의 순서 또는 캡션 불일치')
    check(!x.layout?.clipped, label + ' 본문이 잘렸습니다')
    check(x.images >= images && x.files >= files, label + ' 첨부 누락')
    check(x.missing === 0, label + ' 목차가 가리키는 소제목이 없습니다')
    check(
      x.unloaded === 0,
      label + ' 미리보기에 사진 ' + x.unloaded + '장이 뜨지 않았습니다. 잠시 뒤 다시 실행하세요',
    )
    check(x.badFiles === 0, label + ' 첨부 파일의 주소가 잘못됐습니다')
    check(x.overflow === false, label + ' 본문이 화면보다 넓습니다')
  }
  check(desktop.width > mobile.width && mobile.width < 500, '모바일 미리보기 전환 실패')
  check(
    desktop.images === mobile.images && desktop.files === mobile.files,
    '미리보기 간 첨부 수 불일치',
  )
}

/**
 * Replace words in the HTML of a published post. Only the characters that make up those words
 * change. Every tag, attachment and oddly spelled entity around them keeps its bytes.
 * Each "from" must point at one place, unless all is true. The exception is a paragraph left with
 * nothing in it, which goes too.
 */
export function rewrite(html, changes) {
  check(
    Array.isArray(changes) && changes.length > 0 && changes.length <= 20,
    'replace에 바꿀 내용을 1~20개 적으세요',
  )
  const markup =
    /\[##_[\s\S]*?_##\]|<!--[\s\S]*?-->|<(script|style|textarea)\b[\s\S]*?<\/\1\s*>|<(?:"[^"]*"|'[^']*'|[^'">])*>/gi
  const parts = []
  let at = 0
  for (const m of html.matchAll(markup)) {
    parts.push({ text: html.slice(at, m.index) }, { tag: m[0] })
    at = m.index + m[0].length
  }
  parts.push({ text: html.slice(at) })
  // Pair what a reader sees with where it is written: shown[i] comes from raw[at[i], at[i + 1]).
  const read = (raw) => {
    const at = []
    let shown = ''
    for (const m of raw.matchAll(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);?|[\s\S]/gi)) {
      const seen = decode(m[0])
      for (let i = 0; i < seen.length; i++) at.push(m.index)
      shown += seen
    }
    at.push(raw.length)
    return { shown, at }
  }
  const emptied = []
  const done = changes.flatMap((change, i) => {
    const { from, to, all = false } = change ?? {}
    const label = i + 1 + '번째 변경: '
    const line = (s) => typeof s === 'string' && !/[\r\n\0]/.test(s) && !/\[##_|_##\]/.test(s)
    check(
      line(from) && from.trim() && line(to) && from !== to,
      label + 'from과 to를 한 줄로 쓰세요. 지우려면 to를 빈 문자열로 둡니다',
    )
    // The editor stores some spaces as non-breaking ones, which look the same.
    const words = new RegExp(
      from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ \u00a0]/g, '[ \\u00a0]'),
      'g',
    )
    const found = parts
      .filter((x) => x.text)
      .map((part) => {
        const { shown, at } = read(part.text)
        return { part, shown, at, hits: [...shown.matchAll(words)] }
      })
      .filter((x) => x.hits.length)
    const places = found.reduce((n, x) => n + x.hits.length, 0)
    check(
      places,
      label + '글에서 찾지 못했습니다. 굵은 글씨나 링크를 걸치지 않는 짧은 구절로 쓰세요',
    )
    check(
      places === 1 || all === true,
      label +
        places +
        '곳에 있습니다. 앞뒤 글자를 더 넣거나, 모두 바꾸려면 "all": true를 넣으세요',
    )
    check(places <= 50, label + places + '곳은 한 번에 바꾸기에 많습니다')
    const told = []
    for (const { part, shown, at, hits } of found) {
      const first = told.length
      for (const { index, 0: seen } of hits) {
        const [head, tail] = [shown.slice(Math.max(0, index - 20), index), index + seen.length]
        const rest = shown.slice(tail, tail + 20)
        told.push({ before: (head + seen + rest).trim(), after: (head + to + rest).trim() })
      }
      for (const { index, 0: seen } of hits.reverse())
        part.text =
          part.text.slice(0, at[index]) + entities(to) + part.text.slice(at[index + seen.length])
      if (blank(part.text)) emptied.push({ part, label, told: told.slice(first) })
    }
    return told
  })
  for (const { part, label, told } of emptied)
    if (dropEmpty(parts, parts.indexOf(part), label))
      for (const x of told) x.note = '비게 된 문단도 함께 지웁니다'
  const written = parts.map((x) => x.tag ?? x.text).join('')
  check(!emptied.length || !blank(written), '본문이 모두 지워집니다. 고치지 않았습니다')
  return { html: written, changes: done }
}
const blank = (text) => text !== undefined && !decode(text).replaceAll('\u00a0', ' ').trim()
/**
 * Remove the elements that lost their last words at parts[i]. The editor fills an empty paragraph
 * with &nbsp; when it opens the post again, which shows as a blank line and no longer matches what
 * was saved. Returns whether a paragraph went. Stops where removing more would break a link target,
 * a list or a table.
 */
function dropEmpty(parts, i, label) {
  let [l, r] = [i - 1, i + 1]
  let paragraph = false
  // A paragraph with only line breaks left is empty as well.
  const br = (k) => /^<br\b/i.test(parts[k]?.tag ?? '')
  for (;;) {
    while (br(l) && blank(parts[l - 1]?.text)) l -= 2
    while (br(r) && blank(parts[r + 1]?.text)) r += 2
    const [, name, attrs] = parts[l]?.tag?.match(/^<([a-z][\w:-]*)([\s\S]*)>$/i) ?? []
    const close = parts[r]?.tag?.match(/^<\/([a-z][\w:-]*)\s*>$/i)?.[1]
    if (!name || name.toLowerCase() !== close?.toLowerCase()) return paragraph
    const inline = /^(?:a|b|strong|i|em|u|s|del|ins|span|font|mark|small|code|sub|sup)$/i.test(name)
    check(
      (inline || /^(?:p|h[1-6])$/i.test(name)) && !/\s(?:id|name)\s*=/i.test(attrs),
      label + '지우면 빈 <' + name.toLowerCase() + '>가 남습니다. 편집기에서 직접 지우세요',
    )
    for (let k = l; k <= r; k++) parts[k] = 'tag' in parts[k] ? { tag: '' } : { text: '' }
    if (!inline) {
      paragraph = true
      parts[r + 1].text = parts[r + 1].text.replace(/^\r?\n/, '')
    }
    if (!blank(parts[l - 1].text) || !blank(parts[r + 1].text)) return paragraph
    l -= 2
    r += 2
  }
}
// The basic editor turns <strong class="x"> and <em style="…"> into a bare <b> and <i>. Put the
// written tags back, pairing elements by their text. Returns null when they cannot be paired.
export function keepEmphasis(written, html) {
  const read = (source) => {
    const found = []
    const open = []
    let text = ''
    let at = 0
    const markup = /\[##_[\s\S]*?_##\]|<!--[\s\S]*?-->|<(script|style|textarea)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi
    for (const m of source.matchAll(markup)) {
      text += source.slice(at, m.index)
      at = m.index + m[0].length
      const kind = { b: 'b', strong: 'b', i: 'i', em: 'i' }[m[3]?.toLowerCase()]
      if (!kind) continue
      const tag = { index: m.index, raw: m[0] }
      if (!m[2]) {
        const styled = /\S/.test(m[4])
        open.push({ kind, styled, start: tag, from: text.length })
        found.push(open.at(-1))
      } else if (open.at(-1)?.kind === kind) {
        const el = open.pop()
        el.end = tag
        el.key = kind + decode(text.slice(el.from)).replace(/[\s\u200b\ufeff]/g, '')
      } else return null
    }
    return open.length ? null : found
  }
  if (!/<(?:b|strong|i|em)\s+[^\s>]/i.test(written)) return html
  const [before, after] = [read(written), read(html)]
  if (!before || !after) return null
  const edits = []
  for (const key of new Set(before.filter((x) => x.styled).map((x) => x.key))) {
    const [from, to] = [before, after].map((all) => all.filter((x) => x.key === key))
    if (from.length !== to.length) return null
    from.forEach((x, i) => {
      if (x.styled) edits.push([to[i].start, x.start.raw], [to[i].end, x.end.raw])
    })
  }
  return edits
    .sort(([a], [b]) => b.index - a.index)
    .reduce((s, [tag, raw]) => s.slice(0, tag.index) + raw + s.slice(tag.index + tag.raw.length), html)
}
// Elements whose contents the editor may rearrange when it switches to HTML. Their loss would
// not show in a comparison of the text.
export function fragile(html) {
  const found = new Set()
  for (const [, tag] of html.matchAll(/<(script|style|form|object|embed|svg|math|canvas)\b/gi))
    found.add('<' + tag.toLowerCase() + '>')
  for (const [, kind] of html.matchAll(/\[##_(\w+)\|/g))
    if (!/^(?:Image|ImageGrid|File)$/.test(kind)) found.add(kind)
  return [...found]
}
