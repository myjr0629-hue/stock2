import type { ReactNode } from 'react';
import { UNIVERSE } from '@/lib/universe';
import { APP_SECTOR_STOCKS } from '@/lib/app/intelSectorLists';
import { SECTOR_TICKERS } from '@/lib/ai/sectorBriefFacts';

const symbolToken = /S&P|[A-Z]{1,5}(?:\.[A-Z])?(?![A-Za-z0-9_])/;
const listedSymbols = new Set(UNIVERSE);
const ambiguousSymbols = new Set([
    'A', 'AI', 'ALL', 'ARM', 'AXON', 'COIN', 'GILD', 'HOOD', 'HUBS', 'IT', 'META',
    'NET', 'NOW', 'ON', 'PATH', 'SNOW', 'TEAM',
]);
const sectorSymbols = [
    ...Object.values(SECTOR_TICKERS).flat(), ...Object.values(APP_SECTOR_STOCKS).flat(),
    ...Array.from(ambiguousSymbols).filter(symbol => listedSymbols.has(symbol)),
];
const rotationSymbols = new RegExp(symbolToken, 'g');
const quotedReturn = /^\s*[+＋−－-](?:\d+(?:\.\d+)?|\.\d+)[%％]/;
const symbolField = /^(?:ticker|symbol|stock)s?$/i;
const nonEquityIndicators = new Set(['VIX', 'DOW', 'DXY', 'GEX', 'PCR', 'ETF', 'USD', 'WTI', 'BTC', 'ET', 'EST', 'EDT', 'UTC', 'KST', 'JST', 'US', 'GDP', 'CPI']);

export function closingTickers(structured: unknown, levels?: { ticker?: string }[], macro?: { key: string }[]) {
    const tickers = new Set(sectorSymbols);
    function collect(value: unknown, field: string, rotation: boolean) {
        if (Array.isArray(value)) {
            for (const item of value) collect(item, field, rotation);
        } else if (value && typeof value === 'object') {
            for (const [key, child] of Object.entries(value)) collect(child, key, rotation || key === 'sectorRotation');
        } else if (typeof value === 'string') {
            const symbol = value.trim();
            const isStock = symbolField.test(field);
            if (isStock || field === 'indicator' || (rotation && ['sector', 'leader', 'laggard'].includes(field) && !/\s/.test(symbol))) {
                if (/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(symbol) && (isStock || !nonEquityIndicators.has(symbol))) {
                    tickers.add(symbol);
                }
            } else if (rotation) {
                // A legacy reason can name a listed stock without quoting its return.
                for (const match of value.matchAll(rotationSymbols)) {
                    const ticker = match[0];
                    const start = match.index!;
                    if (ticker === 'S&P' || nonEquityIndicators.has(ticker) || /[A-Za-z0-9_]/.test(value[start - 1] ?? '')) continue;
                    if (listedSymbols.has(ticker) || quotedReturn.test(value.slice(start + ticker.length))) tickers.add(ticker);
                }
            }
        }
    }
    collect(structured, '', false);
    collect(levels, '', false);
    if (macro?.some(m => m.key === 'TLT')) tickers.add('TLT');
    return tickers;
}

const dateOrTime = /(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?|\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:[ \t]?(?:ET|EST|EDT|UTC|KST|JST|Z))?/;
const amount = /[+＋−－-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[ \t]*(?:[%％][pP]?|[bB][pP][sS]?\b|[pP]{2}\b))?/;
const tokens = new RegExp(`(${dateOrTime.source})|(${symbolToken.source})|${amount.source}`, 'g');
const signedMeasure = /^([+＋−－-])([\d,.]+)[ \t]*(?:[%％]p?|bps?|pp)$/i;
const emptyTickers: ReadonlySet<string> = new Set();

// Require a cashtag, a parenthesized symbol, or an adjacent quote for common words.
function hasTickerContext(text: string, start: number, symbol: string) {
    if (!ambiguousSymbols.has(symbol)) return true;
    const before = text[start - 1];
    const after = text.slice(start + symbol.length);
    if (before === '$' || before === '＄') return true;
    if ((before === '(' && after.startsWith(')')) || (before === '（' && after.startsWith('）'))) return true;
    if (/^[ \t]+(?:lost|gained|fell|rose|dropped|declined|advanced|rallied)[ \t]+[+＋−－-]?(?:\d+(?:\.\d+)?|\.\d+)[ \t]*[%％]/i.test(after)) return true;
    const quote = after.replace(/^(?:은|는|이|가|は|が|の)?[ \t]*/, '');
    return /^(?:[$＄]\s*\d|[+＋−－-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)\s*(?:[%％]|bps?\b|pp\b|USD\b|달러|ドル)|\d[\d,]*\.\d+\b)/i.test(quote);
}

