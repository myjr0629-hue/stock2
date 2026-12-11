import { fetchResponseWithDeadline, withinDeadline } from '@/lib/app/requestDeadline';
import { loadCodeuserWeekOffer, type ExpiredOffer } from './revenueCat';

export async function codeuserWeekOn() {
  try {
    const response = await fetchResponseWithDeadline('/api/app/codeuser-week', 1800, { cache: 'no-store' });
    return response.ok && (await response.json()).on === true;
  } catch { return false; }
}

// false keeps the old flow. On iOS, a missing signature suppresses the replacement card.
export async function resolveCodeuserWeek(platform: string): Promise<ExpiredOffer | null | false> {
  if (!await codeuserWeekOn()) return false;
  const offer = await withinDeadline(loadCodeuserWeekOffer, 2500).catch(() => null);
  if (offer?.platform === platform) return offer;
  return platform === 'android' ? false : null;
}
