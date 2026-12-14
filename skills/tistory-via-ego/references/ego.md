# 블로그 읽기

아래 내용을 `job.json`으로 만들고 [SKILL.md](../SKILL.md)의 명령으로 실행한다. 탭은 스크립트가 열고 닫는다.

| 하고 싶은 일 | job.json |
|---|---|
| 임시저장함의 글 제목 | `{"do": "drafts", "site": "https://blog.example.invalid"}` |
| 글 목록 한 쪽 | `{"do": "posts", "site": "...", "page": 2}` |
| 제목으로 찾기 | `{"do": "posts", "site": "...", "query": "물 주기"}` |
| 공개 글 읽기 | `{"do": "collect", "site": "...", "ids": [42, 43], "file": "posts.jsonl"}` |

- `drafts` 결과의 `autosave`는 따로 남아 있는 자동저장의 시각이다. 건드리지 않았다.
- `posts`의 `next`가 true면 다음 쪽이 있다.
- `collect`는 한 번에 5편까지 파일에 덧붙인다. 한 줄이 글 하나이고 `title`, `category`, `tags`, `published`, `html`이 있다. 글 사이에 12초 이상 쉰다. `remaining`이 남으면 다시 실행한다. 이미 받은 글은 건너뛴다.
- 여러 편을 찾거나 비교하려면 [보관](data.md)의 DB에 넣는다. 문체를 정리할 때는 [원고 작성](compose.md)의 기준을 쓴다.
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
