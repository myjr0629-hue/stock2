// 앱 2026년 성적표 — 알림 문장·화면·웹 성적표가 같은 숫자를 쓰는가, 입구·계측·공유 링크
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { GET } from '../src/app/api/app/my-2026/route';
import { YEAR_COPY, YEAR_PICKS, YEAR_SHARE_MAX, beforeReopen, yearCardOpen, yearShareParams } from '../src/lib/app/yearCard';
import { FUNNEL_STAGES } from '../src/lib/app/funnelSchema';
import { recapCopy } from '../src/lib/push/yearRecap';
import { MY_POPULAR, myCard } from '../src/lib/seo/my2026';
import { moveText } from '../src/lib/seo/yearReturns';

const call = async (q: string) => { const r = await GET(new Request('https://local.invalid/api?' + q)); return { status: r.status, body: await r.json() }; };
const plain = (s: string) => s.replace('−', '-');

test('화면 숫자 = 웹 성적표 = 알림 평균(세 언어)', async () => {
  const lists = [['NVDA', 'AAPL', 'TSLA'], ['AMD', 'SPY', 'QQQ', 'MU'], ['IONQ', 'PLTR']];
  for (const l of ['ko', 'en', 'ja'] as const) for (const t of lists) {
    const { body } = await call(`l=${l}&t=${t.join(',')}`), card = myCard(t)!;
    assert.equal(body.card.avg, moveText(card.avg)); assert.equal(body.card.rows.length, t.length); assert.equal(body.card.rows[0].t, card.picks[0]!.t);
    const push = recapCopy(t, l)!;
    if (/평균|average|平均/.test(push.body)) assert.ok(plain(push.body).includes(plain(body.card.avg)), `${push.body} / ${body.card.avg}`);
    assert.ok(plain(push.title).includes(plain(body.card.rows.find((r: { t: string }) => r.t !== 'SPY').pct)), push.title);
  }
});
test('모르는 종목·빈 요청·많은 종목', async () => {
  assert.equal((await call('l=ko')).status, 400); assert.equal((await call('l=ko&t=<x>')).status, 400);
  assert.equal((await call('l=ko&t=ZZZZZ')).body.card, null);
  assert.deepEqual((await call('l=en&t=NVDA,ZZZZZ')).body.card.missing, ['ZZZZZ']);
  assert.equal((await call('l=en&t=' + YEAR_PICKS.en.join(','))).body.card.rows.length, 12);
});
test('고르기 종목은 모두 기록이 있고 웹과 같은 목록이다', () => {
  for (const l of ['ko', 'en', 'ja'] as const) { assert.deepEqual([...YEAR_PICKS[l]], MY_POPULAR[l]); assert.equal(myCard([...YEAR_PICKS[l]])!.unknown.length, 0); }
});
test('공유 링크 — 10개까지만 종목을 싣는다', () => {
  assert.deepEqual(yearShareParams(['NVDA', 'AAPL']), { t: 'NVDA,AAPL', s: '1' });
  assert.deepEqual(yearShareParams(Array(YEAR_SHARE_MAX + 1).fill('A')), {}); assert.deepEqual(yearShareParams([]), {});
});
test('기간·계측·입구 — 자료는 앱 번들에 넣지 않는다', () => {
  assert.ok(yearCardOpen(Date.parse('2027-01-31T12:00:00Z'))); assert.ok(!yearCardOpen(Date.parse('2027-02-01T05:00:00Z')));
  assert.ok(!beforeReopen(Date.parse('2026-12-30T12:00:00Z'))); assert.ok(beforeReopen(Date.parse('2027-01-02T00:00:00Z'))); assert.ok(!beforeReopen(Date.parse('2027-01-04T14:30:00Z')));
  const page = fs.readFileSync('src/app/[locale]/app-view/year/page.tsx', 'utf8'), wl = fs.readFileSync('src/app/[locale]/app-view/watchlist/page.tsx', 'utf8');
  for (const f of [page, wl, fs.readFileSync('src/lib/app/yearCard.ts', 'utf8')]) assert.doesNotMatch(f, /from '[^']*(?:seo\/my2026|yearReturns|2026\.json)/);
  assert.match(wl, /yearCardOpen\(now\)/);
  const row = fs.readFileSync('src/components/app/YearCardRow.tsx', 'utf8');
  assert.match(row, /getItem\(YEAR_SEEN_KEY\)/); assert.match(page, /setItem\(YEAR_SEEN_KEY/);
  assert.doesNotMatch(row, /seo\/my2026|2026\.json/);
  const js = fs.readFileSync('scripts/mkt-funnel.js', 'utf8');
  for (const st of ['year_mine', 'year_pick', 'year_make', 'year_add', 'year_share', 'year_stock']) { assert.ok((FUNNEL_STAGES as readonly string[]).includes(st)); assert.match(page, new RegExp(`'${st}'`)); assert.match(js, new RegExp(`'${st}'`)); }
  for (const l of ['ko', 'en', 'ja'] as const) assert.doesNotMatch(Object.values(YEAR_COPY[l]).filter((x) => typeof x === 'string').join(' '), /undefined|—/);
});
