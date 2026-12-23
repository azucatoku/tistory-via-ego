// Self-contained callback, shared by a public page, the editor preview and local test frames.
export function measure({ target = 'article' } = {}) {
  const frame =
    target === 'preview' ? 'iframe[srcdoc]' : target === 'local' ? 'iframe[data-tc-lab]' : null
  const d = frame ? document.querySelector(frame)?.contentDocument : document
  const root =
    d?.querySelector('.contents_style') ||
    d?.querySelector('.tc-article,.entry-content,.article-view')
  if (!root) throw Error('본문 영역 확인 필요')
  const win = d.defaultView
  const style = (el) => win.getComputedStyle(el)
  const all = (s) => [...root.querySelectorAll(s)]
  const stats = {
    viewport: d.documentElement.clientWidth,
    overflow: d.documentElement.scrollWidth > d.documentElement.clientWidth + 2,
    missingAlt: 0,
    emptyAlt: 0,
    missingNames: 0,
    headingSkips: 0,
    tableHeaders: 0,
    clipped: 0,
    lowContrast: 0,
    contrastUnknown: 0,
    contrastChecked: 0,
    contrastAssumed: 0,
    lowContrastAt: [],
  }
  // Nothing painted behind the text means the browser canvas shows through. It is white unless
  // the page opts into a dark scheme. Count these separately, because a parent frame may differ.
  const dark =
    /dark/.test(style(d.documentElement).colorScheme || '') &&
    !!win.matchMedia?.('(prefers-color-scheme: dark)').matches
  for (const img of all('img')) {
    if (!img.hasAttribute('alt')) stats.missingAlt++
    else if (!img.alt.trim()) stats.emptyAlt++
  }
  for (const el of all('a[href],button,summary')) {
    const label = (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .some((id) => d.getElementById(id)?.textContent.trim())
    if (
      !label &&
      !el.innerText.trim() &&
      !el.getAttribute('aria-label')?.trim() &&
      !el.querySelector('img[alt]:not([alt=""])') &&
      !el.title
    )
      stats.missingNames++
  }
  let heading = 0
  for (const h of all('h1,h2,h3,h4,h5,h6')) {
    const level = Number(h.tagName[1])
    if (heading && level > heading + 1) stats.headingSkips++
    heading = level
  }
  stats.tableHeaders = all('table:not([role="presentation"])').filter(
    (t) => !t.querySelector('th'),
  ).length
  const rgb = (s) => {
    const m = s.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/)
    if (!m) return null
    const [r, g, b] = m
      .slice(1)
      .map(Number)
      .map((v) => v / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  // Restrict contrast estimates to visible text over solid, opaque sRGB backgrounds.
  for (const el of [root, ...all('*')]) {
    if (!el.getClientRects().length) continue
    const c = style(el)
    if (c.visibility !== 'visible') continue
    // A link card shortens a long title with an ellipsis on purpose.
    if (
      !el.closest('.og-block,[data-ke-type=opengraph]') &&
      el.clientWidth > 0 &&
      el.scrollWidth > el.clientWidth + 2 &&
      ['hidden', 'clip'].includes(c.overflowX)
    )
      stats.clipped++
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue
    const fg = rgb(c.color)
    let bg = null,
      unknown = false
    for (let a = el; a; a = a.parentElement) {
      const ac = style(a)
      if (Number(ac.opacity) < 1 || ac.filter !== 'none' || ac.mixBlendMode !== 'normal')
        unknown = true
      if (bg === null) {
        if (ac.backgroundImage !== 'none') unknown = true
        if (ac.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          bg = rgb(ac.backgroundColor)
          if (bg === null) unknown = true
        }
      }
    }
    if (bg === null && !unknown && !dark) {
      bg = 1
      if (fg !== null) stats.contrastAssumed++
    }
    if (fg === null || bg === null || unknown) {
      stats.contrastUnknown++
      continue
    }
    const size = parseFloat(c.fontSize),
      large = size >= 24 || (size >= 18.667 && Number(c.fontWeight) >= 700)
    stats.contrastChecked++
    if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) < (large ? 3 : 4.5)) {
      stats.lowContrast++
      // A few words are enough to find the place.
      const words = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 14)
      if (stats.lowContrastAt.length < 3 && !stats.lowContrastAt.includes(words))
        stats.lowContrastAt.push(words)
    }
  }
  return stats
}

