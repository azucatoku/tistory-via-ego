// Everything that works on files alone. All data is invented.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const root = '../skills/tistory-via-ego/scripts/'
const { read, decode } = require(root + 'html.mjs')
const { parse } = require(root + 'archive.mjs')
const { checkArticle, checkSkin } = require(root + 'frontend.mjs')
const { comparePages, inspect, lighthouse } = require(root + 'seo.mjs')
const { job } = require(root + 'job.mjs')

const SITE = 'https://blog.example.invalid'
const codes = (r) => new Set(r.issues.map((x) => x.code))
const has = (found, ...wanted) => {
  for (const x of wanted) assert.ok([...found].includes(x), x + ' in ' + [...found])
}

// Run a job file in its own folder and give back what it printed.
async function desk(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tc-off-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return {
    dir,
    write: (name, text) => writeFile(join(dir, name), text),
    run: async (input) => {
      await writeFile(join(dir, 'job.json'), JSON.stringify(input))
      const { log } = console
      const lines = []
      console.log = (s) => lines.push(s)
      try {
        await job(join(dir, 'job.json'))
      } finally {
        console.log = log
      }
      assert.equal(lines.length, 1)
      return JSON.parse(lines[0])
    },
  }
}

test('the reader keeps repeated attributes, raw scripts and line numbers', () => {
  const seen = []
  const last = read(
    '<p a=1 A="2" b>x &middot; y &amp;lt; 1 < 2</p>\n<!-- <i> --><br/><script>a<b "&amp;"</script>\n<img alt=\'\' src=/a?x=1><p',
    {
      start: (tag, attributes, line) => seen.push([tag, attributes, line]),
      end: (tag, line) => seen.push(['/' + tag, line]),
      text: (value, line, raw) => value.trim() && seen.push([value, line, raw]),
    },
  )
  assert.equal(last, 3)
  assert.deepEqual(seen, [
    ['p', [['a', '1'], ['a', '2'], ['b', null]], 1],
    ['x · y &lt; 1 < 2', 1, false],
    ['/p', 1],
    ['br', [], 2],
    ['/br', 2],
    ['script', [], 2],
    ['a<b "&amp;"', 2, true],
    ['/script', 2],
    ['img', [['alt', ''], ['src', '/a?x=1']], 3],
    ['<p', 3, false],
  ])
  assert.equal(decode('&#44032;&#xAC01;&hellip;&copy2026 &unknown; &#0;'), '가각…©2026 &unknown; �')
})

