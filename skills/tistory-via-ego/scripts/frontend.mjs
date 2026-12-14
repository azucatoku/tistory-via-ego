/** Offline checks for a post body or a Tistory skin. Nothing is rendered, run or fetched. */
import { VIDEO } from './draft.mjs'
import { read, VOID } from './html.mjs'

const BODY = '[##_article_rep_desc_##]'
const TOKEN = /\[##_[A-Za-z0-9_.-]+?_##\]/g
const GROUP = /<(\/?)(s_[\w.-]+)\b[^>]*>/gi
const RISKY = new Set(
  'script object embed iframe form input button style link meta base svg math template body html head'.split(
    ' ',
  ),
)
const PLAYER = new Set(['src', 'width', 'height', 'title', 'frameborder', 'allowfullscreen'])
// Hints only. Cascading, breakpoints and computed contrast need a layout.
const CSS = [
  [/(?<![-\w])(?:min-)?width\s*:\s*(?:3[2-9]\d|[4-9]\d{2}|\d{4,})px/gi, 'fixed_width'],
  [/outline\s*:\s*(?:none|0)\b/gi, 'check_focus'],
  [/overflow-x\s*:\s*(?:hidden|clip)\b/gi, 'clipped_overflow'],
  [/(?:@import\b|url\(\s*['"]?(?:https?:)?\/\/)/gi, 'remote_css'],
]
const lines = (s) => s.split('\n').length - 1

function scan(html, skin) {
  const issues = [],
    ids = new Map(),
    anchors = [],
    headings = [],
    tables = [],
    stack = [],
    markers = [],
    bindings = [],
    images = {},
    seen = {}
  let slots = 0
  const issue = (code, level, line) => issues.push({ code, level, line })
  const count = (map, key) => (map[key] = (map[key] ?? 0) + 1)
  const css = (text, first) => {
    for (const [pattern, code] of CSS)
      for (const m of text.matchAll(pattern))
        issue(code, 'warning', first + lines(text.slice(0, m.index)))
  }
  const tokens = (value, where) => {
    for (const [token] of value.matchAll(TOKEN)) {
      bindings.push([token, where])
      if (token === BODY && where === 'text') slots++
    }
  }
  // A conditional Tistory tag may sit between ordinary attributes. Check it first, then blank it
  // without moving any line.
  const groups = (source) => {
    const blank = (s) => s.replace(/[^\r\n]/g, ' ')
    const text = source.replace(/<!--[\s\S]*?-->/g, blank)
    const open = []
    for (const m of text.matchAll(new RegExp(GROUP.source + '|' + TOKEN.source, 'gi'))) {
      const line = () => lines(text.slice(0, m.index)) + 1
      if (m[2] === undefined) {
        markers.push(['token', m[0], [...open]])
        const inside = ['s_article_rep', 's_page_rep', 's_notice_rep', 's_article_protected']
        if (m[0] === BODY && !inside.some((x) => open.includes(x)))
          issue('body_outside_article', 'error', line())
        continue
      }
      const tag = m[2].toLowerCase()
      markers.push([m[1] ? 'close' : 'open', tag])
      if (!m[1]) {
        if (tag === 's_t3') count(seen, tag)
        open.push(tag)
      } else if (open.pop() !== tag) issue('unbalanced_group', 'error', line())
    }
    if (open.length) issue('unbalanced_group', 'error', 1)
    return text.replace(GROUP, blank)
  }
  const last = read(skin ? groups(html) : html, {
    start(tag, attributes, line) {
      const a = Object.fromEntries(attributes)
      const fault = (code, level = 'error') => issue(code, level, line)
      const softer = skin ? 'warning' : 'error'
      const [parent, type] = stack.at(-1) ?? []
      const video =
        tag === 'iframe' &&
        parent === 'figure' &&
        type === 'video' &&
        VIDEO.test(a.src ?? '') &&
        Object.keys(a).every((k) => PLAYER.has(k))
      if (!VOID.has(tag)) stack.push([tag, a['data-ke-type']])
      count(seen, tag)
      if (skin) {
        for (const [k, v] of attributes) tokens(v ?? '', tag + '.' + k)
        if (tag === 'html' && !a.lang?.trim()) fault('html_lang', 'warning')
        if (tag === 'meta' && a.name?.toLowerCase() === 'viewport') {
          count(seen, 'viewport')
          const setting = (a.content ?? '').toLowerCase()
          if (!/width\s*=\s*device-width/.test(setting)) fault('viewport_width', 'warning')
          if (
            /user-scalable\s*=\s*(?:no|0)\b|maximum-scale\s*=\s*1(?:\.0+)?(?:,|\s|$)/.test(setting)
          )
            fault('zoom_restricted', 'warning')
        }
        if (tag === 'link' && /(?:^|\/)style\.css(?:[?#]|$)/.test(a.href ?? ''))
          count(seen, 'style_link')
      } else if ((RISKY.has(tag) && !video) || tag.startsWith('s_')) fault('not_article_markup')
      if (Object.keys(a).length !== attributes.length) fault('duplicate_attribute')
      for (const [k, value] of attributes) {
        const v = value ?? ''
        if (/^on|^srcdoc$|^srcset$/.test(k) || (k === 'data-ke-type' && v === 'html'))
          fault('active_attribute', softer)
        if (/^(?:href|src|data-src|xlink:href)$/.test(k)) {
          if (/^(?:javascript|vbscript|data):/i.test(v.replace(/\s/g, ''))) fault('unsafe_url')
          if (/[?&](?:credential|signature|access_token)=/i.test(v)) fault('temporary_url')
          if (/^http:\/\//i.test(v)) fault('mixed_content', 'warning')
        }
        if (k === 'style') {
          if (!skin && /url\s*\(|expression\s*\(|@import/i.test(v)) fault('active_style')
          css(v, line)
        }
      }
      if (a.id && !a.id.match(TOKEN)) {
        ids.set(a.id, (ids.get(a.id) ?? 0) + 1)
        if (ids.get(a.id) > 1) fault('duplicate_id', softer)
      }
      if (tag === 'a') {
        if (a.href?.startsWith('#') && !skin) anchors.push([a.href.slice(1), line])
        if (a.target === '_blank' && !(a.rel ?? '').split(/\s+/).includes('noopener'))
          fault('new_window_rel', 'warning')
      }
      if (tag === 'img') {
        if (a.alt === undefined || a.alt === null) {
          count(images, 'missing')
          fault('missing_alt', softer)
        } else if (a.alt === '') {
          count(images, 'empty')
          fault('confirm_decorative', 'warning')
        } else if (!a.alt.trim()) fault('blank_alt')
        else count(images, 'described')
        if (!a.src && !a['data-src'] && !a.srcset) fault('missing_src')
        if (!a.width || !a.height) fault('image_dimensions', 'warning')
      }
      if (tag === 'iframe' && !a.title) fault('iframe_title', 'warning')
      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag[1])
        if (!skin && level === 1) fault('body_h1', 'warning')
        if (headings.length && level > headings.at(-1) + 1) fault('heading_jump', 'warning')
        headings.push(level)
      }
      if (tag === 'table') tables.push({ line })
      if (tables.length && (tag === 'caption' || tag === 'th')) tables.at(-1)[tag] = true
    },
    end(tag) {
      const at = stack.findLastIndex(([x]) => x === tag)
      if (at !== -1) stack.length = at
      if (tag !== 'table' || !tables.length) return
      const table = tables.pop()
      if (!table.caption) issue('table_caption', 'warning', table.line)
      if (!table.th) issue('table_headers', 'warning', table.line)
    },
    text(value, line, raw) {
      if (skin) tokens(value, raw ? stack.at(-1)?.[0] : 'text')
    },
  })
  if (tables.length) issue('unclosed_table', 'error', last)
  return { issues, ids, anchors, headings, markers, bindings, images, seen, slots, last, css }
}
const told = ({ issues, images, headings, slots, markers }) => ({
  passed: !issues.some((x) => x.level === 'error'),
  issues,
  images,
  headings,
  body_slots: slots,
  markers: markers.length,
})

export function checkArticle(html) {
  const s = scan(html, false)
  const name = (x) => {
    try {
      return decodeURIComponent(x)
    } catch {
      return x
    }
  }
  for (const [id, line] of s.anchors)
    if (s.ids.get(name(id)) !== 1) s.issues.push({ code: 'broken_anchor', level: 'error', line })
  const whole = (code) => s.issues.push({ code, level: 'error', line: s.last })
  if (!html.trim()) whole('empty_article')
  if (html.includes('[##_')) whole('editor_tokens_in_new_article')
  return told(s)
}
export function checkSkin(html, { css = '', base } = {}) {
  const s = scan(html, true)
  const whole = (code, level = 'warning') => s.issues.push({ code, level, line: s.last })
  if (s.seen.s_t3 !== 1) whole('s_t3_count', 'error')
  if (!s.slots) whole('missing_article_body', 'error')
  if (!s.seen.viewport) whole('missing_viewport')
  if (!s.seen.style_link) whole('check_css_link')
  if (!s.seen.title) whole('missing_title')
  if (base !== undefined) {
    const other = scan(base, true)
    const same = (k) => JSON.stringify(other[k]) === JSON.stringify(s[k])
    if (!same('markers') || !same('bindings')) whole('skin_markers_changed', 'error')
  }
  s.css(css, 1)
  return told(s)
}
