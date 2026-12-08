// ★12/9 c29 — iOS 코드 창에서 PRO 없이 돌아왔을 때, 코드 창을 연 결제 화면이 아직 떠 있으면 새 시트 대신 그 화면이 안에서 받는다.
//   취소 가능 이벤트: 받은 화면이 preventDefault()(= 받음) 하고 «코드가 안 됐나요? 대신 n일 무료» 한 줄 + 체험 버튼 스크롤 + cm_inline 계측.
//   보내는 쪽: components/app/CodeMissTrialHost(자격·가격·PRO 를 방금 다시 확인한 뒤) · 받는 쪽: components/app/ProPaywall(체험 화면일 때만)
export const CODE_MISS_INLINE_EVENT = 'signum:ios-code-miss-inline';
/** 계정 등급이 PRO 로 바뀌었다 — 받은 화면은 안내를 거둔다 */
export const CODE_MISS_INLINE_CLEAR_EVENT = 'signum:ios-code-miss-inline-clear';

/** 보내는 쪽이 방금 다시 받은 플랜별 체험 일수(가격 문자열 있는 상품만) */
export type CodeMissInlineDetail = { startedAt: number; trials: { plan: string; product: string; trialDays: number }[] };   // product = 스토어 상품 식별자(같은 상품일 때만 비교)
