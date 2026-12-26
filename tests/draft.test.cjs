const { test } = require('node:test')
const assert = require('node:assert/strict')
const { JSDOM } = require('jsdom')
const { mkdtemp, writeFile, readFile, readdir, utimes, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const root = '../skills/tistory-via-ego/scripts/'
test('table readback accepts editor formatting and rejects changes to links, cells or order', (t) => {
  const { sameTableDocument } = require(root + 'publish.mjs')
  const dom = new JSDOM('', { runScripts: 'outside-only' })
  t.after(() => dom.window.close())
  const same = dom.window.eval('(' + sameTableDocument + ')')
  const a = '<p><a href="/a">A  · B</a></p><table><tbody><tr><td>x</td><td>y</td></tr></tbody></table>'
  const b = a.replace('<table>', '\n<table data-ke-align="alignLeft">\n').replace('  ·', ' &middot;')
  assert.equal(same([a, b]), true)
  for (const change of [b.replace('/a"', '/b"'), b.replace('x', 'z'),
    b.replace('x</td><td>y', 'xy'), b.replace('x</td><td>y', 'y</td><td>x')])
    assert.equal(same([a, change]), false)
})
const {
  compose,
  validateDraft,
  insert,
  weave,
  keepEmphasis,
  rewrite,
  editTables,
  fragile,
  fingerprint,
  compare,
  checkPreviews,
} = require(root + 'draft.mjs')

test('replace one table, preserve surrounding text, escape cells and reject risky scopes', () => {
  const old = '<table><tr><td>old</td></tr></table>'
  const src = old + '<p>keep</p>' + old
  const table = { caption: 'List', headers: ['Name'], rows: [['<b>A</b>'], ['B']] }
  const single = { index: 2, table }
  const changed = editTables(src, single)
  assert.ok(changed.html.startsWith(old + '<p>keep</p><table>'))
  assert.match(changed.html, /&lt;b&gt;A&lt;\/b&gt;/)
  const all = { whole: true, expect: 2, blocks: ['New', { table }] }
  const rebuilt = editTables(src, all)
  assert.doesNotMatch(rebuilt.html, /keep|old/)
  assert.match(rebuilt.changes[0].after, /3행/)
  for (const spec of [{ ...all, expect: 1 }, { ...all, blocks: ['x'] }, { index: 0, table },
    { ...single, table: { ...table, rows: [[1, 2]] } }, { ...all, index: 1 }])
    assert.throws(() => editTables(src, spec))
  for (const bad of ['<img src="x">', '<script>', '[##_Image|x_##]', '<table>' + old + '</table>'])
    assert.throws(() => editTables(src + bad, all))
})
const { imageKeys } = require(root + 'images.mjs')
const { writer } = require(root + 'writer.mjs')
const { showPreview } = require(root + 'preview.mjs')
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
    { tags: ['Codex', 'codex'] },
    { tags: ['#시작'] },
    { html: '[##_File|old|_##]' },
  ]) {
    assert.throws(() => validateDraft({ ...draft, ...override }))
  }
  assert.throws(() => compose({ title: '글', blocks: [{ list: [] }] }))
})
test('an empty string is an empty line, and nothing else is', () => {
  const line = '<p data-ke-size="size16">&nbsp;</p>'
  const { html } = compose({ title: '글', blocks: ['가', '', '나'] })
  assert.equal(html.split('\n')[1], line)
  for (const blocks of [[''], ['', ''], ['가', ' '], ['가', [{ text: '' }]], [{ heading: '' }]])
    assert.throws(() => compose({ title: '글', blocks }), undefined, JSON.stringify(blocks))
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
  assert.throws(() => checkPreviews('글', pc, { ...mobile, unloaded: 2 }), /모바일.*사진 2장/)
  assert.throws(() => checkPreviews('글', { ...pc, overflow: true }, mobile), /PC 본문이 화면보다/)
  assert.throws(() => checkPreviews('글', pc, mobile, { images: 2 }))
  assert.throws(() => checkPreviews('글', pc, mobile, { files: 1 }))
})

