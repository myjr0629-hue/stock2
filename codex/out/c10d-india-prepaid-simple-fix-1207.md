# 인도 Android 7일 선불 결제 수리

## 결과 요약

게이트 지적 5건을 수리했다. 기준 HEAD는 `7efb89dd5`, 직계 부모와 원격 main은 모두 `ff4d26668`이다. 재배치할 커밋 차이는 없었다. Git이 fetch·rebase 메타데이터의 잠금 파일 생성을 거부해 작업 트리에 수리본을 두고 원격 main에 바로 적용할 패치를 작성했다. 커밋 없음. [main 기준 패치](./c10d-india-prepaid-simple-fix-1207.patch)

| 지적 | 확인한 원인 | 반영 결과 |
| --- | --- | --- |
| 재탭 | 30초 타이머와 카드 언마운트가 SDK 응답 전에 버튼 상태를 해제했다. | 공용 스토어 상태를 구독하고 구매 진입 때 동기적으로 확인한다. 카드와 페이월이 재마운트돼도 진행 중이면 버튼이 비활성이다. |
| 권한 판정 | 성공 응답에서 활성 PRO를 읽지 않았다. | 응답에 활성 PRO가 있으면 성공이다. 비어 있으면 일반 구매와 같은 `refreshProAfterRedeem('sheet')`와 권한 조회용 15초 상한을 사용한다. 재확인 결과가 참이면 `prepaid_success`, 그 밖은 `prepaid_pending_ent`로 집계한 뒤 카드를 닫는다. Play 자체 결제 대기 응답은 기존 `prepaid_pending`이다. |
| 상품 검증 | 상품 ID와 통화만으로 기간·갱신 조건을 구별할 수 없었다. | 인도 Android에서 지정 패키지·상품 ID·INR·표시 가격을 확인한다. 구매에 사용할 기본 옵션의 상품 ID·선불 여부·P1W를 검사하고, 상품 기간도 제공되면 일치해야 한다. 불일치 시 `prepaid_hidden_mismatch`를 기록한다. |
| 복귀 동기화 | 선불 결제가 공용 스토어 카운터를 올리지 않았다. | SDK 호출 전 카운터를 올리고 권한 판정이 끝나면 `finally`에서 내린다. 결제 중 복귀 동기화는 건너뛴다. |
| 광고 후 결제 | 보상 후 성공 집계가 `buy_ok`에만 연결돼 있었다. | `prepaid_success`도 같은 24시간 창의 `rw_buy`로 연결한다. 두 성공 경로가 겹쳐도 한 번만 집계한다. |

