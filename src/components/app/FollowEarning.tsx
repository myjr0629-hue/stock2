'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FOLLOW_KEY, claimFollow, finishFollow, followCopy, followHref, isFollowDate, isFollowNumbers, readFollow, saveFollow, updateFollowDate, type Follow, type FollowNumbers } from '@/lib/app/followEarning';
import { etDateOf } from '@/lib/marketCalendar';
import { etWallToMs, addDaysYmd } from '@/lib/earningsWeek';
import { normalizeEarningsHour } from '@/lib/earningsDate';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { isAppInForeground } from '@/lib/native/appActivity';
import styles from './OneStockCard.module.css';

const copyOf = (locale: string) => followCopy[locale === 'ko' || locale === 'ja' ? locale : 'en'];

async function withFollowLock<T>(work: () => T | Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(FOLLOW_KEY, work) : work();
}

async function getEvent(ticker: string, date: string, signal: AbortSignal) {
  const query = new URLSearchParams({ t: ticker, date });
  const res = await fetchResponseWithDeadline('/api/app/follow-earning?' + query, 6000, { cache: 'no-store', signal });
  if (!res.ok) return null;
  const body = await res.json();
  if (signal.aborted || body?.on !== true || body.ticker !== ticker || !isFollowDate(body.date)) return null;
  if (body.result !== null && !isFollowNumbers(body.result)) return null;
  return { date: body.date as string, missingHour: body.hour === '', result: body.result as FollowNumbers | null };
}

type Lookup = { revision: number; signal: AbortSignal; missingHour: boolean; saved: Follow | null; ticker: string; requestedDate: string; date: string; result: FollowNumbers | null };

function useFollowLookup(view: 'card' | 'button' | 'detail', ticker?: string, date?: string) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const revision = useRef(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    const pause = () => { controller?.abort(); setLookup(null); };
    const refresh = async () => {
      pause();
      if (!isAppInForeground()) return;
      const { signal } = controller = new AbortController();
      try {
        const saved = readFollow(window.localStorage);
        if (view === 'card' && (!saved || saved.shown)) return;
        if (view === 'detail' && (!saved || saved.ticker !== ticker || saved.date !== date)) return;
        const symbol = ticker ?? saved?.ticker, requestedDate = date ?? saved?.originalDate;
        if (!symbol || !isFollowDate(requestedDate)) return;
        const event = await getEvent(symbol, requestedDate, signal);
        if (!event || signal.aborted) return;
        if (view === 'card' && saved) {
          const current = await withFollowLock(() => !signal.aborted && updateFollowDate(window.localStorage, saved, event.date));
          if (!current || signal.aborted) return;
        }
        setLookup({ signal, revision: ++revision.current, saved, ticker: symbol, requestedDate, ...event });
      } catch { /* 다음 진입이나 복귀에서 재조회 */ }
    };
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
  }, [view, ticker, date]);
  if ((ticker && lookup?.ticker !== ticker) || (date && lookup?.requestedDate !== date)) return null;
  return lookup;
}

export function FollowEarningButton({ ticker, date, hour, locale }: { ticker: string; date: string; hour?: string | null; locale: string }) {
  const session = normalizeEarningsHour(hour);
  if (!isFollowDate(date) || date < etDateOf(Date.now()) || (session !== 'bmo' && session !== 'amc')) return null;
  return <SaveButton key={ticker + date} ticker={ticker} date={date} locale={locale} />;
}

