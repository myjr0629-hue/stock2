'use client';

import { useEffect, useRef, useState } from 'react';
import type { CardData, Locale } from '@/lib/futuresShock/event';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import styles from './futuresShock.module.css';

const labels = {
  ko: ['자세히', '접기', '선물 움직임', '배경', '시장 해석', '개장 관찰점', 'PRO로 보기'],
  en: ['Details', 'Show less', 'What moved', 'Why', 'Market read', 'Watch at the open', 'View with PRO'],
  ja: ['詳しく見る', '閉じる', '先物の動き', '背景', '市場の読み筋', '寄り付きの注目点', 'PROで見る'],
};
type Props = { locale: Locale; isPro: boolean; onPaywall(): void };

export function ShockView({ data, locale, isPro, onPaywall, expanded, toggle }: Props & { data: CardData; expanded: boolean; toggle(): void }) {
  if (!data.active) return null;
  const l = labels[locale], t = data.text;
  return <section id="futures-shock" className={styles.card} aria-label={t.headline}>
    <strong className={data.direction === 'down' ? styles.down : styles.up}>NQ {data.move >= 0 ? '+' : ''}{data.move.toFixed(2)}%</strong>
    <h2>{t.headline}</h2>
    {expanded
      ? <><h3>{l[2]}</h3><p>{t.what}</p><h3>{l[3]}</h3><p>{t.why}</p></>
      : <p className={styles.preview}>{t.why}</p>}
    {expanded && <>
      {isPro ? <><h3>{l[4]}</h3><p>{t.read}</p><h3>{l[5]}</h3><p>{t.watch}</p></> :
        <button type="button" className={styles.lock} onClick={onPaywall}>
          <span aria-hidden="true" className={styles.blur}>{t.read} {t.watch}</span><b>{l[6]}</b>
        </button>}
    </>}
    {data.sources.length > 0 && <small>{data.sources.map(n => <span key={n.id}>{n.source} · {new Intl.DateTimeFormat(locale, {
      timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(n.publishedAt))} ET</span>)}</small>}
    <button type="button" aria-expanded={expanded} onClick={toggle}>{l[expanded ? 1 : 0]}</button>
  </section>;
}

export function FuturesShockCard(props: Props) {
  const { locale } = props;
  const [edition, setEdition] = useState<{ locale: Locale; data: CardData }>();
  const [expanded, setExpanded] = useState('');
  const shown = useRef('');
  useEffect(() => {
    const ctrl = new AbortController();
    let busy = false;
    const update = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch('/api/market/futures-shock?locale=' + locale, { cache: 'no-store', signal: ctrl.signal });
        const data: CardData = res.ok ? await res.json() : { active: false };
        if (!ctrl.signal.aborted) setEdition({ locale, data });
      } catch { if (!ctrl.signal.aborted) setEdition(undefined); }
      finally { busy = false; }
    };
    void update();
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => { ctrl.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [locale]);
  const data = edition?.locale === locale && edition.data.active && edition.data.expiresAt > Date.now() ? edition.data : null;
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => setEdition(undefined), Math.max(0, data.expiresAt - Date.now()));
    if (shown.current !== data.id) {
      shown.current = data.id;
      trackFunnel('shock_card_shown', { src: 'dash' });
      if (location.hash === '#futures-shock') document.getElementById('futures-shock')?.scrollIntoView();
    }
    return () => clearTimeout(timer);
  }, [data]);
  if (!data) return null;
  return <ShockView {...props} data={data} expanded={expanded === data.id} toggle={() => {
    if (expanded !== data.id) trackFunnel('shock_card_expand', { src: 'dash' });
    setExpanded(expanded === data.id ? '' : data.id);
  }} onPaywall={() => { trackFunnel('shock_card_paywall', { src: 'dash' }); props.onPaywall(); }} />;
}
