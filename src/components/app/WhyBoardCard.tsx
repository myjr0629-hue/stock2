'use client';

// 첫 화면 «왜 움직였나» — 확인된 이유 한 문장 + 같은 순간의 업종·S&P 500 등락 막대(종목 탓인지 업종·시장 탓인지).
// 이유가 있는 내 종목이 먼저, 없으면 오늘 크게 움직인 종목. 스위치 꺼짐·이유 없음·읽기 실패면 아무것도 그리지 않는다(자리도 없다).
// 이미 화면을 만지기 시작한 뒤에 답이 오면 끼워 넣지 않는다 — 누르려던 것이 밀리지 않게(다음에 화면을 열 때 보인다).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import { StarButton } from '@/components/app/watchlist/StarButton';
import { ShareButton } from '@/components/share/ShareButton';
import { SHARE_ORIGIN } from '@/lib/share/share';
import { coveringSheet } from '@/lib/app/coveringSheet';
import { signedPercent } from '@/lib/app/displayNumbers';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { fetchResponseWithDeadline } from '@/lib/app/requestDeadline';
import { tickerName } from '@/lib/app/tickerNames';
import { useAppWatchlist } from '@/lib/app/watchlist';
import { toWlLocale, type WlLocale } from '@/lib/app/watchlistInsights';
import { parseWhyBoard, pickWhyBoard, sectorLabel, whyBoardCompare, whyBoardStamp, WHY_BOARD_COPY, type WhyBoardRow } from '@/lib/app/whyBoard';
import s from './WhyBoardCard.module.css';

const FRESH_MS = 5 * 60_000;
const pct = (n: number, d = 2) => signedPercent(n, d);
const tone = (n: number) => (n > 0 ? s.up : n < 0 ? s.dn : s.flat);

// 다른 화면에 갔다 와도 바로 그리도록 이 실행 동안 기억한다
let saved: { loc: WlLocale; at: number; rows: WhyBoardRow[] } | null = null;
const once = new Set<string>();
const countOnce = (stage: 'whyb_seen' | 'whyb_next') => { if (!once.has(stage)) { once.add(stage); trackFunnel(stage, { src: 'dash' }); } };
const covered = () => coveringSheet() || !!document.querySelector('[aria-modal="true"]');

function useWhyBoard(loc: WlLocale): { rows: WhyBoardRow[]; now: number } {
  const [rows, setRows] = useState<WhyBoardRow[]>([]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let alive = true, busy = false, shown = false, touched = false;
    const touch = () => { if (!covered()) touched = true; };
    const show = (next: WhyBoardRow[]) => { if (alive && (shown || !touched)) { shown = next.length > 0; setRows(next); setNow(Date.now()); } };
    const load = async () => {
      if (saved?.loc === loc) show(saved.rows);
      if (busy || (saved?.loc === loc && Date.now() - saved.at < FRESH_MS)) return;
      busy = true;
      try {
        const res = await fetchResponseWithDeadline(`/api/app/why-board?loc=${loc}`, 6000);
        if (!res.ok) return;
        const board = parseWhyBoard(await res.json());
        saved = { loc, at: Date.now(), rows: board.rows };
        show(board.rows);
      } catch { /* 카드가 없을 뿐이다 */ } finally { busy = false; }
    };
    const visible = () => { if (document.visibilityState === 'visible') { touched = false; void load(); } };
    window.addEventListener('pointerdown', touch, { passive: true });
    window.addEventListener('scroll', touch, { passive: true, capture: true });
    document.addEventListener('visibilitychange', visible);
    void load();
    // 화면을 켜 둔 채로도 기한이 지난 글은 내려가고, 5분마다 새 글을 받는다
    const tick = setInterval(() => { if (document.visibilityState === 'visible') { setNow(Date.now()); void load(); } }, 60_000);
    return () => {
      alive = false;
      clearInterval(tick);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('scroll', touch, true);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [loc]);
  return { rows, now };
}

/** 가운데 0에서 좌(내림)·우(오름)로 뻗는 막대 — 세 줄이 같은 눈금 */
function Bar({ label, sub, ch, max, main }: { label: string; sub?: string; ch: number; max: number; main?: boolean }) {
  const w = Math.max(1.5, (Math.abs(ch) / max) * 50);
  return (
    <span className={`${s.bar} ${main ? s.main : ''} ${tone(ch)}`}>
      <span className={s.barL}>{label}{sub && <small>{sub}</small>}</span>
      <span className={s.track} aria-hidden="true"><i style={ch < 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }} /></span>
      <b className="num">{pct(ch)}</b>
    </span>
  );
}

