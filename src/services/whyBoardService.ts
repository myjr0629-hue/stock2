// 첫 화면 «왜 움직였나» 카드의 자료 — 공개 «왜» 페이지와 같은 판정(readWhyFeed)을 그대로 쓴다. 저장본 읽기만, 모델·공급사 호출 0.
import { prevTradingDate } from '@/lib/marketCalendar';
import { etWallTimeToMs } from '@/lib/marketSession';
import type { WhyBoardRow } from '@/lib/app/whyBoard';
import type { WlLocale } from '@/lib/app/watchlistInsights';
import { LAST_CLOSE_UNTIL, moveDay } from './watchlistMovePublic';
import type { WhyMove } from './whyPageService';

const MAX_ROWS = 40;
const OPEN_MAX_AGE_MS = 2 * 3600_000;   // 장중 글의 유효 시간 — whyShareUntil 과 같다

/** 매체 이름 두 곳까지 — 영어·일본어 화면에는 한글 이름 매체를 뒤로 미룬다(그 매체뿐이면 그대로 밝힌다) */
function outlets(m: WhyMove, loc: WlLocale): string[] {
  const all = [...new Set(m.sources.map((s) => s.source.trim()))];
  const readable = loc === 'ko' ? all : all.filter((s) => !/[가-힣]/.test(s));
  return (readable.length ? readable : all).slice(0, 2);
}

export function whyBoardRows(moves: readonly WhyMove[], loc: WlLocale, now: number): WhyBoardRow[] {
  const day = moveDay(now), prev = prevTradingDate(day);
  const todays = moves.filter((m) => m.date === day);
  const has = new Set(todays.map((m) => m.ticker));
  // 오늘 정규장이 움직인 뒤에는 어제 이유가 오늘 등락과 반대로 읽힌다 — 결제 카드와 같은 시각까지만 쓴다
  const beforeUntil = etWallTimeToMs(day, LAST_CLOSE_UNTIL);
  // 지난 거래일은 마감까지 확인된 글만 — 장중에 쓰고 만 글은 그날의 결말과 다를 수 있다
  const before = moves.filter((m) => m.date === prev && m.session === 'closed' && !has.has(m.ticker));
  const size = (a: WhyMove, b: WhyMove) => Math.abs(b.change) - Math.abs(a.change) || a.ticker.localeCompare(b.ticker);
  return [...todays.sort(size), ...before.sort(size)].slice(0, MAX_ROWS).map((m) => {
    const today = m.date === day;
    return {
      t: m.ticker, date: m.date, session: m.session, at: m.at, ch: m.change, why: m.text[loc], today,
      until: !today ? beforeUntil : m.session === 'closed' ? m.until : Math.min(m.until, m.at + OPEN_MAX_AGE_MS),
      sector: m.sector && { s: m.sector.symbol, ch: m.sector.change }, market: m.market,
      group: m.cause === 'sector' ? m.sector?.symbol ?? null : null,
      src: outlets(m, loc),
    };
  }).filter((r) => r.until > now);
}
