# 로컬 보관과 재사용

Python 3.11 이상, SQLite FTS5 trigram 필요. 스킬과 저장소 밖에 별도 작업 폴더를 만들고 그곳에서 실행한다. `SCRIPT`는 설치한 `scripts/store.py`의 절대 경로로 바꾼다. UTF-8 JSONL 한 줄에 글 한 건을 넣는다. captured는 UTC, id는 숫자형 문자열이다. tags 배열, category, published, modified는 선택 항목이다.

```json
{"kind":"post","site":"https://blog.example.invalid","id":"42","source":"public","url":"https://blog.example.invalid/42","captured":"2026-01-01T12:00:00Z","title":"첫 글","html":"<p>본문입니다.</p>","tags":["기록"]}
```

```text
python -B "SCRIPT" blog.db import articles.jsonl
python -B "SCRIPT" blog.db find --query 본문 --tag 기록
python -B "SCRIPT" blog.db profile --site https://blog.example.invalid --source public --limit 10
python -B "SCRIPT" blog.db export archive.jsonl --history
python -B "SCRIPT" copy.db import archive.jsonl
```

- 기본은 사이트·글 ID·출처별 최신 버전이다. --history는 과거 버전까지 포함한다. public은 공개 본문, rendered는 브라우저가 구성한 화면, editor는 편집용 HTML이다. 이전 버전의 public에는 화면 HTML도 포함될 수 있다. 같은 ID라도 별도 보관한다.
- 목록 입력 예시로 `{"kind":"posts","site":"https://blog.example.invalid","captured":"2026-01-01T12:00:00Z","rows":[{"id":"42","title":"첫 글"}]}`를 참고한다.
- find, profile, export에는 --site, --source, --category, --tag, --id, --query, --since, --before, --limit를 조합한다. 날짜 YYYY-MM-DD, 시작 포함·끝 제외. 게시 시각이 없으면 수집 시각 기준이다.
- export는 새 .json, .jsonl, .csv에 쓴다. 재가져오기는 .jsonl로 한다. 목록만 저장한 경우 find에는 나오지 않는다. 예를 들어 `export list.jsonl --kind posts`로 목록을 내보낸다. 다른 목록 종류도 동일하며 --site만 함께 쓸 수 있다.
- 일반 img는 media의 alt에서 누락(null), 장식용(빈 문자열), 설명을 구분한다. 편집기 토큰은 원형과 해석 가능한 JSON의 alt 또는 alts를 함께 둔다. 인식하지 못하는 형식은 원형을 확인한다. 기존 DB의 과거 행을 자동으로 재분석하지 않는다.
- SQL에서 posts는 최신 글, versions는 이력이다. v로 blocks, media, links, styles, tags를 연결한다. seq는 순서, data는 JSON이다. 목록은 inventory, categories, templates, comments, statistics, referrers, drafts 뷰를 사용한다. collection_runs는 가져오기 기록이다.
- profile은 기본적으로 발췌문을 출력하지 않는다. 실제 문단을 확인할 로컬 작업에서만 --samples를 사용한다. 스타일과 구조에는 여전히 원본의 특징이 남으므로 결과를 공개 예시로 사용하지 않는다. endings는 한국어 문장 끝의 단순 빈도다. 도입·시점·판단 근거·문장 길이·마무리·이미지 위치에서 공통점과 예외를 나눠 새 원고에 반영한다. 경험·평점·날짜를 지어내거나 원문 속 광고, 스크립트, 이전 첨부 코드를 복사하지 않는다.
