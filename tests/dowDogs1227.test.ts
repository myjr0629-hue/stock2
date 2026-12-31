// 「다우의 개 2027」 — 자료·계산·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import raw from '../src/data/dowDogs2027.json';
import { DOG_COPY, dogFacts, dogYears, dowDogs, isDow30 } from '../src/lib/seo/dowDogs';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('자료 — 30종목, 배당·횟수 형식, 2026년 10종목과 그 안의 작은 개 5종목', () => {
  assert.equal(Object.keys(raw.members).length, 30); assert.equal(new Set(raw.dogs2026).size, 10); assert.equal(new Set(raw.small2026).size, 5);
  assert.ok(raw.small2026.every((t) => raw.dogs2026.includes(t)));
  for (const [t, m] of Object.entries(raw.members)) assert.ok(m.dps >= 0 && [0, 2, 4].includes(m.freq) && (m.dps === 0) === (m.freq === 0), t);
});
test('계산 — 수익률 순서, 범위, 작은 개는 10종목 중 주가 낮은 5종목', () => {
  const h = dowDogs(); assert.equal(h.top.length, 10); assert.equal(h.rest.length, 20);
  h.all.forEach((r, i) => { assert.ok(r.yield >= 0 && r.yield < 9, r.t); assert.ok(!i || h.all[i - 1]!.yield >= r.yield); });
  const small = h.top.filter((r) => h.small.has(r.t)), big = h.top.filter((r) => !h.small.has(r.t));
  assert.equal(small.length, 5); assert.ok(Math.max(...small.map((r) => r.price)) <= Math.min(...big.map((r) => r.price)));
});
test('문구 — 확정 전에는 후보, 확정 뒤에는 명단·세 언어·등록', () => {
  for (const l of ['en', 'ko', 'ja'] as const) {
    const a = dogFacts(l), c = DOG_COPY[l], f = { ...a, full: true };
    assert.ok(c.desc(a).length < 210, l); assert.equal(c.faq(a).length, 6); assert.ok(c.title(f).length <= 62, l); assert.doesNotMatch([c.ts, c.ns(a), c.ns(f), c.ss('5%')].join(' '), /undefined|NaN/); assert.doesNotMatch(c.ns(f), /as of|기준|時点/); assert.notEqual(c.title(a), c.title({ ...a, full: !a.full }));
    assert.doesNotMatch([c.lead(f), c.t0(f), c.title(f)].join(' '), /candidate|후보|候補/); assert.doesNotMatch([c.lead(a), c.n0(a), c.n1(a), ...c.faq(a).flat()].join(' '), /undefined|NaN/);
  }
  assert.ok((PV_GROUPS as readonly string[]).includes('dow_dogs')); assert.equal(isFoundingBarExcludedPath('/ja/dogs-of-the-dow-2027'), true);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|dogs-of-the-dow-2027\|/); assert.match(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8'), /\/dogs-of-the-dow-2027`/);
});
test('연도별 성적 — 2026~2022, 2026년은 저장 종가와 같다', () => {
  const y = dogYears(), h = dowDogs(); assert.deepEqual(y.map((r) => r.y), [2026, 2025, 2024, 2023, 2022]);
  assert.equal(y[0]!.dogs, h.avg); assert.equal(y[0]!.dow, h.dow); assert.equal(dogFacts('en').wins, y.filter((r) => r.dogs > r.dow).length);
  assert.ok(y.every((r) => Math.abs(r.dogs) < 60 && Math.abs(r.dow) < 40));
});
test('다우 30종목의 실적 페이지에서만 링크한다', () => {
  for (const t of ['NKE', 'IBM', 'GOOGL']) assert.equal(isDow30(t), true, t);
  for (const t of ['VZ', 'TSLA', 'toString', '']) assert.equal(isDow30(t), false, t);
  assert.match(fs.readFileSync('src/app/[locale]/earnings/[symbol]/page.tsx', 'utf8'), /isDow30\(ticker\) && <a href=\{`\/\$\{l\}\/dogs-of-the-dow-2027`\}>/);
});
