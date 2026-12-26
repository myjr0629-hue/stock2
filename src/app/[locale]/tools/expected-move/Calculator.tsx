'use client';

import { useState } from 'react';
import { EM_COPY, EM_EXAMPLE, ivMove, straddleMove, type EmLoc, type EmResult } from '@/lib/seo/expectedMoveTool';

type Key = keyof typeof EM_EXAMPLE;
const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (s: string) => (s.trim() ? Number(s.replace(/,/g, '')) : NaN);

export default function Calculator({ locale }: { locale: EmLoc }) {
  const t = EM_COPY[locale];
  const [v, setV] = useState<Record<Key, string>>(EM_EXAMPLE);
  const field = (k: Key, id: string) => (
    <label key={id} htmlFor={id}>
      <span>{t[k]}</span>
      <input id={id} inputMode="decimal" autoComplete="off" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </label>
  );
  const out = (r: EmResult | null) => (
    <div className="em-out" aria-live="polite">
      {r ? (
        <>
          <span>{t.move}</span>
          <strong>±{usd(r.move)} (±{r.pct.toFixed(1)}%)</strong>
          <span>{t.range}</span>
          <b>{usd(r.low)} – {usd(r.high)}</b>
        </>
      ) : <p>{t.bad}</p>}
    </div>
  );
  return (
    <>
      <p className="em-note">{t.ex}</p>
      <section className="em-card">
        <h2>{t.aT}</h2>
        {field('price', 'a-price')}{field('call', 'a-call')}{field('put', 'a-put')}
        {out(straddleMove(num(v.price), num(v.call), num(v.put)))}
      </section>
      <section className="em-card">
        <h2>{t.bT}</h2>
        {field('price', 'b-price')}{field('iv', 'b-iv')}{field('days', 'b-days')}
        {out(ivMove(num(v.price), num(v.iv), num(v.days)))}
      </section>
    </>
  );
}
