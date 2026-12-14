import {
  visit,
  route,
  origin,
  requireThat as check,
  changeMode,
  click,
  cm,
  metadata,
} from './common.mjs'
import {
  hash,
  safeName,
  sameTags,
  validateDraft,
  insert,
  fingerprint,
  compare,
  checkPreviews,
} from './draft.mjs'
import { imageKeys, confirmImages, validateAlt, setImageAlt } from './images.mjs'
import { measure } from './layout.mjs'
import { isAbsolute } from 'node:path'
import { stat } from 'node:fs/promises'
const timeout = { timeout: 8000 }
// Resume only the draft begun in the same document. A reloaded draft is read-only.
export function writer(p, site, session = null) {
  let active = session
  const documentId = () => p.evaluate(() => performance.timeOrigin)
  site = origin(site)
  async function guard(title) {
    const url = await route(p, site, '/manage/newpost')
    check(
      url.searchParams.get('type') === 'post' &&
        url.searchParams.getAll('type').length === 1 &&
        [...url.searchParams.keys()].every((k) => ['type', 'returnURL'].includes(k)),
      '새 글 전용',
    )
    check(
      await p.evaluate(
        () =>
          ![...document.querySelectorAll('[role=dialog],dialog[open]')].some(
            (x) => x.offsetWidth && !x.classList.contains('mce-tinymce-inline'),
          ) &&
          document.querySelector('a.action')?.innerText.trim() === '임시저장' &&
          !!document.querySelector('a.count'),
      ),
      '편집기 상태 확인 필요',
    )
    const m = await metadata(p)
    if (title !== undefined) check(safeName(title) && title === m.title, '제목 불일치')
    return m
  }
  async function editing(title) {
    check(
      active &&
        !active.attempted &&
        active.site === site &&
        active.title === title &&
        active.documentId === (await documentId()),
      '이 탭에서 시작한 새 초안만 편집할 수 있습니다',
    )
    return guard(title)
  }
  async function blank() {
    const m = await guard()
    check(
      m.title === '' &&
        !m.tags.length &&
        m.category === '카테고리' &&
        (await p.evaluate(() => {
          const doc = document.querySelector('#editor-tistory_ifr')?.contentDocument
          return (
            !!doc?.body &&
            !doc.body.innerText.trim() &&
            !doc.querySelector('img,table,figure,iframe,hr,a') &&
            [...document.querySelectorAll('.CodeMirror')].every(
              (x) =>
                !x.CodeMirror?.getValue()
                  .replace(/<p[^>]*>(?:<br\s*\/?>)?<\/p>/gi, '')
                  .trim(),
            )
          )
        })),
      '기존 작업 또는 복구된 초안이 있습니다',
    )
  }
  async function open() {
    check(
      ['about:blank', 'chrome://newtab/', 'chrome://new-tab-page/'].includes(await p.url()),
      '새 작업 탭에서만 실행',
    )
    await visit(p, site, '/manage/post')
    await p.waitForSelector('#editor-mode-layer-btn-open', timeout)
    await blank()
    return metadata(p)
  }
  async function drafts(loadTitle) {
    if (loadTitle !== undefined) await blank()
    else await guard()
    const value = await p.evaluate(() => document.querySelector('a.count').innerText.trim())
    check(/^\d+$/.test(value), '임시저장 개수 확인 필요')
    const n = Number(value)
    await click(p, 'a.count', '임시저장 목록 열기')
    await p.waitForFunction(
      () =>
        !!document.querySelector('.wrap_save a.link_info') ||
        document.querySelector('.wrap_save')?.innerText.includes('임시저장된 글이 없습니다'),
      undefined,
      timeout,
    )
    const titles = await p.evaluate(() =>
      [...document.querySelectorAll('.wrap_save a.link_info')].map((a) => a.innerText.trim()),
    )
    if (loadTitle === undefined) {
      await click(p, '[role=dialog] button:text-is("취소")', '목록만 닫기')
      await p.waitForFunction(
        () =>
          ![...document.querySelectorAll('[role=dialog]')].some(
            (x) => x.offsetWidth && !x.classList.contains('mce-tinymce-inline'),
          ),
        undefined,
        timeout,
      )
      return {
        site,
        kind: 'drafts',
        captured: new Date().toISOString(),
        total: n,
        rows: titles.map((title) => ({ title })),
        complete: n === titles.length,
      }
    }
    const i = titles.indexOf(loadTitle)
    check(
      i !== -1 && titles.lastIndexOf(loadTitle) === i && titles.length === n,
      '정확히 일치하는 초안 한 건이 필요합니다',
    )
    await click(p, '.wrap_save a.link_info >> nth=' + i, '지정한 임시저장 글 불러오기')
    await p.waitForFunction(
      (t) =>
        ![...document.querySelectorAll('[role=dialog]')].some(
          (x) => x.offsetWidth && !x.classList.contains('mce-tinymce-inline'),
        ) && document.querySelector('.textarea_tit')?.value === t,
      loadTitle,
      timeout,
    )
    return guard(loadTitle)
  }
  async function begin(title) {
    check(safeName(title), '한 줄 제목 필요')
    await blank()
    const list = await drafts()
    check(
      list.complete && list.total < 100 && !list.rows.some((r) => r.title === title),
      '중복 제목 또는 미확인 목록',
    )
    await blank()
    await p.fill('textarea.textarea_tit', title)
    await guard(title)
    active = {
      site,
      title,
      before: list.total,
      documentId: await documentId(),
      images: 0,
      files: 0,
      requested: {},
      originals: [],
    }
    return active
  }
  async function category(title, name) {
    await editing(title)
    check(safeName(name), '실제 카테고리 이름이 필요합니다')
    await click(p, '#category-btn', '카테고리 목록 열기')
    const cat = await p.evaluate(
      (name) =>
        [...document.querySelectorAll('[role=option]')]
          .filter((x) => x.innerText.trim().replace(/^-\s*/, '') === name)
          .map((x) => x.id),
      name,
    )
    check(cat.length === 1 && /^category-item-[-\d]+$/.test(cat[0]), '카테고리 없음 또는 중복')
    await click(p, '#' + cat[0], '지정 카테고리 선택')
    const m = await guard(title)
    check(
      m.category === name || m.category === name.replace(/\s*\(비공개\)$/, ''),
      '카테고리 대조 필요',
    )
    return m.category
  }
  async function tags(title, names) {
    const m = await editing(title)
    check(
      Array.isArray(names) && names.every((s) => safeName(s) && !/[#,]/.test(s)),
      '태그 형식 오류',
    )
    const result = [...new Set([...m.tags, ...names])]
    check(result.length <= 10, '태그 개수 초과')
    for (const name of result.filter((s) => !m.tags.includes(s))) {
      await p.fill('input[name=tagText]', name)
      await p.press('input[name=tagText]', 'Enter')
    }
    const after = await guard(title)
    check(sameTags(after.tags, result), '태그 대조 실패')
    return after.tags
  }
  async function mode(title, name) {
    await editing(title)
    await changeMode(p, name)
    return name
  }
  async function inspect(html) {
    const result = await p.evaluate((h) => {
      const tpl = document.createElement('template')
      tpl.innerHTML = h
      const body = tpl.content,
        ids = [...body.querySelectorAll('[id]')].map((x) => x.id)
      const missing = [...body.querySelectorAll('a[href^="#"]')]
        .map((x) => decodeURIComponent(x.getAttribute('href').slice(1)))
        .filter((id) => !ids.includes(id))
      const rawImages = [...body.querySelectorAll('img')].map((el) => [
        el.getAttribute('src'),
        el.getAttribute('alt'),
      ])
      const bad = [...body.querySelectorAll('*')].some(
        (e) =>
          !/^(P|DIV|SPAN|BR|HR|H[1-6]|B|I|EM|U|S|STRONG|DEL|SUP|SUB|SMALL|MARK|A|UL|OL|LI|BLOCKQUOTE|PRE|CODE|TABLE|THEAD|TBODY|TR|TH|TD|FIGURE|FIGCAPTION|IMG|DETAILS|SUMMARY|RUBY|RT|RP|INS|STRIKE|COLGROUP|COL|CAPTION|TFOOT|DL|DT|DD)$/u.test(
            e.tagName,
          ) ||
          [...e.attributes].some(
            (a) =>
              /^on|^srcdoc$|^srcset$/i.test(a.name) ||
              (/^(href|src|xlink:href)$/i.test(a.name) &&
                !/^(https?:\/\/|#|\/(?!\/)|mailto:)/i.test(a.value)) ||
              (/^(?:href|src|data-src)$/i.test(a.name) &&
                /[?&](?:credential|signature|access_token)=/i.test(a.value)) ||
              (a.name === 'style' && /url\s*\(|expression\s*\(|@import/i.test(a.value)) ||
              (a.name === 'data-ke-type' && a.value === 'html'),
          ),
      )
      return {
        rawImages,
        bad,
        missing,
        ids: ids.length,
        duplicates: ids.length !== new Set(ids).size,
      }
    }, html)
    check(
      !result.bad && !result.missing.length && !result.duplicates,
      '허용되지 않은 HTML 또는 목차 오류',
    )
    const originals = imageKeys(site, result.rawImages)
    check(
      originals.every((i) => i.alt !== null),
      '이미지 대체텍스트가 없습니다. 장식용만 alt=""를 사용하세요',
    )
    return originals
  }
  async function stage(draft) {
    validateDraft(draft)
    await blank()
    await inspect(draft.html)
    const ticket = await begin(draft.title)
    if (draft.category) await category(draft.title, draft.category)
    if (draft.tags?.length) await tags(draft.title, draft.tags)
    await write(draft.title, draft.html)
    return ticket
  }
  async function write(title, html, options = {}) {
    await mode(title, 'HTML')
    const old = await cm(p)
    const value = insert(old, html, options)
    const originals = await inspect(value)
    await editing(title)
    check((await cm(p)) === old, '작업 중 본문이 변경되었습니다')
    await click(p, '.cm-s-tistory-html', 'HTML 본문 선택')
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await p.keyboard.paste(value)
    check((await cm(p)) === value, '붙여넣기 결과 불일치')
    active.originals = originals
    return { length: value.length, hash: hash(value) }
  }
  async function template(title, name) {
    await mode(title, '기본모드')
    const content = () =>
      p.evaluate(() => document.querySelector('#editor-tistory_ifr').contentDocument.body.innerHTML)
    const old = await content()
    await click(p, 'loc=role:button[name="더보기"]', '서식 메뉴 열기')
    await click(p, 'text="서식"', '저장된 서식 조회')
    check(safeName(name) && !name.includes('"'), '서식명 확인')
    await p.waitForSelector('a.link_info', timeout)
    const indexes = await p.evaluate(
      (label) =>
        [...document.querySelectorAll('a.link_info')].flatMap((a, i) =>
          a.innerText.trim() === label ? [i] : [],
        ),
      name,
    )
    check(indexes.length === 1, '서식이 없거나 이름이 중복됩니다')
    await click(p, 'a.link_info >> nth=' + indexes[0], '선택한 서식 적용')
    await p.waitForFunction(
      (old) =>
        ![...document.querySelectorAll('[role=dialog]')].some(
          (x) => x.offsetWidth && !x.classList.contains('mce-tinymce-inline'),
        ) && document.querySelector('#editor-tistory_ifr').contentDocument.body.innerHTML !== old,
      old,
      timeout,
    )
    return (await content()).length
  }
  async function spellcheck(title) {
    await mode(title, '기본모드')
    return click(p, 'loc=role:button[name="맞춤법"]', '맞춤법 검사 시작')
  }
  async function attach(title, files, { image = true } = {}) {
    check(Array.isArray(files) && files.length, '첨부 목록 필요')
    for (const file of files) {
      check(isAbsolute(file) && (await stat(file)).isFile(), '로컬 파일 절대 경로 필요')
      if (image) check(/\.(png|webp|gif|jpg|jpeg)$/i.test(file), '사진 형식 확인')
    }
    await mode(title, '기본모드')
    const result = []
    for (const file of files) {
      await editing(title)
      const selector = image ? 'figure img' : 'figure[data-ke-type=file]:not(:has(button))'
      const n = await p.evaluate(
        (s) =>
          document.querySelector('#editor-tistory_ifr').contentDocument.querySelectorAll(s).length,
        selector,
      )
      await click(p, 'loc=role:button[name="첨부"]', '첨부 파일 선택')
      const pending = p.waitForFileChooser({ timeout: 6000 })
      await click(p, image ? 'text="사진"' : 'text="파일"', '첨부 유형 선택')
      const chooser = await pending
      await editing(title)
      const r = await chooser.setFiles(file)
      check(!r.dialog, '업로드 안내 확인 필요')
      await p.waitForFunction(
        ({ n, selector, image }) => {
          const nodes = [
            ...document
              .querySelector('#editor-tistory_ifr')
              .contentDocument.querySelectorAll(selector),
          ]
          return (
            nodes.length === n + 1 &&
            (!image || nodes.every((x) => x.naturalWidth > 0)) &&
            /(^|\n)0개의 파일을 업로드 중입니다\./.test(document.body.innerText)
          )
        },
        { n, selector, image },
        { timeout: 20000 },
      )
      const key = image ? 'images' : 'files'
      active[key] = Math.max((active[key] || 0) + 1, n + 1)
      result.push(n + 1)
    }
    return result
  }
  async function alt(title, index, value) {
    validateAlt(value)
    await mode(title, '기본모드')
    return setImageAlt(p, site, active, index, value)
  }
  async function picture(
    title,
    index,
    { alt, caption, width, align, representative = false } = {},
  ) {
    if (alt !== undefined) validateAlt(alt)
    await mode(title, '기본모드')
    check(Number.isInteger(index) && index >= 0, '단일 사진 번호 확인')
    check(!align || ['alignLeft', 'alignCenter', 'alignRight'].includes(align), '정렬값 오류')
    check(width === undefined || (Number.isInteger(width) && width > 0), '너비는 양의 정수')
    const sel = 'figure[data-ke-type=image] img >> nth=' + index
    await p.hover(sel, { label: '단일 사진 선택 확인' })
    if (representative) {
      await p.waitForSelector('.mce-represent-image-btn', { state: 'visible', timeout: 3000 })
      if (
        !(await p.evaluate(() =>
          document.querySelector('.mce-represent-image-btn').classList.contains('active'),
        ))
      )
        await click(p, '.mce-represent-image-btn', '대표 이미지 선택')
      await p.waitForSelector('.mce-represent-image-btn.active', { timeout: 3000 })
    }
    if (alt !== undefined) await setImageAlt(p, site, active, index, alt, true)
    const result = await p.evaluate(
      ({ index, caption, width, align }) => {
        const d = document.querySelector('#editor-tistory_ifr').contentDocument
        const f = d.querySelectorAll('figure[data-ke-type=image]')[index],
          img = f.querySelector('img')
        if (caption !== undefined) {
          const c = f.querySelector('figcaption') || f.appendChild(d.createElement('figcaption'))
          c.textContent = caption
          c.style.display = ''
        }
        if (width) {
          img.width = width
          img.height = Math.round((width * img.naturalHeight) / img.naturalWidth)
        }
        if (align) f.dataset.keStyle = align
        f.dispatchEvent(new Event('input', { bubbles: true }))
        return {
          alt: img.alt,
          caption: f.querySelector('figcaption')?.textContent,
          width: img.width,
          align: f.dataset.keStyle,
        }
      },
      { index, caption, width, align },
    )
    await click(p, 'textarea.textarea_tit', '닫고 편집기 복귀')
    return { ...result, representative }
  }
  async function group(title, from, to) {
    await mode(title, '기본모드')
    const sel = 'figure[data-ke-type=image] img'
    const sizes = await p.evaluate(
      (s) =>
        [...document.querySelector('#editor-tistory_ifr').contentDocument.querySelectorAll(s)].map(
          (i) => [i.width, i.height],
        ),
      sel,
    )
    check(
      Number.isInteger(from) && Number.isInteger(to) && from !== to && sizes[from] && sizes[to],
      '단일 사진 번호 오류',
    )
    const [width, height] = sizes[to]
    const count = () =>
      p.evaluate(
        () =>
          document
            .querySelector('#editor-tistory_ifr')
            .contentDocument.querySelectorAll('figure[data-ke-type=imageGrid]').length,
      )
    const before = await count()
    await p.dragAndDrop(sel + ' >> nth=' + from, sel + ' >> nth=' + to, {
      targetPosition: { x: width - 8, y: Math.floor(height / 2) },
      label: '두 사진 나란히 묶기',
    })
    check((await count()) === before + 1, '그룹 변경을 직접 확인하세요')
    return before + 1
  }
  async function preview(title, { mobile = false } = {}) {
    await guard(title)
    await click(p, '#preview-btn', '스킨 미리보기')
    await p.waitForFunction(
      (t) => {
        const d = document.querySelector('iframe[srcdoc]')?.contentDocument
        return d?.title?.includes(t) && d.body && d.readyState !== 'loading'
      },
      title,
      { timeout: 16000 },
    )
    if (mobile) {
      await click(p, 'loc=role:button[name="Mobile"]', '모바일 화면 선택')
      await click(p, 'text="아이폰 X"', '모바일 크기 확인')
      await p.waitForFunction(
        () => document.querySelector('iframe[srcdoc]').offsetWidth < 500,
        undefined,
        timeout,
      )
    }
    const inspectPreview = () =>
      p.evaluate(() => {
        const f = document.querySelector('iframe[srcdoc]'),
          d = f.contentDocument
        const root =
          d.querySelector('.contents_style') || d.querySelector('.entry-content,.article-view')
        if (!root) throw Error('스킨 본문 영역 확인 필요')
        const imgs = [...root.querySelectorAll('img')]
        // Compare locally in the page. Return a boolean, never the rendered article.
        const source = document.querySelector('.cm-s-tistory-html')?.CodeMirror?.getValue()
        const original = document.createElement('template')
        const tokens = /\[##_[\s\S]*?_##\]/g
        original.innerHTML = (source || '').replace(tokens, '')
        const normalize = (s) => s.normalize('NFC').replace(/[\s\u200b\ufeff]/g, '')
        let rendered = root.innerText
        if (source?.match(tokens)) {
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
          imageRows: imgs.map((el) => [el.getAttribute('src'), el.getAttribute('alt')]),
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
    await click(p, 'loc=role:button[name="닫기"]', '미리보기 닫기')
    await p.waitForFunction(() => !document.querySelector('iframe[srcdoc]'), undefined, timeout)
    result.media = imageKeys(site, imageRows)
    return result
  }
  async function proof(title) {
    const m = await guard(title),
      s = await cm(p)
    check(s?.trim() && !/^<p[^>]*>(?:&nbsp;|<br\s*\/?>)?<\/p>$/.test(s.trim()), '비어 있는 HTML')
    await inspect(s)
    return fingerprint(site, m, s)
  }
  async function review(ticket) {
    const { title } = ticket
    check(active?.documentId === ticket.documentId && site === ticket.site, '다른 탭의 작업입니다')
    await editing(title)
    const requested = Object.entries(active.requested)
    let media = active.originals
    if (active.images || requested.length) {
      await mode(title, '기본모드')
      const rows = await p.evaluate(() =>
        [
          ...document.querySelector('#editor-tistory_ifr').contentDocument.querySelectorAll('img'),
        ].map((el) => [el.getAttribute('src'), el.getAttribute('alt')]),
      )
      media = imageKeys(site, rows)
      const planned = new Map([...active.originals.map((m) => [m.key, m.alt]), ...requested])
      check(
        planned.size === media.length &&
          media.every((m) => m.alt !== null && planned.get(m.key) === m.alt),
        '모든 사진에 대체텍스트를 지정하고 이미지 순서를 확인하세요',
      )
    }
    await mode(title, 'HTML')
    const expected = await proof(title)
    expected.media = media
    const desktop = await preview(title)
    const mobile = await preview(title, { mobile: true })
    checkPreviews(title, desktop, mobile, { ...active, media })
    check(hash(await cm(p)) === expected.hash, '미리보기 중 본문 변경')
    return { expected, desktop, mobile }
  }
  async function save(ticket, reviewed) {
    const { title, before } = ticket
    await editing(title)
    check(
      site === ticket.site &&
        Number.isInteger(before) &&
        before === active.before &&
        active.documentId === ticket.documentId,
      '다른 탭 또는 저장 기준 불일치',
    )
    const { expected: seen, desktop, mobile } = reviewed || (await review(ticket))
    check(Array.isArray(seen.media), '사진 검토 정보가 없습니다. 다시 검토하세요')
    checkPreviews(title, desktop, mobile, { ...active, media: seen.media })
    await mode(title, 'HTML')
    const list = await drafts()
    check(
      list.complete && list.total === before && !list.rows.some((x) => x.title === title),
      '중복 또는 목록 변경. 저장 중단',
    )
    const expected = await proof(title)
    expected.media = seen.media
    const matches = compare(seen, expected)
    check(matches.ok && matches.byteExact, '미리보기 이후 내용 변경. 다시 검토하세요')
    check(
      !/\[##_(?:Image\w*|File)\|[^|]*undefined/i.test(await cm(p)),
      '첨부 경로에 undefined가 있습니다',
    )
    check(
      await p.evaluate(
        () =>
          document.querySelectorAll('a.action').length === 1 &&
          document.querySelector('a.action').textContent.trim() === '임시저장' &&
          document.querySelector('a.action').getAttribute('href') === '#' &&
          /(^|\n)0개의 파일을 업로드 중입니다\./.test(document.body.innerText),
      ),
      '저장 버튼 또는 업로드 상태 불명확',
    )
    await editing(title)
    check(hash(await cm(p)) === expected.hash, '저장 직전 본문 변경')
    active.attempted = true
    ticket.attempted = true
    const r = await click(p, 'a.action:text-is("임시저장")', '임시저장 한 번 실행')
    check(!r.dialog, '저장 안내 확인 필요. 다시 누르지 마세요')
    await p.waitForFunction(
      (n) => Number(document.querySelector('a.count')?.innerText) === n,
      before + 1,
      { timeout: 15000 },
    )
    return expected
  }
  async function verify(expected) {
    check(expected.site === site, '블로그 불일치')
    await drafts(expected.title)
    await changeMode(p, 'HTML')
    await p.waitForFunction(
      () => {
        const value = document.querySelector('.cm-s-tistory-html')?.CodeMirror?.getValue()?.trim()
        return !!value && !/^<p[^>]*>(?:&nbsp;|<br\s*\/?>)?<\/p>$/.test(value)
      },
      undefined,
      timeout,
    )
    const actual = await proof(expected.title)
    const result = { ...compare(expected, actual), actual }
    if (expected.media?.length) {
      const desktop = await preview(expected.title)
      const mobile = await preview(expected.title, { mobile: true })
      const altOk =
        confirmImages(expected.media, desktop.media) && confirmImages(expected.media, mobile.media)
      if (!altOk) result.changed.push('imageAltOrOrder')
      try {
        checkPreviews(expected.title, desktop, mobile, { media: expected.media })
      } catch {
        result.ok = false
        if (altOk) result.changed.push('preview')
      }
      result.altOk = altOk
    }
    return result
  }
  return {
    open,
    blank,
    drafts,
    begin,
    stage,
    review,
    category,
    tags,
    mode,
    write,
    template,
    spellcheck,
    attach,
    picture,
    alt,
    group,
    preview,
    proof,
    save,
    verify,
  }
}
