// 첫 화면 «왜 움직였나» — 고르는 순서·비교 문장·세션·만료·스위치 꺼짐. 저장소·공급사 호출 없음.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseWhyBoard, pickWhyBoard, sectorLabel, whyBoardCompare, whyBoardStamp, type WhyBoardRow } from '../src/lib/app/whyBoard';
import { SECTOR_ETF_KO } from '../src/lib/ai/sectorLabels';

function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
let sw: unknown = 1, moves: any[] | Error = [], reads = 0;
stub('../src/services/gateConfigRead', { readGateKey: async (k: string) => { assert.equal(k, 'why-board:on'); return sw; } });
stub('../src/services/whyPageService', { readWhyFeed: async () => { reads++; if (moves instanceof Error) throw moves; return moves; } });
stub('../src/services/redisClient', {});
const { whyBoardRows } = require('../src/services/whyBoardService');
const { GET } = require('../src/app/api/app/why-board/route');

const z = (s: string) => Date.parse(s + ':00Z');
const now = z('2026-12-23T15:50');   // 10:50 ET 정규장
const text = { ko: '이유', en: 'reason', ja: '理由' };
const move = (ticker: string, change: number, o: any = {}) => ({
  ticker, change, date: '2026-12-23', session: 'reg', at: z('2026-12-23T16:12'), until: z('2026-12-23T21:00'), text, cause: 'company',
  sector: { symbol: 'SMH', change: -0.33 }, market: 0.07, sources: [{ title: 'x', source: ' A ', publishedAt: '' }, { title: 'y', source: 'A', publishedAt: '' }, { title: 'z', source: 'B', publishedAt: '' }], ...o,
});
const closed = (t: string, ch: number, date = '2026-12-22') => move(t, ch, { date, session: 'closed', at: z(date + 'T21:20'), until: z('2026-12-23T09:00') });

test('오늘 글 먼저(변동 폭순), 직전 거래일은 마감 글만, 같은 종목은 오늘 것만', () => {
  const rows = whyBoardRows([closed('MP', 14), move('MRVL', -0.92), move('SPCX', 5.41, { sector: null }), closed('MRVL', -3), closed('OLD', 9, '2026-12-21'),
    move('CUT', 4, { date: '2026-12-22' })], 'ko', now) as WhyBoardRow[];
  assert.deepEqual(rows.map((r) => [r.t, r.today]), [['SPCX', true], ['MRVL', true], ['MP', false]]);
  assert.deepEqual(rows[0].src, ['A', 'B']);
  const ko = { title: 'k', source: '재경일보', publishedAt: '' };
  assert.deepEqual(whyBoardRows([move('A', 1, { sources: [ko, { ...ko, source: 'B' }] })], 'en', now)[0].src, ['B']);
  assert.deepEqual(whyBoardRows([move('A', 1, { sources: [ko] })], 'ja', now)[0].src, ['재경일보'], '근거를 숨기지는 않는다');
  assert.equal(rows[0].until, z('2026-12-23T18:12'), '장중 글은 두 시간');
  assert.ok(rows[2].until > now);
  assert.equal(whyBoardRows([move('X', 2)], 'en', z('2026-12-23T18:12')).length, 0, '두 시간이 지나면 없다');
  assert.equal(rows[2].until, z('2026-12-23T16:00'));
  assert.equal(whyBoardRows([closed('MP', 14)], 'en', z('2026-12-23T16:00')).length, 0, '11:00 ET 부터는 어제 이유를 쓰지 않는다');
});

test('내 종목의 오늘 이유가 먼저, 지난 거래일은 오늘 글이 모자랄 때만', () => {
  const row = (t: string, today = true, until = now + 1) => ({ t, today, until }) as WhyBoardRow;
  const all = [row('A'), row('B'), row('C'), row('D', false), row('E', false), row('X', true, now)];
  assert.deepEqual(pickWhyBoard(all, ['C', 'E'], now).map((r) => r.t), ['C', 'A', 'B', 'E', 'D']);
  const chip = (t: string, today: boolean) => ({ ...row(t, today), group: 'SMH', date: today ? 'd2' : 'd1' }) as WhyBoardRow;
  const chips = [chip('MRVL', true), chip('MU', true), row('A'), chip('AMD', false), chip('NVDA', false)];
  assert.deepEqual(pickWhyBoard(chips, [], now).map((r) => r.t), ['MRVL', 'A', 'AMD'], '같은 업종 이야기는 하루 한 번');
  assert.deepEqual(pickWhyBoard(chips, ['MU', 'NVDA'], now).map((r) => r.t), ['MU', 'A', 'NVDA'], '내 종목이 대표가 된다');
  assert.deepEqual(pickWhyBoard(chips, ['MU', 'MRVL'], now).map((r) => r.t), ['MRVL', 'MU', 'A', 'AMD'], '내 종목은 줄이지 않는다');
  assert.deepEqual(pickWhyBoard(all, [], now, 3).map((r) => r.t), ['A', 'B', 'C']);
});

