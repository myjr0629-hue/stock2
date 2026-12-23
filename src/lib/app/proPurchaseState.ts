import type { PurchaseOutcome } from '@/services/revenueCat';
import { withinDeadline } from './requestDeadline';

/** 스토어 승인 뒤 권한 조회에만 기존 15초 상한을 적용한다. */
export async function recheckApprovedPurchase(recheck: () => Promise<boolean>): Promise<boolean> {
  try { return await withinDeadline(recheck, 15_000); }
  catch { return false; }
}

/** 두 구매 화면·재마운트 사이에도 유지한다. 승인된 구매는 권한 확인 전까지 재구매하지 않는다. */
export function createProPurchaseState() {
  let pending: 'standard' | 'prepaid' | null = null;
  let flight: Promise<PurchaseOutcome> | null = null;
  const listeners = new Set<() => void>();
  const publish = (value: typeof pending) => {
    pending = value;
    listeners.forEach((f) => f());
  };
  const confirm = () => { if (pending === 'standard') publish(null); };
  return {
    getSnapshot: () => pending !== null,
    subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    confirm,
    runPrepaid<T>(purchase: () => Promise<T>): Promise<T> | null {
      if (pending || flight) return null;
      publish('prepaid');
      return (async () => {
        try { return await purchase(); }
        finally { publish(null); }
      })();
    },
    run(purchase: () => Promise<PurchaseOutcome>, recheck: (onProInfo?: PurchaseOutcome['onProInfo']) => Promise<boolean>): Promise<PurchaseOutcome> {
      if (pending || flight) return Promise.resolve({ ok: false, isPro: false, busy: true });
      publish('standard');
      flight = Promise.resolve().then(async () => {
        try {
          const result = await purchase();
          if (!result.ok || result.isPro) { confirm(); return result; }
          // 기존 쿠폰 경로의 읽기 재확인(즉시·3초·8초)만 사용. 복원·재구매는 호출하지 않는다.
          const { onProInfo, ...outcome } = result;
          const pro = await recheckApprovedPurchase(() => recheck(onProInfo));
          if (pro) { confirm(); return { ...outcome, isPro: true, ...(result.sandbox ? { sandbox: true } : {}) }; }
          // 쿠폰 시트의 추가 조회에서 처음 권한이 확인될 수 있다.
          return result;
        } catch {
          confirm();
          return { ok: false, isPro: false };
        } finally { flight = null; }
      });
      return flight;
    },
  };
}

export const proPurchaseState = createProPurchaseState();
