import {
  visit,
  route,
  origin,
  requireThat as check,
  addTags,
  changeMode,
  click,
  cm,
  metadata,
  assertNoDialog,
  autosavedAt,
  dialogFailure,
  failure,
  pendingDialog,
  pickCategory,
  READY,
} from './common.mjs'
import {
  hash,
  safeName,
  sameTags,
  validateDraft,
  insert,
  keepEmphasis,
  weave,
  sketch,
  isBeginning,
  VIDEO,
  fingerprint,
  compare,
  checkPreviews,
} from './draft.mjs'
import { imageKeys, confirmImages, decorative, validateAlt, validateImageLink, setImageAlt } from './images.mjs'
import { outline } from './layout.mjs'
import { showPreview } from './preview.mjs'
import { allowed, checkOptions, choose, closePanel, fillPanel, openPanel, press, readPanel, typeHtml } from './publish.mjs'
import { basename, isAbsolute } from 'node:path'
import { stat } from 'node:fs/promises'
const timeout = { timeout: 8000 }
// Tistory offers to restore an autosave up to about 0.6 seconds after the editor is ready.
const SETTLE = 1500
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
// Resume only the draft begun in the same document. A reloaded draft is read-only.
// The document itself records whether it may be written to, because a ticket can be copied.
// editId names a published post. Its edit screen is then the only page this writer accepts.
export function writer(p, site, session = null, editId = null) {
  let active = session
  // True once this tab may hold typed text. Such a tab is never closed as if it were empty.
  let touched = !!session
  const documentId = () => p.evaluate(() => performance.timeOrigin)
  const role = () => p.evaluate(() => document.documentElement.dataset.tcRole ?? null)
  const setRole = (role, keep) =>
    p.evaluate(
      ({ role, keep }) => {
        const { dataset } = document.documentElement
        dataset.tcRole = role
        if (keep) dataset.tcKeep = keep
      },
      { role, keep },
    )
  site = origin(site)
  async function guard(title) {
    const url = await route(p, site, '/manage/newpost' + (editId ? '/' + editId : ''))
    check(
      url.searchParams.get('type') === 'post' &&
        url.searchParams.getAll('type').length === 1 &&
        [...url.searchParams.keys()].every((k) => ['type', 'returnURL'].includes(k)),
      editId ? '글 수정 화면이 아닙니다' : '새 글 전용',
    )
    check(
      await p.evaluate(
        (published) =>
          ![...document.querySelectorAll('[role=dialog],dialog[open]')].some(
            (x) => x.offsetWidth && !x.classList.contains('mce-tinymce-inline'),
          ) &&
          (published ||
            (document.querySelector('a.action')?.innerText.trim() === '임시저장' &&
              !!document.querySelector('a.count'))),
        !!editId,
      ),
      '편집기 상태 확인 필요',
    )
    const m = await metadata(p)
    if (title !== undefined) check(safeName(title) && title === m.title, '제목 불일치')
    return m
  }
  async function editing(title) {
    await assertNoDialog(p)
    check((await role()) !== 'attempted', '이미 저장을 시도한 초안입니다. 다시 저장하지 마세요')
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
  // view opens a tab for reading saved drafts. It closes the restore prompt, which keeps the
  // autosave. Typing replaces the autosave, and so does loading a saved draft into the editor,
  // so both need replaceAutosave from the user.
  async function open({ view = false, replaceAutosave = false, settle = SETTLE } = {}) {
    // A tab that stopped at the restore prompt can continue once the user has agreed.
    let dialog = await pendingDialog(p)
    if (!dialog) {
      check(
        ['about:blank', 'chrome://newtab/', 'chrome://new-tab-page/'].includes(await p.url()),
        '새 작업 탭에서만 실행',
      )
      await p.goto(site + '/manage/post', { waitUntil: 'domcontentloaded' })
      // The prompt can interrupt this wait. Look for a dialog before believing the error.
      const error = await p.waitForSelector(READY, timeout).then(
        () => null,
        (e) => e,
      )
      dialog = await pendingDialog(p)
      for (const end = Date.now() + settle; !dialog && !error && Date.now() < end; ) {
        await pause(100)
        dialog = await pendingDialog(p)
      }
      if (!dialog) {
        check(
          new URL(await p.url()).origin === site,
          '다른 사이트로 이동했습니다. 로그인 또는 주소 확인 필요',
        )
        if (error) throw error
      }
    }
    let savedAt = null
    // Consent names the autosave it was given for. A newer one needs a new answer.
    const agreed = () => replaceAutosave === true || (savedAt && replaceAutosave === savedAt)
    if (dialog) {
      savedAt = autosavedAt(dialog.message)
      if (!savedAt || !(view || agreed())) throw dialogFailure(dialog)
      await p.dismissDialog()
      await p.waitForSelector(READY, timeout)
    }
    await blank()
    await setRole(view ? 'view' : 'write', savedAt && !agreed() ? savedAt : null)
    return { ...(await metadata(p)), view, autosave: savedAt }
  }
  const digest = async (html) => {
    const { items, comparable } = await p.evaluate(outline, { html, links: true })
    return comparable ? hash(items) : null
  }
  // The same sequence item by item, with every photo reduced to a digest of its upload id.
  const sequence = async (html) => {
    const { items, comparable } = await p.evaluate(outline, { html, links: true })
    if (!comparable) return null
    return JSON.parse(items).map(([kind, value]) => [kind, kind === 'img' ? hash(value ?? '') : value])
  }
  const photoIds = (items) => (items ?? []).filter(([kind]) => kind === 'img').map(([, id]) => id)
  // After autosaved(): whether this tab holds the beginning of the manuscript with these uploads.
  async function beginningOf(draft, images) {
    const [found, whole] = [await sequence(await cm(p)), await sequence(sketch(draft))]
    if (!found || !whole || photoIds(whole).length !== images?.length) return false
    let n = 0
    for (const item of whole) if (item[0] === 'img') item[1] = images[n++]
    return isBeginning(found, whole, draft.html)
  }
  // Read what the restore prompt offers, as digests. Accepting it keeps the autosave.
  async function autosaved() {
    try {
      await open()
      return null
    } catch (e) {
      if (e.code !== 'AUTOSAVE_PENDING') throw e
      await p.acceptDialog()
      await p.waitForFunction(
        () => !!document.querySelector('textarea.textarea_tit')?.value,
        undefined,
        timeout,
      )
      await setRole('view', e.savedAt)
      await changeMode(p, 'HTML')
      await filled()
      const { title } = await metadata(p)
      return { savedAt: e.savedAt, title: hash(title), outline: await digest(await cm(p)) }
    }
  }
  const filled = () =>
    p.waitForFunction(
      () => {
        const value = document.querySelector('.cm-s-tistory-html')?.CodeMirror?.getValue()?.trim()
        return !!value && !/^<p[^>]*>(?:&nbsp;|<br\s*\/?>)?<\/p>$/.test(value)
      },
      undefined,
      timeout,
    )
  async function drafts(loadTitle) {
    if (loadTitle !== undefined) {
      await blank()
      const savedAt = await p.evaluate(() => document.documentElement.dataset.tcKeep)
      if (savedAt)
        throw failure(
          savedAt +
            '에 자동저장된 글이 있어 초안을 불러오지 않았습니다. 불러오면 그 내용이 사라집니다. 목록만 보려면 제목 없이 호출하고, 불러오려면 사용자에게 먼저 확인하세요',
          'AUTOSAVE_PENDING',
          { savedAt },
        )
    } else await guard()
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
  // repeat allows a saved draft of the same title, for publishing what was saved before.
  async function begin(title, { repeat = false } = {}) {
    check(safeName(title), '한 줄 제목 필요')
    await blank()
    const state = await role()
    check(state !== 'view', '조회용으로 연 탭입니다. 새 탭에서 open()으로 시작하세요')
    check(state === 'write', '새 탭에서 open()을 먼저 실행하세요')
    const list = await drafts()
    check(
      list.complete && list.total < 100 && (repeat || !list.rows.some((r) => r.title === title)),
      '중복 제목 또는 미확인 목록',
    )
    await blank()
    touched = true
    await p.fill('textarea.textarea_tit', title)
    await guard(title)
    active = {
      site,
      title,
      before: list.total,
      same: list.rows.filter((r) => r.title === title).length,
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
    active.category = await pickCategory(p, name)
    await guard(title)
    return active.category
  }
  async function tags(title, names) {
    const m = await editing(title)
    check(
      Array.isArray(names) && names.every((s) => safeName(s) && !/[#,]/.test(s)),
      '태그 형식 오류',
    )
    const result = [...new Set([...m.tags, ...names])]
    check(result.length <= 10, '태그 개수 초과')
    await addTags(
      p,
      result.filter((s) => !m.tags.includes(s)),
    )
    const after = await guard(title)
    check(sameTags(after.tags, result), '태그 대조 실패')
    active.tags = after.tags
    return after.tags
  }
  async function mode(title, name) {
    await editing(title)
    const html = name === '기본모드' ? await cm(p) : null
    await changeMode(p, name)
    // The basic editor comes up with the body it held before and takes the HTML a moment later.
    // Whatever is typed in between is lost or lands in the wrong place. If the two cannot be
    // compared, go on: the checks before saving read the whole body again.
    if (html)
      await p
        .waitForFunction(
          (html) => {
            const words = (root) => {
              root.querySelectorAll('figure,.fileblock').forEach((el) => el.remove())
              return root.textContent.replace(/[\s\u200b\ufeff]/g, '')
            }
            const t = document.createElement('template')
            t.innerHTML = html.replace(/\[##_[\s\S]*?_##\]/g, '')
            const { body } = document.querySelector('#editor-tistory_ifr').contentDocument
            return (
              body.querySelectorAll('figure[data-ke-type=image]').length ===
                (html.match(/\[##_Image\|/g) || []).length &&
              words(body.cloneNode(true)) === words(t.content)
            )
          },
          html,
          { timeout: 5000 },
        )
        .catch(() => {})
    return name
  }
  async function inspect(html, cards = []) {
    const result = await p.evaluate(({ h, video, cards }) => {
      const tpl = document.createElement('template')
      tpl.innerHTML = h
      const body = tpl.content,
        ids = [...body.querySelectorAll('[id]')].map((x) => x.id)
      const missing = [...body.querySelectorAll('a[href^="#"]')]
        .map((x) => {
          try {
            return decodeURIComponent(x.getAttribute('href').slice(1))
          } catch {
            return null
          }
        })
        .filter((id) => !ids.includes(id)).length
      const og = 'figure[data-ke-type=opengraph],figure.og-block'
      const rawImages = [...body.querySelectorAll('img')].filter((el) => !el.closest(og)).map((el) => [
        el.getAttribute('src'),
        el.getAttribute('alt'),
      ])
      // Name the rule, tag and attribute. Never return values from the manuscript.
      const found = new Set()
      for (const e of body.querySelectorAll('*')) {
        const tag = e.tagName.toLowerCase()
        const note = (rule, name) => found.add('<' + tag + (name ? ' ' + name : '') + '> ' + rule)
        if (e.tagName === 'IFRAME') {
          if (
            e.parentElement?.tagName !== 'FIGURE' ||
            e.parentElement.dataset.keType !== 'video' ||
            !new RegExp(video).test(e.getAttribute('src') || '') ||
            [...e.attributes].some(
              (a) => !/^(?:src|width|height|title|frameborder|allowfullscreen)$/.test(a.name),
            )
          )
            note('유튜브 영상 형식만 허용')
        } else if (
          !/^(P|DIV|SPAN|BR|HR|H[1-6]|B|I|EM|U|S|STRONG|DEL|SUP|SUB|SMALL|MARK|A|UL|OL|LI|BLOCKQUOTE|PRE|CODE|TABLE|THEAD|TBODY|TR|TH|TD|FIGURE|FIGCAPTION|IMG|DETAILS|SUMMARY|RUBY|RT|RP|INS|STRIKE|COLGROUP|COL|CAPTION|TFOOT|DL|DT|DD)$/u.test(
            e.tagName,
          )
        )
          note('허용하지 않는 태그')
        for (const a of e.attributes) {
          if (/^on|^srcdoc$|^srcset$/i.test(a.name)) note('실행·대체 주소 속성', a.name)
          if (
            /^(href|src|xlink:href)$/i.test(a.name) &&
            !/^(https?:\/\/|#|\/(?!\/)|mailto:)/i.test(a.value)
          )
            note('인터넷 주소가 아님', a.name)
          if (
            /^(?:href|src|data-src)$/i.test(a.name) &&
            /[?&](?:credential|signature|access_token)=/i.test(a.value)
          )
            note('만료되는 서명 주소', a.name)
          if (a.name === 'style' && /url\s*\(|expression\s*\(|@import/i.test(a.value)) {
            // Only Tistory's generated card thumbnail may use a CSS background URL. It leaves the
            // URL empty when it could not fetch the picture.
            const card = e.matches('div.og-image') && e.closest(og)
            const generated = card && cards.includes(card.querySelector('a[href]')?.href) &&
              /^\s*background-image:\s*url\(\s*(['"]?)(?:https?:\/\/[^'"()\s<>\\]+)?\1\s*\)\s*;?\s*$/i.test(a.value)
            if (!generated) note('외부 자원을 부르는 스타일', a.name)
          }
          if (a.name === 'data-ke-type' && a.value === 'html') note('HTML 블록', a.name)
        }
      }
      return { rawImages, bad: [...found], missing, duplicates: ids.length - new Set(ids).size }
    }, { h: html, video: VIDEO.source, cards })
    check(
      !result.bad.length,
      '허용되지 않은 HTML: ' +
        result.bad.slice(0, 6).join(', ') +
        (result.bad.length > 6 ? ' 외 ' + (result.bad.length - 6) + '종' : ''),
    )
    check(
      !result.missing && !result.duplicates,
      '목차 오류: 대상이 없는 링크 ' + result.missing + '개, 중복 id ' + result.duplicates + '개',
    )
    const originals = imageKeys(site, result.rawImages)
    check(
      originals.every((i) => i.alt !== null),
      '이미지 대체텍스트가 없습니다. 장식용만 alt=""를 사용하세요',
    )
    return originals
  }
  async function stage(draft, options) {
    validateDraft(draft)
    if (draft.thumbnail !== undefined) {
      check(typeof draft.thumbnail === 'string' && isAbsolute(draft.thumbnail), '썸네일 절대 경로 필요')
      await checkOptions({ thumbnail: draft.thumbnail })
    }
    const photos = draft.photos ?? []
    await localFiles(photos.map((x) => x.file))
    await blank()
    await inspect(draft.html)
    const ticket = await begin(draft.title, options)
    if (draft.thumbnail) ticket.thumbnailFile = draft.thumbnail
    try {
      if (draft.category) await category(draft.title, draft.category)
      if (draft.tags?.length) await tags(draft.title, draft.tags)
      if (photos.length) await place(draft.title, draft.html, photos)
      else await write(draft.title, draft.html)
      if (draft.linkCards?.length) await appendCards(draft.title, draft.linkCards)
    } catch (e) {
      // The title is already in the editor. Hand back the ticket so the caller can report it.
      throw Object.assign(e, { code: e.code ?? 'STAGE_INCOMPLETE', ticket })
    }
    return ticket
  }
  /**
   * Replace the whole body of the published post open in this tab, photos and cards included, and
   * check both previews. Nothing is saved. Returns the HTML as the editor itself writes it, because
   * that is what a later visit reads back.
   */
  async function refill(draft, { title, category, tags }) {
    check(editId, '글 수정 화면에서만 본문을 바꿉니다')
    active = {
      site, title, category, tags,
      documentId: await documentId(),
      images: 0, files: 0, requested: {}, originals: [],
    }
    await mode(title, 'HTML')
    await typeHtml(p, '<p>&nbsp;</p>')
    if (draft.photos?.length) await place(title, draft.html, draft.photos)
    else await write(title, draft.html)
    if (draft.linkCards?.length) await appendCards(title, draft.linkCards)
    const written = await cm(p)
    const { warnings } = await review(active)
    await mode(title, '기본모드')
    await mode(title, 'HTML')
    const plain = await cm(p)
    const kept = keepEmphasis(written, plain)
    check(kept !== null, '본문을 바꾸는 동안 지워진 강조 서식을 되살리지 못했습니다')
    // The editor fills an empty paragraph when it opens the post again. Save it filled already.
    const html = kept.replace(/(<p\b[^>]*>)(<\/p>)/g, '$1&nbsp;$2')
    check(active.outline === (await digest(html)), '미리보기 이후 내용 변경')
    if (html !== plain) await typeHtml(p, html)
    return { html, warnings }
  }
  // Let the editor fetch and render each card. Never synthesize OG markup or CDN URLs.
  async function appendCards(title, links) {
    const written = await cm(p)
    await mode(title, '기본모드')
    const cards = []
    for (const link of links) {
      await editing(title)
      const boundary = await p.evaluate((next) => {
        const d = document.querySelector('#editor-tistory_ifr').contentDocument
        let line = d.body.lastElementChild
        if (!next || !line?.matches('p') || line.textContent.trim() || line.querySelector(':not(br)')) {
          line = d.createElement('p')
          line.append(d.createElement('br'))
          d.body.append(line)
        }
        d.body.focus()
        d.getSelection().collapse(line, 0)
        return d.body.children.length - 1
      }, cards.length > 0)
      await p.keyboard.paste(link)
      // The address can arrive late while photos load. Right after it does, the editor may lose the
      // focus and clear its own caret. Let that happen, then put the caret back: Enter makes the card.
      const pasted = await p.evaluate(async (url) => {
        const { body } = document.querySelector('#editor-tistory_ifr').contentDocument
        for (let i = 0; i < 50 && body.lastElementChild?.textContent.trim() !== url; i++)
          await new Promise((x) => setTimeout(x, 100))
        await new Promise((x) => setTimeout(x, 300))
        const frame = document.querySelector('#editor-tistory_ifr')
        const d = frame.contentDocument
        const line = d.body.lastElementChild
        if (!line?.matches('p') || line.textContent.trim() !== url) return false
        // The caret alone is not enough. Enter goes to whatever holds the focus on the page.
        const ready = () => document.activeElement === frame && line.contains(d.getSelection().focusNode)
        if (!ready()) {
          frame.focus()
          d.body.focus()
          d.getSelection().selectAllChildren(line)
          d.getSelection().collapseToEnd()
        }
        return ready()
      }, link)
      check(pasted, '링크 카드용 주소를 본문 끝에 붙여넣지 못했습니다')
      await p.keyboard.press('Enter')
      cards.push(new URL(link).href)
      await p.waitForFunction(
        (urls) => {
          const d = document.querySelector('#editor-tistory_ifr').contentDocument
          const items = [...d.querySelectorAll('figure[data-ke-type=opengraph],figure.og-block')]
          return items.length === urls.length && items.every((item, i) => {
            const a = item.querySelector('a[href]')
            return a?.href === urls[i] && a.textContent.trim()
          })
        },
        cards,
        { timeout: 20000 },
      ).catch(() => { throw Error('링크 카드가 만들어지지 않았거나 주소가 다릅니다. 주소 줄을 지우지 않았습니다') })
      const cleaned = await p.evaluate(({ url, boundary }) => {
        const d = document.querySelector('#editor-tistory_ifr').contentDocument
        const card = [...d.querySelectorAll('figure[data-ke-type=opengraph],figure.og-block')].at(-1)
        if (card?.querySelector('a[href]')?.href !== url) return false
        let line = card.previousElementSibling
        const blank = (el) => el?.matches('p') && !el.textContent.trim() && !el.querySelector(':not(br)')
        while (blank(line)) line = line.previousElementSibling
        const text = line?.textContent.trim()
        if (line?.matches('p') && URL.canParse(text) && new URL(text).href === url &&
            [...d.body.children].indexOf(line) >= boundary) {
          if (line.querySelector(':not(a,br,span)') || line.parentNode !== d.body) return false
          line.remove()
        }
        d.body.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      }, { url: cards.at(-1), boundary })
      check(cleaned, '링크 카드 옆의 주소 줄을 확인하세요')
    }
    await mode(title, 'HTML')
    const html = await cm(p)
    check(active.outline && active.outline === await digest(html), '링크 카드 추가 중 본문 변경')
    // The visit to the basic editor dropped the attributes of <strong> and <em>.
    const kept = keepEmphasis(written, html)
    check(kept !== null, '링크 카드를 넣는 동안 지워진 강조 서식을 되살리지 못했습니다')
    if (kept !== html) await typeHtml(p, kept)
    active.linkCards = cards
  }
  async function localFiles(files, image = true) {
    for (const file of files) {
      const found = isAbsolute(file) && (await stat(file).catch(() => null))
      check(found && found.isFile(), '파일을 찾을 수 없습니다. 로컬 절대 경로 필요: ' + basename(file))
      if (image) check(/\.(png|webp|gif|jpg|jpeg)$/i.test(file), '사진 형식 확인')
    }
  }
  // Upload every photo in basic mode first. HTML mode drops photos uploaded there.
  async function place(title, html, photos) {
    await attach(
      title,
      photos.map((x) => x.file),
    )
    const names = await p.evaluate(() =>
      [
        ...document
          .querySelector('#editor-tistory_ifr')
          .contentDocument.querySelectorAll('figure[data-ke-type=image] img'),
      ].map((el) => (el.dataset.filename || '').normalize('NFC')),
    )
    for (const { file, alt, caption, width, link } of photos) {
      const index = names.indexOf(basename(file).normalize('NFC'))
      check(
        index !== -1 && names.lastIndexOf(basename(file).normalize('NFC')) === index,
        '올린 사진을 찾을 수 없습니다: ' + basename(file),
      )
      await picture(title, index, { alt, caption, width, link })
    }
    await mode(title, 'HTML')
    const old = await cm(p)
    const result = await replaceBody(title, old, weave(old, html, photos))
    // The uploaded order can differ from the final order of the placeholders.
    active.imageLinks = Object.fromEntries(
      photos.flatMap(({ link }, i) => link ? [[i, new URL(link).href]] : []),
    )
    return result
  }
  async function write(title, html, options = {}) {
    await mode(title, 'HTML')
    const old = await cm(p)
    return replaceBody(title, old, insert(old, html, options))
  }
  async function replaceBody(title, old, value) {
    const originals = await inspect(value)
    await editing(title)
    check((await cm(p)) === old, '작업 중 본문이 변경되었습니다')
    await typeHtml(p, value)
    active.originals = originals
    // What was meant to be in the editor. Mode switches may change the markup, not this.
    active.outline = await digest(value)
    active.photoIds = photoIds(await sequence(value))
    return { length: value.length, hash: hash(value) }
  }
  // Edits made inside the rich editor have no manuscript to compare with.
  const edited = () => (active.outline = null)
  async function template(title, name) {
    await mode(title, '기본모드')
    edited()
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
    edited()
    return click(p, 'loc=role:button[name="맞춤법"]', '맞춤법 검사 시작')
  }
  async function attach(title, files, { image = true } = {}) {
    check(Array.isArray(files) && files.length, '첨부 목록 필요')
    await localFiles(files, image)
    await mode(title, '기본모드')
    edited()
    const result = []
    for (const file of files) {
      await upload(title, file, image, result).catch((e) => {
        throw failure(
          files.length +
            '개 중 ' +
            result.length +
            '개까지 올린 뒤 멈췄습니다(' +
            basename(file) +
            '). 이 탭에서 저장하거나 다시 올리지 마세요. 원인: ' +
            e.message,
          'UPLOAD_INCOMPLETE',
          { uploaded: result.length, total: files.length },
        )
      })
    }
    return result
  }
  async function upload(title, file, image, result) {
    await editing(title)
    const selector = image ? 'figure img' : 'figure[data-ke-type=file]:not(:has(button))'
    const n = await p.evaluate(
      (s) =>
        document.querySelector('#editor-tistory_ifr').contentDocument.querySelectorAll(s).length,
      selector,
    )
    // After a long run of images the sticky toolbar can replace the original one.
    // Scroll the editor container, leaving the insertion point alone.
    if (n)
      await p.evaluate(() => {
        const editor = document.querySelector('#editor-tistory_ifr')
        const main = editor?.closest('main')
        if (main?.scrollTop) main.scrollTop = 0
      })
    // The editor keeps hidden copies of its toolbar. Asking for the button by role reads the whole
    // page each time, which can hang while embedded videos load.
    const attach = '[role=button][aria-label="첨부"]'
    const at = await p.evaluate(
      (s) => [...document.querySelectorAll(s)].findIndex((b) => b.offsetWidth),
      attach,
    )
    check(at >= 0, '첨부 버튼을 찾지 못했습니다')
    await click(p, attach + ' >> nth=' + at, '첨부 파일 선택')
    const pending = p.waitForFileChooser({ timeout: 6000 })
    await click(p, image ? 'text="사진"' : 'text="파일"', '첨부 유형 선택')
    const chooser = await pending
    await editing(title)
    const r = await chooser.setFiles(file)
    check(!r.dialog, '업로드 안내 확인 필요')
    await p.waitForFunction(
      ({ n, selector, image }) => {
        const d = document.querySelector('#editor-tistory_ifr').contentDocument
        const nodes = [...d.querySelectorAll(selector)]
        // The picture shows from a local blob before the upload has even started.
        return (
          nodes.length === n + 1 &&
          !d.querySelector('.uploading') &&
          (!image ||
            nodes.every(
              (x) => x.naturalWidth > 0 && /^https?:/.test(x.getAttribute('src') || ''),
            )) &&
          /(^|\n)0개의 파일을 업로드 중입니다\./.test(document.body.innerText)
        )
      },
      { n, selector, image },
      { timeout: 45000 },
    )
    const key = image ? 'images' : 'files'
    active[key] = Math.max((active[key] || 0) + 1, n + 1)
    result.push(n + 1)
  }
  async function alt(title, index, value) {
    validateAlt(value)
    await mode(title, '기본모드')
    return setImageAlt(p, site, active, index, value)
  }
  async function picture(
    title,
    index,
    { alt, caption, width, align, link, representative = false } = {},
  ) {
    if (alt !== undefined) validateAlt(alt)
    validateImageLink(link)
    check(!link || alt?.trim(), '링크가 있는 사진은 대체텍스트가 필요합니다')
    await mode(title, '기본모드')
    check(Number.isInteger(index) && index >= 0, '단일 사진 번호 확인')
    check(!align || ['alignLeft', 'alignCenter', 'alignRight'].includes(align), '정렬값 오류')
    check(width === undefined || (Number.isInteger(width) && width > 0), '너비는 양의 정수')
    edited()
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
      ({ index, caption, width, align, link }) => {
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
        // Mirror the figure and anchor produced by the editor's image link dialog.
        // Tistory serializes them when switching modes. Never edit an attachment token.
        if (link) {
          const a = img.closest('a') || d.createElement('a')
          if (!a.parentNode) {
            img.replaceWith(a)
            a.append(img)
          }
          f.dataset.link = a.href = link
          f.dataset.linkIslinknewwindow = 'true'
          f.dataset.linkTitle = a.title = img.alt
          a.target = '_blank'
        }
        f.dispatchEvent(new Event('input', { bubbles: true }))
        return {
          alt: img.alt,
          caption: f.querySelector('figcaption')?.textContent,
          width: img.width,
          align: f.dataset.keStyle,
        }
      },
      { index, caption, width, align, link },
    )
    if (link) (active.imageLinks ??= {})[index] = new URL(link).href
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
    edited()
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
  async function preview(title, options) {
    await guard(title)
    // The sequence itself is post text. Only the comparison leaves this function.
    const { flow, ...result } = await showPreview(p, site, title, options)
    return result
  }
  async function proof(title, linkCards = active?.linkCards) {
    const m = await guard(title),
      s = await cm(p)
    check(s?.trim() && !/^<p[^>]*>(?:&nbsp;|<br\s*\/?>)?<\/p>$/.test(s.trim()), '비어 있는 HTML')
    await inspect(s, linkCards)
    return fingerprint(site, m, s)
  }
  // The thumbnail belongs to the settings panel, never to the body. Close with
  // Cancel and read the panel back. No visibility, schedule or publish action here.
  async function cover(file) {
    await openPanel(p)
    try {
      const state = file ? await fillPanel(p, { thumbnail: file }) : await readPanel(p)
      return state.thumbnail
    } finally {
      await closePanel(p)
      await p.waitForFunction(() => !document.querySelector('#publish-btn')?.offsetWidth, undefined, timeout)
    }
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
        ].filter((el) => !el.closest('figure[data-ke-type=opengraph],figure.og-block'))
          .map((el) => [el.getAttribute('src'), el.getAttribute('alt')]),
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
    check(
      (!active.outline || active.outline === (await digest(await cm(p)))) &&
        expected.category === (active.category ?? '카테고리') &&
        sameTags(expected.tags, active.tags ?? []),
      '편집기의 글·분류·태그가 입력한 원고와 다릅니다. 저장하지 마세요',
    )
    expected.media = media
    expected.linkCards = active.linkCards
    expected.imageLinks = active.imageLinks
    expected.files = active.files
    const desktop = await preview(title)
    const mobile = await preview(title, { mobile: true })
    checkPreviews(title, desktop, mobile, { ...active, media })
    if (active.thumbnailFile) {
      const key = await cover(active.thumbnailFile)
      check(key && key === await cover(), '설정 창을 다시 열었을 때 썸네일이 다릅니다')
      expected.thumbnail = key
    }
    check(hash(await cm(p)) === expected.hash, '미리보기 중 본문 변경')
    const silent = media.filter(decorative).length
    const warnings = []
    if (silent)
      warnings.push(
        '장식용 사진 ' +
          silent +
          '장: 티스토리가 빈 대체텍스트를 지워 공개 글에는 설명이 없는 사진으로 남습니다',
      )
    if (desktop.layout.lowContrast || mobile.layout.lowContrast)
      warnings.push(
        '글자가 배경과 잘 구분되지 않는 곳 ' +
          Math.max(desktop.layout.lowContrast, mobile.layout.lowContrast) +
          '곳: ' +
          [...new Set([...desktop.layout.lowContrastAt, ...mobile.layout.lowContrastAt])]
            .map((s) => '“' + s + '”')
            .join(', '),
      )
    return { expected, desktop, mobile, warnings }
  }
  async function ready(ticket, reviewed) {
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
      list.complete &&
        list.total === before &&
        list.rows.filter((x) => x.title === title).length === (active.same ?? 0),
      '중복 또는 목록 변경. 저장 중단',
    )
    const expected = await proof(title)
    expected.media = seen.media
    expected.linkCards = seen.linkCards
    expected.files = seen.files
    const matches = compare(seen, expected)
    check(matches.ok && matches.byteExact, '미리보기 이후 내용 변경. 다시 검토하세요')
    if (active.thumbnailFile) {
      check(seen.thumbnail && seen.thumbnail === await cover(), '미리보기 후 썸네일이 달라졌습니다')
      expected.thumbnail = seen.thumbnail
    }
    expected.imageLinks = active.imageLinks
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
    return expected
  }
  // Claim the only attempt in the document. A copied ticket or a second call finds it taken.
  async function claim(ticket, expected) {
    check(hash(await cm(p)) === expected.hash, '저장 직전 본문 변경')
    check(
      await p.evaluate(() => {
        const { dataset } = document.documentElement
        if (dataset.tcRole !== 'write') return false
        dataset.tcRole = 'attempted'
        return true
      }),
      '이미 저장을 시도한 초안입니다. 다시 저장하지 마세요',
    )
    active.attempted = true
    ticket.attempted = true
  }
  async function save(ticket, reviewed) {
    check(!active?.same, '같은 제목의 초안이 이미 있습니다')
    const expected = await ready(ticket, reviewed)
    await editing(ticket.title)
    await claim(ticket, expected)
    try {
      const r = await click(p, 'a.action:text-is("임시저장")', '임시저장 한 번 실행', {
        dialog: true,
      })
      check(!r.dialog, '저장 안내 확인 필요')
      await p.waitForFunction(
        (n) => Number(document.querySelector('a.count')?.innerText) === n,
        ticket.before + 1,
        { timeout: 15000 },
      )
    } catch (e) {
      throw failure(
        '임시저장 결과를 확인하지 못했습니다. 다시 누르지 말고 새 조회용 탭에서 목록을 확인하세요. 원인: ' +
          e.message,
        'SAVE_UNCERTAIN',
      )
    }
    return expected
  }
  async function publish(ticket, reviewed, visibility, options = {}) {
    await allowed(site, 'publish')
    const expected = await ready(ticket, reviewed)
    await editing(ticket.title)
    let panel = null
    try {
      await openPanel(p)
      panel = await fillPanel(p, options)
      const agreed = await choose(p, visibility)
      await claim(ticket, expected)
      await options.onPress?.()
      await press(p, agreed)
    } catch (e) {
      if (e.code !== 'PUBLISH_UNCERTAIN') await closePanel(p)
      throw Object.assign(e, { panel })
    }
    return { ...expected, panel }
  }
  async function verify(expected) {
    check(expected.site === site, '블로그 불일치')
    await drafts(expected.title)
    await changeMode(p, 'HTML')
    await filled()
    const actual = await proof(expected.title, expected.linkCards)
    const result = { ...compare(expected, actual), actual }
    const media = expected.media ?? []
    let altOk = null
    try {
      const desktop = await preview(expected.title)
      const mobile = await preview(expected.title, { mobile: true })
      altOk = confirmImages(media, desktop.media) && confirmImages(media, mobile.media)
      if (!altOk) result.changed.push('imageAltOrOrder')
      checkPreviews(expected.title, desktop, mobile, { media, files: expected.files, imageLinks: expected.imageLinks, linkCards: expected.linkCards })
    } catch (e) {
      result.ok = false
      result.previewError = e.message
      if (altOk !== false) result.changed.push('preview')
    }
    if (media.length && altOk !== null) result.altOk = altOk
    if (expected.thumbnail) {
      const key = await cover().catch(() => null)
      result.thumbnailChecked = key === expected.thumbnail
    }
    return result
  }
  return {
    open,
    autosaved,
    beginningOf,
    touched: () => touched,
    content: async () => ({ html: await cm(p) }),
    written: () =>
      active && {
        title: hash(active.title),
        outline: active.outline ?? null,
        images: active.photoIds ?? [],
      },
    blank,
    drafts,
    begin,
    inspect,
    stage,
    refill,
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
    publish,
    verify,
  }
}
