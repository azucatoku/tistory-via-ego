# Tistory via Ego

**한국어** · [English](README.en.md) · [MIT](LICENSE)

티스토리 글을 AI와 함께 쓰고, 실제 편집기에서 확인한 뒤 임시저장하세요. **발행은 사용자가 직접 합니다.**

Tistory via Ego는 [Ego Lite](https://github.com/citrolabs/ego-lite)에 로그인된 티스토리 세션을 사용하는 비공식 Agent Skill입니다. 티스토리 Open API 키나 별도의 MCP 서버가 필요 없습니다. 글을 다듬거나 HTML을 검사하는 작업은 로컬에서 끝낼 수 있습니다.

## 설치

1. GitHub의 **Releases**에서 `tistory-via-ego.zip`을 받습니다. 소스를 복제했다면 [skills/tistory-via-ego](skills/tistory-via-ego/SKILL.md) 폴더를 그대로 사용합니다.
2. 사용하는 AI의 스킬 디렉터리에 `tistory-via-ego` 폴더를 넣습니다. Codex의 기본 설치 경로는 `~/.codex/skills/tistory-via-ego/SKILL.md`입니다. 압축을 풀 때 같은 이름의 폴더가 두 겹이 되지 않게 확인합니다.
3. 새 대화에서 `$tistory-via-ego`를 호출합니다. 실제 편집기를 사용하려면 `ego-browser`와 해당 스킬을 설치하고 Ego에서 티스토리에 로그인합니다. 로그인 정보는 AI에 전달하지 않습니다.

스킬을 설치할 수 없는 채팅에는 **`tistory-via-ego-guide.md`** 한 파일을 첨부하세요. 글쓰기와 제공한 자료 검토에 쓸 수 있습니다. 브라우저 연결과 스크립트 실행은 별도 환경이 필요합니다.

## 첫 요청

먼저 블로그에 접근하지 않고 원고를 만들어 봅니다.

> $tistory-via-ego 아래 메모를 화분 관리 입문자를 위한 글로 다듬어 줘. 소제목과 물 주기 비교표를 넣고 제목과 본문 HTML을 따로 보여 줘. 블로그에는 입력하지 마.

원고를 검토한 다음, 원하는 경우에만 실제 편집기를 사용합니다.

> $tistory-via-ego 내가 지정한 블로그의 새 글에 이 원고를 넣어 줘. 사진마다 대체텍스트를 지정하고 PC와 모바일 미리보기를 확인해. 문제가 없으면 임시저장하고 다시 열어 원고와 대조해 줘.

## 작업별 안내

| 작업 | 기능과 실행 조건 |
|---|---|
| [원고·HTML](skills/tistory-via-ego/references/compose.md) | 지정한 글의 문체를 참고하고 목차·인용·목록·표·코드를 구성합니다. 로컬 도구는 Node.js 24를 권장합니다. |
| [새 글과 임시저장](skills/tistory-via-ego/references/write.md) | [Ego 연결](skills/tistory-via-ego/references/ego.md) 후 제목·분류·태그·본문을 입력하고 PC·모바일 미리보기와 재열람 결과를 비교합니다. |
| [이미지와 첨부](skills/tistory-via-ego/references/media.md) | 사진 설명과 캡션을 따로 지정합니다. 사진의 순서와 설명이 미리보기에서 바뀌면 저장을 중단합니다. |
| [글 보관과 검색](skills/tistory-via-ego/references/data.md) | 공개 HTML과 편집용 HTML을 구분해 JSONL과 SQLite로 보관합니다. Python 3.11 이상과 SQLite FTS5 trigram이 필요합니다. |
| [화면·접근성](skills/tistory-via-ego/references/frontend.md) | 제목 구조·목차·이미지 설명을 검사합니다. Ego에서는 320·375·768·1280px에서 가로 넘침과 글자 대비를 점검합니다. |
| [SEO·AdSense·Lighthouse](skills/tistory-via-ego/references/seo.md) | 스킨 원본, 실제 HTML, 광고 코드와 Lighthouse JSON을 읽기 전용으로 분석합니다. 모바일의 `/m/` 경로 자체를 오류로 분류하지 않습니다. |

## 동작 범위와 개인정보

- 실제 편집기는 입력만 해도 자동저장될 수 있습니다. 로컬 검토, 편집기 입력, 수동 임시저장 중 원하는 단계를 명시하세요.
- 기존 글이나 초안을 덮어쓰지 않습니다. 발행·예약·삭제·스킨 적용·광고 설정 변경은 지원하지 않습니다. 저장 응답이 불분명하면 자동으로 재시도하지 않습니다.
- 편집기와 스킨의 구조에 따라 검증이 중단될 수 있습니다. 대표이미지 선택이 재열람 때 유지되는지는 별도로 확인하세요. 공개 HTML만으로는 AdSense 승인 상태를 알 수 없습니다.
- 원고, 사진, 계정 정보, DB, 스킨 원본과 감사 보고서는 저장소 밖에서 관리하세요. 테스트는 가상 편집기와 합성 자료를 사용합니다.

## 개발과 검증

저장소 루트에서 실행합니다. jsdom은 테스트에만 필요합니다.

```sh
npm install --no-save --package-lock=false --ignore-scripts jsdom@27.3.0
node --test tests/draft.test.cjs
python -B -m unittest discover -s tests -p "test_*.py"
python -B tools/check_release.py
```

새 파일을 배포하려면 `.gitignore`와 `tools/check_release.py`의 허용 목록을 함께 갱신하세요. 변경 사항을 스테이징한 뒤 검사기를 실행하고 `git diff --cached`로 실제 내용을 검토하세요.

```sh
python -B tools/check_release.py --skill-zip ../tistory-via-ego.zip --guide ../tistory-via-ego-guide.md
```

[MIT 라이선스](LICENSE)로 배포합니다. 티스토리와 Ego Lite의 공식 제품이 아닙니다.
