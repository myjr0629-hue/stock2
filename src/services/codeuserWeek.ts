import { fetchResponseWithDeadline, withinDeadline } from '@/lib/app/requestDeadline';
import { loadCodeuserWeekOffer, type ExpiredOffer } from './revenueCat';

export async function codeuserWeekOn() {
  try {
    const response = await fetchResponseWithDeadline('/api/app/codeuser-week', 1800, { cache: 'no-store' });
    return response.ok && (await response.json()).on === true;
  } catch { return false; }
}

export async function resolveCodeuserWeek(platform: string): Promise<ExpiredOffer | null> {
  if (!await codeuserWeekOn()) return null;
  const offer = await withinDeadline(loadCodeuserWeekOffer, 2500).catch(() => null);
  return offer?.platform === platform ? offer : null;
}
