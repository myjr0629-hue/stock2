'use client';

// ============================================================================
// 히트맵 — 섹터 「히트맵 ›」 의 목적지
//
// ★ 시안(9차 히트맵)을 그대로 옮기고 데이터만 꽂았다. 마크업·CSS 는 heatmap.module.css
//   (시안 <style> 원본). 손으로 다시 설계하지 않는다.
//
// ★ ECharts 를 쓰지 않는다. 실측: 그 청크 하나가 1,092KB — /ko/intel 전체 JS 2,090KB 의
//   52% 이고 모바일 폭에서도 내려온다. 그런데 웹 모바일 히트맵은 canvas 0 · DOM 260노드로
//   같은 걸 그린다. app-view 에는 ECharts 가 0건이고 이 상태를 유지한다.
//
// ★ 데이터는 앱 인텔이 이미 쓰는 useIntelSharedDataForApp — 신규 왕복 0.
// ★ 안전영역/탭 신뢰성은 app-view/layout.tsx 가 처리한다. 여기서 env() 를 다시 쓰지 않는다.
// ============================================================================

import { useState, useMemo, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useIntelSharedDataForApp, type IntelQuote } from '@/hooks/useIntelSharedData';
import { useMarketStatus } from '@/hooks/useMarketStatus';
import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import { LogoWithBadge } from '@/components/app/watchlist/StarButton';
import { useStarLongPress, lpRowClass } from '@/components/app/watchlist/useLongPress';
import { useAppWatchlist } from '@/lib/app/watchlist';
import s from './heatmap.module.css';
import { ShareButton } from '@/components/share/ShareButton';
import { HM_COPY } from '@/lib/seo/heatmapPage';
import { averageMeasured, measuredOrNull } from '@/lib/app/intelMissing';
import { coverageTitle } from '@/lib/app/intelSessionChange';
import { shownRegularSessionDate } from '@/lib/marketCalendar';

type HeatmapRow = { t: string; p: number | null; sourceDate?: string };

// 보충값은 원천 날짜를 유지하고, 보충 없는 실측만 기존 정규장 달력을 따른다.
function sourceDateOf(row: HeatmapRow, sessionDate: string): string | null {
  return row.p == null ? null : row.sourceDate ?? sessionDate;
}

function sessionRows(rows: HeatmapRow[], sessionDate: string): Array<HeatmapRow & { p: number }> {
  return rows.filter((r): r is HeatmapRow & { p: number } =>
    r.p != null && sourceDateOf(r, sessionDate) === sessionDate);
}

/* 인텔 10섹터 — 키·색은 app-view/intel/page.tsx 정본과 같다.
   아이콘 경로는 components/intel/mobile/SectorIcon.tsx 정본을 그대로 옮겼다
   (같은 섹터가 인텔과 히트맵에서 다른 모양이면 안 된다). */
const SECTORS = [
  { key: 'siliconCore',   color: '#10b981', ko: '반도체',       en: 'Semis',           ja: '半導体' },
  { key: 'powerMatrix',   color: '#f59e0b', ko: '전력·에너지',  en: 'Power',          ja: '電力・エネルギー' },
  { key: 'physicalAI',    color: '#ef4444', ko: '로봇·AI',      en: 'Robotics & AI',   ja: 'ロボット・AI' },
  { key: 'bioPulse',      color: '#ec4899', ko: '바이오',       en: 'Biotech',         ja: 'バイオ' },
  { key: 'orbitDefense',  color: '#3b82f6', ko: '방산·우주',    en: 'Defense',        ja: '防衛・宇宙' },
  { key: 'cyberShield',   color: '#8b5cf6', ko: '사이버보안',   en: 'Cybersecurity',   ja: 'サイバー' },
  { key: 'm7',            color: '#22d3ee', ko: 'M7 테크',      en: 'M7 Tech',         ja: 'M7テック' },
  { key: 'fintechPulse',  color: '#f43f5e', ko: '핀테크',       en: 'Fintech',         ja: 'フィンテック' },
  { key: 'cloudFortress', color: '#6366f1', ko: '클라우드',     en: 'Cloud',           ja: 'クラウド' },
  { key: 'quantumEdge',   color: '#14b8a6', ko: '퀀텀·AI',      en: 'Quantum & AI',    ja: '量子・AI' },
] as const;

