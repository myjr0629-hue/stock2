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

## 2차 수리 · 2026-12-05

### 결과 요약

기준 커밋 `9668b56b6`, 브랜치 `fix/shock-1205`. 관문 지적 8건을 확인했다. 아래 결과는 워크트리 코드와 오프라인 모의 시험 기준이다.

| 항목 | 원인과 확인 결과 |
|---|---|
| 1. 정규장 가격 | 공급사 시각만 전진해도 최근 15분 안의 가격 변경이면 표본이 됐다. 가격 변경 시각에도 정규장·선물 개장·세션 검사를 적용했다. 금요일 15:55 ET 변경 후 같은 가격에 16:05 시각만 붙은 경우 사건 0건, 16:05에 가격도 바뀐 대조군은 사건 1건이었다. |
| 2. 기사 방향 | 원문에서 숫자와 단위만 추출해 반대 방향의 번역도 통과했다. 원제목·원문 발췌에서 숫자에 붙은 방향을 함께 대조한다. 매출 지침 20% 상향 원문에 대해 한국어·영어·일본어 각각 하향 초안을 거절하고 상향 초안을 채택했다. |
| 3. VIX | 수준에 도달한 문장의 방향을 등락 부호와 대조하지 않았고 도달값으로 쓴 퍼센트도 허용했다. 수준 21.07, 등락률 +14.14%에서 ‘하락해 21.07로 마감’과 ‘14.14%로 마감’을 거절했다. ‘상승해 21.07로 마감’과 ‘14.14% 상승’은 통과했다. |
| 4. 지수 | 이름 정리 과정에서 나스닥100의 100이 사라졌고, 다우를 인식하지 못하면 앞선 NQ 값을 재사용했다. NQ·나스닥100 선물은 NQ 관측, 종합은 `^IXIC`, 다우는 다우 현물 관측과 대조한다. 나스닥100 현물에 종합 종가 27,000을 붙인 초안과 다우 관측 없이 NQ −2.13%를 다우에도 붙인 초안을 거절했다. |
| 5. 결제 유예 | 카드가 가격 알림의 일반 만료일만 사용했다. 대가 렌즈의 `proUntilFromSubscriber` 판정을 재사용한다. 일반 만료일이 지났고 유예가 하루 남은 구독자는 빈 캐시에서 원문을 받았다. 두 번째 조회까지 모의 RevenueCat 호출은 1회였다. |
| 6. 원문 접근 | ID 소유 확인은 **기존 PRO API 와 같은 수준**이다. `src/app/api/guru-lens/route.ts` 62·85·114행에서 구독자 ID 헤더를 읽고 서버 권한 판정으로 무료 행 제한을 해제한다. `src/app/api/market/futures-shock/route.ts` 8~13행도 같은 헤더와 서버 판정으로 원문을 반환한다. 두 경로 모두 기기 소유를 별도로 증명하지 않는다. 카드의 권한 확인 장애 시험에서는 무료 응답을 반환했다. |
| 7. 검증 한도 | 카드와 가격 알림이 같은 Redis 카운터를 증가시켰다. 카드의 IP·ID·전체 카운터를 `futures:shock:vrl:`로 분리했다. 유예 판정이 다른 양쪽의 권한 캐시도 분리했다. 카드 전체 한도를 채운 뒤 카드의 공급사 추가 호출은 0회, 가격 알림은 기존 카운터로 1회 검증했다. |
| 8. 푸시 | 일시 실패도 기기별 완료로 저장했다. 현재는 다음 대기열 처리에서 실패 기기만 다시 보낸다. ‘최대 2회’는 **최초 1회 이후 재발송 최대 2회**로 적용했다. 성공·일시 실패 후 성공·영구 실패·계속 실패 기기의 호출 수는 각각 1·2·1·3회였다. 최종 통계는 대상 4대, 성공 2대, 실패 2대였다. |

대시보드·카드·CSS 3개 파일을 기준 커밋과 비교한 결과 차이 0건이다. 두 브리핑 동시 노출 시 한 줄 축소를 보존했다. 운영 요청·쓰기·배포·스위치 변경·커밋·푸시는 0회다.

### 바꾼 파일

