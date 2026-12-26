/**
 * The single entry point. A job file says what to do, and the result is one JSON object.
 * "until" writes a post: compose, enter, preview, save or publish once, read back. Those steps
 * share one process, so a ticket or an expected value never has to leave it. "do" names
 * everything else.
 */
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as archive from './archive.mjs'
import { addCategory, parseCategory } from './category.mjs'
import { failure, hash, origin, requireThat as check } from './common.mjs'
import { compose, manuscriptId, stable, validateDraft } from './draft.mjs'
import { checkArticle, checkSkin } from './frontend.mjs'
import { allowed, applyEdit, checkOptions, confirmPost, planEdit, verifyCategoryCover } from './publish.mjs'
import * as reader from './reader.mjs'
import { comparePages, inspect, lighthouse } from './seo.mjs'
import { writer } from './writer.mjs'

const STEPS = ['compose', 'preview', 'save', 'publish']
const KEYS =
  'until visibility thumbnail topic comments site replaceAutosave title category tags toc blocks html photos linkCards'.split(
    ' ',
  )

function read(input, folder) {
  const unknown = Object.keys(input).filter((k) => !KEYS.includes(k))
  check(
    !unknown.length,
    '모르는 항목: ' + unknown.join(', ') + '. 쓸 수 있는 항목: ' + KEYS.join(', '),
  )
  check(STEPS.includes(input.until), 'until은 compose, preview, save, publish 중 하나입니다')
  check(
    input.visibility === undefined ||
      (input.until === 'publish' && ['private', 'public'].includes(input.visibility)),
    'visibility는 publish에서만 쓰며 private 또는 public입니다',
  )
  for (const k of ['topic', 'comments'])
    check(input[k] === undefined || input.until === 'publish', k + '는 publish에서만 씁니다')
  check(!input.blocks !== !input.html, 'blocks와 html 중 하나만 쓰세요')
  check(
    !input.blocks || !input.photos,
    'blocks를 쓸 때는 photos 대신 image 블록으로 사진을 넣으세요',
  )
  const { title, category, tags = [], toc, html } = input
  const found = (x) =>
    typeof x?.file === 'string' ? { ...x, file: resolve(folder, local(x.file)) } : x
  const photos = input.photos?.map(found)
  const blocks = input.blocks?.map((b) => (b?.image ? { ...b, image: found(b.image) } : b))
  const draft = blocks
    ? compose({ title, category, tags, toc, blocks })
    : { title, category, tags, html, ...(photos && { photos }) }
  if (input.linkCards !== undefined) draft.linkCards = input.linkCards
  validateDraft(draft)
  return draft
}
// Never replace a file the user may have edited since.
async function keepBoth(file, text, same = (a, b) => a === b) {
  for (let n = 1; ; n++) {
    const path = n === 1 ? file : file.replace(/\.json$/, '-' + n + '.json')
    const old = await readFile(path, 'utf8').catch((e) => {
      if (e.code !== 'ENOENT') throw e
      return null
    })
    if (old === null) await writeFile(path, text, { flag: 'wx' })
    if (old === null || same(old, text)) return path
  }
}

// Both files live in the system's temporary folder and hold digests and times, never a post.
const state = (site, kind) => join(tmpdir(), 'tistory-via-ego-' + hash(site).slice(0, 16) + kind)
// The blog has one autosave and one draft list, so only one job may write at a time.
async function alone(site, work) {
  const file = state(site, '.lock')
  const held = async () => {
    const [pid, age] = await Promise.all([
      readFile(file, 'utf8').then(Number, () => 0),
      stat(file).then(
        (x) => Date.now() - x.mtimeMs,
        () => 0,
      ),
    ])
    if (age > 30 * 60000) return false
    if (!pid) return age < 60000
    try {
      return process.kill(pid, 0)
    } catch (e) {
      return e.code === 'EPERM'
    }
  }
  const take = () =>
    writeFile(file, String(process.pid), { flag: 'wx' }).then(
      () => true,
      (e) => {
        if (e.code === 'EEXIST') return false
        throw e
      },
    )
  if (!(await take())) {
    const busy = await held()
    if (!busy) await rm(file, { force: true })
    if (busy || !(await take()))
      throw failure('이 블로그에서 다른 글쓰기가 진행 중입니다. 끝난 뒤 다시 실행하세요', 'BUSY')
  }
  try {
    return await work()
  } finally {
    await rm(file, { force: true }).catch(() => {})
  }
}

