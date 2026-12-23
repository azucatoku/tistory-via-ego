/** Publishing and editing live posts. Off until the user switches it on for a blog. */
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  addTags,
  click,
  cm,
  failure,
  hash,
  metadata,
  origin,
  pickCategory,
  removeTag,
  requireThat as check,
  settle,
  route,
} from './common.mjs'
import { editTables, fragile, keepEmphasis, rewrite, safeName, sameTags, stable, tagKey, uniqueTags } from './draft.mjs'
import { decode } from './html.mjs'
import { outline } from './layout.mjs'
import { showPreview } from './preview.mjs'
import { openEditor, post } from './reader.mjs'
import { writer } from './writer.mjs'

const NAME = '.tistory-via-ego.json'
const SWITCH = { publish: '발행', edit: '기존 글 수정' }
/** The user writes this file. Nothing in the skill creates or changes it. */
export async function allowed(site, what) {
  const text = await readFile(join(homedir(), NAME), 'utf8').catch(() => null)
  let settings = {}
  try {
    settings = JSON.parse((text ?? '{}').replace(/^\ufeff/, ''))
  } catch {
    throw failure('설정 파일의 JSON 형식이 잘못됐습니다: ~/' + NAME, 'SWITCHED_OFF')
  }
  const own = Object.entries(settings ?? {}).find(([k]) => URL.canParse(k) && origin(k) === site)
  if (own?.[1]?.[what] !== true)
    throw failure(
      SWITCH[what] +
        ' 기능이 꺼져 있습니다. 쓰려면 사용자가 홈 폴더의 ' +
        NAME +
        ' 파일에서 이 블로그의 "' +
        what +
        '"를 직접 true로 바꿔야 합니다',
      'SWITCHED_OFF',
    )
}

// What the final button says is the last word on what it will do.
const BUTTON = { public: '공개 발행', private: '비공개 저장' }
const RADIO = { public: 'open20', private: 'open0' }
const panel = (p) =>
  p.evaluate(() => ({
    chosen: [...document.querySelectorAll('input[type=radio]')]
      .filter((x) => x.checked && /^open\d+$/.test(x.id))
      .map((x) => x.id)
      .join(),
    button: document.querySelector('#publish-btn')?.innerText.trim(),
    date: document.querySelector('.btn_date.on')?.innerText.trim(),
  }))
const bare = (s) => s.trim().replace(/^-\s*/, '')
// The rest of the panel. The thumbnail is known by the two path segments every upload keeps.
const READ_PANEL = () => {
  const menus = [...document.querySelectorAll('.select_btn')]
    .filter((x) => x.offsetWidth)
    .map((x) => x.querySelector('.mce-txt').innerText.trim())
  const comments = menus.find((s) => /^댓글 (?:비)?허용$/.test(s))
  const style = document.querySelector('.box_thumb .thumb_g')?.getAttribute('style') ?? ''
  let address = style
  try {
    address = decodeURIComponent(style)
  } catch {}
  return {
    comments: comments ? comments === '댓글 허용' : null,
    topic: menus.find((s) => s !== comments)?.replace(/^-\s*/, '') ?? null,
    // Tistory lets only public posts choose a topic.
    topicLocked: [...document.querySelectorAll('.select_btn')].some(
      (x) => x.offsetWidth && x.disabled && !/^댓글/.test(x.innerText.trim()),
    ),
    thumbnail: /\/dna\/([^/]+\/[^/]+)\//.exec(address)?.[1] ?? null,
  }
}
export const readPanel = (p) => p.evaluate(READ_PANEL)
export async function checkOptions({ thumbnail, topic, comments }) {
  check(topic === undefined || safeName(topic), 'topic은 홈주제 이름입니다')
  check(comments === undefined || typeof comments === 'boolean', 'comments는 true 또는 false입니다')
  check(
    thumbnail === undefined || thumbnail === false || typeof thumbnail === 'string',
    'thumbnail은 사진 파일 경로입니다. 썸네일을 없애려면 false로 쓰세요',
  )
  if (!thumbnail) return
  check(/\.(?:png|webp|gif|jpe?g)$/i.test(thumbnail), '썸네일 사진 형식 확인')
  const found = await stat(thumbnail).catch(() => null)
  check(found?.isFile(), '썸네일 파일을 찾을 수 없습니다: ' + thumbnail)
}
async function pickMenu(p, comments, label) {
  const mark = (selector) =>
    p.evaluate(
      ({ selector, comments, label }) => {
        document.querySelector('#tc-menu')?.removeAttribute('id')
        const text = (x) => x.innerText.trim().replace(/^-\s*/, '')
        const all = [...document.querySelectorAll(selector)].filter((x) =>
          selector === '.select_btn'
            ? x.offsetWidth &&
              /^댓글 (?:비)?허용$/.test(x.querySelector('.mce-txt').innerText.trim()) === comments
            : x.offsetWidth && !x.classList.contains('disabled') && text(x) === label,
        )
        if (all.length === 1) all[0].id = 'tc-menu'
        return all.length === 1
      },
      { selector, comments, label },
    )
  check(await mark('.select_btn'), '발행 화면에서 선택 칸을 찾을 수 없습니다')
  await click(p, '#tc-menu', '선택 목록 열기')
  check(await mark('[role=menuitem]'), '고를 수 없는 항목입니다: ' + label)
  await click(p, '#tc-menu', '항목 선택')
}
const checkTopic = (panel, topic) =>
  check(
    topic === undefined || panel.topic === bare(topic) || !panel.topicLocked,
    '비공개 글은 홈주제를 바꿀 수 없습니다. 공개한 뒤에 바꾸세요',
  )
