// 「서학개미 보유 순위와 2026년 성적」 — 자료·계산·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { KR_COPY, koreaHoldings, krFacts, krName, krPct, money } from '../src/lib/seo/koreaHoldings';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('자료 — 순위는 금액 순서, 순매수=매수−매도, 상위 20 전부 등락률이 있다', () => {
  const h = koreaHoldings(); assert.equal(h.held0.length, 20); assert.equal(h.held1.length, 20); assert.equal(h.net.length, 15);
  for (const x of [h.held0, h.held1]) x.forEach((r, i) => assert.ok(!i || x[i - 1]!.usd >= r.usd, r.t));
  h.net.forEach((r, i) => { assert.ok(Math.abs(r.buy - r.sell - r.net) <= 2, r.t); assert.ok(!i || h.net[i - 1]!.net >= r.net); });
  assert.ok(h.held0.every((r) => r.pct !== null)); assert.equal(krPct('SPCX'), null);
});
test('계산 — 금액 비중 평균을 따로 다시 계산해도 같다', () => {
  const h = koreaHoldings(), t = h.held0.slice(0, 10), w = t.reduce((s, r) => s + r.usd * (1 + r.pct! / 100), 0) / t.reduce((s, r) => s + r.usd, 0);
  assert.ok(Math.abs((w - 1) * 100 - h.weighted) < 1e-9); assert.ok(h.weighted > Math.min(...t.map((r) => r.pct!)) && h.weighted < Math.max(...t.map((r) => r.pct!)));
});
test('문구 — 사실과 맞는 답·세 언어 이름·등록', () => {
  const h = koreaHoldings();
  assert.ok(h.weighted < h.spy && h.simple < h.spy, '「S&P 500 을 이겼나 → 아니요」 문구가 자료와 어긋남'); assert.equal(h.held0[0]!.t, h.held1[0]!.t, '「작년 말에도 1위」 문구');
  for (const l of ['en', 'ko', 'ja'] as const) { const a = krFacts(l), c = KR_COPY[l]; assert.ok(c.desc(a).length < 200, l); assert.equal(c.faq(a).length, 4); assert.doesNotMatch([c.lead(a), c.n0(a), ...c.faq(a).flat()].join(' '), /undefined|NaN/); for (const r of [...h.held0, ...h.held1, ...h.net]) assert.ok(krName(r.t, l).length > 1); }
  assert.equal(money(22106616596, 'ko'), '221억 달러'); assert.equal(money(22106616596, 'en'), '$22.1B');
  assert.ok((PV_GROUPS as readonly string[]).includes('korea_2026')); assert.equal(isFoundingBarExcludedPath('/ko/korean-investors-2026'), true);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|korean-investors-2026\|/); assert.match(fs.readFileSync('src/lib/seo/sitemap.ts', 'utf8'), /\/korean-investors-2026`/);
});
