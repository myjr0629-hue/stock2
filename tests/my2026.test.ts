// 「내 종목 2026 성적표」 — 주소 해석·평균·위치·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { MY_COPY, MY_POPULAR, myCard, myName, myOptions, parsePicks } from '../src/lib/seo/my2026';
import { SP500, yearReturns } from '../src/lib/seo/yearReturns';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('주소 해석 — 형식이 틀린 값은 버리고 10개까지, 중복 제거', () => {
  assert.deepEqual(parsePicks('nvda, aapl NVDA,brk-b'), ['NVDA', 'AAPL', 'BRK.B']);
  assert.deepEqual(parsePicks('<script>,"x",TOOLONG,1234'), []); assert.deepEqual(parsePicks(undefined), []); assert.deepEqual(parsePicks(['TSLA', 'MU']), ['TSLA', 'MU']);
  assert.equal(parsePicks('A,B,C,D,E,F,G,H,I,J,K,L').length, 10);
});
test('평균·위치 — 순위 자료와 같은 값, 없는 종목은 따로', () => {
  const y = yearReturns(), by = new Map(y.ranks.map((r) => [r.t, r.pct])), c = myCard(['NVDA', 'AAPL', 'HON'])!;
  assert.ok(Math.abs(c.avg - (by.get('NVDA')! + by.get('AAPL')!) / 2) < 1e-9); assert.deepEqual(c.unknown, ['HON']); assert.equal(c.picks[0]!.t, 'AAPL');
  const sp = yearReturns(undefined, SP500).ranks; assert.equal(c.beat, Math.floor((sp.filter((r) => r.pct < c.avg).length / sp.length) * 100));
  assert.equal(myCard(['HON']), null); assert.equal(myCard(['MRNA'])!.tier, 0); assert.equal(myCard(['FICO'])!.tier, 4); assert.equal(myCard(['FICO'])!.beat, 0);
});
test('문구·목록·등록', () => {
  for (const l of ['en', 'ko', 'ja'] as const) {
    assert.equal(MY_COPY[l].tiers.length, 5); assert.ok(MY_COPY[l].desc.length < 190, l); const o = new Set(myOptions(l).map((x) => x[0]));
    for (const t of MY_POPULAR[l]) assert.ok(o.has(t), t); assert.doesNotMatch(myName('NVDA', l), /NVDA/);
  }
  for (const g of ['my_2026', 'my_2026_result', 'my_2026_shared']) assert.ok((PV_GROUPS as readonly string[]).includes(g));
  assert.equal(isFoundingBarExcludedPath('/ko/my-2026'), true); assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /\|my-2026\|/);
});