// Only local functions from the skill run in this DOM. No browser session or network.
function page(t, store = []) {
  const url = site + '/manage/newpost/?type=post'
  const dom = new JSDOM(
    '<textarea class="textarea_tit"></textarea><div id="category-btn"><span class="mce-txt">카테고리</span></div><button id="editor-mode-layer-btn-open"><span class="mce-txt">HTML</span></button><div role="button" aria-label="첨부" data-width="0"></div><div role="button" aria-label="첨부"></div><iframe id="editor-tistory_ifr"></iframe><div class="cm-s-tistory-html CodeMirror"></div><a class="action" href="#">임시저장</a><a class="count"></a>\n0개의 파일을 업로드 중입니다.',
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
  const modeButton = d.querySelector('#editor-mode-layer-btn-open')
  modeButton.getBoundingClientRect = () => ({ left: 100, top: 20, width: 60, height: 30 })
  d.elementFromPoint = (x, y) => x === 130 && y === 35 ? modeButton.firstChild : null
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
    waitForFunction: async (fn, arg) => {
      for (let n = 0; n < 12; n++) {
        if (await p.evaluate(fn, arg)) return true
        await new Promise((r) => setTimeout(r, 20))
      }
      assert.fail('unmet wait: ' + fn)
    },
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
      } else if (s === '.mce-text:text-is("아이폰 X")') {
        // The real editor draws the page again here, so marks left on the old one are gone.
        const frame = d.querySelector('[srcdoc]')
        frame.dataset.width = 375
        const { dataset } = frame.contentDocument.documentElement
        for (const k of Object.keys(dataset)) delete dataset[k]
      }
      else if (s === '#preview-close-btn') d.querySelector('[srcdoc]').remove()
      else if (s === 'a.action:text-is("임시저장")') {
        p.saves++
        if (p.uncertain) throw Error('uncertain')
        store.push({ title: title.value, html: p.html })
        count.textContent = String(store.length)
      } else
        assert.ok(
          ['.cm-s-tistory-html', '.preview_setting .ico_mobile'].includes(s),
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
test('mode switch waits for the toolbar to be reachable and skips the hidden duplicate', async (t) => {
  const { changeMode } = require(root + 'common.mjs')
  const p = page(t)
  const button = p.d.querySelector('#editor-mode-layer-btn-open')
  button.before(button.cloneNode(true))
  const hit = p.d.elementFromPoint
  let blocked = true
  p.d.elementFromPoint = (x, y) => {
    if (!blocked) return hit(x, y)
    blocked = false
    return p.d.body
  }
  const clicked = []
  p.click = async (s) => { clicked.push(s); return {} }
  await changeMode(p, '기본모드')
  assert.deepEqual(clicked, ['button:has(> .mce-txt) >> nth=1', '.mce-text:text-is("기본모드")'])
})
test('a long paste that scrolled the toolbar away is scrolled back before the press', async (t) => {
  const { changeMode } = require(root + 'common.mjs')
  const p = page(t)
  const button = p.d.querySelector('#editor-mode-layer-btn-open')
  const scroller = p.d.createElement('main')
  button.replaceWith(scroller)
  scroller.append(button)
  scroller.scrollTop = 18106
  p.click = async (s) => {
    if (s.startsWith('button') && scroller.scrollTop) throw Error('element is not visible in the viewport')
    return {}
  }
  await changeMode(p, '기본모드')
  assert.equal(scroller.scrollTop, 0)
})
test('basic mode waits until the editor has replaced the body it held before', async (t) => {
  const { changeMode } = require(root + 'common.mjs')
  const p = page(t)
  const { body } = p.d.querySelector('#editor-tistory_ifr').contentDocument
  body.innerHTML = '<p>같은 글</p>'
  const old = body.firstElementChild
  p.click = async (s) => {
    // The new body reads the same, so only the elements tell that it has arrived.
    if (s === '.mce-text:text-is("기본모드")') setTimeout(() => (body.innerHTML = '<p>같은 글</p>'), 60)
    return {}
  }
  await changeMode(p, '기본모드')
  assert.notEqual(body.firstElementChild, old)
})
test('a press the toolbar missed is made again before the mode changes', async (t) => {
  const { changeMode } = require(root + 'common.mjs')
  const p = page(t)
  let missed = 0
  p.click = async (s) => {
    if (s.startsWith('button') && !missed++) throw Error('element is not visible in the viewport')
    return {}
  }
  await changeMode(p, '기본모드')
  assert.equal(missed, 2)
})
test('a dialog that opens with the mode list is not pressed past', async (t) => {
  const { changeMode } = require(root + 'common.mjs')
  const p = page(t)
  let presses = 0
  p.click = async () => (presses++, { dialog: { message: '알 수 없는 창' } })
  await assert.rejects(changeMode(p, '기본모드'), (e) => !!e.code)
  assert.equal(presses, 1)
})
test('a button that is still moving is pressed only after it stops', async (t) => {
  const { settle } = require(root + 'common.mjs')
  const p = page(t)
  const b = p.d.body.appendChild(p.d.createElement('button'))
  b.id = 'publish-btn'
  let reads = 0
  b.getBoundingClientRect = () => ({ left: 0, top: Math.max(0, 6 - reads++) * 10, width: 80, height: 30 })
  await settle(p, '#publish-btn')
  // Seven different places, then the same place five more times.
  assert.equal(reads, 12)
})
test('a settings panel that never closes stops after three cancels', async (t) => {
  const { shutPanel } = require(root + 'publish.mjs')
  const p = page(t)
  p.d.body.appendChild(p.d.createElement('button')).id = 'publish-btn'
  let cancels = 0
  p.click = async (s) => (assert.equal(s, '#unpublish-btn'), cancels++, {})
  await assert.rejects(shutPanel(p), /닫히지 않았습니다/)
  assert.equal(cancels, 3)
})
test('a settings panel that ignored the first cancel is cancelled again', async (t) => {
  const { shutPanel } = require(root + 'publish.mjs')
  const p = page(t)
  const panel = p.d.body.appendChild(p.d.createElement('div'))
  panel.innerHTML = '<button id="unpublish-btn"></button><button id="publish-btn"></button>'
  Object.defineProperty(panel.lastElementChild, 'offsetWidth', { value: 88 })
  p.waitForFunction = async (fn, arg) => assert.ok(await p.evaluate(fn, arg))
  const clicked = []
  p.click = async (s) => {
    clicked.push(s)
    if (clicked.length === 2) panel.remove()
    return {}
  }
  await shutPanel(p)
  assert.deepEqual(clicked, ['#unpublish-btn', '#unpublish-btn'])
})
test('skin number badges keep the heading, punctuation, and media order checks', async (t) => {
  const p = page(t)
  const heading = '<h3 id="first">01. 첫 <b>소식</b></h3>'
  const split = '<h3 id="first"><span>01</span> <span>첫 <b>소식</b></span></h3>'
  const body = '<p>소식입니다.</p>'
  const video = '<iframe src="https://example.invalid/embed/abcdefghijk"></iframe>'
  p.html = heading + body + video
  p.rendered = split + body + video
  p.d.querySelector('textarea').value = '소식'
  const view = () => showPreview(p, site, '소식')
  const ok = await view()
  assert.equal(ok.textMatches, true)
  assert.equal(ok.flowMatches, true)
  for (const changed of [split.replace('01', '02'), split.replace('소식', '다른 소식'),
    split.replace('first', 'second'), '<h3 id="first">01 첫 소식</h3>']) {
    p.rendered = changed + body + video
    const result = await view()
    assert.equal(result.textMatches, false)
    assert.equal(result.flowMatches, false)
  }
  p.rendered = split + body.replace('.', '') + video
  assert.equal((await view()).textMatches, false)
  p.rendered = split + video + body
  const moved = await view()
  assert.equal(moved.textMatches, true)
  assert.equal(moved.flowMatches, false)
  assert.equal(p.saves, 0)
})
test('skin number badges accept heading ids the skin adds but not ids it changes', async (t) => {
  const p = page(t)
  const body = '<p>소식입니다.</p>'
  p.d.querySelector('textarea').value = '소식'
  const view = async (html, rendered) => {
    p.html = html
    p.rendered = rendered
    const { textMatches, flowMatches } = await showPreview(p, site, '소식')
    return [textMatches, flowMatches]
  }
  const plain = '<h3>01. 첫 소식</h3>' + body + '<h3>02. 둘째 소식</h3>' + body
  const split = '<h3 id="toc-1"><span>01</span> <span>첫 소식</span></h3>' + body +
    '<h3 id="toc-2"><span>02</span> <span>둘째 소식</span></h3>' + body
  assert.deepEqual(await view(plain, split), [true, true])
  assert.deepEqual(await view(plain.replaceAll('<h3>', '<h3 id="">'), split), [true, true])
  for (const changed of [split.replace('둘째', '셋째'), split.replace('>02<', '>03<')])
    assert.deepEqual(await view(plain, changed), [false, false])
  const kept = plain.replace('<h3>', '<h3 id="first">')
  assert.deepEqual(await view(kept, split.replace('toc-1', 'first')), [true, true])
  assert.deepEqual(await view(kept, split), [false, false])
  assert.deepEqual(await view(kept, split.replace(' id="toc-1"', '')), [false, false])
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
  // Tistory returns typographic characters as named entities.
  const quoted = [photo('c.png', '“응? 뭐라고?”라고 되묻는 장면…', { caption: '‘하나’ × “둘”' })]
  const page = compose({ title: '글', blocks: [{ image: quoted[0] }] }).html
  const stored = (alt) =>
    '<p>' +
    token('c/3', 'c.png', { alt, caption: '&lsquo;하나&rsquo; &times; &ldquo;둘&rdquo;' }) +
    '</p>'
  const kept = stored('&ldquo;응? 뭐라고?&rdquo;라고 되묻는 장면&hellip;')
  assert.ok(weave(kept, page, quoted).includes(kept.slice(3, -4)))
  const wrong = stored('&ldquo;응? 뭐라고?&ldquo;라고 되묻는 장면&hellip;')
  assert.throws(() => weave(wrong, page, quoted), /1번째 사진/)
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
    if (meta.link) {
      const a = p.d.createElement('a')
      img.replaceWith(a)
      a.append(img)
      a.href = meta.link
      if (meta.newWindow) a.target = '_blank'
      if (editing) {
        f.dataset.link = meta.link
        f.dataset.linkIslinknewwindow = String(meta.newWindow)
      }
    }
    if (editing) {
      f.dataset.keType = 'image'
      img.dataset.filename = meta.filename
    } else f.className = 'imageblock'
    if (meta.caption) f.appendChild(p.d.createElement('figcaption')).innerHTML = meta.caption
    return f.outerHTML
  }
  const toRich = () => {
    rich.body.innerHTML = bare(p.html).replace(tokens, figure('AAAAedit', true))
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
      if (f.dataset.link) {
        meta.link = f.dataset.link
        meta.newWindow = f.dataset.linkIslinknewwindow === 'true'
        assert.equal(img.closest('a').href, meta.link)
      }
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
    if (s === 'textarea.textarea_tit' || /첨부"\] >> nth=1$|"사진"/.test(s)) return {}
    const mode = s === 'button:has(> .mce-txt) >> nth=0' ? label.textContent : /^\.mce-text:text-is\("(HTML|기본모드)"\)$/.exec(s)?.[1]
    if (mode) {
      // The first click opens the mode list. The second one chooses.
      if (menu && mode === 'HTML') toHtml()
      else if (menu) p.lag ? setTimeout(toRich, 60) : toRich()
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
// What the basic editor does to emphasis as soon as it opens a body.
function bare(html) {
  return html
    .replace(/<(?:strong|b)(?:\s[^>]*)?>/g, '<b>')
    .replace(/<(?:em|i)(?:\s(?!data-tc)[^>]*)?>/g, '<i>')
    .replaceAll('</strong>', '</b>')
    .replaceAll('</em>', '</i>')
}
function cardPage(t, wrong = false) {
  const p = photoPage(t)
  const d = p.d.querySelector('iframe').contentDocument
  const { paste, press } = p.keyboard
  p.keyboard.paste = async (value) => {
    if (!value.startsWith('https://')) return paste(value)
    const line = d.getSelection().focusNode
    line.textContent = value
    d.getSelection().collapse(line, 1)
  }
  p.keyboard.press = async (key) => {
    if (key !== 'Enter') return press(key)
    const line = d.body.lastElementChild
    const url = wrong ? site + '/other' : line.textContent
    const figure = d.createElement('figure')
    figure.dataset.keType = 'opengraph'
    figure.innerHTML = '<a href="' + url + '"><div class="og-image" style="background-image: url(&quot;https://img.example.invalid/cover.webp&quot;);"></div><p class="og-title">관련 글</p></a>'
    line.after(figure, d.createElement('p'))
  }
  return p
}
test('Enter creates native footer cards and only their URL lines are removed', async (t) => {
  const p = cardPage(t)
  const w = writer(p, site)
  const linkCards = [site + '/one', site + '/two']
  const ticket = await w.stage(compose({ title: draft.title, blocks: ['원문'], linkCards }))
  assert.equal((p.html.match(/data-ke-type="opengraph"/g) ?? []).length, 2)
  assert.ok(!p.html.includes('<p>https://'))
  const review = await w.review(ticket)
  assert.deepEqual([...review.desktop.linkCards], linkCards)
  assert.deepEqual([...review.mobile.linkCards], linkCards)
  for (const tamper of [
    (s) => s.replace('/two"', '/other"'),
    (s) => s + '<p>' + linkCards[0] + '</p>',
  ]) {
    p.tamper = tamper
    await assert.rejects(w.review(ticket), /링크 카드|본문 불일치/)
  }
  p.tamper = null
  await w.save(ticket, review)
  assert.equal(p.saves, 1)
})
test('a card is still made when the editor drops the caret right after the paste', async (t) => {
  const p = cardPage(t)
  const d = p.d.querySelector('iframe').contentDocument
  const { paste, press } = p.keyboard
  p.keyboard.paste = async (value) => {
    await paste(value)
    if (value.startsWith('https://')) d.getSelection().removeAllRanges()
  }
  p.keyboard.press = async (key) => {
    if (key === 'Enter') assert.ok(d.body.lastElementChild.contains(d.getSelection().focusNode))
    return press(key)
  }
  const linkCards = [site + '/one', site + '/two']
  await writer(p, site).stage(compose({ title: draft.title, blocks: ['원문'], linkCards }))
  assert.equal((p.html.match(/data-ke-type="opengraph"/g) ?? []).length, 2)
})
test('a card waits for an address that arrives late', async (t) => {
  const p = cardPage(t)
  const { paste } = p.keyboard
  p.keyboard.paste = async (value) => {
    if (value.startsWith('https://')) setTimeout(() => paste(value), 600)
    else await paste(value)
  }
  await writer(p, site).stage(compose({ title: draft.title, blocks: ['원문'], linkCards: [site + '/one'] }))
  assert.equal((p.html.match(/data-ke-type="opengraph"/g) ?? []).length, 1)
})
test('Enter is pressed for a card only while the editor holds the focus', async (t) => {
  for (const stuck of [false, true]) {
    const p = cardPage(t)
    const frame = p.d.querySelector('iframe')
    const { paste, press } = p.keyboard
    let enters = 0
    p.keyboard.paste = async (value) => {
      await paste(value)
      if (!value.startsWith('https://')) return
      p.d.querySelector('textarea').focus()
      if (stuck) frame.focus = frame.contentDocument.body.focus = () => {}
    }
    p.keyboard.press = async (key) => {
      if (key === 'Enter') {
        enters++
        assert.equal(p.d.activeElement, frame)
      }
      return press(key)
    }
    const staged = writer(p, site).stage(compose({ title: draft.title, blocks: ['원문'], linkCards: [site + '/one'] }))
    if (stuck) await assert.rejects(staged, /붙여넣지 못했습니다/)
    else await staged
    assert.equal(enters, stuck ? 0 : 1)
  }
})
for (const [step, mark] of [['read', 'bareCardUrl'], ['measured', 'lowContrast']])
test('a preview drawn again while it is ' + step + ' is read from the start', async (t) => {
  const p = page(t)
  const w = writer(p, site)
  const ticket = await w.stage(draft)
  const { evaluate } = p
  let reads = 0
  p.evaluate = async (fn, arg) => {
    if (String(fn).includes(mark) && !reads++) {
      const { body } = p.d.querySelector('[srcdoc]').contentDocument
      const full = body.innerHTML
      body.innerHTML = ''
      setTimeout(() => (body.innerHTML = full), 50)
    }
    return evaluate(fn, arg)
  }
  const review = await w.review(ticket)
  assert.ok(review.desktop.flowMatches && reads > 2)
})
test('a button that could not be looked up is asked for once more', async () => {
  const { click } = require(root + 'common.mjs')
  let asked = 0
  const hung = 'CDP request timed out: Accessibility.getFullAXTree'
  await click({ click: async () => { if (!asked++) throw Error(hung) } }, 'loc=role:button', '열기')
  assert.equal(asked, 2)
  await assert.rejects(click({ click: async () => { asked++; throw Error('다른 오류') } }, 'loc=role:button', '열기'), /다른 오류/)
  assert.equal(asked, 3)
  // Buttons that save are never pressed twice.
  await assert.rejects(click({ click: async () => { asked++; throw Error(hung) } }, '#publish-btn', '발행'))
  assert.equal(asked, 4)
})
test('bad links, failed cards and unexpected background styles cannot reach save', async (t) => {
  for (const linkCards of [site, [site, site + '/'], ['javascript:void(0)'], ['file:///example']])
    assert.throws(() => validateDraft({ ...draft, linkCards }), /링크 카드/)
  const p = cardPage(t, true)
  await assert.rejects(writer(p, site).stage({ ...draft, linkCards: [site + '/one'] }), /링크 카드/)
  assert.equal(p.d.querySelector('iframe').contentDocument.querySelector('figure').previousElementSibling.textContent, site + '/one')
  assert.equal(p.saves, 0)
  await assert.rejects(writer(cardPage(t), site).stage({
    ...draft, html: '<div class="og-image" style="background-image:url(https://img.example.invalid/x)"></div>',
    linkCards: [site + '/one'],
  }), /스타일/)
})
test('photos, captions and a video are placed, reviewed in order and saved once', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tc-photo-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const files = ['하나.png', 'two.png', 'three.png'].map((x) => join(dir, x))
  for (const f of files) await writeFile(f, 'x')
  const source = compose({
    title: '사진 글',
    blocks: [
      { heading: '첫째' },
      { image: { file: files[0], alt: '첫 사진', caption: '"가" & 나', link: 'https://example.invalid/source?a=1&b=2' } },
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
  assert.equal(review.expected.imageLinks[0], 'https://example.invalid/source?a=1&b=2')
  const privateLink = new URL('https://example.invalid/')
  privateLink.username = 'test'
  for (const link of ['javascript:void(0)', privateLink.href, 'file:///example', '']) {
    assert.throws(() => compose({ title: '사진 글', blocks: [{ image: { file: files[0], alt: '사진', link } }] }), /사진 링크/)
  }
  assert.match(review.warnings.join(), /장식용 사진 1장/)
  for (const tamper of [
    // Same text and same photo order, but a photo under the wrong paragraph.
    (s) =>
      s.replace(/(<figure class="imageblock">.*?<\/figure>)(.*?첫째 설명<\/p>)/s, '$2$1'),
    (s) => s.replace('나</figcaption>', '다</figcaption>'),
    (s) => s.replace('abcdefghijk', 'zzzzzzzzzzz'),
    // Only a photo marked decorative may come back without a description.
    (s) => s.replace(' alt="둘째 사진"', ''),
    (s) => s.replace('source?', 'elsewhere?'),
    (s) => s.replace('target="_blank"', 'target="_self"'),
  ]) {
    p.tamper = (s) => {
      assert.notEqual(tamper(s), s)
      return tamper(s)
    }
    await assert.rejects(w.review(ticket), /순서 또는 (캡션|대체텍스트)|사진 링크/)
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
const SYSTEM = { dir: tmpdir(), env: ['TEMP', 'TMP', 'TMPDIR'].map((k) => [k, process.env[k]]) }
async function blog(t) {
  const dir = await mkdtemp(join(SYSTEM.dir, 'tc-job-'))
  // What a job remembers between runs lives in the temporary folder. Give each blog its own.
  const memory = await mkdtemp(join(SYSTEM.dir, 'tc-mem-'))
  for (const [k] of SYSTEM.env) process.env[k] = memory
  const { log } = console
  console.log = () => {}
  t.after(async () => {
    console.log = log
    delete globalThis.taskSpace
    for (const [k, v] of SYSTEM.env)
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    await rm(memory, { recursive: true, force: true })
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
      // lag: the basic editor shows its former body for a moment after the switch.
      const p = b.rich ? Object.assign(cardPage(t), { lag: true }) : page(t, b.store),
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
// The same blog with a post list, edit screens and the panel that publishes.
async function liveBlog(t, settings) {
  const b = await blog(t)
  const home = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  t.after(() => Object.assign(process.env, home))
  process.env.HOME = process.env.USERPROFILE = b.dir
  if (settings)
    await writeFile(join(b.dir, '.tistory-via-ego.json'), JSON.stringify({ [site + '/']: settings }))
  Object.assign(b, { posts: [], presses: 0 })
  const task = await globalThis.taskSpace()
  const { newPage } = task
  task.newPage = async () => {
    if (b.refuse && b.presses) throw Error('no more tabs')
    const p = await newPage(),
      { goto, click, fill, d } = p
    const { paste } = p.keyboard
    let editing = null,
      panel = {},
      moved = null,
      typed = ''
    const addTag = (tag) => {
      const a = d.body.appendChild(d.createElement('span'))
      a.className = 'txt_tag'
      a.innerHTML = `<a aria-label="${tag} 태그 수정">#${tag}</a><a class="btn_delete"><span>${tag} 태그 삭제</span></a>`
    }
    const tagsNow = () =>
      [...d.querySelectorAll('.txt_tag > a[aria-label]')].map((x) => x.textContent.slice(1))
    const draw = () => {
      const locked = editing && d.querySelector('#open0').checked
      const menu = (s) =>
        `<button class="select_btn" ${locked && !/^댓글/.test(s) ? 'disabled' : ''}><i class="mce-txt">${s}</i></button>`
      d.querySelector('.options').innerHTML =
        menu(panel.comments ? '댓글 허용' : '댓글 비허용') +
        menu(panel.topic) +
        (panel.thumbnail
          ? `<div class="box_thumb"><span class="thumb_g" style="background-image: url(&quot;https:${'//'}img.example.invalid/?fname=${encodeURIComponent('https:' + '//blog.kakaocdn.net/dna/' + panel.thumbnail + '/AAAA/img.png')}&quot;);"><button class="ico_delete">삭제</button></span></div>`
          : '<div class="inner_box"><input type="file"></div>')
    }
    p.setInputFiles = async (s, [file]) => {
      assert.ok(d.querySelector(s))
      panel.thumbnail = 'new/' + file.split(/[\\/]/).pop().replace(/\W/g, '')
      draw()
    }
    p.fill = async (s, v) => {
      if (s === 'input[name=tagText]') typed = v
      else if (editing) d.querySelector(s).value = v
      else await fill(s, v)
    }
    // deaf names a field that ignores what was done to it, as a changed page might.
    p.press = async () => b.deaf !== 'tags' && addTag(typed)
    const at = (path) => (p.url = async () => site + path)
    const label = () => d.querySelector('#category-btn .mce-txt')
    p.waitForSelector = async (s) => assert.ok(d.querySelector(s), s)
    p.goto = async (to) => {
      const { pathname, searchParams } = new URL(to)
      if (pathname === '/42' || pathname === '/614' || pathname.startsWith('/category/')) {
        at(pathname + new URL(to).search)
        const live = b.posts.find((x) => x.id === '42' || x.id === '614')
        const path = '/category/' + encodeURIComponent(live.category)
        if (pathname === '/' + live.id) {
          d.body.innerHTML = '<div class="another_category"><a href="' + path + '">글</a></div>'
          return
        }
        if (!searchParams.has('page')) {
          d.body.innerHTML = '<a href="' + path + '?page=2">2</a>'
          return
        }
        const src = encodeURIComponent('/dna/' + (b.wrongPhoto || live.panel.thumbnail) + '/img.webp')
        d.body.innerHTML = '<a href="/' + live.id + '"><img src="/thumb?fname=' + src + '"></a>'
        const img = d.querySelector('img')
        img.scrollIntoView = () => {}
        for (const k of ['complete', 'naturalHeight', 'naturalWidth', 'offsetHeight'])
          Object.defineProperty(img, k, { value: k === 'complete' ? true : b.broken ? 0 : 200 })
        return
      }
      if (pathname === '/manage/post') return goto(to)
      if (pathname === '/manage/posts') {
        at(pathname)
        const words = searchParams.get('searchKeyword') ?? ''
        const rows = b.posts.filter((x) => x.title.includes(words) && !(words && x.fresh))
        d.querySelector('#mArticle')?.remove()
        const list = d.body.appendChild(d.createElement('div'))
        list.id = 'mArticle'
        list.innerHTML = rows.length
          ? rows
              .map(
                (x) =>
                  `<li><input type="checkbox" id="c${x.id}"><div class="post_cont"><a class="link_cont">${x.title}</a></div><div class="btn_opt"><span class="txt_ellip">${x.visibility}</span></div></li>`,
              )
              .join('')
          : '글이 없습니다'
        return
      }
      editing = b.posts.find((x) => pathname === '/manage/post/' + x.id)
      at('/manage/newpost/' + editing.id + '?type=post')
      d.querySelector('textarea').value = editing.title
      d.querySelector('#editor-tistory_ifr').contentDocument.body.innerHTML = 'x'
      // The hidden box keeps the stored body. Both editors, and a plain save, use the converted one.
      const box = d.body.appendChild(d.createElement('div'))
      box.className = 'ReactCodemirror'
      box.append(d.createElement('textarea'))
      box.firstChild.value = editing.html
      p.html = b.spare ? b.spare(bare(editing.html)) : bare(editing.html)
      // An empty paragraph is filled when the post is opened, though the stored one stays empty.
      p.html = p.html.replace(/(<p\b[^>]*>)(<\/p>)/g, '$1&nbsp;$2')
      label().textContent = editing.category
      for (const tag of editing.tags) addTag(tag)
    }
    p.keyboard.paste = async (v) => {
      // An address goes into the basic editor, where it becomes a link card.
      if (!editing || v.startsWith('https://')) return paste(v)
      p.html = b.spoil ? b.spoil(v) : v
    }
    const pick = (id) => {
      for (const x of d.querySelectorAll('#panel input')) x.checked = x.id === id
      d.querySelector('#publish-btn').textContent = id === 'open0' ? '비공개 저장' : '공개 발행'
      const date = editing ? editing.date : '현재'
      p.pick = pick
      d.querySelector('.dates').innerHTML =
        id === 'open0' ? '' : '<button class="btn_date on">' + (b.date ?? date) + '</button>'
    }
    p.click = async (s) => {
      if (s === '#publish-layer-btn') {
        if (d.querySelector('#panel')) return {}
        const box = d.body.appendChild(d.createElement('div'))
        box.id = 'panel'
        box.setAttribute('role', 'dialog')
        box.innerHTML =
          '<input type="radio" id="open20"><input type="radio" id="open15"><input type="radio" id="open0"><span class="dates"></span><div class="options"></div><button id="unpublish-btn"></button><button id="publish-btn"></button>'
        const shown = (editing && b.show) ?? editing?.visibility
        pick(shown === '비공개' ? 'open0' : 'open20')
        panel = { comments: true, topic: '선택 안 함', thumbnail: 'first/photo', ...panel, ...editing?.panel }
        if (moved && editing) panel.topic = moved
        draw()
        return {}
      }
      if (s === '#unpublish-btn') return d.querySelector('#panel').remove(), {}
      if (s === '.box_thumb .ico_delete') {
        panel.thumbnail = null
        return draw(), {}
      }
      if (s === '#tc-menu') {
        const x = d.querySelector(s)
        if (x.className === 'select_btn') {
          const comments = /^댓글/.test(x.textContent)
          const items = comments
            ? ['댓글 허용', '댓글 비허용']
            : ['선택 안 함', '취미·건강', '- 취미', '- 사진']
          for (const text of items) {
            const item = d.querySelector('.options').appendChild(d.createElement('div'))
            item.setAttribute('role', 'menuitem')
            if (text === '취미·건강') item.className = 'disabled'
            item.textContent = text
          }
        } else {
          if (/^댓글/.test(x.textContent)) panel.comments = x.textContent === '댓글 허용'
          else if (b.deaf !== 'topic') panel.topic = x.textContent
          draw()
        }
        return {}
      }
      if (s === '#tc-remove-tag') return d.querySelector(s).parentElement.remove(), {}
      if (s === '#category-btn') {
        for (const [i, text] of ['식물', '- 물 주기', '- 여행 (비공개)', '- 식물 (비공개)'].entries()) {
          const x = d.body.appendChild(d.createElement('div'))
          x.setAttribute('role', 'option')
          x.id = 'category-item-' + i
          x.textContent = text
        }
        return {}
      }
      if (/^#category-item-/.test(s)) {
        label().textContent = d.querySelector(s).textContent.replace('- ', '')
        // The category brings its own topic along.
        moved = '- 사진'
        return {}
      }
      if (/^#open\d+$/.test(s)) return pick(s.slice(1)), {}
      // Only the page shown after the paste can reveal what the change did elsewhere.
      p.rendered = b.tamper && editing && p.html !== editing.html ? b.tamper(p.html) : undefined
      if (s !== '#publish-btn') return click(s)
      b.presses++
      const visibility = b.force ?? (d.querySelector('#open0').checked ? '비공개' : '공개')
      const html = b.keep ? b.keep(p.html) : p.html
      const now = {
        title: d.querySelector('textarea').value,
        html,
        visibility,
        category: label().textContent,
        tags: b.retag ? tagsNow().map(b.retag) : tagsNow(),
        panel: { ...panel, ...b.settle },
      }
      if (b.dropped) throw Error('no answer')
      b.edits?.push(structuredClone(now))
      if (editing) Object.assign(editing, b.keep ? { ...now, html: b.keep(p.html) } : now)
      else
        b.posts.unshift({
          ...now,
          id: String(614 + b.posts.length),
          date: '2026-01-02 09:00',
          fresh: true,
        })
      b.autosave = null
      if (b.lost) throw Error('no answer')
      at('/manage/posts')
      return {}
    }
    return p
  }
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
test('a long post is recognized wherever its autosave was cut off, and nothing else is', (t) => {
  const { hash, isBeginning, sketch } = require(root + 'draft.mjs')
  const { outline } = require(root + 'layout.mjs')
  const { window } = new JSDOM('', { runScripts: 'outside-only' })
  t.after(() => window.close())
  const read = window.eval('(' + outline.toString() + ')')
  const items = (html) =>
    JSON.parse(read({ html, links: true }).items).map(([k, v]) => [k, k === 'img' ? hash(v) : v])
  const source = compose({
    title: '긴 글',
    blocks: [
      { heading: '첫째 & 둘째' },
      { image: { file: 'C:/a.png', alt: '잎', caption: '"가" & <나>' } },
      ['그 아이’의 ', { text: '말', b: true }, ' · ', { text: '링크', href: 'https://a.invalid/?a=1&b=2' }],
      '',
      { image: { file: 'C:/b.png', alt: '' } },
      '총평이다… 끝.',
    ],
  })
  const ids = ['up0/id0', 'up1/id1']
  // The editor stores some characters by name, and the photos as tokens.
  const stored = source.html
    .replace('’', '&rsquo;').replace('·', '&middot;').replace('…', '&hellip;')
    .replace(/<p data-tc-photo="(\d)"><\/p>/g, (_, n) =>
      '<p>' + token(ids[n - 1], 'x.png', n === '1' ? { caption: '"가" &amp; &lt;나&gt;' } : {}) + '</p>')
  const whole = items(sketch(source))
  let n = 0
  for (const x of whole) if (x[0] === 'img') x[1] = hash(ids[n++])
  const ours = (html) => isBeginning(items(html), whole, source.html)
  const first = stored.indexOf('첫째') + 1
  // One lone "&" of a blank line could be anything, so it is the one place that still stops.
  for (let at = first; at <= stored.length; at++)
    assert.equal(ours(stored.slice(0, at)), at !== stored.indexOf('&nbsp;') + 1, stored.slice(0, at).slice(-40))
  assert.equal(ours(''), false)
  const cut = stored.slice(0, stored.indexOf('&hellip;') + 5)
  assert.equal(ours(cut), true)
  for (const [from, to] of [
    ['첫째', '첫쨰'], ['아이', '아 이는'], ['말', ''], ['b=2', 'b=3'], ['up0/id0', 'up9/id9'],
    ['나&gt;', '다&gt;'], ['&rsquo;', '&lsquo;'], ['&hell', '&rsqu'], ['&hell', '… 내가 쓴 말'],
    ['&hell', '&hell 내가 쓴 말'], ['&hell', '<내가 쓴 말'], ['&hell', '[##_내가 쓴 말'],
  ]) {
    assert.ok(cut.includes(from), from)
    const other = cut.replace(from, () => to)
    assert.equal(ours(other), false, to)
  }
  // A photo cut off in the middle is still that photo.
  const photo = stored.slice(0, stored.indexOf('id1/') + 30)
  assert.equal(ours(photo), true)
  assert.equal(ours(photo.replace('up1/id1', 'up1/id2')), false)
  assert.equal(ours(photo.replace('[##_', '글 [##_')), false)
})
test('a cut-off autosave of the previewed post is passed, any other one still stops', async (t) => {
  const b = await liveBlog(t, { publish: true })
  b.rich = true
  await writeFile(join(b.dir, 'a.png'), 'x')
  const text = '그 아이’의 이야기는 여기서 끝난다.'
  const post = { blocks: ['첫 문단', { image: { file: 'a.png', alt: '잎', caption: '설명' } }, text, '마지막 문단'] }
  const first = await b.run({ ...post, until: 'preview' })
  assert.equal(first.ok, true, JSON.stringify(first))
  const full = b.autosave
  const cut = { ...full, html: full.html.slice(0, full.html.indexOf('’')) + '&rsquo' }
  assert.match(cut.html, /\[##_Image\|/)
  for (const theirs of [
    { ...cut, title: '화분 2' },
    { ...cut, html: cut.html.replace('첫 문단', '첫 문단을 고쳤다') },
    { ...cut, html: cut.html.replace('id0', 'id7') },
    { ...cut, html: cut.html + ' 내가 이어서 썼다' },
  ]) {
    assert.notDeepEqual(theirs, cut)
    b.autosave = theirs
    assert.equal((await b.run({ ...post, until: 'publish' })).code, 'AUTOSAVE_PENDING')
    assert.equal(b.autosave, theirs)
  }
  // Without the same manuscript there is nothing to compare a cut-off text with.
  b.autosave = cut
  const changed = { blocks: [...post.blocks.slice(0, 3), '고친 문단'] }
  assert.equal((await b.run({ ...changed, until: 'publish' })).code, 'AUTOSAVE_PENDING')
  assert.equal(b.presses, 0)
  // What is remembered between runs holds no words of the post.
  const names = (await readdir(process.env.TEMP)).filter((x) => /^tistory-via-ego-\w+\.json$/.test(x))
  assert.equal(names.length, 1)
  const kept = JSON.parse(await readFile(join(process.env.TEMP, names[0]), 'utf8'))
  assert.deepEqual(Object.keys(kept).sort(),
    ['agreed', 'consumed', 'from', 'images', 'manuscript', 'outline', 'title', 'to'])
  for (const x of [kept.title, kept.outline, kept.manuscript, ...kept.images]) assert.match(x, /^[\da-f]{64}$/)
  const done = await b.run({ ...post, until: 'publish' })
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.equal(b.presses, 1)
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
test('publishing stays off until the user switches it on for this blog', async (t) => {
  for (const settings of [undefined, { edit: true }, { publish: 'true' }]) {
    const b = await liveBlog(t, settings)
    assert.equal((await b.run({ until: 'publish' })).code, 'SWITCHED_OFF')
    assert.deepEqual([b.pages.length, b.presses], [0, 0])
  }
  const b = await liveBlog(t, { publish: true })
  const edit = { do: 'edit', site, id: 1, replace: [{ from: '가', to: '나' }] }
  await writeFile(b.file, JSON.stringify(edit))
  const { job } = require(root + 'job.mjs')
  assert.equal((await job(b.file)).code, 'SWITCHED_OFF')
  assert.equal(b.pages.length, 0)
})
test('a post is published once, privately unless told otherwise', async (t) => {
  const b = await liveBlog(t, { publish: true })
  assert.match((await b.run({ until: 'save', visibility: 'public' })).message, /publish에서만/)
  // The saved draft of the same title is what the user has just agreed to publish.
  assert.equal((await b.run({ until: 'save' })).ok, true)
  const first = await b.run({ until: 'publish' })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.deepEqual([first.visibility, first.id, b.posts[0].visibility], ['private', '614', '비공개'])
  assert.match(first.warnings.join(), /같은 제목의 초안이 남아/)
  assert.equal((await b.run({ until: 'publish' })).code, 'ALREADY_POSTED')
  // What the blog kept is compared with the manuscript, not assumed.
  b.keep = (v) => v.replace('물을 줬다', '물을 안 줬다')
  const changed = await b.run({ until: 'publish', title: '다른 글' })
  assert.deepEqual([changed.code, changed.id], ['PUBLISHED_UNVERIFIED', '615'])
  b.keep = undefined
  // A post that turns out public against the request is reported, never called done.
  b.force = '공개'
  const exposed = await b.run({ until: 'publish', title: '새어 나간 글' })
  assert.deepEqual([exposed.ok, exposed.code], [false, 'PUBLISHED_UNVERIFIED'])
  assert.match(exposed.message, /공개 범위가 다르게 표시됩니다: 공개/)
  b.force = undefined
  // A lost answer is settled by looking, not by pressing again.
  b.lost = true
  const second = await b.run({ until: 'publish', visibility: 'public', title: '둘째' })
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.deepEqual([b.posts[0].visibility, b.presses, b.posts.length], ['공개', 4, 4])
})
test('preview and save can set a separate cover without permission to publish', async (t) => {
  const b = await liveBlog(t)
  await writeFile(join(b.dir, 'cover.webp'), 'x')
  const thumbnail = 'cover.webp'
  assert.match((await b.run({ until: 'preview', thumbnail: 'missing.webp' })).message, /찾을 수 없/)
  const preview = await b.run({ until: 'preview', thumbnail })
  assert.equal(preview.thumbnailChecked, true, JSON.stringify(preview))
  const saved = await b.run({ until: 'save', thumbnail })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.equal(saved.thumbnailChecked, false)
  assert.match(saved.warnings.join(), /썸네일/)
  assert.equal(b.presses, 0)
})
test('a new public post verifies the cover in its category without a second publish', async (t) => {
  const b = await liveBlog(t, { publish: true })
  await writeFile(join(b.dir, 'cover.png'), 'x')
  const result = await b.run({ until: 'publish', visibility: 'public', category: '식물', thumbnail: 'cover.png' })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.categoryCover.checked, true)
  assert.equal(b.presses, 1)
})
test('the thumbnail, topic and comments are set and checked after publishing', async (t) => {
  const b = await liveBlog(t, { publish: true })
  await writeFile(join(b.dir, 'cover.png'), 'x')
  const wish = { thumbnail: 'cover.png', topic: '사진', comments: false }
  assert.match((await b.run({ until: 'save', ...wish })).message, /publish에서만/)
  assert.match((await b.run({ until: 'publish', thumbnail: 'none.png' })).message, /찾을 수 없/)
  assert.equal(b.pages.length, 0)
  const r = await b.run({ until: 'publish', ...wish })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(b.posts[0].panel, { comments: false, topic: '- 사진', thumbnail: 'new/coverpng' })
  // A heading in the topic list is not a topic, and nothing is published without the one asked for.
  const heading = await b.run({ until: 'publish', title: '둘째', topic: '취미·건강' })
  assert.match(heading.message, /고를 수 없는 항목/)
  assert.equal(b.presses, 1)
  b.deaf = 'topic'
  const deaf = await b.run({ until: 'publish', title: '둘째', topic: '사진' })
  assert.match(deaf.message, /요청대로 바뀌지 않았습니다/)
  assert.equal(b.presses, 1)
  // The blog kept something else than the panel showed.
  b.settle = { thumbnail: 'first/photo' }
  const lost = await b.run({ until: 'publish', title: '셋째', thumbnail: 'cover.png' })
  assert.equal(lost.code, 'PUBLISHED_UNVERIFIED')
})
test('a preview that is drawn twice is read after it settles', async (t) => {
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(draft)
  const { click } = p
  let redrawn = 0
  p.click = async (s) => {
    const r = await click(s)
    if (s !== '#preview-btn' && s !== '.mce-text:text-is("아이폰 X")') return r
    const { body, documentElement } = p.d.querySelector('[srcdoc]').contentDocument
    const full = body.innerHTML
    setTimeout(() => {
      redrawn++
      delete documentElement.dataset.tcDrawn
      body.innerHTML = ''
      setTimeout(() => (body.innerHTML = full), 60)
    }, 150)
    return r
  }
  assert.equal((await w.review(ticket)).desktop.flowMatches, true)
  assert.equal(redrawn, 3)
})
test('a mobile page that arrives late is the one that is read', async (t) => {
  const p = page(t),
    w = writer(p, site)
  const ticket = await w.stage(draft)
  const { click } = p
  p.click = async (s) => {
    const frame = p.d.querySelector('[srcdoc]')?.contentDocument
    const marks = { ...frame?.documentElement.dataset }
    const r = await click(s)
    if (s !== '.mce-text:text-is("아이폰 X")') return r
    Object.assign(frame.documentElement.dataset, marks)
    setTimeout(() => {
      for (const k of Object.keys(marks)) delete frame.documentElement.dataset[k]
      frame.body.innerHTML = '<div class="contents_style"><p>잘린 글</p></div>'
    }, 1000)
    return r
  }
  await assert.rejects(w.review(ticket), /모바일 미리보기 본문 불일치/)
})
test('a photo that fails to appear once is asked for again', async (t) => {
  for (const [broken, left] of [
    [1, 0],
    [2, 1],
  ]) {
    const p = page(t)
    p.html = '<p>글</p><img src="https://img.example.invalid/a.png" alt="잎">'
    p.d.querySelector('textarea').value = '글'
    const { click } = p
    let opened = 0
    p.click = async (s) => {
      const r = await click(s)
      if (s !== '#preview-btn') return r
      opened++
      const img = p.d.querySelector('[srcdoc]').contentDocument.querySelector('img')
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: opened > broken ? 100 : 0 },
      })
      return r
    }
    assert.deepEqual([(await showPreview(p, site, '글')).unloaded, opened], [left, 2])
  }
})
test('two publishes of one ticket press the button once', async (t) => {
  const b = await liveBlog(t, { publish: true })
  const p = await (await globalThis.taskSpace()).newPage(),
    w = writer(p, site)
  await w.open({ settle: 0 })
  const ticket = await w.stage(draft),
    review = await w.review(ticket),
    copy = structuredClone(ticket)
  const results = await Promise.allSettled([
    w.publish(ticket, review, 'private'),
    writer(p, site, copy).publish(copy, review, 'private'),
  ])
  assert.ok(results.some((r) => r.status === 'rejected'))
  assert.equal(b.presses, 1)
})
test('a panel that shows something else is not confirmed', async (t) => {
  const b = await liveBlog(t, { publish: true })
  b.date = '예약'
  const r = await b.run({ until: 'publish', visibility: 'public' })
  assert.match(r.message, /발행하지 않았습니다/)
  assert.deepEqual([b.presses, b.posts.length, r.space], [0, 0, 7])
})
test('an edit is shown first and applied only with its own code', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  const html = '<h3>제목</h3>\n<p>물은 5일에 한 번.</p>'
  const live = {
    id: '42',
    title: '물 주기',
    html,
    category: '식물',
    tags: ['화분'],
    visibility: '공개',
    date: '2021-03-20 23:41',
  }
  b.posts.push(live)
  const edit = async (more) => {
    const input = { do: 'edit', site, id: 42, replace: [{ from: '5일', to: '7일' }], ...more }
    await writeFile(b.file, JSON.stringify(input))
    return job(b.file)
  }
  const plan = await edit()
  assert.equal(plan.ok, true, JSON.stringify(plan))
  assert.deepEqual([live.html, b.presses], [html, 0])
  assert.equal(plan.changes[0].after, '물은 7일에 한 번.')
  assert.equal(JSON.parse(await readFile(plan.backup, 'utf8')).html, html)
  // The code belongs to this change of this text.
  assert.equal((await edit({ confirm: 'wrong' })).code, 'CONFIRM_AGAIN')
  const other = { confirm: plan.confirm, replace: [{ from: '5일', to: '9일' }] }
  assert.equal((await edit(other)).code, 'CONFIRM_AGAIN')
  live.html = html.replace('제목', '새 제목')
  assert.equal((await edit({ confirm: plan.confirm })).code, 'CONFIRM_AGAIN')
  live.html = html
  // The same text in another post is another edit.
  b.posts.push({ ...live, id: '43' })
  assert.notEqual((await edit({ id: 43 })).confirm, plan.confirm)
  assert.equal((await edit({ id: 43, confirm: plan.confirm })).code, 'CONFIRM_AGAIN')
  // A date or visibility other than the one that was shown is another state of the post.
  for (const other of [{ date: '현재' }, { date: '2021-03-21 10:00' }, { show: '비공개' }]) {
    Object.assign(b, other)
    assert.equal((await edit({ confirm: plan.confirm })).code, 'CONFIRM_AGAIN')
    Object.assign(b, { date: undefined, show: undefined })
  }
  b.spoil = (v) => v.replace('<h3>제목</h3>\n', '')
  assert.match((await edit({ confirm: plan.confirm })).message, /붙여넣기/)
  b.spoil = undefined
  b.tamper = (v) => v.replace('제목', '')
  assert.match((await edit({ confirm: plan.confirm })).message, /달라진 곳이 있습니다/)
  b.tamper = undefined
  assert.deepEqual([live.html, b.presses], [html, 0])
  const done = await edit({ confirm: plan.confirm })
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.equal(live.html, html.replace('5일', '7일'))
  assert.deepEqual([live.visibility, b.presses], ['공개', 1])
  const again = { replace: [{ from: '7일에 한 번', to: '7일에한번' }] }
  const second = await edit(again)
  assert.notEqual(second.backup, plan.backup)
  const saved = JSON.parse(await readFile(second.backup, 'utf8'))
  assert.deepEqual([saved.visibility, saved.date, saved.comments], ['public', live.date, true])
  // The blog kept the old words. Only the spaces differ, and that still counts.
  b.keep = () => live.html
  const kept = await edit({ ...again, confirm: second.confirm })
  assert.deepEqual([kept.code, kept.backup], ['EDITED_UNVERIFIED', second.backup])
  b.keep = undefined
  // No tab can be opened to look. The button was pressed all the same.
  b.presses = 0
  const third = await edit(again)
  b.refuse = true
  const blind = await edit({ ...again, confirm: third.confirm })
  assert.equal(blind.code, 'EDITED_UNVERIFIED')
  assert.match(blind.message, /다시 실행하지 말고.*no more tabs/)
})
test('a panel that changes before the press is not confirmed, nor left open', async (t) => {
  const b = await liveBlog(t, { publish: true })
  const open = async () => {
    const p = await (await globalThis.taskSpace()).newPage(),
      w = writer(p, site)
    await w.open({ settle: 0, replaceAutosave: true })
    const ticket = await w.stage(draft)
    return [p, w, ticket, await w.review(ticket)]
  }
  let [p, w, ticket, review] = await open()
  const flip = { onPress: async () => p.pick('open20') }
  await assert.rejects(w.publish(ticket, review, 'private', flip), /누르기 직전에/)
  assert.deepEqual([b.presses, p.d.querySelector('#panel')], [0, null])
  ;[p, w, ticket, review] = await open()
  await assert.rejects(w.publish(ticket, review, 'private', { topic: '없는 주제' }), /고를 수 없는/)
  assert.equal(p.d.querySelector('#panel'), null)
  // The switch guards the button itself, not only the job that usually leads to it.
  await rm(join(b.dir, '.tistory-via-ego.json'))
  await assert.rejects(w.publish(ticket, review, 'private'), { code: 'SWITCHED_OFF' })
  assert.equal(b.presses, 0)
})
test('a tag kept in another letter case is the same tag', async (t) => {
  const b = await liveBlog(t, { publish: true, edit: true })
  b.retag = (s) => s.toLowerCase()
  const done = await b.run({ until: 'publish', tags: ['Codex', '물'] })
  assert.equal(done.ok, true, JSON.stringify(done))
  const [live] = b.posts
  assert.deepEqual(live.tags, ['codex', '물'])
  const { job } = require(root + 'job.mjs')
  const edit = async (more) => {
    await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: Number(live.id), ...more }))
    return job(b.file)
  }
  assert.match((await edit({ tags: ['물', 'Codex'] })).message, /이미 그렇게/)
  const tags = ['Codex', 'Ego']
  const plan = await edit({ tags })
  assert.equal((await edit({ tags, confirm: plan.confirm })).ok, true)
  assert.deepEqual(live.tags, ['codex', 'ego'])
})
test('an unanswered publish blocks the same title for a while', async (t) => {
  const b = await liveBlog(t, { publish: true })
  b.dropped = true
  assert.equal((await b.run({ until: 'publish' })).code, 'PUBLISHED_UNVERIFIED')
  b.dropped = false
  b.autosave = null
  assert.equal((await b.run({ until: 'publish' })).code, 'ALREADY_TRIED')
  assert.deepEqual([b.presses, b.posts.length], [1, 0])
  assert.equal((await b.run({ until: 'publish', title: '다른 글' })).ok, true)
})
test('the details of a published post change only as shown', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  await writeFile(join(b.dir, 'cover.png'), 'x')
  const live = {
    id: '42',
    title: '물 주기',
    // Details change without touching the body, so what it contains does not matter.
    html: '<p>물은 5일에 한 번.</p><script>ad()</script>',
    category: '식물',
    tags: ['화분', '물'],
    visibility: '공개',
    date: '2021-03-20 23:41',
    panel: { comments: true, topic: '- 취미', thumbnail: 'old/one' },
  }
  const before = structuredClone(live)
  b.posts.push(live)
  const edit = async (more) => {
    await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: 42, ...more }))
    return job(b.file)
  }
  assert.match((await edit({})).message, /바꿀 내용/)
  assert.match((await edit({ title: '물 주기', topic: '취미' })).message, /이미 그렇게/)
  assert.match((await edit({ tags: ['물', '화분'] })).message, /이미 그렇게/)
  const words = await edit({ replace: [{ from: '5일', to: '7일' }] })
  assert.match(words.message, /손상될 수 있는 요소.*<script>/)
  b.spoil = () => assert.fail('the body was typed')
  const wish = {
    title: '물 주는 날',
    category: '물 주기',
    tags: ['물', '기록'],
    thumbnail: 'cover.png',
    comments: false,
  }
  const plan = await edit(wish)
  assert.equal(plan.ok, true, JSON.stringify(plan))
  assert.deepEqual(
    plan.changes.map((x) => x.item),
    ['제목', '분류', '태그', '댓글 허용', '썸네일'],
  )
  assert.equal(JSON.stringify(plan.changes[2].before), JSON.stringify(before.tags))
  assert.deepEqual([live, b.presses], [before, 0])
  // Another picture under the same name is another change.
  await writeFile(join(b.dir, 'cover.png'), 'y')
  assert.equal((await edit({ ...wish, confirm: plan.confirm })).code, 'CONFIRM_AGAIN')
  await writeFile(join(b.dir, 'cover.png'), 'x')
  const done = await edit({ ...wish, confirm: plan.confirm })
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.deepEqual(
    [live.title, live.category, live.tags, live.html, live.visibility],
    ['물 주는 날', '물 주기', ['물', '기록'], before.html, '공개'],
  )
  assert.deepEqual(live.panel, { comments: false, topic: '- 취미', thumbnail: 'new/coverpng' })
  assert.equal(b.presses, 1)
  b.deaf = 'tags'
  const more = await edit({ tags: ['물', '기록', '봄'] })
  const missed = await edit({ tags: ['물', '기록', '봄'], confirm: more.confirm })
  assert.match(missed.message, /태그가 요청과 다릅니다/)
  assert.equal(b.presses, 1)
  b.deaf = undefined
  // A hidden category is found by the name people use. An exact name still comes first.
  for (const [category, shown] of [
    ['여행', '여행 (비공개)'],
    ['식물', '식물'],
  ]) {
    const move = await edit({ category })
    assert.equal((await edit({ category, confirm: move.confirm })).ok, true, category)
    assert.equal(live.category, shown)
  }
  const lost = await edit({ category: '물' })
  assert.match((await edit({ category: '물', confirm: lost.confirm })).message, /이름: .*물 주기/)
  const presses = b.presses
  const none = await edit({ thumbnail: false })
  assert.equal((await edit({ thumbnail: false, confirm: none.confirm })).ok, true)
  assert.deepEqual([live.panel.thumbnail, b.presses], [null, presses + 1])
  live.visibility = '비공개'
  assert.match((await edit({ topic: '사진' })).message, /비공개 글은 홈주제/)
  assert.equal((await edit({ topic: '취미', comments: true })).ok, true)
  // Here the topic cannot be put back, so the user hears about it.
  const move = await edit({ category: '물 주기' })
  assert.match(move.warnings.join(), /홈주제도 바꿀 수 있습니다/)
  const told = await edit({ category: '물 주기', confirm: move.confirm })
  assert.match(told.warnings.join(), /홈주제도 바꿨습니다: 취미 → 사진/)
  Object.assign(live, { category: '카테고리', title: '카테고리' })
  const { changes } = await edit({ category: '식물', title: '물' })
  assert.deepEqual(
    changes.map((x) => x.before),
    ['카테고리', '분류 없음'],
  )
})
test('save body first, then only the cover, and check the image on category page two', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  b.edits = []
  const live = { id: '42', title: '봄', html: '<p>이전</p>', category: '식물', tags: [],
    date: '2022-02-10 09:00', visibility: '공개', panel: { thumbnail: 'old/one' } }
  b.posts.push(live)
  const edit = async (changes, confirm) => {
    await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: 42, ...changes, confirm }))
    return job(b.file)
  }
  const wish = { thumbnail: 'cover.webp', replace: [{ from: '이전', to: '새 글' }] }
  await writeFile(join(b.dir, wish.thumbnail), 'image')
  const plan = await edit(wish)
  assert.equal(plan.steps.length, 2)
  assert.equal(b.presses, 0)
  const done = await edit(wish, plan.confirm)
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.equal(done.categoryCover.checked, true)
  assert.match(done.categoryCover.url, /page=2$/)
  assert.deepEqual(b.edits.map((x) => [x.html, x.panel.thumbnail]), [
    ['<p>새 글</p>', 'old/one'], ['<p>새 글</p>', 'new/coverwebp'],
  ])
  assert.equal(live.date, '2022-02-10 09:00')
  b.wrongPhoto = 'other/photo'
  const only = { thumbnail: 'second.webp' }
  await writeFile(join(b.dir, only.thumbnail), 'another')
  const wrong = await edit(only, (await edit(only)).confirm)
  assert.equal(wrong.code, 'CATEGORY_COVER_UNVERIFIED')
  assert.equal(b.presses, 3)
  b.wrongPhoto = null
  b.broken = true
  const broken = { thumbnail: 'cover.webp' }
  assert.equal((await edit(broken, (await edit(broken)).confirm)).code, 'CATEGORY_COVER_UNVERIFIED')
  assert.equal(b.presses, 4)
  live.visibility = '비공개'
  const hidden = await edit(only, (await edit(only)).confirm)
  assert.equal(hidden.ok, true)
  assert.equal(hidden.categoryCover, null)
  assert.equal(b.presses, 5)
})
test('a whole body is replaced with new photos and cards, then the cover', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  b.rich = true
  b.edits = []
  const old = '<p>' + token('old/pic', 'old.png') + '</p><p>예전 글</p>'
  const live = { id: '42', title: '봄', html: old, category: '식물', tags: ['화분'],
    date: '2022-02-10 09:00', visibility: '공개', panel: { comments: true, topic: '- 취미', thumbnail: 'old/one' } }
  b.posts.push(live)
  for (const name of ['a.png', 'b.png', 'cover.webp']) await writeFile(join(b.dir, name), name)
  const lead = '<b class="lead">새 잎</b>'
  const manuscript = {
    until: 'compose', site, title: '봄', category: '다른 분류', tags: ['다른 태그'],
    html: '<p data-tc-photo="1"></p><p>' + lead + '이 났다.</p><p data-tc-photo="2"></p><p>끝.</p>',
    photos: [{ file: 'a.png', alt: '첫 잎', caption: '봄' }, { file: 'b.png', alt: '둘째 잎' }],
    linkCards: [site + '/one'],
  }
  const file = join(b.dir, 'body.json')
  const run = async (more = {}, changed = {}) => {
    await writeFile(file, JSON.stringify({ ...manuscript, ...changed }))
    await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: 42, body: 'body.json', thumbnail: 'cover.webp', ...more }))
    return job(b.file)
  }
  const plan = await run()
  assert.equal(plan.ok, true, JSON.stringify(plan))
  assert.deepEqual([live.html, b.presses], [old, 0])
  assert.deepEqual(plan.changes[0], { item: '본문 전체',
    before: '글 3자, 사진 1장, 링크 카드 0개', after: '글 8자, 사진 2장, 링크 카드 1개' })
  assert.match(plan.warnings[0], /모두 사라집니다/)
  assert.equal(JSON.parse(await readFile(plan.backup, 'utf8')).html, old)
  // Another post's manuscript, mixed requests and a photo changed after consent all stop.
  assert.match((await run({}, { title: '여름' })).message, /제목이 이 글의 제목과 다릅니다/)
  assert.match((await run({ replace: [{ from: '예전', to: '새' }] })).message, /함께 쓰지 않습니다/)
  assert.match((await run({}, { html: manuscript.html + '<script>1</script>' })).message, /허용되지 않은 HTML/)
  await writeFile(join(b.dir, 'a.png'), 'changed')
  assert.equal((await run({ confirm: plan.confirm })).code, 'CONFIRM_AGAIN')
  await writeFile(join(b.dir, 'a.png'), 'a.png')
  assert.deepEqual([live.html, b.presses], [old, 0])
  const done = await run({ confirm: plan.confirm })
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.ok(!live.html.includes('예전 글') && !live.html.includes('old/pic'))
  assert.ok(live.html.includes(lead), live.html)
  assert.match(live.html, /up0[\s\S]*새 잎[\s\S]*up1[\s\S]*끝\.[\s\S]*data-ke-type="opengraph"/)
  // The manuscript's own category and tags are not applied to a published post.
  assert.deepEqual([live.title, live.category, live.tags, live.date, live.visibility, live.panel.topic],
    ['봄', '식물', ['화분'], '2022-02-10 09:00', '공개', '- 취미'])
  // Body, cover, then the emphasis that saving the cover removed.
  assert.deepEqual(b.edits.map((x) => x.panel.thumbnail), ['old/one', 'new/coverwebp', 'new/coverwebp'])
  assert.equal(plan.steps.length, 3)
  assert.equal(done.categoryCover.checked, true)
})
test('a new body that previews wrongly or is stored differently is never saved again', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  const live = { id: '42', title: '봄', html: '<p>예전 글</p>', category: '식물', tags: [],
    date: '2022-02-10 09:00', visibility: '공개', panel: { thumbnail: 'old/one' } }
  b.posts.push(live)
  await writeFile(join(b.dir, 'cover.webp'), 'image')
  await writeFile(join(b.dir, 'body.json'),
    JSON.stringify({ until: 'compose', site, title: '봄', blocks: ['새 글', '둘째 줄'] }))
  b.rich = true
  const run = async (confirm) => {
    await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: 42, body: 'body.json', thumbnail: 'cover.webp', confirm }))
    return job(b.file)
  }
  const { confirm } = await run()
  const task = await globalThis.taskSpace()
  const { newPage } = task
  task.newPage = async () => Object.assign(await newPage(), { tamper: (s) => s.replace('둘째 줄', '') })
  assert.match((await run(confirm)).message, /미리보기 본문 불일치/)
  assert.deepEqual([live.html, b.presses], ['<p>예전 글</p>', 0])
  task.newPage = newPage
  // The first press gets no answer. The cover was never tried, and the message must not say it was.
  b.dropped = true
  const unsure = await run(confirm)
  assert.equal(unsure.code, 'EDITED_UNVERIFIED', JSON.stringify(unsure))
  assert.match(unsure.message, /^본문 저장 버튼을 한 번 눌렀지만.*썸네일은 저장하지 않았습니다.*다시 실행하지 말고/)
  assert.deepEqual([live.html, b.presses, live.panel.thumbnail], ['<p>예전 글</p>', 1, 'old/one'])
  Object.assign(b, { dropped: false, autosave: null, presses: 0 })
  b.keep = (s) => s.replace('둘째 줄', '둘째')
  const stopped = await run(confirm)
  assert.equal(stopped.code, 'EDIT_SPLIT_STOPPED', JSON.stringify(stopped))
  assert.deepEqual([b.presses, live.panel.thumbnail], [1, 'old/one'])
})
test('written emphasis survives every kind of edit', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  b.edits = []
  const html = '<p><strong class="lead">물 주는 <em style="color:red">날</em></strong><br>5일에 한 번. <b>끝</b></p>'
  const lossy = '<p><b>물 주는 <i>날</i></b><br>5일에 한 번. <b>끝</b></p>'
  const live = { id: '42', title: '봄', html, category: '식물', tags: [],
    date: '2022-02-10 09:00', visibility: '공개', panel: { comments: true, topic: '- 취미', thumbnail: 'old/one' } }
  b.posts.push(live)
  const edit = async (wish) => {
    const run = async (confirm) => {
      await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: 42, ...wish, confirm }))
      return job(b.file)
    }
    b.edits.length = 0
    const plan = await run()
    assert.equal(plan.ok, true, JSON.stringify(plan))
    const before = b.presses
    const done = await run(plan.confirm)
    return { plan, done, saves: b.presses - before }
  }
  const words = await edit({ replace: [{ from: '5일', to: '7일' }] })
  assert.equal(words.done.ok, true, JSON.stringify(words.done))
  assert.equal(JSON.parse(await readFile(words.plan.backup, 'utf8')).html, html)
  const changed = html.replace('5일', '7일')
  assert.deepEqual([live.html, words.saves, words.plan.steps], [changed, 1, undefined])
  // The title alone would otherwise be saved with the basic editor's own copy of the body.
  const title = await edit({ title: '여름' })
  assert.equal(title.done.ok, true, JSON.stringify(title.done))
  assert.deepEqual([live.title, live.html, title.saves], ['여름', changed, 1])
  // A cover is saved apart from the HTML, so the emphasis follows in a save of its own.
  await writeFile(join(b.dir, 'cover.webp'), 'image')
  const cover = await edit({ thumbnail: 'cover.webp' })
  assert.equal(cover.done.ok, true, JSON.stringify(cover.done))
  assert.equal(cover.plan.steps.length, 2)
  assert.equal(cover.done.categoryCover.checked, true)
  assert.deepEqual(b.edits.map((x) => [x.html, x.panel.thumbnail]), [
    [lossy.replace('5일', '7일'), 'new/coverwebp'], [changed, 'new/coverwebp'],
  ])
  await writeFile(join(b.dir, 'next.webp'), 'another')
  const both = await edit({ thumbnail: 'next.webp', replace: [{ from: '7일', to: '5일' }] })
  assert.equal(both.done.ok, true, JSON.stringify(both.done))
  assert.deepEqual(b.edits.map((x) => [x.html, x.panel.thumbnail]), [
    [html, 'new/coverwebp'], [lossy, 'new/nextwebp'], [html, 'new/nextwebp'],
  ])
  assert.deepEqual([live.date, live.visibility, live.panel.topic], ['2022-02-10 09:00', '공개', '- 취미'])
  // The blog kept the plain tags after all. Reading the post back must notice.
  b.keep = bare
  const lost = await edit({ title: '가을' })
  assert.equal(lost.done.code, 'EDITED_UNVERIFIED')
  live.html = html
  const half = await edit({ thumbnail: 'cover.webp' })
  assert.equal(half.done.code, 'EDITED_UNVERIFIED', JSON.stringify(half.done))
  b.keep = undefined
  live.html = html
  b.spare = (s) => s.replace('물 주는', '물 주던')
  await writeFile(b.file, JSON.stringify({ do: 'edit', site, id: 42, title: '겨울' }))
  assert.match((await job(b.file)).message, /강조 서식.*고치지 않습니다/)
})
test('emphasis is put back only where its text pairs up', () => {
  const token = '[##_Image|a|{"caption":"<b>가</b>"}_##]'
  const written = `<p><b>가</b> <strong class="x">가</strong>${token}<em title="a>b">나&nbsp;다</em></p><script>"<b>"</script>`
  const html = `<p>\n<b>가</b> <b>가</b>${token}<i>나 다</i></p><script>"<b>"</script>`
  assert.equal(keepEmphasis(written, html),
    `<p>\n<b>가</b> <strong class="x">가</strong>${token}<em title="a>b">나 다</em></p><script>"<b>"</script>`)
  assert.equal(keepEmphasis('<p><strong>가</strong></p>', '<p><b>가</b></p>'), '<p><b>가</b></p>')
  assert.equal(keepEmphasis(written, html.replace('<b>가</b> ', '가 ')), null)
  assert.equal(keepEmphasis(written, html.replace('나 다', '나')), null)
  assert.equal(keepEmphasis('<b class="x">가<i></b></i>', '<b>가</b>'), null)
})
test('a shortened card title is not a cut-off body', () => {
  const { measure } = require(root + 'layout.mjs')
  const wide = (html) => {
    const w = new JSDOM('<div class="contents_style">' + html + '</div>', { runScripts: 'outside-only' }).window
    w.HTMLElement.prototype.getClientRects = () => [1]
    Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent } })
    const el = w.document.querySelector('.wide')
    el.style.overflowX = 'hidden'
    Object.defineProperties(el, { clientWidth: { value: 100 }, scrollWidth: { value: 200 } })
    return w.eval('(' + measure.toString() + ')')({}).clipped
  }
  assert.equal(wide('<p class="wide">긴 줄</p>'), 1)
  assert.equal(wide('<figure data-ke-type="opengraph"><a href="/1"><p class="wide">긴 제목</p></a></figure>'), 0)
})
test('a card whose picture Tistory could not fetch is still a card', async (t) => {
  const p = cardPage(t)
  const { press } = p.keyboard
  p.keyboard.press = async (key) => {
    await press(key)
    p.d.querySelector('iframe').contentDocument.querySelectorAll('.og-image')
      .forEach((x) => x.setAttribute('style', 'background-image: url();'))
  }
  const w = writer(p, site)
  const ticket = await w.stage({ ...draft, linkCards: [site + '/one'] })
  await w.save(ticket, await w.review(ticket))
  assert.equal(p.saves, 1)
})
test('a link card does not cost the manuscript its emphasis', async (t) => {
  const p = cardPage(t)
  const w = writer(p, site)
  const lead = '<strong class="lead">한마디</strong>'
  const ticket = await w.stage({ ...draft, html: '<p>' + lead + '</p>', linkCards: [site + '/one'] })
  assert.ok(p.html.includes(lead), p.html)
  assert.match(p.html, /data-ke-type="opengraph"/)
  await w.save(ticket, await w.review(ticket))
  assert.equal(p.saves, 1)
})
test('a failed table readback stops before the second save', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  b.posts.push({ id: '42', title: '봄', html: '<table><tr><td>1</td></tr></table>',
    category: '식물', tags: [], visibility: '공개', date: '2022-02-10 09:00' })
  const input = { do: 'edit', site, id: 42, thumbnail: 'cover.webp',
    tables: { index: 1, table: { caption: '새 표', headers: ['수량'], rows: [[2]] } } }
  await writeFile(join(b.dir, input.thumbnail), 'image')
  await writeFile(b.file, JSON.stringify(input))
  const plan = await job(b.file)
  assert.equal(plan.steps.length, 2)
  b.keep = (html) => html.replace('<td>2', '<td>3')
  await writeFile(b.file, JSON.stringify({ ...input, confirm: plan.confirm }))
  const stopped = await job(b.file)
  assert.equal(stopped.code, 'EDIT_SPLIT_STOPPED', JSON.stringify(stopped))
  assert.equal(stopped.backup, plan.backup)
  assert.equal(b.presses, 1)
  assert.equal(b.posts[0].panel.thumbnail, 'first/photo')
})
test('words change in text only and must point at one place', () => {
  const html =
    '<li><a href="#a" title="봄">봄</a></li><h3 id="a">봄</h3><p>가&nbsp;나 &lt;다&gt; · <b>라</b></p>[##_Image|봄|{"alt":"봄"}_##]<script>var 봄</script><!-- 봄 -->'
  const all = rewrite(html, [{ from: '봄', to: '여름 & <가을>', all: true }])
  assert.equal(all.changes.length, 2)
  assert.equal(all.html, html.replaceAll('>봄<', '>여름 &amp; &lt;가을&gt;<'))
  // A space also finds the non-breaking one the editor stores. Other text keeps its spelling.
  const one = rewrite(html, [{ from: '가 나 <다>', to: '마' }])
  assert.equal(one.html, html.replace('가&nbsp;나 &lt;다&gt;', '마'))
  for (const change of [
    { from: '봄', to: '여름' },
    { from: '없는 말', to: '가' },
    { from: '· 라', to: '가' },
    { from: '라', to: '라' },
    { from: ' ', to: '가' },
    { from: '라', to: '[##_Image|x|_##]' },
    { from: 'var', to: '가' },
  ])
    assert.throws(() => rewrite(html, [change]), undefined, JSON.stringify(change))
  assert.throws(() => rewrite(html, []))
  // Everything around the words keeps its bytes, however oddly it is written.
  const odd = '<p title="a > old">keep &NotEqualTilde; &middot; &amp;amp; old&nbsp;end</p>'
  const [change] = rewrite(odd, [{ from: 'old end', to: 'new' }]).changes
  assert.equal(
    rewrite(odd, [{ from: 'old end', to: 'new' }]).html,
    odd.replace('old&nbsp;end', 'new'),
  )
  assert.match(change.after, /&amp; new$/)
  const twice = rewrite('<p>가 나 가</p><b>가</b>', [{ from: '가', to: '다라', all: true }])
  assert.equal(twice.html, '<p>다라 나 다라</p><b>다라</b>')
  assert.deepEqual(
    twice.changes.map((x) => x.before),
    ['가 나 가', '가 나 가', '가'],
  )
  assert.deepEqual(fragile('<p>a</p><STYLE>x</STYLE>[##_ImageSlide|a|_##][##_Image|a|_##]'), [
    '<style>',
    'ImageSlide',
  ])
})

