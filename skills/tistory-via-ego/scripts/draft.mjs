/** Pure helpers for composing and comparing drafts. No browser or file access. */
import { createHash } from 'node:crypto'
import { requireThat as check } from './common.mjs'

export const hash = (s) => createHash('sha256').update(s).digest('hex')
export const safeName = (s) =>
  typeof s === 'string' && s.length > 0 && s === s.trim() && !/[\r\n\0]/.test(s)
const tagSort = (tags) => [...tags].sort()
export const sameTags = (a, b) => JSON.stringify(tagSort(a)) === JSON.stringify(tagSort(b))

export function validateDraft({ title, category, tags = [], html }) {
  check(safeName(title), '한 줄 제목 필요')
  check(category === undefined || safeName(category), '카테고리 이름 확인')
  check(
    Array.isArray(tags) &&
      tags.length <= 10 &&
      tags.every((t) => safeName(t) && !/[#,]/.test(t)) &&
      new Set(tags).size === tags.length,
    '태그는 중복 없이 최대 10개',
  )
  check(
    typeof html === 'string' && html.trim() && !/\[##_|_##\]/.test(html),
    '본문이 비었거나 기존 첨부 토큰이 있습니다',
  )
}

// Allow a short, plain-text outline as an alternative to hand-authored HTML.
function escape(s) {
  check(typeof s === 'string' && s.trim() && !s.includes('\0'), '빈 문단 또는 잘못된 입력')
  return s
    .trim()
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replace(/\r\n?|\n/g, '<br />')
}
function tableBlock({ caption, headers, rows }) {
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
    .map((row) => '<tr>' + row.map((x) => '<td>' + escape(x) + '</td>').join('') + '</tr>')
    .join('')
  return (
    '<div class="tc-scroll" role="region" aria-label="' +
    escape(caption) +
    '" tabindex="0" style="max-width:100%;overflow-x:auto"><table><caption>' +
    escape(caption) +
    '</caption><thead><tr>' +
    head +
    '</tr></thead><tbody>' +
    body +
    '</tbody></table></div>'
  )
}

export function compose({ title, category, tags = [], blocks, toc = false }) {
  check(Array.isArray(blocks) && blocks.length, '문단이 필요합니다')
  const headings = blocks.filter((b) => b && typeof b === 'object' && Object.hasOwn(b, 'heading'))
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
        if (typeof b === 'string') return '<p data-ke-size="size16">' + escape(b) + '</p>'
        check(
          b && typeof b === 'object' && Object.keys(b).length === 1,
          '문단마다 형식 하나만 지정하세요',
        )
        if (Object.hasOwn(b, 'heading'))
          return (
            '<h3 data-ke-size="size23"' +
            (toc ? ' id="tc-part-' + ++seq + '"' : '') +
            '>' +
            escape(b.heading) +
            '</h3>'
          )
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
            escape(b.quote) +
            '</p></blockquote>'
          )
        if (Array.isArray(b.list) && b.list.length)
          return '<ul>' + b.list.map((s) => '<li>' + escape(s) + '</li>').join('') + '</ul>'
        throw Error('지원 형식은 문자열, heading, quote, list, table, code입니다')
      })
      .join('\n')
  const draft = { title, category, tags, html }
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
export function fingerprint(site, metadata, html) {
  const stable = html.replace(
    /(\[##_(?:Image(?:Grid|Slide)?|File)\|)([^|]+)/gi,
    (_, prefix, paths) => prefix + unsigned(paths),
  )
  return {
    site,
    title: metadata.title,
    category: metadata.category,
    tags: tagSort(metadata.tags),
    length: html.length,
    hash: hash(html),
    stableHash: hash(stable),
  }
}
export function compare(expected, actual) {
  const changed = ['site', 'title', 'category', 'tags', 'stableHash'].filter(
    (k) => JSON.stringify(actual[k]) !== JSON.stringify(expected[k]),
  )
  return { ok: changed.length === 0, byteExact: actual.hash === expected.hash, changed }
}
export function checkPreviews(title, desktop, mobile, { images = 0, files = 0, media } = {}) {
  for (const [label, x] of [
    ['PC', desktop],
    ['모바일', mobile],
  ]) {
    check(
      x.title.includes(title) && x.width > 0 && (x.textLength > 0 || x.images || x.files),
      label + ' 본문 또는 제목 확인 필요',
    )
    check(x.textMatches === true, label + ' 미리보기 본문 불일치')
    if (media)
      check(
        media.length === x.images &&
          media.every(
            (m, i) => m.alt !== null && m.key === x.media?.[i]?.key && m.alt === x.media[i].alt,
          ),
        label + ' 사진 순서 또는 대체텍스트 불일치',
      )
    check(!x.layout?.clipped, label + ' 본문이 잘렸습니다')
    check(x.images >= images && x.files >= files, label + ' 첨부 누락')
    check(
      x.missing === 0 && x.unloaded === 0 && x.badFiles === 0 && x.overflow === false,
      label + ' 목차·첨부·가로 폭 확인 필요',
    )
  }
  check(desktop.width > mobile.width && mobile.width < 500, '모바일 미리보기 전환 실패')
  check(
    desktop.images === mobile.images && desktop.files === mobile.files,
    '미리보기 간 첨부 수 불일치',
  )
}
