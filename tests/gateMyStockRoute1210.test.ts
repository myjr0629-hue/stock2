import assert from 'node:assert/strict';
import type Module from 'node:module';
import { test } from 'node:test';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

test('관문 카드 GET — 내 종목은 저장본만(만들기 0) · 끄기·읽기 실패 존중 · 없으면 기존 카드', async () => {
  let off = false, picksFail = false, calRows: any[] | null = null, builds = 0;
  const now = Date.now();
  const ymd = (d: number) => new Date(now + d * 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  mock('../src/services/redisClient', { getAuthoritativeCache: async () => ({ ok: true, value: 1 }) });
  mock('../src/services/todayPicksService', { readPicks: async () => { if (picksFail) throw Error(); return { doc: {}, off }; } });
  mock('../src/lib/todayPicks/view', { buildView: (_d: unknown, loc: string, o: boolean) => o ? { off: true, items: [] } : { off: false, etDate: ymd(0), at: Date.now(), items: [{ ai: true, kind: 'gamma', ticker: 'BBB', why: 'pick ' + loc }] } });
  mock('../src/services/earningsCalendarService', {
    readCachedMarketEarningsCalendar: async () => (calRows ? { rows: calRows } : null),
    getMarketEarningsCalendar: async () => { builds++; throw Error('만들기 금지'); },
  });
  mock('../src/services/earningsImpliedService', { readImpliedPack: async () => null });
  const { GET } = require('../src/app/api/today-picks/route');
  const get = async (t?: string) => (await (await GET(new Request(`https://x.test/api/today-picks?loc=ko&gateValue=1${t ? `&t=${t}` : ''}`))).json()).card;

  assert.equal((await get('MU')).ticker, 'BBB', '캘린더 저장본 없음 → 기존 카드');
  // 2일 뒤부터 첫 평일(화~목)이면서 휴장일이 아닌 날 — 휴장일 표기는 카드에서 빠지므로(검토 12100849 ④)
  const { freezeMsOf } = require('../src/lib/earnings/frozenExpected');
  let d = 2; while (![2, 3, 4].includes(new Date(ymd(d) + 'T12:00:00Z').getUTCDay()) || freezeMsOf(ymd(d), 'bmo') == null) d++;
  calRows = [{ ticker: 'MU', date: ymd(d), hour: 'amc' }];
  const c = await get('mu');
  assert.equal(c.ticker, 'MU'); assert.equal(c.kind, 'mine'); assert.match(c.why, /^실적 발표 /);
  assert.equal((await get()).ticker, 'BBB', '종목 안 보내면 기존 카드');
  calRows.push({ ticker: 'AMD', date: ymd(d), hour: 'amc' });
  assert.equal((await get('MU&sample=AMD')).ticker, 'MU', '내 종목 우선');
  const sample = await get('ZZZ&sample=AMD');
  assert.equal(sample.ticker, 'AMD');
  assert.equal(sample.kind, undefined, '무료 종목은 내 종목으로 집계하지 않음');
  assert.equal((await get('ZZZ&sample=XXX')).ticker, 'BBB', '마지막은 오늘 볼 것');
  off = true;
  assert.equal(await get('MU'), null, '오늘 볼 것 끄기 = 내 종목 카드도 끔');
  off = false; picksFail = true;
  assert.equal(await get('MU'), null, '오늘 볼 것 읽기 실패면 끄기 여부를 모름 → 빈 카드(기존과 같음)');
  assert.equal(builds, 0, '캘린더 만들기(공급사 호출) 0');
});
