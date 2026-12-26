'use client';

import { signedPercent } from '@/lib/app/displayNumbers';
import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { rcAppUserId } from '@/lib/app/watchlistAlerts';
import { maskedText, type CardData, type Locale } from '@/lib/futuresShock/event';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import styles from './futuresShock.module.css';

/**
 * ★12/4 대표 «급락 브리핑처럼 짧게 — 메인 위쪽·지수 옆에 왜» — 장외 나스닥 선물 급변 브리핑.
 *   · 히어로(로고 아래) = 시장 급락 브리핑(SelloffCard)과 같은 한 장: 제목·칩·«왜» 한 줄. 누르면 그 자리에서 펼친다.
 *   · (12/4 대표: 지수 칸 «왜» 줄은 뺀다 — 누르면 화면이 위로 튀어 로고가 사라졌다)
 *   · 접힘 상태에 «해석 자세히 보기 ⌄» 줄 — 눌러서 더 볼 수 있다는 것이 보이게(대표 12/4).
 *   · 사건이 없으면 둘 다 렌더 0 — 평상시 배치 변화 0.
 */
const COPY = {
  ko: { down: '나스닥 선물 급락', up: '나스닥 선물 급등', why: '왜', what: '선물 움직임', bg: '배경', read: '시장 해석', watch: '개장 관찰점', pro: 'PRO로 해석 보기', more: '해석 자세히 보기', less: '접기' },
  en: { down: 'Nasdaq futures selloff', up: 'Nasdaq futures rally', why: 'Why', what: 'What moved', bg: 'Background', read: 'Market read', watch: 'Watch at the open', pro: 'See the read with PRO', more: 'See the full read', less: 'Show less' },
  ja: { down: 'ナスダック先物 急落', up: 'ナスダック先物 急騰', why: '理由', what: '先物の動き', bg: '背景', read: '市場の読み筋', watch: '寄り付きの注目点', pro: 'PROで読み筋を見る', more: '読み筋を詳しく見る', less: '閉じる' },
} as const;

export type ActiveShock = Extract<CardData, { active: true }>;
const signed = (n: number) => signedPercent(n, 2);
const etTime = (at: number, locale: Locale) => new Intl.DateTimeFormat(locale, {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(at)) + ' ET';

/** 공개 GET 을 1분마다 다시 읽는다(화면이 보일 때만). 만료·꺼짐·실패면 null. */
export function useFuturesShock(locale: Locale, isPro: boolean): ActiveShock | null {
  const [edition, setEdition] = useState<{ locale: Locale; isPro: boolean; data: CardData }>();
  const [, tick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    let busy = false;
    const update = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const uid = isPro ? await rcAppUserId() : null;
        const res = await fetch('/api/market/futures-shock?locale=' + locale + (uid ? '&access=pro' : ''), {
          cache: 'no-store', signal: ctrl.signal, headers: uid ? { 'x-rc-app-user-id': uid, 'x-rc-platform': Capacitor.getPlatform() } : undefined,
        });
        const data: CardData = res.ok ? await res.json() : { active: false };
        if (!ctrl.signal.aborted) setEdition({ locale, isPro, data });
      } catch { if (!ctrl.signal.aborted) setEdition(undefined); }
      finally { busy = false; }
    };
    void update();
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => { ctrl.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [locale, isPro]);
  const data = edition?.locale === locale && edition.isPro === isPro && edition.data.active && edition.data.expiresAt > Date.now() ? edition.data : null;
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.max(0, data.expiresAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [data]);
  return data;
}

type ViewProps = { data: CardData; locale: Locale; isPro: boolean; expanded: boolean; toggle(): void; onPaywall(): void; compact?: boolean };

