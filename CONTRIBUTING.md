# 개발과 배포

## 테스트

저장소 루트에서 실행합니다. Node.js 24 이상이 필요합니다. jsdom은 테스트에만 씁니다.

```sh
npm install --no-save --package-lock=false --ignore-scripts jsdom@27.3.0
node --test tests/draft.test.cjs tests/offline.test.cjs
node tools/check_release.mjs
```

같은 검사를 GitHub Actions가 `main` 푸시와 PR마다 실행합니다. 테스트는 가상 편집기와 지어낸 자료만 씁니다. 티스토리의 실제 동작은 확인하지 못하므로 `writer.mjs`를 고쳤다면 아래 항목을 실제 편집기에서 확인하세요.

1. 자동저장이 있을 때 `open()`이 창을 누르지 않고 멈추는지
2. 사진 두 장 이상과 캡션이 든 글이 `stage`와 `review`를 통과하는지
3. 시험용 블로그에서 같은 원고를 `preview`한 뒤 `save`했을 때, 다시 묻지 않고 `ok`가 나오는지

실제 편집기에서 확인한 티스토리의 동작은 코드 주석에 이유와 함께 남깁니다. 자동저장은 2026년 12월에 이렇게 움직였습니다.

- 한 칸뿐이며 입력하고 몇 초 안에 바뀝니다. 초안을 불러와도 바뀝니다.
- 복구 창은 편집기가 준비된 뒤 0.1~0.6초 사이에 뜹니다. 취소해도, 확인을 눌러 불러와도 자동저장은 남습니다.
- 임시저장에 성공하면 비워집니다.

## AI용 지침을 고칠 때

`SKILL.md`와 `references/`를 고쳤다면 가벼운 모델에게 실제 요청을 맡겨 보세요. 막히는 곳이 있으면 설명을 늘리기 전에 명령을 더 단순하게 만들 수 있는지 먼저 봅니다. 문서의 예시가 시험 요청과 같으면 베껴 쓰게 되므로 서로 다르게 둡니다.

## 배포

새 파일은 `.gitignore`와 `tools/check_release.mjs`의 허용 목록에 모두 추가합니다. 검사기는 개인 경로, 블로그 주소, 서명 주소, 광고 ID 같은 내용이 섞였는지 봅니다. 예시 주소는 `.invalid` 도메인을 쓰고, 꼭 필요한 실제 주소만 `ALLOWED_URLS`에 넣습니다. 그림은 촬영 정보나 메모가 없는 600KB 이하 PNG만 넣을 수 있습니다.

버전을 올릴 때는 `.claude-plugin/plugin.json`의 `version`도 함께 바꿉니다. 이 값이 그대로면 플러그인 사용자에게 업데이트가 가지 않습니다.

변경을 스테이징한 뒤 검사기를 실행하고 `git diff --cached`로 내용을 확인하세요.

```sh
node tools/check_release.mjs --skill-zip ../tistory-via-ego.zip --guide ../tistory-via-ego-guide.md
```

원고, 사진, 계정 정보, DB, 스킨 원본, 감사 보고서는 저장소 밖에 두세요.