const SEC_ICON: Record<string, string> = {
  m7:            '<path d="M13 2L4.5 14H12L11 22L19.5 10H12L13 2Z" fill="CC" fill-opacity=".2" stroke="CC" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  physicalAI:    '<rect x="6" y="6" width="12" height="12" rx="2" fill="CC" fill-opacity=".15" stroke="CC" stroke-width="1.5"/><rect x="9" y="9" width="6" height="6" rx="1" fill="CC" fill-opacity=".3"/><g stroke="CC" stroke-width="1.5" stroke-linecap="round"><path d="M9 4v2M12 4v2M15 4v2M9 18v2M12 18v2M15 18v2M4 9h2M4 12h2M4 15h2M18 9h2M18 12h2M18 15h2"/></g>',
  siliconCore:   '<path d="M6 3H18L21 9L12 21L3 9L6 3Z" fill="CC" fill-opacity=".15" stroke="CC" stroke-width="1.5" stroke-linejoin="round"/><path d="M3 9H21" stroke="CC" stroke-width="1.2" stroke-linecap="round"/><path d="M12 21L9 9L12 3L15 9L12 21Z" fill="CC" fill-opacity=".2"/>',
  powerMatrix:   '<rect x="6" y="4" width="12" height="16" rx="2" fill="CC" fill-opacity=".12" stroke="CC" stroke-width="1.5"/><rect x="10" y="2" width="4" height="2" rx=".5" fill="CC"/><rect x="8.5" y="8" width="7" height="3" rx=".5" fill="CC" fill-opacity=".4"/><rect x="8.5" y="12.5" width="7" height="3" rx=".5" fill="CC" fill-opacity=".25"/>',
  bioPulse:      '<path d="M7 4C7 4 7 8 12 12C17 16 17 20 17 20" stroke="CC" stroke-width="1.5" stroke-linecap="round"/><path d="M17 4C17 4 17 8 12 12C7 16 7 20 7 20" stroke="CC" stroke-width="1.5" stroke-linecap="round"/><g stroke="CC" stroke-width="1.2" stroke-linecap="round" stroke-opacity=".5"><path d="M8 7h8M9 10h6M9 14h6M8 17h8"/></g>',
  cyberShield:   '<path d="M12 3L4 7V12C4 16.4 7.4 20.5 12 21.5C16.6 20.5 20 16.4 20 12V7L12 3Z" fill="CC" fill-opacity=".12" stroke="CC" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 12L11 14L15 10" stroke="CC" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  orbitDefense:  '<circle cx="12" cy="12" r="3" fill="CC" fill-opacity=".3" stroke="CC" stroke-width="1.5"/><ellipse cx="12" cy="12" rx="9" ry="4" stroke="CC" stroke-width="1.2" stroke-opacity=".4" transform="rotate(-30 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="4" stroke="CC" stroke-width="1.2" stroke-opacity=".4" transform="rotate(30 12 12)"/>',
  quantumEdge:   '<circle cx="12" cy="12" r="2.5" fill="CC" fill-opacity=".5"/><ellipse cx="12" cy="12" rx="10" ry="4" stroke="CC" stroke-width="1.3" stroke-opacity=".6"/><ellipse cx="12" cy="12" rx="10" ry="4" stroke="CC" stroke-width="1.3" stroke-opacity=".6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" stroke="CC" stroke-width="1.3" stroke-opacity=".6" transform="rotate(120 12 12)"/>',
  fintechPulse:  '<rect x="3" y="5" width="18" height="14" rx="2" fill="CC" fill-opacity=".1" stroke="CC" stroke-width="1.5"/><path d="M7 15L10 11L13 13L17 9" stroke="CC" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="17" cy="9" r="1.5" fill="CC" fill-opacity=".4"/>',
  cloudFortress: '<path d="M6 19C3.8 19 2 17.2 2 15C2 13.1 3.3 11.5 5.1 11.1C5 10.7 5 10.4 5 10C5 7.2 7.2 5 10 5C12.1 5 13.9 6.3 14.6 8.1C15 8 15.5 8 16 8C18.8 8 21 10.2 21 13C21 15.8 18.8 18 16 18" fill="CC" fill-opacity=".12" stroke="CC" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 19V15M12 19V13M15 19V16" stroke="CC" stroke-width="1.5" stroke-linecap="round"/>',
};

