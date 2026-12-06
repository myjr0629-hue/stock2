import type { ReactNode } from 'react';
import { APP_SECTOR_STOCKS } from '@/lib/app/intelSectorLists';

const sectorSymbols = new Set(Object.values(APP_SECTOR_STOCKS).flat());
const symbolToken = /(?<![A-Za-z0-9_])[A-Z]{2,5}(?![A-Za-z0-9_])/g;

export function closingTickers(structured: unknown, levels?: { ticker?: string }[], macro?: { key: string }[]) {
    const tickers = new Set<string>();
    for (const { ticker } of levels ?? []) {
        if (ticker && /^[A-Z]{2,5}$/.test(ticker)) tickers.add(ticker);
    }
    for (const { key } of macro ?? []) {
        if (key === 'TLT') tickers.add(key);
    }
    // Free-form copy also names sector members without a corresponding option-level row.
    for (const symbol of JSON.stringify(structured ?? {}).match(symbolToken) ?? []) {
        if (sectorSymbols.has(symbol)) tickers.add(symbol);
    }
    return tickers;
}

const dateOrTime = /(?<!\d)(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?|\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:[ \t]?(?:ET|EST|EDT|UTC|KST|JST|Z))?/;
const amount = /[+＋−－-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[ \t]*(?:[%％][pP]?|[bB][pP][sS]?\b|[pP]{2}\b))?/;
const tokens = new RegExp([dateOrTime.source, symbolToken.source, amount.source].join('|'), 'g');
const signedMeasure = /^([+＋−－-])([\d,.]+)[ \t]*(?:[%％]p?|bps?|pp)$/i;
const emptyTickers: ReadonlySet<string> = new Set();

/** Return text and inline elements only. Formatting never touches the response. */
export function renderClosingText(value: string | number | null | undefined, tickers = emptyTickers, dateChips = false): ReactNode {
    const text = String(value ?? '');
    const nodes: ReactNode[] = [];
    let end = 0;
    for (const match of text.matchAll(tokens)) {
        const token = match[0];
        const start = match.index!;
        nodes.push(text.slice(end, start));
        if (dateOrTime.test(token)) {
            nodes.push(dateChips ? <span key={start} className="inline-block rounded border border-slate-600 bg-slate-800 px-1.5 text-xs font-semibold leading-5 text-slate-200">{token}</span> : token);
        } else if (tickers.has(token)) {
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