test('비교 문장은 화면 숫자의 뺄셈과 같다', () => {
  const f = (ch: number, sector: WhyBoardRow['sector'], market: number | null, loc: 'ko' | 'en' | 'ja') => whyBoardCompare({ ch, sector, market }, loc);
  assert.equal(f(-0.92, { s: 'SMH', ch: -0.33 }, 0.07, 'ko'), '반도체 업종보다 0.6%p 더 내렸습니다');
  assert.equal(f(-0.92, { s: 'SMH', ch: -0.33 }, 0.07, 'en'), 'Down 0.6 points more than chip stocks');
  assert.equal(f(-0.92, { s: 'SMH', ch: -0.33 }, 0.07, 'ja'), '半導体より0.6ポイント大きく下落');
  assert.equal(f(5.41, null, 0.09, 'ko'), 'S&P 500보다 5.3%p 더 올랐습니다');
  assert.equal(f(1, { s: 'XLF', ch: 2 }, 0, 'en'), 'Up 1.0 points less than the financials sector');
  assert.equal(f(1, { s: 'XLF', ch: -0.2 }, 0, 'en'), 'Up while the financials sector was down');
  assert.equal(f(-1, { s: 'SMH', ch: 0.2 }, 0, 'ko'), '반도체 업종과 반대로 내렸습니다');
  assert.equal(f(1, { s: 'SMH', ch: 1.05 }, 0, 'ja'), '半導体とほぼ同じ上昇率');
  assert.equal(f(1, { s: 'ZZZ', ch: 5 }, 0.5, 'ko'), 'S&P 500보다 0.5%p 더 올랐습니다', '모르는 ETF 는 쓰지 않는다');
  assert.equal(f(1, null, null, 'ko'), null);
});

test('업종 이름 — 정본과 같은 한국어, 세 언어 빠짐없음', () => {
  for (const [k, v] of Object.entries(SECTOR_ETF_KO)) {
    assert.equal(sectorLabel(k, 'ko'), v);
    assert.ok(sectorLabel(k, 'en') && sectorLabel(k, 'ja'), k);
  }
});

test('시각 표기 — 지난 글은 날짜가 보인다', () => {
  assert.equal(whyBoardStamp(move('A', 1), 'en'), '12/23 11:12 ET');
  assert.equal(whyBoardStamp(closed('A', 1), 'ko'), '12/22 종가');
  assert.equal(whyBoardStamp({ date: '2026-12-23', session: 'pre', at: z('2026-12-23T13:05') }, 'ja'), '寄り付き前 12/23 08:05 ET');
});

test('스위치 — 기본·실패는 꺼짐이고 이유를 읽지도 않는다', async () => {
  const get = async () => { const r = await GET(new Request('https://x/api/app/why-board?loc=ko')); return { b: await r.json(), c: r.headers.get('cache-control') }; };
  for (const v of [null, 0, '0', undefined]) {
    sw = v; reads = 0;
    const { b, c } = await get();
    assert.deepEqual(b, { on: false, rows: [] });
    assert.equal(reads, 0);
    if (v === undefined) assert.equal(c, 'no-store');
    assert.deepEqual(parseWhyBoard(b).rows, []);
  }
  sw = '1'; moves = Error('offline');
  assert.deepEqual((await get()).b, { on: true, rows: [] });
  const real = Date.now; Date.now = () => now;
  try {
    moves = [move('MRVL', -0.92)];
    const { b } = await get();
    assert.equal(parseWhyBoard(b).rows[0].why, '이유');
    assert.equal(parseWhyBoard({ on: true, rows: [{ ...b.rows[0], ch: null }, null, b.rows[0]] }).rows.length, 1);
  } finally { Date.now = real; }
});

test('대시보드 — 기존 카드의 순서는 그대로, 새 카드는 그 앞에 한 줄', () => {
  const src = readFileSync('src/app/[locale]/app-view/dash/page.tsx', 'utf8');
  const at = ['<TrialRenewalOffNotice', '<WhyBoardCard', '<TodayPicksCard', '<DashWatchlistSection'].map((x) => src.indexOf(x));
  assert.ok(at.every((x) => x > 0) && at.every((x, i) => !i || x > at[i - 1]));
});