const POST = {
  kind: 'post',
  site: SITE,
  id: '42',
  source: 'public',
  captured: '2026-01-01T00:00:00Z',
  url: SITE + '/42',
  title: '가상의 화분 기록',
  tags: ['기록'],
  html: '<p data-ke-size="size16">아침에 흙을 살펴보니 어제보다 색이 조금 더 옅어졌습니다.</p><img src="/leaf.png">',
}
async function shelf(t) {
  const d = await desk(t)
  d.add = async (...posts) => {
    await d.write('run.jsonl', posts.map((p) => JSON.stringify(p) + '\n').join(''))
    return d.run({ do: 'import', db: 'blog.db', files: ['run.jsonl'] })
  }
  d.find = async (filters) => (await d.run({ do: 'find', db: 'blog.db', ...filters })).posts
  return d
}
test('importing twice adds nothing and an export can be imported again', async (t) => {
  const d = await shelf(t)
  const later = { ...POST, captured: '2026-01-02T00:00:00Z', html: '<p>둘째 날입니다.</p>' }
  assert.equal((await d.add(POST, later)).imported[0].added, 2)
  assert.equal((await d.add(POST, later)).imported[0].added, 0)
  assert.equal((await d.find({ query: '둘째' })).length, 1)
  assert.equal((await d.find({ query: '아침에' })).length, 0)
  assert.equal((await d.find({ query: '아침에', history: true })).length, 1)
  const out = { do: 'export', db: 'blog.db', output: 'archive.jsonl', history: true }
  assert.equal((await d.run(out)).count, 2)
  const saved = (await readFile(join(d.dir, 'archive.jsonl'), 'utf8')).trim().split('\n')
  const first = JSON.parse(saved.at(-1))
  assert.equal(first.html, POST.html)
  assert.equal(first.media[0].url, '/leaf.png')
  const copy = await d.run({ do: 'import', db: 'copy.db', files: ['archive.jsonl'] })
  assert.equal(copy.imported[0].added, 2)
  // An existing export may hold work of its own.
  assert.match((await d.run(out)).message, /이미 있는 파일/)
  await d.run({ ...out, output: 'a.csv' })
  assert.match(await readFile(join(d.dir, 'a.csv'), 'utf8'), /^﻿v,site,id,source/)
})
test('sources stay apart and a profile shows sentences only when asked', async (t) => {
  const d = await shelf(t)
  await d.add(...['public', 'rendered', 'editor'].map((source) => ({ ...POST, source })))
  assert.equal((await d.find({ tag: '기록' })).length, 3)
  const ask = { do: 'profile', db: 'blog.db', site: SITE, source: 'public' }
  const plain = await d.run(ask)
  assert.deepEqual([plain.samples, plain.used.length], [[], 1])
  assert.ok(!JSON.stringify(plain).includes('아침에'))
  assert.ok(JSON.stringify(await d.run({ ...ask, samples: true })).includes('아침에'))
})
test('dates are Korean days whichever clock was recorded', async (t) => {
  const d = await shelf(t)
  // 23:59 and 00:00 on either side of January 2nd, once per kind of timestamp.
  const rows = {
    1: { published: '2026-01-01T23:59:00+09:00' },
    2: { published: '2026-01-02T00:00:00+09:00' },
    3: { captured: '2026-01-01T14:59:00Z' },
    4: { captured: '2026-01-01T15:00:00Z' },
    5: { published: '2026-01-01T23:59:00' },
    6: { published: '2026-01-02' },
  }
  await d.add(...Object.entries(rows).map(([id, row]) => ({ ...POST, id, ...row })))
  const ids = async (f) => (await d.find(f)).map((x) => x.id).sort()
  assert.deepEqual(await ids({ since: '2026-01-02' }), ['2', '4', '6'])
  assert.deepEqual(await ids({ before: '2026-01-02' }), ['1', '3', '5'])
  const newest = (await d.find({})).slice(0, 3).map((x) => x.id)
  assert.deepEqual(newest.sort(), ['2', '4', '6'])
  const two = await d.run({ do: 'find', db: 'blog.db', limit: 2 })
  assert.deepEqual([two.total, two.posts.length], [6, 2])
})
test('mistakes are named and change nothing', async (t) => {
  const d = await shelf(t)
  assert.match((await d.run({ do: 'find', db: 'missing.db' })).message, /DB 파일이 없습니다/)
  assert.match((await d.add(POST, { ...POST, source: 'other' })).message, /2번째 줄/)
  assert.deepEqual(await d.find({}), [])
  assert.equal((await d.run({ do: 'import', db: 'new.db', files: ['no.jsonl'] })).ok, false)
  assert.ok(!(await readdir(d.dir)).includes('new.db'))
  for (const [input, reason] of [
    [{ do: 'find', db: 'blog.db', since: '2026-1' }, /2026-01-31처럼/],
    [{ do: 'find', db: 'blog.db', sinse: '2026-01-01' }, /모르는 항목: sinse/],
    [{ do: 'find' }, /빠진 항목: db/],
    [{ do: 'publish' }, /모르는 작업: publish/],
    [{ do: 'collect', site: SITE }, /ids와 file/],
  ]) {
    const r = await d.run(input)
    assert.equal(r.ok, false)
    assert.match(r.message, reason)
  }
})
test('attachment descriptions are read only when they are explicit', () => {
  const html =
    '[##_Image|key|CDM|1.3|{"alt":"사진"}_##][##_ImageGrid|a,b|CDM|1.3|[{"alt":""},{"alt":"다음"}]_##][##_Image|alt-unknown_##]'
  const { media } = parse({ html, url: SITE })
  assert.equal(media[0].alt, '사진')
  assert.deepEqual(media[1].alts, ['', '다음'])
  assert.equal(media[2].alt, null)
  assert.equal(media.map((x) => x.token).join(''), html)
})

const SKIN =
  '<!doctype html><html lang="ko"><head><title>[##_page_title_##]</title><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="./style.css"></head><body><s_t3><s_permalink_article_rep><s_article_rep>[##_article_rep_desc_##]</s_article_rep></s_permalink_article_rep></s_t3></body></html>'