추가한 앱 표시 문구 0개. 선불 대기용 저장소·유예 타이머 추가 0개. 원격 ref 조회는 2026-12-07 18:23:23 KST, HTTP 200이었다. [Git 원격 ref 조회 주소](https://github.com/myjr0629-hue/stock2.git/info/refs?service=git-upload-pack)

## 바꾼 파일

수리 기준 HEAD 대비 제품·집계 10개, 시험 5개다. main 기준 패치는 기존 선불 기능을 포함해 18개 파일이다.

- `scripts/mkt-funnel.js`
- `src/components/app/IndiaPrepaidCard.tsx`
- `src/components/app/ProPaywall.tsx`
- `src/hooks/useProStatus.ts`
- `src/lib/app/adUnlockScope.ts`
- `src/lib/app/funnelBeacon.ts`
- `src/lib/app/funnelSchema.ts`
- `src/lib/app/proPurchaseState.ts`
- `src/services/indiaPrepaid.ts`
- `src/services/revenueCat.ts`
- `tests/adUnlockScope1120.test.ts`
- `tests/annualTrialDefault1128.test.ts`
- `tests/couponSubscribe.test.ts`
- `tests/indiaPrepaidSimple.test.ts`
- `tests/uxTimeoutsPaywall.test.cjs`

### 공용 코드의 호출자와 영향

- `useProStatus`의 실사용자 11곳을 확인했다. `ProPaywall`이 새 스토어 상태를 읽는다. 설정, `NativeAppProvider`, `TrialAnnounceGate`, `DailyPaywallGate`, `FirstRunTrialPaywall`, `ProUpsellSheet`, `AndroidBfSheet`, `CancelReasonFlow`, `ValueWall`, `CouponGuideSheet`도 이 훅을 사용해 스토어 상태가 바뀔 때 갱신될 수 있다. 일반 구매·복원·쿠폰·관문·광고·시트 회귀를 돌렸다.
- 선불 조회와 구매의 앱 호출자는 `IndiaPrepaidCard`다. 공용 카운터의 기존 사용자 `foregroundProSync`, `HardGatePaywall`, `useHardGateReward`, `useOneStock`도 선불을 진행 중인 결제로 인식한다. 복귀 동기화·관문·광고 패스·종목 게이트 시험으로 확인했다.
- 권한 재확인 상한을 공유하는 호출자는 일반·할인 구매를 처리하는 `proPurchaseState.run`과 `buyIndiaPrepaid`다. 일반 경로의 기존 승인 대기 처리와 시간 상한은 구매 회귀에서 확인했다.
- `rewardFollowUp`의 앱 호출자는 `trackFunnel`이다. 새 퍼널 단계는 `funnel-hit`의 스키마와 운영 조회 스크립트에 반영했다. 보상 중복 방지와 클라이언트·조회 스크립트 단계 목록 일치를 시험했다.

## 돌린 시험과 결과

- 네트워크가 차단된 로컬 앱 렌더에서 모의 Play 응답을 실제로 60.05초 이상 보류했다. 카드 닫기·재열기·재탭 후 선불 SDK 호출 1회, 선불 탭 집계 1회였다. 페이월 재마운트 때도 정가 버튼이 비활성이었고, 늦은 응답의 성공 집계는 1회였다.
- 지정 Node 22.23.1과 `scripts/run-offline-tests.cjs`로 결제·관문·퍼널 등 서로 다른 35개 시험 파일이 최종 통과했다. 가상 60초 재탭, 빈 권한의 재확인 성공·대기, 카드 닫기 순서, 상품 불일치 미노출·계측, 결제 중 복귀 동기화 0회, 광고 후 24시간 집계 중복 방지를 포함한다.
- 첫 회귀에서 실패한 시험 2개는 시험 코드의 원인을 수정해 각각 재실행했다. 연간 체험 시험은 열림 이벤트를 발생시키는 layout effect를 건너뛰고 있었고, 쿠폰 시험은 공용 카운터 사용처를 3곳으로 고정하고 있었다. 두 시험 모두 통과했다.
- 전체 `tsc --noEmit`은 `/usr/bin/lockf -k /tmp/signum-heavy.lock` 단독 실행, Node 힙 3072 MB, 종료 0이었다. 대형 회귀도 같은 잠금을 사용했다.
- `node --check scripts/mkt-funnel.js`, `git diff --check`, main 기준 `git diff --check`, main 인덱스에서 `git apply --cached --check` 통과. 패치·보고서 비밀값 패턴 검출 0건.

취소 전 페이월을 동일한 모의 Android 스토어 응답으로 각각 렌더한 PNG 비교 결과다. 각 쌍은 375×812이며 모든 바이트가 일치했다.

| 언어 | PNG 바이트 | main과 수리본의 SHA-256 |
| --- | ---: | --- |
| ko | 213518 | `869d86a79f08fd6d937cb5061722bb8ec985ccf5339a2841b224b89f69936935` |
| en | 239609 | `6903981b122565fdb08ff9e91b93a98d811aaff801878cc7b72f4a9b04c82b3a` |
| ja | 223323 | `9629e528d82f48f01edde9cc99ee3282bf2545bfe50cf55c4b654ddb629f0f73` |

통과한 시험 파일은 다음과 같다.

`adUnlockScope1120.test.ts`, `androidBf1124.test.ts`, `annualTrialDefault1128.test.ts`, `cancelReason.test.ts`, `cancelReasonManage.test.ts`, `cancelReasonSheet.test.ts`, `couponGuideSheet.test.ts`, `couponSubscribe.test.ts`, `dailyPaywall1123.test.ts`, `expiredOffer.test.ts`, `firstRunReach1120.test.ts`, `funnel.test.ts`, `gatePaywall.test.ts`, `gateValue1204.test.ts`, `guruLensSharedPro.test.ts`, `hardGate1128.test.ts`, `hardGateAll1130.test.ts`, `hardGateReach1207.test.ts`, `hgAdpass1130.test.ts`, `hgDelay1130.test.ts`, `hgOffer1129.test.ts`, `indiaPrepaidSimple.test.ts`, `oneStock1206.test.ts`, `oneStockGateFix1206.test.ts`, `paywallButtonHeight.test.ts`, `paywallStoreStates.test.ts`, `paywallTrialScreen1119.test.ts`, `priceOffer1204.test.ts`, `purchaseCancel.test.ts`, `trialAnnounce1116.test.ts`, `trialOffer1116.test.ts`, `trialStartWatchlist.test.ts`, `uxTimeoutsPaywall.test.cjs`, `warmBf1124.test.ts`, `watchlistAlertPurchase.test.ts`

## 남은 위험

실제 인도 Play 상품 설정, 청구, RevenueCat 권한 전파 시간은 미확인이다. SDK 구매 응답이 계속 오지 않으면 같은 앱 세션의 구매 버튼은 요청대로 비활성 상태를 유지한다.
