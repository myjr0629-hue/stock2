# 12월 5일 장외 선물 급변 브리핑 수리

## 결과 요약

`fix/shock-1205` 작업트리에 요청한 8개 항목을 수정했다. 운영 배포·쓰기·스위치 변경·커밋·푸시는 0회다.

| 항목 | 확인한 결과 |
|---|---|
| 1. 사건 시각과 세션 | NQ의 공급사 체결 시각으로 사건을 판정한다. 값이 최근 실제로 바뀌었는지도 별도로 확인한다. 금요일 15:55 ET 체결을 16:05에 수집한 경우, 체결 시각 누락, 주말·휴장 시간 모두 사건 0건이었다. 이전 수집 시각으로 저장한 단기 표본은 새 표본에 섞이지 않는다. |
| 2. 수치 대조 | NQ −2.13%에 ‘gained 2.13%’, VIX 수준 21.07에 ‘up 21.07%’, NQ 27,067.5에 나스닥 현물 27,000을 붙인 초안을 모두 거절했다. 같은 사실을 맞게 쓴 대조군은 통과했다. |
| 3. 기사 원문 | 다이제스트를 만들 때 공급사 기사 제목·본문 발췌를 보존한다. 뉴스 AI 제목에만 20%가 있는 ‘매출 지침 20% 하향 보도’는 거절했다. 원제목 또는 원문 발췌에 20%가 있는 대조군은 통과했다. |
| 4. 무료·PRO 응답 | ‘내 종목 PRO 가격 알림’과 같은 RevenueCat 검증·만료 캐시를 쓴다. 익명·무료·권한 확인 실패에는 원문과 같은 길이의 자리표시, 확인된 PRO에는 원문을 보낸다. 응답은 `private, no-store`다. 기존 세 언어 라벨과 CSS를 보존했다. |
| 5. 제목과 칩 | NQ 칩에 제목을 만든 변동률을 쓴다. 전 정산 대비 +0.30%라도 단기 급락 사건의 칩은 −1.21%다. 펼친 설명에는 두 기준이 표시된다. |
| 6. VIX·10년물 | 사건 시각 기준 12시간 이내 관측만 모델 입력과 최종 검사에 쓴다. 금요일 관측은 일요일 칩·배경에서 빠졌다. 정확히 12시간 전인 값은 유지했다. |
| 7. 기사 시각 | 근거 기사의 상한을 사건 관측 시각으로 고정했다. 사건 8분 뒤 발표된 기사는 10분 뒤 크론의 모델 입력과 최종 인용에서 제외됐다. |
| 8. 재생성과 푸시 | 같은 사건의 초안 생성은 크론을 합쳐 3회까지다. 푸시 공급사가 반환한 결과는 기기별로 저장한다. 201대 중 첫 100대 결과 저장 후 중단한 모의 발송에서 남은 101대가 재시도에 발송됐고 중복은 0건이었다. |

## 바꾼 파일

- `src/app/[locale]/app-view/dash/FuturesShockCard.tsx`
- `src/app/[locale]/app-view/dash/page.tsx`
- `src/app/api/guardian/news-digest/route.ts`
- `src/app/api/market/futures-shock/route.ts`
- `src/lib/futuresShock/commentary.ts`
- `src/lib/futuresShock/event.ts`
- `src/lib/futuresShock/inputs.ts`
- `src/lib/futuresShock/push.ts`
- `src/lib/futuresShock/read.ts`
- `src/lib/futuresShock/run.ts`
- `src/lib/futuresShock/service.ts`
- `tests/futuresShock.test.ts`
- `RESULT.md` — 이 보고서

## 돌린 시험과 결과

- 오프라인 시험 5종 통과. `futuresShock.test.ts`에서 야간 반례, 세 언어 정적 렌더, 무료·PRO·권한 장애 API 응답, 12회 크론과 실제 예약·시도 횟수 Lua의 메모리 실행, 201대 중단 재개를 확인했다. `futuresShockTidy`, `newsPulseArchive`, `newsPulsePrompt`, `proAlerts.core`도 통과했다.
- 변경 파일과 관련 API·대시보드·시험의 TypeScript 검사 오류 0건. 기존 모의 공급사 반환값의 종료 상태·사용량을 현행 타입에 맞췄다. 무거운 검사는 `lockf`와 Node 힙 3072MB 상한으로 직렬 실행했다. `git diff --check` 통과.
- 추수감사절 다음 날 개장 양성 시험을 13:14:59 ET로 옮기고 폐장 경계 13:15:00 ET는 사건 0건으로 시험했다. 기존 시험은 13:15:00을 개장 사례로 사용했다.

### 공유 함수 호출자와 검증 범위

| 운영 호출 경로 | 영향 및 시험 |
|---|---|
| 크론·관리자 API → `processShock` → `runShock` → `storedBackdrop`·`sampleOf`·`triggersFor` | 사건 시각·세션·단기 표본이 바뀐다. 지연·누락·주말·조기 폐장, 관리 미리보기와 크론 진입점을 시험했다. |
| `runShock` → `storedContext`·`factsAtEvent` → `checkedShock` | 기사·시장 입력 및 최종 검사에 같은 관측 시각을 적용한다. 세 언어 초안과 칩을 시험했다. 기사 원문 필드는 다이제스트 내부에 저장하고 공개 다이제스트의 새 응답·캐시 반환 경로에서 걷어낸다. |
| 시장 API → `publicShock` → `cardData`, 앱 대시보드 → `useFuturesShock` → `FuturesShockCard`·`ShockView` | 권한별 JSON, 흐림 칸의 글자 수, 서버 렌더 결과를 시험했다. |
| `processShock`의 대기열 처리 → `pushShock` | 작업 소유권이 있는 동안 겹친 재시도는 대기열을 유지한다. 단계별 발송 상한과 중단 전후 기기별 합계를 시험했다. |

### 문서 GET 기록

2026-12-05 KST 기준이다. 운영 사이트·시세·Redis·구독·푸시 공급사 실측은 0회다.

| 요청 주소 | 시각 KST | HTTP 상태 |
|---|---|---|
| https://www.cmegroup.com/tools-information/holiday-calendar.html | 08:33:36, 08:38:07, 08:38:39 | 응답 상태 미수신 3회 |
| https://raw.githubusercontent.com/rsheftel/pandas_market_calendars/master/pandas_market_calendars/calendars/cme_globex_equities.py | 08:38:49 | 200 |
| https://raw.githubusercontent.com/rsheftel/pandas_market_calendars/master/pandas_market_calendars/holidays/cme.py | 08:39:04, 08:39:46 | 200 |

## 남은 위험

- 실기기의 픽셀 배치, 실구독 및 실푸시는 미검증이다. 푸시 공급사가 수락한 직후 Redis에 기기별 결과를 저장하기 전에 작업이 끊기면 해당 묶음에 중복 가능성이 있다. 사건 신선도 15분이 지난 뒤에는 기존 정책대로 대기 발송을 종료한다.
- 원문이 보존되지 않은 기존 뉴스 항목은 기사 수치의 근거로 사용할 수 없다. 수치 해석이 모호한 초안은 탈락할 수 있다. 첫 적용 때 단기 변동 표본은 새 체결 시각으로 다시 쌓인다.
- 휴장 경계는 저장소의 거래일 표와 공개 달력 구현으로 대조했다. CME 공식 페이지의 해당 연도 특별 공지는 이번 GET에서 확인하지 못했다.
- 지정한 Documents 경로가 세션 쓰기 허용 범위 밖이어서 보고서를 작업트리 루트에 저장했다.
