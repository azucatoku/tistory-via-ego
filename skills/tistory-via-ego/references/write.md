# 글쓰기

원고를 JSON 파일 하나로 쓰고 명령 하나로 실행한다. 스크립트를 따로 만들거나 코드를 읽을 필요가 없다.

## 1. 원고 파일

작업 폴더에 `job.json`을 UTF-8로 만든다.

```json
{
  "until": "preview",
  "site": "https://blog.example.invalid",
  "title": "화분에 물을 준 날",
  "category": "식물 일기",
  "tags": ["화분", "기록"],
  "toc": true,
  "blocks": [
    "같은 날 물을 줘도 흙이 마르는 속도는 다릅니다.",
    { "heading": "기록할 항목" },
    { "image": { "file": "photos/soil.jpg", "alt": "겉흙이 마른 화분", "caption": "물 주기 직전" } },
    [{ "text": "겉흙", "b": true }, "이 마르면 물을 줍니다."],
    { "ol": ["흙을 만져 본다", "물을 준다"] }
  ]
}
```

| until | 하는 일 |
|---|---|
| `compose` | 블로그에 접속하지 않고 `job.draft.json`에 제목·태그·HTML·사진 목록을 만든다. `site`는 필요 없다. |
| `preview` | 새 글에 입력하고 PC·모바일 미리보기를 원고와 대조한다. 저장하지 않는다. |
| `save` | `preview`를 먼저 하고, 문제가 없을 때만 한 번 임시저장한 뒤 다시 열어 원고와 대조한다. |

`category`, `tags`(10개까지), `toc`는 필요할 때만 쓴다. 자동저장된 글이 지워져도 된다고 사용자가 이미 말했으면 `"replaceAutosave": true`도 넣는다. 한 번만 쓰이는 동의다.

| 블록 | 형식 |
|---|---|
| 문단 | `"글"` 또는 글 조각 배열. 크기를 바꾸려면 `{"p": 글, "size": 14}` (14, 16, 18) |
| 소제목 | `{"heading": "제목", "level": 3}` (2, 3, 4. 생략하면 3) |
| 목록 | `{"list": [...]}`, 번호 목록 `{"ol": [...]}` |
| 인용, 코드 | `{"quote": "글"}`, `{"code": "x < y"}` |
| 표 | `{"table": {"caption": "간격", "headers": ["봄", "여름"], "rows": [["5일", ""]]}}` |
| 사진 | `{"image": {"file": "경로", "alt": "설명", "caption": "캡션", "width": 320}}` |
| 유튜브 | `{"youtube": "주소"}` |

- 글 조각은 `{"text", "b", "href", "color", "bg"}`이며 문단, `p`, 목록, 인용에 쓴다. 색은 `#ee2323` 형식. 문자열 안의 `<b>`나 마크다운은 글자 그대로 나온다.
- 사진 경로는 절대 경로나 `job.json` 기준 상대 경로다. 파일 이름은 서로 달라야 한다. `caption`과 `width`는 선택이다.
- `alt`에는 `"` `&` `<` `>`를 쓰지 않는다. 장식용만 빈 문자열로 둔다. 보지 않은 사진의 내용을 지어내지 않는다.
- 블록으로 안 되는 서식은 `blocks` 대신 `html`을 쓴다. 사진 자리는 `<p data-tc-photo="1"></p>`, 파일 정보는 `photos` 배열에 넣는다.

글을 새로 쓰거나 다듬을 때는 [원고 작성](compose.md)을 함께 본다.

## 2. 실행

```sh
ego-browser nodejs -e "await (await import('file:///스킬폴더/scripts/job.mjs')).job('C:/작업폴더/job.json')"
```

탭을 열고 닫는 일은 스크립트가 한다. `compose`만 할 때는 `ego-browser nodejs -e` 대신 `node --input-type=module -e`를 써도 된다.

미리보기한 뒤 저장할 때는 `until`만 바꿔 다시 실행한다. 이전 실행이 남긴 자동저장은 내용을 대조해 알아본다. `job.draft.json`이 이미 있고 내용이 다르면 새 번호를 붙인다.

## 3. 결과

**저장 버튼을 누른 뒤에는 어떤 경우에도 다시 실행하지 않는다.** 아래 `SAVED_`로 시작하는 결과가 여기에 해당한다.

`ok`가 true면 `done`의 내용을 사용자에게 알린다. `warnings`가 있으면 함께 알린다. false면 `code`에 따라 처리한다.

| code | 할 일 |
|---|---|
| `AUTOSAVE_PENDING` | `savedAt`에 저장된 글이 있다고 알리고 지워져도 되는지 묻는다. 동의하면 `"replaceAutosave"`에 그 `savedAt` 값을 그대로 넣어 다시 실행한다. 필요한 글이면 사용자가 직접 불러와 임시저장한다. |
| `SAVED_UNVERIFIED` | 저장은 눌렀지만 확인하지 못했다. `message`의 원인을 알리고 임시저장함을 직접 확인해 달라고 한다. |
| `SAVED_DIFFERENT` | 저장된 글이 원고와 다르다. `changed`를 알리고 직접 확인해 달라고 한다. |
| `UPLOAD_INCOMPLETE`, `STAGE_INCOMPLETE` | 입력하다 멈췄고 저장은 안 됐다. 원인을 알리고, 해결되면 다시 실행한다. |
| `BUSY` | 같은 블로그에서 다른 글쓰기가 진행 중이다. 끝난 뒤 다시 실행한다. |
| `PAGE_UNRESPONSIVE`, `DIALOG_OPEN` | 멈추고 화면의 안내를 사용자에게 알린다. |
| `STOPPED` | `message`대로 원고나 조건을 고쳐 다시 실행한다. |

결과에 `space`가 있으면 확인할 수 있게 탭을 남겨 둔 것이다. 같은 글을 다시 실행하면 그 탭은 닫힌다. 그만두려면 같은 방식으로 `.close(번호)`를 실행한다.

대표이미지는 저장해도 풀릴 수 있다. 발행 전에 사용자가 확인하도록 안내한다.
