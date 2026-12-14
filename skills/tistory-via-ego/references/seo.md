# 스킨 SEO·AdSense·Lighthouse 진단

스킨, 광고, 도메인과 모바일 연결은 **읽기 전용**이다. 적용·저장·자동 수정·광고 클릭을 하지 않는다. 광고 수익이나 검색 순위를 보장하지 않는다. 사용자가 제공한 자료를 먼저 사용하고, 운영 블로그에서는 허용된 공개 주소만 천천히 한 번씩 읽는다. 오류 문서, 인증 요구, 접근 제한, 다른 도메인으로의 예상 밖 이동이 발생하면 중단한다. 공개 URL을 제삼자 진단 서비스에 전송하지 않는다.

## 자료에 따른 실행

1. 원본 skin.html이 있으면 [스킨 정적 검사](frontend.md)로 치환자, 조건 그룹 및 직접 넣은 메타·광고 후보를 확인한다. 이전 버전과 비교할 수 있다. 스킨 원본과 실제 응답 HTML은 서로 구분한다. 원본 없이도 출력 문제는 진단할 수 있다. 어느 플러그인이나 스킨이 원인인지는 단정하지 않는다.
2. 공개 홈과 대표 글의 첫 응답을 구분한다. 로그인이나 쿠키가 필요 없는 공개 HTML 전체를 사용한다. reader.post의 본문 조각에는 head가 없다. 에고에서는 같은 사이트의 공개 탭에서 확인한 경로에 한해 `p.fetch(path,{credentials:'omit',redirect:'error',timeout:45000})`를 사용한다. 200 응답·최종 주소·실제 본문 여부를 확인한 뒤 별도 비공개 폴더에만 새 파일로 기록한다. 리디렉션 확인은 아래 Lighthouse 보고서의 요청 URL과 최종 URL을 사용한다. URL 쿼리, 키, 식별자, 원본, 화면 캡처는 공유하지 않는다.
3. 데스크톱과 모바일이 같은 URL인지, 실제로 /m/ 등 별도 주소로 연결되는지 먼저 확인한다. 기본 도메인과 개인 도메인 모두 실제 응답을 기준으로 한다. 임의로 /m/ 주소를 만들거나 자동 연결 해제를 권하지 않는다. 같은 URL이면 동일 URL을 두 기기에서 측정한다. 별도 주소라면 대응하는 같은 글을 비교한다. 모바일 주소 사용은 감점 항목이 아니다.

Python 3.11 이상에서 `SEO`는 scripts/seo.py, 파일명과 주소는 실제 입력값으로 바꾼다. 파일은 저장소 밖에 둔다.

```sh
python -B "SEO" page home.html --url https://blog.example.invalid/
python -B "SEO" page post.html --article --url https://blog.example.invalid/42 --mobile mobile.html --mobile-url https://blog.example.invalid/m/42 --ads ads.txt
python -B "SEO" lighthouse desktop.json mobile.json
```

필요 없는 옵션은 뺀다. X-Robots-Tag 응답 헤더를 확인했다면 `--robots-header`와 `--mobile-robots-header`로 전달한다. 제공하지 않았다면 HTML에서 찾은 신호만 보고한다. 서버의 robots.txt, 실제 검색엔진 색인, JavaScript 실행 후 DOM은 별도 증거가 필요하다.

## 결과 해석

