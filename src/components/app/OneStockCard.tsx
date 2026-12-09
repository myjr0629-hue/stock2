'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ONE_STOCK_PICKS_KEY, oneStockCopy, validStockCard, type OneStockSession, type StockCard } from '@/lib/app/oneStock';
import { autoOpenCardReady } from '@/lib/app/oneStockAutoOpen';
import { stockReleaseAt } from '@/lib/app/watchlistInsights';
import { getWatchlistStore } from '@/lib/app/watchlist';
import { useOneStockSession } from './useOneStock';
import styles from './OneStockCard.module.css';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { isAppInForeground } from '@/lib/native/appActivity';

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

// 자동 열기 직후 700ms 안에 아직 보이는 같은 카드를 누르면 한 번 더 이동하지 않는다.
// 사람이 누른 것끼리는 origin/main 그대로(이동 취소 뒤 재탭 등 항상 연다 · 관문 검토 2차 12/9).
let lastAutoOpen: { ticker: string; at: number } | null = null;
const AUTO_REOPEN_GUARD_MS = 700;
function openStockCard(session: OneStockSession, ticker: string, locale: string, router: ReturnType<typeof useRouter>, tapped = false) {
  const now = performance.now(); // 경과 시간은 단조 시계로(기기 시계 조정에 영향 없음 · 관문 검토 3차)
  if (tapped && lastAutoOpen && lastAutoOpen.ticker === ticker && now - lastAutoOpen.at < AUTO_REOPEN_GUARD_MS) return;
  if (!tapped) lastAutoOpen = { ticker, at: now };
  session.fromCard(ticker);
  if (tapped && !tapCounted) { tapCounted = true; trackFunnel('onestock_why', { src: 'os_card_tap' }); }
  router.push(`/${locale}/app-view/cmd?t=${encodeURIComponent(ticker)}`);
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
      autoOpenCardReady.get(session)?.();
      if (document.visibilityState === 'hidden') return;
      setCard(null);
      const controller = request = new AbortController();
      void selectCard(controller.signal).then(data => ({ data, ok: true }), () => ({ data: null, ok: false })).then(({ data, ok }) => {
        if (controller.signal.aborted) return;
        setCard(data);
        autoOpenCardReady.get(session)?.({ card: data, open: ticker => openStockCard(session, ticker, locale, router) });
        if (ok && !data && !noCardCounted) { noCardCounted = true; trackFunnel('onestock_why', { src: 'os_nocard' }); }
      });
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('app:resume', refresh);
    return () => {
      request?.abort();
      autoOpenCardReady.get(session)?.();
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
  // 네이티브 일시정지는 카드가 생기기 전(후보 조회 중)부터 따라간다 — 컴포넌트가 붙은 순간부터(관문 12/8 11:05)
  const pausedRef = useRef(false);
  useEffect(() => {
    const pause = () => { pausedRef.current = true; };
    const resume = () => { pausedRef.current = false; };
    document.addEventListener('app:pause', pause);
    document.addEventListener('app:resume', resume);
    return () => {
      document.removeEventListener('app:pause', pause);
      document.removeEventListener('app:resume', resume);
    };
  }, []);
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || seenCounted || typeof IntersectionObserver === 'undefined') return;
    // 실제 보임 = 0.25초 표본 4번 연속(면적 50%+·전경·시트에 가리지 않음). 이벤트 순서와 무관하게 표본만 본다(관문 12/8 10:58·11:05).
    let inView = false;
    let streak = 0;
    let disposed = false;
    let sampler: ReturnType<typeof setInterval> | undefined;
    const covered = () => coveringSheet() || !!document.querySelector('[aria-modal="true"]');
    const stop = () => { clearInterval(sampler); sampler = undefined; streak = 0; };
    const sample = () => {
      if (disposed) return;
      // 앱 공용 전경 상태도 본다 — 일시정지 «뒤에» 붙은 카드는 pausedRef 가 false 로 시작한다(관문 12/8 11:33)
      const ok = inView && !pausedRef.current && isAppInForeground() && !covered();
      streak = ok ? streak + 1 : 0;
      if (streak < 4 || seenCounted) return;
      seenCounted = true;
      trackFunnel('onestock_why', { src: 'os_card_seen' });
      stop();
      observer.disconnect();
    };
    const observer = new IntersectionObserver(entries => {
      if (disposed || seenCounted) return; // 정리 뒤·기록 뒤 늦게 온 관찰값은 버린다(관문 12/8 11:33·13:0x)
      const entry = entries[entries.length - 1];
      inView = !!entry?.isIntersecting && entry.intersectionRatio >= 0.5;
      if (!inView) stop();
      else if (!sampler) sampler = setInterval(sample, 250);
    }, { threshold: [0, 0.5, 1] });
    observer.observe(el);
    return () => { disposed = true; stop(); observer.disconnect(); };
  }, [card, available, session]);
  if (!available || !session || !validStockCard(card)) return null;
  const copy = oneStockCopy(locale);
  // 카드 어디를 눌러도 연다(12/8 r5 — 티커·변동폭을 눌러도 반응 없던 것). 배치·문구는 그대로.
  const open = () => {
    if (!validStockCard(card)) {
      setCard(null);
      return;
    }
    openStockCard(session, card.ticker, locale, router, true);
  };
  return <section ref={sectionRef} className={styles.card} lang={locale} onClick={open} data-haptic="" style={{ cursor: 'pointer' }}>
    <strong>{copy.title}</strong>
    <div className={styles.row}><b>{card.ticker}</b><span>{copy.earnings} {earningsDay(card.date, locale)}</span>
      <span className={styles.move}>{copy.move} <b>±{card.pct.toFixed(1)}%</b></span></div>
    <div className={styles.sub}>{copy.sub}</div>
    <button type="button" onClick={event => { event?.stopPropagation(); open(); }}>{copy.open}</button>
  </section>;
}
