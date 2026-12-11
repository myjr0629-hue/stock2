'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FOLLOW_KEY, canRenderCard, dismissFollow, followCopy, isFollowDate, markCardRendered, readFollow, saveFollow, type Follow } from '@/lib/app/followEarning';
import { etDateOf } from '@/lib/marketCalendar';
import { etWallToMs, addDaysYmd } from '@/lib/earningsWeek';
import { normalizeEarningsHour } from '@/lib/earningsDate';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { isAppInForeground } from '@/lib/native/appActivity';
import styles from './OneStockCard.module.css';

const copyOf = (locale: string) => followCopy[locale === 'ko' || locale === 'ja' ? locale : 'en'];

async function withFollowLock<T>(work: () => T | Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(FOLLOW_KEY, work) : work();
}

async function getReady(ticker: string, date: string, signal: AbortSignal, saving: boolean) {
  const query = new URLSearchParams({ t: ticker, date });
  if (saving) query.set('save', '1');
  const res = await fetchResponseWithDeadline('/api/app/follow-earning?' + query, 6000, { cache: 'no-store', signal });
  if (!res.ok) return null;
  const body = await res.json();
  return !signal.aborted && body?.on === true && typeof body.ready === 'boolean' ? body.ready as boolean : null;
}

type Lookup = { signal: AbortSignal; saved: Follow | null; ticker: string; date: string; ready: boolean };

function useFollowLookup(ticker?: string, date?: string) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  useEffect(() => {
    let controller: AbortController | undefined;
    const pause = () => { controller?.abort(); setLookup(null); };
    const refresh = async () => {
      pause();
      if (!isAppInForeground()) return;
      const { signal } = controller = new AbortController();
      try {
        const store = window.localStorage;
        const saved = readFollow(store);
        const saving = ticker !== undefined;
        if (!saving && (!saved || saved.done || (saved.renders >= 3 && !canRenderCard(store, window.sessionStorage, saved)))) return;
        const symbol = ticker ?? saved?.ticker, eventDate = date ?? saved?.date;
        if (!symbol || !isFollowDate(eventDate)) return;
        const ready = await getReady(symbol, eventDate, signal, saving);
        if (ready === null || signal.aborted) return;
        const current = readFollow(store);
        if (!saving && (!current || current.ticker !== symbol || current.date !== eventDate || !canRenderCard(store, window.sessionStorage, current))) return;
        setLookup({ signal, saved: current, ticker: symbol, date: eventDate, ready });
      } catch { /* 다음 진입이나 복귀에서 재조회 */ }
    };
    const storageChanged = (event: StorageEvent) => {
      if (!event.key || event.key === FOLLOW_KEY) void refresh();
    };
    void refresh();
    window.addEventListener('storage', storageChanged);
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('app:resume', refresh);
    document.addEventListener('app:pause', pause);
    return () => {
      controller?.abort();
      window.removeEventListener('storage', storageChanged);
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('app:resume', refresh);
      document.removeEventListener('app:pause', pause);
    };
  }, [ticker, date]);
  return lookup;
}

export function FollowEarningButton({ ticker, date, hour, locale }: { ticker: string; date: string; hour?: string | null; locale: string }) {
  const session = normalizeEarningsHour(hour);
  if (!isFollowDate(date) || date < etDateOf(Date.now()) || (session !== 'bmo' && session !== 'amc')) return null;
  return <SaveButton key={ticker + date} ticker={ticker} date={date} locale={locale} />;
}

function SaveButton({ ticker, date, locale }: { ticker: string; date: string; locale: string }) {
  const lookup = useFollowLookup(ticker, date);
  const [savedHere, setSavedHere] = useState(false);
  const [hidden, setHidden] = useState<Lookup | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (!lookup || lookup.ready) return;
    const expires = etWallToMs(addDaysYmd(date, 1), '00:00');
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
  if (!lookup || lookup === hidden || lookup.ready || date < etDateOf(Date.now())) return null;
  if (lookup.saved && (lookup.saved.ticker !== ticker || lookup.saved.date !== date)) return null;
  const saved = savedHere || !!lookup.saved;
  const copy = copyOf(locale);
  return <button type="button" className={styles.strip} disabled={saved} onClick={async () => {
    if (saved || pending.current) return;
    pending.current = true;
    try {
      const stored = await withFollowLock(async () => {
        if (lookup.signal.aborted) return false;
        const ready = await getReady(ticker, date, lookup.signal, true);
        if (lookup.signal.aborted) return false;
        if (ready !== false || date < etDateOf(Date.now())) { setHidden(lookup); return false; }
        return saveFollow(window.localStorage, ticker, date);
      });
      if (!stored) return;
      setSavedHere(true);
      trackFunnel('onestock_why', { src: 'follow_save' });
    } catch { if (!lookup.signal.aborted) setHidden(lookup); }
    finally { pending.current = false; }
  }}>{saved ? copy.saved : copy.save}</button>;
}

export function FollowEarningCard({ locale }: { locale: string }) {
  const lookup = useFollowLookup();
  const router = useRouter();
  const [dismissed, setDismissed] = useState(false);
  const saved = lookup?.ready ? lookup.saved : null;
  useEffect(() => {
    if (!saved || !lookup || dismissed) return;
    void withFollowLock(() => {
      if (!lookup.signal.aborted && markCardRendered(window.localStorage, window.sessionStorage, saved)) {
        trackFunnel('onestock_why', { src: 'follow_card_shown' });
      }
    }).catch(() => setDismissed(true));
  }, [saved, lookup, dismissed]);
  if (!saved || dismissed) return null;
  const copy = copyOf(locale);
  const finish = async (tap: boolean) => {
    const marked = await withFollowLock(() => dismissFollow(window.localStorage, saved)).catch(() => false);
    setDismissed(true);
    if (!marked) return;
    trackFunnel('onestock_why', { src: tap ? 'follow_card_tap' : 'follow_card_close' });
    if (tap) router.push(`/${locale}/app-view/cmd?t=${encodeURIComponent(saved.ticker)}`);
  };
  return <div className={styles.followCard}>
    <button type="button" className={styles.card} onClick={() => finish(true)}>
      <strong>{copy.title} · {saved.ticker}</strong>
      <span>{saved.date} {copy.body}</span>
    </button>
    <button type="button" className={styles.followClose} aria-label={copy.close} onClick={() => finish(false)}>×</button>
  </div>;
}
