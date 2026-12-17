import { click, cm } from './common.mjs'
import { imageKeys } from './images.mjs'
import { measure, outline } from './layout.mjs'

const timeout = { timeout: 8000 }
/**
 * Open the skin preview of the post in this editor tab, read it and close it again. A photo that
 * was uploaded a moment ago may fail to appear once, and only asking for it again helps.
 */
export async function showPreview(p, site, title, { mobile = false } = {}) {
  const first = await look(p, site, title, mobile)
  return first.unloaded || first.overflow ? look(p, site, title, mobile) : first
}
async function look(p, site, title, mobile) {
  // The title arrives before the article does. The page may also be drawn a second time, and
  // always is after switching to mobile. Read it once the same page has stayed for a moment.
  const drawn = async (narrow) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      await appeared(narrow)
      const mark = String(Math.random())
      const same = (set) =>
        p.evaluate(
          ({ mark, set }) => {
            const d = document.querySelector('iframe[srcdoc]')?.contentDocument?.documentElement
            if (set && d) d.dataset.tcDrawn = mark
            return d?.dataset.tcDrawn === mark
          },
          { mark, set },
        )
      await same(true)
      await new Promise((r) => setTimeout(r, 400))
      if (await same(false)) return
    }
    throw Error('미리보기가 계속 다시 그려집니다')
  }
  const appeared = (narrow) =>
    p.waitForFunction(
      ({ title, narrow }) => {
        const f = document.querySelector('iframe[srcdoc]'),
          d = f?.contentDocument
        const root = d?.querySelector('.contents_style,.entry-content,.article-view')
        return (
          !!root &&
          d.title.includes(title) &&
          d.readyState !== 'loading' &&
          (!narrow || f.offsetWidth < 500)
        )
      },
      { title, narrow },
      { timeout: 16000 },
    )
  await click(p, '#preview-btn', '스킨 미리보기')
  await drawn(false)
  if (mobile) {
    const desktop = (set) =>
      p.evaluate((set) => {
        const d = document.querySelector('iframe[srcdoc]')?.contentDocument?.documentElement
        if (set && d) d.dataset.tcDesktop = '1'
        return d?.dataset.tcDesktop === '1'
      }, set)
    await desktop(true)
    await click(p, 'loc=role:button[name="Mobile"]', '모바일 화면 선택')
    await click(p, 'text="아이폰 X"', '모바일 크기 확인')
    // Wait for the desktop page to go. It has always gone, but a page that stays is readable too.
    for (const end = Date.now() + 2500; (await desktop(false)) && Date.now() < end; )
      await new Promise((r) => setTimeout(r, 50))
    await drawn(true)
  }
  const inspectPreview = () =>
    p.evaluate(() => {
      const f = document.querySelector('iframe[srcdoc]'),
        d = f.contentDocument
      const root =
        d.querySelector('.contents_style') || d.querySelector('.entry-content,.article-view')
      if (!root) throw Error('스킨 본문 영역 확인 필요')
      const og = 'figure[data-ke-type=opengraph],figure.og-block'
      const imgs = [...root.querySelectorAll('img')].filter((img) => !img.closest(og))
      const linkCards = [...root.querySelectorAll(og)].map((el) => {
        const link = el.querySelector('a[href]')
        return link && link.textContent.trim() ? link.href : null
      })
      const bareCardUrl = [...root.querySelectorAll('p')].some((el) => {
        const value = el.textContent.trim()
        return !el.closest(og) && URL.canParse(value) && linkCards.includes(new URL(value).href)
      })
      // Compare locally in the page. Return a boolean, never the rendered article.
      const source = document.querySelector('.cm-s-tistory-html')?.CodeMirror?.getValue()
      const original = document.createElement('template')
      const tokens = /\[##_[\s\S]*?_##\]/g
      original.innerHTML = (source || '').replace(tokens, '')
      original.content.querySelectorAll(og).forEach((el) => el.remove())
      const normalize = (s) => s.normalize('NFC').replace(/[\s\u200b\ufeff]/g, '')
      let rendered = root.innerText
      if (source?.match(tokens) || linkCards.length) {
        // Tistory generates labels, captions and file sizes for these tokens.
        const clone = root.cloneNode(true)
        clone
          .querySelectorAll(
            'script,style,noscript,template,figure.imageblock,figure.imagegridblock,figure.imageslideblock,.fileblock,figure[data-ke-type],figure.og-block',
          )
          .forEach((x) => x.remove())
        rendered = clone.textContent
      }
      const textMatches =
        !!source && normalize(original.content.textContent) === normalize(rendered)
      return {
        title: d.title,
        width: f.offsetWidth,
        textLength: root.innerText.length,
        textMatches,
        linkCards,
        bareCardUrl,
        videos: root.querySelectorAll('iframe').length,
        imageRows: imgs.map((el) => [el.getAttribute('src'), el.getAttribute('alt')]),
        imageLinks: imgs.map((img) => {
          const a = img.closest('a[href]')
          return a?.target === '_blank' ? a.href : null
        }),
        images: imgs.length,
        unloaded: imgs.filter((x) => !x.complete || !x.naturalWidth).length,
        files: root.querySelectorAll('.fileblock').length,
        badFiles: [...root.querySelectorAll('.fileblock')].filter((el) => {
          const a = el.querySelector('a[href]')
          return !a?.getAttribute('href') || a.href.includes('undefined')
        }).length,
        overflow: d.documentElement.scrollWidth > d.documentElement.clientWidth + 2,
        missing: [...root.querySelectorAll('a[href^="#"]')].filter(
          (x) =>
            x.hash &&
            ![...root.querySelectorAll('[id]')].some(
              (el) => el.id === decodeURIComponent(x.hash.slice(1)),
            ),
        ).length,
      }
    })
  if ((await inspectPreview()).unloaded) {
    await p.evaluate(() =>
      document
        .querySelector('iframe[srcdoc]')
        .contentDocument.querySelectorAll(
          '.contents_style img,.entry-content img,.article-view img',
        )
        .forEach((x) => (x.loading = 'eager')),
    )
    await p
      .waitForFunction(
        () =>
          [
            ...document
              .querySelector('iframe[srcdoc]')
              .contentDocument.querySelectorAll(
                '.contents_style img,.entry-content img,.article-view img',
              ),
          ].every((x) => x.complete && x.naturalWidth),
        undefined,
        { timeout: 6500 },
      )
      .catch(() => {})
  }
  const { imageRows, ...result } = await inspectPreview()
  result.layout = await p.evaluate(measure, { target: 'preview' })
  const wanted = await p.evaluate(outline, { html: await cm(p) })
  const shown = await p.evaluate(outline, { target: 'preview' })
  result.flow = shown.items
  result.flowMatches = wanted.comparable ? wanted.items === shown.items : result.textMatches
  result.tablesMatch = wanted.grid === shown.grid
  await click(p, 'loc=role:button[name="닫기"]', '미리보기 닫기')
  await p.waitForFunction(() => !document.querySelector('iframe[srcdoc]'), undefined, timeout)
  result.media = imageKeys(site, imageRows)
  return result
}
