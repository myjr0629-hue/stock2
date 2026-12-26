// 빅테크 실적 발표일 표 — 날짜·구분·예상 변동폭·지난 결과가 저장 자료에서만 나오고, 모르는 칸은 모른다고 쓴다
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONFIRMED_EARNINGS } from '../src/lib/earningsConfirmed';
import { BIG_TECH, bigTechDesc, bigTechLead, bigTechLink, bigTechRows } from '../src/lib/seo/bigTechEarnings';
import { CONCEPTS } from '../src/lib/seo/concepts';
import { emptySnapshot, nextByTicker } from '../src/lib/seo/earningsPage';
import { applyConfirmedEarnings } from '../src/lib/earningsConfirmed';

const stub = (path: string, exports: unknown) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports } as any; };
const NOW = Date.parse('2026-12-27T00:00:00Z'), at = '2026-12-24T21:00:00Z';
const EST: Record<string, string> = { MSFT: '2027-01-27', TSLA: '2027-01-27', META: '2027-01-27', GOOGL: '2027-02-03', AAPL: '2027-02-04', AMZN: '2027-02-04', NFLX: '2027-01-19' }; // NVDA 는 일정 없음 · NFLX 는 공급사 날짜가 회사 공지와 다르다
const record = (ticker: string, date: string, react: string, exp: number, act: number) => ({
  v: 1, ticker, date, hour: 'amc', at: Date.parse(at),
  expected: { pct: exp, method: 'weekly', straddlePct: exp, expiry: react, session: date, basis: 'eod', strike: 100, straddle: exp, spot: 100, capturedAt: Date.parse(at), src: 'eod-chain' },
  actual: { pct: act, baseDate: date, baseClose: 100, reactDate: react, reactClose: 100 + act, src: 'intrinio-daily', check: 'fmp', at: Date.parse(at) },
});
const make = (now = NOW) => ({
  ...emptySnapshot(now), calendarOk: true, recordsOk: true, packAt: now, packDay: '2026-12-24',
  next: nextByTicker(applyConfirmedEarnings(Object.entries(EST).map(([ticker, date]) => ({ ticker, date, hour: '' })) as any, now < Date.parse('2027-01-20') ? '2026-12-26' : new Date(now).toISOString().slice(0, 10)).rows, now),
  records: { TSLA: [record('TSLA', '2026-10-21', '2026-10-22', 5.6, -3.0766)] },
});

