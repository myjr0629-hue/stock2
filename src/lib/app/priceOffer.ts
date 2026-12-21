import { fetchResponseWithDeadline } from './requestDeadline';

const STATE = 'signumhq.priceOffer.v1';
export type PriceOfferSrc = 'trial_off' | 'trial_expired_offer' | 'gate_exit_offer' | 'codeuser_week';

export function priceOfferState(): string | null {
  try { return localStorage.getItem(STATE); } catch { return null; }
}

export function rememberPriceTrial(key: string) {
  try {
    if (priceOfferState() !== 'shown|' + key) localStorage.setItem(STATE, 'pending|' + key);
  } catch { /* 1회 보장이 불가능하면 표시하지 않는다 */ }
}

export function claimPriceOffer(key: string): boolean {
  try {
    if (priceOfferState() !== 'pending|' + key) return false;
    localStorage.setItem(STATE, 'shown|' + key);
    return priceOfferState() === 'shown|' + key;
  } catch { return false; }
}

/** 조회 실패는 null. 구매·복귀 시에는 true일 때만 진행한다. */
export async function priceOfferOn(): Promise<boolean | null> {
  try {
    const r = await fetchResponseWithDeadline('/api/app/price-offer', 2200, { cache: 'no-store' });
    if (!r.ok) return null;
    const { on } = await r.json();
    return typeof on === 'boolean' ? on : null;
  } catch { return null; }
}

export function priceOfferCta(locale: string, price: string) {
  if (locale === 'ko') return `첫 달 ${price}에 구독`;
  if (locale === 'ja') return `初月${price}で登録`;
  return `Subscribe for ${price} for the first month`;
}
