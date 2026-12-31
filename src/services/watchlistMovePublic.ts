// 등락 이유(wl-ai:move) 저장본을 화면·알림·웹이 함께 읽는 한 곳. 읽기만 한다(모델·공급사 호출 0).
// 두 번의 검사를 통과한 글(status 'ai')만 내보내고, 없으면 부르는 쪽이 쓰던 글을 그대로 둔다.
import type { AiLineLocale, WatchlistWhyLine } from '@/lib/app/watchlistAiLine';
import type { MoveArticle, MoveFacts } from '@/lib/ai/watchlistMove';
import type { MoveLine } from '@/lib/ai/watchlistMoveGuard';
import { etDateOf, isNonTradingDay, prevTradingDate, sessionCloseMinutes } from '@/lib/marketCalendar';
import { etClock, etWallTimeToMs, shiftDate } from '@/lib/marketSession';
import { mgetFromCache, mgetFromCacheStrict } from './redisClient';
import { moveKey } from '@/lib/ai/moveEvidence';
import { moveContext } from '@/lib/ai/moveContext';
import { MARKET_WHY_APP_SWITCH, marketWhyFits, marketWhyKey, type MarketWhyDoc } from '@/lib/ai/marketMove';
export { moveKey };

export const MOVE_PUBLIC_SWITCH = 'wl-ai:move-public:v1';
export interface PublicMove {
    ticker: string; date: string; session: 'pre' | 'reg' | 'closed'; change: number; at: number; until: number;
    text: Record<AiLineLocale, string>; cause: MoveLine['cause']; sources: Pick<MoveArticle, 'title' | 'source' | 'publishedAt'>[];
}

/** 지금 보여 줄 거래일 — 04:00 ET 전과 쉬는 날은 직전 거래일의 마감 글이다. */
export function moveDay(now: number): string {
    const day = etDateOf(now);
    return isNonTradingDay(day) || etClock(now).minutes < 240 ? prevTradingDate(day) : day;
}
/** 글이 말하는 세션이 끝나는 시각. 마감 글은 다음 거래일 프리마켓이 열릴 때까지 맞는 말이다. */
export function moveUntil(date: string, session: PublicMove['session']): number {
    if (session === 'pre') return etWallTimeToMs(date, 570);
    if (session === 'reg') return etWallTimeToMs(date, sessionCloseMinutes(date));
    let next = shiftDate(date, 1);
    while (isNonTradingDay(next)) next = shiftDate(next, 1);
    return etWallTimeToMs(next, 240);
}

type Doc = { at: number; status: string; facts: MoveFacts | null; line?: MoveLine; cited?: MoveArticle[] };
export function publicMove(doc: Doc | null | undefined, date: string, now: number): PublicMove | null {
    const f = doc?.facts, l = doc?.line;
    if (!doc || doc.status !== 'ai' || !f || !l || f.date !== date || !(doc.at <= now)) return null;
    if (f.session !== 'pre' && f.session !== 'reg' && f.session !== 'closed') return null;
    if (![l.ko, l.en, l.ja].every(s => typeof s === 'string' && s.length > 0)) return null;
    const until = moveUntil(date, f.session);
    // 장중 글은 방향이 바뀔 수 있다. 두 시간 넘게 다시 확인되지 않은 글은 내보내지 않는다.
    if (now >= until || (f.session !== 'closed' && now - doc.at > 2 * 3600_000)) return null;
    return { ticker: f.ticker, date, session: f.session, change: f.change, at: doc.at, until, text: { ko: l.ko, en: l.en, ja: l.ja },
        cause: l.cause, sources: (doc.cited ?? []).map(({ title, source, publishedAt }) => ({ title, source, publishedAt })) };
}

type FactsDoc = { at: number; status: string; facts: MoveFacts | null };
const CONTEXT_MAX_AGE = 45 * 60_000;   // 장중 업종 값은 예열 간격(30분)보다 조금 길게까지만 맞는 말로 본다
/** 확인된 이유가 없는 종목의 실측 비교 한 줄. 이유가 있으면(status 'ai') 만들지 않는다. 읽기만 한다. */
export async function readMoveContexts(tickers: readonly string[], loc: AiLineLocale, now = Date.now()): Promise<Record<string, WatchlistWhyLine>> {
    const out: Record<string, WatchlistWhyLine> = {}, list = [...new Set(tickers)];
    if (!list.length) return out;
    const date = moveDay(now), prev = prevTradingDate(date);
    const [on, appOn, saved, ...docs] = await mgetFromCache<unknown>([MOVE_PUBLIC_SWITCH, MARKET_WHY_APP_SWITCH, marketWhyKey(date), ...list.flatMap(t => [moveKey(t, date), moveKey(t, prev)])]).catch(() => []);
    if (on !== 1 && on !== '1') return out;
    const m = appOn === 1 || appOn === '1' ? saved as MarketWhyDoc | null : null;
    list.forEach((t, i) => {
        const d = docs[2 * i] as FactsDoc | null, p = docs[2 * i + 1] as FactsDoc | null, f = d?.facts;
        if (!d || d.status !== 'none' || !f || f.ticker !== t || f.date !== date || !(d.at <= now)) return;
        if (f.session !== 'pre' && f.session !== 'reg' && f.session !== 'closed') return;
        const until = moveUntil(date, f.session);
        if (now >= until || (f.session !== 'closed' && now - d.at > CONTEXT_MAX_AGE)) return;
        const market = f.session !== 'pre' && marketWhyFits(m, date, now, f.change > 0 ? 'up' : 'down') ? m.line : null;
        const text = moveContext(f, p?.facts?.session === 'closed' && p.facts.date === prev ? p.facts.change : null, market);
        if (text) out[t] = { why: text[loc], next: null, until: f.session === 'closed' ? until : Math.min(until, d.at + CONTEXT_MAX_AGE), session: f.session, change: f.change };
    });
    return out;
}

