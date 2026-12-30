import { coveringSheet } from '@/lib/app/coveringSheet';
import { gatePaywallSlot } from '@/lib/app/gatePaywall';
import { annualSwitchPeriod, annualSwitchValue, billingFixPeriod, canShowPaid, paidMonthlyPeriod, type PaidPeriod } from '@/lib/app/paidRenewalOff';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';
import { isStoreFlowActive, rawProOffers } from './revenueCat';
import { readTrialRenewalOff } from './trialRenewalOff';

type Snapshot = NonNullable<Awaited<ReturnType<typeof readTrialRenewalOff>>>;

async function switchOn(path: string) {
  try {
    const response = await fetchResponseWithDeadline(path, 1800, { cache: 'no-store' });
    return response.ok && (await response.json()).on === true;
  } catch { return false; }
}

export function paidSheetBlocked() {
  return coveringSheet() || gatePaywallSlot.busy() || isStoreFlowActive() || proPurchaseState.getSnapshot();
}

function available(target: PaidPeriod) {
  return !paidSheetBlocked() && canShowPaid(localStorage, target, Date.now());
}

export async function preparePaidRenewal(snapshot: Snapshot, current: () => boolean): Promise<PaidPeriod | null> {
  const target = paidMonthlyPeriod(snapshot.customerInfo, snapshot.platform, Date.now());
  if (!target || !available(target) || !await switchOn('/api/app/paid-renewoff') || !current()) return null;
  const fresh = await readTrialRenewalOff(true);
  if (!fresh || !current() || !available(target)) return null;
  return paidMonthlyPeriod(fresh.customerInfo, fresh.platform, Date.now())?.period === target.period ? target : null;
}

/** 갱신 켜진 아이폰 월간 → 연간 안내. 스위치·스토어 가격·새 읽기가 모두 맞을 때만. */
export async function prepareAnnualSwitch(snapshot: Snapshot, current: () => boolean): Promise<PaidPeriod | null> {
  const found = annualSwitchPeriod(snapshot.customerInfo, snapshot.platform, Date.now());
  if (!found) return null;
  const probe: PaidPeriod = { ...found, annual: { price: '', perMonth: '', pct: 0 } };
  if (!available(probe) || !await switchOn('/api/app/annual-switch') || !current()) return null;
  const annual = annualSwitchValue(await rawProOffers().catch(() => []));
  if (!annual || !current()) return null;
  const fresh = await readTrialRenewalOff(true);
  if (!fresh || !current() || !available(probe)) return null;
  return annualSwitchPeriod(fresh.customerInfo, fresh.platform, Date.now())?.period === found.period ? { ...found, annual } : null;
}

/** 스토어 국가 — 못 읽으면 null(예전 결제 수단 문구 그대로) */
async function storeCountry(): Promise<string | null> {
  try {
    const { Purchases } = await import('@revenuecat/purchases-capacitor');
    return await Promise.race([
      Purchases.getStorefront().then((r) => r.countryCode ?? null),
      new Promise<null>((resolve) => { setTimeout(() => resolve(null), 2000); }),
    ]);
  } catch { return null; }
}

/** 결제 실패 유예 중 → 결제 수단 안내. 같은 스위치(paid-renewoff), 새 읽기로 한 번 더 확인. */
export async function prepareBillingFix(snapshot: Snapshot, current: () => boolean): Promise<PaidPeriod | null> {
  const target = billingFixPeriod(snapshot.customerInfo, snapshot.platform, Date.now());
  if (!target || !available(target) || !await switchOn('/api/app/paid-renewoff') || !current()) return null;
  const fresh = await readTrialRenewalOff(true);
  if (!fresh || !current() || !available(target)) return null;
  const country = await storeCountry();
  if (!current() || !available(target)) return null;
  const found = billingFixPeriod(fresh.customerInfo, fresh.platform, Date.now(), country);
  return found?.period === target.period ? found : null;
}

// 표시 뒤 다른 경로에서 갱신·권한이 바뀌어도 기간 표식은 그대로 둔다.
export function watchPaidRenewal(target: PaidPeriod, close: () => void) {
  const platform = target.store === 'APP_STORE' ? 'ios' : 'android';
  const periodOf = (info: Snapshot['customerInfo'], on: string) => (target.billing
    ? billingFixPeriod(info, on, Date.now()) : paidMonthlyPeriod(info, on, Date.now(), !!target.annual))?.period;
  let disposed = false;
  let remove: (() => void) | undefined;
  // 일부 셸은 백그라운드 전환 없이 복귀 이벤트만 보낸다.
  const refresh = async () => {
    if (document.visibilityState !== 'visible') return;
    const fresh = await readTrialRenewalOff(true).catch(() => null);
    if (!disposed && fresh && periodOf(fresh.customerInfo, fresh.platform) !== target.period) close();
  };
  document.addEventListener('app:resume', refresh);
  void import('@revenuecat/purchases-capacitor').then(async ({ Purchases }) => {
    if (disposed) return;
    const id = await Purchases.addCustomerInfoUpdateListener(info => {
      if (!disposed && periodOf(info, platform) !== target.period) close();
    });
    remove = () => { void Purchases.removeCustomerInfoUpdateListener({ listenerToRemove: id }).catch(() => {}); };
    if (disposed) remove();
  }).catch(() => { /* 일시적인 SDK 오류는 갱신 여부를 확인한 것으로 보지 않는다. */ });
  return () => {
    disposed = true;
    document.removeEventListener('app:resume', refresh);
    remove?.();
  };
}
