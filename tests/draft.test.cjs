const { test } = require('node:test')
const assert = require('node:assert/strict')
const { JSDOM } = require('jsdom')
const { mkdtemp, writeFile, readFile, utimes, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const root = '../skills/tistory-via-ego/scripts/'
const { compose, validateDraft, insert, fingerprint, compare, checkPreviews } = require(
  root + 'draft.mjs',
)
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
  await w.open()
  const ticket = await w.stage(draft)
  const resumed = writer(p, site, structuredClone(ticket))
  const review = await resumed.review(ticket)
  assert.equal(p.saves, 0)
  const expected = await resumed.save(ticket, review)
  await assert.rejects(resumed.save(ticket, review))
  assert.equal(p.saves, 1)
  const other = page(t, store)
  other.url = async () => 'about:blank'
  const v = writer(other, site)
  await v.open()
  const readback = await v.verify(expected)
  assert.ok(readback.ok && readback.byteExact)
  await assert.rejects(v.write(draft.title, '덮어쓰기'))
})
test('draft collision, nonempty body, unsafe or broken markup stop before title input', async (t) => {
  for (const html of [
    '<script>throw 1</script>',
    '<p onclick="x()">본문</p>',
    '<img src="/file?' + 'signature' + '=example">',
    '<a href="#missing">이동</a>',
    '<p id="a"></p><p id="a">글</p>',
  ]) {
    const p = page(t)
    await assert.rejects(writer(p, site).stage({ ...draft, html }), /목차 오류/)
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
  const alt = '초록 잎에 맺힌 "물방울" & <새싹>'
  const cap = '첫날 사진'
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
