import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY0_KEY, claimDay0, day0Attempt, day0Blocker, day0Target, day0Time } from '@/lib/app/day0';
import { PAYWALL_OPEN_KEY } from '@/lib/app/trialAnnounce';
import { gateFunnelDetail, isFunnelSrc, isFunnelStage, funnelKeys } from '@/lib/app/funnelSchema';

const run = { count: 1, at: 1000, markedAt: 1000 };

test('신규 관문 표식의 첫 회차 · 셸만 허용', () => {
  for (const platform of ['ios', 'android']) {
    assert.ok(day0Target(run, platform));
    for (const count of [null, 0, 2, 3]) assert.ok(!day0Target({ ...run, count }, platform));
    assert.ok(!day0Target(null, platform));
  }
  assert.ok(!day0Target(run, 'web'));
});

test('상세 복귀는 대시보드만, 미열람은 45초 이후, 법적 문서·상세 위에는 열지 않음', () => {
  for (const path of ['terms', 'privacy', 'onboarding', 'cmd', 'settings']) {
    for (const ticker of ['AMD', null]) assert.equal(day0Time('/ko/app-view/' + path, ticker, 60000), null);
  }
  assert.equal(day0Time('/app-view/flow', 'AMD', 60000), null);
  assert.equal(day0Time('/app-view/dash/', 'AMD', 500), 0);
  assert.equal(day0Time('/app-view/dash', null, 44999), 1);
  assert.equal(day0Time('/app-view/dash', null, 45000), 0);
});

test('PRO·구매·광고·다른 페이월·시트·백그라운드, 기기 1회 및 저장 실패', () => {
  const device = new Map<string, string>();
  const store = { getItem: (k: string) => device.get(k) ?? null, setItem: (k: string, v: string) => { device.set(k, v); } };
  const base = { store, run, pro: false, pending: false, adPass: false, otherPaywall: false, sheet: false, foreground: true };
  assert.equal(day0Blocker(base), null);
  for (const f of ['pro', 'pending', 'adPass']) assert.equal(day0Blocker({ ...base, [f]: true }), 'd0_pro');
  assert.equal(day0Blocker({ ...base, sheet: true }), 'd0_sheet');
  assert.equal(day0Blocker({ ...base, foreground: false }), 'd0_bg');
  assert.equal(day0Blocker({ ...base, otherPaywall: true }), 'd0_seen');
  device.set(PAYWALL_OPEN_KEY, '1000');
  assert.equal(day0Blocker(base), 'd0_seen');
  device.set(PAYWALL_OPEN_KEY, '999');
  assert.equal(day0Blocker(base), null);
  assert.ok(!claimDay0(null));
  assert.ok(!claimDay0({ ...store, setItem() {} }));
  assert.ok(!claimDay0({ ...store, getItem() { throw Error(); } }));
  assert.ok(claimDay0(store));
  assert.equal(device.get(DAY0_KEY), '1');
  assert.ok(!claimDay0(store));
  assert.equal(day0Blocker(base), 'd0_seen');
});

test('GET은 Upstash 1만 허용하고 오류·시간 초과·미설정은 캐시 없이 꺼짐', async t => {
  const { Redis } = require('@upstash/redis');
  let value: unknown;
  const reads: string[] = [];
  t.mock.method(Redis, 'fromEnv', () => ({ get: async (key: string) => {
    reads.push(key);
    if (value === 'fail') throw Error();
    if (value === 'slow') return new Promise(() => {});
    return value;
  } }));
  const { GET } = require('../src/app/api/app/day0/route');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (value of [1, '1', 0, true, null, undefined, 'fail', 'slow']) {
    const result = GET();
    if (value === 'slow') t.mock.timers.tick(1500);
    const r = await result;
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { on: value === 1 || value === '1' });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(reads.splice(0), ['gate:day0:on']);
  }
});

test('클라이언트는 회차당 한 번 읽고 이전 켜짐을 재사용하지 않음', async t => {
  let result: Response | null;
  const fetch = t.mock.method(globalThis, 'fetch', async () => { if (!result) throw Error(); return result; });
  for (result of [Response.json({ on: true }), Response.json({ on: 1 }), Response.json({ on: true }, { status: 503 }), new Response('{'), null]) {
    const next = { ...run };
    const a = day0Attempt(next);
    assert.equal(day0Attempt(next), a);
    assert.equal(await a.enabled, fetch.mock.callCount() === 1);
  }
  assert.equal(fetch.mock.callCount(), 5);
});

test('두 플랫폼의 day0 단계·카드·보고서 출처', () => {
  const report = require('../scripts/mkt-funnel.js');
  assert.ok(isFunnelSrc('day0') && report.SRCS.includes('day0'));
  for (const platform of ['ios', 'android'] as const) {
    for (const stage of ['open', 'cta', 'close', 'buy_ok', 'buy_err', 'buy_cancel'] as const) {
      assert.ok(isFunnelStage(stage) && report.STAGES.includes(stage));
      assert.equal(funnelKeys('fx', 'd', stage, 'day0', platform).main, ['fx', stage, 'day0', platform, 'd'].join(':'));
    }
  }
  assert.deepEqual(gateFunnelDetail('gate_value_shown', 'day0', 'ko', 'mine'), { locale: 'ko', variant: 'mine' });
});
