'use client';

// ============================================================================
// 실적 캘린더 — 빠른 진입의 목적지. 앱에도 웹에도 없던 화면이다.
//
// ★ 시안(9차 실적 캘린더)을 그대로 옮기고 데이터만 꽂았다. CSS 는 earnings.module.css.
// ★ 원천은 /api/market/earnings-calendar (FMP 시장 전체 1콜, 유니버스 합집합).
// ★ 값이 없으면 «빈 채로» 둔다 — 인텔의 지어낸 실적일을 이번에 걷어냈다.
//   발표 시각(amc/bmo)이 비면 «시간 미정» 으로 두고 추정하지 않는다.
// ============================================================================

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import { LogoWithBadge } from '@/components/app/watchlist/StarButton';
import { useStarLongPress, lpRowClass } from '@/components/app/watchlist/useLongPress';
import { useAppWatchlist } from '@/lib/app/watchlist';
import { AiBadge } from '@/components/app/AiBadge';
import { InviteShareButton } from '@/components/app/InviteShareButton';
import { earningsWeekTarget, watchEarningsCalendar } from '@/components/app/earningsCalendarData';
import { useInviteShareEnabled } from '@/lib/invite/useInvite';
import { daysBetweenYmd, etDateOf } from '@/lib/marketCalendar';
// 표 칸과 «관전 포인트» 문구의 숫자는 같은 포맷 함수로 만든다(문구는 서버가 같은 함수로 채운다 — 2026-10-04)
import { fmtEpsUsd, fmtRevUsd } from '@/lib/earnings/earningsBrief';
// 옵션 반영 변동폭 — 웹 /earnings-week 와 같은 원천·같은 정의(lib/impliedMove.ts)를 서버가 묶어 행에 붙인다(2026-10-12)
import { IMPLIED_LABEL, impliedBasisText, impliedPctText } from '@/lib/earnings/earningsImplied';
import { RECEIPT_COPY } from '@/lib/earnings/earningsReceiptsCopy';
import { calendarReaction } from '@/lib/earnings/calendarScorecardDisplay';
import { watchCalendarScorecard } from '@/lib/earnings/calendarScorecardRefresh';
import type { CalendarImplied } from '@/lib/earnings/calendarReportedImplied';
import { useReviewPrompt } from '@/hooks/useReviewPrompt';
import { markReactionSeen, ratingSessionEligible, RATING_MOMENT_REACTION } from '@/lib/app/ratingMoments';
import { isNativeApp, promptRatingMoment } from '@/lib/native/capacitorBridge';
import s from './earnings.module.css';

interface Row {
  ticker: string; date: string; hour: string;
  epsEstimate: number | null; revenueEstimate: number | null;
  quarter: number | null; year: number | null;
  /** ★ [2026-10-08] 'est' = 우리가 확인했으나 회사가 아직 날짜를 공지하지 않은 행(작은 «예정» 칩) · 'confirmed' = 회사 공지 · 없음 = 예전과 같다 */
  dateStatus?: 'confirmed' | 'est';
  /** ★ [2026-09-10] AI 가 붙인 회사명·관전 포인트. 없으면 기존 화면 그대로다. */
  brief?: Partial<Record<'ko' | 'en' | 'ja', { name?: string; watch?: string }>>;
  /** ★ [2026-10-12] 옵션 반영 변동폭(ATM 스트래들 ÷ 현물, 발표 뒤 첫 만기). 없으면 null — 화면은 «—» */
  implied?: CalendarImplied | null;
}

const EARNINGS_REVIEW = { storageKey: 'signum.earningsOpens', milestones: [2, 7], delayMs: 1400 };

