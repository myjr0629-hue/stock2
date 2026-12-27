// S&P 500 2027년 전망 — 자료·계산·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import raw from '../src/data/spTargets2027.json';
import { SPT_COPY, firmName, median, pctOf, spTargets, tFacts } from '../src/lib/seo/spTargets';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('자료 — 회사 중복 없음, 값과 날짜와 출처가 있다', () => {
  assert.ok(raw.t2027.length >= 8); assert.ok(raw.t2026.length >= 8);
  for (const rows of [raw.t2027, raw.t2026]) assert.equal(new Set(rows.map((r) => r.firm)).size, rows.length);
  for (const r of raw.t2027) { assert.ok(r.target > 5000 && r.target < 12000, r.firm); assert.match(r.date, /^2026-\d\d-\d\d$/, r.firm); assert.match(r.src, /^https:\/\//, r.firm); }
  for (const r of raw.t2026) assert.ok(r.target > 5500 && r.target < 9000, r.firm);
  assert.equal(raw.spx.base, 6845.5);
  // 원문에서 직접 읽은 값 — 이름이 비슷한 회사끼리 섞이지 않게 고정한다(목표치를 고치면 여기도 함께)
  const V: Record<string, number> = { 'Deutsche Bank': 9000, UBS: 8900, Fundstrat: 8900, 'Goldman Sachs': 8700, 'Morgan Stanley': 8700, Barclays: 8700, 'J.P. Morgan Wealth Management': 8600, Oppenheimer: 8550, HSBC: 8500, 'Societe Generale': 8500, Scotiabank: 8500, CFRA: 8500, 'Yardeni Research': 8500, 'Seaport Research Partners': 8400, Citi: 8300, 'Wells Fargo': 8200, Jefferies: 8200, KKR: 8200, 'BNP Paribas': 8100, 'BCA Research': 8100, 'Ned Davis Research': 8000, 'Evercore ISI': 7900, 'Bank of America': 7800, JPMorgan: 7700, 'UBS Global Wealth Management': 7700, Stifel: 7000, 'Piper Sandler': 6800, 'Capital Economics': 6500 };
  assert.deepEqual(Object.fromEntries(raw.t2027.map((r) => [r.firm, r.target])), V);
});
test('계산 — 중간값·등락률·정렬', () => {
  assert.equal(median([1, 5, 3]), 3); assert.equal(median([1, 2, 4, 9]), 3); assert.equal(pctOf(110, 100), '+10.0%'); assert.equal(pctOf(90, 100), '−10.0%');
  const h = spTargets(); assert.ok(h.rows.every((r, i) => !i || h.rows[i - 1]!.target >= r.target)); assert.equal(h.over, raw.t2026.filter((r) => r.target > raw.spx.close).length);
});
test('문구·등록 — 세 언어', () => {
  for (const l of ['en', 'ko', 'ja'] as const) {
    const a = tFacts(l), c = SPT_COPY[l], s = [c.title(a), c.desc(a), c.lead(a), c.note(a), c.last(a), c.lastT(a), ...c.stats(a).flat(), ...c.faq(a).flat()].join(' ');
    assert.doesNotMatch(s, /undefined|NaN|null|Infinity/); assert.ok(c.title(a).length < 75); assert.ok(c.desc(a).length < 230, `${l} ${c.desc(a).length}`);
    for (const r of raw.t2027) assert.ok(firmName(r.firm, l));
  }
  assert.ok((PV_GROUPS as readonly string[]).includes('sp_forecast')); assert.equal(isFoundingBarExcludedPath('/en/sp500-forecast-2027'), true);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|sp500-forecast-2027\|/); assert.match(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8'), /\/sp500-forecast-2027`/);
});
