'use client';

import { memo, useEffect, useRef, useState } from 'react';
import type { Loc } from '@/lib/earningsWeek';
import { MAX_PURCHASES, averagePrice, readAmount, sharesForTarget } from '@/lib/seo/averagePrice';
import { AVG_COPY } from '@/lib/seo/averagePriceCopy';
import { createQuoteLookup } from './quote';

const example = { shares: '10', average: '100', current: '80', feePct: '0', fx: '', target: '90' };
const number = (n: number, max = 4, min = 0) =>
  n.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
const sign = (n: number, digits: number) => Math.abs(n) < 0.5 * 10 ** -digits ? '' : n < 0 ? '−' : '+';
const usd = (n: number) => '$' + number(Math.abs(n), 4, 2);
const pct = (n: number) => sign(n, 2) + number(Math.abs(n), 2) + '%';
const quantity = (n: number) => n < 0.0001 ? '< 0.0001' : number(n);

type Props = { locale: Loc; tickers: [string, string][] };
type Row = { id: number; price: string; shares: string };

const TickerList = memo(function TickerList({ tickers }: Pick<Props, 'tickers'>) {
  return <datalist id="avg-tickers">{tickers.map(([t, name]) => <option key={t} value={t} label={name} />)}</datalist>;
});

export default function Calculator({ locale, tickers }: Props) {
  const c = AVG_COPY[locale];
  const [values, setValues] = useState(example);
  const [rows, setRows] = useState<Row[]>([{ id: 1, price: '80', shares: '10' }]);
  const nextId = useRef(2);
  const [ticker, setTicker] = useState('');
  const [loaded, setLoaded] = useState('');
  const manual = useRef(false);
  const [lookup] = useState(createQuoteLookup);
  useEffect(() => lookup.clear, [lookup]);

  function loadPrice(symbol: string) {
    if (manual.current || !tickers.some(([t]) => t === symbol)) return;
    void lookup.load(symbol, (price, time) => {
      setValues(prev => ({ ...prev, current: String(price) }));
      setLoaded(`${c.fetched} ${usd(price)} · ${time.toLocaleTimeString(locale)}`);
    });
  }

  function editPrice(value: string) {
    manual.current = !!value.trim();
    lookup.clear();
    setLoaded('');
    setValues(prev => ({ ...prev, current: value }));
  }

  const field = (key: keyof typeof example, label: string, optional = false) => (
    <label>{label}
      <input inputMode="decimal" autoComplete="off" value={values[key]} placeholder={key === 'current' ? c.manual : undefined}
        aria-invalid={(!optional || !!values[key].trim()) && readAmount(values[key], key === 'feePct') === null}
        onChange={e => {
          const value = e.target.value;
          if (key === 'current') editPrice(value);
          else setValues(prev => ({ ...prev, [key]: value }));
        }} />
    </label>
  );
  const purchaseField = (row: Row, key: 'shares' | 'price', i: number) => (
    <label>{c[key]}
      <input aria-label={`${c.purchases} ${i + 1} · ${c[key]}`} inputMode="decimal" autoComplete="off"
        aria-invalid={!readAmount(row[key])} value={row[key]} onChange={e => {
          const value = e.target.value;
          setRows(prev => prev.map(r => r.id === row.id ? { ...r, [key]: value } : r));
        }} />
    </label>
  );

  const target = sharesForTarget(values);
  return (
    <div className="avg">
      <p className="note">{c.example}</p>
      <section className="avg-card">
        <div className="avg-pair">
          <label>{c.ticker}
            <input list="avg-tickers" autoComplete="off" maxLength={10} placeholder="NVDA" value={ticker}
              onChange={e => {
                const symbol = e.target.value.trim().toUpperCase();
                setTicker(symbol);
                if (symbol !== ticker) {
                  lookup.clear();
                  setLoaded('');
                  if (!manual.current) setValues(prev => ({ ...prev, current: '' }));
                }
                // Datalist selections replace the text. Confirm typed symbols on blur or Enter
                // so prefixes like A and AA don't trigger lookups while typing AAPL.
                const kind = (e.nativeEvent as InputEvent).inputType;
                if (!kind || kind === 'insertReplacementText' || symbol.length > ticker.length + 1) loadPrice(symbol);
              }}
              onBlur={() => loadPrice(ticker)}
              onKeyDown={e => { if (e.key === 'Enter') loadPrice(ticker); }} />
            <TickerList tickers={tickers} />
          </label>
          {field('current', c.current, true)}
        </div>
        {loaded && <p className="avg-quote" role="status">{loaded}</p>}
        <div className="avg-pair">{field('shares', c.held)}{field('average', c.average)}</div>
        <h2>{c.purchases}</h2>
        {rows.map((row, i) => <div className="avg-pair" key={row.id}>
          {purchaseField(row, 'price', i)}{purchaseField(row, 'shares', i)}
          {rows.length > 1 && <button type="button" aria-label={`${c.remove} ${i + 1}`}
            onClick={() => setRows(prev => prev.filter(r => r.id !== row.id))}>{c.remove}</button>}
        </div>)}
        <button type="button" disabled={rows.length >= MAX_PURCHASES} onClick={() => {
          const id = nextId.current++;
          setRows(prev => [...prev, { id, price: '', shares: '' }]);
        }}>+ {c.add} ({rows.length}/{MAX_PURCHASES})</button>
        <div className="avg-pair">
          {field('feePct', c.fee)}{locale !== 'en' && field('fx', c.fx, true)}
        </div>
        <p className="note">{c.privacy}</p>
      </section>
      <AverageResults locale={locale} result={averagePrice({ ...values, purchases: rows })} rate={values.fx} />
      <section className="avg-card">
        <h2>{c.reverse}</h2>
        <p>{c.basis}</p>
        {field('target', c.target)}
        <div aria-live="polite" aria-atomic="true">
          {!values.current.trim() || !values.target.trim() ? <p>{c.needBoth}</p>
            : !target ? <p className="avg-error">{c.invalid}</p>
            : target === 'unreachable' ? <p className="avg-error">{c.unreachable}</p>
            : <dl>
              <div><dt>{c.fractional}</dt><dd>{quantity(target.fractional)}</dd></div>
              <div><dt>{c.whole}</dt><dd>{number(target.whole)}</dd></div>
            </dl>}
        </div>
      </section>
    </div>
  );
}