const T = {
  ko: { title: '실적 캘린더', back: '빠른 진입', amc: '장 마감 후', bmo: '장 시작 전', tbd: '시간 미정',
        eps: 'EPS', rev: '매출', count: (n: number, d: number) => `${n}종목 · ${d}일`, heavy: '가장 몰린 날',
        note: '발표일·추정치는 발표 전까지 바뀔 수 있습니다. 확정 전 값은 채우지 않습니다.',
        src: '출처 FMP 실적 캘린더 (시장 전체 1콜)', empty: '예정된 발표가 없습니다.',
        loading: '불러오는 중', wk: ['일','월','화','수','목','금','토'], mon: (m: number) => `${m}월`,
        est: '예정', estTip: '회사 공지 전 — 날짜가 바뀔 수 있습니다' },
  en: { title: 'Earnings Calendar', back: 'Quick Access', amc: 'After close', bmo: 'Before open', tbd: 'Time TBD',
        eps: 'EPS', rev: 'Rev', heavy: 'Busiest day',
        // 영어만 숫자와 단위 사이에 띄어 쓰고 1 이면 단수 — 그전엔 «163names · 36days» 로 붙어 나갔다(2026-10-06)
        count: (n: number, d: number) => `${n} ${n === 1 ? 'name' : 'names'} · ${d} ${d === 1 ? 'day' : 'days'}`,
        note: 'Dates and estimates can change before the report. Nothing is filled in before it is confirmed.',
        src: 'Source: FMP earnings calendar (whole market, one call)', empty: 'No scheduled reports.',
        loading: 'Loading', wk: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],
        mon: (m: number) => ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m],
        est: 'Est.', estTip: 'Not yet announced by the company — the date may change' },
  ja: { title: '決算カレンダー', back: 'クイックアクセス', amc: '引け後', bmo: '寄り前', tbd: '時間未定',
        eps: 'EPS', rev: '売上', count: (n: number, d: number) => `${n}銘柄 · ${d}日`, heavy: '最も集中する日',
        note: '発表日・予想は発表まで変わることがあります。確定前の値は埋めません。',
        src: '出典 FMP 決算カレンダー(市場全体を1コール)', empty: '予定されている発表はありません。',
        loading: '読み込み中', wk: ['日','月','火','水','木','金','土'], mon: (m: number) => `${m}月`,
        est: '予定', estTip: '会社の発表前 — 日付が変わることがあります' },
} as const;

/** «AI» 표식의 스크린리더 문구 — 내 종목 AI 한 줄(aiAria)과 같은 말 */
const AI_ARIA = { ko: 'AI 생성 문구', en: 'AI-generated', ja: 'AI生成' } as const;

export default function EarningsPage() {
  return <Suspense fallback={null}><EarningsCalendar /></Suspense>;
}

