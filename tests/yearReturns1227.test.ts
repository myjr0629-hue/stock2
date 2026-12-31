// 「2026년 가장 많이 오른 미국 주식」 — 계산·자료 이상값·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { SP500, SP_COPY, YEAR_COPY, etfYear, stockYear, usd, yearReturns } from '../src/lib/seo/yearReturns';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('계산 — 순위·중간값·오른 종목 수·연간 확정 표시', () => {
  const y = yearReturns({ asOf: '2026-12-31', base: '2025-12-31', spy: [100, 110], rows: { A: [10, 15, '2026-02-02', 9, '2026-03-03', -4], B: [10, 5, '2026-02-03', 20, '2026-03-04', -30], C: [10, 11, '2026-02-04', 5, '2026-03-05', -2] } });
  assert.deepEqual(y.ranks.map((r) => r.t), ['A', 'C', 'B']); assert.equal(y.up, 2); assert.ok(Math.abs(y.median - 10) < 1e-9); assert.ok(Math.abs(y.spy - 10) < 1e-9);
  assert.equal(y.bestDays[0]!.t, 'B'); assert.equal(y.worstDays[0]!.t, 'B'); assert.equal(y.full, true);
  assert.equal(usd(1234.5), '$1,234.50');
});
test('실자료 — 분할이 반영됐고(가격 단절 없음) 기업분리 종목은 없다', () => {
  const y = yearReturns(), by = new Map(y.ranks.map((r) => [r.t, r]));
  assert.ok(y.ranks.length > 500); assert.equal(y.base, '2025-12-31');
  for (const [t, from] of [['BKNG', 214.21], ['SNDK', 29.67], ['KLAC', 121.51], ['CVNA', 84.4]] as const) assert.ok(Math.abs(by.get(t)!.from - from) < 0.02, t);
  for (const t of ['HON', 'FDX', 'APTV', 'SPY']) assert.equal(by.has(t), false, t);
  assert.ok(y.ranks.every((r) => r.pct > -95 && (r.pct < 300 || r.t === 'MRNA')));
  assert.ok(y.bestDays.every((d) => d.pct < 90 || d.t === 'MRNA')); assert.ok(y.worstDays.every((d) => d.pct > -47.4));
});
test('문구 — 세 언어, 연간 확정 제목, 등록', () => {
  const a = { n: 533, top: 'Moderna (MRNA)', topPct: '+750.7%', second: 'Sandisk (SNDK)', secondPct: '+194.8%', last: 'NuScale Power (SMR)', lastPct: '−78.6%', spy: '+8.6%', up: 300, median: '+5.0%', asOf: 'Dec 24', full: false };
  for (const l of ['en', 'ko', 'ja'] as const) { assert.ok(YEAR_COPY[l].desc(a).length < 190, l); assert.equal(YEAR_COPY[l].faq(a).length, 6); assert.doesNotMatch(YEAR_COPY[l].faq(a).flat().join(' '), /undefined|NaN/); assert.doesNotMatch(YEAR_COPY[l].title(30, { ...a, full: true }), /Dec 24/); }
  assert.ok((PV_GROUPS as readonly string[]).includes('best_stocks'));
  assert.equal(isFoundingBarExcludedPath('/ko/best-stocks-2026'), true);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|best-stocks-2026\|/);
});
test('종목 실적 화면의 한 줄 — 순위와 같은 값, 자료에 없는 종목은 없음', () => {
  const y = yearReturns(), top = y.ranks[0]!.t;
  for (const l of ['en', 'ko', 'ja'] as const) { const r = stockYear(top, l)!; assert.ok(r.title.includes(top)); assert.ok(r.line.includes(l === 'ko' ? '가운데 1위' : l === 'ja' ? '中1位' : 'Rank 1 of')); }
  assert.ok(stockYear('NVDA', 'en')); assert.equal(stockYear('HON', 'en'), null); assert.equal(stockYear('SPY', 'ko'), null);
});
test('S&P 500 순위 — 편입 종목만, 제외 종목 수·문구·등록', () => {
  assert.equal(SP500.size, 503);
  const y = yearReturns(undefined, SP500); assert.ok(y.ranks.every((r) => SP500.has(r.t))); assert.equal(y.ranks.length, 492);
  assert.ok(!y.ranks.some((r) => ['SMR', 'S', 'NET'].includes(r.t))); assert.equal(yearReturns().ranks.length > y.ranks.length, true);
  const a = { n: 492, top: 'Moderna (MRNA)', topPct: '+750.7%', second: 'Sandisk (SNDK)', secondPct: '+194.8%', last: 'Fair Isaac (FICO)', lastPct: '−62.4%', spy: '+8.6%', up: 320, median: '+5.0%', asOf: 'Dec 24', full: false };
  for (const l of ['en', 'ko', 'ja'] as const) { assert.match(SP_COPY[l].title(30, a), /S&P ?500/); assert.ok(SP_COPY[l].desc(a).length < 190, l); assert.notEqual(SP_COPY[l].link, YEAR_COPY[l].link); }
  assert.ok((PV_GROUPS as readonly string[]).includes('sp500_year')); assert.equal(isFoundingBarExcludedPath('/ja/sp500-stocks-2026'), true);
});

test('ETF 2026년 표 — 자료의 ETF 가 모두 이름을 갖고(SGOV 제외) 등락률 순, 세 언어', () => {
  const d = JSON.parse(fs.readFileSync('src/data/yearReturns2026.json', 'utf8'));
  for (const l of ['en', 'ko', 'ja'] as const) {
    const r = etfYear(l); assert.equal(r.length, Object.keys(d.etfs).length); // -SGOV +SPY
    assert.ok(r.every((x, i) => x.what && Number.isFinite(x.pct) && (!i || r[i - 1]!.pct >= x.pct)));
  }
});
