# 인도 Android 선불 결제 3차 수리

## 결과 요약

기준 HEAD `33ed945d1`의 게이트 지적 4건을 작업 트리에서 수리했다. 아래 수치는 외부 통신을 차단한 로컬 앱 렌더와 모의 RevenueCat SDK에서 측정했다.

| 재현 조건 | 원인과 수리 | 측정 결과 |
| --- | --- | --- |
| 선불 상품 재조회 중 × | 비동기 조회 뒤 화면 수명을 확인하지 않았다. 이제 SDK 호출 직전에 카드의 DOM ref와 페이월의 마운트·닫기 ref를 확인한다. | ×로 닫은 다음 조회를 완료해도 선불 구매 0회. 공용 구매 상태와 스토어 진행 상태 모두 해제. |
| 연간 패키지에 7일 선불 매핑 | 월간만 선불을 걸렀다. 정규 플랜과 블프 정가 조회에 같은 필터를 적용했다. 기본 요금제 ID, 선불 옵션, 주간 기간, 비갱신 구독 유형·정가 단계를 검사한다. | 연간 미선택, ₹60 연간 표시 0건. 정규 상품을 섞으면 해당 상품 선택. 1회 도입 할인 뒤 정가가 갱신되는 상품도 선택. |
| 선불 미완료 중 쿠폰 시트 월간 탭 | 차단된 요청에 승인 결과 또는 먼저 시작한 요청의 결과를 반환했다. 이제 별도 결과 `busy`를 반환한다. 시트는 확인 상태를 유지하고 구매 결과 퍼널은 전송을 건너뛴다. | 선불 SDK 1회가 진행 중인 상태에서 추가 월간 SDK 0회, 확인 대기 안내 0건, `buy_ok` 0건. |
| 정규 결제 취소 → 원래 화면으로 → 재취소 | 노출 ref가 카드와 함께 사라졌다. 첫 실제 노출 때 페이월이 소유한 ref에 기록한다. | 정규 취소 2회에 카드 DOM 마운트 1회, `prepaid_shown` 1회. 새 페이월 세션에서는 다시 노출 가능. |

## 바꾼 파일

- 결제·선택·집계 7개. `src/services/{indiaPrepaid,revenueCat,priceOffer}.ts`, `src/lib/app/{proPurchaseState,couponGuide,funnelSchema,funnel}.ts`.
- 화면 8개. `src/components/app/{ProPaywall,IndiaPrepaidCard,CouponGuideSheet,ValueWall,AndroidBfSheet,BlackFridayGate,CancelReasonFlow}.tsx`, `src/components/app/watchlist/ProUpsellSheet.tsx`.
- 시험 5개. `tests/indiaPrepaidSimple.test.ts`, `tests/proPlans.test.ts`, `tests/watchlistAlertPurchase.test.ts`, `tests/uxTimeoutsPaywall.test.cjs`, `tests/trialKeepBf1127.test.ts`. 산출물은 이 보고서 1개다.

**공유 함수 호출자와 영향**

| 경로 | 확인한 호출자와 영향 |
| --- | --- |
| 선불 조회·구매 | `IndiaPrepaidCard`가 조회·구매를 호출하고 `buyIndiaPrepaid`가 구매 직전 같은 조회를 수행한다. 재조회 중 닫히면 SDK와 결과 이벤트를 건너뛴다. SDK 호출 뒤에 닫힌 경우 실제 결제 결과는 종전대로 집계한다. |
| 정규 패키지 선택 | `matchPlanPackage`의 직접 호출자는 `plansFromPackages`, `purchasePro`, `loadExpiredOffer`, `loadAndroidBfPicks`다. 페이월의 기본·대체 목록, 표시 패키지 재검사, 만료·블프 할인에 필터가 적용된다. 독자적으로 상품 ID를 고르던 `storePrices`에도 적용해 `BlackFridayGate`와 `WarmBfGate`의 정가를 검증했다. |
| 일반·할인 구매 차단 | `proPurchaseState.run`의 직접 호출자는 `useProStatus.purchase`와 `purchaseOffer`다. 일반 구매는 `ProPaywall`, `ProUpsellSheet`, `ValueWall`, `CouponGuideSheet`에서 사용한다. 할인 구매는 `ProPaywall`, `AndroidBfSheet`, 그리고 `buyPriceOffer`를 통한 `CancelReasonFlow`·`ProPaywall`에서 사용한다. 차단 시 실패 문구·관문 닫기·블프 정가 전환이 발생하지 않도록 처리했다. `purchaseWithTrialStart`는 성공한 PRO 구매만 이동 대상으로 삼는다. |
| 쿠폰·퍼널 | `runCouponPurchase`의 화면 호출자는 `CouponGuideSheet`다. 차단 시 권한 재조회와 대기 안내를 건너뛴다. `outcomeStage`의 구매·복원 분류는 `trackFunnelOutcome`가 사용하며 `useProStatus`의 일반 구매·할인 구매·복원에서 호출한다. 차단된 구매에만 결과 이벤트가 없고, 실제 승인 후 권한 미반영은 기존 `buy_ok/noent`다. |

## 돌린 시험과 결과

- 지정 Node 22.23.1과 `scripts/run-offline-tests.cjs <파일>`로 결제·쿠폰·복원·관문·광고 보상·퍼널·할인 회귀를 실행했다. 서로 다른 **42/42 파일 최종 통과**. 추가한 블프 정가 시험도 통과했다. 웜 블프 회귀 1개는 기존 `import.meta.url` 때문에 지정 러너가 모듈을 불러오지 못했다. 소스 경로 3곳을 `__dirname` 기준으로 바꾸고 같은 러너에서 통과했다.
- 취소 전 정상 월간 페이월을 로컬 `origin/main` `ff4d26668`과 수리본에서 각각 375×812로 렌더했다. ko **213,518바이트**, en **239,609바이트**, ja **223,323바이트**로 PNG 세 쌍이 각각 일치했다. 같은 렌더에서 위 표의 닫기·연간 오매핑·쿠폰 충돌·재취소도 확인했다.
- 전체 `tsc --noEmit` 1회 종료 0. 전체 검사에서 읽은 뒤 수정한 블프 정가 경로 2파일과 그 의존성은 별도 타입 검사로 종료 0을 확인했다. 부분 검사 최초 임시 설정의 누락 파일 경로를 바로잡았다. 타입 검사는 모두 힙 3072MB, 전체·부분 타입 검사와 회귀 묶음은 각각 `/usr/bin/lockf -k /tmp/signum-heavy.lock`으로 직렬 실행했다.
- 변경 화면 8개의 JSX 텍스트·문자열 속성이 기준 HEAD와 일치했다. 화면 문구, 힌디 사전, 라우팅, CSS 변경 0건. 선불 전용 대기 잠금·타이머·로컬 유예 추가 0건.
- `git diff --check origin/main...HEAD`, `git diff --check origin/main`, 작업 트리 공백 검사 통과. main 대비 변경 파일과 이 보고서의 저장소 비밀값 검사 검출 0건.

## 남은 위험

실제 인도 Play 오퍼링 매핑, 실기기 결제창과 청구 결과는 미확인이다. 수정본은 지정 브랜치의 미커밋 작업 트리에 있다. 운영 호출·배포·패치 생성은 0건이다.
