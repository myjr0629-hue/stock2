# 실적 전날 푸시의 대상과 계측

## 대상 수 판독

배포 후 아래 GET으로 각각 뉴욕과 서울·도쿄 회차를 모의한다. 각 응답에서 `ko`·`en`·`ja`의 `ios`·`android` 여섯 값을 더하면 해당 회차의 대상 수다. 언어와 시간대는 서로 독립적이다.

```sh
curl -q -fsS -H "Authorization: Bearer ${CRON_SECRET}" 'https://www.signumhq.com/api/cron/earnings-eve-push?dry=1&at=2026-12-17T00:00:00Z'
curl -q -fsS -H "Authorization: Bearer ${CRON_SECRET}" 'https://www.signumhq.com/api/cron/earnings-eve-push?dry=1&at=2026-12-17T10:00:00Z'
```

MU 2026-12-17 미국 장 마감 후 카드 기준 KST 발송 가능 회차는 12/17 02~06시, 08~23시와 12/18 00~01시의 매 정시다. 12/17 07시는 마감 푸시 금지 창이다. 뉴욕 09시, 시카고 10시, 덴버 11시, LA 12시, 서울·도쿄 19시다. 다른 회차는 KST에서 9시간을 뺀 UTC 시각을 `at`에 넣는다.

크론은 매시 정각에 실행된다. 기기 현지 발표 전날 19시대에만 발송하며 기기 시간대가 없으면 언어에 따라 서울·도쿄·뉴욕을 쓴다. 일반 실행은 `earn-eve-push:on`이 1일 때만 카드를 읽는다. `dry=1`은 스위치가 꺼져도 읽기만 한다. `at`은 dry에서만 허용하며 생략하면 현재 회차다. 현재 저장본과 잔여 TTL을 사용하므로 이후 카드·동의·실행·결제·발송에 따라 실제 수는 달라질 수 있다.

## 대상과 중복 방지

- SIGNUM iOS·Android 등록에서 `preferences.promo === true`인 기기만 대상으로 한다. 기본 동의 지역 Android도 미설정이면 제외한다. 마스터 알림 또는 시스템 권한이 꺼졌거나 마지막 실행이 24시간 미만인 기기도 제외한다. 마지막 실행 기록이 없으면 다른 조건으로 판단한다.
- 앱은 대상 정보를 추가로 수집하지 않는다. 토큰이 일치하는 기존 서버 기록에서 검증된 체험이나 가격 알림의 기기·고객별 PRO 권한이 유효한 경우에만 제외한다. 근거가 없는 유료 기기나 동일인의 다른 기기는 받을 수 있다.
- 관심 종목에 발표 종목이 있거나 `SIG_KEYS.sent`에 같은 기기·종목·발표일의 `earnings_d1` 기록이 있으면 제외한다. 기존 신호 장부는 읽기만 한다.
- 발송 직전 등록 원본·스위치·기존 기록을 다시 검사하고 기기별 실적 이벤트와 기존 공지 7일 기록 `ANN_KEYS.dev`만 함께 예약한다. 전송 실패나 응답 유실 때도 예약을 유지한다. dry는 같은 조건을 읽기만 하며 스위치를 무시한다.
- 기존 신규 D+1과 주간 미리보기는 공지 7일 기록을 읽지 않았다. 두 경로 모두 이 값이 `earn`인 기기를 제외한다. 다른 공지 값은 기존대로 통과한다. 신규 기본·확장은 예약 시점에, 주간은 대상 구성 시점에 확인한다.
- 공지·체험·만료 복귀·블프는 잔여 TTL로 7일 이내 여부를 확인한다. 야간 기능 안내는 영구 기기 기록과 최근 ET 일별 통계를 함께 본다. 기존 신규 D+1은 종목 기록이 없어 14일 후보 범위 보호를 유지한다.
- 주간 미리보기는 전송기가 성공을 반환한 기기 해시·종목·발표일을 14일간 보관한다. 일치하는 기록만 차단한다. 기존 언어별 완료·잠금, 실패·미시도, 기록 도입 전 발송은 차단 근거가 없다. 기록 실패는 `weekly-history-failed`로 알리며 기존 주간 완료 처리와 통계는 유지한다.

## 관문 재현 시험

- 일본 Android에서 홍보 동의 미설정과 불리언이 아닌 값은 모의·실발송 대상 모두 0건이다.
- 앱의 연결 수집 훅·API·저장 모듈이 없고, 기존 기기 자료만 조회하는지 확인했다. 다른 기기의 체험이나 조회 후에 생긴 권한까지 제외한다는 보장은 없다.
- 아테네 19시 실적 푸시 후 관심 종목을 추가해도 43분 뒤 신규 D+1은 건너뛴다. 서울 일요일 19시 월요일 장전 실적 푸시 후 67분 뒤 주간 미리보기도 건너뛴다.
- 같은 발표의 기존 신호 기록, 등록 변경과 관심 종목 추가를 발송 전에 검사한다. 전송 성공·실패 모두 신호 장부를 바꾸지 않는다.