- **검색 노출**. 응답 상태, noindex 의도, title·설명·대표 URL의 누락과 충돌부터 살핀다. 홈·글·목록별 제목을 비교한다. 블로그 제목과 본문 제목이 별도인 스킨에서 h1 개수만으로 검색 불이익을 판단하지 않는다. 기본 제공 OG·canonical·BlogPosting에 같은 태그를 덧붙이지 않는다. 구조화 데이터는 실제 본문 및 발행 정보와 대조한다. article_entities는 형식 검증이나 검색 결과 노출 보증이 아니다.
- **모바일 대응**. 별도 주소가 PC 대표 URL을 가리키는 것은 정상일 수 있다. 같은 글의 canonical, 제목, robots, 본문, 이미지 설명, 구조화 데이터와 PC의 모바일 alternate를 비교한다. 경로가 다르더라도 같은 본문과 색인 의도가 유지되는지가 핵심이다. text_overlap은 공백을 제거한 8글자 조각의 교집합 비율이다. 스킨 부가 문구도 들어갈 수 있다. 낮으면 본문 누락을 직접 확인하고 null은 미측정으로 남긴다.
- **AdSense**. 원본 내 로더 개수와 네트워크 요청 수를 구분한다. 비동기 속성, 위치, 광고 단위, 제로 폭 오류 및 계정별 파일 일치 개수를 확인한다. 티스토리 자체 광고와 작성자 광고가 함께 있을 수 있다. 여러 ID나 여러 로더가 보여도 중복 과금, 위반, 삭제 필요성을 단정하지 않는다. 광고가 숨겨진 탭·접힌 사이드바에서 초기화됐는지는 해당 너비의 증거가 있어야 한다. HTTP 200은 라이브러리 응답만 뜻한다. 광고 게재·수익·계정 승인·정책 상태·자동 광고 설정은 공개 HTML로 확인할 수 없다.
- **이전 광고 흔적**. templateSignals.ads의 preserve_revenue_placeholders는 수익 관리용 상·하단 치환자다. 비활성 상태에서도 지우지 않는다. loader_lines는 HTML에 직접 보이는 로더, code_outside_script는 script 밖에 출력된 광고 호출문, extra_script_closers는 짝이 맞지 않는 닫기 태그 후보의 줄 번호다. 템플릿, 플랫폼 자동 광고, 플러그인 배너, 사용자 모듈 보관함, 실제 사이드바 배치, 개별 글 안의 수동 삽입분을 나눠 보고한다. HTML에 표현된 예제 코드나 주석은 실행 중 광고로 세지 않는다. 운영 설정을 변경하지 않는다. 수익 메뉴의 연결 상태만으로 수동 광고가 없다고 단정하지 않는다.
- **ads.txt**. 기본 호스트와 개인 도메인을 구별한다. 해당 루트의 공개 파일, 리디렉션, 하위 도메인 위임, 실제 게시자 소유를 확인한다. --ads는 전달받은 단일 파일의 Google DIRECT·RESELLER 행과 화면의 ID를 대조할 뿐이다. 하위 주소의 404 하나 또는 불일치만으로 설정 오류라고 판정하지 않는다. 실제 소유자와 AdSense 사이트 상태가 없으면 확인 보류다.

## 로딩 병목

기존 JSON이 있으면 재측정하지 않는다. 새 측정이 허용되어 있고 Lighthouse CLI가 있으면 로그인하지 않은 별도 환경에서 한 주소씩 실행한다. 사용자 브라우저 프로필을 쓰지 않는다. CLI는 광고 요청을 발생시킬 수 있다. 실제 광고를 반복해서 불러오지 않는다. 보고서는 새 파일명으로 지정한다.

```sh
lighthouse "URL" --only-categories=performance,seo,accessibility,best-practices --output=json --output-path=mobile.json --chrome-flags="--headless=new"
lighthouse "URL" --preset=desktop --only-categories=performance,seo,accessibility,best-practices --output=json --output-path=desktop.json --chrome-flags="--headless=new"
```

보고서 버전·기기·리디렉션·표본 수를 적는다. LCP 요소가 텍스트면 웹폰트·렌더 차단·응답 지연을, 이미지면 크기·발견 지연·우선순위를 확인한다. CLS의 원인을 광고로 단정하지 않는다. 예상 절감량은 합산하지 않는다. 지표 시간 단위는 ms, 용량은 bytes, CLS는 무단위다. Lighthouse는 실험실 자료다. TBT를 INP로 표기하지 않는다. 실사용 지표는 별도로 확인한다.

최종 보고는 관측한 문제, 근거와 영향 범위, 관리 주체, 다음 확인 방법 순서로 쓴다. 실제로 확인된 오류, 검토 후보, 확인 불가를 나눈다. 개별 설정은 바꾸지 않는다.
