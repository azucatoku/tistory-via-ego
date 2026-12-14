# 검색 노출·광고·속도 진단

읽기만 한다. 설정을 바꾸거나 수정본 파일을 만들지 않는다. 순위, 수익, 승인을 장담하지 않는다. `job.json`에 아래 내용을 쓰고 [SKILL.md](../SKILL.md)의 명령으로 실행한다.

```json
{
  "do": "seo",
  "file": "post.html",
  "article": true,
  "url": "https://blog.example.invalid/42",
  "mobile": "mobile.html",
  "mobileUrl": "https://blog.example.invalid/m/42",
  "ads": "ads.txt"
}
```

`file`만 필수다. 글 페이지면 `article`을 true로 한다. 응답 헤더의 X-Robots-Tag를 알면 `header`, `mobileHeader`에 넣는다. Lighthouse 보고서는 `{"do": "lighthouse", "files": ["mobile.json", "desktop.json"]}`, 스킨 원본은 [스킨 검사](frontend.md)를 쓴다.

사용자가 준 파일을 먼저 쓴다. 없으면 로그아웃 상태의 전체 HTML(head 포함)이 필요하다. 공개 주소는 한 번씩만 읽고 외부 진단 서비스에 보내지 않는다. 오류 페이지, 로그인 요구, 다른 도메인으로의 이동이 나오면 그 파일로 진단하지 않는다.

`review`에 나온 항목을 원문에서 확인한 뒤 말한다.

## 검색 노출

- `check_noindex_intent`가 가장 먼저다. 그다음 title, description, canonical의 누락과 충돌을 본다.
- 모바일 주소 `/m/`이 따로 있는 것은 문제가 아니다. 있는지는 실제로 확인하고, 주소를 추측해 만들지 않는다. `pair`에서 canonical, 제목, noindex, 본문이 PC와 맞는지 본다. 모바일 글이 PC 주소를 canonical로 가리켜 `canonical_self`가 false인 것은 정상이다. `text_overlap`이 낮으면 본문이 빠졌는지 직접 확인한다.
- h1 개수만으로 불이익을 단정하지 않는다. 티스토리가 이미 넣는 OG, canonical, BlogPosting을 또 넣으라고 하지 않는다.

## AdSense

- `ad_code_outside_script`, `orphan_script_close`는 깨진 광고 코드다. 줄 번호를 확인한다.
- 티스토리 광고와 글쓴이 광고가 함께 있을 수 있다. 로더나 게시자 ID가 여럿이어도 위반이라고 하지 않는다.
- `preserve_revenue_placeholders`는 수익 설정이 쓰는 치환자다. 지우라고 하지 않는다.
- 승인 상태, 실제 게재, 수익은 HTML로 알 수 없다. ads.txt는 건네받은 파일과 화면의 ID만 대조한다.

## 속도

- 기존 Lighthouse JSON이 있으면 다시 재지 않는다. 새로 잴 때는 로그인하지 않은 별도 환경에서 주소마다 한 번만 한다.

```sh
lighthouse "주소" --only-categories=performance,seo,accessibility --output=json --output-path=mobile.json --chrome-flags="--headless=new"
```

- PC는 `--preset=desktop`을 붙인다. LCP가 글자면 웹폰트와 렌더 차단을, 사진이면 크기와 불러오는 순서를 본다. CLS를 광고 탓으로 단정하지 않는다. TBT를 INP라고 부르지 않는다. 예상 절감량은 더하지 않는다.

## 보고

확인된 문제, 검토할 점, 확인하지 못한 것을 나눈다. 스킨, 플러그인, 티스토리 중 어디서 생겼는지 근거가 없으면 단정하지 않는다. 응답 헤더, robots.txt, 실제 색인 여부는 파일만으로 알 수 없다고 밝힌다.
