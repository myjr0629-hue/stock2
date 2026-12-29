'use client';

// 앱 «내 종목 2026년 성적표» — 새해 알림(type year_recap)과 내 종목 화면의 입구가 여는 화면. (2026-12-30)
//   담은 종목이 있으면 바로 성적을 보이고, 없으면 고르게 한 뒤 그 종목을 담을 수 있게 한다. 숫자는 /api/app/my-2026(저장 자료, 정규장 종가).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import { addStar } from '@/components/app/watchlist/starActions';
import { hasInAppBack } from '@/lib/app/inAppHistory';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { FREE_LIMIT, getWatchlistStore, useAppWatchlist } from '@/lib/app/watchlist';
import { toWlLocale } from '@/lib/app/watchlistInsights';
import { YEAR_COPY, YEAR_PICKS, YEAR_SEEN_KEY, beforeReopen, yearShareParams, type YearCard } from '@/lib/app/yearCard';
import { buildShareUrl, shareOrCopy } from '@/lib/share/share';
import nav from '../today/today.module.css';
import s from './year.module.css';

type State = { key: string; status: 'ready'; card: YearCard | null } | { key: string; status: 'fail' };
const noop = () => () => {};

export default function AppYearPage() {
  const loc = toWlLocale(useLocale()), c = YEAR_COPY[loc], router = useRouter();
  const wl = useAppWatchlist();
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [made, setMade] = useState(false);
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tries, setTries] = useState(0);
  const [state, setState] = useState<State | null>(null);

  // 담는 동안에는 고른 종목을 그대로 둔다(하나 담길 때마다 성적이 바뀌어 보이지 않게)
  const mine = wl.count > 0 && !adding;
  const tickers = mine ? wl.tickers : made ? chosen : [];
  const joined = hydrated ? [...tickers].sort().join(',') : '';
  const key = joined ? `${loc}|${joined}|${tries}` : '';
  const now = state && state.key === key ? state : null;

  useEffect(() => {
    if (!key) return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 12_000);
    let left = false;
    fetch(`/api/app/my-2026?l=${loc}&t=${encodeURIComponent(joined)}`, { signal: ac.signal })
      .then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<{ card: YearCard | null }>; })
      .then((j) => { if (!left) setState({ key, status: 'ready', card: j.card }); })
      .catch(() => { if (!left) setState({ key, status: 'fail' }); })
      .finally(() => window.clearTimeout(timer));
    return () => { left = true; window.clearTimeout(timer); ac.abort(); };
  }, [key, joined, loc]);

  // 어느 모습으로 열렸나 — 화면을 열 때 한 번, 하루 합계만(식별자·종목 없음)
  const counted = useRef(false);
  useEffect(() => {
    if (!hydrated || counted.current) return;
    counted.current = true;
    try { localStorage.setItem(YEAR_SEEN_KEY, '1'); } catch { /* 저장소 없음 */ }
    trackFunnel(getWatchlistStore().count() > 0 ? 'year_mine' : 'year_pick', { src: 'app' });
  }, [hydrated]);

  const goBack = useCallback(() => {
    if (hasInAppBack()) router.back();
    else router.replace(`/${loc}/app-view/dash`);
  }, [router, loc]);

  const toggle = (t: string) => setChosen((old) => (old.includes(t) ? old.filter((x) => x !== t) : old.length < FREE_LIMIT ? [...old, t] : old));
  const openStock = (t: string) => { trackFunnel('year_stock', { src: 'app' }); router.push(`/${loc}/app-view/cmd?t=${encodeURIComponent(t)}`); };
  const share = async (card: YearCard) => {
    trackFunnel('year_share', { src: 'app' });
    const out = await shareOrCopy({ text: card.shareText, url: buildShareUrl(`/${loc}/my-2026`, yearShareParams(card.rows.map((r) => r.t))) });
    if (out === 'copied') { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
  };
  const addAll = async (el: HTMLElement) => {
    if (adding) return;
    setAdding(true);
    trackFunnel('year_add', { src: 'app' });
    try { for (const t of chosen) if (await addStar(t, 'empty', el) === 'limit') break; } finally { setAdding(false); }
  };

  const card = now?.status === 'ready' ? now.card : null;
  const picking = hydrated && !mine && !made;
  return (
    <div className={nav.wrap} lang={loc}>
      <div className={nav.nav}>
        <button type="button" className={nav.back} aria-label={c.back} onClick={goBack}>
          <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <span className={nav.ey}>2026</span>
      </div>
      <div className={nav.head}><h1 className={nav.title}>{c.title}</h1></div>

      {picking && (
        <div className={s.box}>
          <p className={s.lead}>{c.pickLead}</p>
          <p className={s.cap}>{c.pickMax}</p>
          <div className={s.chips} role="group" aria-label={c.pickLead}>
            {YEAR_PICKS[loc].map((t) => {
              const on = chosen.includes(t);
              return (
                <button key={t} type="button" aria-pressed={on} disabled={!on && chosen.length >= FREE_LIMIT} className={`${s.chip} ${on ? s.on : ''}`} onClick={() => toggle(t)}>
                  <AppTickerLogo symbol={t} size={20} /><span>{t}</span>
                </button>
              );
            })}
          </div>
          <button type="button" className={s.go} disabled={!chosen.length} onClick={() => { trackFunnel('year_make', { src: 'app' }); setMade(true); }}>{c.make}</button>
        </div>
      )}

      {hydrated && !picking && !now && <div className={`${s.box} ${s.wait}`} aria-busy="true" />}

      {now?.status === 'fail' && (
        <div className={s.box} role="alert">
          <p className={s.lead}>{c.fail}</p>
          <button type="button" className={s.go} onClick={() => setTries((n) => n + 1)}>{c.retry}</button>
        </div>
      )}

      {now?.status === 'ready' && !card && <div className={s.box}><p className={s.lead}>{c.none}</p></div>}

      {card && (
        <>
          <section className={s.box}>
            <div className={s.tier}>{card.tier}</div>
            <div className={`${s.big} ${card.up ? s.up : s.dn}`}>{card.avg}</div>
            <div className={s.cap}>{c.avg} · {card.asOf}</div>
            <div className={s.beat}>{card.beat}</div>
            <div className={s.spy}><span>{c.spy}</span><b>{card.spy}</b></div>
          </section>
          <section className={s.box}>
            {card.rows.map((r) => (
              <button key={r.t} type="button" className={s.row} onClick={() => openStock(r.t)}>
                <AppTickerLogo symbol={r.t} size={26} />
                <span className={s.id}><b>{r.t}</b>{r.name !== r.t && <small>{r.name}</small>}</span>
                <span className={`${s.pct} ${r.up ? s.up : s.dn}`}>{r.pct}</span>
              </button>
            ))}
            {card.missing.length > 0 && <p className={s.cap}>{c.missing(card.missing.join(', '))}</p>}
          </section>
          <div className={s.acts}>
            {!mine && (
              <>
                <button type="button" className={s.go} disabled={adding} onClick={(e) => { void addAll(e.currentTarget); }}>{c.add}</button>
                <p className={s.cap}>{c.addNote}</p>
              </>
            )}
            <button type="button" className={mine ? s.go : s.alt} onClick={() => { void share(card); }}>{copied ? c.copied : c.share}</button>
            <button type="button" className={s.alt} onClick={() => openStock(card.rows[0]!.t)}>{c.levels(card.rows[0]!.t)}</button>
            {beforeReopen(Date.now()) && <p className={s.cap}>{c.levelsNote}</p>}
          </div>
        </>
      )}
      {!mine && made && now && <button type="button" className={s.again} onClick={() => setMade(false)}>{c.again}</button>}
      {card && <p className={nav.note}>{c.how}</p>}
    </div>
  );
}