/** 기본은 읽기 실패 시 빈 결과. 여러 묶음을 모두 읽어야 하는 마감 알림만 실패를 전파한다. */
export async function readMoves(tickers: readonly string[], now = Date.now(), strict = false): Promise<Record<string, PublicMove>> {
    const out: Record<string, PublicMove> = {};
    const list = [...new Set(tickers)];
    if (!list.length) return out;
    const date = moveDay(now);
    const keys = [MOVE_PUBLIC_SWITCH, ...list.map(t => moveKey(t, date))];
    const [on, ...docs] = strict ? await mgetFromCacheStrict<unknown>(keys) : await mgetFromCache<unknown>(keys).catch(() => []);
    if (strict && (docs.length !== list.length || (on !== 1 && on !== '1'))) throw new Error('moves unavailable');
    if (on !== 1 && on !== '1') return out;
    list.forEach((t, i) => { const m = publicMove(docs[i] as Doc, date, now); if (m) out[t] = m; });
    return out;
}
/** 이미 끝난 정규장의 이유 — «오늘 볼 것»의 큰 폭 등락 줄이 다음 장까지 쓴다. 날짜는 카드가 함께 보여 준다. */
export async function readClosedMoves(rows: readonly { ticker: string; session: string; changePct: number }[], now = Date.now()): Promise<Record<string, PublicMove['text']>> {
    const out: Record<string, PublicMove['text']> = {};
    if (!rows.length) return out;
    const [on, ...docs] = await mgetFromCache<unknown>([MOVE_PUBLIC_SWITCH, ...rows.map(r => moveKey(r.ticker, r.session))]).catch(() => []);
    if (on !== 1 && on !== '1') return out;
    rows.forEach((r, i) => {
        const d = docs[i] as Doc | null, l = d?.line;
        if (d?.status === 'ai' && l && d.facts?.session === 'closed' && d.facts.date === r.session && d.at <= now
            && Math.sign(d.facts.change) === Math.sign(r.changePct) && l.ko && l.en && l.ja) out[r.ticker] = { ko: l.ko, en: l.en, ja: l.ja };
    });
    return out;
}
export interface LastClose { date: string; until: number; moves: Record<string, Pick<PublicMove, 'change' | 'text'>> }
export const LAST_CLOSE_UNTIL = 660;   // 11:00 ET — 정규장 첫 회차들이 오늘 이유를 쓸 때까지만
/** 프리마켓이 열리면 readMoves 는 오늘 글만 본다. 오늘 글이 나오기 전까지 쓸 직전 정규장의 이유(읽기만). */
export async function readLastClose(tickers: readonly string[], now = Date.now()): Promise<LastClose | null> {
    const day = etDateOf(now);
    const until = etWallTimeToMs(day, LAST_CLOSE_UNTIL);
    if (moveDay(now) !== day || now >= until || !tickers.length) return null;
    const date = prevTradingDate(day), list = [...new Set(tickers)];
    const [on, ...docs] = await mgetFromCache<unknown>([MOVE_PUBLIC_SWITCH, ...list.map(t => moveKey(t, date))]).catch(() => []);
    if (on !== 1 && on !== '1') return null;
    const moves: LastClose['moves'] = {};
    list.forEach((t, i) => {
        const d = docs[i] as Doc | null, l = d?.line;
        if (d?.status === 'ai' && l && d.facts?.session === 'closed' && d.facts.date === date && d.facts.ticker === t && d.at <= now && l.ko && l.en && l.ja) {
            moves[t] = { change: d.facts.change, text: { ko: l.ko, en: l.en, ja: l.ja } };
        }
    });
    return { date, until, moves };
}
/** 종목 화면 — 새 장이 열렸는데 오늘 이유가 아직 없는 동안 쓰는 직전 정규장의 이유. 날짜를 앞에 붙인다. */
export function lastCloseLines(last: LastClose | null, loc: AiLineLocale, lead: (date: string, loc: AiLineLocale) => string): Record<string, WatchlistWhyLine> {
    return Object.fromEntries(Object.entries(last?.moves ?? {}).map(([t, m]) =>
        [t, { why: lead(last!.date, loc) + m.text[loc], next: null, until: last!.until, session: 'closed' as const, change: m.change }]));
}
export const whyLineOf = (m: PublicMove, loc: AiLineLocale): WatchlistWhyLine =>
    ({ why: m.text[loc], next: null, until: m.until, session: m.session, change: m.change });
