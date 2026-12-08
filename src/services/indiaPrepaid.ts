import type { SubscriptionOption } from '@revenuecat/purchases-capacitor';
import { INDIA_PREPAID_BASE_PLAN_ID, PRO_MONTHLY_PRODUCT_ID } from '@/config/iap';
import { isAppInForeground } from '@/lib/native/appActivity';
import { shellPlatform } from '@/lib/app/legalOneTap';
import type { PrepaidHiddenReason, PrepaidSkipReason } from '@/lib/app/funnelSchema';
import { proPurchaseState, recheckApprovedPurchase } from '@/lib/app/proPurchaseState';
import { isProFromCustomerInfo, isPurchaseCancelled, isStoreFlowActive, withStoreFlow } from './revenueCat';

export type IndiaPrepaidOffer = { option: SubscriptionOption; priceString: string };

const storeProductId = `${PRO_MONTHLY_PRODUCT_ID}:${INDIA_PREPAID_BASE_PLAN_ID}`;

function isPrepaidWeek(option?: SubscriptionOption | null): option is SubscriptionOption {
  return option?.productId === PRO_MONTHLY_PRODUCT_ID && option.id === INDIA_PREPAID_BASE_PLAN_ID &&
    option.storeProductId === storeProductId && option.isBasePlan === true &&
    option.isPrepaid === true && option.billingPeriod?.iso8601 === 'P1W';
}

export async function loadIndiaPrepaid(): Promise<IndiaPrepaidOffer | PrepaidSkipReason | Exclude<PrepaidHiddenReason, 'mismatch'> | 'prepaid_hidden_mismatch' | null> {
  if (shellPlatform() !== 'android') return null;
  // The cancelled purchase already configured RevenueCat.
  const { Purchases } = await import('@revenuecat/purchases-capacitor');
  const { countryCode } = await Purchases.getStorefront();
  if (!countryCode.trim()) return 'error';
  if (!['IN', 'IND'].includes(countryCode.trim().toUpperCase())) return 'not_in';
  const { all } = await Purchases.getOfferings();
  const offering = all.india_prepaid;
  if (!offering) return 'no_offering';
  const pkg = offering.availablePackages.find(p => p.identifier === 'india_prepaid_7d');
  if (!pkg) return 'no_package';
  const product = pkg.product;
  if (product?.identifier !== storeProductId || product.currencyCode !== 'INR' || !product.priceString?.trim() ||
      !isPrepaidWeek(product.defaultOption) || (product.subscriptionPeriod != null && product.subscriptionPeriod !== 'P1W')) {
    return 'prepaid_hidden_mismatch';
  }
  return { option: product.defaultOption, priceString: product.priceString };
}

type PrepaidOutcome = 'prepaid_success' | 'prepaid_cancel' | 'prepaid_pending' | 'prepaid_pending_ent' | 'prepaid_error' | 'prepaid_hidden_mismatch';

export function buyIndiaPrepaid(shown: IndiaPrepaidOffer, stillOpen: () => boolean) {
  if (isStoreFlowActive() || proPurchaseState.getSnapshot()) return null;
  return refreshAndPurchase();

  async function refreshAndPurchase(): Promise<PrepaidOutcome | null> {
    try {
      const { Purchases } = await import('@revenuecat/purchases-capacitor');
      const current = await loadIndiaPrepaid();
      if (!stillOpen() || !isAppInForeground() || isStoreFlowActive()) return null;
      if (!current || typeof current === 'string' || current.priceString !== shown.priceString ||
          !isPrepaidWeek(shown.option)) return 'prepaid_hidden_mismatch';

      return await proPurchaseState.runPrepaid(() => withStoreFlow<PrepaidOutcome>(async () => {
        const { customerInfo } = await Purchases.purchaseSubscriptionOption({ subscriptionOption: shown.option });
        if (isProFromCustomerInfo(customerInfo)) return 'prepaid_success';
        const pro = await recheckApprovedPurchase(async () => {
          const { refreshProAfterRedeem } = await import('@/lib/app/redeem');
          return refreshProAfterRedeem('sheet');
        });
        return pro ? 'prepaid_success' : 'prepaid_pending_ent';
      }));
    } catch (error) {
      if (String((error as { code?: unknown } | null)?.code) === '20') return 'prepaid_pending';
      return isPurchaseCancelled(error) ? 'prepaid_cancel' : 'prepaid_error';
    }
  }
}