// Self-contained as well. Reduce editor HTML or the open preview to one sequence of text, photos
// and videos. Equal text and equal photo order can still hide a photo under the wrong heading.
export function outline({ html, target, links = false }) {
  const normalize = (s) => s.normalize('NFC').replace(/[\s\u200b\ufeff]/g, '')
  // Uploads keep these two path segments in the editor and in the preview.
  const upload = (src) => /(?:kage@|\/dna\/)([^/]+\/[^/]+)\//.exec(src || '')?.[1]
  const decode = (s) => {
    const t = document.createElement('textarea')
    t.innerHTML = s
    return t.value
  }
  let comparable = true
  const attached = []
  const describe = (token) => {
    const kind = /^\[##_(\w+)\|/.exec(token)?.[1]
    if (kind === 'Image') {
      let caption = ''
      try {
        caption = JSON.parse(token.split('|').slice(4).join('|').slice(0, -4)).caption || ''
      } catch {
        comparable = false
      }
      return [
        ['img', upload(token)],
        ['text', decode(caption)],
      ]
    }
    if (kind === 'ImageGrid')
      return [...token.matchAll(/kage@[^/]+\/[^/]+\//g)].map((m) => ['img', upload(m[0])])
    if (kind === 'ImageSlide') return [['slide', '']]
    if (kind === 'File') return [['file', '']]
    comparable = false
    return []
  }
  let top, textMatches
  if (target === 'preview') {
    const d = document.querySelector('iframe[srcdoc]')?.contentDocument
    top = d?.querySelector('.contents_style') || d?.querySelector('.entry-content,.article-view')
    if (!top) throw Error('스킨 본문 영역 확인 필요')
    // Some skins split "01. Title" into two spans and omit the separator. Restore
    // only the source prefix on a detached copy for BOTH text and media order.
    // Skins also give headings without an id one of their own, such as toc-1.
    const original = document.createElement('template')
    const tokens = /\[##_[\s\S]*?_##\]/g
    original.innerHTML = (html || '').replace(tokens, '')
    original.content.querySelectorAll('figure[data-ke-type=opengraph],figure.og-block').forEach((el) => el.remove())
    const headings = original.content.querySelectorAll('h3')
    const copy = top.cloneNode(true)
    const rendered = copy.querySelectorAll('h3')
    let restored = false
    if (headings.length === rendered.length) rendered.forEach((h, i) => {
      const [badge, title] = h.children
      const source = headings[i]
      const prefix = source.textContent.match(/^\s*(\d{1,3}|[A-Z]|번외)([.．])\s+(?=\S)/u)
      if (!prefix || (source.id && source.id !== h.id) || h.children.length !== 2 ||
          !badge.matches('span') || badge.childElementCount || !title.matches('span') ||
          normalize(badge.textContent) !== prefix[1].padStart(/^\d+$/.test(prefix[1]) ? 2 : 1, '0') ||
          normalize(title.textContent) !== normalize(source.textContent.slice(prefix[0].length))) return
      badge.textContent = prefix[0]
      restored = true
    })
    if (restored) top = copy
    let text = top.innerText
    if (restored || html?.match(tokens) || top.querySelector('.og-block,[data-ke-type=opengraph]')) {
      // Ignore generated labels and sizes only in the text check. The outline
      // below still checks captions and the positions of the actual attachments.
      const plain = top.cloneNode(true)
      plain.querySelectorAll(
        'script,style,noscript,template,figure.imageblock,figure.imagegridblock,figure.imageslideblock,.fileblock,figure[data-ke-type],figure.og-block',
      ).forEach((el) => el.remove())
      text = plain.textContent
    }
    textMatches = !!html && normalize(original.content.textContent) === normalize(text)
  } else {
    const t = document.createElement('template')
    t.innerHTML = html.replace(
      /\[##_[\s\S]*?_##\]/g,
      (token) => '<i data-tc-token="' + (attached.push(describe(token)) - 1) + '"></i>',
    )
    top = t.content
  }
  const out = []
  const add = ([kind, value]) => {
    if (kind !== 'text') return out.push([kind, value])
    const text = normalize(value)
    if (text && out.at(-1)?.[0] === 'text') out.at(-1)[1] += text
    else if (text) out.push(['text', text])
  }
  const go = (n) => {
    if (n.nodeType === 3) return add(['text', n.nodeValue])
    if (n.nodeType === 1) {
      if (n.matches('script,style,noscript,template,.og-block,[data-ke-type=opengraph]')) return
      if (n.dataset.tcToken) return attached[n.dataset.tcToken].forEach(add)
      if (n.matches('.fileblock')) return add(['file', ''])
      if (n.matches('.imageslideblock')) return add(['slide', ''])
      if (n.tagName === 'FIGCAPTION' && n.closest('.imagegridblock')) return
      const src = n.getAttribute('src')
      if (n.tagName === 'IMG') return add(['img', upload(src) || src])
      if (n.tagName === 'IFRAME')
        return add(['video', /\/embed\/([\w-]{11})/.exec(src || '')?.[1] || src])
      if (links && n.tagName === 'A') add(['link', n.getAttribute('href') || ''])
    }
    n.childNodes.forEach(go)
  }
  go(top)
  const grid = [...top.querySelectorAll('table')].map((t) =>
    [...t.rows].map((row) => [...row.cells].map((c) =>
      [c.tagName, c.rowSpan, c.colSpan, c.textContent.normalize('NFC').replace(/\s+/g, ' ').trim()],
    )),
  )
  return { items: JSON.stringify(out), comparable, grid: JSON.stringify(grid), textMatches }
}

// A fresh, empty agent tab only. Never render the original skin or run supplied scripts.
export async function widths(p, html, css = '', sizes = [320, 375, 768, 1280]) {
  if (
    (await p.url()) !== 'about:blank' ||
    typeof html !== 'string' ||
    !html.trim() ||
    typeof css !== 'string' ||
    !Array.isArray(sizes) ||
    !sizes.length ||
    sizes.length > 10 ||
    sizes.some((n) => !Number.isInteger(n) || n < 240 || n > 3840)
  )
    throw Error('빈 탭과 화면 폭 확인 필요')
  const result = []
  for (const size of sizes) {
    await p.evaluate(
      async ({ html, css, size }) => {
        if (location.href !== 'about:blank' || document.body.children.length)
          throw Error('전용 빈 탭 필요')
        const frame = document.createElement('iframe')
        frame.setAttribute('sandbox', 'allow-same-origin')
        frame.setAttribute('data-tc-lab', '')
        frame.style.cssText = 'border:0;width:' + size + 'px;height:900px'
        const ready = new Promise((resolve) => (frame.onload = resolve))
        frame.srcdoc =
          "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><body>"
        document.body.append(frame)
        await ready
        const d = frame.contentDocument,
          style = d.createElement('style')
        style.textContent = 'body {background:#fff;color:#222}\n' + css
        d.head.append(style)
        const root = d.createElement('div')
        root.className = 'tc-article contents_style'
        const tpl = d.createElement('template')
        tpl.innerHTML = html
        // Keep dimensions but disable resources, links, event handlers and custom elements.
        for (const el of [...tpl.content.querySelectorAll('*')]) {
          if (
            !/^(?:P|DIV|SPAN|BR|HR|H[1-6]|B|I|EM|U|S|STRONG|DEL|SUP|SUB|SMALL|MARK|A|UL|OL|LI|BLOCKQUOTE|PRE|CODE|TABLE|THEAD|TBODY|TR|TH|TD|FIGURE|FIGCAPTION|IMG|DETAILS|SUMMARY|RUBY|RT|RP|INS|STRIKE|COLGROUP|COL|CAPTION|TFOOT|DL|DT|DD)$/.test(
              el.tagName,
            )
          ) {
            el.remove()
            continue
          }
          for (const a of [...el.attributes]) {
            if (a.name === 'href' && el.tagName === 'A') el.setAttribute('href', '#')
            else if (
              !/^(?:id|class|style|lang|dir|width|height|alt|title|role|open|colspan|rowspan|scope|tabindex|aria-[\w-]+|data-ke-[\w-]+)$/.test(
                a.name,
              )
            )
              el.removeAttribute(a.name)
          }
        }
        root.append(tpl.content)
        d.body.append(root)
      },
      { html, css, size },
    )
    try {
      const r = await p.evaluate(measure, { target: 'local' })
      if (Math.abs(r.viewport - size) > 20) throw Error('검사 폭 적용 실패')
      result.push({ ...r, requested: size })
    } finally {
      await p.evaluate(() => document.querySelector('iframe[data-tc-lab]')?.remove())
    }
  }
  return result
}