/** Fill what was asked for and leave the rest alone. Returns how those fields now stand. */
export async function fillPanel(p, { thumbnail, topic, comments }) {
  const before = await readPanel(p)
  checkTopic(before, topic)
  if (comments !== undefined && before.comments !== comments)
    await pickMenu(p, true, comments ? '댓글 허용' : '댓글 비허용')
  if (topic !== undefined && before.topic !== bare(topic)) await pickMenu(p, false, bare(topic))
  if (thumbnail !== undefined) {
    if (before.thumbnail) await click(p, '.box_thumb .ico_delete', '썸네일 비우기')
    await p.waitForSelector('.inner_box input[type=file]', { timeout: 5000 })
    if (thumbnail) {
      await p.setInputFiles('.inner_box input[type=file]', [thumbnail])
      await p.waitForSelector('.box_thumb .thumb_g', { timeout: 45000 })
    }
  }
  const now = await readPanel(p)
  check(
    (comments === undefined || now.comments === comments) &&
      (topic === undefined || now.topic === bare(topic)) &&
      (thumbnail === undefined ||
        (thumbnail ? now.thumbnail && now.thumbnail !== before.thumbnail : !now.thumbnail)),
    '썸네일, 홈주제, 댓글 설정이 요청대로 바뀌지 않았습니다',
  )
  const asked = { thumbnail, topic, comments }
  return Object.fromEntries(Object.entries(now).filter(([k]) => asked[k] !== undefined))
}
export async function openPanel(p) {
  await click(p, '#publish-layer-btn', '발행 정보 열기')
  await p.waitForSelector('#publish-btn', { timeout: 8000 })
  // It slides up while the post's settings load.
  await settle(p, '#publish-btn')
}
export async function choose(p, visibility) {
  check(Object.hasOwn(BUTTON, visibility), 'visibility는 private 또는 public입니다')
  if ((await panel(p)).chosen !== RADIO[visibility])
    await click(p, '#' + RADIO[visibility], '공개 범위 선택')
  // The button follows the choice a moment later. A private post has no date to choose.
  for (const end = Date.now() + 5000; ; await new Promise((x) => setTimeout(x, 100))) {
    const now = await panel(p)
    const date = visibility === 'public' ? now.date === '현재' : !now.date
    if (now.chosen === RADIO[visibility] && now.button === BUTTON[visibility] && date) return now
    check(
      Date.now() < end,
      '발행 화면의 공개 범위나 발행일이 요청과 다릅니다. 발행하지 않았습니다',
    )
  }
}
// Leave nothing half done on the screen. A panel set to public is one stray click from public.
export const closePanel = (p) => shutPanel(p).catch(() => {})
// Cancelling again is harmless, so it is tried up to three times. The panel fades out for about a quarter of a second and counts
// as an open window until then.
export async function shutPanel(p) {
  const shut = () => !document.querySelector('#publish-btn')?.offsetWidth
  for (let left = 2; !(await p.evaluate(shut)); left--) {
    await settle(p, '#unpublish-btn')
    await click(p, '#unpublish-btn', '발행 정보 닫기')
    const closed = await p.waitForFunction(shut, undefined, { timeout: 3000 }).then(() => true, () => false)
    if (closed) return
    check(left, '발행 정보 창이 닫히지 않았습니다')
  }
}
// One press, and only while the panel still shows what was checked. Leaving the editor is the
// only sign that the blog accepted it.
export async function press(p, agreed) {
  await settle(p, '#publish-btn')
  const now = await panel(p)
  check(
    ['chosen', 'button', 'date'].every((k) => now[k] === agreed[k]),
    '누르기 직전에 공개 범위나 발행일이 바뀌었습니다. 누르지 않았습니다',
  )
  try {
    const r = await click(p, '#publish-btn', now.button + ' 한 번 실행', { dialog: true })
    check(!r.dialog, '안내 창이 열렸습니다: ' + r.dialog?.message)
    for (const end = Date.now() + 20000; ; await new Promise((x) => setTimeout(x, 300))) {
      const path = new URL(await p.url()).pathname
      if (!path.startsWith('/manage/newpost')) return
      check(Date.now() < end, '편집 화면이 닫히지 않았습니다')
    }
  } catch (e) {
    throw failure(
      '발행 버튼을 한 번 눌렀지만 결과를 확인하지 못했습니다. 다시 실행하지 말고 글 목록을 확인하세요. 원인: ' +
        e.message,
      'PUBLISH_UNCERTAIN',
    )
  }
}