(async () => {
  const snap = make();
  const ko = bigTechRows('ko', snap, NOW), by = Object.fromEntries(ko.map((r) => [r.ticker, r]));
  assert.deepEqual(ko.map((r) => r.ticker), ['NFLX', 'MSFT', 'TSLA', 'META', 'GOOGL', 'AAPL', 'AMZN', 'NVDA']);
  assert.equal([by.NFLX.note, by.META.note].join(''), '');
  assert.deepEqual([by.NFLX.day, by.NFLX.status, by.NFLX.when], ['1월 22일(금)', 'confirmed', '미국 장 마감 후'], '회사 공지가 공급사 날짜를 이긴다');
  assert.deepEqual([by.MSFT.day, by.MSFT.status, by.MSFT.when, by.MSFT.note], ['1월 28일(목)', 'est', '미국 장 마감 후', '(지난번 기준)']);
  assert.deepEqual([by.META.day, by.META.status, by.META.when, by.META.local], ['미국 1월 27일(수)', 'est', '시각 미정', false], '지난번 시간대를 모르면 현지 날짜를 지어내지 않는다');
  assert.deepEqual([by.NVDA.day, by.NVDA.status, by.NVDA.when, by.NVDA.moveText], ['아직 모름', null, '', '아직 없음']);
  assert.equal(by.TSLA.lastText, '10/21 ±5.6% → −3.1%'); assert.equal(by.MSFT.lastText, '기록 없음');
  const ja = Object.fromEntries(bigTechRows('ja', snap, NOW).map((r) => [r.ticker, r])), en = Object.fromEntries(bigTechRows('en', snap, NOW).map((r) => [r.ticker, r]));
  assert.deepEqual([ja.MSFT.day, ja.META.day, ja.NFLX.when], ['1月28日(木)', '米国1月27日(水)', '米国引け後']);
  assert.deepEqual([en.MSFT.day, en.MSFT.when, en.MSFT.note, en.NFLX.day, en.NFLX.note], ['Wed, Jan 27', 'After the close', '(as last time)', 'Thu, Jan 21', ''], '영어는 뉴욕 날짜');

  // 저장소를 못 읽으면 «없다»가 아니라 «읽지 못함» — 회사 공지는 저장소와 상관없이 남는다
  const down = Object.fromEntries(bigTechRows('ko', emptySnapshot(NOW), NOW).map((r) => [r.ticker, r]));
  assert.deepEqual([down.MSFT.day, down.MSFT.moveText, down.MSFT.lastText, down.NFLX.day], ['읽지 못함', '읽지 못함', '읽지 못함', '1월 22일(금)']);

  // 발표가 지나면 — 확정 발표는 결과와 함께 남고, 예정일만 있던 회사는 «발표했다»고 하지 않는다
  const LATER = Date.parse('2027-01-30T15:00:00Z');
  const after = { ...make(LATER), packAt: null, records: { NFLX: [record('NFLX', '2027-01-21', '2027-01-22', 9, 4)] } };
  after.records.NFLX[0].at = after.records.NFLX[0].actual.at = after.records.NFLX[0].expected.capturedAt = Date.parse('2027-01-22T22:00:00Z');
  const l2 = Object.fromEntries(bigTechRows('ko', after as any, LATER).map((r) => [r.ticker, r]));
  assert.deepEqual([l2.NFLX.day, l2.NFLX.status, l2.NFLX.move, l2.NFLX.lastText], ['1월 22일(금)', 'confirmed', '±9.0%', '1/21 ±9.0% → +4.0%']);
  assert.deepEqual([l2.MSFT.day, l2.MSFT.status], ['아직 모름', null]);

  for (const l of ['en', 'ko', 'ja'] as const) {
    const rows = bigTechRows(l, snap, NOW), lead = bigTechLead(l, rows, NOW), desc = bigTechDesc(l, rows, NOW)!;
    assert.ok(!/undefined|NaN|null/.test(JSON.stringify(rows.map((r) => [r.name, r.day, r.when, r.moveText, r.lastText])) + lead + desc));
    assert.ok(lead.includes({ en: 'Next to report: Netflix on Thu, Jan 21 (confirmed).', ko: '가장 가까운 발표는 넷플릭스, 한국 시간 1월 22일(금)입니다(확정).', ja: '最も近い発表はネットフリックス、日本時間1月22日(金)です(確定)。' }[l]), lead);
    assert.ok(bigTechLead(l, rows.filter((r) => r.ticker !== 'NFLX'), NOW).includes({ en: 'Microsoft, Meta Platforms, Tesla on Wed', ko: '마이크로소프트, 테슬라, 한국 시간 1월 28일(목)입니다(예정)', ja: 'マイクロソフト、テスラ、日本時間1月28日(木)です(予定)' }[l]), '같은 날 발표는 함께');
    assert.ok(desc.length <= (l === 'en' ? 160 : 120), `${l} ${desc.length} ${desc}`);
    assert.equal(bigTechDesc(l, bigTechRows(l, snap, Date.parse('2027-03-02T00:00:00Z')).map((r) => ({ ...r, etDate: null })), NOW), null);
    const c = CONCEPTS[l]['big-tech-earnings-dates'];
    assert.ok(c.title.length <= 60 && c.desc.length <= 185);
    // 고정 문장에는 날짜·비율이 없다 — 달라지는 값은 표·첫 문단만
    assert.doesNotMatch(c.lead + c.desc + c.sections.map((s) => s.h + s.p).join(' '), /\d+월 \d|\d+月\d|\d%|(?:January|February) \d/);
    assert.doesNotMatch(JSON.stringify(c), /폴리곤|Polygon|Massive|매수|매도|買い|売り|\bbuy\b|\bsell\b/i);
  }
  assert.ok(bigTechLink('en', Date.parse('2027-02-28T20:00:00Z'))); assert.equal(bigTechLink('ko', Date.parse('2027-03-01T20:00:00Z')), null);
  // 표 기간의 회사 공지는 회사당 하나
  for (const t of BIG_TECH) assert.ok(CONFIRMED_EARNINGS.filter((c) => c.ticker === t && c.date >= '2027-01-01' && c.date <= '2027-02-28').length <= 1, t);

  // 화면 — 표·종목 링크·설치 꼬리표·관련 화면
  Date.now = () => NOW;
  stub('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
  stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
  stub('../src/services/earningsPageService', { readEarningsPageSnapshot: async () => snap });
  const page = require('../src/app/[locale]/learn/[concept]/page');
  const props = (locale: string, concept = 'big-tech-earnings-dates') => ({ params: Promise.resolve({ locale, concept }) });
  for (const l of ['en', 'ko', 'ja'] as const) {
    const h = renderToStaticMarkup(await page.default(props(l))), m = await page.generateMetadata(props(l));
    for (const t of BIG_TECH) assert.ok(h.includes(`href="/${l}/earnings/${t}"`), t);
    assert.equal((h.match(/<tr data-ticker/g) ?? []).length, BIG_TECH.length);
    assert.ok(h.includes('from=seo_learn_bigtechearningsdates') && h.includes(`href="/${l}/learn/bank-earnings-dates"`));
    assert.equal(m.description, bigTechDesc(l, bigTechRows(l, snap, NOW), NOW)); assert.equal(m.alternates.canonical, `https://local.test/${l}/learn/big-tech-earnings-dates`);
    assert.ok(renderToStaticMarkup(await page.default(props(l, 'bank-earnings-dates'))).includes(`href="/${l}/learn/big-tech-earnings-dates"`));
  }
  console.log('빅테크 실적 발표일 통과');
})().catch((e) => { console.error(e); process.exitCode = 1; });
