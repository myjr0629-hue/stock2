import type { CustomerInfo } from '@revenuecat/purchases-capacitor';
import { annualSavePct, type PaywallPlan } from './proPlans';
import { PRO_ENTITLEMENT_ID, PRO_MONTHLY_PRODUCT_ID } from '@/config/iap';
import { dailyShownToday, type MiniStore } from './dailyPaywall';
import { otherSheetToday, trialAnnouncedToday } from './trialAnnounce';
import type { TrialStore } from './trialConsent';
import { localDayKey, TRIAL_KEEP_BF_KEY } from './trialRenewalOff';
import { toTrialSaveLocale, trialEndDateText } from './trialSaveDate';

export const PAID_OFF_KEY = 'signumhq.paidRenewalOff.v1';
/** annual = «갱신 켜진 월간 → 연간» 안내(아이폰 전용) · billing = 결제 실패 유예 중 안내 · 둘 다 없으면 «갱신 꺼짐» 안내 */
export type AnnualSwitch = { price: string; perMonth: string; pct: number };
export type PaidPeriod = { store: TrialStore; period: string; expiresAt: number; annual?: AnnualSwitch; billing?: { productId: string; consent?: true } };

export const ANNUAL_SWITCH_KEY = 'signumhq.annualSwitch.v1';
const DAY = 86_400_000;
/**
 * 월간 → 연간 안내 대상 — 아이폰·갱신 켜진 유료 월간·갱신 1~10일 전.
 * App Store 는 같은 등급·다른 기간의 변경을 «다음 갱신일»부터 적용하므로 갱신이 가까울 때만 말한다.
 * 안드로이드는 월간·연간이 서로 다른 상품이라 구독 화면에서 바꿀 수 없다(따로 사면 이중 결제) → 제외.
 */
export function annualSwitchPeriod(info: Parameters<typeof paidMonthlyPeriod>[0], platform: string, now: number): PaidPeriod | null {
  const target = platform === 'ios' ? paidMonthlyPeriod(info, platform, now, true) : null;
  const left = target ? target.expiresAt - now : 0;
  return target && left > DAY && left <= 10 * DAY ? target : null;
}

/** 금액·월 환산은 스토어 문자열만, 절약률은 기존 결제 화면과 같은 계산. 하나라도 없으면 안내하지 않는다. */
export function annualSwitchValue(plans: readonly PaywallPlan[]): AnnualSwitch | null {
  const monthly = plans.find((p) => p.plan === 'monthly'), annual = plans.find((p) => p.plan === 'annual');
  const pct = annualSavePct(monthly, annual);
  return pct != null && annual?.priceString && annual.pricePerMonthString ? { price: annual.priceString, perMonth: annual.pricePerMonthString, pct } : null;
}
const seenKey = (target: PaidPeriod) => (target.billing ? BILLING_FIX_KEY : target.annual ? ANNUAL_SWITCH_KEY : PAID_OFF_KEY);

export const BILLING_FIX_KEY = 'signumhq.billingFix.v1';
/**
 * 체험 뒤 첫 결제·갱신 결제가 실패했지만 유예 덕분에 PRO 가 아직 살아 있는 사람(월간·연간, 체험·유료 모두).
 * 다시 사는 것이 아니라 결제 수단만 고치면 이어진다. 끝나는 시각은 유예 종료까지.
 */
export function billingFixPeriod(info: Pick<CustomerInfo, 'entitlements'> & Partial<Pick<CustomerInfo, 'subscriptionsByProductIdentifier'>> | null, platform: string, now: number, country?: string | null): PaidPeriod | null {
  const pro = info?.entitlements?.active?.[PRO_ENTITLEMENT_ID];
  if (!pro?.isActive || (pro.billingIssueDetectedAt == null && pro.billingIssueDetectedAtMillis == null) ||
      pro.ownershipType === 'FAMILY_SHARED' || pro.isSandbox !== false) return null;
  const store = pro.store;
  if (!(store === 'APP_STORE' && platform === 'ios' || store === 'PLAY_STORE' && platform === 'android')) return null;
  const ends = [pro.expirationDate, info?.subscriptionsByProductIdentifier?.[pro.productIdentifier]?.gracePeriodExpiresDate]
    .map((value) => Date.parse(value ?? '')).filter(Number.isFinite);
  const expiresAt = Math.max(...ends);
  if (!Number.isFinite(now) || !(now < expiresAt)) return null;
  // 한국 스토어의 체험 → 유료 전환은 따로 동의가 필요하다. 동의가 없어도 스토어는 «결제 문제»로 알려 준다 → 문구를 동의까지 넓힌다
  const consent = pro.periodType?.toUpperCase() === 'TRIAL' && ['KR', 'KOR'].includes(country?.trim().toUpperCase() ?? '');
  return { store, period: `billing:${store}:${expiresAt}`, expiresAt, billing: { productId: pro.productIdentifier.split(':')[0], ...(consent ? { consent: true as const } : {}) } };
}

