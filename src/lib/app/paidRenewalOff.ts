import type { CustomerInfo } from '@revenuecat/purchases-capacitor';
import { PRO_ENTITLEMENT_ID, PRO_MONTHLY_PRODUCT_ID } from '@/config/iap';
import { dailyShownToday, type MiniStore } from './dailyPaywall';
import { otherSheetToday, trialAnnouncedToday } from './trialAnnounce';
import type { TrialStore } from './trialConsent';
import { localDayKey, TRIAL_KEEP_BF_KEY } from './trialRenewalOff';
import { toTrialSaveLocale, trialEndDateText } from './trialSaveDate';

export const PAID_OFF_KEY = 'signumhq.paidRenewalOff.v1';
export type PaidPeriod = { store: TrialStore; period: string; expiresAt: number };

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
    const seen = store.getItem(PAID_OFF_KEY);
    const today = '|' + localDayKey(now);
    return target.expiresAt > now && !seen?.startsWith(target.period + '|') && !seen?.endsWith(today) &&
      !store.getItem(TRIAL_KEEP_BF_KEY)?.endsWith(today) && !dailyShownToday(store, now) &&
      !trialAnnouncedToday(store, now) && !otherSheetToday(store, now);
  } catch { return false; }
}

export function markPaidShown(store: MiniStore, target: PaidPeriod, now: number) {
  if (!canShowPaid(store, target, now)) return false;
  try {
    const mark = target.period + '|' + localDayKey(now);
    store.setItem(PAID_OFF_KEY, mark);
    return store.getItem(PAID_OFF_KEY) === mark;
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