/* 프로덕션 SectorHeatmap.tsx 의 getHeatColor 15단계 — 웹과 같은 색을 쓴다 */
function heatColor(p: number | null): string {
  if (p == null) return '#1e2430';
  if (p >= 4) return '#2d8b57';   if (p >= 3) return '#2a7d4f';
  if (p >= 2) return '#276e46';   if (p >= 1.5) return '#245f3d';
  if (p >= 1) return '#1e5233';   if (p >= 0.5) return '#1a4129';
  if (p > 0) return '#183520';    if (p === 0) return '#1e2430';
  if (p > -0.5) return '#351a1a'; if (p > -1) return '#4d1919';
  if (p > -1.5) return '#621919'; if (p > -2) return '#7d1a1a';
  if (p > -3) return '#961c1c';   if (p > -4) return '#ab2020';
  return '#c02424';
}
/* 글자색은 9차의 초록/빨강 톤. 열 색을 글자에 쓰면 보합(#1e2430)이 배경에 묻힌다. */
const heatInk = (p: number | null) =>
  p == null ? '#94a3b8' : p >= 2 ? '#34d399' : p > 0.4 ? '#6ee7b7' : p > -0.4 ? '#94a3b8' : p > -2 ? '#fca5a5' : '#f87171';

const T = {
  ko: { title: '히트맵', back: 'SECTOR MAP', scale: '약세', scaleUp: '강세',
        pick: '섹터를 누르면 종목이 바뀝니다', lead: '주도', lag: '부진',
        sub: (s: number, n: number) => `${s} 섹터 · ${n} 종목`,
        xTitle: '오늘의 양 끝', xOf: (n: number) => `${n}종목 전체`,
        xMid: (n: number) => `중간 ${n}종목 생략`, loading: '불러오는 중',
        holiday: '휴장', closed: '마감', pre: '프리', regular: '정규장', post: '애프터',
        holidayNote: '미국 증시 휴장 — 직전 거래일 마감값입니다.',
        closedNote: '장 마감 — 직전 거래일 마감값입니다.' },
  en: { title: 'Heatmap', back: 'SECTOR MAP', scale: 'Weak', scaleUp: 'Strong',
        pick: 'Tap a sector to swap the names below', lead: 'Leader', lag: 'Laggard',
        sub: (s: number, n: number) => `${s} sectors · ${n} names`,
        xTitle: 'Both ends of today', xOf: (n: number) => `ALL ${n} NAMES`,
        xMid: (n: number) => `${n} IN THE MIDDLE OMITTED`, loading: 'Loading',
        holiday: 'HOLIDAY', closed: 'CLOSED', pre: 'PRE', regular: 'REGULAR', post: 'POST',
        holidayNote: 'US markets closed — last session\u2019s close.',
        closedNote: 'Market closed — last session\u2019s close.' },
  ja: { title: 'ヒートマップ', back: 'SECTOR MAP', scale: '弱', scaleUp: '強',
        pick: 'セクターを押すと下の銘柄が変わります', lead: '主導', lag: '不振',
        sub: (s: number, n: number) => `${s}セクター · ${n}銘柄`,
        xTitle: '今日の両端', xOf: (n: number) => `全${n}銘柄`,
        xMid: (n: number) => `中間の${n}銘柄は省略`, loading: '読み込み中',
        holiday: '休場', closed: '引け', pre: 'プレ', regular: '通常', post: 'アフター',
        holidayNote: '米国市場は休場 — 直前取引日の終値です。',
        closedNote: '取引終了 — 直前取引日の終値です。' },
} as const;

