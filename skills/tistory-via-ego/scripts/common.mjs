export function requireThat(ok, reason) {
  if (!ok) throw Error(reason)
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
  const url = new URL(await p.url())
  requireThat(
    url.origin === origin(site) && url.pathname.replace(/\/$/, '') === path,
    '대상 블로그, 로그인 또는 화면을 확인하세요',
  )
  if ((await p.info()).dialog) throw Error('브라우저 대화상자를 먼저 확인하세요')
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
  if ((await p.info()).dialog) throw Error('복구 또는 로그인 안내를 확인하세요')
  requireThat(
    new URL(await p.url()).origin === u.origin,
    '다른 사이트로 이동했습니다. 로그인 또는 주소 확인 필요',
  )
}
export const click = (p, selector, label) => p.click(selector, { label })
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
  await click(p, 'text="' + current + '"', '작성 모드 목록 열기')
  const r = await click(p, 'text="' + name + '"', '편집 모드 전환')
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
}
export const metadata = (p) =>
  p.evaluate(() => ({
    title: document.querySelector('textarea.textarea_tit')?.value,
    category: document.querySelector('#category-btn .mce-txt')?.innerText.trim(),
    tags: [...document.querySelectorAll('a[aria-label$=" 태그 수정"]')].map((x) =>
      x.getAttribute('aria-label').replace(/ 태그 수정$/, ''),
    ),
  }))
