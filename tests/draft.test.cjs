const { test } = require('node:test')
const assert = require('node:assert/strict')
const { JSDOM } = require('jsdom')
const { mkdtemp, writeFile, readFile, utimes, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const root = '../skills/tistory-via-ego/scripts/'
const { compose, validateDraft, insert, weave, fingerprint, compare, checkPreviews } = require(
  root + 'draft.mjs',
)
const { imageKeys } = require(root + 'images.mjs')
const { writer } = require(root + 'writer.mjs')
const { post, collect } = require(root + 'reader.mjs')
const site = 'https://blog.example.invalid'
const draft = compose({
  title: '화분 일지',
  blocks: [
    '물 & 흙 <기록>\n둘째 줄',
    { heading: '시작' },
    { list: ['흙', '화분'] },
    { quote: '끝' },
  ],
})

test('compose escapes text, preserves line breaks and separates the title', () => {
  assert.match(draft.html, /물 &amp; 흙 &lt;기록&gt;<br \/>둘째 줄/)
  assert.match(draft.html, /<h3 .*시작.*\n<ul><li>흙<\/li><li>화분<\/li><\/ul>\n<blockquote /)
  assert.ok(!draft.html.includes(draft.title))
  for (const override of [
    { title: ' ' },
    { title: '가\n나' },
    { tags: ['가', '가'] },
    { tags: ['#시작'] },
    { html: '[##_File|old|_##]' },
  ]) {
    assert.throws(() => validateDraft({ ...draft, ...override }))
  }
  assert.throws(() => compose({ title: '글', blocks: [{ list: [] }] }))
})
test('insert must target one position and leave attachments intact', () => {
  const src = '[##_Image|item|_##]<p>끝</p>'
  assert.equal(
    insert(src, '$&', { before: '끝' }),
    src.replace('끝', () => '$&끝'),
  )
  for (const opts of [
    {},
    { replace: '미정' },
    { replace: 'item' },
    { before: '끝', after: '끝' },
  ]) {
    assert.throws(() => insert(src, '가', opts))
  }
  assert.throws(() => insert('같음 같음', '나', { replace: '같음' }))
})
test('only transient parameters of attachment tokens are ignored on readback', () => {
  const key = 'credential' + '='
  const make = (value, path = 'asset', tags = ['가', '나']) =>
    fingerprint(
      site,
      { title: '제목', tags },
      '[##_Image|' + path + '?size=1&' + key + value + '|_##]',
    )
  const a = make('a'),
    b = make('b', 'asset', ['나', '가'])
  assert.deepEqual(compare(a, b), { ok: true, byteExact: false, changed: [] })
  assert.equal(compare(a, make('b', 'other')).ok, false)
  assert.equal(compare(a, make('b', 'asset', ['가'])).ok, false)
})
test('incomplete, overloaded, or missing mobile media prevents saving', () => {
  const pc = {
    title: '글',
    width: 900,
    textLength: 2,
    textMatches: true,
    flowMatches: true,
    missing: 0,
    unloaded: 0,
    badFiles: 0,
    overflow: false,
    images: 1,
    files: 0,
  }
  const mobile = { ...pc, width: 380 }
  checkPreviews('글', pc, mobile, { images: 1 })
  for (const override of [
    { width: 800 },
    { overflow: true },
    { unloaded: 1 },
    { images: 0 },
    { badFiles: 1 },
    { missing: 1 },
    { flowMatches: false },
  ]) {
    assert.throws(() => checkPreviews('글', pc, { ...mobile, ...override }))
  }
  assert.throws(() => checkPreviews('글', pc, mobile, { images: 2 }))
  assert.throws(() => checkPreviews('글', pc, mobile, { files: 1 }))
})

// Only local functions from the skill run in this DOM. No browser session or network.
function page(t, store = []) {
  const url = site + '/manage/newpost/?type=post'
  const dom = new JSDOM(
    '<textarea class="textarea_tit"></textarea><div id="category-btn"><span class="mce-txt">카테고리</span></div><button><span class="mce-txt">HTML</span></button><iframe id="editor-tistory_ifr"></iframe><div class="cm-s-tistory-html CodeMirror"></div><a class="action" href="#">임시저장</a><a class="count"></a>\n0개의 파일을 업로드 중입니다.',
    { url, runScripts: 'outside-only' },
  )
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  function layout(frame) {
    Object.defineProperties(frame.HTMLElement.prototype, {
      innerText: {
        get() {
          return this.textContent
        },
      },
      offsetWidth: {
        get() {
          return Number(this.dataset.width || 900)
        },
      },
    })
  }
  layout(w)
  layout(d.querySelector('iframe').contentWindow)
  // The state open() leaves behind in a tab meant for writing.
  d.documentElement.dataset.tcRole = 'write'
  const title = d.querySelector('textarea'),
    count = d.querySelector('a.count')
  count.textContent = String(store.length)
  const p = {
    d,
    html: '',
    saves: 0,
    url: async () => w.location.href,
    info: async () => ({}),
    goto: async (dest) => {
      assert.equal(dest, site + '/manage/post')
      p.url = async () => url
    },
    waitForSelector: async (s) => assert.equal(s, '#editor-mode-layer-btn-open'),
    evaluate: async (fn, arg) => w.eval('(' + fn.toString() + ')')(arg),
    waitForFunction: async (fn, arg) => assert.ok(await p.evaluate(fn, arg), 'unmet wait: ' + fn),
    fill: async (s, v) => {
      d.querySelector(s).value = v
    },
    keyboard: {
      press: async (key) =>
        assert.equal(key, process.platform === 'darwin' ? 'Meta+a' : 'Control+a'),
      paste: async (value) => {
        p.html = value
      },
    },
    click: async (s) => {
      if (s === 'a.count') {
        const dialog = d.createElement('div')
        dialog.setAttribute('role', 'dialog')
        dialog.innerHTML = '<div class="wrap_save"></div>'
        if (!store.length) dialog.firstChild.textContent = '임시저장된 글이 없습니다'
        for (const item of store) {
          const a = d.createElement('a')
          a.className = 'link_info'
          a.textContent = item.title
          dialog.firstChild.append(a)
        }
        d.body.append(dialog)
      } else if (
        s === '[role=dialog] button:text-is("취소")' ||
        s.startsWith('.wrap_save a.link_info >> nth=')
      ) {
        if (s.startsWith('.wrap_save')) {
          const saved = store[Number(s.split('=').pop())]
          title.value = saved.title
          p.html = saved.html
        }
        d.querySelector('[role=dialog]').remove()
      } else if (s === '#preview-btn') {
        const frame = d.createElement('iframe')
        frame.setAttribute('srcdoc', '')
        d.body.append(frame)
        layout(frame.contentWindow)
        const doc = frame.contentDocument
        doc.title = title.value
        doc.body.innerHTML = '<div class="contents_style">' + (p.rendered ?? p.html) + '</div>'
        Object.defineProperty(doc, 'readyState', { value: 'complete' })
      } else if (s === 'text="아이폰 X"') d.querySelector('[srcdoc]').dataset.width = 375
      else if (s === 'loc=role:button[name="닫기"]') d.querySelector('[srcdoc]').remove()
      else if (s === 'a.action:text-is("임시저장")') {
        p.saves++
        if (p.uncertain) throw Error('uncertain')
        store.push({ title: title.value, html: p.html })
        count.textContent = String(store.length)
      } else
        assert.ok(
          ['.cm-s-tistory-html', 'loc=role:button[name="Mobile"]'].includes(s),
          'unexpected click ' + s,
        )
      return {}
    },
  }
  d.querySelector('.CodeMirror').CodeMirror = { getValue: () => p.html }
  return p
}

test('stage → review → one save → new tab readback', async (t) => {
  const store = [],
    p = page(t, store),
    w = writer(p, site)
  await assert.rejects(w.open(), /새 작업 탭/)
  p.url = async () => 'about:blank'
  await w.open({ settle: 0 })
  const ticket = await w.stage(draft)
  const copied = structuredClone(ticket)
  const resumed = writer(p, site, structuredClone(ticket))
  const review = await resumed.review(ticket)
  assert.equal(p.saves, 0)
  const expected = await resumed.save(ticket, review)
  await assert.rejects(resumed.save(ticket, review))
  // A copy made before the save does not know about the attempt. The document does.
  await assert.rejects(writer(p, site, copied).save(copied, review), /이미 저장을 시도/)
  assert.equal(p.saves, 1)
  const other = page(t, store)
  other.url = async () => 'about:blank'
  const v = writer(other, site)
  await v.open({ view: true, settle: 0 })
  await assert.rejects(v.stage(draft), /조회용/)
  const readback = await v.verify(expected)
  assert.ok(readback.ok && readback.byteExact)
  await assert.rejects(v.write(draft.title, '덮어쓰기'))
})
test('two saves at the same moment press the button once', async (t) => {
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(draft),
    review = await w.review(ticket)
  const copy = structuredClone(ticket)
  const results = await Promise.allSettled([
    w.save(ticket, review),
    writer(p, site, copy).save(copy, review),
  ])
  assert.equal(p.saves, 1)
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
})
test('draft collision, nonempty body, unsafe or broken markup stop before title input', async (t) => {
  for (const [html, reason] of [
    ['<script>throw 1</script>', /<script> 허용하지 않는 태그/],
    ['<p onclick="secret()">본문</p>', /<p onclick> 실행/],
    ['<img src="/file?' + 'signature' + '=example">', /<img src> 만료/],
    ['<a href="#missing">이동</a>', /대상이 없는 링크 1개, 중복 id 0개/],
    ['<a href="#%">이동</a>', /대상이 없는 링크 1개/],
    ['<p id="a"></p><p id="a">글</p>', /중복 id 1개/],
  ]) {
    const p = page(t)
    await assert.rejects(writer(p, site).stage({ ...draft, html }), (e) => {
      assert.match(e.message, reason)
      assert.doesNotMatch(e.message, /secret|example|missing|본문/)
      return true
    })
    assert.equal(p.d.querySelector('textarea').value, '')
  }
  await assert.rejects(writer(page(t, [draft]), site).stage(draft), /중복/)
  const p = page(t)
  p.html = '<p>보호할 본문</p>'
  await assert.rejects(writer(p, site).stage(draft), /기존 작업/)
  assert.equal(p.html, '<p>보호할 본문</p>')
})
test('wrong host, edit route, modal and cross-document resume fail closed', async (t) => {
  const p = page(t),
    w = writer(p, site)
  await assert.rejects(writer(p, 'https://other.example.invalid').blank())
  const url = p.url
  p.url = async () => site + '/manage/newpost/?type=post&id=42'
  await assert.rejects(w.blank())
  p.url = url
  const ticket = await w.stage(draft)
  await assert.rejects(writer(p, site, { ...ticket, documentId: -1 }).review(ticket))
  p.info = async () => ({ dialog: { type: 'confirm' } })
  await assert.rejects(w.save(ticket))
  assert.equal(p.saves, 0)
})
test('changes to the reviewed body or the save button prevent clicks', async (t) => {
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(draft),
    review = await w.review(ticket)
  p.html += '<p>바뀐 문장</p>'
  await assert.rejects(w.save(ticket, review), /내용 변경/)
  p.html = draft.html
  p.d.querySelector('a.action').textContent = '완료'
  await assert.rejects(w.save(ticket, review))
  assert.equal(p.saves, 0)
})
test('preview with a missing paragraph stops before saving', async (t) => {
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(draft)
  p.rendered = draft.html.split('\n')[0]
  await assert.rejects(w.save(ticket), /미리보기 본문 불일치/)
  assert.equal(p.saves, 0)
})
test('unknown response never triggers an automatic retry', async (t) => {
  const p = page(t),
    w = writer(p, site)
  p.uncertain = true
  const ticket = await w.stage(draft)
  await assert.rejects(w.save(ticket), /uncertain/)
  await assert.rejects(w.save(ticket))
  assert.equal(p.saves, 1)
})
test('public fetch preserves original HTML, refuses mismatched IDs and resumes once', async (t) => {
  const p = page(t)
  p.url = async () => site + '/'
  let calls = 0
  const body = "<p class='sample'>하나 &amp; 둘</p>\n<div>끝</div>"
  p.fetch = async (path, options) => {
    calls++
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    return {
      ok: true,
      url: site + path,
      body:
        '<meta property="article:txid" content="1_42"><meta property="og:title" content="글"><article><div class="tt_article_useless_p_margin contents_style">' +
        body +
        '</div><!-- System - START --></article>',
    }
  }
  await assert.rejects(post(p, site, 43))
  const dir = await mkdtemp(join(tmpdir(), 'tc-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const out = join(dir, 'run.jsonl')
  await writeFile(out, JSON.stringify({ kind: 'post', source: 'public', site, id: '41' }))
  await utimes(out, 1, 1)
  const result = await collect(p, site, [41, 42, 42], out)
  assert.deepEqual(result, { saved: ['42'], remaining: 0 })
  assert.deepEqual((await collect(p, site, [42], out)).saved, [])
  await assert.rejects(collect(p, 'https://other.example.invalid', [42], out), /출처가 다릅니다/)
  assert.equal(calls, 2)
  assert.equal(JSON.parse((await readFile(out, 'utf8')).trim().split('\n')[1]).html, body)
})
test('a public post is read the same way whatever the skin', async (t) => {
  const p = page(t)
  p.url = async () => site + '/'
  const body = '<p>본문</p>\n<div>끝</div>'
  const info = '<script>window.T.entryInfo = {"entryId":42,"isAuthor":false,"categoryLabel":"식물/물 & 흙"};</script>'
  const sidebar = '<div class="tags"><a href="/tag/side">사이드바</a></div>'
  const head = '<meta property="og:title" content="글">' + info
  const read = (html) => {
    p.fetch = async (path) => ({ ok: true, url: site + path, body: html })
    return post(p, site, 42)
  }
  const end = '<!-- System - START -->'
  const plain = await read(
    head + '<main><div class="contents_style">' + body + '</div>' + end + '<a rel="tag" href="/tag/a">가</a></main>' + sidebar,
  )
  assert.deepEqual([plain.category, plain.tags.join(), plain.html], ['식물/물 & 흙', '가', body])
  await assert.rejects(read(head.replace('42', '43') + '<div class="contents_style">' + body + '</div>' + end))
})
test('single images only, separate captions, HTML escaping, omit vs empty alt', async (t) => {
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(draft)
  const rich = p.d.querySelector('iframe').contentDocument
  rich.body.innerHTML =
    '<figure data-ke-type="image"><img src="/a" alt="original"></figure><figure data-ke-type="imageGrid"><img src="/b" alt="A"><img src="/c" alt="B"></figure><figure data-ke-type="image"><img src="/d"></figure><figure data-ke-type="imageSlide"><img src="/e"></figure>'
  const images = rich.querySelectorAll('img')
  let events = 0
  rich.body.addEventListener('input', () => events++)
  p.d.querySelector('button .mce-txt').textContent = '기본모드'
  p.hover = async (sel) => assert.ok(sel.startsWith('figure[data-ke-type=image] img >> nth='))
  const click = p.click
  p.click = async (s) => (s === 'textarea.textarea_tit' ? {} : click(s))
  const alt = '초록 잎에 맺힌 “물방울”과 새싹'
  const cap = '첫날 <새싹> & "물방울"'
  await assert.rejects(w.picture(ticket.title, 1, { alt: '잎 "하나"' }), /&quot;/)
  assert.equal(images[3].hasAttribute('alt'), false)
  const result = await w.picture(ticket.title, 1, { alt, caption: cap })
  assert.equal(images[3].getAttribute('alt'), alt)
  assert.equal(result.alt, alt)
  assert.equal(result.caption, cap)
  assert.equal(rich.querySelector('figcaption').textContent, cap)
  assert.equal(rich.querySelector('새싹'), null)
  assert.deepEqual(
    [...images].map((img) => img.getAttribute('alt')),
    ['original', 'A', 'B', alt, null],
  )
  await w.picture(ticket.title, 1, { caption: '다음날' })
  assert.equal(images[3].getAttribute('alt'), alt)
  await w.picture(ticket.title, 0, { alt: '' })
  assert.equal(images[0].hasAttribute('alt'), true)
  assert.equal(images[0].getAttribute('alt'), '')
  await w.alt(ticket.title, 1, '묶음 첫 사진')
  await w.alt(ticket.title, 4, '슬라이드 첫 사진')
  assert.equal(images[1].alt, '묶음 첫 사진')
  assert.equal(images[4].alt, '슬라이드 첫 사진')
  assert.ok(events >= 5)
  await assert.rejects(w.alt(ticket.title, 12, '없는 사진'))
  await assert.rejects(w.alt(ticket.title, 3, '  '))
  // A photo still uploading cannot be identified, so nothing may change.
  images[2].setAttribute('src', 'blob:https://blog.example.invalid/1')
  await assert.rejects(w.alt(ticket.title, 0, '바뀌면 안 됨'), /업로드/)
  assert.equal(images[0].alt, '')
  images[2].setAttribute('src', '/c')
  await assert.rejects(w.picture(ticket.title, -1, { alt: 'x' }))
  assert.equal(p.saves, 0)
})

const withPhotos = {
  title: '샘플 사진',
  html: '<p>샘플</p><img src="/flower.jpg" alt="분홍색 꽃 한 송이"><img src="/bar.png" alt="">',
}
function loaded(t, store = []) {
  const p = page(t, store),
    click = p.click
  p.click = async (s) => {
    const r = await click(s)
    if (s === '#preview-btn') {
      for (const img of p.d.querySelector('[srcdoc]').contentDocument.querySelectorAll('img')) {
        Object.defineProperties(img, { naturalWidth: { value: 100 }, complete: { value: true } })
      }
    }
    return r
  }
  return p
}
test('missing, empty, reordered or changed alt cannot be silently saved', async (t) => {
  const p = loaded(t),
    w = writer(p, site)
  await assert.rejects(w.stage({ title: '무제', html: '<img src="/file.jpg">' }), /대체텍스트/)
  assert.equal(p.d.querySelector('textarea').value, '')
  const ticket = await w.stage(withPhotos)
  for (const changed of [
    withPhotos.html.replace(' alt=""', ''),
    withPhotos.html.replace('분홍색 꽃 한 송이', ''),
    withPhotos.html.replace('/bar.png', '/another.png'),
    withPhotos.html.replace('꽃', '별'),
  ]) {
    p.rendered = changed
    await assert.rejects(w.save(ticket), /대체텍스트/)
  }
  assert.equal(p.saves, 0)
})
test('reopened draft checks media in both previews and reports changes without saving again', async (t) => {
  const store = [],
    p = loaded(t, store),
    w = writer(p, site)
  const result = await w.save(await w.stage(withPhotos))
  assert.equal((await writer(loaded(t, store), site).verify(result)).altOk, true)
  const other = loaded(t, store)
  other.rendered = withPhotos.html.replace(' alt=""', '')
  const failed = await writer(other, site).verify(result)
  assert.equal(failed.ok, false)
  assert.equal(failed.altOk, false)
  assert.deepEqual(failed.changed, ['imageAltOrOrder'])
  assert.equal(other.saves, 0)
})
test('responsive code, headings and table markup is escaped and keyboard reachable', () => {
  const { html } = compose({
    title: '목록',
    toc: true,
    blocks: [
      { heading: '소개' },
      { code: '<x>\n a && b' },
      { table: { caption: '종류', headers: ['제품'], rows: [['A & B']] } },
    ],
  })
  const d = new JSDOM(html).window.document
  assert.equal(d.querySelector('a').hash.slice(1), d.querySelector('h3').id)
  assert.equal(d.querySelector('pre').tabIndex, 0)
  assert.equal(d.querySelector('code').textContent, '<x>\n a && b')
  assert.equal(d.querySelector('th').scope, 'col')
  assert.equal(d.querySelector('td').textContent, 'A & B')
  assert.throws(() =>
    compose({ title: '글', blocks: [{ table: { caption: '이름', headers: ['A'], rows: [[]] } }] }),
  )
})

test('a restore prompt that appears late is never answered without a decision', async (t) => {
  const prompt = '2026. 1. 2. 09:30에 저장된 글이 있습니다.\n이어서 작성하시겠습니까?'
  const start = (message, after = 2) => {
    const p = page(t),
      { goto } = p
    let calls = 0
    Object.assign(p, {
      dismissed: 0,
      goto,
      url: async () => 'about:blank',
      info: async () => {
        // The first query is interrupted by the dialog itself, as the browser reports it.
        if (++calls === after) throw Error('a JavaScript confirm dialog opened')
        return { dialog: calls > after && !p.dismissed ? { type: 'confirm', message } : null }
      },
      dismissDialog: async () => p.dismissed++,
    })
    return p
  }
  let p = start(prompt)
  await assert.rejects(writer(p, site).open({ settle: 400 }), (e) => {
    assert.equal(e.code, 'AUTOSAVE_PENDING')
    assert.equal(e.savedAt, '2026. 1. 2. 09:30')
    return true
  })
  assert.equal(p.dismissed, 0)
  p = start(prompt)
  let v = writer(p, site)
  assert.equal((await v.open({ view: true, settle: 400 })).view, true)
  assert.equal(p.dismissed, 1)
  // The list is safe to read. Loading a draft would replace the autosave.
  assert.equal((await v.drafts()).total, 0)
  await assert.rejects(v.drafts('초안'), { code: 'AUTOSAVE_PENDING' })
  p = start(prompt)
  v = writer(p, site)
  await v.open({ view: true, replaceAutosave: true, settle: 400 })
  await assert.rejects(v.drafts('초안'), /한 건이 필요/)
  p = start(prompt)
  const w = writer(p, site)
  assert.equal((await w.open({ replaceAutosave: true, settle: 400 })).autosave, '2026. 1. 2. 09:30')
  await w.stage(draft)
  p = start('알 수 없는 안내')
  await assert.rejects(writer(p, site).open({ replaceAutosave: true, settle: 400 }), {
    code: 'DIALOG_OPEN',
  })
  assert.equal(p.dismissed, 0)
  p = start(prompt)
  p.info = () => Promise.reject(Error('no answer'))
  await assert.rejects(writer(p, site).open({ settle: 0 }), { code: 'PAGE_UNRESPONSIVE' })
})
test('writing needs a tab prepared by open and an unexpected dialog stops a click', async (t) => {
  const p = page(t)
  delete p.d.documentElement.dataset.tcRole
  await assert.rejects(writer(p, site).stage(draft), /open\(\)/)
  p.d.documentElement.dataset.tcRole = 'write'
  const click = p.click
  p.click = async (s) => ({ ...(await click(s)), dialog: { type: 'confirm', message: '안내' } })
  await assert.rejects(writer(p, site).stage(draft), { code: 'DIALOG_OPEN' })
  assert.equal(p.d.querySelector('textarea').value, '')
})

const cdn = 'https:' + '//blog.kakaocdn.net/dna/'
const photo = (name, alt, extra) => ({ file: join(tmpdir(), name), alt, ...extra })
const token = (id, filename, meta = {}) =>
  '[##_Image|kage@' +
  id +
  '/AAAAedit/img.png?expires=1|CDM|1.3|' +
  JSON.stringify({ originWidth: 10, style: 'alignCenter', ...meta, filename }) +
  '_##]'
test('uploaded photos move to their own slots or nothing is written', () => {
  const photos = [photo('가.png', '첫째'), photo('b.png', '', { caption: 'A & "B"' })]
  const { html } = compose({
    title: '글',
    blocks: [{ heading: '하나' }, { image: photos[0] }, '사이', { image: photos[1] }],
  })
  const one = token('a/1', '가.png', { alt: '첫째' }),
    two = token('b/2', 'b.png', { caption: 'A &amp; "B"' })
  // The editor returned both in one paragraph and in the other order.
  const value = weave('<p>' + two + one + '</p>', html, photos)
  const order = ['하나', one, '사이', two].map((s) => value.indexOf(s))
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  )
  assert.ok(order.every((n) => n !== -1) && !value.includes('data-tc-photo'))
  for (const [old, list] of [
    ['<p>' + one + '</p>', photos],
    ['<p>기존 글' + one + two + '</p>', photos],
    ['<p>' + one + one + '</p>', photos],
    ['<p>' + one + token('b/2', 'c.png') + '</p>', photos],
    ['<p>' + one + token('b/2', 'b.png', { alt: '다른 설명' }) + '</p>', photos],
    ['<p>' + one + two.replace('_Image|', '_ImageGrid|') + '</p>', photos],
    ['<p>' + one + two + '</p>', photos.slice(0, 1)],
  ])
    assert.throws(() => weave(old, html, list))
  for (const bad of [
    [photo('a.png', 'x'), photo('a.png', 'y')],
    [photo('a.txt', 'x')],
    [{ file: 'a.png', alt: 'x' }],
    [photo('a.png')],
    [photo('a.png', '"x"')],
  ])
    assert.throws(() => compose({ title: '글', blocks: bad.map((image) => ({ image })) }))
})
test('one upload keeps its identity when the preview signs a different path', () => {
  const key = (path) => imageKeys(site, [[cdn + path, '잎']])[0]
  assert.deepEqual(key('x/y/AAAAedit/img.png?expires=1'), key('x/y/AAAAview/img.png?expires=2'))
  assert.notEqual(key('x/y/AAAAedit/img.png').key, key('x/z/AAAAedit/img.png').key)
})

// An editor that uploads, converts tokens between modes and signs preview paths differently.
function photoPage(t, { stuck = -1 } = {}) {
  const p = page(t),
    label = p.d.querySelector('button .mce-txt'),
    rich = p.d.querySelector('iframe').contentDocument,
    click = p.click,
    tokens = /\[##_[\s\S]*?_##\]/g
  let uploads = 0,
    menu = false
  const loadedImages = (root) => {
    for (const img of root.querySelectorAll('img'))
      Object.defineProperties(img, {
        naturalWidth: { value: 100, configurable: true },
        complete: { value: true, configurable: true },
      })
  }
  const figure = (tail, editing) => (raw) => {
    const meta = JSON.parse(raw.split('|').slice(4).join('|').slice(0, -4))
    const f = p.d.createElement('figure'),
      img = f.appendChild(p.d.createElement('img'))
    const id = /kage@([^/]+\/[^/]+)\//.exec(raw)[1]
    img.setAttribute('src', cdn + id + '/' + tail + '/img.png')
    // The preview omits an empty description. The editor keeps it.
    if (meta.alt || (editing && meta.alt === '')) img.setAttribute('alt', meta.alt)
    if (editing) {
      f.dataset.keType = 'image'
      img.dataset.filename = meta.filename
    } else f.className = 'imageblock'
    if (meta.caption) f.appendChild(p.d.createElement('figcaption')).innerHTML = meta.caption
    return f.outerHTML
  }
  const toRich = () => {
    rich.body.innerHTML = p.html.replace(tokens, figure('AAAAedit', true))
    loadedImages(rich)
  }
  const toHtml = () => {
    const copy = rich.body.cloneNode(true),
      held = []
    for (const f of copy.querySelectorAll('figure[data-ke-type=image]')) {
      const img = f.querySelector('img'),
        caption = f.querySelector('figcaption'),
        meta = {}
      if (img.hasAttribute('alt')) meta.alt = img.getAttribute('alt')
      if (caption) meta.caption = caption.innerHTML
      held.push(token(/dna\/([^/]+\/[^/]+)\//.exec(img.src)[1], img.dataset.filename, meta))
      f.replaceWith('@@' + (held.length - 1) + '@@')
    }
    p.html = copy.innerHTML.replace(/@@(\d+)@@/g, (_, n) => held[n])
  }
  p.hover = async () => {}
  p.waitForFileChooser = async () => ({
    setFiles: async (file) => {
      const n = uploads++,
        f = rich.createElement('figure'),
        img = f.appendChild(rich.createElement('img'))
      f.dataset.keType = 'image'
      img.dataset.filename = file.split(/[\\/]/).pop()
      img.src = n === stuck ? 'blob:' + site + '/' + n : cdn + 'up' + n + '/id' + n + '/AAAAedit/i'
      if (n === stuck) img.className = 'uploading'
      rich.body.append(f)
      loadedImages(rich)
      return {}
    },
  })
  p.click = async (s) => {
    if (s === 'textarea.textarea_tit' || /첨부|"사진"/.test(s)) return {}
    const mode = /^text="(HTML|기본모드)"$/.exec(s)?.[1]
    if (mode) {
      // The first click opens the mode list. The second one chooses.
      if (menu && mode === 'HTML') toHtml()
      else if (menu) toRich()
      if (menu) label.textContent = mode
      menu = !menu
      return {}
    }
    const shown = p.html.replace(tokens, figure('AAAAview', false))
    p.rendered = p.tamper ? p.tamper(shown) : shown
    const r = await click(s)
    const frame = p.d.querySelector('[srcdoc]')
    if (frame) loadedImages(frame.contentDocument)
    return r
  }
  return p
}
test('photos, captions and a video are placed, reviewed in order and saved once', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tc-photo-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const files = ['하나.png', 'two.png', 'three.png'].map((x) => join(dir, x))
  for (const f of files) await writeFile(f, 'x')
  const source = compose({
    title: '사진 글',
    blocks: [
      { heading: '첫째' },
      { image: { file: files[0], alt: '첫 사진', caption: '"가" & 나' } },
      '첫째 설명',
      { heading: '둘째' },
      { image: { file: files[1], alt: '둘째 사진' } },
      '둘째 설명',
      { image: { file: files[2], alt: '' } },
      { youtube: 'abcdefghijk' },
    ],
  })
  const p = photoPage(t),
    w = writer(p, site)
  const ticket = await w.stage(source)
  const order = ['첫째</h3>', '하나.png', '첫째 설명', '둘째</h3>', 'two.png', '둘째 설명'].map((s) =>
    p.html.indexOf(s),
  )
  assert.ok(order.every((n, i) => n > (order[i - 1] ?? -1)))
  const review = await w.review(ticket)
  assert.equal(review.expected.media.length, 3)
  assert.match(review.warnings.join(), /장식용 사진 1장/)
  for (const tamper of [
    // Same text and same photo order, but a photo under the wrong paragraph.
    (s) =>
      s.replace(/(<figure class="imageblock">.*?<\/figure>)(.*?첫째 설명<\/p>)/s, '$2$1'),
    (s) => s.replace('나</figcaption>', '다</figcaption>'),
    (s) => s.replace('abcdefghijk', 'zzzzzzzzzzz'),
    // Only a photo marked decorative may come back without a description.
    (s) => s.replace(' alt="둘째 사진"', ''),
  ]) {
    p.tamper = (s) => {
      assert.notEqual(tamper(s), s)
      return tamper(s)
    }
    await assert.rejects(w.review(ticket), /순서 또는 (캡션|대체텍스트)/)
  }
  p.tamper = null
  await w.save(ticket, review)
  assert.equal(p.saves, 1)

  const broken = photoPage(t, { stuck: 1 })
  await assert.rejects(writer(broken, site).stage(source), (e) => {
    assert.equal(e.code, 'UPLOAD_INCOMPLETE')
    assert.deepEqual([e.uploaded, e.total], [1, 3])
    assert.equal(e.ticket.title, source.title)
    return true
  })
  assert.equal(broken.saves, 0)
  const untouched = photoPage(t)
  await assert.rejects(
    writer(untouched, site).stage({
      ...source,
      photos: source.photos.map((x) => ({ ...x, file: x.file + '.png' })),
    }),
    /파일을 찾을 수 없습니다/,
  )
  assert.equal(untouched.d.querySelector('textarea').value, '')
})
test('inline formatting, numbered lists and videos come only from named options', () => {
  const { html } = compose({
    title: '글',
    toc: true,
    blocks: [
      { heading: '작품', level: 2 },
      { p: [{ text: '장르 - 드라마', b: true }], size: 14 },
      [
        { text: '첫 문장', bg: '#fff44f' },
        ' 다음 <문장> ',
        { text: '링크', href: 'https://a.invalid/?a=1&b=2' },
      ],
      { heading: '세부', level: 4 },
      { ol: ['하나', [{ text: '10/10', color: '#ee2323', b: true }]] },
      { table: { caption: '점수', headers: ['1기', '2기'], rows: [[9, '']] } },
      { youtube: 'https://youtu.be/abcdefghijk?t=3' },
    ],
  })
  const d = new JSDOM(html).window.document
  assert.equal(d.querySelectorAll('[role=navigation] li').length, 1)
  assert.equal(d.querySelector('h4').id, '')
  assert.equal(d.querySelector('p[data-ke-size=size14] b').textContent, '장르 - 드라마')
  assert.match(
    html,
    />첫 문장<\/span> 다음 &lt;문장&gt; <a href="https:\/\/a\.invalid\/\?a=1&amp;b=2">/,
  )
  assert.equal(d.querySelector('ol span').style.color, 'rgb(238, 35, 35)')
  assert.deepEqual(
    [...d.querySelectorAll('td')].map((x) => x.textContent),
    ['9', ''],
  )
  assert.match(d.querySelector('figure[data-ke-type=video] > iframe').src, /\/embed\/abcdefghijk$/)
  for (const block of [
    [{ text: 'x', color: 'red;background:url(x)' }],
    [{ text: 'x', href: 'javascript:alert(1)' }],
    [{ text: 'x', onclick: 'y' }],
    [' '],
    { heading: 'x', level: 1 },
    { list: ['x'], size: 14 },
    { youtube: 'https://evil.invalid/embed/abcdefghijk' },
  ])
    assert.throws(() => compose({ title: '글', blocks: [block] }))
})
test('only a plain player inside a video figure is accepted', async (t) => {
  const embed = compose({ title: '글', blocks: [{ youtube: 'abcdefghijk' }] }).html
  await writer(page(t), site).stage({ title: '글', html: '<p>영상</p>' + embed })
  for (const html of [
    embed.replace('youtube.com', 'youtube.com.evil.invalid'),
    embed.replace('<iframe', '<iframe allow="camera"'),
    embed.replace('<iframe', '<iframe srcdoc="x"'),
    embed.replace(/<\/?figure[^>]*>/g, ''),
  ])
    await assert.rejects(
      writer(page(t), site).stage({ title: '글', html: '<p>영상</p>' + html }),
      /<iframe/,
    )
})

// A blog with one autosave and one draft list, reached through as many tabs as a job opens.
async function blog(t) {
  const { hash } = require(root + 'common.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'tc-job-'))
  const memory = join(tmpdir(), 'tistory-via-ego-' + hash(site).slice(0, 16) + '.json')
  await rm(memory, { force: true })
  const { log } = console
  console.log = () => {}
  t.after(async () => {
    console.log = log
    delete globalThis.taskSpace
    await rm(memory, { force: true })
    await rm(dir, { recursive: true, force: true })
  })
  const b = { store: [], pages: [], autosave: null, finished: 0, file: join(dir, 'job.json'), dir }
  b.minute = (ms = 0) => {
    const s = new Date(Date.now() + 9 * 3600000 + ms).toISOString()
    return s.slice(0, 10).replaceAll('-', '. ') + '. ' + s.slice(11, 16)
  }
  const task = {
    spaceId: 7,
    pages: async () => b.pages.filter((p) => !p.closed),
    finish: async () => {
      b.finished++
      if (b.failFinish) throw Error('finish failed')
    },
    newPage: async () => {
      const p = page(t, b.store),
        { goto, fill, click } = p
      let held = null
      Object.assign(p, {
        label: 'p' + (b.pages.length + 1),
        url: async () => 'about:blank',
        close: async () => (p.closed = true),
        goto: async (to) => {
          await goto(to)
          held = b.autosave
        },
        info: async () => ({
          dialog: held && { type: 'confirm', message: held.at + '에 저장된 글이 있습니다.' },
        }),
        dismissDialog: async () => (held = null),
        acceptDialog: async () => {
          p.d.querySelector('textarea').value = held.title
          p.html = held.html
          p.accepted = true
          held = null
        },
        fill: async (s, v) => {
          await fill(s, v)
          if (!b.slow) b.autosave = { at: b.minute(), title: v, html: '' }
        },
        click: async (s) => {
          if (s.startsWith('a.action')) b.autosave = null
          if (s.startsWith('a.action') && b.onSave) b.onSave()
          return click(s)
        },
      })
      const { paste } = p.keyboard
      p.keyboard.paste = async (v) => {
        await paste(v)
        if (b.slow) return
        b.autosave = { at: b.minute(), title: p.d.querySelector('textarea').value, html: v }
      }
      b.pages.push(p)
      return p
    },
  }
  globalThis.taskSpace = async () => task
  const { job } = require(root + 'job.mjs')
  b.drafts = async () => {
    await writeFile(b.file, JSON.stringify({ do: 'drafts', site }))
    return job(b.file)
  }
  b.run = async (input) => {
    await writeFile(
      b.file,
      JSON.stringify({ site, title: '화분', blocks: ['물을 줬다.'], ...input }),
    )
    return job(b.file)
  }
  b.saves = () => b.pages.reduce((n, p) => n + p.saves, 0)
  return b
}
test('a job previews, then saves once and reads the draft back', async (t) => {
  const b = await blog(t)
  assert.match((await b.run({ until: 'save', block: [] })).message, /모르는 항목: block\./)
  assert.match((await b.run({ until: 'save', photos: [] })).message, /image 블록/)
  const theirs = { at: '2020. 1. 2. 03:04', title: '여행기', html: '<p>아직 쓰는 중</p>' }
  b.autosave = theirs
  const stopped = await b.run({ until: 'preview' })
  assert.deepEqual([stopped.code, stopped.savedAt], ['AUTOSAVE_PENDING', theirs.at])
  assert.equal(stopped.space, undefined)
  assert.equal(b.autosave, theirs)
  const listed = await b.drafts()
  assert.deepEqual([listed.ok, listed.total, listed.autosave], [true, 0, theirs.at])

  // Consent given for one autosave does not cover another.
  const other = await b.run({ until: 'preview', replaceAutosave: '2020. 1. 2. 03:03' })
  assert.equal(other.code, 'AUTOSAVE_PENDING')
  assert.equal((await b.run({ until: 'preview', replaceAutosave: theirs.at })).ok, true)
  assert.equal(b.store.length, 0)
  // The preview's own text is recognized by content, so saving needs no second answer.
  const saved = await b.run({ until: 'save' })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.deepEqual([b.store.length, b.saves()], [1, 1])
})
test('an autosave from the same minute is still the user’s when its content differs', async (t) => {
  const b = await blog(t)
  await b.run({ until: 'preview' })
  for (const theirs of [
    { title: '화분', html: '<p>물을 줬다. 그리고 내가 이어서 썼다.</p>' },
    { title: '다른 글', html: '<p data-ke-size="size16">물을 줬다.</p>' },
  ]) {
    b.autosave = { at: b.minute(), ...theirs }
    const kept = b.autosave
    assert.equal((await b.run({ until: 'save' })).code, 'AUTOSAVE_PENDING')
    assert.equal(b.autosave, kept)
  }
  // A plain yes is used up by the run it was given for.
  assert.equal((await b.run({ until: 'preview', replaceAutosave: true })).ok, true)
  b.autosave = { at: b.minute(), title: '새로 쓴 글', html: '<p>새 글</p>' }
  assert.equal((await b.run({ until: 'save', replaceAutosave: true })).code, 'AUTOSAVE_PENDING')
  assert.equal(b.saves(), 0)
})
test('an autosave already given up is not asked about twice', async (t) => {
  const b = await blog(t)
  // The tab closes before the blog autosaves, so the old one outlives the preview.
  b.slow = true
  b.autosave = { at: '2020. 1. 2. 03:04', title: '여행기', html: '<p>버려도 되는 글</p>' }
  const first = await b.run({ until: 'preview', replaceAutosave: true })
  assert.match(first.warnings.join(), /2020\. 1\. 2\. 03:04에 자동저장되어 있던 글/)
  assert.equal((await b.run({ until: 'save' })).ok, true)
  b.autosave = { at: '2020. 1. 2. 03:05', title: '여행기', html: '<p>새로 쓴 글</p>' }
  assert.equal((await b.run({ until: 'preview', title: '둘째' })).code, 'AUTOSAVE_PENDING')
})
test('a post started elsewhere after the save is not replaced by reading back', async (t) => {
  const b = await blog(t)
  const theirs = { at: b.minute(), title: '그사이 쓴 글', html: '<p>다른 탭의 글</p>' }
  b.onSave = () => (b.autosave = theirs)
  const result = await b.run({ until: 'save' })
  assert.equal(result.code, 'SAVED_UNVERIFIED')
  assert.match(result.message, /다시 저장하지 마세요.*다른 글이 자동저장/)
  assert.equal(b.autosave, theirs)
  assert.equal(b.saves(), 1)
})
test('cleanup problems and a second job never hide or repeat a save', async (t) => {
  const b = await blog(t)
  b.failFinish = true
  const saved = await b.run({ until: 'save' })
  assert.equal(saved.ok, true)
  assert.match(saved.warnings.join(), /탭을 닫지 못했습니다/)
  b.store.length = 0
  b.autosave = null
  const results = await Promise.all([b.run({ until: 'save' }), b.run({ until: 'save' })])
  assert.deepEqual(results.map((r) => r.code ?? 'ok').sort(), ['BUSY', 'ok'])
  assert.equal(b.store.length, 1)
})
test('composing again keeps a manuscript the user has edited', async (t) => {
  const b = await blog(t)
  const first = await b.run({ until: 'compose' })
  assert.equal((await b.run({ until: 'compose' })).file, first.file)
  await writeFile(first.file, '고친 원고')
  const second = await b.run({ until: 'compose' })
  assert.notEqual(second.file, first.file)
  assert.equal(await readFile(first.file, 'utf8'), '고친 원고')
  assert.equal(b.pages.length, 0)
})
test('review compares the editor with the manuscript, not with itself', async (t) => {
  const two = compose({ title: '글', blocks: ['첫 문단', [{ text: '링크', href: 'https://a.invalid/' }]] })
  for (const change of [
    (s) => s.replace(/<p[^>]*>첫 문단<\/p>\n/, ''),
    (s) => s.replace('https://a.invalid/', 'https://b.invalid/'),
  ]) {
    const p = page(t),
      w = writer(p, site)
    const ticket = await w.stage(two)
    p.html = change(p.html)
    assert.notEqual(p.html, two.html)
    await assert.rejects(w.review(ticket), /원고와 다릅니다/)
  }
  // Markup the editor rewrites on its own is not a difference.
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(compose({ title: '글', blocks: ['가 · 나'] }))
  p.html = '<p data-ke-size="size16">가 &middot; 나</p>\n'
  await w.review(ticket)
  const film = page(t)
  const v = writer(film, site)
  await v.review(await v.stage(compose({ title: '영상', blocks: [{ youtube: 'abcdefghijk' }] })))
})
