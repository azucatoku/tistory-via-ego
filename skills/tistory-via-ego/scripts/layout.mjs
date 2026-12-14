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
  }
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
    if (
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
    if (fg === null || bg === null || unknown) {
      stats.contrastUnknown++
      continue
    }
    const size = parseFloat(c.fontSize),
      large = size >= 24 || (size >= 18.667 && Number(c.fontWeight) >= 700)
    stats.contrastChecked++
    if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) < (large ? 3 : 4.5))
      stats.lowContrast++
  }
  return stats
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
