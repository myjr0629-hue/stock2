import { lineWidthEm } from '@/lib/ai/watchlistLine';
import { moveLanguageFits } from '@/lib/ai/watchlistMoveGuard';
import { sessionCloseMinutes } from '@/lib/marketCalendar';
import type { PublicMove } from '@/services/watchlistMovePublic';
import { etDateOf, etMinutesOf, isTradingDate } from './calendar';
import { SIG_CFG, SIG_LOCALES, type DetectedSignal, type Loc, type MoveWhyFacts } from './types';

/** 시가총액이 가장 큰 종목은 하루 3% 도 드문 움직임이고 가장 많이 담겨 있다 — 이 종목만 문턱을 낮춘다(하루 1통 한도는 같다) */
const MEGA = new Set(['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'GOOG', 'AMZN', 'META', 'AVGO', 'TSM', 'BRK.B', 'LLY', 'JPM', 'WMT', 'V', 'MA']);
export const whyMin = (ticker: string): number => MEGA.has(ticker) ? SIG_CFG.whyMegaPct : SIG_CFG.whyMinPct;

export type MoveSession = PublicMove['session'];
export interface MoveQuote {
    session: MoveSession;
    date: string;
    change: number;
    at: number;
}

export function moveSession(now: number): MoveSession | null {
    const day = etDateOf(now), minutes = etMinutesOf(now);
    if (!isTradingDate(day) || minutes < 240 || minutes >= 1200) return null;
    return minutes < 570 ? 'pre' : minutes < sessionCloseMinutes(day) ? 'reg' : 'closed';
}

// 모닝 크론 두 회차 전후와 실제 발송이 늦어진 경우를 함께 막는다.
export function nearMorningPush(now: number, sentAt: unknown, closingAt?: unknown): boolean {
    const d = new Date(now);
    const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
    const recent = [sentAt, closingAt].some(s => typeof s === 'string' && Math.abs(now - Date.parse(s)) <= 30 * 60_000);
    return (minutes >= 11 * 60 + 40 && minutes <= 13 * 60 + 40) || recent;
}

// fitMoveLine과 달리 영어도 쉼표만으로 자르지 않는다. 업종 등락 뒤의 동반 등락 절만 생략할 수 있다.
export function fitWhyBody(raw: string, loc: Loc, change: number): string | null {
    const text = raw.trim();
    if (text.length < 10) return null;
    if (!moveLanguageFits(text, change) || /[\r\n%％…<>]|\.\.\.|https?:|\b(?:GEX|OI|IV|EPS|EBITDA|dark pool|open interest)\b|다크풀|미결제약정|ダークプール|建玉/i.test(text)) return null;
    const fits = (s: string) => loc === 'en' ? s.length <= 90 : s.length <= 60 && lineWidthEm(s) <= 42;
    if (loc === 'en') {
        if (!text.endsWith('.') || /[.!?]\s+[A-Z]/.test(text.replace(/\b(?:[A-Z]\.){2,}/g, ''))) return null;
        if (fits(text)) return text;
        const head = text.split(/, (?:and|with|dragging|weighing|pulling|sending|leaving) |; /)[0];
        return /\b(?:fell|rose|slid|gained|dropped|climbed) (?:after|as|amid|on|following|over|because) .+/i.test(head)
            && head.length < 100 ? head + '.' : null;
    }
    if (loc === 'ko' ? !/습니다\.$/.test(text) || /[.!?]\s/.test(text)
        : !/(?:です|ます|ました|でした)。$/.test(text) || /。.+。/.test(text)) return null;
    if (fits(text)) return text;
    const head = text.slice(0, Math.max(0, text.lastIndexOf(loc === 'ko' ? ', ' : '、')));
    const end = loc === 'ko' ? /(하락했|상승했|급락했|급등했|반등했|내렸|올랐|떨어졌)(?:고|으며)$/ : /((?:下落|上昇|急落|急騰|続落|続伸|反落|反発)し)$/;
    const short = head.replace(end, loc === 'ko' ? '$1습니다.' : '$1ました。');
    return short !== head && short.length >= 12 && fits(short) ? short : null;
}

export function eligibleMove(m: PublicMove | undefined, ticker: string, now: number): m is PublicMove {
    return !!m && m.ticker === ticker && m.date === etDateOf(now) && m.session === moveSession(now)
        && Number.isFinite(m.at) && m.at <= now && m.until > now && Number.isFinite(m.change) && Math.abs(m.change) >= whyMin(ticker)
        && typeof m.sources[0]?.title === 'string' && !!m.sources[0].title.trim();
}

export function detectMoveWhy(m: PublicMove, q: MoveQuote | undefined, now: number): DetectedSignal | null {
    if (!eligibleMove(m, m.ticker, now) || !q || q.date !== m.date || q.session !== m.session
        || !Number.isFinite(q.change) || Math.abs(q.change) < whyMin(m.ticker) || Math.sign(q.change) !== Math.sign(m.change)
        || !Number.isFinite(q.at) || q.at > now || etDateOf(q.at) !== m.date || moveSession(q.at) !== m.session) return null;
    if (q.session !== 'closed' && (q.at < m.at || now - q.at > 5 * 60_000)) return null;
    const text: MoveWhyFacts['text'] = {};
    for (const loc of SIG_LOCALES) {
        const line = fitWhyBody(m.text[loc], loc, q.change);
        if (line) text[loc] = line;
    }
    if (!Object.keys(text).length) return null;
    // 첫 번째 인용이 원인을 직접 입증한 기사다. 다른 법안이나 반대 방향을 같은 업종이라는 이유로 합치지 않는다.
    const sectorHeadline = m.cause === 'sector' ? m.sources[0].title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() : null;
    return {
        ticker: m.ticker, event: 'move_why', key: m.date + (q.change > 0 ? ':up' : ':down'),
        facts: { kind: 'move_why', session: m.session, change: q.change, text, sectorHeadline },
        score: Math.abs(q.change), asOfDate: m.date, asOfMs: q.at,
    };
}
