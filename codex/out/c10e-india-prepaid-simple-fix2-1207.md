# 인도 Android 선불 결제 2차 수리

## 결과 요약

기준 HEAD는 `6be671cfc`, 비교 대상은 로컬 `origin/main`의 `ff4d26668`이다. 결제 결함 3건을 수리하고 로컬 앱 화면에서 재현 시험을 통과했다. 기존 패치는 작업 트리에서 제거했다. Git이 지정 브랜치의 인덱스 잠금 파일 생성을 거부해 커밋과 HEAD 기준 통과는 미완료다.

| 결함의 원인 | 반영한 동작 | 오프라인 앱 실측 |
| --- | --- | --- |
| 선불 경로가 스토어 진행 상태만 올려 내 종목 한도 시트의 공용 구매 상태가 비어 있었다. | 선불 시작과 동시에 공용 구매 상태를 올리고 결제·권한 확인이 끝나면 `finally`에서 해제한다. 중간 PRO 알림도 이 상태를 해제하지 않는다. | 최초 월간 취소 뒤 선불 1회. 응답 전 한도 시트를 다시 열어 월간 버튼을 누른 뒤 추가 월간 구매 0회. 선불 응답 뒤 버튼 활성 확인. |
| 월간 판별기가 패키지 유형 또는 상품 ID 접두사만 보고 주간 선불을 골랐다. | 두 판별 경로 모두 후보에서 선불 요금제 ID, 기본 옵션의 선불 표시, 상품·기본 옵션의 주간 기간을 제외한다. | 현재 오퍼링에 주간 선불만 공급했을 때 취소 전 화면에 ₹60 표시 0건, 구매 버튼 비활성. 혼합 오퍼링에서는 정규 월간을 선택했다. |
| Android의 패키지 구매가 패키지 ID로 매핑을 다시 찾아 카드 표시 때와 다른 상품을 살 수 있었다. | 구매 직전 인도 스토어·오퍼링·표시 가격과 기본 옵션을 재확인한다. 브리지가 읽는 상품 ID와 기본 요금제 ID, 선불·기간 조건을 확인한 뒤 카드에 보관한 옵션 객체를 그대로 `purchaseSubscriptionOption`에 전달한다. | 카드 표시 뒤 같은 패키지 ID를 자동 갱신으로 교체했다. 탭 뒤 SDK 구매 0회, 카드 닫힘, `prepaid_hidden_mismatch` 1회. |
| 추적 중인 결과 패치의 문맥 줄 10곳에 후행 공백이 있었다. | `codex/out/c10d-india-prepaid-simple-fix-1207.patch`를 작업 트리에서 제거했다. | `git diff --check origin/main` 종료 0. 현재 `git diff --check origin/main...HEAD`는 기존 패치 때문에 종료 2. |

이번 수리에서 추가·수정한 화면 문구 0개. 선불 대기용 타이머·로컬 유예·저장소 추가 0개.

## 바꾼 파일

- 제품 5개. `src/config/iap.ts`, `src/lib/app/proPurchaseState.ts`, `src/services/revenueCat.ts`, `src/services/indiaPrepaid.ts`, `src/components/app/IndiaPrepaidCard.tsx`.
- 시험 5개. `tests/indiaPrepaidSimple.test.ts`, `tests/proPlans.test.ts`, `tests/watchlistAlertPurchase.test.ts`, `tests/uxTimeoutsPaywall.test.cjs`, `tests/expiredOffer.test.ts`.
- 산출물 2개. 기존 결과 패치 삭제, 이 보고서 추가.

**공유 함수의 호출자와 영향**

- `matchPlanPackage`의 직접 호출자는 `plansFromPackages`, `purchasePro`, `loadExpiredOffer`, `loadAndroidBfPicks`다. 월간 후보 제외가 페이월 가격, 일반 구매, 만료 할인과 Android 블프 월간 선택에 적용된다. `proPlans`, `expiredOffer`, `androidBf1124`, `bfPaywall1126` 회귀가 통과했다.
- `runPrepaid`의 호출자는 `buyIndiaPrepaid`, 선불 조회·구매의 화면 호출자는 `IndiaPrepaidCard`다. 기존 일반·할인 구매와 PRO 확인은 `useProStatus`에서 `run`·`confirm`을 호출한다. 선불 진행 중 일반 구매 진입을 막고, 일반 결제의 기존 권한 대기 처리는 유지한다.
- 공용 상태를 직접 읽거나 구독하는 곳은 `useProStatus`, `WatchlistHost`, `useOneStock`, `HardGatePaywall`, `useHardGateReward`, `priceOffer`, `ValueWall`, `FirstRunTrialPaywall`, `TrialAnnounceGate`, `DailyPaywallGate`, `BlackFridayGate`, `AndroidBfGate`, `WarmBfGate`, `PromoAskGate`, `TrialPushOptInGate`다. 훅에서 반환한 `purchasePending`을 직접 쓰는 화면은 `ProPaywall`, `ProUpsellSheet`, `CancelReasonFlow`다. 결제·복귀·관문·광고 보상·할인·푸시·퍼널 회귀에 포함했다.

## 돌린 시험과 결과

- 지정 Node 22.23.1과 `scripts/run-offline-tests.cjs`로 서로 다른 시험 파일 **40/40 최종 통과**. 첫 실행 39개 중 2개가 실패했다. 만료 할인 시험의 SDK 호출 위치 기대값에 승인된 선불 경로를 추가하고, 새 한도 시트 시험에 모의 화면 주소를 설정했다. 두 파일과 블프 회귀 1개가 후속 실행에서 통과했다.
- 실제 시트·페이월 컴포넌트와 모의 SDK를 로컬 WebView에 연결해 표의 세 화면 시나리오를 실측했다. 별도 서비스 시험에서 서로 다른 객체로 같은 매핑을 다시 공급한 뒤 구매 인자가 처음 표시한 옵션과 참조까지 동일함을 확인했다. 가상 60초 지연 중 복귀 동기화 0회, 중복 구매 0회도 통과했다.
- 네트워크를 차단한 로컬 앱 렌더에서 정상 월간 상품을 공급하고 취소 전 PNG를 새로 생성했다. `origin/main`과 수리본의 375×812 PNG는 ko **213,518바이트**, en **239,609바이트**, ja **223,323바이트**로 세 쌍 모두 바이트 단위로 일치했다.
- 전체 `tsc --noEmit` 1회, 지정 Node 힙 3072 MB, 종료 0. 전체 타입 검사와 회귀 묶음은 각각 `/usr/bin/lockf -k /tmp/signum-heavy.lock`으로 직렬 실행했다.
- 작업 트리의 main 대비 변경 파일과 이 보고서에서 저장소 비밀값 검사 패턴 검출 0건. 운영 호출과 실결제는 수행하지 않았다.

## 남은 위험

지정 브랜치에서 `git add`가 `index.lock: Operation not permitted`로 종료 128이었다. 작업 트리에 수리본과 패치 삭제가 남아 있으며 현재 HEAD에는 기존 패치가 포함돼 있다. 실제 인도 Play 상품 매핑과 청구 결과는 미확인이다.
