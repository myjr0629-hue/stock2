import { coveringSheet } from '@/lib/app/coveringSheet';
import { gatePaywallSlot } from '@/lib/app/gatePaywall';
import { canShowPaid, paidMonthlyPeriod, type PaidPeriod } from '@/lib/app/paidRenewalOff';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';
import { isStoreFlowActive } from './revenueCat';
import { readTrialRenewalOff } from './trialRenewalOff';

type Snapshot = NonNullable<Awaited<ReturnType<typeof readTrialRenewalOff>>>;

async function paidRenewalOn() {
  try {
    const response = await fetchResponseWithDeadline('/api/app/paid-renewoff', 1800, { cache: 'no-store' });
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
  if (!target || !available(target) || !await paidRenewalOn() || !current()) return null;
  const fresh = await readTrialRenewalOff(true);
  if (!fresh || !current() || !available(target)) return null;
  return paidMonthlyPeriod(fresh.customerInfo, fresh.platform, Date.now())?.period === target.period ? target : null;
}

// 표시 뒤 다른 경로에서 갱신·권한이 바뀌어도 기간 표식은 그대로 둔다.
export function watchPaidRenewal(target: PaidPeriod, close: () => void) {
  const platform = target.store === 'APP_STORE' ? 'ios' : 'android';
  let disposed = false;
  let remove: (() => void) | undefined;
  // 일부 셸은 백그라운드 전환 없이 복귀 이벤트만 보낸다.
  const refresh = async () => {
    if (document.visibilityState !== 'visible') return;
    const fresh = await readTrialRenewalOff(true).catch(() => null);
    if (!disposed && fresh && paidMonthlyPeriod(fresh.customerInfo, fresh.platform, Date.now())?.period !== target.period) close();
  };
  document.addEventListener('app:resume', refresh);
  void import('@revenuecat/purchases-capacitor').then(async ({ Purchases }) => {
    if (disposed) return;
    const id = await Purchases.addCustomerInfoUpdateListener(info => {
      if (!disposed && paidMonthlyPeriod(info, platform, Date.now())?.period !== target.period) close();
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
