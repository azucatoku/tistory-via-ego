import { createHash } from 'node:crypto'

export const hash = (s) => createHash('sha256').update(s).digest('hex')
export function requireThat(ok, reason) {
  if (!ok) throw Error(reason)
}
// Attach a stable code so an agent can tell the cases apart without parsing the sentence.
export function failure(reason, code, extra = {}) {
  return Object.assign(Error(reason), { code, ...extra })
}
export const READY = '#editor-mode-layer-btn-open'
const AUTOSAVED = /(\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.\s*\d{1,2}:\d{2})에 저장된 글이 있습니다/
export const autosavedAt = (text) => AUTOSAVED.exec(text || '')?.[1] ?? null
// info() rejects when a dialog opens while it runs, and may not answer at all. Never read
// either case as "no dialog".
export async function pendingDialog(p) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer
    const limit = new Promise((resolve) => (timer = setTimeout(resolve, 3000, null)))
    const info = await Promise.race([Promise.resolve(p.info()).catch(() => null), limit])
    clearTimeout(timer)
    if (info) return info.dialog ?? null
  }
  throw failure('탭이 응답하지 않습니다. 이 탭에서 더 작업하지 마세요', 'PAGE_UNRESPONSIVE')
}
export function dialogFailure(dialog) {
  const savedAt = autosavedAt(dialog.message)
  return savedAt
    ? failure(
        savedAt +
          '에 자동저장된 글이 있어 멈췄습니다. 창은 누르지 않았습니다. 새 글을 입력하면 자동저장된 내용이 사라지므로 사용자에게 먼저 확인하세요. 이전 실행이 남긴 입력일 수도 있습니다',
        'AUTOSAVE_PENDING',
        { savedAt },
      )
    : failure('브라우저 대화상자를 먼저 확인하세요', 'DIALOG_OPEN')
}
export async function assertNoDialog(p) {
  const dialog = await pendingDialog(p)
  if (dialog) throw dialogFailure(dialog)
}
export function origin(site) {
  const u = new URL(site)
  requireThat(
    u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      u.pathname === '/' &&
      !u.search &&
      !u.hash,
    'HTTPS 블로그 루트 주소가 필요합니다',
  )
  return u.origin
}
export function natural(id) {
  requireThat(/^[1-9]\d*$/.test(String(id)), '숫자 ID나 페이지 번호 필요')
  return String(id)
}
export async function route(p, site, path) {
  await assertNoDialog(p)
  const url = new URL(await p.url())
  requireThat(
    url.origin === origin(site) && url.pathname.replace(/\/$/, '') === path,
    '대상 블로그, 로그인 또는 화면을 확인하세요',
  )
  requireThat(
    !(await p.evaluate(() =>
      /과도한 접근 요청|블로그 사용이 잠시 중단/.test(document.body.innerText.slice(0, 260)),
    )),
    '접근 제한. 수집을 중단하세요',
  )
  return url
}
export async function visit(p, site, path, query = {}) {
  requireThat(/^\/(?:manage\/[a-z0-9/]+|\d+)$/.test(path), '경로 오류')
  const u = new URL(path, origin(site))
  u.search = new URLSearchParams(query).toString()
  await p.goto(u.href, { waitUntil: 'domcontentloaded' })
  await assertNoDialog(p)
  requireThat(
    new URL(await p.url()).origin === u.origin,
    '다른 사이트로 이동했습니다. 로그인 또는 주소 확인 필요',
  )
}
// A dialog that opens during a click belongs to the user unless the caller expects it.
export async function click(p, selector, label, { dialog = false } = {}) {
  const press = () => p.click(selector, { label })
  // Looking a button up by role can hang while embedded videos load. Nothing was pressed yet.
  const receipt = await press().catch((e) => {
    if (!selector.startsWith('loc=role:') || !/getFullAXTree/.test(e.message)) throw e
    return press()
  })
  if (receipt?.dialog && !dialog) throw dialogFailure(receipt.dialog)
  return receipt
}
// A press on something still moving is lost: the mouse goes down on it and up beside it.
export const settle = (p, selector) =>
  p.evaluate(async (selector) => {
    let last = null
    for (let still = 0, i = 0; still < 5 && i < 60; i++) {
      const r = document.querySelector(selector)?.getBoundingClientRect()
      if (!r?.width) return
      const now = [r.left, r.top, r.width, r.height].map(Math.round).join()
      still = now === last ? still + 1 : 0
      last = now
      await new Promise((x) => setTimeout(x, 50))
    }
  }, selector)
