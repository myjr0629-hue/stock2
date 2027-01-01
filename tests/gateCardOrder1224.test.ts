import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('결제 카드 순서 — 확인된 등락 이유 → 내 종목 다음 실적일 → 옵션 해석 → 남의 종목', async () => {
  const now = Date.now(), H = 3600_000;
  const { freezeMsOf } = require('../src/lib/earnings/frozenExpected');
  const ymd = (d: number) => new Date(now + d * 24 * H).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  let d = 60; while (freezeMsOf(ymd(d), 'bmo') == null) d++;   // 45일 밖 = 가까운 실적 카드가 없는 종목
  const line = (ticker: string) => ({ ticker, at: now - 60_000, spot: 100, lv: {}, facts: { quote: { session: 'closed' } } });
  let moves: Record<string, unknown> = {}, reads: string[] = [], near: Record<string, unknown>[] = [];
  mock('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 1 }) });
  mock('../src/services/todayPicksService', { readPicks: async () => ({ doc: {}, off: false }) });
  mock('../src/lib/todayPicks/view', { buildView: () => ({ off: false, etDate: ymd(0), at: now, items: [{ ai: true, kind: 'whale', ticker: 'MU', why: '콜에 새 미결제약정이 크게 늘었습니다', what: 'x', asOf: 'y', label: 'z' }] }) });
  mock('../src/services/earningsCalendarService', { readCachedMarketEarningsCalendar: async () => ({ rows: [{ ticker: 'MU', date: ymd(d), hour: 'amc', dateStatus: 'est' }, ...near] }) });
  mock('../src/services/earningsImpliedService', { readImpliedPack: async () => null });
  mock('../src/services/watchlistAiLineService', {
    entryOf: (s: unknown) => s ? { insight: '콜 벽 아래에서 눌립니다', insightUntil: now + H } : null,
    readLines: async (t: string[]) => { reads = t; return { off: false, failed: new Set(), lines: Object.fromEntries(t.map(x => [x, line(x)])) }; },
    generateLines: async () => undefined,
  });
  mock('../src/services/watchlistMovePublic', { readMoves: async () => moves, readLastClose: async () => null });
  const { GET } = require('../src/app/api/today-picks/route');
  const get = async (t: string) => (await (await GET(new Request(`https://x.test/api/today-picks?loc=ko&gateValue=1&preferMine=1&t=${t}`))).json()).card;

  const far = await get('MU');
  assert.deepEqual([far.ticker, far.kind], ['MU', 'mine']);
  assert.match(far.why, /^실적 발표 .*\(예정\)$/, '옵션 해석·오늘 볼 것 문장보다 실적일이 먼저');
  const etf = await get('SOXL');
  assert.deepEqual(reads, ['SOXL']);
  assert.deepEqual([etf.ticker, etf.kind], ['SOXL', 'mineai'], '실적일이 없는 종목(ETF)은 저장된 해석을 그대로 쓴다');
  moves = { MU: { ticker: 'MU', change: 5, until: now + H, text: { ko: 'MU 실적 전망 상향 보도로 상승했습니다.', en: 'x', ja: 'x' } } };
  const moved = await get('MU');
  assert.equal(moved.why, '실적 전망 상향 보도로 상승했습니다.', '확인된 등락 이유가 맨 앞');

  // ★1/1 방금 연 종목(focus) — 이유·가까운 실적이 있을 때만 다른 내 종목의 가까운 실적을 앞지른다
  let n = 10; while (freezeMsOf(ymd(n), 'amc') == null) n++;
  near = [{ ticker: 'AAPL', date: ymd(n), hour: 'amc', dateStatus: 'confirmed' }];
  assert.equal((await get('AAPL,MU')).ticker, 'AAPL', 'focus 가 없으면 예전 그대로');
  assert.equal((await get('AAPL,MU&focus=MU')).why, '실적 전망 상향 보도로 상승했습니다.');
  assert.equal((await get('MU&focus=AAPL')).ticker, 'AAPL', '담지 않은 종목이라도 지금 보는 종목');
  moves = {};
  assert.equal((await get('AAPL,MU&focus=MU')).ticker, 'AAPL', '먼 실적일뿐이면 가까운 내 종목이 먼저');
  assert.equal((await get('AAPL,MU&focus=%3Cx%3E')).ticker, 'AAPL', '형식이 아닌 값은 무시');
});

test('지금 연 종목은 종목 화면(cmd?t=)에서만 읽는다', () => {
  const { openedTicker } = require('../src/lib/app/gateValue');
  const at = (u: string) => openedTicker(new URL(u, 'https://x.test'));
  assert.equal(at('/ko/app-view/cmd?t=mu'), 'MU'); assert.equal(at('/en/app-view/cmd?t=BRK.B&x=1'), 'BRK.B');
  assert.equal(at('/ko/app-view/earnings?week=2027-01-18&f=NFLX'), 'NFLX', '주간 실적 알림의 종목');
  for (const u of ['/ko/app-view/cmd', '/ko/app-view/dash?t=MU', '/ko/app-view/cmd?t=%3Cb%3E', '/ko/app-view/cmd?t=', '/ko/app-view/earnings', '/ko/app-view/earnings?t=MU', '/ko/app-view/cmd?f=MU']) assert.equal(at(u), null, u);
});

test('담은 종목이 없어도 지금 보려던 종목으로 카드를 묻는다', async () => {
  const { readGateValue } = require('../src/lib/app/gateValue');
  const before = globalThis.fetch, seen: string[] = [];
  globalThis.fetch = (async (u: any) => { seen.push(String(u)); return new Response('{}'); }) as any;
  try {
    await readGateValue('ko', false, [], undefined, true, 'NFLX');
    await readGateValue('ko', false, ['AAPL'], undefined, true, 'NFLX');
    await readGateValue('ko', false, [], undefined, true, null);
    await readGateValue('ko', true, [], undefined, true, 'NFLX');
  } finally { globalThis.fetch = before; }
  assert.match(seen[0], /&t=NFLX&preferMine=1&focus=NFLX$/);
  assert.match(seen[1], /&t=AAPL&preferMine=1&focus=NFLX$/);
  assert.doesNotMatch(seen[2], /&t=|focus|preferMine/);
  assert.doesNotMatch(seen[3], /&t=|focus/);
});

test('방금 탭한 알림의 종목은 20초 동안만, 종목 없는 알림은 지운다', () => {
  const { gateFocus, notePushFocus } = require('../src/lib/app/gateValue');
  notePushFocus('/ko/app-view/cmd?t=ANT', 1000);
  assert.equal(gateFocus(1000), 'ANT'); assert.equal(gateFocus(20_999), 'ANT'); assert.equal(gateFocus(21_000), null);
  notePushFocus('/ko/app-view/earnings?week=2027-01-18&f=NFLX', 1000); assert.equal(gateFocus(2000), 'NFLX');
  notePushFocus('/ko/app-view/intel?tab=report', 1000); assert.equal(gateFocus(1500), null);
});