// The same HTML apart from how characters are spelled and how attachments are signed.
const canonical = (html) => decode(stable(html)).replaceAll('\u00a0', ' ').trim()
// In HTML mode Tistory indents rows, reorders attributes and adds default table alignment.
// Restrict this comparison to structured table edits. Keep cell boundaries and links.
export function sameTableDocument([left, right]) {
  const tree = (html) => {
    const t = document.createElement('template')
    t.innerHTML = html
    const read = (n) => {
      if (n.nodeType === 3) {
        const text = n.nodeValue.replace(/[\s\u00a0]+/g, ' ')
        return text === ' ' && !n.parentElement?.matches('td,th,p,a,span,b,caption') ? null : text
      }
      if (n.nodeType !== 1) return [n.nodeType, n.nodeValue]
      if (n.matches('table[data-ke-align="alignLeft"]')) n.removeAttribute('data-ke-align')
      if (n.matches('div.tc-scroll[style]')) n.setAttribute('style', n.style.cssText)
      const attrs = [...n.attributes].map((a) => [a.name, a.value]).sort()
      return [n.tagName, attrs, [...n.childNodes].map(read).filter((v) => v !== null)]
    }
    return JSON.stringify([...t.content.childNodes].map(read).filter((v) => v !== null))
  }
  return tree(left) === tree(right)
}
const digest = async (p, html) => {
  const { items, comparable } = await p.evaluate(outline, { html, links: true })
  return comparable ? hash(items) : hash(stable(html))
}
/** Read a post back from its edit screen and compare it with what was meant to be there. */
async function matchingPost(p, site, id, wanted, exact) {
  const found = await post(p, site, id, 'editor')
  // Saved from the basic editor, which dropped the emphasis. The next step puts it back.
  if (wanted.bare) found.html = keepEmphasis(wanted.html, found.html) ?? found.html
  const same =
    found.title === wanted.title &&
    found.category === wanted.category &&
    sameTags(found.tags, wanted.tags) &&
    (wanted.tableEdit
      ? await p.evaluate(sameTableDocument, [found.html, wanted.html])
      : wanted.newBody
      ? canonical(found.html) === canonical(wanted.html) ||
        (await p.evaluate(sameTableDocument, [stable(found.html), stable(wanted.html)]))
      : exact
      ? canonical(found.html) === canonical(wanted.html)
      : (await digest(p, found.html)) === (await digest(p, wanted.html)))
  if (!same) return null
  if (!Object.keys(wanted.panel ?? {}).length) return found
  found.panel = await peek(p)
  return Object.keys(wanted.panel).every((k) => found.panel[k] === wanted.panel[k]) ? found : null
}
export async function confirmPost(p, site, id, wanted, { exact = false } = {}) {
  return !!(await matchingPost(p, site, id, wanted, exact))
}
// Follow the public post's own category link and its visible pagination. The
// thumbnail proxy may replace a broken image with a perfectly loadable icon.
export async function verifyCategoryCover(p, site, id, { category, panel }) {
  check(panel.thumbnail, '저장한 썸네일을 식별할 수 없습니다')
  await p.goto(site + '/' + id)
  const article = await p.evaluate(({ site, category }) => {
    const links = [...document.links].filter((a) => {
      if (a.origin !== site || !a.pathname.startsWith('/category/')) return false
      try {
        return decodeURIComponent(a.pathname).replace(/\/$/, '').split('/').pop() === category
      } catch { return false }
    })
    const own = links.filter((a) => a.closest('.another_category,.category,.cate,.txt_category'))
    const paths = [...new Set((own.length ? own : links).map((a) => a.pathname))]
    return { paths, canonical: document.querySelector('link[rel=canonical]')?.href }
  }, { site, category })
  const url = new URL(await p.url())
  const path = url.pathname.replace(/\/$/, '')
  check(path === '/' + id || path.startsWith('/entry/'), '공개 글 주소를 확인하세요')
  await route(p, site, path)
  check(article.paths.length === 1, '공개 글에서 카테고리 링크를 하나로 정할 수 없습니다')
  const categoryPath = article.paths[0].replace(/\/$/, '')
  const targets = ['/' + id, path]
  const canonical = article.canonical && new URL(article.canonical)
  if (canonical && canonical.origin === site && canonical.pathname.startsWith('/entry/'))
    targets.push(canonical.pathname)
  let next = site + categoryPath
  for (let page = 1; next && page <= 50; page++) {
    await p.goto(next)
    const current = await route(p, site, categoryPath)
    check(Number(current.searchParams.get('page') ?? 1) === page, '카테고리 페이지 번호 확인 필요')
    const row = await p.evaluate(({ site, targets, categoryPath, page }) => {
      const links = [...document.links].filter((a) => a.origin === site && a.offsetWidth)
      const matches = links.filter((a) => targets.includes(a.pathname.replace(/\/$/, '')) &&
        !a.closest('aside,nav,footer,header,.sidebar,#sidebar,.related-articles'))
      const cards = matches.filter((a) => a.querySelector('img'))
      const more = links.find((a) => a.pathname.replace(/\/$/, '') === categoryPath &&
        a.search === '?page=' + (page + 1))
      if (!matches.length) return { next: more?.href }
      if (cards.length !== 1) return { missing: true }
      const img = cards[0].querySelector('img')
      img.scrollIntoView({ block: 'center' })
      return { found: true }
    }, { site, targets, categoryPath, page })
    check(!row.missing, '글의 목록 이미지가 없거나 여러 개입니다')
    if (!row.found) {
      next = row.next
      continue
    }
    const loaded = ({ site, targets, key }) => {
      const images = [...document.images].filter((img) => {
        const a = img.closest('a[href]')
        return a?.origin === site && targets.includes(a.pathname.replace(/\/$/, '')) &&
          !a.closest('aside,nav,footer,header,.sidebar,#sidebar,.related-articles') &&
          img.offsetWidth && img.offsetHeight && img.complete && img.naturalWidth && img.naturalHeight
      })
      if (images.length !== 1) return false
      const url = new URL(images[0].currentSrc || images[0].src)
      const upload = new URL(url.searchParams.get('fname') || url.href, url)
      return upload.pathname.startsWith('/dna/' + key + '/')
    }
    const args = { site, targets, key: panel.thumbnail }
    await p.waitForFunction(loaded, args, { timeout: 8000 }).catch(() => {})
    check(await p.evaluate(loaded, args), '목록 이미지가 저장한 사진과 다르거나 로드되지 않았습니다')
    return { url: next, checked: true }
  }
  throw Error('공개 카테고리의 목록에서 해당 글을 찾지 못했습니다')
}
// Opening the panel and cancelling it changes nothing.
async function peek(p) {
  await openPanel(p)
  const { chosen, button, date = null } = await panel(p)
  const shown = { ...(await readPanel(p)), chosen, button, date }
  await shutPanel(p)
  return shown
}