- `src/lib/futuresShock/event.ts`, `commentary.ts`, `read.ts`, `push.ts`
- `src/lib/proAlerts/rcVerify.ts`
- `tests/futuresShock.test.ts`, `tests/tsconfig.futures-shock.json`(신규), `RESULT.md`

### 돌린 시험과 결과

워크트리 루트에서 Node v20.20.2로 실행했다. `env -i`로 상속 환경을 비웠고, 아래에 명시한 환경만 전달했다. 시험용 tsconfig는 루트 `tsconfig.json`을 상속한다. JSX는 `react-jsx`이며 Node에서 서버 전용 모듈을 읽을 때 Next의 빈 서버 마커를 사용한다.

**1차 5종과 대가 렌즈 권한 시험** — 6종 모두 종료 코드 0.

```sh
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 TS_NODE_PROJECT=tests/tsconfig.futures-shock.json TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","moduleResolution":"node"}' sh -ec '
for suite in futuresShock futuresShockTidy newsPulseArchive newsPulsePrompt proAlerts.core guruLensProAccess
do
  node -r ts-node/register/transpile-only -r tsconfig-paths/register "tests/$suite.test.ts"
done'
```

**관련 TypeScript 검사** — 카드·크론·관리자·가격 알림·대가 렌즈 API 및 지정 시험과 의존 파일에서 오류 0건, 종료 코드 0.

```sh
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 node node_modules/typescript/bin/tsc --noEmit --pretty false -p tests/tsconfig.futures-shock.json
```

**최종 급변 브리핑 단독 시험** — 새 지수 이름 없이 앞 수치를 재사용하는 반례를 보강한 뒤 타입 검사를 켜고 실행했다. `futuresShock OK`, 종료 코드 0. `git diff --check` 통과.

```sh
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 TS_NODE_PROJECT=tests/tsconfig.futures-shock.json TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","moduleResolution":"node"}' TS_NODE_FILES=true node -r ts-node/register -r tsconfig-paths/register tests/futuresShock.test.ts
```

| 변경 함수와 운영 호출자 | 확인한 영향 |
|---|---|
| `sampleOf` ← `triggersFor` 및 `runShock`의 표본 수집·발행 직전 검사 | 크론·관리 미리보기의 정규장 경계, 지연 체결, 주말·조기 폐장 및 장외 양성 대조군 |
| `checkedShock` ← `runShock` | 세 언어 초안의 기사 방향, VIX 단위·부호, 선물·현물 식별과 재생성 한도 |
| `shockProAccess` ← 공개 시장 API. `verifyProWithRc` ← `shockProAccess`, `app/watchlist/alerts` 저장 API, `proAlertsService` 발송 재검증 | 카드 유예 원문·캐시·장애 시 잠금, 가격 알림 기본 판정·한도·시간 초과. 모의 저장소에서 카드와 가격 알림 카운터 분리를 확인했다. |
| `pushShock` ← `processShock` 내 `drain` | 4대 혼합 결과에서 재발송 대상·상한·완료 통계, 기존 201대 중단 재개 및 중복 0건 |

### 남은 위험

- 실구독·실기기 푸시·일요일 개장 실측과 운영 반영은 미검증이다. 공급사가 수락한 후 기기별 결과를 저장하기 전에 작업이 중단되면 중복 가능성이 있다. 기존 15분 신선도 창이 끝나면 재시도도 종료한다.
- 기존 PRO API와 마찬가지로 유효한 구독자 ID의 소유자를 별도 인증하지 않는다. 문구 검사는 규칙 기반이므로 방향이나 지수 귀속이 모호한 초안은 거절될 수 있다.

## 3차 수리 · 2026-12-05

### 결과 요약

기준은 `fix/shock-1205`의 `5ff7be141`이다. 아래 결과는 운영 수집·크론·검증 함수를 오프라인 입력으로 실행해 확인했다. 운영 요청·쓰기·스위치 변경·배포·커밋·푸시는 0회다.

