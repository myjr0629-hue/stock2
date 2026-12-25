import assert from 'node:assert/strict';
import test from 'node:test';
import { wideItem } from '../src/lib/push/newbieD1Wide';
import { nextEarningsItem } from '../src/lib/push/newbieD1';
import { d1Content, type NewbieD2Device } from '../src/lib/push/newbieD2';
import { boardTickers } from '../src/lib/push/newbieWhy';
import { newbieD2Item } from '../src/lib/push/runNewbieD2';

const now = Date.parse('2026-12-21T17:43:00Z');
const device = { token: 't', dev: 'd', platform: 'ios', locale: 'ko', tz: 'Asia/Seoul', tickers: ['MU'], closing: true } as unknown as NewbieD2Device;
const report = { date: '2026-12-18', lines: { ko: { line: '두 지수가 함께 상승 마감했다.' }, en: { line: 'x' }, ja: { line: 'x' } } };
const data = (stock: unknown, closing: unknown) => ({ stock: async () => stock, closing: async () => closing }) as never;
const card = { ticker: 'JPM', date: '2027-01-14', pct: 6.1 };

test('내 종목 요약이 없으면 장마감 리포트로 잇는다 — 그 알림을 켠 기기만', async () => {
  assert.equal((await wideItem(device, [], data({ ticker: 'MU', body: '전 거래일 종가 대비 +1%' }, report), now))!.rank, 3);
  const r = await wideItem(device, [], data(null, report), now);
  assert.equal(r!.rank, 4);
  assert.equal(r!.item.title, '12/18 장마감 리포트');
  assert.equal(await wideItem({ ...device, closing: false }, [], data(null, report), now), null);
  assert.equal(await wideItem(device, [], data(null, null), now), null);
});

test('다음 실적 한 종목 — 숫자가 있을 때만, 기존 문구 그대로', () => {
  const item = nextEarningsItem(device, card)!;
  assert.equal(item.title, 'JPM 실적 발표 예정');
  assert.equal(item.body, '2027-01-14 발표 예정 · 옵션 예상 변동폭 ±6.1%');
  assert.equal(nextEarningsItem(device, { ...card, pct: null }), null);
  assert.equal(nextEarningsItem(device, null), null);
});

test('D+2 — 보낼 내용이 없을 때만 다음 실적, D+1 과 같으면 보내지 않는다', async () => {
  const next = async () => card;
  assert.deepEqual(d1Content('r5:JPM'), { kind: 'earn', ticker: 'JPM' });
  const none = data(null, null);
  assert.deepEqual((await newbieD2Item(device, [], none, now, d1Content('r4:'), next))!.content, { kind: 'earn', ticker: 'JPM' });
  assert.equal(await newbieD2Item(device, [], none, now, d1Content('r5:JPM'), next), null);
  assert.equal((await newbieD2Item(device, [], data(null, report), now, null, next))!.content.kind, 'close', '장마감 리포트가 먼저 — «종목 움직임»으로 잘못 세지 않는다');
  assert.equal(await newbieD2Item(device, [], none, now, null), null);
});

test('대표 종목 — 2% 넘게 움직인 «지금 맞는» 이유만, 많이 움직인 순', () => {
  const at = Date.parse('2026-12-24T05:43:00Z');   // ET 00:43 — 전날(12/23) 마감 글
  const m = (ticker: string, change: number, patch = {}) =>
    ({ ticker, change, at: at - 3600_000, until: at + 3600_000, date: '2026-12-23', session: 'closed' as const, ...patch });
  assert.deepEqual(boardTickers([m('A', 2.1), m('B', -6), m('C', 1.9), m('D', 9, { until: at }), m('E', 9, { date: '2026-12-22' }), m('B', -6)], at), ['B', 'A']);
  // 휴장일(12/25 성탄절)에는 묵은 글을 쓰지 않는다
  const holiday = Date.parse('2026-12-25T17:43:00Z');
  assert.deepEqual(boardTickers([m('A', 5, { date: '2026-12-24', at: holiday - 3600_000, until: holiday + 3600_000 })], holiday), []);
});

test('D+2 도 담은 종목이 없으면 이유를 먼저, D+1 에 받은 종목은 건너뛴다', async () => {
  const at = Date.parse('2026-12-21T17:43:00Z');
  const move = { ticker: 'MU', session: 'reg', date: '2026-12-21', at, until: at + 60_000, change: 5, cause: 'company',
    text: { ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.', en: 'x', ja: 'x' },
    sources: [{ title: 'Micron shares rose after quarterly sales beat estimates.', source: 'News', publishedAt: new Date(at).toISOString() }] };
  const moves = (async (t: string[]) => t.includes('MU') ? { MU: move } : {}) as never;
  const pick = (tickers: string[], d1: string | null) =>
    newbieD2Item({ ...device, tickers }, [], data(null, report), at, d1Content(d1), undefined, moves, async () => ['MU']);
  assert.deepEqual((await pick([], null))!.content, { kind: 'move', ticker: 'MU' });
  assert.deepEqual((await pick([], 'r4:'))!.content, { kind: 'move', ticker: 'MU' });
  assert.equal((await pick([], 'r3:MU'))!.content.kind, 'close');
  assert.equal((await pick(['DD'], null))!.content.kind, 'close');
});
