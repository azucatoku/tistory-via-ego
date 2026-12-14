# 본문과 스킨 점검

본문은 한 글 안에 들어가는 정적 HTML 조각이다. 제목란이 문서 제목 역할을 하면 본문에는 하위 제목을 쓴다. 문서 전체의 언어·뷰포트·내비게이션·인쇄·공통 스타일은 스킨에서 다룬다. 본문이나 스킨에 로그인 정보, 광고, 원격 폰트나 추적 코드를 새로 넣지 않는다. 붙여넣은 HTML과 CSS는 신뢰하지 않는다. 스킨과 광고는 [읽기 전용 진단](seo.md)만 한다.

## 정적 검사

Python 3.11 이상 표준 라이브러리만 쓴다. 스킬과 저장소 밖에서 실행한다. 아래 `SCRIPT`는 설치한 `scripts/frontend.py`의 절대 경로로 교체한다. 입력은 UTF-8이다. 첫째 줄은 새 본문, 나머지는 사용자에게 받은 스킨 파일용이다.

```sh
python -B "SCRIPT" article body.html
python -B "SCRIPT" skin skin.html --css style.css
python -B "SCRIPT" skin current.html --css current.css --base earlier.html
```

- 결과는 JSON이다. `ok`는 정적 오류가 없는지, `issues`는 코드·심각도·줄 번호를 나타낸다. 오류는 수정 후 재검사한다. 경고는 실제 구조를 보고 판단한다. HTML과 외부 CSS의 줄 번호는 각각의 파일 기준이다. 도구는 완전한 HTML 검증기나 보안 필터가 아니다.
- 본문 검사는 링크 대상, 중복 id, 제목 단계, 이미지 alt와 크기, 표 머리글·캡션, 임시 주소, 실행 요소를 본다. HTML의 장식 사진만 `alt=""`로 표시한다. 링크 이미지라면 이동 목적을 설명한다. 차트는 본문에도 수치나 결론을 쓴다. 첨부 전용 표기가 포함된 편집기 원문은 새 글 입력용으로 재사용하지 않는다.
- 스킨 검사에서는 `<s_t3>`, `<s_article_rep>`, `[##_article_rep_desc_##]`, 조건 그룹 짝, 언어, 화면 확대 제한, CSS 연결을 살핀다. `--base`는 감지한 그룹과 치환자의 순서·사용 맥락을 비교한다. 의도적으로 위치를 바꿔도 경고가 아닌 오류가 날 수 있으므로 변경 부분을 직접 대조한다. 실행 코드와 스킨 변수의 동작은 검증하지 않는다.
- 스킨 검사는 사용자가 제공한 원본이나 버전 두 개를 읽어 비교할 뿐이다. 글과 페이지에 같은 본문 치환자가 있고 HTML 속성 사이에 조건문이 들어갈 수 있다. ok는 구조 검사 결과다. 검색·광고 경고는 templateSignals.review를 따로 읽는다. 파일 생성·수정이나 관리자 저장은 수행하지 않는다. templateSignals는 템플릿에서 직접 발견한 항목만 설명한다. 플랫폼이 동적으로 삽입하는 태그와 구별한다.

## 에고에서 화면 검사

[에고 연결](ego.md)의 root와 task를 사용한다. 공개 글에서 읽기만 할 때는 이미 해당 글이 열린 페이지로 `await p.evaluate(measure, {target:'article'})`를 호출한다. 한 글의 본문 영역이 있는지 확인한다. 새 글 미리보기의 환경 측정값은 `checked.desktop.layout`과 `checked.mobile.layout`에 들어 있다.

```js
const { measure, widths } = await import(root+'layout.mjs')
const lab = await task.newPage()
await lab.goto('about:blank')
const css = await fs.readFile(new URL('../assets/article.css', root), 'utf8')
const before = await widths(lab, draft.html)
const after = await widths(lab, draft.html, css)
```

[예제 CSS](../assets/article.css)는 본문 검사 전용이다. 운영 스킨에 넣지 않는다. 격리한 빈 탭의 본문 예제만 320·375·768·1280 CSS 픽셀에서 측정한다. 외부 리소스와 스크립트를 차단하고 실제 사진 대신 선언된 크기를 이용한다. 운영 스킨 전체와 사진 로딩은 이 모의 화면에서 확인할 수 없다. 실제 미리보기에서 다시 확인한다.

- `overflow`, `clipped`가 나오면 고정 폭, 긴 주소, 표·코드를 찾아 본문을 늘리는 원인을 고친다. 전체 페이지에 가로 숨김을 걸지 않는다. 넓은 표·코드만 내부 스크롤을 허용하고 키보드로 접근할 수 있게 한다.
- `missingNames`, `missingAlt`, `emptyAlt`, `headingSkips`, `tableHeaders`를 확인한다. 탭 이동 순서, 포커스 표시, 고정 헤더에 가려지는 목차, 이미지의 설명 적합성은 직접 확인한다.
- `lowContrast`는 불투명한 단색 배경의 글자에서 일반 4.5 대 1, 큰 글자 3 대 1 미만인 후보 수다. `contrastChecked`는 측정 수다. `contrastUnknown`에는 배경 이미지·합성·불명확한 색상 등이 포함된다. 미측정은 통과로 세지 않는다. 어두운 테마, 확대, 인쇄와 동작 줄이기 설정도 별도 점검한다. 자동 검사만으로 접근성 준수를 보증하지 않는다.
