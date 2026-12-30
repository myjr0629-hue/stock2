// ============================================================================
// 체험 만료자 «첫 달 할인» 오퍼 (2026-11-12) — 순수 모듈(화면·서비스·시험이 같이 쓴다)
// ----------------------------------------------------------------------------
// 무엇: 어제(11/11) 넣은 «체험 만료 뒤 첫 실행 1회 페이월»(lib/app/trialExpired) «안에서만» 월간 첫 1개월 할인 카드를 하나 더 보인다.
//   스토어 설정(11/12 생성):
//     · 애플 — 월간(com.signumhq.app.pro.monthly) 프로모션 오퍼 `expired_50_1m` · PAY_AS_YOU_GO 1개월 · 175개 지역 약 50% 가격점
//       (RevenueCat 이 서명 — iOS «In-App Purchase Key» 등록됨). 사용 = getPromotionalOffer → purchaseDiscountedPackage.
//     · Play — 월간 기본 요금제 monthly 의 «개발자 결정» 오퍼 `expired-50-1m` · 1개월 단일 결제 50% · 태그 rc-ignore-offer
//       (RevenueCat 의 기본 옵션 자동 선택에서 빠진다 → 일반 purchasePackage 는 계속 정가). 사용 = purchaseSubscriptionOption.
//   그 뒤는 정가 자동 갱신. 가격·할인율·갱신가는 전부 «스토어가 준 값»으로만 그린다(여기서 만들지 않는다).
// 대상(전부 참일 때만, 불확실하면 «안 보인다»):
//   · 만료 페이월 대상(trialExpiredNotice — 활성 권한·활성 구독 없음 · TRIAL · 갱신 끔 · 시험/가족/결제 문제 아님 · 같은 스토어 · 14일 안)
//   · 과거 결제 0 — 1회 결제 거래(nonSubscriptionTransactions) 0 · 산 적 있는 상품이 그 체험 상품 하나뿐 ·
//     그 구독의 첫 구매일 = 이번 체험 시작일(앞선 유료 기간 없음). 필드가 없거나 모양이 다르면 «모름» = 대상 아님.
//   · 1인 1회: 한 번 쓰면 다음부터 권한이 TRIAL 이 아니다(유료 기간) → 위 판정에서 빠진다. 페이월 자체도 체험 기간당 1회.
//   · iOS 는 애플 서명(getPromotionalOffer)이 실제로 나올 때만 — 스토어가 자격 없음이라 하면 카드 없음.
// ============================================================================
import type { CustomerInfo, PurchasesPackage, PurchasesStoreProductDiscount, SubscriptionOption } from '@revenuecat/purchases-capacitor';
import { PRO_ANNUAL_PRODUCT_ID, PRO_ENTITLEMENT_ID, PRO_MONTHLY_PRODUCT_ID } from '@/config/iap';

/** 애플 프로모션 오퍼 식별자(ASC offerCode) */
export const EXPIRED_OFFER_IOS_ID = 'expired_50_1m';
/** Play 개발자 결정 오퍼 ID — RevenueCat 옵션 id 는 «기본요금제:오퍼» */
export const EXPIRED_OFFER_PLAY_ID = 'expired-50-1m';
export const EXPIRED_OFFER_PLAY_OPTION_ID = `monthly:${EXPIRED_OFFER_PLAY_ID}`;
/** RevenueCat 기본 옵션 자동 선택에서 빼는 태그 — Play 콘솔 오퍼에 붙어 있어야 한다(없으면 일반 결제에 할인이 샐 수 있어 카드도 안 그린다) */
export const RC_IGNORE_OFFER_TAG = 'rc-ignore-offer';
/** 첫 구매일과 이번 체험 시작일의 허용 차 — 같은 거래면 두 값이 같다. 시각 표기 반올림만 허용(5분).
 *  (관문 11121040: 36시간 허용은 체험 하루 전 유료 구매를 «결제 0»으로 볼 수 있었다 → 좁혔다. 어긋나면 노출 안 함) */
const SAME_PURCHASE_MS = 5 * 60 * 1000;

type Info = Partial<Pick<CustomerInfo, 'entitlements' | 'allPurchasedProductIdentifiers' | 'nonSubscriptionTransactions' | 'activeSubscriptions'>>;

const baseProduct = (id: unknown) => (typeof id === 'string' ? id.split(':')[0] : '');

/**
 * 과거 결제 0 인 «체험만 끝난» 고객인가 — 만료 페이월 판정(trialExpiredNotice)이 이미 참인 고객에게만 부른다.
 * 하나라도 모르면 false(노출 안 함).
 */
