'use client';

import { useEffect, useRef, useState } from 'react';
import type { CardData, Locale } from '@/lib/futuresShock/event';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import styles from './futuresShock.module.css';

/**
 * ★12/4 대표 «급락 브리핑처럼 짧게 — 메인 위쪽·지수 옆에 왜» — 장외 나스닥 선물 급변 브리핑.
 *   · 히어로(로고 아래) = 시장 급락 브리핑(SelloffCard)과 같은 한 장: 제목·칩·«왜» 한 줄. 누르면 그 자리에서 펼친다.
 *   · 지수 칸 아래 = «왜» 한 줄(WhyLine). 누르면 위 브리핑으로 올라가 펼친다.
 *   · 사건이 없으면 둘 다 렌더 0 — 평상시 배치 변화 0.
 */
const COPY = {
  ko: { down: '나스닥 선물 급락', up: '나스닥 선물 급등', why: '왜', what: '선물 움직임', bg: '배경', read: '시장 해석', watch: '개장 관찰점', pro: 'PRO로 해석 보기', more: '자세히', less: '접기' },
  en: { down: 'Nasdaq futures selloff', up: 'Nasdaq futures rally', why: 'Why', what: 'What moved', bg: 'Background', read: 'Market read', watch: 'Watch at the open', pro: 'See the read with PRO', more: 'Details', less: 'Less' },
  ja: { down: 'ナスダック先物 急落', up: 'ナスダック先物 急騰', why: '理由', what: '先物の動き', bg: '背景', read: '市場の読み筋', watch: '寄り付きの注目点', pro: 'PROで読み筋を見る', more: '詳しく', less: '閉じる' },
} as const;

export type ActiveShock = Extract<CardData, { active: true }>;
const signed = (n: number) => (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
const etTime = (at: number, locale: Locale) => new Intl.DateTimeFormat(locale, {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(at)) + ' ET';

/** 공개 GET 을 1분마다 다시 읽는다(화면이 보일 때만). 만료·꺼짐·실패면 null. */
export function useFuturesShock(locale: Locale): ActiveShock | null {
  const [edition, setEdition] = useState<{ locale: Locale; data: CardData }>();
  const [, tick] = useState(0);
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
    const timer = setTimeout(() => tick(n => n + 1), Math.max(0, data.expiresAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [data]);
  return data;
}

type ViewProps = { data: CardData; locale: Locale; isPro: boolean; expanded: boolean; toggle(): void; onPaywall(): void };

/** 히어로 브리핑 한 장 — 접힘: 제목·칩·«왜» 두 줄 · 펼침: 배경·해석·관찰점(무료는 해석·관찰점 흐림 → PRO) */
export function ShockView({ data, locale, isPro, expanded, toggle, onPaywall }: ViewProps) {
  if (!data.active) return null;
  const t = COPY[locale], x = data.text, down = data.direction === 'down';
  const chips = data.chips?.length ? data.chips : [{ name: 'NQ', pct: data.pct }];
  return <section id="futures-shock" className={styles.wrap}>
    <div className={`${styles.card} ${down ? styles.down : styles.up}`}>
      <button type="button" className={styles.head} aria-expanded={expanded} onClick={toggle}>
        <span className={styles.title}>
          <span className={styles.alert}><i className={styles.dot} aria-hidden="true" />{down ? t.down : t.up}</span>
          <span className={styles.time}>{etTime(data.at, locale)} {expanded ? '⌃' : '›'}</span>
        </span>
        <span className={styles.chips}>{chips.map(c => <span className={styles.chip} key={c.name}>{c.name} <b className={(c.name === 'VIX' ? c.pct > 0 : c.pct < 0) ? styles.bad : styles.ok}>{signed(c.pct)}</b></span>)}</span>
        <span className={styles.why} lang={locale}><span className={styles.label}>{t.why}</span> {x.cause}</span>
      </button>
      {expanded && <div className={styles.body} lang={locale}>
        <p><span className={styles.label}>{t.what}</span> {x.what}</p>
        <p><span className={styles.label}>{t.bg}</span> {x.why}</p>
        {isPro
          ? <><p><span className={styles.label}>{t.read}</span> {x.read}</p><p><span className={styles.label}>{t.watch}</span> {x.watch}</p></>
          : <button type="button" className={styles.lock} onClick={onPaywall}>
              <span aria-hidden="true" className={styles.blur}>{x.read} {x.watch}</span><b>{t.pro}</b>
            </button>}
        {data.sources.length > 0 && <small className={styles.src}>{data.sources.map(n => <span key={n.id}>{n.source} · {etTime(Date.parse(n.publishedAt), locale)}</span>)}</small>}
      </div>}
    </div>
  </section>;
}

/** 히어로 슬롯 — 계측(노출·펼침·페이월)과 푸시 딥링크(#futures-shock) 스크롤을 맡는다. */
export function FuturesShockCard({ data, locale, isPro, expanded, setExpanded, onPaywall }: {
  data: ActiveShock | null; locale: Locale; isPro: boolean; expanded: boolean; setExpanded(v: boolean): void; onPaywall(): void;
}) {
  const shown = useRef('');
  useEffect(() => {
    if (!data || shown.current === data.id) return;
    shown.current = data.id;
    trackFunnel('shock_card_shown', { src: 'dash' });
    if (location.hash === '#futures-shock') { setExpanded(true); document.getElementById('futures-shock')?.scrollIntoView(); }
  }, [data, setExpanded]);
  if (!data) return null;
  return <ShockView data={data} locale={locale} isPro={isPro} expanded={expanded}
    toggle={() => { if (!expanded) trackFunnel('shock_card_expand', { src: 'dash' }); setExpanded(!expanded); }}
    onPaywall={() => { trackFunnel('shock_card_paywall', { src: 'dash' }); onPaywall(); }} />;
}

/** 지수 칸 아래 «왜» 한 줄 — 누르면 히어로 브리핑으로 올라가 펼친다. */
export function ShockWhyLine({ data, locale, open }: { data: ActiveShock | null; locale: Locale; open(): void }) {
  if (!data) return null;
  const t = COPY[locale];
  return <button type="button" className={`${styles.line} ${data.direction === 'down' ? styles.down : styles.up}`} lang={locale}
    onClick={() => { trackFunnel('shock_card_expand', { src: 'dash' }); open(); document.getElementById('futures-shock')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
    <span className={styles.label}>{t.why}</span> <span className={styles.lineText}>NQ {signed(data.pct)} · {data.text.cause}</span> ›
  </button>;
}