function Panel({ r, loc, on, onOpen }: { r: WhyBoardRow; loc: WlLocale; on: boolean; onOpen: () => void }) {
  const c = WHY_BOARD_COPY[loc];
  const name = tickerName(r.t, loc);
  const group = r.sector && sectorLabel(r.sector.s, loc);
  const max = Math.max(Math.abs(r.ch), group ? Math.abs(r.sector!.ch) : 0, Math.abs(r.market ?? 0));
  const compare = whyBoardCompare(r, loc);
  return (
    <div className={`${s.panel} ${on ? '' : s.off}`} inert={!on} data-why-board={r.t}>
      <button type="button" className={s.body} onClick={onOpen}>
        <span className={s.top}>
          <AppTickerLogo symbol={r.t} size={30} />
          <span className={s.who}><b>{r.t}</b>{name && name.toUpperCase() !== r.t && <small>{name}</small>}</span>
          <span className={`${s.big} ${tone(r.ch)} num`}>{pct(r.ch)}</span>
          {/* 누르면 종목 화면으로 간다는 표시 — 12/20~26 45번 보였는데 누른 사람 0(표시가 없었다) */}
          <svg className={s.go} width="8" height="14" viewBox="0 0 8 14" fill="none" aria-hidden="true"><path d="M1 1l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
        <span className={s.why}>{r.why}</span>
        {(group || r.market != null) && (
          <span className={s.bars}>
            <Bar label={r.t} ch={r.ch} max={max} main />
            {group && <Bar label={group} sub={r.sector!.s} ch={r.sector!.ch} max={max} />}
            {r.market != null && <Bar label="S&P 500" ch={r.market} max={max} />}
          </span>
        )}
        {compare && <span className={s.cmp}>{compare}</span>}
      </button>
      <div className={s.foot}>
        <span className={s.src}>{r.src.length > 0 && `${c.source} · ${r.src.join(', ')}`}</span>
        {/* 담기 — 빈 하트를 누를 때만 센다(빼기·이미 담긴 것 제외) */}
        <span onClickCapture={(e) => { if ((e.target as HTMLElement).closest('[aria-pressed="false"]')) trackFunnel('whyb_add', { src: 'dash' }); }}>
          <StarButton ticker={r.t} src="dash" className={s.act} />
        </span>
        {r.today && (
          <span onClickCapture={() => trackFunnel('whyb_share', { src: 'dash' })}>
            <ShareButton surface="ticker" locale={loc} className={s.act} iconSize={19} label={c.share(r.t)} path={`/${loc}/why/${r.t}`}
              tickerShare={(via) => ({ title: `${r.t} ${pct(r.ch)}`, text: `${r.t} ${pct(r.ch)}\n${r.why}`, url: `${SHARE_ORIGIN}/${loc}/why/${r.t}?from=share_why&via=${via}` })} />
          </span>
        )}
      </div>
    </div>
  );
}

export function WhyBoardCard({ locale, classes }: { locale: string; classes: { sect: string; sectHead: string; sectT: string; surf: string } }) {
  const loc = toWlLocale(locale);
  const router = useRouter();
  const { rows: all, now } = useWhyBoard(loc);
  const mine = useAppWatchlist().tickers;
  const key = mine.join();
  // 고른 종목은 티커로 기억한다 — 담거나 빼서 순서가 바뀌어도 보던 종목이 그대로 있다
  const [picked, setPicked] = useState<string | null>(null);
  const rows = useMemo(() => pickWhyBoard(all, key ? key.split(',') : [], now), [all, key, now]);
  const ref = useRef<HTMLDivElement>(null);
  const has = rows.length > 0;

  // 실제로 보였을 때만 센다 — 면적 절반 이상·가리는 시트 없음·1초
  useEffect(() => {
    const el = ref.current;
    if (!has || !el || once.has('whyb_seen') || typeof IntersectionObserver === 'undefined') return;
    let inView = false, streak = 0;
    const io = new IntersectionObserver(([e]) => { inView = e.intersectionRatio >= 0.5; }, { threshold: [0, 0.5] });
    io.observe(el);
    const timer = setInterval(() => {
      streak = inView && document.visibilityState === 'visible' && !covered() ? streak + 1 : 0;
      if (streak >= 3) { countOnce('whyb_seen'); clearInterval(timer); io.disconnect(); }
    }, 500);
    return () => { clearInterval(timer); io.disconnect(); };
  }, [has]);

  if (!has) return null;
  const c = WHY_BOARD_COPY[loc];
  const cur = rows.find((r) => r.t === picked) ?? rows[0];
  const open = (t: string) => { trackFunnel('whyb_open', { src: 'dash' }); router.push(`/${loc}/app-view/cmd?t=${encodeURIComponent(t)}`); };

  return (
    <div className={classes.sect} ref={ref} lang={loc} data-testid="why-board">
      <div className={classes.sectHead}>
        <span className={s.badge} role="img" aria-label={c.aria}><i aria-hidden="true">✦</i>AI</span>
        <span className={classes.sectT}>{c.title}</span>
        <span className={s.stamp}>{whyBoardStamp(cur, loc)}</span>
      </div>
      <div className={`${classes.surf} ${s.card}`} onPointerDown={() => setPicked(cur.t)}>
        {rows.length > 1 && (
          <div className={s.tabs} style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
            {rows.map((r) => (
              <button key={r.t} type="button" aria-pressed={r === cur} className={`${s.tab} ${r === cur ? s.tabOn : ''}`}
                onClick={() => { if (r !== cur) countOnce('whyb_next'); setPicked(r.t); }}>
                <b>{r.t}</b><span className={`${tone(r.ch)} num`}>{pct(r.ch, 1)}</span>
              </button>
            ))}
          </div>
        )}
        {/* 모든 글을 같은 칸에 겹쳐 두어 가장 긴 글 높이로 맞춘다 — 종목을 넘겨도 아래가 들썩이지 않는다 */}
        <div className={s.stack}>{rows.map((r) => <Panel key={r.t} r={r} loc={loc} on={r === cur} onOpen={() => open(r.t)} />)}</div>
      </div>
    </div>
  );
}