export const cm = (p) =>
  p.evaluate(() => document.querySelector('.cm-s-tistory-html')?.CodeMirror?.getValue())
export async function changeMode(p, name) {
  requireThat(['HTML', '기본모드', '마크다운'].includes(name), '모드 이름 오류')
  const current = await p.evaluate(() =>
    [...document.querySelectorAll('button .mce-txt')]
      .find((x) => x.offsetWidth && ['HTML', '기본모드', '마크다운'].includes(x.textContent.trim()))
      ?.textContent.trim(),
  )
  requireThat(current, '모드 버튼 확인 필요')
  if (current === name) return
  // A large paste can leave a temporary overlay over the toolbar. The hidden
  // editor also has the same label. Wait for a hit on the visible button.
  const modeButton = (label) => {
    const buttons = [...document.querySelectorAll('button:has(> .mce-txt)')]
    return buttons.findIndex((b) => {
      if (b.disabled || b.querySelector('.mce-txt')?.textContent.trim() !== label) return false
      const r = b.getBoundingClientRect()
      return r.width && r.height && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    }) + 1
  }
  // Opening this list changes no text, so a press the toolbar was not ready for is made again,
  // up to three times. A dialog is never pressed past.
  for (let left = 2; ; left--) {
    await p.waitForFunction(modeButton, current, { timeout: 10000 })
    // After a long paste the editor sits at the end of the text. The toolbar is still drawn at the
    // top, but it belongs to the part scrolled away, so the press is refused. Go back to the top.
    await p.evaluate(() => {
      for (const b of document.querySelectorAll('button:has(> .mce-txt)'))
        for (let el = b.offsetWidth ? b : null; el; el = el.parentElement) if (el.scrollTop) el.scrollTop = 0
    })
    const index = await p.evaluate(modeButton, current)
    try {
      requireThat(index, '편집 모드 버튼이 가려졌습니다')
      await click(p, 'button:has(> .mce-txt) >> nth=' + (index - 1), '작성 모드 목록 열기')
      break
    } catch (e) {
      if (!left || e.code) throw e
      await new Promise((x) => setTimeout(x, 700))
    }
  }
  // The basic editor shows the body it held before, then replaces every element of it.
  // Mark the old ones to see that happen. The words alone cannot tell the two apart.
  if (name === '기본모드')
    await p.evaluate(() => {
      const { body } = document.querySelector('#editor-tistory_ifr')?.contentDocument ?? {}
      for (const el of body?.children ?? []) el.heldBefore = true
    })
  const r = await click(p, '.mce-text:text-is("' + name + '")', '편집 모드 전환', { dialog: true })
  if (r.dialog) {
    requireThat(
      r.dialog.type === 'confirm' && r.dialog.message.startsWith('작성 모드를 변경'),
      '알 수 없는 경고',
    )
    await p.acceptDialog()
  }
  await p.waitForFunction(
    (s) => document.querySelector(s)?.offsetWidth > 0,
    {
      기본모드: '#editor-tistory_ifr',
      HTML: '.cm-s-tistory-html',
      마크다운: '.cm-s-tistory-markdown',
    }[name],
    { timeout: 5000 },
  )
  if (name === '기본모드')
    await p
      .waitForFunction(
        () => {
          const { children } = document.querySelector('#editor-tistory_ifr').contentDocument.body
          return children.length > 0 && [...children].every((el) => !el.heldBefore)
        },
        undefined,
        { timeout: 5000 },
      )
      .catch(() => {})
}
// The next two work on a new post and on a published one. The caller checks the screen first.
export async function pickCategory(p, name) {
  const bare = (s) => s.replace(/\s*\(비공개\)$/, '')
  const before = bare((await metadata(p)).category ?? '')
  await click(p, '#category-btn', '카테고리 목록 열기')
  const options = await p.evaluate(() =>
    [...document.querySelectorAll('[role=option]')].map((x) => ({ id: x.id, text: x.innerText })),
  )
  const { found, near } = findCategory(options, name)
  requireThat(
    found.length === 1 && /^category-item-[-\d]+$/.test(found[0].id),
    '카테고리 없음 또는 중복: ' +
      name +
      '. 고를 수 있는 이름: ' +
      near
        .slice(0, 12)
        .map((x) => (x.parent ? x.parent + '/' : '') + x.name)
        .join(', ') +
      '. 없는 분류는 사용자가 요청했을 때 {"do": "category"}로 만들 수 있습니다',
  )
  // The button shows a name only. Moving between two categories of the same name could not be
  // seen there, so that is left to the user.
  const twins = options.filter((x) => bare(x.text.trim().replace(/^-\s*/, '')) === bare(found[0].name)).length
  if (twins > 1 && before === bare(found[0].name)) {
    await click(p, '#category-btn', '카테고리 목록 닫기')
    requireThat(false, '같은 이름의 분류로 옮기는 것은 확인할 수 없습니다. 사용자에게 편집기에서 직접 바꿔 달라고 하세요')
  }
  await click(p, '#' + found[0].id, '지정 카테고리 선택')
  const { category } = await metadata(p)
  requireThat(bare(category) === bare(found[0].name), '카테고리 대조 필요')
  return category
}
/**
 * The editor lists a child as "- 이름" right below its parent. A name is one of those names, or
 * "상위/하위", which is how Tistory writes the path elsewhere.
 */
