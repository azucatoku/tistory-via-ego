# 글 보관과 검색

모아 둔 글을 SQLite에 넣고 찾는다. Python 3.11 이상과 FTS5 trigram을 지원하는 SQLite가 필요하다. 보통 Python에 들어 있다.

```sh
python -B 스킬폴더/scripts/store.py blog.db import articles.jsonl
python -B 스킬폴더/scripts/store.py blog.db find --query 분갈이 --since 2025-03-01 --before 2025-06-01
python -B 스킬폴더/scripts/store.py blog.db profile --site https://blog.example.invalid --source public --limit 10
python -B 스킬폴더/scripts/store.py blog.db export archive.jsonl
```

입력은 한 줄에 글 하나인 JSONL이다. [조회](ego.md)의 `collect`가 이 형식으로 만든다. `tags`, `category`, `published`, `modified`는 없어도 된다.

```json
{"kind":"post","site":"https://blog.example.invalid","id":"42","source":"public","url":"https://blog.example.invalid/42","captured":"2026-01-01T12:00:00Z","title":"첫 글","html":"<p>본문입니다.</p>","tags":["기록"]}
```

| 조건 | 뜻 |
|---|---|
| `--query` | 제목과 본문에 들어 있는 말 |
| `--tag`, `--category`, `--id`, `--site`, `--source` | 값이 같은 글 |
| `--since`, `--before` | 한국 날짜 YYYY-MM-DD. since는 그날부터, before는 그 전날까지. 게시 시각이 없으면 수집 시각으로 센다. 시간대가 없는 게시 시각은 한국 시각으로 본다. |
| `--limit`, `--history` | 개수 제한, 예전 버전까지 포함 |

- `find`는 최신 글부터 한 줄에 하나씩 보여준다. 같은 글도 public, rendered, editor는 따로 센다.
- `profile`은 문장 길이, 종결형 빈도, 자주 쓰는 서식을 낸다. 실제 문장까지 보려면 `--samples`를 붙인다. 결과에 글의 특징이 남으므로 공개하지 않는다.
- `export`는 새 `.jsonl`, `.json`, `.csv` 파일에 쓴다. 다시 넣을 파일은 `.jsonl`로 만든다. 글 목록이나 댓글은 `--kind posts`, `--kind comments`처럼 꺼낸다. 이때 조건은 `--site`만 쓸 수 있다.
- 더 복잡한 조회는 SQL로 한다. `posts`는 최신 글, `versions`는 이력이고 `blocks`, `media`, `links`, `styles`, `tags`와 `v`로 잇는다. 사진 설명은 `media.data`의 `alt`에 있다. null은 누락, 빈 문자열은 장식용이다. 묶음 사진은 `alts`에 순서대로 들어 있다.
