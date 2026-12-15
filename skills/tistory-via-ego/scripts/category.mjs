/**
 * Adding one category on the category page, the way a person does it: open the page, add the
 * row, check what the page shows, save, then open the page again and look. Nothing else on the
 * page is touched. The page saves its whole list at once, so the rows before and after must match.
 */
import { click, failure, requireThat as check, route, visit } from './common.mjs'
import { safeName } from './draft.mjs'

const PAGE = '/manage/category'
export const NO_TOPIC = '주제 없음'
/** A real page needs short pauses between steps. Tests leave them out. */
export const timing = { pace: 1 }
const wait = (ms) => new Promise((r) => setTimeout(r, ms * timing.pace))

/** Check a request before any tab opens. A name is "상위/하위" or a top-level name. */
export function parseCategory({ name, position = 'last', topic = NO_TOPIC }) {
  check(safeName(name), 'name에 만들 분류를 적으세요. 하위 분류는 "상위/하위"로 씁니다')
  const parts = name.split('/')
  check(
    parts.length <= 2 && parts.every((s) => safeName(s) && s.length <= 40),
    '분류 이름은 40자까지입니다. /는 상위와 하위를 나눌 때 한 번만 씁니다',
  )
  check(['first', 'last'].includes(position), 'position은 first(맨 위) 또는 last(맨 아래)입니다')
  check(safeName(topic), 'topic은 티스토리 주제 이름 하나입니다')
  const [parent, leaf] = parts.length === 2 ? parts : [null, parts[0]]
  return { name, parent, leaf, position, topic }
}

/**
 * Where the new row goes among the rows the page shows: whether it is there already, and the
 * rows the page should show once it is added.
 */
export function placeOf(rows, want) {
  const parent = want.parent
  check(
    parent === null || rows.some((x) => x.parent === null && x.name === parent),
    '상위 분류가 없습니다: ' + parent + '. 추가하지 않았습니다. 사용자에게 상위 분류 이름을 확인하세요',
  )
  if (rows.some((x) => x.parent === parent && x.name === want.leaf)) return { exists: true }
  const siblings = rows.filter((x) => x.parent === parent)
  const first = want.position === 'first' && siblings.length > 0
  const at = first
    ? rows.indexOf(siblings[0])
    : parent === null
      ? rows.length
      : rows.findLastIndex((x) => x.name === parent && x.parent === null || x.parent === parent) + 1
  const made = { parent, name: want.leaf, topic: want.topic === NO_TOPIC ? '' : want.topic }
  return {
    exists: false,
    // The page adds a row last. Putting it first takes the move dialog, which lists only
    // categories outside the row's own parent, so a first child starts at the top level.
    viaTop: first && parent !== null,
    above: first ? siblings[0].name : null,
    rows: [...rows.slice(0, at), made, ...rows.slice(at)],
  }
}

