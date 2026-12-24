// 「미국 실적 발표 일정」 구독 캘린더(.ics) — 실적 허브 «다가오는 발표»와 같은 저장본·같은 목록·같은 표기. 순수 함수. (2026-12-24)
import type { Loc } from '@/lib/earningsWeek';
import { EP_COPY, confirmedLocalWhen, earningsPath, expectedText, impliedAsOf, nameWithTicker, upcomingViews, type EarningsPageSnapshot } from './earningsPage';
import { buildIcs } from './ics';
import { etDateOf } from '@/lib/marketCalendar';

const COPY: Record<Loc, { cal: string; add: string; title: (n: string, est: string) => string; move: (v: string, at: string | null) => string; est: string; link: string; app: string }> = {
  en: { cal: 'US earnings dates', add: 'Add earnings dates to your calendar', title: (n, e) => `${n} earnings${e}`, move: (v, at) => `Options-implied move: ${v}${at ? ` (${at})` : ''}`,
    est: 'The company has not confirmed this date yet.', link: 'Details', app: 'Get the app' },
  ko: { cal: '미국 실적 발표 일정', add: '내 캘린더에 실적 일정 추가', title: (n, e) => `${n} 실적 발표${e}`, move: (v, at) => `옵션이 반영한 예상 변동폭 ${v}${at ? ` (${at})` : ''}`,
    est: '회사가 아직 확정하지 않은 날짜입니다.', link: '자세히', app: '앱 받기' },
  ja: { cal: '米国決算の発表日', add: '決算日をカレンダーに追加', title: (n, e) => `${n} 決算発表${e}`, move: (v, at) => `オプションが織り込む予想変動幅 ${v}${at ? `（${at}）` : ''}`,
    est: '会社がまだ確定していない日付です。', link: '詳しく見る', app: 'アプリを入手' },
};
export const earningsIcsPath = (l: Loc) => `/feeds/earnings/${l}.ics`;
export const earningsIcsTitle = (l: Loc) => COPY[l].add;

/** 저장본을 다 읽지 못했으면 null — 빈 달력을 주면 구독자 달력에서 일정이 전부 사라진다 */
export function earningsIcs(l: Loc, base: string, snap: EarningsPageSnapshot, nowMs: number): string | null {
  if (!snap.calendarOk || snap.packAt == null) return null;
  const c = COPY[l], ep = EP_COPY[l];
  return buildIcs({ name: c.cal, stamp: etDateOf(nowMs), refresh: 'P1D', days: upcomingViews(snap, nowMs).map((v) => {
    const n = v.next!, est = n.dateStatus !== 'confirmed', url = base + earningsPath(l, v.ticker);
    return {
      uid: `earnings-${v.ticker}-${n.date}`, date: n.date, url, title: c.title(nameWithTicker(v.ticker, l), est ? ep.estTag : ''),
      note: [ep.when(n), confirmedLocalWhen(n, l, nowMs), est ? c.est : null, c.move(expectedText(v.implied!.pct), impliedAsOf(v.implied, l)),
        `${c.link}: ${url}`, `${c.app}: ${base}/app?from=cal_earn`].filter(Boolean).join('\n'),
    };
  }) });
}
