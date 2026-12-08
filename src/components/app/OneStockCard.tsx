'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ONE_STOCK_PICKS_KEY, oneStockCopy, validStockCard, type StockCard } from '@/lib/app/oneStock';
import { stockReleaseAt } from '@/lib/app/watchlistInsights';
import { getWatchlistStore } from '@/lib/app/watchlist';
import { useOneStockSession } from './useOneStock';
import styles from './OneStockCard.module.css';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { subscribePaymentSheetActivity } from '@/lib/app/paymentSheetActivity';

// ★12/6 진단 — «카드 후보 없음»(조회 성공·후보 0)을 WebView 콜드 스타트마다 한 번만 센다(onestock_why/os_nocard). 조회 실패는 세지 않는다.
let noCardCounted = false;
// ★12/8 열람 1/7 원인 판독 — 렌더(노출)와 실제 보임(면적 50%·1초)·누름을 콜드 스타트당 한 번씩 따로 센다.
let seenCounted = false;
let tapCounted = false;

async function selectCard(signal: AbortSignal) {
  const items = getWatchlistStore().getSnapshot().filter(item => item.src === 'onb');
  // 이전 설치는 담은 시각으로 복원한다. 같은 밀리초의 기존 항목은 저장 순서를 따른다.
  let picks = items.sort((a, b) => a.addedAt - b.addedAt).map(item => item.t);
  try {
    const order: unknown = JSON.parse(window.localStorage.getItem(ONE_STOCK_PICKS_KEY) ?? 'null');
    if (Array.isArray(order)) picks = order.filter((t): t is string => picks.includes(t));
  } catch { /* 손상된 순서는 이전 설치와 같이 처리 */ }
  if (picks.length) {
    const { savedOneStockPick } = await import('./firstRunValueData');
    const pick = await savedOneStockPick(picks);
    if (validStockCard(pick)) return pick;
  }
  if (signal.aborted) return null;
  const response = await fetch('/api/app/one-stock-card', { signal });
  if (!response.ok) throw new Error(`one-stock-card ${response.status}`); // 실패 = 카드 없음(화면 동일)·후보 없음으로 세지 않음
  const weekly = await response.json();
  return validStockCard(weekly) ? weekly : null;
}

// 실적일(YYYY-MM-DD, 미국 날짜)을 언어별 짧은 표기로 — 시간대 이동 없이 그 날짜 그대로
function earningsDay(date: string, locale: string) {
  const d = new Date(date + 'T12:00:00Z');
  if (Number.isNaN(d.getTime())) return date;
  return new Intl.DateTimeFormat(locale === 'ko' ? 'ko-KR' : locale === 'ja' ? 'ja-JP' : 'en-US',
    { timeZone: 'UTC', month: 'short', day: 'numeric', weekday: 'short' }).format(d);
}

export function OneStockCard({ locale }: { locale: string }) {
  const session = useOneStockSession();
  const available = !!session?.available && !session.ticker;
  const [card, setCard] = useState<StockCard | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const router = useRouter();
  useEffect(() => {
    setCard(null);
    if (!available || !session) return;
    let request: AbortController | undefined;
    const refresh = () => {
      request?.abort();
      if (document.visibilityState === 'hidden') return;
      setCard(null);
      const controller = request = new AbortController();
      void selectCard(controller.signal).then(data => ({ data, ok: true }), () => ({ data: null, ok: false })).then(({ data, ok }) => {
        if (controller.signal.aborted) return;
        setCard(data);
        if (ok && !data && !noCardCounted) { noCardCounted = true; trackFunnel('onestock_why', { src: 'os_nocard' }); }
      });
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('app:resume', refresh);
    return () => {
      request?.abort();
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('app:resume', refresh);
    };
  }, [session, available]);
  useEffect(() => {
    if (!available || !card || !session) return;
    const at = stockReleaseAt(card);
    if (at === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      const remaining = at - Date.now();
      if (remaining <= 0) setCard(null);
      else timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    };
    expire();
    const shown = () => { if (Date.now() < at && document.visibilityState !== 'hidden') session.showCard(); };
    shown();
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [available, card, session]);
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || seenCounted || typeof IntersectionObserver === 'undefined') return;
    // 면적 50% 이상이 연속 1초(전경·시트에 가리지 않음) — 50%↔100% 경계 통과로 다시 세지 않고, 콜백의 마지막 관찰값을 따른다(관문 12/8 10:58)
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inView = false;
    let paused = false;
    const stop = () => { clearTimeout(timer); timer = undefined; };
    const covered = () => coveringSheet() || !!document.querySelector('[aria-modal="true"]');
    const arm = () => {
      if (timer || !inView || paused || seenCounted) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (seenCounted || !inView || paused || document.visibilityState === 'hidden') return;
        // 가려져 있으면 걷힐 때까지 0.25초마다 보고, 걷힌 뒤 1초를 처음부터 센다
        if (covered()) { timer = setTimeout(function wait() { timer = covered() ? setTimeout(wait, 250) : undefined; if (!timer) arm(); }, 250); return; }
        seenCounted = true;
        trackFunnel('onestock_why', { src: 'os_card_seen' });
        observer.disconnect();
      }, 1_000);
    };
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      inView = !!entry?.isIntersecting && entry.intersectionRatio >= 0.5;
      if (inView) arm(); else stop();
    }, { threshold: [0, 0.5, 1] });
    const pause = () => { paused = true; stop(); };
    const resume = () => { paused = false; arm(); };
    const visibility = () => { if (document.visibilityState === 'hidden') pause(); else resume(); };
    // 시트가 덮는 동안 지난 시간은 세지 않는다 — 시트가 떠 있으면 타이머를 처음부터
    const sheet = () => { if (covered()) stop(); else arm(); };
    const unsubscribeSheet = subscribePaymentSheetActivity(sheet);
    document.addEventListener('app:pause', pause);
    document.addEventListener('app:resume', resume);
    document.addEventListener('visibilitychange', visibility);
    observer.observe(el);
    return () => {
      stop();
      observer.disconnect();
      unsubscribeSheet();
      document.removeEventListener('app:pause', pause);
      document.removeEventListener('app:resume', resume);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [card, available, session]);
  if (!available || !session || !validStockCard(card)) return null;
  const copy = oneStockCopy(locale);
  // 카드 어디를 눌러도 연다(12/8 r5 — 티커·변동폭을 눌러도 반응 없던 것). 배치·문구는 그대로.
  const open = () => {
    if (!validStockCard(card)) {
      setCard(null);
      return;
    }
    if (!tapCounted) { tapCounted = true; trackFunnel('onestock_why', { src: 'os_card_tap' }); }
    session.fromCard(card.ticker);
    router.push(`/${locale}/app-view/cmd?t=${encodeURIComponent(card.ticker)}`);
  };
  return <section ref={sectionRef} className={styles.card} lang={locale} onClick={open} style={{ cursor: 'pointer' }}>
    <strong>{copy.title}</strong>
    <div className={styles.row}><b>{card.ticker}</b><span>{copy.earnings} {earningsDay(card.date, locale)}</span>
      <span className={styles.move}>{copy.move} <b>±{card.pct.toFixed(1)}%</b></span></div>
    <div className={styles.sub}>{copy.sub}</div>
    <button type="button" onClick={event => { event?.stopPropagation(); open(); }}>{copy.open}</button>
  </section>;
}