export default function HeatmapPage() {
  const router = useRouter();
  // «내 종목» — 행 길게 누르기 시트 · 담긴 종목 로고 하트 배지(행 전체가 이미 버튼이라 버튼을 더 넣지 않는다)
  const starLp = useStarLongPress();
  const myList = useAppWatchlist();
  const params = useParams();
  const locale = (params?.locale as string) || 'ko';
  const t = T[(locale as 'ko' | 'en' | 'ja')] ?? T.en;
  const data = useIntelSharedDataForApp();
  const sessionDate = shownRegularSessionDate();
  const [sel, setSel] = useState<string | null>(null);

  const fp1 = (v: number | null) => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%';
  const fp2 = (v: number | null) => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
  const label = (d: (typeof SECTORS)[number]) =>
    locale === 'ko' ? d.ko : locale === 'ja' ? d.ja : d.en;

  /* 개별 칸은 보존하고, 결측·다른 날짜 보충값은 평균·순위·등락 수에서 뺀다. */
  const bands = useMemo(() => {
    return SECTORS.map((def) => {
      const raw = ((data as unknown as Record<string, IntelQuote[]>)[def.key] || []);
      const rows = raw
        .map((q) => ({ t: q.ticker, p: measuredOrNull(q, 'changePct'), sourceDate: q.changePctSourceDate }))
        .sort((a, b) => a.p == null ? (b.p == null ? 0 : 1) : b.p == null ? -1 : b.p - a.p);
      if (!rows.length) return null;
      const measured = sessionRows(rows, sessionDate);
      const avg = averageMeasured(measured.map(r => r.p));
      return { ...def, rows, avg, count: measured.length, up: measured.filter(r => r.p > 0).length, dn: measured.filter(r => r.p < 0).length };
    }).filter(Boolean) as Array<(typeof SECTORS)[number] & {
      rows: HeatmapRow[]; avg: number | null; count: number; up: number; dn: number;
    }>;
  }, [data, sessionDate]);

  const sorted = useMemo(() => [...bands].sort((a, b) => a.avg == null ? (b.avg == null ? 0 : 1) : b.avg == null ? -1 : b.avg - a.avg), [bands]);
  const cur = bands.find((b) => b.key === sel) ?? sorted[0] ?? null;
  const flat = useMemo(
    () => bands.flatMap((b) => sessionRows(b.rows, sessionDate)
      .map((r) => ({ ...r, sec: b.key }))).sort((a, b) => b.p - a.p),
    [bands, sessionDate],
  );
  const total = bands.reduce((sum, b) => sum + b.rows.length, 0);
  const curMeasured = sessionRows(cur?.rows || [], sessionDate);
  const curLead = curMeasured[0];
  const curLag = curMeasured[curMeasured.length - 1];
  const xTop = flat.slice(0, 4);
  const xBot = flat.slice(Math.max(4, flat.length - 4));
  const xMax = flat.length ? Math.max(...flat.map((r) => Math.abs(r.p))) : 1;
  const secOf = (k: string) => SECTORS.find((x) => x.key === k)!;

  const icon = (k: string, size: number) => (
    <svg viewBox="0 0 24 24" width={size} height={size}
         dangerouslySetInnerHTML={{ __html: (SEC_ICON[k] || '').replace(/CC/g, secOf(k).color) }} />
  );

  /* ★ 섹터는 «스태거드»로 하나씩 들어온다(useIntelSharedDataForApp: fullData:'staggered').
     bands.length>0 만 보고 열면 «3 섹터 · 21 종목» 같은 «도중의 숫자»가 화면에 찍힌다.
     그래서 10개가 다 올 때까지는 숫자를 «안 쓰고» 빈 칸은 스켈레톤으로 채운다.
     한 섹터가 끝내 안 오는 경우까지 기다리진 않는다 — 12초면 있는 것만 보여준다. */
  const full = bands.length >= SECTORS.length;
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (full) { setSettled(true); return; }
    const id = setTimeout(() => setSettled(true), 12000);
    return () => clearTimeout(id);
  }, [full]);
  const ready = full || settled;

  /* 세션 상태 — 대시보드 섹터 배지와 «같은 근거»를 쓴다(화면마다 다르면 안 된다).
     isHolidaySession 은 선물 거래일 기준이라 노동절 전날 일요일 밤부터 참이다. */
  const { status: mkt } = useMarketStatus();
  const isHoliday = Boolean(mkt?.isHoliday || mkt?.isHolidaySession);
  const sess = mkt?.session;
  const sessionLabel = isHoliday ? t.holiday
    : sess === 'pre' ? t.pre
    : sess === 'regular' ? t.regular
    : sess === 'post' ? t.post
    : t.closed;
  const sourceDates = [...new Set(bands.flatMap(b => b.rows.map(r => sourceDateOf(r, sessionDate))).filter((date): date is string => date != null))];
  const closeNote = sourceDates.length === 1
    ? sourceDates[0] === sessionDate ? (isHoliday ? t.holidayNote : t.closedNote) : sourceDates[0]
    : '';
  const sessionNote = isHoliday ? closeNote
    : sess === 'regular' || sess === 'pre' || sess === 'post' ? ''
    : closeNote;
  const loading = bands.length === 0;

  return (
    <div className={s.hmWrap}>
      <div className={s.hmNav}>
        <button type="button" className={s.hmBack} aria-label="Back" onClick={() => router.back()}>
          <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <span className={s.hmEy}>{t.back}</span>
        {ready && flat.length > 0 && (() => {
          const l = locale === 'ko' || locale === 'ja' ? locale : 'en';
          const rated = sorted.filter((b) => b.avg != null);
          const ends = rated.length > 1 ? [rated[0], rated[rated.length - 1]] : rated;
          return (
            <ShareButton className={s.hmShare} surface="heat" locale={l} path={`/${l}/heatmap`} iconSize={15}
              title={`${HM_COPY[l].h1} — SIGNUM HQ`}
              text={[HM_COPY[l].h1, ...ends.map((b) => `${label(b)} ${fp1(b.avg)}`)].join(' · ')} />
          );
        })()}
      </div>
      <div className={s.hmHead}>
        {/* ★ [2026-09-08] 세션 상태가 아예 없었다(대표 지적: 「히트맵이 휴일을
            인식하지 못하는 것 같다」). 노동절에 전 섹터가 -0.01% 로 뜨는데
            화면 어디에도 «휴장»이라는 말이 없었다 — 값이 왜 안 움직이는지
            알 방법이 없다. 대시보드 섹터 배지와 같은 말을 쓴다. */}
        <div className={s.hmTitleRow}>
          <div className={s.hmTitle}>{t.title}</div>
          <span suppressHydrationWarning
                className={`${s.hmSess} ${isHoliday ? s.hmSessHoliday : ''}`}>
            {sessionLabel}
          </span>
        </div>
        <div className={s.hmSub}>
          {ready ? t.sub(bands.length, total) : t.loading}
          {ready && sessionNote ? <span className={s.hmSessNote}> · {sessionNote}</span> : null}
        </div>
      </div>

      <div className={s.hmScale}>
        <span className={s.hmScaleL}>{t.scale}</span>
        <span className={s.hmScaleBar}>
          {[-4, -3, -2, -1.5, -1, -0.5, -0.2, 0, 0.2, 0.5, 1, 1.5, 2, 3, 4].map((v, i) => (
            <i key={i} style={{ background: heatColor(v) }} />
          ))}
        </span>
        <span className={s.hmScaleL}>{t.scaleUp}</span>
      </div>

      <div className={s.hmGrid}>
        {loading
          ? [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={`${s.hmSkel} ${s.hmSkelBand}`} />)
          : sorted.map((b) => (
              <button
                key={b.key}
                type="button"
                className={`${s.hmB} ${cur?.key === b.key ? s.on : ''}`}
                style={{ ['--bg' as string]: heatColor(b.avg), ['--ink' as string]: heatInk(b.avg) }}
                onClick={() => setSel(b.key)}
              >
                <span className={s.hmBTop}>
                  <span className={s.hmBI}>{icon(b.key, 17)}</span>
                  <span className={s.hmBN}>{label(b)}</span>
                  <span className={`${s.hmBV} num`} title={coverageTitle(b.count, b.rows.length)}>{fp2(b.avg)}</span>
                </span>
                <span className={s.hmBBot}>
                  <span className={s.hmSeg}>
                    {b.rows.map((r) => <i key={r.t} title={sourceDateOf(r, sessionDate) ?? undefined} style={{ background: heatColor(r.p) }} />)}
                  </span>
                  <span className={`${s.hmBC} num`}>{b.up}<s>▲</s> {b.dn}<s>▼</s></span>
                </span>
              </button>
            ))}
        {!loading && !ready &&
          Array.from({ length: SECTORS.length - bands.length }).map((_, i) => (
            <div key={`hmskel-${i}`} className={`${s.hmSkel} ${s.hmSkelBand}`} />
          ))}
      </div>
      {!loading && <div className={s.hmPick}>{t.pick}</div>}

      {cur && (
        <div className={s.hmSel}>
          <div className={s.hmSelTop}>
            <span className={`${s.hmBI} ${s.hmSelI}`}>{icon(cur.key, 19)}</span>
            <span className={s.hmSelN}>{label(cur)}</span>
            <span className={`${s.hmSelV} num ${cur.avg == null ? '' : cur.avg >= 0 ? s.gr : s.rd}`} title={coverageTitle(cur.count, cur.rows.length)}>{fp2(cur.avg)}</span>
          </div>
          <div className={s.hmStrip}>
            {cur.rows.map((r) => {
              const mx = Math.max(...cur.rows.map((x) => Math.abs(x.p ?? 0)), 1);
              const grow = 0.62 + 0.38 * (Math.abs(r.p ?? 0) / mx);
              const c = heatColor(r.p);
              return (
                <span
                  key={r.t}
                  className={s.hmC}
                  style={{
                    flexGrow: Number(grow.toFixed(3)),
                    background: `linear-gradient(168deg, color-mix(in srgb, ${c} 30%, #131d30), color-mix(in srgb, ${c} 16%, #0d1524))`,
                    ['--rail' as string]: c,
                    ['--ink' as string]: heatInk(r.p),
                  }}
                  role="button"
                  tabIndex={0}
                  onClick={() => router.push(`/app-view/cmd?t=${r.t}`)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(`/app-view/cmd?t=${r.t}`); } }}
                >
                  <b>{r.t}</b><em className="num">{fp1(r.p)}</em>
                  {dateMark(r)}
                </span>
              );
            })}
          </div>
          <div className={s.hmSelFoot}>
            <span>{t.lead} <b>{curLead?.t ?? '—'}</b> <b className={curLead ? (curLead.p >= 0 ? s.gr : s.rd) : ''}>{fp1(curLead?.p ?? null)}</b> {curLead && dateMark(curLead)}</span>
            <span>{t.lag} <b>{curLag?.t ?? '—'}</b> <b className={curLag ? (curLag.p >= 0 ? s.gr : s.rd) : ''}>{fp1(curLag?.p ?? null)}</b> {curLag && dateMark(curLag)}</span>
          </div>
        </div>
      )}

      {ready && total > 8 && (
        <>
          <div className={s.hmXHead}>
            <span className={s.hmXT}>{t.xTitle}</span>
            <span className={s.hmXN} title={coverageTitle(flat.length, total)}>{t.xOf(total)}</span>
          </div>
          <div className={s.hmX}>
            <div className={s.hmXCol}>{xTop.map((r, i) => xrow(r, i + 1))}</div>
            <div className={s.hmXSplit}><s /><b>{t.xMid(Math.max(0, flat.length - 8))}</b><s /></div>
            <div className={s.hmXCol}>{xBot.map((r, i) => xrow(r, flat.length - xBot.length + i + 1))}</div>
          </div>
        </>
      )}
    </div>
  );

  function dateMark(r: HeatmapRow) {
    const date = sourceDateOf(r, sessionDate);
    return date ? <small className={`${s.hmDate} num`} title={date}>{date.slice(5).replace('-', '/')}</small> : null;
  }

  function xrow(r: HeatmapRow & { p: number; sec: string }, rank: number) {
    return (
      <a
        key={`${r.sec}-${r.t}`}
        className={`${s.hmXR} ${lpRowClass}`}
        role="button"
        tabIndex={0}
        onClick={() => router.push(`/app-view/cmd?t=${r.t}`)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(`/app-view/cmd?t=${r.t}`); } }}
        {...starLp(r.t, { changePct: r.p })}
      >
        <span className={`${s.hmXRk} num`}>{rank}</span>
        <LogoWithBadge on={myList.has(r.t)}><AppTickerLogo symbol={r.t} size={18} /></LogoWithBadge>
        <b className={s.hmXT2}>{r.t}</b>
        <span className={s.hmXS}><i className={s.hmXI}>{icon(r.sec, 12)}</i>{label(secOf(r.sec))}</span>
        <span className={s.hmXBar}>
          <i style={{
            width: `${(Math.abs(r.p) / xMax * 100).toFixed(1)}%`,
            [(r.p >= 0 ? 'left' : 'right') as string]: 0,
            background: heatColor(r.p),
          }} />
        </span>
        <span className={`${s.hmXP} num ${r.p >= 0 ? s.gr : s.rd}`}>{fp1(r.p)}{dateMark(r)}</span>
      </a>
    );
  }
}
