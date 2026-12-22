# SIGNUM HQ의 SmartNews 피드와 종목 등락 이유 RSS

2026-12-22 KST에 미국·일본 RSS 사양을 다시 확인했다. 주간 실적 기사와 종목별 등락 이유를 로컬에서 검증했다. 배포, 공식 검증기 제출, 파트너 신청은 하지 않았다.

## 신청 경로와 선결 조건

| 판 | 신청 절차 | 현재 남은 조건 |
| --- | --- | --- |
| 미국 | [Partner with SmartNews](https://about.smartnews.com/en/press/publishers.html)의 Apply Now에서 [Partner Portal](https://partner-portal.smartnews.com/publishers)로 이동한다. [공식 검증기](https://sf-validator.smartnews.com/)를 통과한 SmartFormat 피드가 신청에 필요하다. 콘텐츠 수요에 따라 심사하며 선정 시 연락한다. | 공개 후 실제 데이터가 든 피드로 검증하고 Preview에서 본문과 이미지를 확인한다. 공개 안내에서 미국의 최소 기사 수나 트래픽 하한은 확인되지 않았다. |
| 일본 | [신규 배포 안내](https://publishers.smartnews.com/hc/ja/articles/360010888174)에는 **2026-11-05부터 사전 확인 신규 접수 일시 중단**이라고 적혀 있다. 재개 후 사전 확인을 요청하고, 대상 매체로 선정되면 개별 안내받은 SmartFormat 신청서에 피드와 운영사 정보를 제출한다. | [매체 가이드](https://publishers.smartnews.com/hc/ja/articles/5153479551385)와 [신청 체크리스트](https://publishers.smartnews.com/hc/ja/articles/360010263714)에 따라 신청 시 30일 이내 웹에 공개한 실제 기사 5편 이상이 필요하다. 심사 중에도 원문과 함께 계속 갱신하고 5편 이상을 유지한다. 실제 수집되는 고유 기사 수를 신청 전에 확인한다. |

### 대표가 준비·결정할 사항

- **회사 정보** — 일본은 예외를 제외하고 법인이 운영해야 한다. 매체 또는 운영사 공식 사이트에 법인명과 대표자명을 명시한다. 매체명·공개 URL·피드 URL, 운영 법인명·주소·회사 소개 URL·대표자명, 담당자명·이메일을 준비한다. 운영 위탁 시 위탁사명·회사 소개 URL·담당자명·이메일도 필요하다. 미국은 위 정보를 준비 자료로 활용하고 실제 필수 항목은 신청서에서 확인한다.
- **계약 및 권리** — 기사·OG 이미지·브랜드·시세와 옵션 파생 수치의 제3자 재배포 권한을 확인한다. 미국 파트너 계약·수익 조건은 개별 확인 대상이다. 일본 [콘텐츠 제공 약관](https://publishers.smartnews.com/hc/ja/articles/360010216513) 제1조는 게재·복제·공중송신 등을 무상·비독점으로 지역과 기간 제한 없이 허락하도록 한다. 제3자 권리 보증과 [콘텐츠 정책](https://publishers.smartnews.com/hc/ja/articles/360010217253)을 검토한 뒤 동의 여부를 결정한다. 일본은 최초 배포 시 SmartNews 광고가 게재되며 수익 배분 프로그램은 별도 안내 대상이다.
- **발행 책임** — 매체 저자명 SIGNUM HQ와 전용 문자 로고를 승인하고, 주별 원문을 독립 URL에 보존할지 결정한다. 일본 신청에는 주간 기사 외에도 최근 30일 요건을 계속 만족할 실제 편집 기사가 필요하다.

## RSS 2.0 규격

미국 [SmartFormat 2.2](https://publishers.smartnews.com/hc/en-us/articles/56500436151065-SmartFormat-Specification-Version-2-2)와 일본 [2.1 개요](https://publishers.smartnews.com/hc/ja/articles/360036526213) 및 [RSS 규격](https://publishers.smartnews.com/hc/ja/articles/360010977813)을 대조했다.

| 구분 | 양국 공통 필수 | 미국 추가 필수 |
| --- | --- | --- |
| channel | title, link, description, pubDate, item | language, snf:logo 안의 url |
| item | title, link, pubDate, content:encoded 전체 본문 | guid, dc:creator, media:thumbnail의 url 속성, 본문 대표 이미지 |

- UTF-8 XML, RSS 2.0으로 매체·언어별 전용 파일을 제공한다. content, dc, media, snf의 네임스페이스는 각각 `http://purl.org/rss/1.0/modules/content/`, `http://purl.org/dc/elements/1.1/`, `http://search.yahoo.com/mrss/`, `http://www.smartnews.be/snf`다.
- channel의 link는 매체 URL, description은 미국 30자 이내, 일본 15자 이내 권장이다. pubDate는 RFC 822의 영어 요일·월과 GMT로 쓴다. 예약 발행일을 넣지 않는다. 일본은 2주보다 오래된 기사가 수집되지 않을 수 있다.
- XML 텍스트와 속성의 특수문자를 이스케이프한다. content:encoded는 CDATA로 감싸고 HTML 텍스트만 한 번 인코딩한다. 이미지 포함 전문을 한 번에 싣고 절대 URL을 사용한다. 표·CSS·스크립트 없이 img와 p로 구성한다.
- 파일은 1 MB 미만, 미국은 약 100편 이내가 권장된다. HTTP GET으로 수집하며 ttl은 분 단위다. 수집 최단 간격은 1분이고 일본 권장은 1~5분이다. 피드 갱신 주기는 10분이다.

### 이미지

| 종류 | 미국 | 일본 | 적용 |
| --- | --- | --- | --- |
| 상단 로고 | 투명 PNG 700×100 권장. snf:darkModeLogo 선택 | 투명 PNG 폭 700 이하, 높이 약 100 권장. 로고 선택 | 전용 `/feeds/smartnews/logo.png` 700×100 RGBA. 밝고 어두운 배경을 고려해 흰 테두리 적용 |
| 기사 썸네일 | 긴 변 1,500 px 이상 권장 | 선택. 지정 시 최소 200×200, 400 px 이상 권장. 긴 변은 짧은 변의 3.3배 이하. 매체 로고 대용 금지 | `/{locale}/earnings-week/opengraph-image`와 `/{locale}/why/{symbol}/opengraph-image`의 1200×630 PNG를 썸네일과 본문 첫 이미지로 사용. 미국 권장 크기에는 미달 |

종목 OG는 조회 시점의 공개 글을 참조하므로 과거 거래일 기사와 다를 수 있다. 실적 OG는 조회 시점의 이번 주 일정 카드다. 다음 주 예상폭만 있는 기사와 내용이 다를 수 있고, 주가 바뀌면 같은 이미지 주소의 내용도 달라진다. 제출 전 캐시된 썸네일, 일본어 글꼴 대체, 기존 카드 하단 앱 안내 문구의 적합성을 확인한다.

### 광고와 앱 링크

- 미국은 광고·자사 홍보물을 일반 기사로 넣지 않는다. [스폰서 링크 안내](https://publishers.smartnews.com/hc/en-us/articles/51338435733913-About-the-sponsored-link-feature)와 2.2 규격에 따라 기사당 snf:advertisement 한 곳에 snf:sponsoredLink 최대 2개를 둔다. 자사 도메인 link, title 45자 이내, advertiser 35자 이내, thumbnail이 필요하다. 광고 이미지는 4:3, 320×240 권장이다. [제휴 링크](https://publishers.smartnews.com/hc/en-us/articles/12185244960921-Does-SmartNews-allow-the-inclusion-of-affiliate-links)는 문맥 관련성과 수수료 고지가 필요하다.
- 일본은 타이업 기사의 일반 배포를 금지한다. [외부 링크 가이드](https://publishers.smartnews.com/hc/ja/articles/360050403433)에 따라 본문은 기사와 직접 관련된 정보에 한정하고, 앱 설치나 자사 서비스로 유도하는 광고는 본문에서 제외한다. 전용 광고 영역은 최대 2개이며 자사 매체 도메인 link와 advertiser가 필수다. 자사 광고도 광고주를 명시한다.
- 두 판 모두 전용 광고 영역의 자사 도메인 제한과 스토어 직링크는 맞지 않는다. 앱 딥링크의 별도 허용 근거는 확인되지 않았다. 이번 피드는 광고, 설치 버튼, 스토어·딥링크, 추적 스크립트를 넣지 않는다.

## 구현과 신청 전 차이

| 피드 경로 | 요청한 원문 경로 |
| --- | --- |
| `/feeds/smartnews/en.xml` | `/en/earnings?from=smartnews_en`, `/en/why/{symbol}?from=smartnews_en` |
| `/feeds/smartnews/ja.xml` | `/ja/earnings?from=smartnews_ja`, `/ja/why/{symbol}?from=smartnews_ja` |
| `/{locale}/why/feed.xml` (en·ja·ko) | `/{locale}/why/{symbol}?from=rss_{locale}` |

- 기준 도메인은 기존 publicBase()를 이용한다. 미국 동부 월~일 기준으로 readEarningsPageSnapshot, buildEarningsPageView, weekWindows를 재사용한다. 이번 주 발표 중 채점이 끝난 종목의 만기까지 예상폭과 한 거래일 종가 변화를 비교한다. 다음 주 발표는 유효한 예상폭만 쓰고 미확정 날짜에 추정 표시를 붙인다. 한쪽만 있으면 해당 부분으로 기사 한 편을 구성한다.
- 주간 실적 기사 GUID는 언어와 해당 주 월요일로 고정한다. 별도 발행 기록이 없어 item의 pubDate는 사용한 채점 계산 시각과 예상폭 묶음 생성 시각 중 미래가 아닌 최신값을 쓴다. 둘 다 없으면 저장본 조회 시각을 쓴다. channel은 피드 생성 시각을 사용한다.
- 등락 이유는 공개 스위치와 공개 페이지의 검증을 통과한 최근 3거래일 저장본만 사용한다. 같은 거래일·세션에 같은 방향으로 움직인 업종 기사는 첫 근거 제목이 같으면 한 편으로 묶는다. 저장 등락률의 절댓값이 큰 대표 기사부터 최대 15편을 싣는다. 업종 ETF와 S&P 500 추종 ETF의 수치는 저장된 경우만 비교한다.
- 등락 이유 GUID는 종목·거래일·세션으로 고정하고 pubDate는 대표 글 시각으로 둔다. 일반 RSS는 등락 이유만 싣는다. 종목 페이지 앱 버튼은 피드에서 받은 해당 언어의 from 값을 이어 쓴다.
- 응답은 `application/rss+xml; charset=utf-8`, 공유 캐시 600초다. 공개 스위치가 꺼지거나 읽기에 실패하면 새 응답에서 등락 이유를 제외한다. 이전 응답은 캐시 만료까지 보일 수 있다. 데이터가 없으면 HTTP 200과 빈 channel을 반환한다. 이 상태에서는 필수 item이 없어 공식 검증·신청에 쓸 수 없다.
- **신청 전 원문 주소 정리 필요** — 미국 [URL 안내](https://publishers.smartnews.com/hc/en-us/articles/7917502346137-Why-should-I-remove-UTM-parameters-from-the-link-in-my-SmartFormat-feed)는 UTM 제거와 canonical 일치를 권장한다. [업데이트 안내](https://publishers.smartnews.com/hc/en-us/articles/360049354834-How-to-keep-your-stories-updated-via-the-SmartFormat-feed)에 따르면 같은 주소에서 pubDate만 바뀌면 기존 기사 갱신으로 처리될 수 있다. 일본 RSS 규격은 쿼리 없는 최종 canonical URL을 지정한다. 현재 from은 UTM과 별개지만 원문의 canonical과 다르며 일본 요건과 충돌한다. 주차별·종목 거래일별 공개 원문과 고유 주소, 유입 측정 방식에 대한 합의가 필요하다.

## 확인 기록

공식 문서 본문은 웹 검색으로 확인했다. 아래는 별도 GET을 실행한 주소와 응답이며, 지원센터의 직접 요청은 거부됐다. 운영 사이트나 검증기에 피드를 전송하지 않았다.

| 시각(KST) | 요청 URL | HTTP |
| --- | --- | --- |
| 2026-12-21 09:52:55 | https://about.smartnews.com/en/press/publishers.html | 200 |
| 2026-12-21 09:52:55 | https://publishers.smartnews.com/hc/en-us/articles/56500436151065 | 403 |
| 2026-12-21 09:52:55 | https://publishers.smartnews.com/hc/ja/articles/360010888174 | 403 |
| 2026-12-21 09:52:55 | https://publishers.smartnews.com/hc/ja/articles/5153479551385 | 403 |
| 2026-12-21 09:52:55 | https://publishers.smartnews.com/hc/ja/articles/360010977813 | 403 |
| 2026-12-22 23:58:34 | https://publishers.smartnews.com/hc/en-us/articles/56500436151065-SmartFormat-Specification-Version-2-2 | 403 |
| 2026-12-22 23:58:34 | https://publishers.smartnews.com/hc/ja/articles/360010977813-SmartFormat%E4%BB%95%E6%A7%98%E6%9B%B8-RSS2-0%E6%BA%96%E6%8B%A0 | 403 |
