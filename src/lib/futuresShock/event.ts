import { buildBackdrop, type BackdropInputs, type MarketBackdrop } from '../marketBackdrop';
import { cashSessionPhaseAt, EARLY_CLOSE_DATES, isUsMarketHoliday, sessionCloseMinutes } from '../marketCalendar';
import { etClock, etWallTimeToMs, isEquityFuturesOpen, isTradingDate, REG_OPEN_MIN, shiftDate } from '../marketSession';
import type { FactLocale } from '../ai/factContract';

export const LIMITS = { settle: 1.5, severe: 2.5, hour: 1, window: 60 * 60_000, fresh: 15 * 60_000, interval: 5 * 60_000, ttl: 18 * 3600 };
export const locales = ['ko', 'en', 'ja'] as const;
export type Locale = FactLocale;
export interface News { id: string; headline: string; source: string; publishedAt: string }
export interface Evidence extends News { original?: { headline: string; body: string } }
export type ShockBackdrop = MarketBackdrop & { nqObservedAt: string | null; yieldObservedAt: string | null };
export interface Facts { backdrop: ShockBackdrop; news: Evidence[]; context: Record<string, unknown> }
export interface Sample { at: number; price: number }
export interface Trigger {
    id: string; session: string; day: string; direction: 'up' | 'down'; stage: 1 | 2;
    pct: number; move: number; basis: 'settlement' | 'window'; since: number | null; at: number; expiresAt: number;
}
export interface Copy { headline: string; what: string; why: string; read: string; watch: string; title: string; cause: string }
export interface Chip { name: string; pct: number }
export interface Shock extends Trigger { copy: Record<Locale, Copy>; evidenceIds: string[]; sources: News[]; chips?: Chip[] }
export type CardData = { active: false } | ({ active: true; text: Copy; proText: boolean; sources: News[]; chips?: Chip[] } & Trigger);

export function recentNews(rows: Evidence[], now: number): Evidence[] {
    return rows.filter(n => n?.id && n.source && n.headline && Date.parse(n.publishedAt) <= now && Date.parse(n.publishedAt) >= now - 6 * LIMITS.window)
        .map(({ id, headline, source, publishedAt, original }) => ({ id, headline: original?.headline || headline, source, publishedAt, ...(original && { original }) }));
}
export function buildShockBackdrop(input: BackdropInputs): ShockBackdrop {
    const b = buildBackdrop(input);
    const nqObservedAt = input.nq?.marketTime ?? null;
    const eventAt = Date.parse(nqObservedAt || '');
    const esAt = Date.parse(input.es?.marketTime || '');
    if (!(esAt <= eventAt && esAt >= eventAt - LIMITS.fresh)) {
        b.futures.es = null;
        b.futures.esAsOf = null;
    }
    return { ...b, nqObservedAt, yieldObservedAt: input.us10y?.marketTime ?? null };
}

export function factsAtEvent(f: Facts, at: number): Facts {
    const recent = (time?: string | null) => {
        const ms = Date.parse(time || '');
        return ms <= at && ms >= at - 12 * LIMITS.window;
    };
    const context = { ...f.context };
    if (!recent((context.vix as { asOf?: string } | undefined)?.asOf)) delete context.vix;
    const backdrop = recent(f.backdrop.yieldObservedAt) ? f.backdrop : { ...f.backdrop, us10y: null };
    return { backdrop, context, news: recentNews(f.news, at) };
}
export function sessionAt(ms: number) {
    const c = etClock(ms);
    return c.minutes >= 18 * 60 ? shiftDate(c.date, 1) : c.date;
}
function shockSessionOpen(ms: number) {
    const c = etClock(ms);
    if (!isEquityFuturesOpen(ms) || c.weekday === 5 && c.minutes >= 17 * 60) return false;
    // Evening quotes belong to the next Globex trading date, including a full holiday.
    const day = sessionAt(ms);
    if (isUsMarketHoliday(day)) {
        const month = Number(day.slice(5, 7));
        if (month === 12 || day.endsWith('-01-01') || day.endsWith('-01-02')) return false;
        // On Good Friday the jobs-report session closes at 09:15 ET. Otherwise it is closed throughout.
        if (month === 3 || month === 4) return Number(day.slice(-2)) <= 7 && (day !== c.date || c.minutes < 555);
    }
    return !EARLY_CLOSE_DATES.has(c.date) || c.minutes < 13 * 60 + 15 || c.minutes >= 18 * 60;
}
function regularTrade(at: number) {
    if (cashSessionPhaseAt(at) === 'regular') return true;
    const c = etClock(at);
    return at % 60_000 === 0 && isTradingDate(c.date) && c.minutes === sessionCloseMinutes(c.date);
}
export function sampleOf(b: ShockBackdrop, now: number): Sample | null {
    const f = b.futures, at = Date.parse(b.nqObservedAt || '');
    const changed = Date.parse(f.nqAsOf || '');
    if (!(changed <= now && changed >= now - LIMITS.fresh) || regularTrade(changed)
        || !shockSessionOpen(changed) || sessionAt(changed) !== sessionAt(now)) return null;
    if (b.clock.phase === 'regular' || cashSessionPhaseAt(now) === 'regular' || !shockSessionOpen(now) || !f.live
        || !Number.isFinite(at) || at > now || now - at > LIMITS.fresh || regularTrade(at) || !shockSessionOpen(at)
        || sessionAt(at) !== sessionAt(now) || !f.nq || !Number.isFinite(f.nq.changePct) || !Number.isFinite(f.nq.level) || f.nq.level <= 0) return null;
    return { at, price: f.nq.level };
}
export function triggersFor(b: ShockBackdrop, history: Sample[], now: number, preview = false): Trigger[] {
    const sample = sampleOf(b, now);
    if (!sample) return [];
    const pct = b.futures.nq!.changePct!, session = sessionAt(sample.at), clock = etClock(sample.at);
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
        if (!Number.isFinite(prev.at) || prev.at < sample.at - LIMITS.window || prev.at >= sample.at || sessionAt(prev.at) !== session
            || regularTrade(prev.at) || !shockSessionOpen(prev.at) || !(prev.price > 0)) continue;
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
// Keep word boundaries and full-width glyphs for the existing blurred preview.
export function maskedText(text: string) {
    return text.replace(/[^\s]/gu, char => /[\u2E80-\uFFEF]/u.test(char) ? '〇' : 'x'.repeat(char.length));
}
export function cardData(on: boolean, shock: Shock | null, loc: Locale, now: number, pro = false): CardData {
    if (!on || !shock || now < shock.at || now >= shock.expiresAt) return { active: false };
    const { copy, evidenceIds, ...event } = shock;
    const text = tidyCopy(copy[loc]);
    if (!pro) { text.read = maskedText(text.read); text.watch = maskedText(text.watch); }
    const chips = event.chips?.map(chip => chip.name === 'NQ' ? { ...chip, pct: event.move } : chip);
    return { ...event, chips, active: true, proText: pro, text };
}
