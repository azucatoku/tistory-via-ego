# 에고 연결 및 조회

설치된 ego-browser 스킬과 `ego-browser skill`의 절차를 따른다. 하나의 작업 공간에서 계속하고 각 라운드마다 새 UTF-8 .mjs 파일을 만들어 `ego-browser nodejs -e "await import('file:///.../round.mjs')"`로 실행한다. 스킬 경로는 실제 SKILL.md의 부모 경로다. taskSpace와 Page는 에고 안에서만 사용한다. Windows에서 파일 URL을 로컬 경로로 되돌릴 때는 fileURLToPath를 써서 공백을 보존한다. 필요한 모듈만 가져온다.

```js
const {pathToFileURL}=await import('node:url')
const root=pathToFileURL(scriptsDir + '/').href // scriptsDir은 실제 절대 경로
const R=await import(root+'reader.mjs')
const {writer}=await import(root+'writer.mjs')
const fs=await import('node:fs/promises')
const site='https://blog.example.invalid' // 요청에서 확인한 실제 주소로 교체
// task와 p는 ego-browser 가이드대로 선택한 TaskSpace와 Page
```

공개 응답 조회는 같은 사이트의 홈 탭을 그대로 쓴다. 다른 조회는 현재 탭을 이동시킨다. **작성 탭과 조회 탭을 분리**하고 사용자 탭을 이동시키지 않는다. 관리 기능을 쓸 때만 관리 화면에서 로그인 및 호스트를 확인한다. 공개 수집은 관리 화면을 거치지 않는다. 작업이 끝나면 가이드에 따라 마지막 별도 라운드에서 finish 한다.

| 호출 | 반환 |
|---|---|
| `await R.list(p,site,'posts',{page:1})` | 현재 페이지 목록, total, next. category 옵션은 관리 카테고리 숫자 ID |
| `await R.search(p,site,'검색어',{page:1})` | 제목으로 검색 |
| `await R.list(p,site,kind)` | kind는 categories, templates, comments, statistics, referrers. 카테고리 부모, 서식 목록, 댓글, 방문 요약, 상위 유입처를 각각 조회 |
| `await R.post(p,site,숫자ID,'public')` | 공개 홈 탭에서 로그인 쿠키 없이 글 HTML 응답을 읽고 본문을 추출한다. 편집기와 개별 이미지 로딩은 필요 없다. |
| `await R.post(p,site,숫자ID,'rendered')` | 별도 탭에서 실제 화면 구조가 필요한 경우만 사용한다. 로그인된 권한에 따라 비공개 글도 보일 수 있다. |
| `await R.post(p,site,숫자ID,'editor')` | 관리자 HTML 모드 전체 본문. 서식 변환 경고만 처리하며 저장하지 않음 |
| `await R.links(p,site,{checkId:숫자ID})` | rendered로 공개 글을 연 직후 목차 대상과 링크 문법을 대조한다. checkId는 선택이며 본문에 있는 같은 사이트의 숫자 글 한 건에만 익명 HEAD를 보낸다. 외부 호스트는 목록만 반환한다. 200도 본문 자체를 보증하지 않는다. |
| `await R.collect(p,site,ids,absoluteFile,{source:'public',limit:3})` | 하나씩 JSONL에 추가. 같은 파일·사이트·종류·ID는 건너뜀. saved, remaining 반환 |

숫자 ID는 관리 목록의 id를 사용한다. 한 번에 최대 5건을 직렬로 수집한다. collect는 앞선 파일 기록 이후 묶음 안에서 12초, 같은 파일을 이어받을 때 21초 이상 간격을 둔다. 다른 출처나 블로그마다 별도 파일을 쓴다. 이전 실행의 remaining과 실제 파일을 확인하고 이어간다. 변경 재수집은 새 파일을 사용한다. 다른 종류의 결과는 `await fs.appendFile(absoluteFile,JSON.stringify(result)+'\n','utf8')`로 한 줄씩 기록한다. 목록과 원문은 다른 데이터다. 전체 수집은 명시된 경우에만, 목록을 한 페이지씩 확인해 ID를 모은다. 짧은 시간에 페이지를 연속 순회하지 않는다. 제한·로그인·복구 경고나 예상 밖 화면이 뜨면 그 작업을 중단한다. 오류 페이지를 빈 데이터로 저장하지 않는다.

DB 작업은 [데이터](data.md), 임시저장함 조회는 [작성](write.md)의 drafts를 참고한다.
