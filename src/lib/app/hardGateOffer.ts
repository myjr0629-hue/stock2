import type { PlanId } from '@/config/iap';
import type { FunnelPlatform, FunnelSrc, FunnelStage } from './funnelSchema';

type Option = { freePhase?: unknown; isBasePlan?: boolean };
type Product = { defaultOption?: Option | null; subscriptionOptions?: readonly Option[] | null };

// 한 번 누른 상품과 옵션 상태를 같은 카운터에 보존한다. SDK 식별자·가격은 읽지 않는다.
export function hardGateOfferEvent(plan: PlanId, trialShown: boolean, platform: FunnelPlatform, product: Product) {
  if (plan === 'lifetime' || platform === 'web') return null;
  const stage = `hg_${plan}_${trialShown ? 'trial' : 'price'}` as const satisfies FunnelStage;
  let src: FunnelSrc = 'hard_gate';
  if (platform === 'android') {
    const option = product.defaultOption;
    if (option?.freePhase) src = 'hg_opt_trial';
    else {
      const hasFree = product.subscriptionOptions?.some(o => o.freePhase);
      if (option?.isBasePlan) src = hasFree ? 'hg_opt_base_free' : 'hg_opt_base_none';
      else src = hasFree ? 'hg_opt_other_free' : 'hg_opt_other_none';
    }
  }
  return { stage, src };
}

export function hardGateCancelStage(ms: number) {
  if (ms < 2000) return 'hg_cancel_lt2';
  return ms <= 10000 ? 'hg_cancel_2to10' : 'hg_cancel_gt10';
}
