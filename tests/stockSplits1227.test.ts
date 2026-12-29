// 「미국 주식 액면분할 2027」 — 자료·계산·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import raw from '../src/data/stockSplits2027.json';
import { SPLIT_COPY, ratioText, splitFacts, stockSplits, type Split } from '../src/lib/seo/stockSplits';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

const NOW = Date.parse('2026-12-27T12:00:00Z');
test('자료 — 날짜·비율 형식, 정방향은 새 주식이 더 많고 병합은 더 적다, 중복 없음', () => {
  const chk = (rows: Split[], fwd: boolean) => rows.forEach((s) => {
    assert.match(s.date, /^202[67]-\d\d-\d\d$/, s.t); assert.match(s.ratio, /^\d+:\d+$/, s.t);
    const [a, b] = s.ratio.split(':').map(Number) as [number, number]; assert.equal(a > b, fwd, `${s.t} ${s.ratio}`);
  });
  chk(raw.upcoming as Split[], true); chk(raw.done as Split[], true); chk(raw.reverse as Split[], false); chk(raw.reverseUp as Split[], false);
  const all = [...raw.upcoming, ...raw.done, ...raw.reverse, ...raw.reverseUp].map((s: Split) => s.t); assert.equal(new Set(all).size, all.length);
  assert.ok((raw.done as Split[]).every((s) => s.date <= raw.checked));
});
test('계산 — 시행일이 지나면 끝난 분할로 옮기고, 주가 상위 30은 내림차순이며 마지막 분할이 모두 있다', () => {
  const h = stockSplits(NOW), late = stockSplits(Date.parse('2027-12-01T12:00:00Z'));
  assert.equal(h.up.length + h.done.length, late.up.length + late.done.length); assert.equal(late.up.length, 0);
  assert.equal(h.pricey.length, 30); h.pricey.forEach((r, i) => assert.ok(!i || h.pricey[i - 1]!.price >= r.price));
});
test('문구 — 예정이 있을 때와 없을 때 모두 세 언어로 읽힌다·등록', () => {
  for (const l of ['en', 'ko', 'ja'] as const) for (const now of [NOW, Date.parse('2027-12-01T12:00:00Z')]) {
    const a = splitFacts(l, now), c = SPLIT_COPY[l]; assert.ok(c.title(a).length < 75); assert.ok(c.desc(a).length < 240, `${l} ${c.desc(a).length}`);
    assert.doesNotMatch([c.lead(a), c.desc(a), c.prN(a), ...c.faq(a).flat()].join(' '), /undefined|NaN|null/);
  }
  assert.equal(ratioText('10:1', 'en'), '10-for-1'); assert.equal(ratioText('10:1', 'ko'), '1주 → 10주');
  assert.ok((PV_GROUPS as readonly string[]).includes('stock_splits')); assert.equal(isFoundingBarExcludedPath('/ko/stock-splits-2027'), true);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|stock-splits-2027\|/); assert.match(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8'), /\/stock-splits-2027`/);
});
