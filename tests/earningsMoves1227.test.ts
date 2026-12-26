// 「실적 발표 뒤 가장 많이 움직인 종목」 순위 — 계산·문구·등록
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { MOVES_COPY, MOVES_POPULAR, avgText, median, rankMoves } from '../src/lib/seo/earningsMoves';
import { PV_GROUPS } from '../src/lib/marketing/pageViewHuman';
import { isFoundingBarExcludedPath } from '../src/components/landing/foundingBarExclude';

test('계산 — 8회차 종목만, 절댓값 평균, 최대 변동·횟수', () => {
  const eight = (p: number[]) => p.map((x, i) => [`2026-0${8 - i}-01`, 'amc', x] as [string, string, number]);
  const { ranks, from, to } = rankMoves({ A: eight([1, -1, 1, -1, 1, -1, 1, 0]), B: eight([2, -20, 2, 2, 2, 2, 2, 2]), C: [['2026-01-01', 'amc', 40]] });
  assert.deepEqual(ranks.map((r) => [r.t, r.avg, r.up, r.down, r.max.pct]), [['B', 4.25, 7, 1, -20], ['A', 0.875, 4, 3, 1]]);
  assert.equal(median(ranks), 2.5625); assert.deepEqual([from, to], ['2026-01-01', '2026-08-01']);
});
test('실자료 — 많이 찾는 종목이 모두 있고 1위·꼴찌가 말이 되는 크기', () => {
  const { ranks } = rankMoves();
  assert.ok(ranks.length > 400); assert.ok(ranks[0]!.avg < 30 && ranks.at(-1)!.avg > 0.3);
  for (const t of MOVES_POPULAR) assert.ok(ranks.some((r) => r.t === t), t);
  assert.equal(avgText(ranks.find((r) => r.t === 'NVDA')!.avg), '4.3%');
});
test('문구 — 세 언어, 설명 길이, 등록', () => {
  const a = { top: 'MongoDB (MDB)', topAvg: '19.8%', n: 480, mid: '4.7%', calm: 'Duke Energy (DUK)', calmAvg: '0.8%' };
  for (const l of ['en', 'ko', 'ja'] as const) { assert.ok(MOVES_COPY[l].desc(a).length < 180, l); assert.equal(MOVES_COPY[l].faq(a).length, 4); }
  assert.ok((PV_GROUPS as readonly string[]).includes('earnings_moves'));
  assert.equal(isFoundingBarExcludedPath('/ja/earnings-moves'), true); assert.equal(isFoundingBarExcludedPath('/ja/earnings-week'), false);
  assert.match(fs.readFileSync('src/app/[locale]/layout.tsx', 'utf8'), /heatmap\|earnings-moves\|/);
});