// What the page shows, top to bottom: each row's parent, name and topic.
const pageRows = (p) =>
  p.evaluate(() =>
    [...document.querySelectorAll('.list_order .item_order')]
      .filter((x) => !x.querySelector(':scope > .basic_item .wrap_all'))
      .map((x) => {
        const sub = x.closest('.list_sub')
        const name = (y) => y?.querySelector(':scope > .basic_item .txt_name')?.textContent ?? null
        const topic = x.querySelector(':scope > .basic_item .txt_cate')?.textContent.trim() ?? ''
        return {
          parent: sub ? name(sub.parentElement.querySelector(':scope > .item_order')) : null,
          name: x.classList.contains('item_edit') ? null : name(x),
          topic: topic === '주제 없음' ? '' : topic,
        }
      }),
  )
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
async function open(p, site) {
  await visit(p, site, PAGE)
  await route(p, site, PAGE)
  await p.waitForFunction(() => document.querySelector('.list_order .wrap_name'), undefined, {
    timeout: 15000,
  })
  await wait(500)
}
// Buttons on a row appear only while the pointer is over it.
async function rowButton(p, name, button) {
  const found = await p.evaluate(
    ({ name, button }) => {
      document.querySelectorAll('[data-tc-cat]').forEach((x) => delete x.dataset.tcCat)
      const rows = [...document.querySelectorAll('.list_order .item_order')].filter(
        (x) =>
          !x.closest('.list_sub') &&
          x.querySelector(':scope > .basic_item .txt_name')?.textContent === name,
      )
      if (rows.length !== 1) return false
      const row = rows[0].querySelector(':scope > .basic_item')
      const link = [...row.querySelectorAll('.info_btn a')].find((a) => a.textContent.trim() === button)
      if (!link) return false
      row.dataset.tcCat = 'row'
      link.dataset.tcCat = 'button'
      return true
    },
    { name, button },
  )
  check(found, '분류 줄을 찾지 못했습니다: ' + name)
  await p.hover('[data-tc-cat=row] .wrap_name')
  await wait(300)
  await click(p, '[data-tc-cat=button]', '분류 ' + button)
  await wait(500)
}
async function chooseTopic(p, topic) {
  const now = () =>
    p.evaluate(() => document.querySelector('.item_edit .opt_blog > .btn_opt')?.innerText.trim())
  if ((await now()) === topic) return
  await click(p, '.item_edit .opt_blog > .btn_opt', '주제 목록 열기')
  await wait(300)
  const where = await p.evaluate((topic) => {
    for (const li of document.querySelectorAll('.item_edit .opt_blog > .layer_opt > .list_opt > li')) {
      const own = li.querySelector(':scope > label')
      const subs = [...li.querySelectorAll(':scope > .layer_opt label')]
      const leaf = subs.length
        ? subs.find((l) => l.querySelector('input')?.value === topic)
        : own?.querySelector('input')?.value === topic && own
      if (!leaf) continue
      if (subs.length) own.dataset.tcTopic = 'group'
      leaf.dataset.tcTopic = 'leaf'
      return subs.length ? 'sub' : 'top'
    }
    return null
  }, topic)
  check(where, '주제 목록에서 찾지 못했습니다: ' + topic)
  if (where === 'sub') {
    await p.hover('[data-tc-topic=group]')
    await wait(400)
  }
  await click(p, '[data-tc-topic=leaf]', '주제 고르기')
  await wait(300)
  check((await now()) === topic, '주제를 고르지 못했습니다')
}
// The move dialog: choose the reference category by name in each list, then "above it".
async function moveAbove(p, leaf, upper, lower) {
  await rowButton(p, leaf, '이동')
  await p.waitForFunction(() => document.querySelector('.blog_layer .opt_category'), undefined, {
    timeout: 5000,
  })
  for (const [i, name] of [upper, lower].entries()) {
    if (!name) continue
    const mark = (what) =>
      p.evaluate(
        ({ i, name, what }) => {
          document.querySelectorAll('[data-tc-move]').forEach((x) => delete x.dataset.tcMove)
          const box = document.querySelectorAll('.blog_layer .opt_category')[i]
          const el =
            what === 'open'
              ? box?.querySelector('.btn_opt:not([disabled])')
              : [...(box?.querySelectorAll('label.lab_set') ?? [])].find((l) => l.textContent.trim() === name)
          if (el) el.dataset.tcMove = what
          return !!el
        },
        { i, name, what },
      )
    check(await mark('open'), '기준 분류 목록을 열 수 없습니다')
    await click(p, '[data-tc-move=open]', '기준 분류 목록 열기')
    await wait(300)
    check(await mark('pick'), '이동할 기준 분류를 고를 수 없습니다: ' + name)
    await click(p, '[data-tc-move=pick]', '기준 분류 고르기')
    await wait(400)
  }
  check(
    await p.evaluate(() => {
      const first = document.querySelector('.blog_layer .radio_cate label')
      if (!first || first.querySelector('input').disabled || !/위로/.test(first.textContent)) return false
      first.dataset.tcMove = 'above'
      return true
    }),
    '"위로 옮기기"를 고를 수 없습니다',
  )
  await click(p, '[data-tc-move=above]', '위로 옮기기 고르기')
  await wait(200)
  await click(p, '.blog_layer button[type=submit]', '이동 확인')
  await p.waitForFunction(() => !document.querySelector('.blog_layer .opt_category'), undefined, {
    timeout: 5000,
  })
}

/** Add one category, unless it is there already. p is a fresh tab. */
export async function addCategory(p, site, request) {
  const want = parseCategory(request)
  await open(p, site)
  check(
    await p.evaluate(() => document.querySelector('.set_btn .btn_save')?.disabled === true),
    '분류 화면에 저장하지 않은 변경이 있습니다',
  )
  const before = await pageRows(p)
  const place = placeOf(before, want)
  if (place.exists) return { done: '이미 있는 분류입니다. 바꾸지 않았습니다', category: want.name, created: false }

  // Type the row in. Nothing is kept until the save button is pressed.
  if (want.parent && !place.viaTop) await rowButton(p, want.parent, '추가')
  else {
    await click(p, '.wrap_add .lab_add', '최상위 분류 칸 열기')
    await wait(500)
  }
  await p.fill('.list_order .item_edit input.tf_blog', want.leaf)
  await chooseTopic(p, want.topic)
  await click(p, '.list_order .item_edit button[type=submit]', '입력 칸 확인')
  await wait(500)
  if (place.above)
    await moveAbove(p, want.leaf, place.viaTop ? want.parent : place.above, place.viaTop ? place.above : null)
  check(
    same(await pageRows(p), place.rows),
    '화면의 분류 목록이 예상과 다릅니다. 저장하지 않았습니다. 탭을 닫으면 아무것도 바뀌지 않습니다',
  )

  // Save once, then open the page again and look. Anything else, an error included, leaves the
  // result to be checked by hand.
  let after = null
  try {
    const pressed = await click(p, '.set_btn .btn_save', '분류 변경사항 저장', { dialog: true })
    for (let n = 0; n < 3 && !pressed?.dialog && !same(after, place.rows); n++) {
      await wait(1000)
      after = null
      await open(p, site)
      after = await pageRows(p)
    }
  } catch {
    after = null
  }
  if (!same(after, place.rows))
    throw failure(
      '저장 결과를 확인하지 못했거나 저장 뒤 분류 화면이 예상과 다릅니다. 다시 실행하지 말고 블로그 관리의 카테고리 화면을 직접 확인하세요',
      'CATEGORY_DIFFERENT',
    )
  return {
    done: '분류를 만들고 다른 분류가 그대로인 것을 확인했습니다',
    category: want.name,
    created: true,
    position: want.position,
    topic: want.topic,
  }
}