function EarningsCalendar() {
  const router = useRouter();
  const search = useSearchParams();
  const markReportedOpened = useReviewPrompt(EARNINGS_REVIEW);
  const openRow = (e: Row) => {
    if (e.implied?.reported === true) markReportedOpened();
    router.push(`/app-view/cmd?t=${e.ticker}`);
  };
  // «내 종목» — 행 길게 누르기 시트 · 담긴 종목 로고 하트 배지(행 전체가 이미 버튼이라 버튼을 더 넣지 않는다)
  const starLp = useStarLongPress();
  const myList = useAppWatchlist();
  const params = useParams();
  const locale = (params?.locale as string) || 'ko';
  const lang = locale === 'ko' || locale === 'ja' ? locale : 'en';
  const t = T[lang];
  const receipt = RECEIPT_COPY[lang];

  const [rows, setRows] = useState<Row[] | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const shareOn = useInviteShareEnabled();
  const [summary, setSummary] = useState<{ n: number; withinCount: number } | null>(null);

  useEffect(() => watchCalendarScorecard(setSummary), []);

  useEffect(() => watchEarningsCalendar<Row>((nextRows, at) => {
    setRows(nextRows);
    setGeneratedAt(at);
  }), []);

  // 평점 «좋은 순간» (a) — 내 종목의 «범위 안» 반응 행이 처음 보인 3초 뒤(세션 1회). 화면을 떠나면 예약을 취소한다(관문 11050112 ③).
  //   ★11/20 «내 종목»만 → «범위 안»으로 맞은 모든 반응 행(앱의 예상 변동폭이 맞았다는 결과 자체가 가치 순간 — 담은 종목이 없는 사용자도 닿게).
  //   표식은 화면에 그리지 않는 data 속성 하나뿐이다(배치·문구 변화 없음).
  const cancelRatingRef = useRef<() => void>(() => {});
  useEffect(() => () => cancelRatingRef.current(), []);
  useEffect(() => {
    if (!isNativeApp || !rows || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      try {
        if (!markReactionSeen(sessionStorage)) return;
        const eligible = () => ratingSessionEligible(localStorage, sessionStorage)
          && /\/app-view\/earnings(?:\/|$)/.test(location.pathname);
        cancelRatingRef.current = promptRatingMoment(RATING_MOMENT_REACTION, 3000, eligible);
      } catch { /* storage unavailable */ }
    });
    document.querySelectorAll('[data-rating-reaction="1"]').forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [rows, myList]);

  const byDate = useMemo(() => {
    if (!rows) return [];
    const m = new Map<string, Row[]>();
    for (const r of rows) { const a = m.get(r.date) || []; a.push(r); m.set(r.date, a); }
    return [...m.entries()].map(([date, list]) => ({ date, rows: list }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [rows]);

  const { week, landingDay } = earningsWeekTarget(search.getAll('week'), byDate);
  const landingRow = useRef<HTMLDivElement>(null);
  const landedWeek = useRef<string | null>(null);
  // 캐시에 없으면 새 목록을 기다리고, 이미 이동했다면 갱신 때 사용자의 스크롤을 되돌리지 않는다.
  useEffect(() => {
    if (landedWeek.current !== week) landedWeek.current = null;
    if (!landingDay || landedWeek.current === week) return;
    const frame = requestAnimationFrame(() => {
      if (!landingRow.current) return;
      landingRow.current.scrollIntoView({ block: 'start' });
      landedWeek.current = week;
    });
    return () => cancelAnimationFrame(frame);
  }, [week, landingDay]);

  const months = useMemo(() => [...new Set(byDate.map((g) => g.date.slice(0, 7)))], [byDate]);
  const monthCount = (m: string) =>
    byDate.filter((g) => g.date.startsWith(m)).reduce((n, g) => n + g.rows.length, 0);
  const heaviest = byDate.reduce<{ date: string; rows: Row[] } | null>(
    (a, b) => (!a || b.rows.length > a.rows.length ? b : a), null);
  const mLabel = (m: string) => t.mon(Number(m.slice(5, 7)));
  // D−n 은 미국 동부 «시장 날짜»로 센다 — 기기 자정으로 세면 한국·일본은 새벽 0시~미국 날짜가 따라올 때까지(서머타임 13시·겨울 14시)
  //   하루 작게 나왔다(미국 9/29 장중에 9/30 실적이 «D−0»)
  // 첫 그림 때 한 번 — 렌더에서 시계를 읽지 않는다(react-hooks/purity). 화면을 여는 동안의 «오늘»은 그대로다
  const [todayET] = useState(() => etDateOf(Date.now()));

  const fmtRev = fmtRevUsd;
  const fmtEps = fmtEpsUsd;

  return (
    <div className={s.ecWrap}>
      <div className={s.ecNav}>
        <button type="button" className={s.ecBack} aria-label="Back" onClick={() => router.back()}>
          <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <span className={s.ecEy}>{t.back.toUpperCase()}</span>
      </div>
      <div className={s.ecHead}>
        {/* ★ 배지는 제목 «옆»에 둔다. 줄을 새로 만들지 않으므로 헤더 높이가 변하지 않는다.
            모델 이름은 쓰지 않는다(대표 지시) — 「AI 가 만들었다」만 알리면 된다. */}
        <div className={s.ecTitleRow}>
          <div className={s.ecTitle}>{t.title}</div>
          <AiBadge locale={locale} />
        </div>
        <div className={s.ecSub}>
          {rows == null ? t.loading
            : rows.length === 0 ? t.empty
            : t.count(rows.length, byDate.length)}
        </div>
      </div>

      {summary && <div className={s.ecScoreSummary}>{receipt.scorecardSummary(summary.n, summary.withinCount)}</div>}
      {summary && <div className={s.ecScoreNote}>{receipt.methods[5]}</div>}

      {rows == null && [0, 1, 2].map((i) => <div key={i} className={`${s.ecSkel} ${s.ecSkelCard}`} />)}

      {/* 월별 밀도 — 21일치를 늘어놓으면 «언제가 바쁜지» 가 안 읽힌다 */}
      {rows != null && rows.length > 0 && (
        <div className={s.ecBars}>
          {months.map((m) => (
            <span key={m} className={s.ecBar2}>
              <span className={s.ecBar2L}>{mLabel(m)}</span>
              <span className={s.ecBar2T}>
                <i style={{ width: `${(monthCount(m) / rows.length * 100).toFixed(1)}%` }} />
              </span>
              <span className={`${s.ecBar2N} num`}>{monthCount(m)}</span>
            </span>
          ))}
          {heaviest && (
            <span className={s.ecHeavy}>
              {t.heavy}{' '}
              <b className="num">{Number(heaviest.date.slice(5, 7))}/{Number(heaviest.date.slice(8, 10))}</b>
              <em className="num">{heaviest.rows.length}</em>
            </span>
          )}
        </div>
      )}

      {rows != null && months.map((m) => (
        <div key={m}>
          <div className={s.ecMon}><s /><b>{mLabel(m)}</b><span className="num">{monthCount(m)}</span><s /></div>
          {byDate.filter((g) => g.date.startsWith(m)).map((g) => {
            const d = new Date(`${g.date}T00:00:00Z`);
            const days = daysBetweenYmd(todayET, g.date) ?? 0;
            return (
              <div key={g.date} className={s.ecD} ref={g.date === landingDay ? landingRow : undefined}>
                <div className={s.ecDHead}>
                  <span className={s.ecDNum}>
                    <b className="num">{d.getUTCDate()}</b><s>{t.mon(d.getUTCMonth() + 1)}</s>
                  </span>
                  <span className={s.ecDWk}>{t.wk[d.getUTCDay()]}</span>
                  <span className={`${s.ecDLeft} num`}>D−{days}</span>
                  {g.rows.length > 1 && <span className={`${s.ecDN} num`}>{g.rows.length}</span>}
                </div>
                <div className={s.ecRows}>
                  {g.rows.map((e) => (
                    // ★2026-10-14 공유 카드 단추 — 행(<a role=button>)은 그대로 두고 «형제»로 둔다(버튼 안에 버튼 없음). 옵션 반영 변동폭 값이 있는 행에만.
                    <div key={e.ticker} className={s.ecRW} data-share={shareOn && e.implied ? '1' : undefined}>
                    <a className={`${s.ecR} ${lpRowClass}`} role="button" tabIndex={0}
                       onClick={() => openRow(e)}
                       onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openRow(e); } }}
                       {...starLp(e.ticker, { name: e.brief?.[locale as 'ko' | 'en' | 'ja']?.name ?? null })}>
                      {/* 한 줄 — 왼쪽에 신원(로고·티커·시간·분기), 오른쪽에 수치.
                          두 줄로 쌓으면 오른쪽이 통째로 빈다(대표 지적 2026-09-06). */}
                      {/* 윗줄 — 예전과 동일(좌: 신원 / 우: 수치). 아랫줄에 관전 포인트. */}
                      <span className={s.ecRLine}>
                      <span className={s.ecRTop}>
                        <LogoWithBadge on={myList.has(e.ticker)}><AppTickerLogo symbol={e.ticker} size={18} /></LogoWithBadge>
                        <b className={s.ecRT}>{e.ticker}</b>
                        {/* ★ 시각을 모르면 칩을 «안 그린다». FMP stable 에는 time 필드가 없어서
                            Finnhub 으로 임박한 12건만 채운다 — 나머지에 «시간 미정» 칩을 다 붙이면
                            같은 칩 수십 개가 잡음이 된다. 아는 것만 표시한다. */}
                        {(e.hour === 'amc' || e.hour === 'bmo') && (
                          <span className={`${s.ecRH} ${e.hour === 'amc' ? s.amc : s.bmo}`}>
                            {e.hour === 'amc' ? t.amc : t.bmo}
                          </span>
                        )}
                        {/* ★ [2026-10-08] 회사가 아직 날짜를 공지하지 않은 행의 «예정» 칩. 시각 칩이 없는 행의 «빈 자리»에만 둔다
                            (시각 칩과 같은 규격 .ecRH — 한 줄의 폭·행 높이가 변하지 않는다). 날짜는 숨기지 않고 그대로 보인다. */}
                        {e.dateStatus === 'est' && e.hour !== 'amc' && e.hour !== 'bmo' && (
                          <span className={`${s.ecRH} ${s.tbd}`} title={t.estTip}>{t.est}</span>
                        )}
                        {e.quarter != null && e.year != null && (
                          <span className={`${s.ecRQ} num`}>Q{e.quarter} FY{String(e.year).slice(-2)}</span>
                        )}
                      </span>
                      <span className={s.ecRMet}>
                        <span className={s.ecRM}><s>{t.eps}</s><b className="num">{fmtEps(e.epsEstimate)}</b></span>
                        <span className={s.ecRM}><s>{t.rev}</s><b className="num">{fmtRev(e.revenueEstimate)}</b></span>
                      </span>
                      </span>
                      {/* ★ [2026-10-12] 옵션 반영 변동폭 — 한 칸(값 · 기준). 값이 없으면 «—»(기준 글 없음).
                          기준(만기·세션)은 이 칸 안의 작은 보조 글로만 둔다. 문구는 웹 earnings-week 와 같은 말(만기·세션 꼬리표). */}
                      <span className={s.ecRIm}>
                        <s>{IMPLIED_LABEL[(locale as 'ko' | 'en' | 'ja')] ?? IMPLIED_LABEL.en}</s>
                        <b className="num">{impliedPctText(e.implied?.pct)}</b>
                        {e.implied && <em className="num">{impliedBasisText(e.implied, locale)}</em>}
                      </span>
                      {calendarReaction(e.implied) && (
                        <span data-rating-reaction={e.implied?.within === true ? "1" : undefined} className={`${s.ecReaction} ${e.implied?.within ? s.ecWithin : s.ecOutside}`}>
                          {receipt.columns[2]} {calendarReaction(e.implied)} · {e.implied?.within ? receipt.within : receipt.outside}
                        </span>
                      )}
                      {/* 아랫줄 — «회사명 — 관전 포인트».
                          ★ 회사명을 윗줄(티커 옆)에 뒀더니 분기 칩과 공간을 다퉈
                            「오…」「코스…」로 잘렸다. 아랫줄은 폭을 다 쓸 수 있다.
                          없으면 아예 그리지 않아 행 높이가 예전 그대로다. */}
                      {e.brief?.[locale as 'ko' | 'en' | 'ja']?.watch && (
                        <span className={s.ecRWatch}>
                          {/* ★ [2026-10-12] AI 생성 고지 — 내 종목 AI 한 줄과 같은 «✦ AI» 표식 */}
                          <span className={s.ecRAi} role="img" aria-label={AI_ARIA[(locale as 'ko' | 'en' | 'ja')] ?? AI_ARIA.en}><i aria-hidden="true">✦</i>AI</span>
                          {e.brief[locale as 'ko' | 'en' | 'ja']!.name && (
                            <b className={s.ecRName}>{e.brief[locale as 'ko' | 'en' | 'ja']!.name}</b>
                          )}
                          {e.brief[locale as 'ko' | 'en' | 'ja']!.watch}
                        </span>
                      )}
                    </a>
                    {shareOn && e.implied && (
                      <InviteShareButton kind="earn" ticker={e.ticker}
                        /* [11/18] 발표 완료 행도 같은 조건(서버가 채점 결과·발표 전 고정값을 implied 로 붙인다)·같은 자리·같은 아이콘.
                           채점된 행은 화면에 이미 그려진 결과 줄(«발표 후 실제 반응 −1.5% · 범위 안»)을 공유 문구에 싣는다 — 받는 쪽 카드도 같은 채점표 숫자 */
                        line={calendarReaction(e.implied)
                          ? `${impliedPctText(e.implied.pct)} · ${receipt.columns[2]} ${calendarReaction(e.implied)} · ${e.implied.within ? receipt.within : receipt.outside}`
                          : impliedPctText(e.implied.pct)}
                        locale={locale} className={s.ecRShare} />
                    )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {rows != null && rows.length > 0 && (
        <>
          <div className={s.ecNote}><b>{t.note}</b></div>
          <div className={s.ecSrc} title={generatedAt ?? undefined}>{t.src}</div>
        </>
      )}
    </div>
  );
}