export function findCategory(options, name) {
  let top = null
  const all = options.map(({ id, text }) => {
    const child = /^-\s/.test(text.trim())
    const label = text.trim().replace(/^-\s*/, '')
    if (!child) top = label
    return { id, name: label, parent: child ? top : null }
  })
  // A hidden category carries a suffix that people leave out when they name it.
  const pick = (list, want) => {
    const exact = list.filter((x) => x.name === want)
    return exact.length ? exact : list.filter((x) => x.name === want + ' (비공개)')
  }
  let found = pick(all, name)
  const cut = name.indexOf('/')
  if (!found.length && cut > 0) {
    const [up, leaf] = [name.slice(0, cut), name.slice(cut + 1)]
    found = pick(all.filter((x) => [up, up + ' (비공개)'].includes(x.parent)), leaf)
  }
  const leaf = name.split('/').pop()
  const near = all.filter((x) => x.name.includes(leaf) || leaf.includes(x.name))
  return { found, near: near.length ? near : all }
}
export async function addTags(p, names) {
  for (const name of names) {
    await p.fill('input[name=tagText]', name)
    await p.press('input[name=tagText]', 'Enter')
  }
}
export async function removeTag(p, name) {
  const found = await p.evaluate((name) => {
    document.querySelector('#tc-remove-tag')?.removeAttribute('id')
    const all = [...document.querySelectorAll('a.btn_delete')].filter(
      (x) => x.textContent.trim() === name + ' 태그 삭제',
    )
    if (all.length === 1) all[0].id = 'tc-remove-tag'
    return all.length
  }, name)
  requireThat(found === 1, '지울 태그를 찾을 수 없습니다: ' + name)
  await click(p, '#tc-remove-tag', '태그 삭제')
}
export const metadata = (p) =>
  p.evaluate(() => ({
    title: document.querySelector('textarea.textarea_tit')?.value,
    category: document.querySelector('#category-btn .mce-txt')?.innerText.trim(),
    tags: [...document.querySelectorAll('a[aria-label$=" 태그 수정"]')].map((x) =>
      x.getAttribute('aria-label').replace(/ 태그 수정$/, ''),
    ),
  }))