export function expiredOfferEligible(info: Info | null | undefined): boolean {
  if (!info) return false;
  if (info.entitlements?.active?.[PRO_ENTITLEMENT_ID]) return false;
  if (!Array.isArray(info.activeSubscriptions) || info.activeSubscriptions.length > 0) return false;
  const pro = info.entitlements?.all?.[PRO_ENTITLEMENT_ID];
  if (!pro || pro.isActive !== false || pro.periodType !== 'TRIAL' || pro.willRenew !== false || pro.isSandbox === true) return false;
  return hasOnlyTrialPurchases(info, pro);
}

/** iOS 관문 — 애플 프로모션 오퍼는 «구독한 적 있는» 사람만 받을 수 있다. 무료 코드·스토어 체험이 끝났고
 *  결제 이력이 없는 사람만(만료 할인과 같은 이력 판정). 무료 코드는 REPLACE_INTRO_OFFERS 무료 체험이라 TRIAL 로 온다.
 *  INTRO 는 받지 않는다 — 월간에 유료 PAY_AS_YOU_GO 오퍼 코드가 있어 «첫 달 할인을 이미 낸 사람»일 수 있다(검토 12101018). */
function iosLapsedEligible(info: Info): boolean {
  const pro = info.entitlements?.all?.[PRO_ENTITLEMENT_ID];
  if (!pro || pro.store !== 'APP_STORE' || pro.isActive !== false || pro.willRenew !== false || pro.isSandbox === true) return false;
  if (pro.periodType !== 'TRIAL') return false;
  // 결제 문제 표식은 보지 않는다 — 위에서 권한이 이미 끝난 사람만 남았고, 한국은 유료 전환 동의가 없을 때도 이 표식이 붙는다(12/30)
  if (pro.ownershipType === 'FAMILY_SHARED') return false;
  return hasOnlyTrialPurchases(info, pro);
}

/** 관문은 구매 이력이 완전히 비었거나 기존 만료 할인과 같은 무료 체험 이력만 허용한다(iOS 는 끝난 무료 이력만, 12/10). */
export function gateOfferEligible(info: Info | null | undefined, platform: 'android' | 'ios' = 'android'): boolean {
  const active = info?.entitlements?.active;
  const all = info?.entitlements?.all;
  if (!info || !active || typeof active !== 'object' || Array.isArray(active) || Object.keys(active).length ||
      !all || typeof all !== 'object' || Array.isArray(all)) return false;
  if (!Array.isArray(info.activeSubscriptions) || info.activeSubscriptions.length) return false;
  if (platform === 'ios') return iosLapsedEligible(info);
  const pro = all[PRO_ENTITLEMENT_ID];
  // 체험 이력이 있으면 기존 만료 할인 자격 판정을 그대로 쓴다(결제 문제 기록 제외 등 동일).
  // 기존 만료 화면(trialExpiredNotice)이 따로 빼는 결제 문제·가족 공유·다른 스토어 체험도 똑같이 뺀다.
  if (pro) return expiredOfferEligible(info) && !pro.billingIssueDetectedAt && pro.ownershipType !== 'FAMILY_SHARED' && pro.store === 'PLAY_STORE';
  return Object.keys(all).length === 0 && [info.allPurchasedProductIdentifiers, info.nonSubscriptionTransactions]
    .every(list => Array.isArray(list) && list.length === 0);
}

export function hasOnlyTrialPurchases(info: Info, pro: CustomerInfo['entitlements']['all'][string]): boolean {
  // 평생(1회 결제) 등 구독 아닌 결제가 하나라도 있으면 «결제 이력 있음»
  if (!Array.isArray(info.nonSubscriptionTransactions) || info.nonSubscriptionTransactions.length > 0) return false;
  // 산 적 있는 상품 = 이번 체험 상품 하나뿐(월간 또는 연간). 다른 상품이 있으면 그 상품을 유료로 썼을 수 있다
  const trialProduct = baseProduct(pro.productIdentifier);
  if (trialProduct !== PRO_MONTHLY_PRODUCT_ID && trialProduct !== PRO_ANNUAL_PRODUCT_ID) return false;
  const bought = info.allPurchasedProductIdentifiers;
  if (!Array.isArray(bought) || bought.length === 0) return false;
  if (!bought.every((id) => baseProduct(id) === trialProduct)) return false;
  // 그 구독의 첫 구매 = 이번 체험 시작(앞에 유료 기간이 붙어 있지 않다)
  const first = Date.parse(pro.originalPurchaseDate ?? '');
  const latest = Date.parse(pro.latestPurchaseDate ?? '');
  if (!Number.isFinite(first) || !Number.isFinite(latest) || Math.abs(latest - first) > SAME_PURCHASE_MS) return false;
  return true;
}