export function paidMonthlyPeriod(info: Pick<CustomerInfo, 'entitlements' | 'activeSubscriptions'> | null, platform: string, now: number, willRenew = false): PaidPeriod | null {
  const pro = info?.entitlements?.active?.[PRO_ENTITLEMENT_ID];
  if (!pro?.isActive || pro.periodType !== 'NORMAL' || pro.willRenew !== willRenew ||
      pro.ownershipType !== 'PURCHASED' || pro.isSandbox !== false ||
      pro.billingIssueDetectedAt != null || pro.billingIssueDetectedAtMillis != null) return null;
  const store = pro.store;
  if (!(store === 'APP_STORE' && platform === 'ios' || store === 'PLAY_STORE' && platform === 'android')) return null;
  const monthly = PRO_MONTHLY_PRODUCT_ID;
  if (pro.productIdentifier !== monthly && !(store === 'PLAY_STORE' && pro.productIdentifier === monthly + ':monthly')) return null;
  if (store === 'PLAY_STORE' && pro.productPlanIdentifier && pro.productPlanIdentifier !== 'monthly') return null;
  // 관문 12150634 #1: 다른 활성 구독(연간·체험 등)이 함께 있으면 «PRO 이용이 끝나요»가 사실이 아니다 → 이 월간 하나만 활성일 때만.
  const subs = info?.activeSubscriptions;
  if (!Array.isArray(subs) || subs.length !== 1 || !(subs[0] === monthly || subs[0].startsWith(monthly + ':'))) return null;
  const start = Date.parse(pro.latestPurchaseDate);
  const expiresAt = Date.parse(pro.expirationDate ?? '');
  if (!Number.isFinite(now) || !(start <= now && now < expiresAt)) return null;
  return { store, period: `${store}:${start}:${expiresAt}`, expiresAt };
}

// 기존 자동 안내와 같은 기기 현지 날짜. 저장할 수 없으면 실행 때마다 반복하지 않도록 표시하지 않는다.
export function canShowPaid(store: MiniStore, target: PaidPeriod, now: number) {
  try {
    const seen = store.getItem(seenKey(target));
    const today = '|' + localDayKey(now);
    return target.expiresAt > now && (!!target.billing || !seen?.startsWith(target.period + '|')) && !seen?.endsWith(today) &&
      !store.getItem(TRIAL_KEEP_BF_KEY)?.endsWith(today) && !dailyShownToday(store, now) &&
      !trialAnnouncedToday(store, now) && !otherSheetToday(store, now);
  } catch { return false; }
}

export function markPaidShown(store: MiniStore, target: PaidPeriod, now: number) {
  if (!canShowPaid(store, target, now)) return false;
  try {
    const mark = target.period + '|' + localDayKey(now);
    store.setItem(seenKey(target), mark);
    return store.getItem(seenKey(target)) === mark;
  } catch { return false; }
}

export function paidCopy(locale: string, expiresAt: number) {
  const day = trialEndDateText(expiresAt, locale).replace(' (', '(').replace(/ /g, '\u00a0');
  return {
    ko: {
      title: '자동 갱신이 꺼져 있어요',
      body: `PRO 이용이 ${day}에 끝나요. 갱신을 다시 켜면 끊김 없이 이어집니다.`,
      manage: '구독 관리에서 갱신 다시 켜기', close: '닫기',
    },
    en: {
      title: 'Auto-renewal is off',
      body: `Your PRO access ends on ${day}. Turn renewal back on to keep it without a gap.`,
      manage: 'Turn renewal back on in settings', close: 'Close',
    },
    ja: {
      title: '自動更新がオフになっています',
      body: `PROのご利用は${day}に終了します。自動更新をオンに戻すと、そのまま続けてご利用いただけます。`,
      manage: '管理画面で自動更新をオンにする', close: '閉じる',
    },
  }[toTrialSaveLocale(locale)];
}