// Tistory shows the autosave time in Korean time, to the minute.
const instant = (text) => {
  const [y, m, d, h, min] = text.match(/\d+/g).map(Number)
  return Date.UTC(y, m - 1, d, h - 9, min)
}
// A preview leaves its text in the autosave, and so does reading a saved draft back. The time
// only tells whether looking is worthwhile. The content decides whose autosave it is. A long post
// is cut off there, so it is compared with this run's manuscript when that is still the same one.
async function isOurs(task, site, mine, savedAt, draft) {
  const time = instant(savedAt)
  if (!mine?.outline || time < mine.from - 60000 || time > mine.to + 60000) return false
  const p = await task.newPage()
  try {
    const V = writer(p, site)
    const found = await V.autosaved()
    if (found?.title !== mine.title) return false
    if (found.outline === mine.outline) return true
    return mine.manuscript === manuscriptId(draft) && (await V.beginningOf(draft, mine.images))
  } finally {
    await p.close().catch(() => {})
  }
}
async function enter(task, W, site, consent, last, draft) {
  try {
    return await W.open({ replaceAutosave: consent })
  } catch (e) {
    // A quick run can close before Tistory autosaves. The old autosave is then still there, and
    // the user has already given up that very one. Times show minutes only, so accept this just
    // when that minute had passed before the run. Anything newer then shows a later time.
    const known =
      e.code === 'AUTOSAVE_PENDING' &&
      last?.agreed === e.savedAt &&
      instant(e.savedAt) + 60000 <= last.from
    if (!known && !(e.savedAt && (await isOurs(task, site, last, e.savedAt, draft)))) throw e
    return W.open({ replaceAutosave: e.savedAt })
  }
}
async function readBack(task, site, expected, mine, draft) {
  const view = async (options) => {
    const V = writer(await task.newPage(), site)
    return [V, await V.open({ view: true, ...options })]
  }
  let [V, { autosave }] = await view()
  const { rows, complete } = await V.drafts()
  check(
    rows.some((x) => x.title === expected.title),
    complete ? '임시저장함에 글이 보이지 않습니다' : '임시저장 목록을 끝까지 읽지 못했습니다',
  )
  // Loading the draft would replace an autosave that appeared since.
  if (autosave) {
    check(
      await isOurs(task, site, { ...mine, to: Date.now() }, autosave, draft),
      '임시저장함에 제목은 있습니다. 다른 글이 자동저장되어 있어 본문은 열어 보지 않았습니다',
    )
    ;[V] = await view({ replaceAutosave: autosave })
  }
  return V.verify(expected)
}