test('a skin keeps its groups, tokens and one article body', () => {
  assert.equal(checkSkin(SKIN, { base: SKIN }).passed, true)
  for (const text of [
    '<s_t3>',
    '[##_article_rep_desc_##]',
    '[##_page_title_##]',
    '</s_permalink_article_rep>',
  ])
    assert.equal(checkSkin(SKIN.replace(text, ''), { base: SKIN }).passed, false, text)
  const moved = SKIN.replace('[##_article_rep_desc_##]', '').replace(
    '</s_article_rep>',
    '[##_article_rep_desc_##]</s_article_rep>',
  )
  assert.equal(checkSkin(moved, { base: SKIN }).passed, true)
  const outside = SKIN.replace('[##_article_rep_desc_##]</s_article_rep>', '</s_article_rep>[##_article_rep_desc_##]')
  has(codes(checkSkin(outside, { base: SKIN })), 'skin_markers_changed')
  // A condition inside a tag and a second body for pages are both ordinary.
  const rich = SKIN.replace(
    '<body>',
    '<body><span<s_if_var_tone> style="color:[##_var_tone_##]"</s_if_var_tone>>X</span>',
  ).replace('<s_article_rep>', '<s_page_rep>[##_article_rep_desc_##]</s_page_rep><s_article_rep>')
  const r = checkSkin(rich)
  assert.deepEqual([r.passed, r.body_slots], [true, 2])
})
test('a skin check reads files and leaves the folder as it was', async (t) => {
  const d = await desk(t)
  await d.write('skin.html', SKIN)
  await d.write('style.css', '.page { width:780px; outline:none }')
  const r = await d.run({ do: 'skin', file: 'skin.html', css: 'style.css' })
  assert.deepEqual([r.ok, r.passed, r.templateSignals.mode], [true, true, 'template'])
  assert.deepEqual([...codes(r)].sort(), ['check_focus', 'fixed_width'])
  assert.deepEqual((await readdir(d.dir)).sort(), ['job.json', 'skin.html', 'style.css'])
  assert.equal(await readFile(join(d.dir, 'skin.html'), 'utf8'), SKIN)
})
test('a post body is checked for structure, names and active markup', () => {
  const r = checkArticle(
    '<h2>A</h2>\n<h4 id="b">B</h4><img src="/a"><a href="#a">A</a><p id="b">C</p><table><tr><td>1</td></tr></table><p onclick="x()">x</p>',
  )
  assert.equal(r.passed, false)
  has(codes(r), 'missing_alt', 'duplicate_id', 'broken_anchor', 'active_attribute')
  has(codes(r), 'heading_jump', 'table_headers', 'table_caption')
  assert.equal(r.issues.find((x) => x.code === 'heading_jump').line, 2)
  const named = '<img src="/a" alt=""><a href="#%EA%B0%80">이동</a><h2 id="가">가</h2>'
  assert.equal(checkArticle(named).passed, true)
})
test('a video player needs its own figure', () => {
  const player = '<iframe src="https://www.youtube.com/embed/abcdefghijk" width="560"></iframe>'
  const wrap = (s) => '<figure data-ke-type="video">' + s + '</figure>'
  for (const html of [wrap(player), wrap('<figcaption>제목</figcaption><br>' + player)])
    assert.ok(!codes(checkArticle(html)).has('not_article_markup'))
  for (const html of [
    player,
    wrap(player.replace('youtube.com', 'youtube.com.evil.invalid')),
    wrap(player.replace('width', 'allow="camera" width')),
    wrap('<p>' + player + '</p>'),
  ])
    has(codes(checkArticle(html)), 'not_article_markup')
})

const HEAD = `<!doctype html><html><head><title>글</title><meta name="description" content="설명"><meta name="viewport" content="width=device-width"><link rel="canonical" href="${SITE}/42"><meta property="og:url" content="${SITE}/42"></head>`
const BODY =
  '<div class="contents_style"><h1>글</h1><p>차이를 탐지하기 위한 예시 본문입니다.</p></div>'