test('a paragraph that loses all its words goes with them', () => {
  const cut = (html, from, more) => rewrite(html, [{ from, to: '', ...more }])
  const intro = '<p class="x" data-ke-size="size16">인사 한 줄.</p>\n<div>\n<p>본문</p>\n</div>'
  const gone = cut(intro, '인사 한 줄.')
  assert.equal(gone.html, '<div>\n<p>본문</p>\n</div>')
  assert.deepEqual(gone.changes, [
    { before: '인사 한 줄.', after: '', note: '비게 된 문단도 함께 지웁니다' },
  ])
  // Words left anywhere in the paragraph keep it, and so does a photo.
  for (const [html, left] of [
    ['<p>하나 둘</p>', '<p> 둘</p>'],
    ['<p>하나<br>둘</p>', '<p><br>둘</p>'],
    ['<p>둘<br />하나</p>', '<p>둘<br /></p>'],
    ['<p>하나[##_Image|a|_##]</p>', '<p>[##_Image|a|_##]</p>'],
    ['<p>둘 <b>하나</b></p>', '<p>둘 </p>'],
  ]) {
    const { html: found, changes } = cut(html, '하나')
    assert.equal(found, left)
    assert.equal(changes[0].note, undefined)
  }
  for (const html of ['<p><b><span class="x">하나</span></b>&nbsp;</p>', '<p>하나<br></p>', '<h3>하나</h3>'])
    assert.equal(cut('<p>앞</p>\n' + html + '\n<p>뒤</p>', '하나').html, '<p>앞</p>\n<p>뒤</p>')
  const both = rewrite('<p>하나<br>둘</p><p>뒤</p>', [{ from: '하나', to: '' }, { from: '둘', to: '' }])
  assert.equal(both.html, '<p>뒤</p>')
  assert.equal(cut('<p>하나</p><p>하나</p><p>뒤</p>', '하나', { all: true }).html, '<p>뒤</p>')
  // A link target, a list row and a cell hold the page together. So does the last paragraph.
  for (const html of [
    '<h3 id="a">하나</h3><p>뒤</p>',
    '<ul><li>하나</li><li>둘</li></ul>',
    '<table><tr><td>하나</td><td>둘</td></tr></table>',
    '<blockquote><p>하나</p></blockquote><p>뒤</p>',
    '<p>하나</p>',
  ])
    assert.throws(() => cut(html, '하나'), /직접 지우세요|모두 지워집니다/, html)
})
test('a whole paragraph is deleted and confirmed in one edit', async (t) => {
  const b = await liveBlog(t, { edit: true })
  const { job } = require(root + 'job.mjs')
  const rest = '<div class="intro">\n<p>본문은 <b>그대로</b> 둔다.</p>\n</div>'
  const live = {
    id: '42', title: '물 주기', html: '<p class="scope">인사 한 줄.</p>\n' + rest,
    category: '식물', tags: ['화분'], visibility: '공개', date: '2021-03-20 23:41',
  }
  b.posts.push(live)
  const edit = async (more) => {
    const input = { do: 'edit', site, id: 42, replace: [{ from: '인사 한 줄.', to: '' }], ...more }
    await writeFile(b.file, JSON.stringify(input))
    return job(b.file)
  }
  const plan = await edit()
  assert.match(plan.changes[0].note, /문단도 함께/)
  const done = await edit({ confirm: plan.confirm })
  assert.equal(done.ok, true, JSON.stringify(done))
  assert.deepEqual([live.html, b.presses], [rest, 1])
})