| 항목 | 원인과 시험 결과 |
|---|---|
| 사건 | 첫 수집 시각을 가격 변경 시각으로 기록하고, 공급사 시각까지 전진하면 정지 가격이 통과했다. 금요일 15:55 ET 가격을 16:05에 처음 수집하고 16:06에 같은 가격을 다시 수집한 결과 사건 0건. 일요일 18:00 ET 첫 관측과 18:01 같은 가격도 0건, 18:02에 가격이 바뀌자 사건이 생성됐다. 생성·미리보기 모두 18:00 이상~다음 날 09:30 미만 ET에서만 두 가격을 인정한다. 단기 변동 계산에는 그중 최근 60분만 쓴다. |
| 칩·배경 | 공급사 시각만 새로워진 ES에도 칩이 붙었다. ES·VIX·10년물 각각의 가격과 공급사 시각을 세션 표본에 보존한다. 같은 세션의 더 이른 다른 가격이 없으면 ES·VIX 칩과 해당 모델 입력·자리표시자가 빠졌다. 10년물은 기존 화면에서 배경에 표시하므로 같은 검사를 그 값에 적용했다. 야간 세션 안의 정확히 12시간 전 VIX·10년물은 통과했고, 1ms 더 오래된 값은 제외됐다. |
| 모델 문장 | 치환 후 원기사·시세 숫자와 대조하던 방식이 금액 자릿수·수치의 대상·방향을 혼동했다. 이제 치환 전에 문장별로 검사한다. 2천만→200억 달러, 매출 지침→비용 20%, 인상→인하 확률 100%, VIX 현물→선물 종가 21.07과 VIX 상승 관측에 대한 `fell to {{VIX}}` 문장이 제거됐다. 같은 필드의 정상 문장은 보존됐다. 정상 3개 언어의 `{{FED_HIKE}}`는 서버 값 100%로 표시됐다. 숫자를 섞은 3개 언어 모의 초안도 한 번의 생성으로 발행 경로를 통과했다. |
| 빈 필드 | 자유 문장의 최소 길이는 사양에 수치가 없어 원인 4자, 나머지 10자로 적용했다. 제거 후 한 언어라도 원인이 비면 세 언어의 근거 ID·출처를 비우고 기존 불확실성 문구를 쓴다. 나머지 자유 필드는 짧으면 비운다. ‘무슨 일’에는 기존 서버 관측문이 표시된다. |
| 푸시 | 일부 일시 실패가 있으면 통계 저장 전에 반환했고, 사건 15분 뒤에는 대기열을 삭제했다. 사건 14분째 4대 중 성공 1·영구 실패 1·일시 실패 2가 나오자 사건·일별 성공 1건이 즉시 기록되고 대기열이 유지됐다. 19분째 일시 실패 2대만 재발송했다. 최초 발송 후 재시도 상한은 기기당 2회다. 최종 성공 2·실패 2, 기존 성공 기기와 도중 추가된 기기 재발송 0회였다. |
| 카드 한도 | IP·ID·전체 카운터를 동시에 올리고 있었다. 카드 IP 한도 초과 미캐시 요청 3회를 연속 실행해 카드 전체 카운터가 1에 머무는 것을 확인했다. 다른 IP의 유효 PRO는 원문을 받고 전체 카운터가 2가 됐다. 가격 알림은 기존 접두와 한도를 사용한다. |

### 바꾼 파일

| 파일 | 공유 함수의 운영 호출자와 검증 범위 |
|---|---|
| `src/lib/futuresShock/event.ts`, `inputs.ts`, `run.ts`, `service.ts` | 크론·관리 미리보기 → `processShock` → `runShock`. `storedBackdrop`·`buildShockBackdrop`에서 시세를 읽고 `observedSample`로 첫 표본도 수집한다. `sampleOf`·`triggersFor`는 사건과 발행 직전 신선도를, `storedContext`·`factsAtEvent`는 사건 시점 입력을 제한한다. 수집 재생·거래일 경계·동결 칩·미리보기 읽기 전용·생성 횟수를 시험했다. |
| `src/lib/futuresShock/commentary.ts` | `runShock` → `checkedShock`. 세 언어의 정상·반례·혼합 초안, 약한 근거, 구독별 카드 응답과 정적 렌더를 시험했다. |
| `src/lib/futuresShock/push.ts`, 위 `service.ts` | 발행 직후와 다음 크론의 `drainShockQueue` → `pushShock`. 부분 성공, 15분 경과, 기기별 재시도 상한, 201대 배치 중단·재개를 시험했다. |
| `src/lib/proAlerts/rcVerify.ts` | 카드의 `shockProAccess`, 관심종목 가격 알림 저장 API, `proAlertsService` 발송 재검증 → `verifyProWithRc`. 카드 IP·전체 한도, 유예·캐시, 가격 알림의 기존 한도와 장애 처리를 시험했다. |
| `tests/futuresShock.test.ts`, `RESULT.md` | 게이트 반례와 양성 대조군, 이 보고서. |

