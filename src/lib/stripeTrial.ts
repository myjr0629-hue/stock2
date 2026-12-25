// 웹 PRO·ELITE 7일 무료 체험 — 앱(스토어 체험 7일)과 같은 조건 (2026-12-26 대표 «스트라이프 작업·매출 극대화»)
//   처음 구독하는 계정에만 한 번. 카드는 받고, 7일 안에 해지하면 청구되지 않는다.
//   화면(요금 페이지)과 결제 세션이 같은 날수를 쓰도록 상수를 여기 하나만 둔다.
export const WEB_TRIAL_DAYS = 7;

export type TrialProfile = { stripe_customer_id?: string | null; stripe_subscription_id?: string | null } | null | undefined;

/** 웹에서 구독한 적이 있는 계정인가. 해지해도 user_profiles 의 Stripe 고객 ID 는 남는다(웹훅 upsertTier 가 빈 값으로 덮지 않음). */
export function hadWebSubscription(p: TrialProfile): boolean {
    return !!(p && (p.stripe_customer_id || p.stripe_subscription_id));
}