const { addCategory, timing } = require(root + 'category.mjs')
// The fake page answers at once, so the pauses a real page needs are left out.
timing.pace = 0
// A category page drawn from an invented list. Rows typed in stay on the page until saved.
function categoryPage(t, { misplace, tamper, lost, blind } = {}) {
  const cat = (name, topic = '', children = []) => ({ name, topic, children })
  let saved = [cat('식물', '취미', [cat('물 주기', '취미'), cat('흙', '취미')]), cat('여행', '', [cat('바다')]), cat('메모')]
  let list, form, modal
  const dom = new JSDOM('<div id="mArticle"></div>', { url: site + '/manage/category', runScripts: 'outside-only' })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent } })
  const topics = ['주제 없음', '취미', '이벤트']
  const row = (c, top) =>
    `<div class="item_order"><div class="basic_item"><div class="wrap_name"><span class="txt_name">${c.name}</span></div><span class="txt_cate">${c.topic}</span><div class="info_btn">${top ? '<a class="btn_post">추가</a>' : ''}<a class="btn_post">이동</a></div></div></div>`
  const formHtml = () =>
    `<div class="bundle_item"><div class="item_order item_edit"><input class="tf_blog" value="${form.name ?? ''}"><div class="opt_blog"><button class="btn_opt">${form.topic ?? '주제 없음'}</button><div class="layer_opt"><ul class="list_opt">${topics.map((x) => `<li><label class="lab_btn">${x}<input value="${x}"></label></li>`).join('')}</ul></div></div><button type="submit">확인</button></div></div>`
  function draw() {
    let html = '<div class="list_order"><div class="item_order"><div class="basic_item"><div class="wrap_all"></div></div></div>'
    for (const top of list)
      html += `<div class="bundle_item">${row(top, true)}<div class="list_sub">${top.children.map((c) => row(c)).join('')}${form?.parent === top.name ? formHtml() : ''}</div></div>`
    html += (form && form.parent === null ? formHtml() : '') + '</div><div class="wrap_add"><label class="lab_add">카테고리 추가</label></div>'
    html += `<div class="set_btn"><button class="btn_save"${JSON.stringify(list) === JSON.stringify(saved) ? ' disabled' : ''}>변경사항 저장</button></div>`
    if (modal) {
      const upper = list.find((x) => x.name === modal.upper)
      const choices = (cats) => cats.map((c) => `<label class="lab_set"><input value="${c.name}">${c.name}</label>`).join('')
      html += `<div class="blog_layer"><div class="opt_category"><button class="btn_opt">${modal.upper ?? ''}</button>${choices(list.filter((x) => x.name !== modal.name))}</div><div class="opt_category"><button class="btn_opt"${upper ? '' : ' disabled'}></button>${choices(upper?.children ?? [])}</div><div class="radio_cate"><label><input type="radio"${modal.upper ? '' : ' disabled'}>선택한 카테고리 위로 옮깁니다</label></div><button type="submit">확인</button></div>`
    }
    d.querySelector('#mArticle').innerHTML = html
  }
  const p = {
    saves: 0,
    saved: () => saved,
    url: async () => w.location.href,
    goto: async (url) => {
      assert.equal(url, site + '/manage/category')
      if (blind && p.saves) throw Error('no page')
      ;[list, form, modal] = [structuredClone(saved), null, null]
      draw()
    },
    info: async () => ({}),
    evaluate: async (fn, arg) => w.eval('(' + fn.toString() + ')')(arg),
    waitForFunction: async (fn, arg) => {
      for (let n = 0; n < 12; n++) {
        if (await p.evaluate(fn, arg)) return true
        await new Promise((r) => setTimeout(r, 20))
      }
      assert.fail('unmet wait: ' + fn)
    },
    hover: async () => {},
    fill: async (s, value) => {
      form.name = value
      draw()
    },
    click: async (s) => {
      const el = d.querySelector(s)
      assert.ok(el, 'missing ' + s)
      const name = el.closest('.basic_item')?.querySelector('.txt_name')?.textContent
      if (s === '[data-tc-cat=button]' && el.textContent === '추가') form = { parent: misplace ? '여행' : name }
      else if (s === '[data-tc-cat=button]' && el.textContent === '이동') modal = { name }
      else if (s === '.wrap_add .lab_add') form = { parent: null }
      else if (s === '[data-tc-topic=leaf]') form.topic = el.querySelector('input').value
      else if (s === '.list_order .item_edit button[type=submit]') {
        const made = cat(form.name, form.topic === '주제 없음' ? '' : (form.topic ?? ''))
        ;(form.parent === null ? list : list.find((x) => x.name === form.parent).children).push(made)
        form = null
      } else if (s === '[data-tc-move=pick]') {
        const box = [...d.querySelectorAll('.blog_layer .opt_category')].indexOf(el.closest('.opt_category'))
        modal[box ? 'lower' : 'upper'] = el.querySelector('input').value
      } else if (s === '.blog_layer button[type=submit]') {
        const moving = list.find((x) => x.name === modal.name)
        list.splice(list.indexOf(moving), 1)
        const into = modal.lower ? list.find((x) => x.name === modal.upper).children : list
        into.splice(into.findIndex((x) => x.name === (modal.lower ?? modal.upper)), 0, moving)
        modal = null
      } else if (s === '.set_btn .btn_save') {
        p.saves++
        saved = structuredClone(list)
        if (tamper) tamper(saved)
        if (lost) throw Error('no answer')
      } else assert.ok(['.item_edit .opt_blog > .btn_opt', '[data-tc-move=open]', '[data-tc-move=above]'].includes(s), 'unexpected click ' + s)
      draw()
      return {}
    },
  }
  return p
}
test('a category is added where it was asked, and the page is looked at again', async (t) => {
  for (const [request, parent, at] of [
    [{ name: '식물/분갈이', position: 'first', topic: '이벤트' }, '식물', 0],
    [{ name: '식물/분갈이' }, '식물', 2],
    [{ name: '분갈이', position: 'first' }, null, 0],
    [{ name: '분갈이' }, null, 3],
  ]) {
    const p = categoryPage(t)
    assert.equal((await addCategory(p, site, request)).created, true, JSON.stringify(request))
    const where = parent ? p.saved().find((x) => x.name === parent).children : p.saved()
    assert.equal(where[at].name, '분갈이', JSON.stringify(request))
    assert.equal(p.saves, 1)
  }
  const p = categoryPage(t)
  assert.equal((await addCategory(p, site, { name: '식물/흙' })).created, false)
  await assert.rejects(addCategory(p, site, { name: '없음/가' }), /추가하지 않았습니다/)
  assert.equal(p.saves, 0)
})
test('a page that differs before or after the save is reported, and never saved twice', async (t) => {
  const wrong = categoryPage(t, { misplace: true })
  await assert.rejects(addCategory(wrong, site, { name: '식물/분갈이' }), /저장하지 않았습니다/)
  assert.equal(wrong.saves, 0)
  // A changed page after saving, a lost answer and a page that cannot be opened again all leave
  // the result to be checked by hand.
  for (const options of [{ tamper: (cats) => (cats[2].name = '메모장') }, { lost: true }, { blind: true }]) {
    const p = categoryPage(t, options)
    await assert.rejects(addCategory(p, site, { name: '식물/분갈이' }), (e) => e.code === 'CATEGORY_DIFFERENT')
    assert.equal(p.saves, 1)
  }
})
test('a move between two categories of the same name is left to the user', async (t) => {
  const { pickCategory } = require(root + 'common.mjs')
  const dom = new JSDOM('<div id="category-btn"><span class="mce-txt">물 주기</span></div>', { runScripts: 'outside-only' })
  const w = dom.window,
    d = w.document
  t.after(() => w.close())
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent } })
  const label = d.querySelector('.mce-txt')
  const p = {
    evaluate: async (fn, arg) => w.eval('(' + fn.toString() + ')')(arg),
    click: async (s) => {
      if (s === '#category-btn' && !d.querySelector('[role=option]'))
        for (const [i, text] of ['식물', '- 물 주기', '여행', '- 물 주기', '- 바다'].entries()) {
          const x = d.body.appendChild(d.createElement('div'))
          x.setAttribute('role', 'option')
          x.id = 'category-item-' + i
          x.textContent = text
        }
      else if (s.startsWith('#category-item-')) label.textContent = d.querySelector(s).textContent.replace('- ', '')
      return {}
    },
  }
  await assert.rejects(pickCategory(p, '여행/물 주기'), /직접 바꿔/)
  assert.equal(await pickCategory(p, '여행/바다'), '바다')
  assert.equal(await pickCategory(p, '여행/물 주기'), '물 주기')
})