export function AverageResults({ locale, result: r, rate }: {
  locale: Loc; result: ReturnType<typeof averagePrice>; rate: string;
}) {
  const c = AVG_COPY[locale];
  const fx = readAmount(rate);
  const money = (n: number, signed = false) => <>
    {signed && sign(n, 4)}{usd(n)}
    {fx && <small>≈ {signed && sign(n * fx, 2)}{number(Math.abs(n) * fx, 2)}{locale === 'ko' ? '원' : '円'}</small>}
  </>;
  return (
    <section className="avg-results" aria-live="polite" aria-atomic="true">
      <h2>{c.result}</h2>
      {(!r || (rate.trim() && !fx)) && <p className="avg-error">{c.invalid}</p>}
      {r && <>
        <strong>{money(r.newAverage)}</strong>
        <dl>
          <div><dt>{c.total}</dt><dd>{quantity(r.totalShares)}</dd></div>
          <div><dt>{c.cost}</dt><dd>{money(r.totalCost)}</dd></div>
          <div><dt>{c.added}</dt><dd>{money(r.addedCost)}</dd></div>
          <div><dt>{c.change}</dt><dd>{money(r.change, true)} ({pct(r.changePct)})</dd></div>
          {r.profit !== null && r.profitPct !== null && r.recoveryPct !== null && <>
            <div><dt>{c.profit}</dt><dd>{money(r.profit, true)} ({pct(r.profitPct)})</dd></div>
            <div><dt>{c.recovery}</dt><dd>{pct(r.recoveryPct)}</dd></div>
          </>}
        </dl>
        {r.profit === null && <p className="note">{c.needPrice}</p>}
      </>}
    </section>
  );
}
