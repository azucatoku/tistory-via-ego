# 새 글 입력과 검증

원고 검토만 요청받으면 [로컬 작성](compose.md)에서 마친다. [에고](ego.md)로 직접 입력해 달라는 요청이 있을 때만 1단계를, 임시저장 요청이 있으면 2단계까지 수행한다. 입력만 해도 자동저장될 수 있다. 작업 중인 글이나 복구 창은 건드리지 않는다.

임시저장함 조회는 새 탭에서 `const W = writer(p, site)`, `await W.open()` 후 `await W.drafts()`만 호출한다. 기존 초안 한 건을 읽으려면 빈 편집기에서 `await W.drafts(정확한제목)`을 사용한다.

## 1. 새 작업 탭에 입력

```js
const W = writer(p, site)
await W.open()
const ticket = await W.stage(draft)
// 그림, 파일, 부분 편집은 여기서 수행한다.
const checked = await W.review(ticket)
```

stage는 HTML, 중복 제목과 빈 편집기를 확인한 뒤 제목·선택한 분류 및 태그·본문을 입력한다. review는 HTML을 확인하고 PC와 모바일 미리보기를 모두 연다. `checked.desktop`과 `checked.mobile`의 제목, 너비, 사진·파일 수와 본문 구성을 원고와 대조한다. textMatches는 공백과 티스토리가 생성한 첨부 표시를 제외한 본문 대조 결과다. layout은 [화면 검사](frontend.md) 결과다. 글꼴, 여백, 캡션과 대비 경고를 별도로 확인한다. 본문 불일치, 목차 오류, 첨부 누락, 가로 넘침이 있으면 저장하지 않는다.

## 2. 임시저장 요청이 있을 때만 한 번 저장

```js
const expected = await W.save(ticket, checked)
const other = await task.newPage()
const V = writer(other, site)
await V.open()
const result = await V.verify(expected)
```

- 에고 라운드가 바뀌면 기존 Page label과 `writer(p, site, ticket)`으로 이어간다. ticket, checked, expected는 필요한 경우에만 저장소 밖 작업 폴더로 넘긴다. 원래 탭의 문서가 다시 로드되면 해당 ticket으로 계속 쓰지 않는다. open과 stage는 반복하지 않는다. 재개 정보에는 사이트·제목·태그 등이 있다. 필요한 값만 보관하고 객체 전체를 로그나 공개 예시에 출력하지 않는다.
- 저장 버튼을 누른 뒤 응답이 불명확하면 **다시 누르지 않는다**. 목록으로 확인하고, 저장 결과가 불확실하면 그 사실을 알린다.
- ok는 제목·카테고리·태그와 임시 서명 정보를 제외한 HTML의 일치, byteExact는 전체 HTML 일치다. changed가 있으면 무엇이 달랐는지 보고한다. 사진이 있으면 verify가 재열람 후 양쪽 미리보기의 사진·순서·대체텍스트를 다시 대조한다. `altOk`와 `changed`를 확인한다. 파일만 있을 때는 `V.preview(draft.title)`로 수량과 로딩을 다시 확인한다. 검증이 실패하면 재저장하지 않는다. 대표이미지 선택은 재열람 때 유지되지 않을 수 있다.

[선택 기능](media.md)에서 기본모드 서식, 맞춤법, 사진 등 개별 호출을 확인한다.