async function write(input, path) {
  const draft = read(input, dirname(path))
  const { title } = draft
  if (typeof input.thumbnail === 'string') {
    check(input.thumbnail.trim(), '썸네일 파일 경로를 확인하세요')
    input.thumbnail = resolve(dirname(path), local(input.thumbnail))
  }
  if (input.until !== 'publish' && input.thumbnail !== undefined) {
    check(typeof input.thumbnail === 'string', '썸네일 파일 경로를 확인하세요')
    await checkOptions(input)
    draft.thumbnail = input.thumbnail
  }
  if (input.until === 'compose') {
    const file = await keepBoth(
      path.replace(/(\.json)?$/i, '.draft.json'),
      JSON.stringify(draft, null, 1),
    )
    return { ok: true, done: '원고만 만들었습니다', title, file }
  }
  const site = origin(input.site)
  if (input.until === 'publish') {
    await allowed(site, 'publish')
    await checkOptions(input)
  }
  return alone(site, () => enterAndSave(site, input, draft, hash(path)))
}
async function enterAndSave(site, input, draft, name) {
  const { title } = draft
  const last = await readFile(state(site, '.json'), 'utf8').then(JSON.parse, () => null)
  const task = await globalThis.taskSpace('Tistory: ' + title)
  const page = await task.newPage()
  // A stopped run of the same post leaves its tabs open for inspection. This run replaces them.
  for (const old of await task.pages())
    if (old.label !== page.label) await old.close().catch(() => {})
  const W = writer(page, site)
  const from = Date.now()
  // A plain yes covers one run. Saved in the file, it must not answer for a later autosave.
  const used = [last?.consumed ?? []].flat()
  const consent = input.replaceAutosave === true ? !used.includes(name) : input.replaceAutosave
  const mine = () => ({ from, to: Date.now(), manuscript: manuscriptId(draft), ...W.written() })
  const note = (result, text) => (result.warnings = [...(result.warnings ?? []), text])
  const publishing = input.until === 'publish'
  let result,
    agreed = last?.agreed ?? null
  try {
    // Running a publish job again after an unclear result must not post the same thing twice.
    if (publishing) {
      if ((await sameTitle(task, site, title)).length)
        throw failure('같은 제목의 글이 이미 있습니다. 발행하지 않았습니다', 'ALREADY_POSTED')
      if ((await tries(site)).some((x) => x.title === hash(title)))
        throw failure(
          '조금 전에 이 제목으로 발행 버튼을 눌렀는데 글이 아직 목록에 없습니다. 중복을 막으려고 발행하지 않았습니다. 30분 뒤에도 없으면 다시 실행하세요',
          'ALREADY_TRIED',
        )
    }
    const { autosave } = await enter(task, W, site, consent, last, draft)
    agreed = autosave ?? agreed
    const ticket = await W.stage(draft, { repeat: publishing })
    const checked = await W.review(ticket)
    result = { ok: true, done: '미리보기까지 확인했습니다. 저장하지 않았습니다', title }
    if (checked.expected.thumbnail) result.thumbnailChecked = true
    if (input.until === 'save') result = await saveOnce(task, site, W, ticket, checked, mine, draft)
    if (input.until === 'save' && checked.expected.thumbnail && !result.thumbnailChecked) {
      result.thumbnailChecked = false
      note(result, '별도 썸네일의 저장을 확인할 수 없습니다. 다시 저장하지 말고 발행할 때 같은 파일을 확인하세요.')
    }
    if (publishing)
      result = await publishOnce(task, site, W, ticket, checked, input)
    if (publishing && result.ok && ticket.same)
      note(result, '임시저장함에 같은 제목의 초안이 남아 있습니다')
    for (const text of checked.warnings) note(result, text)
    if (autosave && consent)
      note(result, autosave + '에 자동저장되어 있던 글은 새 글로 바뀌었거나 곧 바뀝니다')
  } catch (e) {
    result = told(e)
  }
  // Whatever happens from here on, the outcome above stands.
  if (W.touched())
    await writeFile(
      state(site, '.json'),
      JSON.stringify({
        ...mine(),
        agreed,
        consumed: [...used, ...(input.replaceAutosave === true ? [name] : [])].slice(-100),
      }),
    ).catch(() => {})
  if (result.ok || !W.touched())
    await task
      .finish({ keep: [] })
      .catch((e) => note(result, '작업 탭을 닫지 못했습니다: ' + e.message))
  else result.space = task.spaceId
  return result
}
// Search finds old posts but lags a few seconds behind. The first page shows new ones at once.
async function sameTitle(task, site, title, { fresh = false } = {}) {
  const p = await task.newPage()
  try {
    const found = new Map()
    for (let attempt = 0; ; attempt++) {
      const lists = [await reader.list(p, site, 'posts')]
      if (!fresh) lists.push(await reader.list(p, site, 'posts', { query: title }))
      check(!lists[1]?.next, '같은 제목의 글이 있는지 목록에서 다 확인하지 못했습니다')
      const rows = lists.flatMap((l) => l.rows)
      check(
        rows.every((x) => x.title && x.visibility),
        '글 목록의 제목이나 공개 범위를 읽지 못했습니다',
      )
      for (const x of rows) if (x.title === title) found.set(x.id, x)
      if (!fresh || found.size || attempt === 3) return [...found.values()]
      await new Promise((r) => setTimeout(r, 3000))
    }
  } finally {
    await p.close().catch(() => {})
  }
}
// A press whose result is unknown may still arrive. Remember it across runs, as a digest.
async function tries(site, change) {
  const file = state(site, '.tries.json')
  const old = await readFile(file, 'utf8').then(JSON.parse, () => [])
  const recent = old.filter((x) => Date.now() - x.at < 30 * 60000)
  if (!change) return recent
  await writeFile(file, JSON.stringify(change(recent)))
}
const SHOWN = { private: '비공개', public: '공개' }
async function publishOnce(task, site, W, ticket, checked, options) {
  const { title } = ticket
  const { visibility = 'private' } = options
  let reason = null,
    panel = null
  const { html } = await W.content()
  try {
    const onPress = () => tries(site, (all) => [...all, { title: hash(title), at: Date.now() }])
    ;({ panel } = await W.publish(ticket, checked, visibility, { ...options, onPress }))
  } catch (e) {
    // Any other error came before the button was pressed.
    if (e.code !== 'PUBLISH_UNCERTAIN') throw e
    reason = e.message
    panel = e.panel
  }
  const result = { title, visibility }
  try {
    const found = await sameTitle(task, site, title, { fresh: true })
    check(found.length === 1, '글 목록에 같은 제목의 글이 ' + found.length + '건 있습니다')
    const [{ id, visibility: shown }] = found
    Object.assign(result, { id, url: site + '/' + id })
    // From here on the title itself is found in the list.
    await tries(site, (all) => all.filter((x) => x.title !== hash(title))).catch(() => {})
    check(shown === SHOWN[visibility], '공개 범위가 다르게 표시됩니다: ' + shown)
    const { category, tags } = checked.expected
    const p = await task.newPage()
    check(
      await confirmPost(p, site, id, { title, category, tags, html, panel }),
      '발행된 글이 원고와 다릅니다',
    )
    if (options.thumbnail && visibility === 'public' && category &&
        category !== '카테고리' && !category.endsWith(' (비공개)')) {
      result.categoryCover = await verifyCategoryCover(await task.newPage(), site, id, {
        category: category.split('/').pop().trim(), panel,
      })
    }
    return {
      ok: true,
      done: SHOWN[visibility] + '로 발행하고 원고와 같은 것을 확인했습니다',
      ...result,
    }
  } catch (e) {
    return {
      ok: false,
      code: 'PUBLISHED_UNVERIFIED',
      message:
        '발행 버튼을 한 번 눌렀지만 결과를 확인하지 못했습니다. 다시 실행하지 말고 글 목록을 확인하세요. 원인: ' +
        [reason, e.message].filter(Boolean).join(' / '),
      ...result,
    }
  }
}
async function saveOnce(task, site, W, ticket, checked, mine, draft) {
  const { title } = ticket
  const unverified = (reason) => ({
    ok: false,
    code: 'SAVED_UNVERIFIED',
    message:
      '임시저장 버튼을 한 번 눌렀지만 저장된 글을 확인하지 못했습니다. 다시 저장하지 마세요. 원인: ' +
      reason,
    title,
  })
  try {
    await W.save(ticket, checked)
  } catch (e) {
    // Any other error came before the button was pressed.
    if (e.code !== 'SAVE_UNCERTAIN') throw e
  }
  try {
    const back = await readBack(task, site, checked.expected, mine(), draft)
    if (back.ok) {
      const result = { ok: true, done: '임시저장하고 다시 열어 원고와 같은 것을 확인했습니다', title }
      if (checked.expected.thumbnail)
        result.thumbnailChecked = back.thumbnailChecked === true
      return result
    }
    const changed = back.changed.filter((x) => x !== 'preview')
    if (!changed.length) return unverified('다시 연 글의 미리보기 확인 실패. ' + back.previewError)
    return {
      ok: false,
      code: 'SAVED_DIFFERENT',
      message: '임시저장했지만 다시 연 글이 원고와 다릅니다. 다시 저장하지 마세요',
      title,
      changed,
    }
  } catch (e) {
    return unverified(e.message)
  }
}