function SaveButton({ ticker, date, locale }: { ticker: string; date: string; locale: string }) {
  const lookup = useFollowLookup('button', ticker, date);
  const [savedHere, setSavedHere] = useState(false);
  const [hidden, setHidden] = useState<Lookup | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (!lookup || lookup.result || lookup.missingHour) return;
    const lastDay = date < lookup.date ? date : lookup.date;
    const expires = etWallToMs(addDaysYmd(lastDay, 1), '00:00');
    if (expires === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      const remaining = expires - Date.now();
      if (remaining <= 0) setHidden(lookup);
      else timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    };
    expire();
    return () => clearTimeout(timer);
  }, [date, lookup]);
  const canSave = (event: Awaited<ReturnType<typeof getEvent>>) => {
    const today = etDateOf(Date.now());
    return event && !event.result && !event.missingHour && date >= today && event.date >= today;
  };
  if (!lookup || lookup === hidden || !canSave(lookup)) return null;
  if (lookup.saved && (lookup.saved.ticker !== ticker ||
    ![date, lookup.date].some(d => d === lookup.saved?.originalDate || d === lookup.saved?.date))) return null;
  const saved = savedHere || !!lookup.saved;
  const copy = copyOf(locale);
  return <button type="button" className={styles.strip} disabled={saved} onClick={async () => {
    if (saved || pending.current) return;
    pending.current = true;
    try {
      const stored = await withFollowLock(async () => {
        if (lookup.signal.aborted) return false;
        const fresh = await getEvent(ticker, date, lookup.signal);
        if (lookup.signal.aborted) return false;
        if (!canSave(fresh)) { setHidden(lookup); return false; }
        return saveFollow(window.localStorage, ticker, date);
      });
      if (!stored) return;
      setSavedHere(true);
      trackFunnel('onestock_why', { src: 'follow_save' });
    } catch { if (!lookup.signal.aborted) setHidden(lookup); }
    finally { pending.current = false; }
  }}>{saved ? copy.saved : copy.save}</button>;
}

function ResultText({ locale, ticker, date, numbers }: { locale: string; ticker: string; date: string; numbers: FollowNumbers }) {
  const copy = copyOf(locale);
  return <>
    <strong>{copy.title} · {ticker}</strong>
    <span>{date} · {copy.expected} {numbers.expected} → {copy.actual} {numbers.actual}</span>
  </>;
}

export function FollowEarningCard({ locale }: { locale: string }) {
  const lookup = useFollowLookup('card');
  if (!lookup?.saved || !lookup.result) return null;
  return <VisibleCard key={lookup.revision} signal={lookup.signal} saved={{ ...lookup.saved, date: lookup.date }} locale={locale} />;
}

function halfAboveTabbar(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const bar = document.querySelector('.app-tabbar')?.getBoundingClientRect();
  const bottom = bar && bar.height > 0 ? Math.min(window.innerHeight, bar.top)
    : window.innerHeight - (parseFloat(window.getComputedStyle?.(el).getPropertyValue('--app-tabbar-height') ?? '') || 60);
  const width = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(0, rect.left));
  const height = Math.max(0, Math.min(rect.bottom, bottom) - Math.max(0, rect.top));
  return width * height >= rect.width * rect.height / 2;
}

