'use client';

import { useState } from 'react';
import type { Loc } from '@/lib/earningsWeek';
import { validDate, washSale, washWindow } from '@/lib/seo/washSale';
import { WASH_COPY } from '@/lib/seo/washSaleCopy';
import { AmountField, number, usd } from '../_shared/CalculatorFields';

const example = {
  saleDate: '2026-12-31', shares: '100', basis: '10', sell: '7.50',
  purchaseDate: '2027-01-15', purchased: '100', price: '8',
};

export default function Calculator({ locale }: { locale: Loc }) {
  const c = WASH_COPY[locale];
  const [values, setValues] = useState(example);
  const result = washSale(values);
  const dates = result?.window ?? washWindow(values.saleDate);
  const update = (key: keyof typeof example) => (value: string) => setValues(prev => ({ ...prev, [key]: value }));
  const amount = (key: 'shares' | 'basis' | 'sell' | 'purchased' | 'price') =>
    <AmountField label={c[key]} value={values[key]} onChange={update(key)}
      optional={!values.purchaseDate && (key === 'purchased' || key === 'price')} />;
  const date = (key: 'saleDate' | 'purchaseDate') => (
    <label>{c[key]}
      <input type="date" autoComplete="off" value={values[key]} required={key === 'saleDate'}
        aria-invalid={key === 'saleDate' ? !dates : !!values[key] && !validDate(values[key])}
        onChange={e => update(key)(e.target.value)} />
    </label>
  );
  return (
    <div className="avg">
      {values === example && <p className="note">{c.example}</p>}
      <section className="avg-card">
        {date('saleDate')}
        {amount('shares')}
        <div className="avg-pair">{amount('basis')}{amount('sell')}</div>
        {date('purchaseDate')}
        <p className="note">{c.hint}</p>
        <div className="avg-pair">{amount('purchased')}{amount('price')}</div>
        <p className="note">{c.privacy}</p>
      </section>
      <section className="avg-results" aria-live="polite" aria-atomic="true">
        {dates && <>
          <h2>{c.window}</h2>
          <div className="wash-strip">
            <div>−30<time dateTime={dates.start}>{dates.start}</time></div>
            <div>{c.day}<time dateTime={dates.saleDate}>{dates.saleDate}</time></div>
            <div>+30<time dateTime={dates.end}>{dates.end}</time></div>
          </div>
          <h2>{c.earliest}</h2>
          <strong><time dateTime={dates.earliest}>{dates.earliest}</time></strong>
          {!dates.covered ? <p>{c.check}</p> : dates.earliest !== dates.trading &&
            <p>{c.closed} · <time dateTime={dates.trading}>{dates.trading}</time></p>}
        </>}
        <LossResults locale={locale} result={result} />
      </section>
      <p className="note">{c.scope}</p>
    </div>
  );
}

export function LossResults({ locale, result: r }: { locale: Loc; result: ReturnType<typeof washSale> }) {
  const c = WASH_COPY[locale];
  if (!r) return <p className="avg-error">{c.invalid}</p>;
  return <>
    <p className="wash-status">{c[r.status]}</p>
    <dl>
      <div><dt>{c.totalLoss}</dt><dd>{usd(r.totalLoss)}</dd></div>
      <div><dt>{c.disallowed}</dt><dd><b>{usd(r.disallowed)}</b></dd></div>
      <div><dt>{c.remaining}</dt><dd>{usd(r.remaining)}</dd></div>
      <div><dt>{c.matched}</dt><dd>{number(r.matched, 8)}</dd></div>
      <div><dt>{c.totalBasis}</dt><dd>{r.totalBasis === null ? '—' : usd(r.totalBasis)}</dd></div>
      <div><dt>{c.adjusted}</dt><dd>{r.adjustedPerShare === null ? '—' : usd(r.adjustedPerShare)}</dd></div>
    </dl>
  </>;
}
