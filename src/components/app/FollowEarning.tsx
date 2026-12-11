'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FOLLOW_KEY, followCopy, followHref, isFollowDate, isFollowNumbers, readFollow, saveFollow, updateFollow, type Follow, type FollowNumbers } from '@/lib/app/followEarning';
import { stockReleasePending } from '@/lib/app/watchlistInsights';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { isAppInForeground } from '@/lib/native/appActivity';
import styles from './OneStockCard.module.css';

const copyOf = (locale: string) => followCopy[locale === 'ko' || locale === 'ja' ? locale : 'en'];

async function withFollowLock<T>(work: () => T): Promise<T> {
  return navigator.locks ? navigator.locks.request(FOLLOW_KEY, work) : work();
}

type Lookup = { saved: Follow | null; result: FollowNumbers | null };

// 꺼짐·읽기 실패·뒤늦은 응답은 모두 렌더 0. 복귀할 때 스위치와 확정 상태를 새로 읽는다.
function useFollowLookup(home = false) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      const { signal } = controller = new AbortController();
      setLookup(null);
      if (!isAppInForeground()) return;
      try {
        const saved = readFollow(window.localStorage);
        if (home && (!saved || saved.shown)) return;
        const query = home && saved ? `?t=${encodeURIComponent(saved.ticker)}&date=${saved.originalDate}` : '';
        const res = await fetchResponseWithDeadline('/api/app/follow-earning' + query, 6000, { cache: 'no-store', signal });
        if (!res.ok) return;
        const body = await res.json();
        if (signal.aborted || body?.on !== true) return;
        if (home && saved) {
          if (body.ticker !== saved.ticker || !isFollowDate(body.date)) return;
          const current = await withFollowLock(() => !signal.aborted && updateFollow(window.localStorage, saved, body.date, null));
          if (!current || signal.aborted) return;
          setLookup({ saved: { ...saved, date: body.date }, result: isFollowNumbers(body.result) ? body.result : null });
        } else setLookup({ saved, result: null });
      } catch { /* 저장소·네트워크를 확인할 수 없으면 다음 실행에 재시도 */ }
    };
    const pause = () => { controller?.abort(); setLookup(null); };
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('app:resume', refresh);
    document.addEventListener('app:pause', pause);
    return () => {
      controller?.abort();
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('app:resume', refresh);
      document.removeEventListener('app:pause', pause);
    };
  }, [home]);
  return lookup;
}

export function FollowEarningButton({ ticker, date, hour, epsActual, locale }: {
  ticker: string; date: string; hour?: string | null; epsActual?: number | null; locale: string;
}) {
  const lookup = useFollowLookup();
  const [savedHere, setSavedHere] = useState(false);
  const release = { date, hour, epsActual };
  if (!lookup || !isFollowDate(date) || !stockReleasePending(release, Date.now())) return null;
  if (lookup.saved && (lookup.saved.ticker !== ticker || ![lookup.saved.date, lookup.saved.originalDate].includes(date))) return null;
  const saved = savedHere || !!lookup.saved;
  const copy = copyOf(locale);
  return <button type="button" className={styles.strip} disabled={saved} onClick={async () => {
    try {
      if (!await withFollowLock(() => saveFollow(window.localStorage, ticker, release, Date.now()))) return;
      setSavedHere(true);
      trackFunnel('onestock_why', { src: 'follow_save' });
    } catch { /* 저장되지 않은 발표를 저장됨으로 표시하지 않는다 */ }
  }}>{saved ? copy.saved : copy.save}</button>;
}

function ResultText({ locale, saved, numbers }: { locale: string; saved: Follow; numbers: FollowNumbers }) {
  const copy = copyOf(locale);
  return <>
    <strong>{copy.title} · {saved.ticker}</strong>
    <span>{saved.date} · {copy.expected} {numbers.expected} → {copy.actual} {numbers.actual}</span>
  </>;
}

export function FollowEarningCard({ locale }: { locale: string }) {
  const lookup = useFollowLookup(true);
  const [displayed, setDisplayed] = useState<Lookup | null>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const router = useRouter();
  useEffect(() => {
    const saved = lookup?.saved, numbers = lookup?.result, el = marker.current;
    if (!saved || !numbers || !el) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const claim = () => {
      if (!active || !isAppInForeground() || !el?.isConnected) return;
      const box = el.getBoundingClientRect();
      if (box.bottom < 0 || box.top >= window.innerHeight || coveringSheet() || document.querySelector('[aria-modal="true"]')) {
        timer = setTimeout(attempt, 400);
        return;
      }
      if (updateFollow(window.localStorage, saved, saved.date, numbers)) {
        setDisplayed(lookup);
        trackFunnel('onestock_why', { src: 'follow_card_shown' });
      }
    };
    function attempt() { void withFollowLock(claim).catch(() => {}); }
    attempt();
    return () => { active = false; clearTimeout(timer); };
  }, [lookup]);
  if (!lookup?.saved || !lookup.result) return null;
  if (displayed !== lookup) return <span aria-hidden="true" ref={marker} style={{ display: 'block', height: 0 }} />;
  const saved = lookup.saved;
  return <button type="button" className={styles.card} style={{ width: '100%', textAlign: 'start' }} onClick={() => {
    trackFunnel('onestock_why', { src: 'follow_card_tap' });
    router.push(followHref(locale, saved));
  }}><ResultText locale={locale} saved={saved} numbers={lookup.result} /></button>;
}

// 다음 분기 일정이 표시되는 상세에서도 사용자가 탭한 발표와 수치를 그대로 보여 준다.
export function FollowEarningDetail({ ticker, date, locale }: { ticker: string; date: string; locale: string }) {
  const saved = useFollowLookup()?.saved;
  const ref = useRef<HTMLElement>(null);
  const show = saved?.ticker === ticker && saved.date === date && !!saved.shown;
  useEffect(() => { if (show) ref.current?.scrollIntoView({ block: 'center' }); }, [show, date, ticker]);
  if (!show || !saved.shown) return null;
  return <section className={styles.card} ref={ref}><ResultText locale={locale} saved={saved} numbers={saved.shown} /></section>;
}
