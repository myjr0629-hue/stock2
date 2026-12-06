import type { ReactNode } from 'react';
import { APP_SECTOR_STOCKS } from '@/lib/app/intelSectorLists';
import { SECTOR_TICKERS } from '@/lib/ai/sectorBriefFacts';

const sectorSymbols = [...Object.values(SECTOR_TICKERS).flat(), ...Object.values(APP_SECTOR_STOCKS).flat()];
const symbolToken = /S&P|[A-Z]{1,5}(?:\.[A-Z])?(?![A-Za-z0-9_])/;
const symbolField = /^(?:ticker|symbol|stock)s?$/i;
const nonEquityIndicators = new Set(['VIX', 'DOW', 'DXY', 'GEX', 'PCR', 'ETF', 'USD', 'WTI', 'BTC']);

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
                // Older rotation rows name the leader in prose, e.g. “IBM +2.15%”.
                for (const match of value.matchAll(/(?:^|[^A-Za-z0-9_])([A-Z]{1,5}(?:\.[A-Z])?)(?=\s*[+＋−－-][\d.]+[%％])/g)) {
                    if (!nonEquityIndicators.has(match[1])) tickers.add(match[1]);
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

/** Return text and inline elements only. Formatting never touches the response. */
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
        } else if (symbol && tickers.has(symbol) && !/[A-Za-z0-9_]/.test(text[start - 1] ?? '')) {
            nodes.push(<strong key={start} className="font-bold text-slate-100">{token}</strong>);
        } else {
            const display = token.replace(/(?:\d[\d,]*)?\.\d{6,}/, value => {
                const number = Number(value.replaceAll(',', ''));
                return number.toLocaleString('en-US', { useGrouping: value.includes(','), minimumFractionDigits: 2, maximumFractionDigits: 2 });
            });
            const signed = signedMeasure.exec(token);
            if (signed && !(signed[1] === '-' && /\d/.test(text[start - 1] ?? ''))) {
                const flat = Number(signed[2].replaceAll(',', '')) === 0;
                const color = flat ? 'text-slate-200' : ['+', '＋'].includes(signed[1]) ? 'text-emerald-300' : 'text-red-300';
                nodes.push(<strong key={start} className={`font-bold tabular-nums ${color}`}>{display}</strong>);
            } else nodes.push(display);
        }
        end = start + token.length;
    }
    nodes.push(text.slice(end));
    return nodes;
}
