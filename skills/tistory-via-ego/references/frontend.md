# 본문과 스킨 검사

파일을 읽기만 한다. `job.json`에 아래 내용을 쓰고 [SKILL.md](../SKILL.md)의 명령으로 실행한다.

| 검사할 것 | job.json |
|---|---|
| 글 본문 | `{"do": "article", "file": "body.html"}` |
| 스킨 | `{"do": "skin", "file": "skin.html", "css": "style.css", "base": "이전.html"}` |

`css`와 `base`는 없어도 된다. `passed`가 false면 `issues`에 고칠 오류가 있다. 각 항목에 `code`, `level`, `line`이 있다. error는 고치고 warning은 실제 구조를 보고 판단한다.

| 본문 code | 뜻 |
|---|---|
| `missing_alt`, `confirm_decorative` | 사진 설명이 없음, 장식용이 맞는지 확인 |
| `broken_anchor`, `duplicate_id` | 목차 대상이 없음, id 중복 |
| `heading_jump`, `body_h1` | 소제목 단계를 건너뜀, 제목란과 겹치는 h1 |
| `table_headers`, `table_caption` | 표 머리글, 표 제목 없음 |
| `not_article_markup`, `active_attribute` | 본문에 넣을 수 없는 태그, 실행 속성. 유튜브는 티스토리 영상 figure 안에서만 허용 |
| `temporary_url` | 만료되는 주소 |

- 스킨 검사는 치환자와 조건 그룹의 짝, 본문 자리, CSS 연결을 본다. `base`를 주면 이전 파일과 치환자 순서를 비교한다. 위치를 일부러 옮겨도 오류로 나오므로 바뀐 곳을 직접 본다. 검색과 광고에 관한 경고는 `templateSignals.review`에 따로 나오며 [SEO 진단](seo.md)을 따른다.
- 링크 사진의 설명에는 이동할 곳을 적는다. 차트는 본문에도 결론을 쓴다.
- 이 검사를 통과해도 접근성을 보증하지 않는다. 설명의 적절함, 키보드 이동, 포커스 표시는 직접 본다.

## 화면에서 재기

글쓰기 명령의 미리보기가 가로 넘침과 글자 대비를 함께 잰다. 이미 공개된 글은 그 글이 열린 탭에서 잰다.

```js
const { measure } = await import('file:///스킬폴더/scripts/layout.mjs')
console.log(await p.evaluate(measure, { target: 'article' }))
```

- `overflow`, `clipped`: 넓은 표, 코드, 긴 주소를 찾아 고친다. 페이지 전체에 가로 숨김을 걸지 않는다.
- `lowContrast`: 대비가 4.5 대 1(큰 글자 3 대 1)보다 낮은 곳의 수. `lowContrastAt`은 그 글자의 앞부분이다. `contrastAssumed`는 흰 배경으로 보고 계산한 수, `contrastUnknown`은 재지 못한 수다. 재지 못한 곳을 통과로 세지 않는다.
