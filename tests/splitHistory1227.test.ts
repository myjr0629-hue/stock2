// 종목별 액면분할 기록 — 자료·계산·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import raw from '../src/data/splitHistory.json';
import all from '../src/data/stockSplits2027.json';
import { histCopy, SPLIT_TICKERS, afterPrice, histFacts, splitHistory, splitLink } from '../src/lib/seo/splitHistory';
import { SPLIT_HUB_COPY, splitHubFacts, splitHubPath, splitHubRows } from '../src/lib/seo/splitHub';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('자료 — 형식·날짜 중복 없음, 2026년 분할은 일정표와 같고 마지막 분할 연도도 같다', () => {
  assert.equal(SPLIT_TICKERS.length, 31);
  for (const [t, rows] of Object.entries(raw.rows as Record<string, { date: string; ratio: string; before?: number }[]>)) {
    assert.equal(new Set(rows.map((r) => r.date)).size, rows.length, t);
    for (const r of rows) { assert.match(r.date, /^(19|20)\d\d-\d\d-\d\d$/, t); assert.match(r.ratio, /^\d+:\d+$/, t); if (r.before != null) assert.ok(r.before > 5 && r.before < 7000, t); }
    const last = (all.last as Record<string, { year: number; ratio: string } | null>)[t], f = splitHistory(t).forward[0];
    if (t in all.last) { assert.equal(f ? Number(f.date.slice(0, 4)) : null, last?.year ?? null, t); assert.equal(f?.ratio, last?.ratio, t); }
    const d = all.done.find((x) => x.t === t); if (d) assert.equal(f!.date, d.date, t);
  }
});
test('계산 — 엔비디아 1주는 480주, 분할 뒤 가격', () => {
  assert.equal(splitHistory('NVDA').factor, 480); assert.equal(splitHistory('TSLA').factor, 15); assert.equal(splitHistory('AAPL').factor, 224); assert.equal(splitHistory('MSFT').factor, 288); assert.equal(splitHistory('KO').factor, 9216); assert.equal(splitHistory('DIS').factor, 384); assert.equal(splitHistory('INTC').factor, 1215); assert.equal(splitHistory('WMT').factor, 6144);
  assert.equal(afterPrice({ date: '2024-06-10', ratio: '10:1', before: 1208.88 }), 120.888);
});
test('문구 — 모든 종목·세 언어', () => {
  for (const t of SPLIT_TICKERS) for (const l of ['en', 'ko', 'ja'] as const) {
    const a = histFacts(t, l), c = histCopy(l, t), s = [c.title(a), c.h1(a), c.desc(a), c.lead(a), c.next(a), c.note(a), ...c.stats(a).flat(), ...c.faq(a).flat()].join(' ');
    assert.doesNotMatch(s, /undefined|NaN|null|Infinity/, `${t} ${l}`); assert.ok(c.title(a).length < 80, `${t} ${l} ${c.title(a).length}`); assert.ok(c.desc(a).length < 200, `${t} ${l}`);
  }
  assert.equal(splitLink('NVDA', 'ko'), '엔비디아 액면분할 역사'); assert.equal(splitLink('ZZZZ', 'en'), null);
  assert.ok((PV_GROUPS as readonly string[]).includes('split_history')); assert.equal(isFoundingBarExcludedPath('/ko/stock-split-history/NVDA'), true);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|stock-split-history\|/); assert.match(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8'), /splitPath\(loc, t\)/);
});
test('모음 화면 — 30개·최근 분할 순·세 언어 문구·등록', () => {
  for (const l of ['en', 'ko', 'ja'] as const) {
    const rows = splitHubRows(l), f = splitHubFacts(l), c = SPLIT_HUB_COPY[l];
    assert.equal(rows.length, 30); assert.equal(new Set(rows.map((r) => r.t)).size, 30);
    assert.deepEqual(rows.map((r) => r.iso), rows.map((r) => r.iso).sort().reverse()); assert.equal(rows.at(-1)!.n, 0);
    assert.equal(f.top.t, 'KO'); assert.equal(f.top.shares, '9,216'); assert.equal(f.most.t, 'INTC'); assert.equal(f.most.n, 13);
    const s = [c.title(f), c.desc(f), c.lead(f), c.note(f), c.how(f), ...c.faq(f).flat(), ...rows.map((r) => c.times(r) + r.date + r.ratio)].join(' ');
    assert.doesNotMatch(s, /undefined|NaN|null|Infinity/, l); assert.ok(c.title(f).length < 70, l); assert.ok(c.desc(f).length < 170, l);
    assert.equal(isFoundingBarExcludedPath(splitHubPath(l)), true);
  }
  assert.match(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8'), /splitHubPath\(loc\)/);
});

test('스페이스X — 상장 전 두 번, 모음에는 없고 자기 화면은 공모가를 시세처럼 쓰지 않는다', () => {
  assert.equal(splitHistory('SPCX').factor, 50); assert.ok(!splitHubRows('en').some((r) => r.t === 'SPCX'));
  for (const l of ['en', 'ko', 'ja'] as const) { const a = histFacts('SPCX', l), c = histCopy(l, 'SPCX'); assert.doesNotMatch([c.desc(a), c.lead(a), c.next(a), c.note(a), ...c.stats(a).flat()].join(' '), /\$/); }
});