/** 결제 실패 유예 안내 — 유예 동안 하루 한 번 */
export function billingFixCopy(locale: string, expiresAt: number) {
  const day = trialEndDateText(expiresAt, locale).replace(' (', '(').replace(/ /g, '\u00a0');
  return {
    ko: {
      title: '결제가 완료되지 않았어요',
      body: `스토어에서 구독 결제를 처리하지 못했습니다. PRO는 ${day}까지 그대로 쓸 수 있고, 그 전에 결제 수단을 확인하면 끊김 없이 이어집니다.`,
      manage: '결제 수단 확인하기', close: '닫기',
    },
    en: {
      title: 'Your payment didn’t go through',
      body: `The store couldn’t process your subscription payment. PRO stays on until ${day}. Check your payment method before then to keep it without a gap.`,
      manage: 'Check payment method', close: 'Close',
    },
    ja: {
      title: 'お支払いが完了していません',
      body: `ストアで定期購入のお支払いを処理できませんでした。PROは${day}まで引き続きご利用いただけます。それまでにお支払い方法を確認すると、そのまま続けてご利用いただけます。`,
      manage: 'お支払い方法を確認する', close: '閉じる',
    },
  }[toTrialSaveLocale(locale)];
}

/** 한국 체험이 끝났는데 유료로 이어지지 않은 유예 안내 — 동의 없음과 결제 수단 문제를 앱이 가를 수 없어 둘 다 말한다 */
export function consentFixCopy(locale: string, expiresAt: number) {
  const day = trialEndDateText(expiresAt, locale).replace(' (', '(').replace(/ /g, '\u00a0');
  return {
    ko: {
      title: '유료 전환이 완료되지 않았어요',
      body: `무료 체험이 끝났지만 구독이 이어지지 않았습니다. PRO는 ${day}까지 그대로 쓸 수 있어요. 계속 쓰려면 그 전에 구독 관리에서 유료 전환 동의와 결제 수단을 확인해 주세요.`,
      manage: '구독 관리에서 확인하기', close: '닫기',
    },
    en: {
      title: 'Your subscription hasn’t started',
      body: `Your free trial has ended, but the paid subscription didn’t start. PRO stays on until ${day}. To keep it, open your subscriptions before then, agree to paid renewal and check your payment method.`,
      manage: 'Check in subscriptions', close: 'Close',
    },
    ja: {
      title: '有料への切り替えが完了していません',
      body: `無料体験は終了しましたが、定期購入が続いていません。PROは${day}まで引き続きご利用いただけます。続ける場合は、それまでに定期購入の管理画面で有料への切り替えの同意とお支払い方法をご確認ください。`,
      manage: '管理画面で確認する', close: '閉じる',
    },
  }[toTrialSaveLocale(locale)];
}

export function annualSwitchCopy(locale: string, expiresAt: number, { price, perMonth, pct }: AnnualSwitch) {
  const day = trialEndDateText(expiresAt, locale).replace(' (', '(').replace(/ /g, '\u00a0');
  return {
    ko: {
      title: `연간으로 바꾸면 ${pct}% 절약돼요`,
      body: `1년에 ${price}, 한 달에 ${perMonth}꼴입니다. 지금 이용 기간이 끝나는 ${day}부터 연간으로 결제되고, 이후 1년마다 자동 갱신돼요. 다음 화면에서 SIGNUM HQ를 고른 뒤 연간을 선택하세요.`,
      manage: 'App Store에서 연간으로 바꾸기', close: '닫기',
    },
    en: {
      title: `Save ${pct}% with the annual plan`,
      body: `${price} a year, or ${perMonth} a month. Annual billing starts on ${day}, when your current month ends, and renews every year. On the next screen, choose SIGNUM HQ, then the annual plan.`,
      manage: 'Switch in the App Store', close: 'Close',
    },
    ja: {
      title: `年額プランなら${pct}%お得です`,
      body: `1年で${price}、1か月あたり${perMonth}です。現在の期間が終わる${day}から年額でのお支払いになり、その後は1年ごとに自動更新されます。次の画面でSIGNUM HQを選び、年額プランを選択してください。`,
      manage: 'App Storeで年額に変更', close: '閉じる',
    },
  }[toTrialSaveLocale(locale)];
}