/** 화면이 그리는 값(스토어 문자열만) — 할인율은 두 스토어 숫자로 계산(내림, 5~95% 밖이면 null = 배지 없음) */
export type ExpiredOfferView = {
  kind?: 'codeuser_week';
  /** 첫 1개월 가격 — 스토어 현지 문자열 */
  priceString: string;
  /** 그 뒤 매월 정가 — 스토어 현지 문자열 */
  regularPriceString: string;
  pct: number | null;
};

/** 스토어 준비 결과 — iOS 는 할인 정의, 안드는 옵션. 서명(iOS)은 서비스가 따로 받는다 */
export type ExpiredOfferPick = ExpiredOfferView & (
  | { platform: 'ios'; pkg: PurchasesPackage; discount: PurchasesStoreProductDiscount }
  | { platform: 'android'; pkg: PurchasesPackage; option: SubscriptionOption }
);

export function discountPct(offer: number, regular: number): number | null {
  if (!(offer > 0) || !(regular > 0) || offer >= regular) return null;
  const pct = Math.floor((1 - offer / regular) * 100 + 1e-9);
  return pct >= 5 && pct <= 95 ? pct : null;
}

const isMonthly = (unit: unknown, n: unknown) => String(unit).toUpperCase() === 'MONTH' && n === 1;
/** RECURRENCE_MODE — 브리지가 숫자(1·2·3)나 이름 문자열로 줄 수 있어 둘 다 받는다 */
const mode = (m: unknown) => (m === 1 || m === 'INFINITE_RECURRING' ? 'inf' : m === 2 || m === 'FINITE_RECURRING' ? 'fin' : m === 3 || m === 'NON_RECURRING' ? 'once' : null);

/**
 * 월간 패키지에서 할인 오퍼를 «정확히» 찾는다(식별자·기간 1개월·1회·정가보다 싼 값). 없거나 모양이 다르면 null — 카드 없음.
 *   iOS: product.discounts 의 expired_50_1m. 안드: subscriptionOptions 의 monthly:expired-50-1m(rc-ignore-offer 태그 필수, 가격 2단계).
 */
export function pickExpiredOffer(pkg: PurchasesPackage | null | undefined, platform: string): ExpiredOfferPick | null {
  const p = pkg?.product;
  if (!pkg || !p || baseProduct(p.identifier) !== PRO_MONTHLY_PRODUCT_ID) return null;
  if (platform === 'ios') {
    const d = (p.discounts ?? []).find((x) => x?.identifier === EXPIRED_OFFER_IOS_ID);
    if (!d || d.cycles !== 1 || !isMonthly(d.periodUnit, d.periodNumberOfUnits)) return null;
    if (typeof d.price !== 'number' || typeof p.price !== 'number' || !d.priceString || !p.priceString) return null;
    if (!(d.price > 0) || !(d.price < p.price)) return null;
    return { platform: 'ios', pkg, discount: d, priceString: d.priceString, regularPriceString: p.priceString, pct: discountPct(d.price, p.price) };
  }
  if (platform === 'android') {
    const o = (p.subscriptionOptions ?? []).find((x) => x?.id === EXPIRED_OFFER_PLAY_OPTION_ID);
    if (!o || o.isBasePlan || !Array.isArray(o.tags) || !o.tags.includes(RC_IGNORE_OFFER_TAG)) return null;
    const phases = o.pricingPhases ?? [];
    if (phases.length !== 2) return null;
    const [intro, full] = phases;
    const once = mode(intro.recurrenceMode) === 'once' || (mode(intro.recurrenceMode) === 'fin' && intro.billingCycleCount === 1); // 단일 결제 1개월(또는 1회 할인 반복)
    if (!once || !isMonthly(intro.billingPeriod?.unit, intro.billingPeriod?.value)) return null;
    if (mode(full.recurrenceMode) !== 'inf' || !isMonthly(full.billingPeriod?.unit, full.billingPeriod?.value)) return null; // INFINITE_RECURRING 월간 정가
    const a = intro.price?.amountMicros, b = full.price?.amountMicros;
    if (typeof a !== 'number' || typeof b !== 'number' || !(a > 0) || !(a < b)) return null;
    if (!intro.price.formatted || !full.price.formatted || intro.price.currencyCode !== full.price.currencyCode) return null;
    // 정가 단계가 페이월 월간 카드의 값(기본 요금제)과 같아야 한다 — 다르면 고지가 어긋나므로 안 그린다
    if (typeof p.price === 'number' && Math.abs(b / 1e6 - p.price) > 0.005 * Math.max(1, p.price)) return null;
    return { platform: 'android', pkg, option: o, priceString: intro.price.formatted, regularPriceString: full.price.formatted, pct: discountPct(a, b) };
  }
  return null;
}

