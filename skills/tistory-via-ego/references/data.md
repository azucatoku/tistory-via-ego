# 글 보관과 검색

모아 둔 글을 SQLite 파일에 넣고 찾는다. `job.json`에 아래 내용을 쓰고 [SKILL.md](../SKILL.md)의 명령으로 실행한다.

| 하고 싶은 일 | job.json |
|---|---|
| 넣기 | `{"do": "import", "db": "blog.db", "files": ["posts.jsonl"]}` |
| 찾기 | `{"do": "find", "db": "blog.db", "query": "분갈이", "since": "2025-03-01"}` |
| 문체 통계 | `{"do": "profile", "db": "blog.db", "site": "https://blog.example.invalid", "source": "public", "limit": 10}` |
| 꺼내기 | `{"do": "export", "db": "blog.db", "output": "archive.jsonl"}` |

[조회](ego.md)의 `collect`가 만든 파일을 그대로 넣으면 된다. 직접 만들 때는 한 줄에 글 하나씩 쓴다. `tags`, `category`, `published`, `modified`는 없어도 된다.

```json
{"kind":"post","site":"https://blog.example.invalid","id":"42","source":"public","url":"https://blog.example.invalid/42","captured":"2026-01-01T12:00:00Z","title":"첫 글","html":"<p>본문입니다.</p>","tags":["기록"]}
```

| 조건 | 뜻 |
|---|---|
| `query` | 제목과 본문에 들어 있는 말 |
| `tag`, `category`, `id`, `site`, `source` | 값이 같은 글 |
| `since`, `before` | 한국 날짜 2026-01-31 형식. since는 그날부터, before는 그 전날까지. 게시 시각이 없으면 수집 시각으로 센다. 시간대가 없는 게시 시각은 한국 시각으로 본다. |
| `limit`, `history` | 개수 제한, `true`면 예전 버전까지 포함 |

- `find`는 최신 글 20편까지 보여주고 전체 개수는 `total`에 있다. 같은 글도 public, rendered, editor는 따로 센다.
- `profile`은 문장 길이, 종결형 빈도, 자주 쓰는 서식을 낸다. 실제 문장까지 보려면 `"samples": true`. 결과에 글의 특징이 남으므로 공개하지 않는다.
- `export`는 새 `.jsonl`, `.json`, `.csv` 파일에 쓴다. 다시 넣을 파일은 `.jsonl`로 만든다. `"kind": "posts"`나 `"comments"`를 넣으면 모아 둔 목록을 꺼낸다. 이때 조건은 `site`만 쓸 수 있다.
- 더 복잡한 조회는 SQL로 한다. `posts`는 최신 글, `versions`는 이력이고 `blocks`, `media`, `links`, `styles`, `tags`와 `v`로 잇는다. 사진 설명은 `media.data`의 `alt`에 있다. null은 누락, 빈 문자열은 장식용이다. 묶음 사진은 `alts`에 순서대로 들어 있다.
