# 블로그 읽기

명령 하나로 읽고 결과를 JSON으로 받는다. 탭은 스크립트가 열고 닫는다.

```sh
ego-browser nodejs -e "await (await import('file:///스킬폴더/scripts/job.mjs')).drafts('https://blog.example.invalid')"
```

| `.drafts(...)` 자리에 쓸 것 | 결과 |
|---|---|
| `.drafts('주소')` | 임시저장함의 글 제목. `autosave`는 따로 남아 있는 자동저장의 시각이며 건드리지 않는다. |
| `.posts('주소', {page: 2})` | 글 목록 한 쪽. `next`가 true면 다음 쪽이 있다. |
| `.posts('주소', {query: '물 주기'})` | 제목 검색. |
| `.collect('주소', [42, 43], 'C:/작업폴더/posts.jsonl')` | 공개 글을 한 번에 5편까지 파일에 덧붙인다. 한 줄이 글 하나이고 `title`, `tags`, `published`, `html`이 있다. |

- `collect`는 글 사이에 12초 이상 쉰다. `remaining`이 남으면 같은 명령을 다시 실행한다. 이미 받은 글은 건너뛴다. 여러 편을 찾거나 비교하려면 [보관](data.md)의 DB에 넣는다. 문체를 정리할 때는 [원고 작성](compose.md)의 기준을 쓴다.
- 요청받은 글만 읽는다. 전체 수집은 사용자가 요청했을 때만 한다. 접근 제한이나 로그인 안내가 나오면 멈춘다.

## 그 밖의 조회

분류, 서식, 댓글, 통계, 편집용 HTML은 `ego-browser skill` 안내서대로 작업 공간을 열고 아래 함수를 쓴다. 이 함수들은 탭을 이동시킨다.

```js
const R = await import('file:///스킬폴더/scripts/reader.mjs')
const p = await task.newPage()
console.log(await R.list(p, site, 'categories')) // templates, comments, statistics, referrers
console.log(await R.post(p, site, 42, 'editor')) // 편집용 HTML. 저장하지 않는다
console.log(await R.post(p, site, 42, 'rendered'), await R.links(p, site)) // 화면 본문, 목차와 링크 점검
```