// Git Bash writes C:/work as /c/work, which Node on Windows reads as C:/c/work.
const local = (file) =>
  /^file:/.test(file)
    ? fileURLToPath(file)
    : process.platform === 'win32'
      ? file.replace(/^\/([a-z])\//i, '$1:/')
      : file
// Errors are part of the result, so a caller reads one format whatever happened.
const told = (e) => ({
  ok: false,
  code: e.code ?? 'STOPPED',
  message: e.message,
  ...Object.fromEntries(
    ['savedAt', 'uploaded', 'total', 'backup'].filter((k) => e[k] !== undefined).map((k) => [k, e[k]]),
  ),
})
async function report(work) {
  const result = await work.catch(told)
  console.log(JSON.stringify(result, null, 1))
  return result
}
async function reading(name, work) {
  const task = await globalThis.taskSpace('Tistory: ' + name)
  const [result, error] = await Promise.resolve(task.newPage())
    .then((p) => work(p, task))
    .then(
      (x) => [x, null],
      (e) => [null, e],
    )
  const left = await task.finish({ keep: [] }).then(
    () => null,
    () => '작업 탭을 닫지 못했습니다. 남은 편집 화면은 저장하지 말고 닫으세요',
  )
  if (error) throw left ? Object.assign(error, { message: error.message + ' / ' + left }) : error
  return left ? { ...result, warnings: [...(result.warnings ?? []), left] } : result
}

// Each entry lists its fields, so a misspelled one is named instead of ignored.
const FILTERS = ['query', 'since', 'before', 'tag', 'category', 'id', 'source', 'limit', 'history']
const text = async (file) =>
  file === undefined ? undefined : (await readFile(file, 'utf8')).replace(/^\ufeff/, '')
const EDITABLE = ['title', 'category', 'tags', 'thumbnail', 'topic', 'comments']
const TASKS = {
  // Titles of the saved drafts. The autosave stays as it is.
  drafts: [
    ['site'],
    ({ site }) =>
      reading('임시저장 목록', async (p) => {
        const V = writer(p, site)
        const { autosave } = await V.open({ view: true })
        const { rows, total, complete } = await V.drafts()
        return { titles: rows.map((x) => x.title), total, complete, autosave }
      }),
  ],
  // One page of the post list, newest first. query searches titles.
  posts: [
    ['site', 'page', 'query'],
    ({ site, page = 1, query }) =>
      reading('글 목록', async (p) => {
        const { rows, total, next } = await reader.list(p, site, 'posts', { page, query })
        const posts = rows.map((x) => ({
          id: x.id,
          title: x.title,
          category: x.category,
          visibility: x.visibility,
          info: x.info,
        }))
        return { total, next, posts }
      }),
  ],
  // Without confirm, show what would change and keep a copy of the post. With it, change it.
  edit: [
    ['site', 'id', 'replace', 'tables', 'body', ...EDITABLE, 'confirm', 'folder'],
    async ({ site, id, replace, body: manuscript, confirm, folder, ...wish }) => {
      site = origin(site)
      await allowed(site, 'edit')
      // A whole new body is written as a post job. Only its html or blocks, photos and cards count.
      const body = manuscript && read(JSON.parse(await text(manuscript)), dirname(manuscript))
      return alone(site, () =>
        reading('글 수정 ' + id, async (p, task) => {
          const plan = await planEdit(p, site, id, { replace, body, ...wish })
          const { title, category, tags, html, visibility, panel } = plan.original
          const shared = { title, url: site + '/' + id, changes: plan.changes }
          if (plan.steps.length) shared.steps = plan.steps
          if (plan.notes.length) shared.warnings = plan.notes
          const { date, topic, comments, thumbnail } = panel
          const copy = { site, id: String(id), title, category, tags, visibility, date, topic }
          // Attachments are signed anew on every visit, which does not make it another version.
          shared.backup = await keepBoth(
            join(folder, 'post-' + id + '-backup.json'),
            JSON.stringify({ ...copy, comments, thumbnail, html }, null, 1),
            (a, b) => stable(a) === stable(b),
          )
          if (confirm === undefined)
            return {
              done: '아직 바꾸지 않았습니다. changes를 사용자에게 보여 주고 동의를 받으세요',
              ...shared,
              confirm: plan.code,
            }
          if (confirm !== plan.code)
            throw failure(
              '확인을 받은 뒤 글이나 바꿀 내용이 달라졌습니다. confirm 없이 다시 실행해 새로 확인받으세요',
              'CONFIRM_AGAIN',
            )
          let reason
          let first
          try {
            const { wanted, notes } = await applyEdit(p, () => task.newPage(), site, plan, replace)
            shared.warnings = notes.length ? notes : undefined
            // Whatever fails from here on, the button has been pressed.
            const same = await Promise.resolve(task.newPage())
              .then((tab) => confirmPost(tab, site, id, wanted, { exact: true }))
              .catch((e) => ((reason = e.message), false))
            if (same) {
              if (wish.thumbnail && visibility === 'public' && wanted.category &&
                  wanted.category !== '카테고리' && !wanted.category.endsWith(' (비공개)')) {
                try {
                  shared.categoryCover = await verifyCategoryCover(await task.newPage(), site, id, wanted)
                } catch (e) {
                  throw failure(
                    '편집기에 수정 내용과 썸네일이 저장됐지만 공개 카테고리에서 확인하지 못했습니다. ' +
                      '다시 저장하지 말고 목록을 확인하세요. ' + e.message,
                    'CATEGORY_COVER_UNVERIFIED', { backup: shared.backup },
                  )
                }
              } else if (wish.thumbnail) shared.categoryCover = null
              return { done: '글을 수정하고 바뀐 내용을 확인했습니다', ...shared }
            }
            reason ??= '다시 연 글이 요청한 내용과 다릅니다'
          } catch (e) {
            if (e.code === 'EDIT_SPLIT_STOPPED')
              throw failure(e.message + ' 전체 수정을 반복하지 마세요.', e.code, { backup: shared.backup })
            if (e.code !== 'PUBLISH_UNCERTAIN') throw e
            reason = e.message
            // Past the body, applyEdit() reports its own code. So the first press is the one in doubt.
            first = plan.separate
          }
          throw failure(
            (first ? '본문 저장 버튼을 한 번 눌렀지만 저장됐는지 확인하지 못했습니다. 썸네일은 저장하지 않았습니다. ' :
              plan.separate ? '본문 확인 후 썸네일을 저장했지만 최종 확인에 실패했습니다. ' :
              '수정 버튼을 한 번 눌렀지만 결과를 확인하지 못했습니다. ') +
              '다시 실행하지 말고 글을 직접 확인하세요. 원본은 ' +
              shared.backup +
              '에 있습니다. 원인: ' +
              reason,
            'EDITED_UNVERIFIED',
            { backup: shared.backup },
          )
        }),
      )
    },
  ],
  // Add one category the user asked for, on the category page.
  category: [
    ['site', 'name', 'position', 'topic'],
    ({ site, ...request }) => {
      site = origin(site)
      parseCategory(request)
      return alone(site, () => reading('분류 추가', (p) => addCategory(p, site, request)))
    },
  ],
  // Append up to five public posts to a JSONL file. Posts already in it are skipped.
  collect: [
    ['site', 'ids', 'file'],
    ({ site, ids, file }) => {
      check(Array.isArray(ids) && ids.length && file, 'ids와 file을 적으세요')
      return reading('글 읽기', async (p) => {
        await p.goto(origin(site) + '/')
        const limit = Math.min(5, ids.length)
        return { ...(await reader.collect(p, site, ids, file, { limit })), file }
      })
    },
  ],
  import: [['db', 'files'], archive.importPosts],
  find: [['db', 'site', ...FILTERS], archive.find],
  profile: [['db', 'site', 'samples', ...FILTERS], archive.profile],
  export: [['db', 'output', 'kind', 'site', ...FILTERS], archive.exportPosts],
  article: [['file'], async ({ file }) => checkArticle(await text(file))],
  skin: [
    ['file', 'css', 'base'],
    async ({ file, css, base }) => {
      const html = await text(file)
      return {
        ...checkSkin(html, { css: await text(css), base: await text(base) }),
        templateSignals: inspect(html).report({ template: true }),
      }
    },
  ],
  seo: [
    ['file', 'url', 'header', 'article', 'mobile', 'mobileUrl', 'mobileHeader', 'ads'],
    async ({ file, url, header, article, mobile, mobileUrl, mobileHeader, ads }) => {
      const options = { article, ads: await text(ads) }
      const pc = inspect(await text(file), { url, header })
      const result = { primary: pc.report(options) }
      if (mobile === undefined) return result
      const other = inspect(await text(mobile), { url: mobileUrl, header: mobileHeader })
      return { ...result, mobile: other.report(options), pair: comparePages(pc, other) }
    },
  ],
  lighthouse: [
    ['files'],
    async ({ files }) => {
      check(Array.isArray(files) && files.length, 'files에 보고서 JSON을 적으세요')
      const reports = []
      for (const file of files)
        reports.push({ file, ...lighthouse(JSON.parse(await text(file))) })
      return { reports }
    },
  ],
  // Close the tabs that a stopped post left open for inspection.
  close: [
    ['space'],
    async ({ space }) => {
      check(Number.isInteger(space), 'space 번호를 적으세요')
      await (await globalThis.taskSpace(space)).finish({ keep: [] })
      return { done: '탭을 닫았습니다' }
    },
  ],
}
const PATHS = ['file', 'db', 'output', 'css', 'base', 'mobile', 'ads', 'body']
async function run(path) {
  const input = JSON.parse(await text(path))
  if (input.do === undefined) return write(input, path)
  const { do: name, ...options } = input
  check(options.folder === undefined, '모르는 항목: folder')
  check(
    Object.hasOwn(TASKS, name),
    '모르는 작업: ' + name + '. 쓸 수 있는 작업: ' + Object.keys(TASKS).join(', '),
  )
  const [fields, work] = TASKS[name]
  const unknown = Object.keys(options).filter((k) => !fields.includes(k))
  check(
    !unknown.length,
    '모르는 항목: ' + unknown.join(', ') + '. 쓸 수 있는 항목: ' + fields.filter((k) => k !== 'folder').join(', '),
  )
  check(options[fields[0]] !== undefined, '빠진 항목: ' + fields[0])
  const here = (x) => resolve(dirname(path), local(String(x)))
  for (const k of PATHS) if (options[k] !== undefined) options[k] = here(options[k])
  if (Array.isArray(options.files)) options.files = options.files.map(here)
  if (typeof options.thumbnail === 'string') options.thumbnail = here(options.thumbnail)
  if (fields.includes('folder')) options.folder = dirname(path)
  return { ok: true, ...(await work(options)) }
}

/** Run a job file. Paths inside it are relative to the file itself. */
export const job = (file) => report(run(local(file)))