/** 히어로 브리핑 한 장 — 접힘: 제목·칩·«왜» 두 줄 · 펼침: 배경·해석·관찰점(무료는 해석·관찰점 흐림 → PRO) */
export function ShockView({ data, locale, isPro, expanded, toggle, onPaywall, compact }: ViewProps) {
  if (!data.active) return null;
  const t = COPY[locale], x = data.text, down = data.direction === 'down';
  const chips = data.chips?.length ? data.chips : [{ name: 'NQ', pct: data.move }];
  // ★12/5 대표 «급락 브리핑과 같이 뜨면 메인을 다 덮는다 — 급락 브리핑 위주, 하나는 작게»: 급락 브리핑이 있으면 한 줄로 접어 그 아래에 둔다. 누르면 원래 카드로 펼친다.
  if (compact && !expanded) {
    const nq = chips.find(c => c.name === 'NQ') ?? chips[0];
    return <section id="futures-shock" className={styles.wrap}>
      <button type="button" className={`${styles.mini} ${down ? styles.down : styles.up}`} aria-expanded={false} onClick={toggle}>
        <span className={styles.alert}><i className={styles.dot} aria-hidden="true" />{down ? t.down : t.up}</span>
        {nq && <span className={styles.chip}>{nq.name} <b className={nq.pct < 0 ? styles.bad : styles.ok}>{signed(nq.pct)}</b></span>}
        <span className={styles.time}>{etTime(data.at, locale)} ›</span>
      </button>
    </section>;
  }
  return <section id="futures-shock" className={styles.wrap}>
    <div className={`${styles.card} ${down ? styles.down : styles.up}`}>
      <button type="button" className={styles.head} aria-expanded={expanded} onClick={toggle}>
        <span className={styles.title}>
          <span className={styles.alert}><i className={styles.dot} aria-hidden="true" />{down ? t.down : t.up}</span>
          <span className={styles.time}>{etTime(data.at, locale)}</span>
        </span>
        <span className={styles.chips}>{chips.map(c => <span className={styles.chip} key={c.name}>{c.name} <b className={(c.name === 'VIX' ? c.pct > 0 : c.pct < 0) ? styles.bad : styles.ok}>{signed(c.pct)}</b></span>)}</span>
        <span className={styles.why} lang={locale}><span className={styles.label}>{t.why}</span> {x.cause}</span>
        {!expanded && <span className={styles.more}>{t.more} <i className={styles.chev} aria-hidden="true" /></span>}
      </button>
      {expanded && <div className={styles.body} lang={locale}>
        <p><span className={styles.label}>{t.what}</span> {x.what}</p>
        <p><span className={styles.label}>{t.bg}</span> {x.why}</p>
        {isPro && data.proText
          ? <><p><span className={styles.label}>{t.read}</span> {x.read}</p><p><span className={styles.label}>{t.watch}</span> {x.watch}</p></>
          : <button type="button" className={styles.lock} onClick={onPaywall}>
              <span aria-hidden="true" className={styles.blur}>{maskedText(x.read)} {maskedText(x.watch)}</span><b>{t.pro}</b>
            </button>}
        {data.sources.length > 0 && <small className={styles.src}>{data.sources.map(n => <span key={n.id}>{n.source} · {etTime(Date.parse(n.publishedAt), locale)}</span>)}</small>}
        <button type="button" className={styles.less} onClick={toggle}>{t.less} <i className={`${styles.chev} ${styles.flip}`} aria-hidden="true" /></button>
      </div>}
    </div>
  </section>;
}

/** 히어로 슬롯 — 계측(노출·펼침·페이월)과 푸시 딥링크(#futures-shock) 스크롤을 맡는다. */
export function FuturesShockCard({ data, locale, isPro, expanded, setExpanded, onPaywall, compact }: {
  data: ActiveShock | null; locale: Locale; isPro: boolean; expanded: boolean; setExpanded(v: boolean): void; onPaywall(): void; compact?: boolean;
}) {
  const shown = useRef('');
  useEffect(() => {
    if (!data || shown.current === data.id) return;
    shown.current = data.id;
    trackFunnel('shock_card_shown', { src: 'dash' });
    if (location.hash === '#futures-shock') { setExpanded(true); document.getElementById('futures-shock')?.scrollIntoView(); }
  }, [data, setExpanded]);
  if (!data) return null;
  return <ShockView data={data} locale={locale} isPro={isPro} expanded={expanded} compact={compact}
    toggle={() => { if (!expanded) trackFunnel('shock_card_expand', { src: 'dash' }); setExpanded(!expanded); }}
    onPaywall={() => { trackFunnel('shock_card_paywall', { src: 'dash' }); onPaywall(); }} />;
}