function VisibleCard({ saved, locale, signal }: { saved: Follow; locale: string; signal: AbortSignal }) {
  const router = useRouter();
  const tapping = useRef(false);
  const body = useRef<HTMLSpanElement>(null);
  const [numbers, setNumbers] = useState<FollowNumbers | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const { ticker, originalDate, date } = saved;
  useEffect(() => {
    if (dismissed) return;
    const el = body.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setDismissed(true); return; }
    const target = { ticker, originalDate, date, shown: null };
    const owner = crypto.getRandomValues(new Uint32Array(4)).join('-');
    let request: AbortController | undefined;
    let owns = false, done = false, inView = false, halfVisible = false;
    let renewAt = 0;
    let visibleSince: number | null = null;
    const clear = () => {
      request?.abort();
      request = undefined;
      visibleSince = null;
      if (owns) finishFollow(window.localStorage, target, owner, false);
      owns = false;
    };
    function stop() {
      done = true;
      clearInterval(timer);
      observer.disconnect();
      clear();
    }
    const dismiss = () => { stop(); setDismissed(true); };
    const eligible = () => inView && isAppInForeground() && !coveringSheet() && !document.querySelector('[aria-modal="true"]');
    const display = async (signal: AbortSignal) => {
      try {
        // 화면 밖이나 시트 뒤에서 기다린 사이 정정·철회됐을 수 있다.
        const event = await getEvent(ticker, originalDate, signal);
        if (signal.aborted) return;
        if (event?.date !== date || !event.result) { dismiss(); return; }
        const claimed = await withFollowLock(() => {
          if (signal.aborted || !eligible()) return false;
          owns = claimFollow(window.localStorage, target, owner);
          return owns;
        });
        if (signal.aborted) return;
        if (!eligible()) { clear(); return; }
        if (claimed) { renewAt = Date.now() + 10_000; setNumbers(event.result); }
        else dismiss();
      } catch { if (!signal.aborted) dismiss(); }
    };
    const sample = () => {
      if (done) return;
      if (!eligible()) {
        clear();
        setNumbers(null);
      } else if (!request) {
        request = new AbortController();
        void display(request.signal);
      } else if (owns && el.style.visibility === 'visible') {
        const now = performance.now();
        if (Date.now() >= renewAt) {
          if (!claimFollow(window.localStorage, target, owner)) { dismiss(); return; }
          renewAt = Date.now() + 10_000;
        }
        if (!halfVisible || !halfAboveTabbar(el)) { visibleSince = null; return; }
        visibleSince ??= now;
        if (now - visibleSince >= 1000) {
          if (finishFollow(window.localStorage, target, owner, true)) trackFunnel('onestock_why', { src: 'follow_card_shown' });
          owns = false;
          dismiss();
        }
      }
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        inView = entry.isIntersecting && entry.intersectionRatio > 0 && entry.boundingClientRect.height > 0 && entry.boundingClientRect.width > 0;
        halfVisible = inView && entry.intersectionRatio >= 0.5;
        sample();
      }
    }, { threshold: [0, 0.5] });
    const timer = setInterval(sample, 100);
    observer.observe(el);
    // 복귀 GET이 동기적으로 시작돼도 직전 화면의 임시 권한을 보지 않게 한다.
    document.addEventListener('app:pause', stop);
    document.addEventListener('app:resume', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      stop();
      document.removeEventListener('app:pause', stop);
      document.removeEventListener('app:resume', stop);
      document.removeEventListener('visibilitychange', stop);
    };
  }, [ticker, originalDate, date, dismissed]);
  if (dismissed) return null;
  return <button type="button" className={styles.card} style={{ width: '100%', textAlign: 'start', visibility: numbers ? 'visible' : 'hidden' }} onClick={async () => {
    if (!numbers || tapping.current) return;
    tapping.current = true;
    try {
      const fresh = await getEvent(ticker, originalDate, signal);
      if (signal.aborted) return;
      if (fresh?.date !== date || !fresh.result) { setDismissed(true); return; }
      trackFunnel('onestock_why', { src: 'follow_card_tap' });
      router.push(followHref(locale, saved));
    } catch { if (!signal.aborted) setDismissed(true); }
    finally { tapping.current = false; }
  }}><span ref={body} style={{ display: 'grid', gap: 'inherit', visibility: numbers ? 'visible' : 'hidden' }}>
    {numbers ? <ResultText locale={locale} ticker={ticker} date={date} numbers={numbers} />
      : <><strong>{copyOf(locale).title} · {ticker}</strong><span>{date}</span></>}
  </span></button>;
}

export function FollowEarningDetail({ ticker, date, locale }: { ticker: string; date: string; locale: string }) {
  const lookup = useFollowLookup('detail', ticker, date);
  const ref = useRef<HTMLElement>(null);
  const numbers = lookup?.date === date ? lookup.result : null;
  useEffect(() => { if (numbers) ref.current?.scrollIntoView({ block: 'center' }); }, [numbers]);
  return numbers && <section className={styles.card} ref={ref}><ResultText locale={locale} ticker={ticker} date={date} numbers={numbers} /></section>;
}