## 공유 코드 영향과 시험

| 변경 지점 | 호출자와 영향 | 로컬 검증 |
| --- | --- | --- |
| `readOneStockCard` | `OneStockCard`의 API와 새 크론이 같은 후보를 읽는다. API 응답과 캐시 정책은 유지한다. | oneStock1206, oneStockGateFix1206, weeklyPreview |
| `verifyProWithRc` | 실적 크론 전용 분기를 제거해 기존 구현으로 복원했다. app/watchlist/alerts, proAlertsService, futuresShock/read의 검증은 그대로다. | proAlerts.core, proAlerts.run, futuresShock |
| `runEarnEve` | earnings-eve-push GET에서만 호출한다. 크론 인증은 경로에 남기고, 대상 판단은 기존 서버 기록으로 한정한다. | earningsEvePush, signals.plan, signals.run |
| `runNewbieD1` | newbie-d1-push GET에서만 호출한다. 실적 예약이 있으면 기본·확장 모두 발송 횟수를 쓰지 않는다. | newbieD1Run, return2D1Wide |
| `weeklyStockSentKey` | weekly-preview-push GET이 성공한 발표별로 기록하고 earningsEve가 발송 직전에 확인한다. 주간 문구·순위와 공용 `planPush`는 유지한다. 주간 경로에서만 실적 예약 기기를 뺀다. | weeklyPreview, earningsEvePush |
| `trackFunnel`, `/api/funnel-hit` | 앱 레이아웃의 탭, ProPaywall·hardGateReach의 관문 열림, revenueCat의 체험 시작에만 경유 정보를 붙인다. 원래 출처와 버전 합계는 유지한다. | funnel, playRetryFunnel1216, hardGateAll1130, earningsEvePush |
| `campaignMarks`, `NEWBIE_LIFETIME` | nightFeature와 runNewbieD1이 쓰는 기존 제한 시간을 실적 발송에서도 사용한다. | nightFeaturePush, newbieD1Run, return2D1Wide |
| `saveCampaignStats` | 주간·야간 호출은 그대로다. 새 캠페인은 매번 sent·fail·tap 세 필드를 함께 저장해 누적 스냅샷을 유지한다. | weeklyPreview, nightFeaturePush, earningsEvePush |

`trackFunnel` 참조 파일은 아래와 같다. 경유 조건에 해당하지 않는 화면·푸시·비콘은 원래 요청을 유지한다. 모든 화면을 기기에서 개별 실행한 결과는 아니다.

- `src/app/[locale]/app-view`의 `dash/FuturesShockCard.tsx`, `guardian/news/page.tsx`, `layout.tsx`, `settings/page.tsx`, `today/page.tsx`
- `src/components/app`의 `AndroidBfGate.tsx`, `AndroidBfSheet.tsx`, `AppFirstRunOnboarding.tsx`, `BlackFridayGate.tsx`, `BlackFridaySheet.tsx`, `CancelReasonFlow.tsx`, `CancelReasonSheet.tsx`, `CodeMissTrialHost.tsx`, `CouponGuideSheet.tsx`, `Day0TrialPaywall.tsx`, `ExistingHardGate.tsx`, `FirstRunTrialPaywall.tsx`, `FirstRunValueStep.tsx`, `FollowEarning.tsx`, `HardGatePaywall.tsx`, `IndiaPrepaidCard.tsx`, `OneStockCard.tsx`, `PaidRenewalOffSheet.tsx`, `ProPaywall.tsx`, `PromoAskGate.tsx`, `PromoAskSheet.tsx`, `TodayPicksCard.tsx`, `TrialConsentNotice.tsx`, `TrialPushOptInGate.tsx`, `TrialPushOptInSheet.tsx`, `TrialReminderLine.tsx`, `TrialRenewalOffNotice.tsx`, `ValueWall.tsx`, `WarmBfGate.tsx`, `useHardGateAdPass.ts`, `useHardGateReward.ts`, `useOneStock.ts`, `useOneStockAutoOpen.ts`, `usePlayRetry.ts`, `useReverse24Offer.tsx`
- `src/lib/app`의 `bfPushTap.ts`, `funnel.ts`, `funnelBeacon.ts`, `hardGate.ts`, `hardGateReach.ts`, `redeem.ts`, `return2.ts`, `reviewBeacon.ts`
- `src/services`의 `priceOffer.ts`, `revenueCat.ts`