/** Return text and inline elements only. Formatting never touches the response. */
/** 이 숫자가 VIX 의 등락인가 — VIX 와 숫자 사이에 문장·쉼표 경계, 다른 등락 숫자, 다른 지표 이름이 끼면 아니다
 *  («VIX +3%에도 나스닥은 +1%» 의 +1% 는 나스닥 것). */
function vixOwnsNumber(before: string): boolean {
    // «VIX, a fear gauge, rose» 같은 영어 동격 삽입구는 VIX 의 일부로 본다
    const flat = before.replace(/VIX(?:3M)?,\s*(?:a|an|the)\s[^,.]{1,40},/gu, m => m.slice(0, m.indexOf(',')));
    const m = /VIX(?:3M)?((?:[^.。!?,，、;；%]|\d\.\d)*)$/u.exec(flat);
    if (!m) return false;
    // VIX 바로 뒤의 괄호 설명·조사(는/은/이/가/は/が)는 VIX 의 것 — 떼고 본다
    // «rose as much as +7%»·«as high as» 의 as 는 접속사가 아니다 — 판별 전에 지운다
    const gap = m[1].replace(/^\s*[(（][^)）]*[)）]/u, '').replace(/^(?:는|은|이|가|は|が)/u, '').replace(/\bas (?:much|high|low|far|many) as\b|\bas of\b/giu, '');   // «as of the close» 도 시점 표현
    if (/[+\-−＋]\s?\d/.test(gap)) return false;
    // 다른 주어(«반도체는»·«金が»)나 다른 지표 이름이 끼면 그 숫자는 VIX 것이 아니다
    if (/(?:는|은|이|가|は|が)(?:\s|$)/u.test(gap)) return false;
    if (/(?:^|[^A-Za-z])(?!VIX)[A-Z]{2,}|S&P|나스닥|다우|러셀|닛케이|코스피|日経|ナスダック|ダウ|ラッセル|에도|にも|함께|\b(?:but|while|whereas|as|and|with)\b/u.test(gap)) return false;
    return true;
}

export function renderClosingText(value: string | number | null | undefined, tickers = emptyTickers, dateChips = false): ReactNode {
    const text = String(value ?? '');
    const nodes: ReactNode[] = [];
    let end = 0;
    for (const match of text.matchAll(tokens)) {
        const [token, date, symbol] = match;
        const start = match.index!;
        nodes.push(text.slice(end, start));
        if (date && !/\d/.test(text[start - 1] ?? '')) {
            nodes.push(dateChips ? <span key={start} className="inline-block rounded border border-slate-600 bg-slate-800 px-1.5 text-xs font-semibold leading-5 text-slate-200">{token}</span> : token);
        } else if (symbol && tickers.has(symbol) && !/[A-Za-z0-9_]/.test(text[start - 1] ?? '') && hasTickerContext(text, start, symbol)) {
            nodes.push(<strong key={start} className="font-bold text-slate-100">{token}</strong>);
        } else {
            const display = token.replace(/(?:\d[\d,]*)?\.\d{6,}/, value => {
                const number = Number(value.replaceAll(',', ''));
                return number.toLocaleString('en-US', { useGrouping: value.includes(','), minimumFractionDigits: 2, maximumFractionDigits: 2 });
            });
            const signed = signedMeasure.exec(token);
            if (signed && !(signed[1] === '-' && /\d/.test(text[start - 1] ?? ''))) {
                const flat = Number(signed[2].replaceAll(',', '')) === 0;
                // VIX(공포 지수)는 오르면 위험 — 바로 앞에 VIX 가 있으면 색을 뒤집는다(대표 12/8 캡처)
                const riskUp = vixOwnsNumber(text.slice(Math.max(0, start - 42), start));
                const up = ['+', '＋'].includes(signed[1]);
                const color = flat ? 'text-slate-200' : (riskUp ? !up : up) ? 'text-emerald-300' : 'text-red-300';
                nodes.push(<strong key={start} className={`font-bold tabular-nums ${color}`}>{display}</strong>);
            } else nodes.push(display);
        }
        end = start + token.length;
    }
    nodes.push(text.slice(end));
    return nodes;
}
