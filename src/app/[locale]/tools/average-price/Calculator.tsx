'use client';

import { useRef, useState, type ReactNode } from 'react';
import type { Loc } from '@/lib/earningsWeek';
import { MAX_PURCHASES, averagePrice, readAmount, sharesForTarget } from '@/lib/seo/averagePrice';
import { AVG_COPY } from '@/lib/seo/averagePriceCopy';
import { AmountField, QuoteFields, appKeyboard, number, pct, sign, usd } from '../_shared/CalculatorFields';

const example = { shares: '10', average: '100', current: '80', feePct: '0', fx: '', target: '90' };
const quantity = (n: number) => n < 0.0001 ? '< 0.0001' : number(n);

type Props = { locale: Loc } & (
  | { tickers: [string, string][]; app?: never }
  | { tickers?: never; app: {
      hint: string;
      renderChips: (ticker: string, pick: (symbol: string, price?: number | null) => void) => ReactNode;
    } }
);
type Row = { id: number; price: string; shares: string };

export default function Calculator({ locale, tickers, app }: Props) {
  const c = AVG_COPY[locale];
  const [values, setValues] = useState(() => app ? {
    shares: '', average: '', current: '', feePct: '', fx: '', target: '',
  } : example);
  const [rows, setRows] = useState<Row[]>([app ? { id: 1, price: '', shares: '' } : { id: 1, price: '80', shares: '10' }]);
  const nextId = useRef(2);
  const [ticker, setTicker] = useState('');
  const manual = useRef(false);

  function pickTicker(symbol: string, price?: number | null) {
    if (manual.current && symbol === ticker) return;
    manual.current = false;
    setTicker(symbol);
    setValues(prev => ({ ...prev, current: price != null && readAmount(price) ? String(price) : '' }));
  }

  const field = (key: keyof typeof example, label: string, optional = false) => (
    <AmountField label={label} value={values[key]} app={!!app} optional={optional} allowZero={key === 'feePct'}
      placeholder={key === 'current' ? c.manual : undefined} onChange={value => {
        if (key === 'current') manual.current = true;
        setValues(prev => ({ ...prev, [key]: value }));
      }} />
  );
  const purchaseField = (row: Row, key: 'shares' | 'price', i: number) => (
    <AmountField label={c[key]} ariaLabel={`${c.purchases} ${i + 1} · ${c[key]}`} app={!!app}
      value={row[key]} onChange={value => setRows(prev => prev.map(r => r.id === row.id ? { ...r, [key]: value } : r))} />
  );

  const inputs = app && !values.feePct.trim() ? { ...values, feePct: '0' } : values;
  const target = sharesForTarget(inputs);
  const missingHolding = !values.shares.trim() || !values.average.trim();
  const hint = app && (missingHolding || rows.some(row => !row.price.trim() || !row.shares.trim())) ? app.hint : undefined;
  return (
    <div className="avg">
      {!app && <p className="note">{c.example}</p>}
      <section className="avg-card">
        {app ? <>
          <div className="avg-pair">
            <label>{c.ticker}
              <input autoComplete="off" maxLength={10} value={ticker} {...appKeyboard} onChange={e => {
                const symbol = e.target.value.trim().toUpperCase();
                if (symbol !== ticker && !manual.current) setValues(prev => ({ ...prev, current: '' }));
                setTicker(symbol);
              }} />
            </label>
            {field('current', c.current, true)}
          </div>
          {app.renderChips(ticker, pickTicker)}
        </> : <QuoteFields locale={locale} tickers={tickers} label={c.current} value={values.current} optional
          onChange={current => setValues(prev => ({ ...prev, current }))} />}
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
        {!app && <p className="note">{c.privacy}</p>}
      </section>
      <AverageResults locale={locale} result={averagePrice({ ...inputs, purchases: rows })} rate={values.fx} hint={hint} />
      <section className="avg-card">
        <h2>{c.reverse}</h2>
        <p>{c.basis}</p>
        {field('target', c.target)}
        <div aria-live="polite" aria-atomic="true">
          {!values.current.trim() || !values.target.trim() ? <p>{c.needBoth}</p>
            : app && missingHolding ? null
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

export function AverageResults({ locale, result: r, rate, hint }: {
  locale: Loc; result: ReturnType<typeof averagePrice>; rate: string; hint?: string;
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
      {hint ? <p className="note">{hint}</p> : (!r || (rate.trim() && !fx)) && <p className="avg-error">{c.invalid}</p>}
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
