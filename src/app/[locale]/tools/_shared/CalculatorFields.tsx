import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Loc } from '@/lib/earningsWeek';
import { readAmount } from '@/lib/seo/averagePrice';
import { AVG_COPY } from '@/lib/seo/averagePriceCopy';
import { createQuoteLookup } from '../average-price/quote';

export const number = (n: number, max = 4, min = 0) =>
  n.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
export const sign = (n: number, digits: number) => Math.abs(n) < 0.5 * 10 ** -digits ? '' : n < 0 ? '−' : '+';
export const usd = (n: number) => '$' + number(Math.abs(n), 4, 2);
export const pct = (n: number) => sign(n, 2) + number(Math.abs(n), 2) + '%';

export const appKeyboard = {
  enterKeyHint: 'done' as const,
  onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.currentTarget.blur();
    }
  },
};

const TickerList = memo(function TickerList({ tickers }: { tickers: [string, string][] }) {
  return <datalist id="avg-tickers">{tickers.map(([t, name]) => <option key={t} value={t} label={name} />)}</datalist>;
});

export function AmountField({ label, ariaLabel, value, onChange, optional, allowZero, limit, placeholder, app }: {
  label: string; ariaLabel?: string; value: string; onChange: (value: string) => void; optional?: boolean;
  allowZero?: boolean; limit?: number; placeholder?: string; app?: boolean;
}) {
  const amount = readAmount(value, allowZero);
  const invalid = ((!app && !optional) || !!value.trim()) && (amount === null || (limit !== undefined && amount >= limit));
  return (
    <label>{label}
      <input aria-label={ariaLabel} inputMode="decimal" autoComplete="off" {...(app && appKeyboard)} value={value} placeholder={placeholder}
        aria-invalid={invalid} onChange={e => onChange(e.target.value)} />
    </label>
  );
}

export function QuoteFields({ locale, tickers, label, value, onChange, optional, replaceOnPick }: {
  locale: Loc; tickers: [string, string][]; label: string; value: string;
  onChange: (price: string) => void; optional?: boolean; replaceOnPick?: boolean;
}) {
  const c = AVG_COPY[locale];
  const [ticker, setTicker] = useState('');
  const [loaded, setLoaded] = useState('');
  const manual = useRef(false);
  const [lookup] = useState(createQuoteLookup);
  useEffect(() => lookup.clear, [lookup]);

  function loadPrice(symbol: string) {
    if (manual.current || !tickers.some(([t]) => t === symbol)) return;
    void lookup.load(symbol, (price, time) => {
      onChange(String(price));
      setLoaded(`${c.fetched} ${usd(price)} · ${time.toLocaleTimeString(locale)}`);
    });
  }

  return <>
    <div className="avg-pair">
      <label>{c.ticker}
        <input list="avg-tickers" autoComplete="off" maxLength={10} placeholder="NVDA" value={ticker}
          onChange={e => {
            const symbol = e.target.value.trim().toUpperCase();
            setTicker(symbol);
            if (symbol !== ticker) {
              lookup.clear();
              setLoaded('');
              if (replaceOnPick) manual.current = false;
              if (!manual.current) onChange('');
            }
            // Confirm typed prefixes such as A and AA only on blur or Enter.
            const kind = (e.nativeEvent as InputEvent).inputType;
            if (!kind || kind === 'insertReplacementText' || symbol.length > ticker.length + 1) loadPrice(symbol);
          }}
          onBlur={() => loadPrice(ticker)}
          onKeyDown={e => { if (e.key === 'Enter') loadPrice(ticker); }} />
        <TickerList tickers={tickers} />
      </label>
      <AmountField label={label} value={value} placeholder={c.manual} optional={optional} onChange={price => {
        manual.current = !!price.trim();
        lookup.clear();
        setLoaded('');
        onChange(price);
      }} />
    </div>
    {loaded && <p className="avg-quote" role="status">{loaded}</p>}
  </>;
}
