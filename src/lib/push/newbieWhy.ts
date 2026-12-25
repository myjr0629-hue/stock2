import { moveDirection } from '@/lib/ai/watchlistMove';
import { etDateOf, etMinutesOf, isTradingDate, shiftCalendarDay } from '@/lib/signals/calendar';
import { pushCopyOf, tapPathOf } from '@/lib/signals/copy';
import { SIG_KEYS, whyDayKeys } from '@/lib/signals/plan';
import { SIG_CFG, type SignalDevice } from '@/lib/signals/types';
import { fitWhyBody, moveSession, nearMorningPush } from '@/lib/signals/why';
import type { PublicMove } from '@/services/watchlistMovePublic';
import type { SignalPushItem } from './sendSignal';

export type ReadMoves = typeof import('@/services/watchlistMovePublic').readMoves;

async function enabledReader(): Promise<ReadMoves | null> {
  const [{ readMoves }, { getFromCache }, { readSignalMode }] = await Promise.all([
    import('@/services/watchlistMovePublic'), import('@/services/redisClient'),
    import('@/services/signalAlertsService'),
  ]);
  const [on, mode] = await Promise.all([getFromCache(SIG_KEYS.whyOn), readSignalMode()]);
  // 신호 실행기와 같은 우선순위로 어느 쪽이든 off면 제외하고 명시적으로 live일 때만 허용한다.
  const modes = [mode.env, mode.redis?.trim().toLowerCase()];
  return (on === 1 || on === '1') && !modes.includes('off') && modes.includes('live') ? readMoves : null;
}

// 한 크론 안에서만 스위치와 같은 종목의 저장본을 공유한다. 만료 판정은 매 기기와 예약 직전에 한다.
export function createNewbieMoveReader(): ReadMoves {
  let reader: Promise<ReadMoves | null> | undefined;
  const seen = new Map<string, PublicMove | undefined>();
  return async (tickers, now) => {
    const read = await (reader ??= enabledReader().catch(() => null));
    if (!read) return {};
    const missing = tickers.filter(t => !seen.has(t));
    if (missing.length) {
      const found = await read(missing, now);
      for (const t of missing) seen.set(t, found[t]);
    }
    const result: Record<string, PublicMove> = {};
    for (const t of tickers) {
      const m = seen.get(t);
      if (m) result[t] = m;
    }
    return result;
  };
}

export function currentWhy(m: Pick<PublicMove, 'at' | 'until' | 'date' | 'session'>, now: number) {
  const day = etDateOf(now);
  if (!(m.at <= now && now < m.until) || !isTradingDate(day) || !isTradingDate(m.date)) return false;
  // 아시아 오후 D+1은 미국 장전 개장 전이다. 바로 전날 마감만 허용하고 휴장 중 묵은 글은 쓰지 않는다.
  if (m.session === 'closed' && etMinutesOf(now) < 240) return m.date === shiftCalendarDay(day, -1);
  return m.date === day && m.session === moveSession(now)
    && (m.session === 'closed' || now - m.at <= 2 * 3600_000);
}

export async function newbieWhy(device: SignalDevice, read: ReadMoves | undefined, now: number) {
  if (!read || !device.tickers.length || nearMorningPush(now, null)) return null;
  try {
    const moves = await read(device.tickers, now);
    for (const ticker of device.tickers) {
      const m = moves[ticker];
      if (!m || m.ticker !== ticker || !currentWhy(m, now) || !Number.isFinite(m.change) || !m.change
        || !m.sources[0]?.title || !moveDirection(ticker, m.sources[0].title, m.change, m.cause)) continue;
      const line = fitWhyBody(m.text[device.locale], device.locale, m.change);
      if (!line) continue;
      const copy = pushCopyOf({
        ticker, event: 'move_why', key: m.date, asOfDate: m.date, asOfMs: m.at, score: Math.abs(m.change),
        facts: { kind: 'move_why', session: m.session, change: m.change, text: { [device.locale]: line }, sectorHeadline: null },
      }, device.locale);
      const item: SignalPushItem = { id: device.dev, token: device.token, platform: device.platform, ...copy,
        data: { type: 'newbie_d1', src: 'push_newbie_d1_d1r3', t: ticker, path: tapPathOf(ticker, 'move_why') },
        thread: `sig-${ticker}`, quiet: false };
      return { item, why: m };
    }
  } catch { /* 저장본을 확인하지 못하면 기존 후보를 쓴다. */ }
  return null;
}

/** 담지도 않은 종목이라 이보다 작은 등락은 알릴 거리가 못 된다. */
const BOARD_MIN_MOVE = 2;

/**
 * 담은 종목이 없는 신규에게 보낼 대표 종목 — 첫 화면 «왜 움직였나»와 같은 스위치·같은 확인된 글, 많이 움직인 순.
 * 장마감 리포트는 아침 마감 푸시와 같은 문장이라 두 번 읽히고, 앱의 핵심인 «이유»는 한 번도 닿지 않았다(12/25).
 */
export function createBoardTickers(now: () => number = Date.now): () => Promise<string[]> {
  let read: Promise<string[]> | undefined;
  return () => read ??= (async () => {
    const [{ readGateKey }, { readWhyFeed }, { withinDeadline }] = await Promise.all([
      import('@/services/gateConfigRead'), import('@/services/whyPageService'), import('@/lib/app/requestDeadline'),
    ]);
    const on = await readGateKey('why-board:on');
    if (on !== 1 && on !== '1') return [];
    const at = now();
    return boardTickers(await withinDeadline(() => readWhyFeed(at), 5000), at);
  })().catch(() => []);
}

export function boardTickers(moves: ReadonlyArray<Pick<PublicMove, 'ticker' | 'change' | 'at' | 'until' | 'date' | 'session'>>, now: number) {
  const live = moves.filter(m => Math.abs(m.change) >= BOARD_MIN_MOVE && currentWhy(m, now))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.ticker.localeCompare(b.ticker));
  return [...new Set(live.map(m => m.ticker))].slice(0, 5);
}

// 별도 등락 알림과 같은 ET·기기 현지 일일 한도를 신규 예약과 한 번에 선점한다.
// 두 캠페인 모두 KEYS[4] = 당일 신호 수, CHECK에서 0을 확인했다.
export function whyGuard(keys: string[], device: SignalDevice, now: number) {
  const i = keys.length + 1;
  keys.push(...whyDayKeys(device, etDateOf(now), now));
  return {
    check: `if redis.call('EXISTS', KEYS[${i}]) == 1 or redis.call('EXISTS', KEYS[${i + 1}]) == 1 then return 'why_cap' end\n`,
    claim: `
redis.call('SET', KEYS[${i}], '1', 'NX', 'EX', ${SIG_CFG.dedupeTtlSec})
redis.call('SET', KEYS[${i + 1}], '1', 'NX', 'EX', ${SIG_CFG.dedupeTtlSec})
redis.call('INCR', KEYS[4])
redis.call('EXPIRE', KEYS[4], 129600)
`,
  };
}
