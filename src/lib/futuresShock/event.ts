import type { MarketBackdrop } from '../marketBackdrop';
import { cashSessionPhaseAt } from '../marketCalendar';
import { etClock, etWallTimeToMs, isEquityFuturesOpen, isTradingDate, REG_OPEN_MIN, shiftDate } from '../marketSession';
import type { FactLocale } from '../ai/factContract';

export const LIMITS = { settle: 1.5, severe: 2.5, hour: 1, window: 60 * 60_000, fresh: 15 * 60_000, interval: 5 * 60_000, ttl: 18 * 3600 };
export const locales = ['ko', 'en', 'ja'] as const;
export type Locale = FactLocale;
export interface News { id: string; headline: string; source: string; publishedAt: string }
export interface Facts { backdrop: MarketBackdrop; news: News[]; context: Record<string, unknown> }
export interface Sample { at: number; price: number }
export interface Trigger {
    id: string; session: string; day: string; direction: 'up' | 'down'; stage: 1 | 2;
    pct: number; move: number; basis: 'settlement' | 'window'; since: number | null; at: number; expiresAt: number;
}
export interface Copy { headline: string; what: string; why: string; read: string; watch: string; title: string; cause: string }
export interface Chip { name: string; pct: number }
export interface Shock extends Trigger { copy: Record<Locale, Copy>; evidenceIds: string[]; sources: News[]; chips?: Chip[] }
export type CardData = { active: false } | ({ active: true; text: Copy; sources: News[]; chips?: Chip[] } & Trigger);

export function recentNews(rows: News[], now: number): News[] {
    return rows.filter(n => n?.id && n.source && n.headline && Date.parse(n.publishedAt) <= now && Date.parse(n.publishedAt) >= now - 6 * LIMITS.window)
        .map(({ id, headline, source, publishedAt }) => ({ id, headline, source, publishedAt }));
}
export function sessionAt(ms: number) {
    const c = etClock(ms);
    return c.minutes >= 18 * 60 ? shiftDate(c.date, 1) : c.date;
}
export function sampleOf(b: MarketBackdrop, now: number): Sample | null {
    const f = b.futures, at = Date.parse(f.nqAsOf === undefined ? f.asOf || '' : f.nqAsOf || '');
    if (b.clock.phase === 'regular' || cashSessionPhaseAt(now) === 'regular' || !isEquityFuturesOpen(now) || !f.live
        || !Number.isFinite(at) || at > now || now - at > LIMITS.fresh || cashSessionPhaseAt(at) === 'regular'
        || sessionAt(at) !== sessionAt(now) || !f.nq || !Number.isFinite(f.nq.changePct) || !Number.isFinite(f.nq.level) || f.nq.level <= 0) return null;
    return { at, price: f.nq.level };
}
export function triggersFor(b: MarketBackdrop, history: Sample[], now: number, preview = false): Trigger[] {
    const sample = sampleOf(b, now);
    if (!sample) return [];
    const pct = b.futures.nq!.changePct!, session = sessionAt(now), clock = etClock(now);
    let openDay = clock.minutes >= REG_OPEN_MIN ? shiftDate(clock.date, 1) : clock.date;
    while (!isTradingDate(openDay)) openDay = shiftDate(openDay, 1);
    const expiresAt = Math.min(sample.at + LIMITS.ttl * 1000, etWallTimeToMs(openDay, REG_OPEN_MIN + 30));
    const make = (move: number, basis: Trigger['basis'], since: number | null): Trigger => {
        const direction = move < 0 ? 'down' : 'up', stage = Math.abs(move) >= LIMITS.severe ? 2 : 1;
        return { id: session + ':' + direction + ':' + stage, day: clock.date, session, stage, direction, basis, pct, move, since, at: sample.at, expiresAt };
    };
    const events: Trigger[] = [];
    if (Math.abs(pct) >= LIMITS.settle) events.push(make(pct, 'settlement', null));
    let strongest = 0, since = null;
    for (const prev of history) {
        if (!Number.isFinite(prev.at) || prev.at < now - LIMITS.window || prev.at >= sample.at || sessionAt(prev.at) !== session || !(prev.price > 0)) continue;
        const delta = (sample.price - prev.price) / prev.price * 100;
        if (Math.abs(delta) > Math.abs(strongest)) { strongest = delta; since = prev.at; }
    }
    if (Math.abs(strongest) >= LIMITS.hour) {
        const rolling = make(strongest, 'window', since);
        if (!events.some(e => e.id === rolling.id)) events.push(rolling);
    }
    if (!events.length && preview) events.push(make(pct, 'settlement', null));
    return events.sort((a, b) => b.stage - a.stage);
}

/**
 * ★12/4 운영 첫 사건 — 모델이 이름을 쓰고 바로 자리표시자(이름+값)를 붙여 «VIX VIX 21.07»·«NQ가 NQ 27,050»·«미 10년물 미 10년물 5.08%»가 됐다.
 *   화면·알림에 내보내기 직전에 «이름(+조사) 이름» 겹침을 하나로 접는다(저장본도 읽을 때 고쳐진다).
 */
const LABELS = ['NQ', 'ES', 'VIX', '미 10년물', 'US 10-year yield', '米10年債利回り', 'FedWatch 인상 확률', 'FedWatch hike odds', 'FedWatchの利上げ確率',
    '달러 지수', 'dollar index', 'ドル指数', '비트코인', 'bitcoin', 'ビットコイン', 'WTI 유가', 'WTI crude', 'WTI原油', '공포·탐욕 지수', 'Fear & Greed', '恐怖・強欲指数'];
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function tidyText(text: string): string {
    let out = text;
    for (const l of LABELS) out = out.replace(new RegExp(esc(l) + '(가|이|는|은|의|が|は|の|\\s+at|\\s+is)?\\s*' + esc(l) + '(?=\\s)', 'g'), (_, p: string | undefined) => l + (p ?? ''));
    out = out.replace(/\b(?:the )?10-year (at|of|near) US 10-year yield/g, 'the US 10-year yield $1')
        .replace(/10년물(?:은|이|가)?\s*미 10년물/g, '미 10년물').replace(/10年債(?:は|が)?\s*米10年債利回り/g, '米10年債利回り');
    return out.replace(/\s{2,}/g, ' ');
}
export function tidyCopy(c: Copy): Copy {
    return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'string' ? tidyText(v) : v])) as unknown as Copy;
}
export function cardData(on: boolean, shock: Shock | null, loc: Locale, now: number): CardData {
    if (!on || !shock || now < shock.at || now >= shock.expiresAt) return { active: false };
    const { copy, evidenceIds, ...event } = shock;
    return { ...event, active: true, text: tidyCopy(copy[loc]) };
}