### 돌린 시험과 결과

워크트리 루트, Node v20.20.2. 아래 6종 모두 종료 코드 0이다.

```sh
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 TS_NODE_PROJECT=tests/tsconfig.futures-shock.json TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","moduleResolution":"node"}' sh -ec '
for testfile in tests/futuresShock.test.ts tests/futuresShockTidy.test.ts tests/newsPulseArchive.test.ts tests/newsPulsePrompt.test.ts tests/proAlerts.core.test.ts tests/guruLensProAccess.test.ts
do
  node -r ts-node/register/transpile-only -r tsconfig-paths/register "$testfile"
done'
```

지정 TypeScript 검사 오류 0건. 마지막 12시간 경계 시험과 숫자·시세 값 검사 보강 후에는 타입 검사를 켠 급변 브리핑 단독 시험도 통과했다.

```sh
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 node node_modules/typescript/bin/tsc --noEmit --pretty false -p tests/tsconfig.futures-shock.json
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 TS_NODE_PROJECT=tests/tsconfig.futures-shock.json TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","moduleResolution":"node"}' TS_NODE_FILES=true node -r ts-node/register -r tsconfig-paths/register tests/futuresShock.test.ts
git diff --check
git --literal-pathspecs diff --exit-code 9668b56b6 -- 'src/app/[locale]/app-view/dash/FuturesShockCard.tsx' 'src/app/[locale]/app-view/dash/futuresShock.module.css' 'src/app/[locale]/app-view/dash/page.tsx'
```

중간 시험에서 빈 표본의 반환형 오류와 마침표 없이 숫자를 이어 붙인 시험 입력의 기대값 오류를 발견해 수정했다. 최종 공백 검사 통과. 대표 지시 커밋 대비 화면 3개 파일의 차이 0건.

### 남은 위험

- 새 세션 표본을 쓰므로 첫 적용 뒤 서로 다른 두 가격을 모으기 전에는 사건이 생성되지 않는다. 모호한 복합 문장은 보수적으로 제거될 수 있다.
- 운영 시세·실모델·실기기 발송은 미검증이다. 푸시 사건·일별 집계는 메모리 저장소로 시험했고 운영 Redis에서 Lua를 실행하지 않았다. 공급사 수락과 기기별 결과 저장 사이에 프로세스가 끊기면 해당 기기에는 중복 발송 가능성이 남는다.

## 4차 수리 · 2026-12-05

### 결과 요약

`fix/shock-1205`의 `606064860`을 기준으로 네 항목을 수정했다. 아래 수치는 오프라인 시험 결과다. 운영 요청·쓰기·배포·스위치 변경·커밋·푸시는 0회다.

| 항목 | 원인과 확인 결과 |
|---|---|
| NQ 방향 | 방향 검사에서 정산 부호만 읽었다. 같은 시세로 정산 −1.80%와 5분 +2.14% 사건을 각각 만들었다. 세 언어 모두 정산 사건에서는 하락 문장, 단기 사건에서는 상승 문장만 남았다. 각 제목과 NQ 칩도 같은 방향이었다. |
| 칩 신선도 | 공급사 시각이 갱신되고 세션 중 다른 가격이 한 번이라도 있으면 4시간 정지한 ES도 통과했다. ES·VIX·10년물 각각에 수집기가 기록한 실제 가격 변경 시각을 대조한다. 수집 시점에서 정확히 15분 전은 통과했고 1ms 초과와 4시간 정지는 제외됐다. 10년물은 기존 배경 문장에서 확인했다. |
| 세 언어 관찰 대상 | 한 문장이라도 제거한 필드는 언어 간 대조를 건너뛰었다. 제거 후 남은 자리표시자 집합을 비교한다. 한국어에 ES, 영어·일본어에 NQ가 남은 경우 세 언어의 관찰점만 비었고 근거 설명은 유지됐다. 같은 NQ를 두 번 언급한 번역은 보존됐다. |
| 푸시 통계 | 재시도 시점의 기기 목록과 누적 발송 결과를 합산했다. 지금은 첫 발송 전에 전체 수와 대상 기기의 해시·언어·플랫폼을 저장하고, 기기별 마지막 결과로 성공 수를 집계한다. 첫 성공 기기가 빠지고 나머지 한 대가 재시도에 성공한 뒤 **전체 2·대상 2·성공 2·실패 0**이었다. 201대 중 100대 처리 후 중단한 경우에도 도중 추가된 기기 발송은 0건이었다. |