const isFreeWeek = (unit: string, count: number) => (unit === 'WEEK' && count === 1) || (unit === 'DAY' && count === 7);

export function pickCodeuserWeek(pkg: PurchasesPackage | null | undefined, platform: string): ExpiredOfferPick | null {
  const p = pkg?.product;
  if (!pkg || !p || baseProduct(p.identifier) !== PRO_MONTHLY_PRODUCT_ID || !(p.price > 0) || !p.priceString || !p.currencyCode) return null;
  const view = { kind: 'codeuser_week' as const, regularPriceString: p.priceString, pct: null };
  if (platform === 'ios') {
    const d = p.discounts?.find(d => d.identifier === 'codeuser_free_1w');
    if (!d || d.cycles !== 1 || d.price !== 0 || !d.priceString || !isFreeWeek(d.periodUnit, d.periodNumberOfUnits)) return null;
    return { ...view, platform, pkg, discount: d, priceString: d.priceString };
  }
  if (platform !== 'android') return null;
  const option = p.subscriptionOptions?.find(o => o.id === 'monthly:codeuser-free-1w');
  if (!option || option.isBasePlan || !option.tags?.includes(RC_IGNORE_OFFER_TAG) || option.pricingPhases?.length !== 2) return null;
  const [free, full] = option.pricingPhases;
  if (!isFreeWeek(free.billingPeriod.unit, free.billingPeriod.value) || free.price.amountMicros !== 0 || !free.price.formatted ||
      !(mode(free.recurrenceMode) === 'once' || (mode(free.recurrenceMode) === 'fin' && free.billingCycleCount === 1))) return null;
  if (mode(full.recurrenceMode) !== 'inf' || !isMonthly(full.billingPeriod.unit, full.billingPeriod.value) ||
      full.price.amountMicros !== Math.round(p.price * 1e6) || !full.price.formatted || full.price.currencyCode !== p.currencyCode ||
      free.price.currencyCode !== p.currencyCode) return null;
  return { ...view, platform, pkg, option, priceString: free.price.formatted, regularPriceString: full.price.formatted };
}

export function codeuserWeekCopy(locale: string) {
  if (locale === 'ko') return { name: '7일 더 무료로 계속', period: '7일', terms: (p: string) => `7일 무료 후 월 ${p}에 자동 갱신됩니다. 기기의 구독 관리 화면에서 언제든 해지할 수 있어요.` };
  if (locale === 'ja') return { name: 'さらに7日間無料で続ける', period: '7日間', terms: (p: string) => `7日間無料、その後は月額${p}で自動更新されます。端末の定期購読設定からいつでも解約できます。` };
  return { name: 'Continue free for 7 more days', period: '7 days', terms: (p: string) => `After 7 free days, renews automatically at ${p}/month. Cancel anytime from your device’s subscription settings.` };
}

type Loc = 'ko' | 'en' | 'ja';
const COPY: Record<Loc, {
  name: string;
  badge: (pct: number) => string;
  firstMonth: string;
  then: (regular: string) => string;
  fine: (price: string, regular: string) => string;
}> = {
  ko: {
    name: '월간 첫 달 할인',
    badge: (pct) => `${pct}% 할인`,
    firstMonth: '첫 달',
    then: (r) => `이후 월 ${r} 자동 갱신`,
    fine: (p, r) => `첫 1개월은 ${p}, 이후 매월 ${r}에 자동 갱신됩니다. 언제든 해지할 수 있고, 해지하면 남은 기간까지 이용됩니다. 해지는 기기의 구독 관리 화면에서 합니다.`,
  },
  en: {
    name: 'First month',
    badge: (pct) => `${pct}% off`,
    firstMonth: '1st month',
    then: (r) => `Then ${r}/mo`,
    fine: (p, r) => `${p} for the first month, then ${r} every month until you cancel. Renews automatically. Cancel anytime; access continues until the period ends. Cancel from your device’s subscription settings.`,
  },
  ja: {
    name: '月額・初月割引',
    badge: (pct) => `${pct}%オフ`,
    firstMonth: '初月',
    then: (r) => `以降は月${r}で自動更新`,
    fine: (p, r) => `最初の1か月は${p}、以降は毎月${r}で自動更新されます。いつでも解約でき、期間終了までご利用いただけます。解約は端末の定期購読設定から行えます。`,
  },
};
export function expiredOfferCopy(locale: string) {
  return COPY[locale === 'ko' ? 'ko' : locale === 'ja' ? 'ja' : 'en'];
}
