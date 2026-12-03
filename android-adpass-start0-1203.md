# 안드로이드 관문 광고 하루 이용 · 2026-12-03

## 결과 요약

**안드로이드 관문의 쿠폰 경유 결제에서 취소 후 광고 버튼이 가려지는 경로를 재현하고 수리했다.** 일반 구매 버튼에서는 Android·iOS 모두 취소 후 결제 잠금이 풀렸다. 운영 안드로이드 보임 16건·시작 0건 중 쿠폰 경유 건수는 확인할 수 없다.

| 구분 | 근거 |
| --- | --- |
| 운영 관측 | 운영 세션 제공 12/3 13:4x KST, 최근 2일. 안드 기존 관문 13→0·신규 3→0, iOS 기존 6→8·신규 4→0. 이번 작업의 운영 HTTP 요청은 0건이다. |
| 보임의 의미 | `src/components/app/useHardGateReward.ts:22`, `:36`에서 제안 자격이 생기면 해당 마운트에서 당일 한 번 기록한다. 시트 겹침·스크롤 위치·버튼 활성 여부는 검사하지 않는다. `src/lib/app/hardGateAdPass.ts:40`에서 당일 결제 취소와 반복 관문 노출 모두 자격을 준다. |
| 확인한 차단 경로 | 관문에서 쿠폰 안내를 열고 Play 구매를 취소하면 `src/services/revenueCat.ts:313`이 당일 자격을 기록한다. 수정 전 `CouponGuideSheet.tsx`는 취소 때 확인 체크만 풀고 열린 채 남았다. 안내의 전체 화면 오버레이는 10060이고 아래 페이월은 10050이다. 아래 버튼이 렌더돼도 위 시트가 탭을 받는다. 근거는 `src/components/app/CouponGuideSheet.tsx:125`, `:154`, `src/components/app/ProPaywall.module.css:11`, `src/components/app/ProPaywall.tsx:876`이다. |
| 일반 구매 취소 | 안드 SDK의 중첩 취소 플래그와 iOS 취소 코드는 `src/services/revenueCat.ts:56`에서 인식한다. 취소 반환 시 같은 파일 `:322`의 `finally`가 스토어 카운터를 내리고, `src/lib/app/proPurchaseState.ts:25`가 pending을 해제한다. `src/components/app/ProPaywall.tsx:611`에서 화면 busy도 해제한다. 복원·할인 구매에도 카운터를 내리는 `finally`가 있다(`revenueCat.ts:338`, `:394`). |

## 바꾼 파일

| 파일·줄 | 수리와 적용 범위 |
| --- | --- |
| `src/components/app/CouponGuideSheet.tsx:136` | 신규·기존 관문에서 연 쿠폰 구매를 명시적으로 취소하면 안내 시트를 닫고 원래 관문으로 돌아간다. 판단 기준은 관문 출처이므로 하루 이용 스위치가 꺼진 관문도 같은 자리로 복귀한다. 설정 등 다른 진입점에서는 재확인할 수 있다. 직접 호출자는 `src/components/app/CouponGuideHost.tsx:30` 한 곳이다. |
| `src/components/app/useHardGateReward.ts:61` | 시작 전 차단을 `hg_adpass_fail`에 기록한다. 첫 차단 조건 순서대로 `blocked_attempt`(이미 시작), `blocked_ineligible`(렌더 시 자격 없음), `blocked_day`(ET 날짜 변경), `blocked_offer`(탭 시 당일 자격 소멸), `blocked_pending`(공유 구매 대기), `blocked_store_flow`(스토어 작업 진행)다. 훅 호출자는 `HardGatePaywall.tsx:61`, 버튼 연결은 `ProPaywall.tsx:877`, 호스트는 `AppFirstRunOnboarding.tsx:673`과 `ExistingHardGate.tsx:97`이다. |
| `src/lib/app/funnelSchema.ts:162` | 기존 관문 실패 단계에서만 6개 사유를 추가 허용한다. 호출자는 비콘 `funnelBeacon.ts:62`, 수집기 `api/funnel-hit/route.ts:63`, 구매·복원 결과 `funnelSchema.ts:171`이다. 구매·복원은 기존 코드 규칙을 쓴다. |
| `scripts/mkt-funnel.js:206`, `:364` | 이미 읽은 일별 코드 데이터를 합산해 플랫폼/사유별 건수를 한 줄에 출력한다. 기존 저장 형식에 관문 출처가 없어 신규·기존 합계로 표시한다. |
| `tests/couponGuideSheet.test.ts:188`, `tests/hgAdpass1130.test.ts:144` | 쿠폰 경유 취소와 일반 관문 구매 취소, 버튼 활성·시작 순서, 차단 사유 전송·집계를 검증한다. 화면 문구·스타일과 보상 지급 코드는 수정하지 않았다. |

## 돌린 시험과 결과

모든 시험과 전체 타입 검사는 `/usr/bin/lockf -k /tmp/signum-heavy.lock`으로 직렬 실행했다. 스토어·광고 SDK와 퍼널 저장소는 로컬 대역을 사용했다.

| 시험 | 결과 |
| --- | --- |
| 수정 전 대조 | 기준 커밋 `414e3357d`의 쿠폰 시트에 새 회귀 시험을 적용하자 신규 관문 취소 후 닫기 호출이 기대 1회·실제 0회로 실패했다. 수정 후 신규·기존 모두 1회로 통과했다. |
| 관문·광고·쿠폰·퍼널 5개 시험 파일 | Node 시험 러너 기준 30/30 통과, 건너뜀 0. `hgAdpass1130`, `couponGuideSheet`, `funnel`, `hardGate1128`, `hardGateAll1130`. |
| Android·iOS 일반 취소 | 두 플랫폼 × 두 관문에서 SDK 응답 대기 중 store flow와 pending이 참이었다. 앱 복귀 뒤 SDK 취소를 전달하자 둘 다 거짓, 광고 버튼 활성, 시트 inert 없음, 광고 호출 시점에 start 정확히 1회였다. |
| 보상 및 계측 | 광고 미공급 시 실패 기록, 진행 수 유지, 이용권 미발급. 6개 차단 코드와 기존 `unavailable`의 비콘→수집기 보존, 플랫폼별 집계 한 줄 통과. |
| 전체 타입·변경 검증 | `tsc --noEmit --incremental false` 종료 0, 진단 0건. `git diff --check` 통과. |

## 남은 위험

- 운영 16건에는 탭 여부나 어느 시트가 맨 위였는지 연결할 자료가 없다. 특히 일반 관문 구매 취소 계측 1건을 쿠폰 경유 취소로 귀속할 수 없다. 실기기 터치·작은 화면 잘림은 미확인이다. 기존 시트에는 `max-height: 88vh`와 세로 스크롤이 있다(`src/components/app/ProPaywall.module.css:32`).
- 새 코드 분해표는 `start()`에 도달한 탭의 차단만 센다. 비활성 버튼·다른 시트에 닿은 탭·미탭은 구분할 수 없다. 이전 기간의 차단 사유도 소급 집계할 수 없다.
- 커밋·푸시·배포·운영 쓰기 없이 작업 브랜치에 보관했다. 지정한 Documents 출력 경로는 이 세션의 쓰기 허용 범위 밖이어서 이 보고서를 작업공간에 저장했다.