### 바꾼 파일

| 파일 | 운영 호출자와 검증 범위 |
|---|---|
| `src/lib/futuresShock/commentary.ts` | `runShock` → `checkedShock` → `cleanField` → `contradicts`. 단기·정산 사건과 세 언어의 문장 제거·치환을 확인했다. |
| `src/lib/futuresShock/event.ts`, `inputs.ts` | 크론·관리 미리보기의 `processShock` → `runShock` → `storedBackdrop` → `buildShockBackdrop`. `factsAtEvent`의 두 호출자(`runShock`, `checkedShock`)에 같은 변경 시각 검사를 적용했다. 모의 캐시에서 모델 입력까지, 최종 칩과 10년물 배경 문장까지 시험했다. |
| `src/lib/futuresShock/push.ts` | `processShock`의 발행 직후 및 후속 크론 → `drainShockQueue` → `pushShock`. 최초 대상 고정, 재시도, 배치 중단·재개, 사건·일별 성공 집계를 시험했다. |
| `tests/futuresShock.test.ts`, `RESULT.md` | 네 반례와 정상 대조군, 4차 기록. |

### 돌린 시험과 결과

작업트리 루트, Node v20.20.2. 1~3차 오프라인 시험 6종과 추가 반례 통과. 관련 파일 TypeScript 오류 0건, 타입 검사를 켠 단독 시험 통과. 공백 검사 통과, `9668b56b6` 대비 화면 3개 파일 차이 0건. 아래 명령은 각각 종료 코드 0이었다.

```sh
/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 TS_NODE_PROJECT=tests/tsconfig.futures-shock.json TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","moduleResolution":"node"}' sh -ec '
for testfile in tests/futuresShock.test.ts tests/futuresShockTidy.test.ts tests/newsPulseArchive.test.ts tests/newsPulsePrompt.test.ts tests/proAlerts.core.test.ts tests/guruLensProAccess.test.ts
do
  node -r ts-node/register/transpile-only -r tsconfig-paths/register "$testfile"
done'

/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 node node_modules/typescript/bin/tsc --noEmit --pretty false -p tests/tsconfig.futures-shock.json

/usr/bin/lockf -k /tmp/signum-heavy.lock env -i PATH="$PATH" NODE_OPTIONS=--max-old-space-size=3072 TS_NODE_PROJECT=tests/tsconfig.futures-shock.json TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","moduleResolution":"node"}' TS_NODE_FILES=true node -r ts-node/register -r tsconfig-paths/register tests/futuresShock.test.ts

git --literal-pathspecs diff --exit-code 9668b56b6 -- 'src/app/[locale]/app-view/dash/FuturesShockCard.tsx' 'src/app/[locale]/app-view/dash/futuresShock.module.css' 'src/app/[locale]/app-view/dash/page.tsx'
git diff --check
```

### 남은 위험

- 글자로 쓴 숫자의 사실성, 자리표시자에 붙인 설명의 의미 오용, 구독자 ID 소유 확인은 이번 범위 밖이다.
- 운영 Redis·실모델·실기기 발송은 미검증이다. 공급사가 수락한 직후 기기별 결과를 저장하기 전에 중단되면 중복 발송 가능성이 남는다. 기존 방식으로 이미 중단된 사건은 최초 목록 기록이 없어 당시 기기 수의 정확한 복원에 한계가 있다.
