import assert from 'node:assert/strict';
import test from 'node:test';
import { createHardGateRuns, hardGateDue } from '../src/lib/app/hardGateDelay';
import { createReturn2 } from '../src/lib/app/return2';
import { newbieTap } from '../src/lib/app/signalTap';
import { newbieDevice } from '../src/lib/push/newbieD1';
import { newbieD2Device } from '../src/lib/push/newbieD2';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
};

test('양 플랫폼에서 알림으로 새로 열기·긴 복귀·중복 복귀는 각각 2회차·3회차·3회차다', async () => {
  for (const platform of ['ios', 'android'] as const) {
    const start = Date.parse('2026-12-21T00:00:00Z');
    const store = memory(), session = memory(), stages: string[] = [];
    const metric = createReturn2(async () => true, stage => { stages.push(stage); return true; });
    await metric.enroll(store, memory(), platform, start);
    assert.equal(createHardGateRuns().enter(store, false, start).count, 1);
    const runs = createHardGateRuns();
    for (const n of [1, 2]) {
      const now = start + n * 86400_000;
      const tap = newbieTap({ type: 'newbie_d' + n, src: n === 1 ? 'push_newbie_d1_d1r3' : 'push_newbie_d2_move', path: '/app-view/cmd?t=MU' }, 'ko');
      assert.equal(tap?.target, '/ko/app-view/cmd?t=MU');
      const run = runs.enter(store, n === 2, now);
      await metric.enter(store, session, platform, now);
      assert.equal(run.count, n + 1);
      assert.equal(hardGateDue(run, 3), n === 1 ? 'pass' : 'runs');
      assert.equal(runs.enter(store, true, now + 1), run);
      runs.leave(now + 100);
      metric.leave(now + 100);
    }
    assert.deepEqual(stages, ['return2_enrolled', 'return2_open_72h']);
  }
});

test('서울 09시 첫 등록 12유형의 실제 크론 시각과 수신 조건', async () => {
  const { newbieWhy } = await import('../src/lib/push/newbieWhy');
  const { newbieD2Item } = await import('../src/lib/push/runNewbieD2');
  const { wideItem } = await import('../src/lib/push/newbieD1Wide');
  const text = { ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.',
    en: 'Shares rose after quarterly sales beat Wall Street estimates.', ja: '四半期売上高が市場予想を上回り、株価が上昇しました。' };
  for (const platform of ['ios', 'android']) for (const firstSeenAt of ['2026-12-21T00:00Z', '2026-12-25T00:00Z']) {
    for (const kind of ['empty', 'flat', 'moving']) {
      const t = kind === 'empty' ? [] : ['MU', 'NVDA'];
      const rec = { app: 'signum', platform, firstSeenAt, tz: 'Asia/Seoul', watchlist: { t }, notifPerm: true };
      const eligible = (h: number, m: number, d2 = false) => {
        const now = Date.parse(firstSeenAt) + (60 * h + m) * 60_000;
        const pick = (r: typeof rec) => d2 ? newbieD2Device('fixture', r, now) : newbieDevice('fixture', r, now, true);
        assert.equal(typeof pick({ ...rec, notifPerm: false }), 'string');
        return typeof pick(rec) !== 'string';
      };
      assert.deepEqual([5, 17, 29, 41, 53, 65].filter(h => eligible(h, 43)), [29, 53]);
      assert.deepEqual(Array.from({ length: 73 }, (_, h) => h).filter(h => eligible(h, 0, true)), [58]);
      const holiday = firstSeenAt.startsWith('2026-12-25');
      const hasReason = !holiday && kind === 'moving';
      const at1 = Date.parse(firstSeenAt) + (29 * 60 + 43) * 60_000;
      const at2 = Date.parse(firstSeenAt) + 58 * 3600_000;
      const first = newbieDevice('fixture', rec, at1, true);
      const second = newbieD2Device('fixture', rec, at2);
      if (typeof first === 'string' || typeof second === 'string') assert.fail('대상 누락');
      const close = holiday ? '2026-12-24' : '2026-12-21';
      const read = async (_: readonly string[], at = at1) => {
        const pre = !holiday && at === at2;
        const ticker = pre ? 'NVDA' : 'MU';
        const title = (pre ? 'Nvidia' : 'Micron') + ' shares rose after quarterly sales beat estimates.';
        return kind !== 'moving' ? {} : { [ticker]: { ticker, text, cause: 'company' as const, change: 2,
          session: pre ? 'pre' as const : 'closed' as const, date: pre ? '2026-12-23' : close,
          at: pre ? at : Date.parse(close + 'T21:20Z'), until: at + 60_000,
          sources: [{ title, source: 'News', publishedAt: new Date(at).toISOString() }] } };
      };
      const line = { line: text.en, reason: 'ok' as const };
      const data = { stock: async () => null, closing: async () => ({ date: close, lines: { en: line, ja: line, ko: line } }) };
      const d1 = await newbieWhy(first, read, at1) ?? await wideItem(first, [], data, at1);
      assert.equal(d1?.item.data.src, hasReason ? 'push_newbie_d1_d1r3' : 'push_newbie_d1_d1r4');
      const d2 = await newbieD2Item(second, [], data, at2,
        hasReason ? { kind: 'move', ticker: 'MU' } : { kind: 'close', ticker: '' },
        async () => ({ ticker: 'JPM', date: '2027-01-14', pct: 6.1 }), read);
      assert.deepEqual(d2?.content, hasReason ? { kind: 'move', ticker: 'NVDA' } : { kind: 'earn', ticker: 'JPM' });
    }
  }
});

