import { Redis } from '@upstash/redis';
import { getAuthoritativeCache } from '@/services/redisClient';
import { cardData, type Locale, type Shock } from './event';

export const LATEST = 'futures:shock:latest';
export async function switchOn(key: 'futures-shock:on' | 'futures-shock-push:on') {
    try {
        const { ok, value } = await getAuthoritativeCache(key);
        return ok && (value === 1 || value === '1');
    } catch { return false; }
}
export const enabled = () => switchOn('futures-shock:on');

export async function publicShock(loc: Locale) {
    if (!await enabled()) return { active: false };
    const event = await Redis.fromEnv().get<Shock>(LATEST);
    return cardData(true, event, loc, Date.now());
}