const INFO = { title: '제목', category: '분류', tags: '태그' }
const PANEL = { thumbnail: '썸네일', topic: '홈주제', comments: '댓글 허용' }
/** Load a published post and work out the change. Nothing is typed. */
// What a reader would count in a body: letters, photos and link cards.
function sizeOf(html, photos, cards) {
  const card = /<figure\b[^>]*data-ke-type="opengraph"[\s\S]*?<\/figure>/gi
  const words = decode(html.replace(card, '').replace(/\[##_[\s\S]*?_##\]/g, '').replace(/<[^>]*>/g, ''))
  return (
    '글 ' + [...words.replace(/\s/g, '')].length + '자, 사진 ' +
    (photos ?? [...html.matchAll(/\[##_Image\w*\|[^{]*/g)].reduce((n, [x]) => n + (x.match(/kage@/g)?.length || 1), 0)) +
    '장, 링크 카드 ' + (cards ?? (html.match(card) || []).length) + '개'
  )
}
const STYLED = /<(?:b|strong|i|em)\s+[^\s>]/i
export async function planEdit(p, site, id, { replace, body, ...wish }) {
  check(!body || (!replace && wish.tables === undefined), 'body는 replace나 tables와 함께 쓰지 않습니다')
  check(replace || body || Object.values(wish).some((x) => x !== undefined), '바꿀 내용을 적으세요')
  check(wish.title === undefined || safeName(wish.title), 'title은 한 줄로 쓰세요')
  check(wish.category === undefined || safeName(wish.category), 'category 확인')
  check(
    wish.tags === undefined ||
      (Array.isArray(wish.tags) &&
        wish.tags.length <= 10 &&
        wish.tags.every((s) => safeName(s) && !/[#,]/.test(s)) &&
        uniqueTags(wish.tags)),
    'tags는 남길 태그 전체를 중복 없이 10개까지 적습니다',
  )
  await checkOptions(wish)
  const original = await post(p, site, id, 'editor')
  check(
    body || original.emphasis !== 'lost',
    '편집기가 지우는 강조 서식(strong, em의 속성)을 되살릴 수 없어 이 글을 고치지 않습니다',
  )
  if (replace) {
    const parts = fragile(original.html)
    check(
      !parts.length,
      '이 글에는 HTML로 바꾸면 손상될 수 있는 요소가 있어 문구를 고치지 않습니다: ' + parts.join(', '),
    )
  }
  check(!replace || wish.tables === undefined, '표 수정과 문구 교체는 따로 실행하세요')
  const next = wish.tables !== undefined ? editTables(original.html, wish.tables)
    : replace ? rewrite(original.html, replace) : { html: original.html, changes: [] }
  const changes = [...next.changes]
  const contents = []
  if (body) {
    check(
      body.title === (wish.title ?? original.title),
      '원고의 제목이 이 글의 제목과 다릅니다. 글 번호를 확인하고, 제목도 바꾸려면 title을 함께 적으세요',
    )
    await writer(p, site, null, id).inspect(body.html)
    for (const { file } of body.photos ?? []) contents.push(hash(await readFile(file)))
    changes.push({
      item: '본문 전체',
      before: sizeOf(original.html),
      after: sizeOf(body.html, body.photos?.length ?? 0, body.linkCards?.length ?? 0),
    })
  }
  const before = (original.panel = await peek(p))
  const visibility = Object.keys(RADIO).find((k) => RADIO[k] === before.chosen)
  check(
    visibility && before.button === BUTTON[visibility],
    '보호 글이나 예약 글은 고치지 않습니다',
  )
  original.visibility = visibility
  checkTopic(before, wish.topic)
  const add = (item, before, after) => changes.push({ item, before, after })
  if (wish.title !== undefined && wish.title !== original.title)
    add(INFO.title, original.title, wish.title)
  // The editor shows the word "category" itself when a post has none.
  if (wish.category !== undefined && wish.category !== original.category)
    add(INFO.category, original.category === '카테고리' ? '분류 없음' : original.category, wish.category)
  if (wish.tags && !sameTags(wish.tags, original.tags)) add(INFO.tags, original.tags, wish.tags)
  const topic = wish.topic === undefined ? undefined : bare(wish.topic)
  if (topic !== undefined && topic !== before.topic) add(PANEL.topic, before.topic, topic)
  if (wish.comments !== undefined && wish.comments !== before.comments)
    add(PANEL.comments, before.comments, wish.comments)
  const picture = wish.thumbnail ? hash(await readFile(wish.thumbnail)) : null
  if (wish.thumbnail || (wish.thumbnail === false && before.thumbnail))
    add(PANEL.thumbnail, before.thumbnail ? '지금 사진' : '없음', wish.thumbnail || '없음')
  check(changes.length, '이미 그렇게 되어 있습니다. 바꿀 것이 없습니다')
  const moves = wish.category !== undefined && wish.category !== original.category
  const notes =
    moves && before.topicLocked && topic === undefined
      ? ['분류를 바꾸면 티스토리가 홈주제도 바꿀 수 있습니다. 비공개 글이라 되돌리지 못합니다']
      : []
  // The code stands for this post on this blog in this state, and for this exact change.
  if (body) {
    const gone = [...fragile(original.html), ...(/\[##_File\|/.test(original.html) ? ['첨부 파일'] : [])]
    notes.push('지금 본문은 모두 사라집니다. backup에는 HTML만 있고 사진 파일은 없습니다' +
      (gone.length ? '. 함께 사라지는 요소: ' + gone.join(', ') : ''))
    if (wish.thumbnail === undefined)
      notes.push('thumbnail을 적지 않았습니다. 본문 사진이 바뀌면 대표 이미지도 달라질 수 있습니다')
  }
  if (!replace && !body && !wish.tables && fragile(original.html).length)
    notes.push('본문에 민감한 요소가 있어 HTML을 편집하지 않습니다. 저장 후 원문과 대조합니다.')
  const { title, category, tags } = original
  const separate = !!(wish.thumbnail && (replace || body || wish.tables))
  // A new cover is saved from the basic editor, away from any HTML change. See applyEdit().
  const restore = !!(wish.thumbnail && (body ? STYLED.test(body.html) : original.emphasis))
  const steps = [
    ...(separate ? ['본문 수정 후 확인', '썸네일만 별도 저장'] : restore ? ['썸네일과 발행 정보 저장'] : []),
    ...(restore ? ['썸네일 저장 때 지워진 강조 서식 되돌리기'] : []),
  ]
  const code = hash(
    JSON.stringify([site, String(id), stable(original.html), title, category, tags, before]) +
      JSON.stringify([stable(next.html), replace ?? null, wish, picture]) +
      (separate ? 'separate-cover' : '') +
      (body ? JSON.stringify([body.html, body.photos, body.linkCards, contents]) : ''),
  ).slice(0, 12)
  return { id, original, body, html: next.html, changes, notes, code, wish, picture, separate, restore, steps }
}
/**
 * Apply a planned edit. p is the tab that planEdit() left open in HTML mode. fresh is an untouched
 * one: when no words change, the body is not retyped unless its emphasis would be lost.
 */
export async function applyEdit(p, fresh, site, plan, replace) {
  if (!plan.separate) {
    const done = await editOnce(p, fresh, site, plan, replace)
    return plan.restore ? restoreEmphasis(fresh, site, plan.id, done) : done
  }
  // With an HTML change and a new cover in one save, the editor and og:image
  // can show the new upload while the public category still has an empty fname.
  const { thumbnail, ...wish } = plan.wish
  const body = await editOnce(p, fresh, site, { ...plan, wish }, replace)
  let verified = false
  try {
    const original = await matchingPost(await fresh(), site, plan.id, body.wanted, true)
    check(original, '저장된 본문과 발행 정보를 확인할 수 없습니다')
    verified = true
    check(hash(await readFile(thumbnail)) === plan.picture, '확인한 썸네일 파일이 바뀌었습니다')
    const cover = await editOnce(null, fresh, site, {
      id: plan.id, original, wish: { thumbnail }, samePanel: true,
    })
    cover.notes.unshift(...body.notes)
    return plan.restore ? await restoreEmphasis(fresh, site, plan.id, cover) : cover
  } catch (e) {
    if (e.code === 'EDIT_SPLIT_STOPPED') throw e
    const status = !verified ? '본문 수정 결과를 확인하지 못해 썸네일을 지정하지 않았습니다'
      : e.code === 'PUBLISH_UNCERTAIN' ? '본문은 확인했으나 썸네일 저장 결과가 불확실합니다'
      : '본문은 저장됐고 썸네일은 따로 저장하지 못했습니다'
    throw failure(status + '. ' + e.message, 'EDIT_SPLIT_STOPPED')
  }
}
// The cover is in place but the basic editor saved the body without its emphasis. Save it once more.
async function restoreEmphasis(fresh, site, id, done) {
  try {
    const tab = await fresh()
    const saved = await matchingPost(tab, site, id, done.wanted, true)
    check(saved, '썸네일을 저장한 글을 확인할 수 없습니다')
    await typeHtml(tab, saved.html)
    const { wanted, notes } = await finishEdit(
      tab, site, { id, original: saved, wish: {}, samePanel: true }, saved.html,
    )
    wanted.panel = { ...done.wanted.panel, ...wanted.panel }
    return { wanted, notes: [...done.notes, ...notes] }
  } catch (e) {
    throw failure(
      '썸네일 저장 버튼은 눌렀지만 편집기가 지운 강조 서식을 되돌렸는지 확인하지 못했습니다. ' + e.message,
      'EDIT_SPLIT_STOPPED',
    )
  }
}
async function editOnce(p, fresh, site, plan, replace) {
  const { id, original, html, wish } = plan
  await allowed(site, 'edit')
  let tab = p
  let typed = null
  const warnings = []
  if (plan.body) {
    const shown = await cm(p)
    check((keepEmphasis(original.html, shown) ?? shown) === original.html, '편집기 내용이 읽은 글과 다릅니다')
    const filled = await writer(p, site, null, id).refill(plan.body, original)
    typed = filled.html
    warnings.push(...filled.warnings)
  } else if (replace || wish.tables) {
    check(
      keepEmphasis(original.html, await cm(p)) === original.html,
      '편집기 내용이 읽은 글과 다릅니다',
    )
    await replaceWords(p, site, original.title, html, replace)
    typed = html
  } else {
    tab = await fresh()
    // Saving from the basic editor sends its own copy of the body, without the emphasis.
    if (original.emphasis && !wish.thumbnail) {
      typed = (await post(tab, site, id, 'editor')).html
      check(canonical(typed) === canonical(original.html), '글이 그사이 바뀌었습니다. 반영하지 않았습니다')
      await typeHtml(tab, typed)
    } else await openEditor(tab, site, id)
  }
  try {
    const done = await finishEdit(tab, site, plan, typed)
    done.notes.push(...warnings)
    return done
  } catch (e) {
    if (e.code !== 'PUBLISH_UNCERTAIN') await closePanel(tab)
    throw e
  }
}
async function finishEdit(p, site, { id, original, body, wish, samePanel }, html) {
  const start = await metadata(p)
  check(
    start.title === original.title &&
      start.category === original.category &&
      sameTags(start.tags, original.tags),
    '글이 그사이 바뀌었습니다. 반영하지 않았습니다',
  )
  if (wish.title !== undefined) await p.fill('textarea.textarea_tit', wish.title)
  let { category } = original
  if (wish.category !== undefined && wish.category !== category)
    category = await pickCategory(p, wish.category)
  const tags = wish.tags ?? original.tags
  const without = (all, others) => all.filter((x) => !others.map(tagKey).includes(tagKey(x)))
  for (const name of without(original.tags, tags)) await removeTag(p, name)
  await addTags(p, without(tags, original.tags))
  const wanted = { title: wish.title ?? original.title, category, tags, html: html ?? original.html }
  if (wish.tables) wanted.tableEdit = true
  if (body) wanted.newBody = true
  if (html === null && original.emphasis) wanted.bare = true
  const m = await metadata(p)
  check(
    m.title === wanted.title && m.category === category && sameTags(m.tags, tags),
    '제목, 분류, 태그가 요청과 다릅니다. 반영하지 않았습니다',
  )
  await openPanel(p)
  const notes = []
  const { topic, chosen, button, date } = original.panel
  const moved = await readPanel(p)
  if (samePanel)
    check(['thumbnail', 'comments', 'topic'].every((k) => moved[k] === original.panel[k]),
      '발행 정보가 그사이 바뀌었습니다')
  const keep = wish.topic === undefined && moved.topic !== topic
  if (keep && moved.topicLocked)
    notes.push('분류를 바꾸면서 티스토리가 홈주제도 바꿨습니다: ' + topic + ' → ' + moved.topic)
  wanted.panel = {
    ...(samePanel ? { topic: moved.topic, comments: moved.comments } : {}),
    ...(await fillPanel(p, keep && !moved.topicLocked ? { ...wish, topic } : wish)),
    chosen,
    button,
    date,
  }
  const now = await panel(p)
  check(
    now.chosen === chosen && now.button === button && (now.date ?? null) === date,
    '공개 범위나 원래 발행일이 유지되지 않습니다. 반영하지 않았습니다',
  )
  check(
    new URL(await p.url()).pathname === '/manage/newpost/' + id,
    '다른 글의 화면입니다. 반영하지 않았습니다',
  )
  check(html === null || (await cm(p)) === html, '반영 직전 본문 변경')
  await press(p, now)
  return { wanted, notes }
}
export async function typeHtml(p, html) {
  await click(p, '.cm-s-tistory-html', 'HTML 본문 선택')
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await p.keyboard.paste(html)
  check((await cm(p)) === html, '붙여넣기 결과 불일치')
}
async function replaceWords(p, site, title, html, replace) {
  const views = async () => [
    await showPreview(p, site, title),
    await showPreview(p, site, title, { mobile: true }),
  ]
  const before = replace ? await views() : null
  await typeHtml(p, html)
  const after = await views()
  if (!replace) {
    for (const v of after) {
      check(v.flowMatches && v.tablesMatch, '표의 셀 또는 미리보기 본문이 원고와 다릅니다')
      check(!v.overflow, '표 문서가 미리보기 너비를 넘습니다')
    }
    return
  }
  // Expect the page as it was with only these words changed. Where the words also appear across
  // tags, which rewrite() leaves alone, compare the page with its own HTML instead.
  const text = (s) =>
    JSON.stringify(s.normalize('NFC').replace(/[\s\u200b\ufeff]/g, '')).slice(1, -1)
  const expected = (flow) =>
    replace.reduce((s, x) => s.replaceAll(text(x.from), () => text(x.to)), flow)
  for (const [i, view] of after.entries())
    check(
      expected(before[i].flow) === view.flow || (before[i].flowMatches && view.flowMatches),
      '미리보기에서 바꾸려던 부분 말고도 달라진 곳이 있습니다. 반영하지 않았습니다',
    )
}