test('a separate mobile address alone is no problem', () => {
  const pc = inspect(HEAD + BODY, { url: SITE + '/42' })
  const mobile = inspect(HEAD + BODY.replace('contents_style', 'blogview_content'), {
    url: SITE + '/m/42',
  })
  assert.deepEqual(mobile.report().review, pc.report().review)
  const pair = comparePages(pc, mobile)
  assert.deepEqual([pair.same_canonical, pair.text_overlap, pair.same_title], [true, 1, true])
  assert.equal(mobile.report().canonical_self, false)
})
test('conflicting signals and structured data are reported', () => {
  const extra =
    '<meta name="description" content="추가"><script type="application/ld+json">{bad}</script></head>'
  const other = inspect(HEAD.replace('</head>', extra).replaceAll('/42', '/43') + BODY, {
    url: SITE + '/m/42',
    header: 'noindex',
  })
  has(other.report().review, 'duplicate_description', 'check_noindex_intent', 'invalid_json_ld')
  const pair = comparePages(inspect(HEAD + BODY), other)
  assert.deepEqual([pair.same_canonical, pair.same_noindex_signal], [false, false])
  const schema = JSON.stringify({
    '@graph': [{ '@type': ['BlogPosting'], headline: '글', datePublished: '2026-01-01' }],
  })
  const page = inspect(HEAD + '<script type="application/ld+json">' + schema + '</script>' + BODY)
  assert.equal(page.report({ article: true }).article_entities, 1)
})
const CALL = '(adsbygoogle = window.adsbygoogle || []).push({});'
test('ads are counted without naming the publisher or judging approval', () => {
  const pub = 'pub-' + '1'.repeat(16)
  const loader = `<script async src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-${pub}"></script>`
  const page = inspect(
    HEAD + loader.repeat(2) + `<ins class="adsbygoogle" data-ad-client="ca-${pub}"></ins>`,
  )
  const r = page.report({ ads: `google.com, ${pub}, DIRECT # demo` })
  assert.deepEqual([r.ads.listed_in_supplied_file, r.ads.identical_repeats], [1, 1])
  assert.equal(page.report().ads.listed_in_supplied_file, null)
  assert.equal(r.ads.account_status, 'not_checked')
  assert.ok(!JSON.stringify(r).includes(pub))
})
test('broken ad code is told apart from samples and revenue slots', () => {
  const html = SKIN.replace(
    '[##_article_rep_desc_##]',
    '[##_article_rep_desc_##]\n' + CALL + '\n</script>',
  ).replace(
    '<s_t3>',
    '<s_t3>[##_revenue_list_upper_##]<script src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js" async></script>[##_revenue_list_lower_##]',
  )
  const r = inspect(html).report({ template: true })
  has(r.review, 'ad_code_outside_script', 'orphan_script_close', 'review_standalone_loader')
  assert.deepEqual(r.ads.preserve_revenue_placeholders, ['lower', 'upper'])
  const outside = (s) => inspect(s).report().ads.code_outside_script
  const sample = '<pre><code><span class="k">var</span> ' + CALL + '</code></pre>'
  assert.deepEqual(outside(sample), [])
  assert.deepEqual(outside('<script>' + CALL + '</script>'), [])
  assert.deepEqual(outside(sample + '\n' + CALL), [2])
})
test('a Lighthouse report keeps missing figures missing', () => {
  const r = lighthouse({
    requestedUrl: SITE + '/42',
    finalDisplayedUrl: SITE + '/m/42',
    audits: {
      'errors-in-console': {
        details: { items: [{ description: 'TagError: No slot size for availableWidth=0' }] },
      },
    },
  })
  assert.deepEqual([r.ad_zero_width_errors, r.redirected, r.mobile_path], [1, true, true])
  assert.equal(r.metrics['largest-contentful-paint'], null)
  assert.throws(() => lighthouse({ runtimeError: { code: 'error' } }))
})

const { findCategory } = require(root + 'common.mjs')
const { parseCategory, placeOf } = require(root + 'category.mjs')
test('a category is named alone or as parent and child', () => {
  const menu = ['카테고리 없음', '식물', '- 식물 (비공개)', '- 물 주기', '여행', '- 바다', '- 물 주기']
  const options = menu.map((text, i) => ({ id: 'category-item-' + i, text }))
  const ids = (name) => findCategory(options, name).found.map((x) => x.id)
  assert.deepEqual(ids('식물'), ['category-item-1'])
  assert.deepEqual(ids('식물/식물'), ['category-item-2'])
  assert.deepEqual(ids('여행/바다'), ['category-item-5'])
  assert.deepEqual(ids('여행/물 주기'), ['category-item-6'])
  assert.equal(ids('물 주기').length, 2)
  assert.deepEqual(ids('없음/물 주기'), [])
})
test('a new category is checked and placed among the rows the page shows', () => {
  assert.deepEqual(parseCategory({ name: '식물/분갈이' }), { name: '식물/분갈이', parent: '식물', leaf: '분갈이', position: 'last', topic: '주제 없음' })
  for (const bad of [{}, { name: '가/나/다' }, { name: '가/ 나' }, { name: '가'.repeat(41) }, { name: '가', position: 'middle' }])
    assert.throws(() => parseCategory(bad), undefined, JSON.stringify(bad))
  const row = (parent, name, topic = '') => ({ parent, name, topic })
  const rows = [row(null, '식물'), row('식물', '물 주기'), row('식물', '흙'), row(null, '메모')]
  const names = (want) => placeOf(rows, parseCategory(want)).rows.map((x) => x.name)
  assert.deepEqual(names({ name: '식물/분갈이' }), ['식물', '물 주기', '흙', '분갈이', '메모'])
  assert.deepEqual(names({ name: '식물/분갈이', position: 'first' }), ['식물', '분갈이', '물 주기', '흙', '메모'])
  assert.deepEqual(names({ name: '기록' }), ['식물', '물 주기', '흙', '메모', '기록'])
  assert.deepEqual(names({ name: '기록', position: 'first' }), ['기록', '식물', '물 주기', '흙', '메모'])
  assert.equal(placeOf(rows, parseCategory({ name: '식물/흙' })).exists, true)
  assert.equal(placeOf(rows, parseCategory({ name: '메모/흙' })).exists, false)
  assert.throws(() => placeOf(rows, parseCategory({ name: '없음/가' })), /상위 분류가 없습니다/)
})