test('한국 오후에는 직전 밤의 마감만 쓴다. 휴장·주말과 장전 개장 시점은 제외한다', async () => {
  const { currentWhy } = await import('../src/lib/push/newbieWhy');
  const at = Date.parse('2026-12-24T18:00:00Z');
  const m = { date: '2026-12-24', at, until: Date.parse('2026-12-28T09:00Z'), session: 'closed' } as import('../src/services/watchlistMovePublic').PublicMove;
  assert.equal(currentWhy(m, Date.parse('2026-12-25T05:43Z')), false);
  assert.equal(currentWhy(m, Date.parse('2026-12-26T05:43Z')), false);
  assert.equal(currentWhy(m, Date.parse('2026-12-28T09:00Z')), false);
  const prev = { ...m, date: '2026-12-23', at: at - 86400_000 };
  assert.equal(currentWhy(prev, Date.parse('2026-12-24T05:43Z')), true);
  assert.equal(currentWhy(prev, Date.parse('2026-12-24T09:00Z')), false);
});

test('신규 발송의 실제 읽기 경로는 공개·이유·신호 스위치를 모두 지키고 같은 저장본을 공유한다', async t => {
  const { createNewbieMoveReader, newbieWhy } = await import('../src/lib/push/newbieWhy');
  const { SIG_KEYS } = await import('../src/lib/signals/plan');
  let why = 1, publicOn = 1, mode = 'live', reads = 0;
  const now = Date.parse('2026-12-22T17:43Z');
  const line = {
    cause: 'company', ko: '분기 매출이 시장 예상을 웃돌면서 주가가 올랐습니다.',
    en: 'Shares rose after quarterly sales beat Wall Street estimates.', ja: '四半期売上高が市場予想を上回り、株価が上昇しました。',
  };
  const doc = { status: 'ai', at: now, facts: { ticker: 'MU', date: '2026-12-22', session: 'reg', change: 2 },
    line, cited: [{ title: 'Micron shares rose after quarterly sales beat estimates.' }] };
  const stub = (path: string, exports: object) => {
    const id = require.resolve(path), orig = require.cache[id];
    t.after(() => { if (orig) require.cache[id] = orig; else delete require.cache[id]; });
    require.cache[id] = { exports } as NodeJS.Module;
  };
  const pub = require.resolve('../src/services/watchlistMovePublic');
  const saved = require.cache[pub];
  delete require.cache[pub];
  t.after(() => { if (saved) require.cache[pub] = saved; else delete require.cache[pub]; });
  stub('../src/services/signalAlertsService', { readSignalMode: async () => ({ env: null, redis: mode }) });
  stub('../src/services/redisClient', {
    getFromCache: async (key: string) => key === SIG_KEYS.whyOn ? why : null,
    mgetFromCache: async () => { reads++; return [publicOn, doc]; },
  });
  const device = { token: 'fixture', dev: 'fixture', platform: 'ios' as const, locale: 'ko' as const, tz: 'America/New_York', tickers: ['MU'] };
  const pick = (reader = createNewbieMoveReader(), at = now) => newbieWhy(device, reader, at);
  why = 0;
  assert.equal(await pick(), null);
  why = 1; mode = 'off';
  assert.equal(await pick(), null);
  mode = 'dry';
  assert.equal(await pick(), null);
  assert.equal(reads, 0);
  mode = 'live'; publicOn = 0;
  assert.equal(await pick(), null);
  publicOn = 1;
  const reader = createNewbieMoveReader();
  assert.equal((await pick(reader))?.item.body, '✦ ' + line.ko);
  assert.equal(await pick(reader, now + 2 * 3600_000 + 1), null);
  assert.equal(reads, 2);
});
