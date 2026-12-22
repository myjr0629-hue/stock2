import { Redis } from '@upstash/redis';
import { getAuthoritativeCache } from '@/services/redisClient';
import { PA_CFG, RC_UID_RE, paUidHash, proTrustUntil, type Platform } from '../proAlerts/core';
import { verifyProWithRc } from '../proAlerts/rcVerify';
import { parseRecord } from '../push/prefs';
import { shiftDate } from '../marketSession';
import { cardData, type Locale, type Shock } from './event';

export const LATEST = 'futures:shock:latest';
export async function switchOn(key: 'futures-shock:on' | 'futures-shock-push:on') {
    try {
        const { ok, value } = await getAuthoritativeCache(key);
        return ok && (value === 1 || value === '1');
    } catch { return false; }
}
export const enabled = () => switchOn('futures-shock:on');

// Keep grace-period decisions separate from price-alert verdicts and verification budgets.
export async function shockProAccess(uid: string, platform: Platform, ip: string | null) {
    if (!RC_UID_RE.test(uid)) return false;
    const r = Redis.fromEnv(), key = 'futures:shock:pro:' + paUidHash(uid), now = Date.now();
    const cached = parseRecord<{ until?: number; neg?: number }>(await r.get(key));
    if (cached?.until && cached.until > now) return true;
    if (cached?.neg && cached.neg > now) return false;
    const { paUpstashStore, rcKeys } = await import('@/services/proAlertsService');
    const verdict = await verifyProWithRc(uid, platform, ip, { store: paUpstashStore(r), keys: rcKeys(), scope: 'futures-shock' });
    if (verdict.kind === 'not_pro') await r.set(key, { neg: now + PA_CFG.proNegativeTtlMs }, { ex: 120 });
    if (verdict.kind !== 'pro') return false;
    const until = proTrustUntil(verdict.expiry, now);
    await r.set(key, { until }, { ex: Math.max(60, Math.ceil((until - now) / 1000)) });
    return until > Date.now();
}

export async function publicShock(loc: Locale, pro: () => Promise<boolean>) {
    if (!await enabled()) return { active: false };
    const event = await Redis.fromEnv().get<Shock>(LATEST);
    if (!event || event.at > Date.now() || event.expiresAt <= Date.now()) return { active: false };
    return cardData(true, event, loc, Date.now(), await pro());
}

// 공개 카드의 만료 뒤에도 같은 거래일의 근거를 확인한다. 전날 저녁 사건도 다음 선물 세션에 속한다.
export async function readSessionShocks(day: string): Promise<Shock[]> {
    const { ok, value } = await getAuthoritativeCache('futures-shock:on');
    if (!ok) throw Error('shock switch unavailable');
    if (value !== 1 && value !== '1') return [];
    const redis = Redis.fromEnv();
    const rows = await Promise.all([day, shiftDate(day, -1)].map(d => redis.lrange<Shock>('futures:shock:' + d, 0, 15)));
    return rows.flat().filter(e => e.session === day).sort((a, b) => b.at - a.at);
}
