# 개별 조작

[글쓰기](write.md)의 명령으로 안 되는 일에만 쓴다. `ego-browser skill` 안내서의 순서로 작업 공간을 열고 닫는다.

```js
const task = await taskSpace('티스토리 편집')
const root = 'file:///스킬폴더/scripts/'
const { writer } = await import(root + 'writer.mjs')
const site = 'https://blog.example.invalid'
const W = writer(await task.newPage(), site)
```

## 편집 순서

`open → stage → 개별 조작 → review → save → 새 탭에서 open({view:true}) → verify`를 **한 스크립트에서 끝낸다.** 나눠야 하면 `ticket`을 작업 폴더에 JSON으로 저장하고 `writer(page, site, ticket)`으로 잇는다. 잃어버린 ticket을 만들어 내지 않는다.

```js
await W.open()
const ticket = await W.stage(draft) // compose() 결과 또는 {title, category, tags, html, photos}
await W.attach(ticket.title, ['C:/자료.pdf'], { image: false })
const checked = await W.review(ticket) // 원고와 다르면 오류로 멈춘다
const expected = await W.save(ticket, checked) // 한 번만 된다
const V = writer(await task.newPage(), site)
await V.open({ view: true })
console.log(await V.verify(expected)) // ok가 true여야 한다
```

발행과 기존 글 수정은 여기서 직접 하지 않고 [발행과 수정](publish.md)의 명령을 쓴다.

`AUTOSAVE_PENDING`은 사용자가 동의하면 같은 탭에서 `W.open({ replaceAutosave: savedAt })`로 잇는다. `SAVE_UNCERTAIN`은 다시 저장하지 않고 초안 목록으로 확인한다. `W.drafts(제목)`은 초안을 편집기로 불러온다. 자동저장이 지워지므로 남은 글이 있으면 거부된다.

| 호출 | 동작 |
|---|---|
| `W.write(title, html, {before: 문자열})` | 한 곳에만 있는 문자열 앞에 넣는다. `after`, `replace`도 같다. 첨부 표기 안쪽은 고치지 않는다. |
| `W.attach(title, [절대경로], {image})` | 현재 커서에 올린다. 사진 위치가 중요하면 `stage`의 photos를 쓴다. |
| `W.picture(title, 0, {alt, caption, width, align, link, representative})` | 묶이지 않은 사진만 0부터 센다. 정렬은 alignLeft, alignCenter, alignRight. 출처는 `link`와 `alt`를 함께 쓴다. `representative`는 본문 사진 중 하나를 고를 때만 쓴다. 별도 파일은 [원고의 thumbnail](write.md)로 지정한다. |
| `W.alt(title, 0, 설명)` | 묶인 사진을 포함해 모든 사진을 0부터 센다. |
| `W.group(title, 1, 0)` | 두 번째 사진을 첫 번째 오른쪽에 묶는다. 묶은 뒤에는 번호가 달라진다. |
| `W.template(title, 서식명)` | 저장된 서식을 넣는다. 광고나 스크립트가 든 서식은 쓰지 않는다. |
| `W.mode(title, '기본모드')` | 기본모드, HTML, 마크다운. 바꿀 때마다 서식이 조금씩 달라진다. |
| `W.spellcheck(title)` | 맞춤법 검사를 시작한다. 제안은 화면에서 고른다. |
