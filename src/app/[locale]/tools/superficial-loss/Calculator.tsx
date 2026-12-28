'use client';

import { useState } from 'react';
import { superficialLoss } from '@/lib/seo/superficialLoss';
import { SUPERFICIAL_COPY as c } from '@/lib/seo/superficialLossCopy';
import { lossWindow } from '@/lib/seo/washSale';
import { WASH_COPY } from '@/lib/seo/washSaleCopy';
import { AmountField, number } from '../_shared/CalculatorFields';
import { LossWindow } from '../_shared/LossWindow';

const example = { saleDate: '2026-12-31', shares: '50', basis: '30', sell: '22', purchased: '20', held: '20' };
const cad = (amount: number) => '$' + number(amount, 4, 2);

export default function Calculator() {
  const [values, setValues] = useState(example);
  const result = superficialLoss(values);
  const dates = result?.window ?? lossWindow(values.saleDate);
  const update = (key: keyof typeof example) => (value: string) => setValues(prev => ({ ...prev, [key]: value }));
  const amount = (key: Exclude<keyof typeof example, 'saleDate'>) =>
    <AmountField label={c[key]} value={values[key]} onChange={update(key)} allowZero={key === 'purchased' || key === 'held'} />;

  return (
    <div className="avg">
      {values === example && <p className="note">{c.example}</p>}
      <section className="avg-card">
        <label>{c.saleDate}
          <input type="date" autoComplete="off" value={values.saleDate} required aria-invalid={!dates}
            onChange={e => update('saleDate')(e.target.value)} />
        </label>
        <p className="note">{c.settlement}</p>
        {amount('shares')}
        <div className="avg-pair">{amount('basis')}{amount('sell')}</div>
        <p className="note">{c.currency} {c.fees}</p>
        <div className="avg-pair">{amount('purchased')}{amount('held')}</div>
        <p className="note">{c.hint}</p>
        <p className="note">{WASH_COPY.en.privacy}</p>
      </section>
      <section className="avg-results" aria-live="polite" aria-atomic="true">
        {dates && <LossWindow dates={dates} labels={c} />}
        <LossResults result={result} />
      </section>
      <p className="note">{c.scope}</p>
    </div>
  );
}

export function LossResults({ result: r }: { result: ReturnType<typeof superficialLoss> }) {
  if (!r) return <p className="avg-error">{c.invalid}</p>;
  return <>
    <p className="wash-status">{c[r.status]}</p>
    <dl>
      <div><dt>{c.totalLoss}</dt><dd>{cad(r.totalLoss)}</dd></div>
      <div><dt>{c.denied}</dt><dd><b>{cad(r.denied)}</b></dd></div>
      <div><dt>{c.remaining}</dt><dd>{cad(r.remaining)}</dd></div>
      <div><dt>{c.matched}</dt><dd>{number(r.matched, 8)}</dd></div>
      <div><dt>{c.acbAddition}</dt><dd>{cad(r.acbAddition)}</dd></div>
    </dl>
  </>;
}
