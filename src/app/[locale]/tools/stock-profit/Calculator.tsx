'use client';

import { useState } from 'react';
import type { Loc } from '@/lib/earningsWeek';
import { AVG_COPY } from '@/lib/seo/averagePriceCopy';
import { stockProfit, localWhole } from '@/lib/seo/stockProfit';
import { PROFIT_COPY } from '@/lib/seo/stockProfitCopy';
import { AmountField, QuoteFields, pct, sign, usd } from '../_shared/CalculatorFields';

const example = { buy: '100', shares: '10', sell: '110', buyFee: '0', sellFee: '0', dividends: '', buyFx: '', sellFx: '' };

function localMoney(value: bigint, unit: string) {
  const magnitude = value < 0 ? -value : value;
  return (value < 0 ? '−' : value > 0 ? '+' : '') + magnitude.toLocaleString('en-US') + unit;
}

export default function Calculator({ locale, tickers }: { locale: Loc; tickers: [string, string][] }) {
  const c = PROFIT_COPY[locale], labels = AVG_COPY[locale];
  const [values, setValues] = useState(example);
  const update = (key: keyof typeof example) => (value: string) => setValues(prev => ({ ...prev, [key]: value }));
  const field = (key: keyof typeof example, label: string) => {
    const allowZero = key === 'buyFee' || key === 'sellFee' || key === 'dividends';
    return <AmountField label={label} value={values[key]} onChange={update(key)} allowZero={allowZero}
      optional={allowZero || key === 'buyFx' || key === 'sellFx'} limit={key === 'sellFee' ? 100 : undefined} />;
  };
  return (
    <div className="avg">
      <p className="note">{labels.example}</p>
      <section className="avg-card">
        <QuoteFields locale={locale} tickers={tickers} label={c.sell} value={values.sell} onChange={update('sell')} replaceOnPick />
        <div className="avg-pair">{field('buy', c.buy)}{field('shares', labels.shares)}</div>
        <div className="avg-pair">{field('buyFee', labels.fee)}{field('sellFee', c.sellFee)}</div>
        {field('dividends', c.dividends)}
        {locale !== 'en' && <>
          <div className="avg-pair">{field('buyFx', c.buyFx)}{field('sellFx', c.sellFx)}</div>
          <p className="note">{c.fxHint}</p>
        </>}
        <p className="note">{labels.privacy}</p>
      </section>
      <ProfitResults locale={locale} result={stockProfit(values)} />
      <p className="note">{c.disclaimer}</p>
    </div>
  );
}

export function ProfitResults({ locale, result: r }: { locale: Loc; result: ReturnType<typeof stockProfit> }) {
  const c = PROFIT_COPY[locale];
  const local = locale !== 'en' && r?.local;
  const amounts = local && localWhole(local);
  return (
    <section className="avg-results" aria-live="polite" aria-atomic="true">
      <h2>{c.profit}</h2>
      {!r ? <p className="avg-error">{c.invalid}</p> : <>
        <strong>{sign(r.profit, 4)}{usd(r.profit)}</strong>
        <dl>
          <div><dt>{c.returnPct}</dt><dd>{pct(r.returnPct)}</dd></div>
          <div><dt>{c.invested}</dt><dd>{usd(r.invested)}</dd></div>
          <div><dt>{c.received}</dt><dd>{usd(r.received)}</dd></div>
          <div><dt>{c.breakEven}</dt><dd>{usd(r.breakEven)}</dd></div>
        </dl>
        {locale !== 'en' && r.invalidFx && <p className="avg-error">{c.invalidFx}</p>}
        {local && amounts && <>
          <h2 style={{ marginTop: 16 }}>{c.local}</h2>
          <strong>{localMoney(amounts.profit, c.unit)}</strong>
          <dl>
            <div><dt>{c.returnPct}</dt><dd>{pct(local.returnPct)}</dd></div>
            <div><dt>{c.priceEffect}</dt><dd>{localMoney(amounts.priceEffect, c.unit)}</dd></div>
            <div><dt>{c.fxEffect}</dt><dd>{localMoney(amounts.fxEffect, c.unit)}</dd></div>
          </dl>
        </>}
      </>}
    </section>
  );
}
