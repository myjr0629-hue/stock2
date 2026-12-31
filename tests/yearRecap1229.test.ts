import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import { recapCopy, recapMark, recapReady } from '../src/lib/push/yearRecap';
import { yearRecapTap } from '../src/lib/app/reportLink';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';
import { ANN_KEYS } from '../src/lib/push/announce';
import { devKey } from '../src/lib/signals/plan';
import type { SignalPushItem } from '../src/lib/push/sendSignal';

const data = { asOf: '2026-12-31', spy: [100, 108.6], etfs: { QQQ: [100, 120] },
  rows: { NVDA: [100, 138.94], AAPL: [100, 90], MSFT: [100, 100.04], BAD: [0, 5] } };
assert.ok(recapReady(data)); assert.ok(!recapReady({ ...data, asOf: '2026-12-24' }));
assert.deepEqual(recapCopy(['AAPL', 'NVDA', 'SPY'], 'ko', data), { ticker: 'NVDA', title: '내 종목 2026년 1위 NVDA +38.9%',
  body: '내 종목 평균은 +12.5%, S&P 500 ETF(SPY)는 +8.6%입니다(배당 제외). 2026년 성적표를 확인해 보세요.' });
assert.equal(recapCopy(['AAPL', 'BAD'], 'en', data)!.title, 'AAPL in 2026: -10.0%');
assert.equal(recapCopy(['MSFT'], 'ja', data)!.title, 'MSFTの2026年 0.0%');
assert.equal(recapCopy(['QQQ', 'AAPL'], 'en', data)!.title, 'Best of your stocks in 2026: QQQ +20.0%');
for (const empty of [undefined, [], ['ZZZZ'], ['SPY']]) assert.deepEqual([recapCopy(empty, 'en', data)!.ticker, recapCopy(empty, 'en', data)!.title], [null, 'S&P 500 ETF in 2026: +8.6%. And your stocks?']);
// 가진 종목이 모두 내렸으면 1위라고 쓰지 않는다
const fell = { ...data, rows: { ...data.rows, TSLA: [100, 80] } };
assert.equal(recapCopy(['TSLA', 'AAPL'], 'ko', fell)!.title, '2026년 내 종목 중 가장 덜 내린 AAPL -10.0%');
assert.equal(recapCopy(['TSLA', 'AAPL'], 'en', fell)!.title, 'Smallest drop of your stocks in 2026: AAPL -10.0%');
assert.equal(recapCopy(['TSLA', 'AAPL'], 'ja', fell)!.title, '2026年に下げが最も小さかった登録銘柄 AAPL -10.0%');
// SPY가 가장 높으면 1위라고 쓰지 않는다
assert.equal(recapCopy(['SPY', 'AAPL'], 'en', data)!.title, 'AAPL in 2026: -10.0%');
assert.doesNotMatch(recapCopy(['SPY', 'AAPL'], 'ko', data)!.body, /평균/);
assert.equal(recapCopy([], 'en', { ...data, spy: [] }), null);
assert.equal(yearRecapTap({ type: 'year_recap', t: 'BRK.B' }, 'ja'), '/ja/app-view/year');
assert.equal(yearRecapTap({ type: 'year_recap', t: '//evil' }, 'ko'), '/ko/app-view/year');
assert.equal(yearRecapTap({ type: 'closing', t: 'AAPL' }, 'ko'), null);
assert.ok(isFunnelSrc('push_year'));
const layout = fs.readFileSync('src/app/[locale]/app-view/layout.tsx', 'utf8');
assert.match(layout, /if \(recap\) trackFunnel\('push_open', \{ src: 'push_year' \}\)/);
assert.match(layout, /\|\| recap\n/);

const mock = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
};
let now = Date.parse('2027-01-01T22:07:00Z');
Date.now = () => now;
const src = '../src/data/yearReturns2026.json';
const file = { ...data };
mock(src, file);
delete require.cache[require.resolve('../src/lib/push/yearRecap')];
const devices = new Map<string, object>([
  ['a1', { locale: 'en', watchlist: { t: ['AAPL', 'NVDA'] } }], ['fcm:x', { platform: 'android', locale: 'en' }],
  ['k1', { locale: 'ko', watchlist: { t: ['AAPL'] } }], ['off', { locale: 'en', preferences: { enabled: false } }],
  ['muted', { locale: 'en', preferences: { morning: false } }], ['wim', { locale: 'en', app: 'wim' }], ['today', { locale: 'en' }],
]);
const marked = new Map<string, number>([[ANN_KEYS.dev(devKey('today')), Date.parse('2027-01-01T20:00:00Z')]]);
let on: unknown = null; let sent: SignalPushItem[] = []; let fail = false;
mock('@upstash/redis', { Redis: { fromEnv: () => ({
  smembers: async () => [...devices.keys()],
  mget: async (...keys: string[]) => keys.map(k => devices.get(k.slice('push:tokens:'.length))),
  eval: async (_s: string, keys: string[], [midnight, weekly, ...ttls]: number[]) => {
    const out: number[] = []; const stride = ttls.length + 1;
    for (let i = weekly; i < keys.length; i += stride) {
      assert.match(keys[i], /^push:sent:year2026:/);
      if (marked.has(keys[i]) || keys.slice(i + 1, i + stride).some(k => (marked.get(k) ?? -1) >= midnight)) continue;
      marked.set(keys[i], now); out.push((i - weekly) / stride + 1);
    }
    return out;
  },
  multi: () => { const r: number[] = []; return { hincrby: (_k: string, _f: string, n: number) => { r.push(n); }, expire() {}, exec: async () => r }; },
}) } });
mock('../src/services/redisClient', {
  getAuthoritativeCache: async (k: string) => { assert.equal(k, 'year-recap:on'); return { ok: true, value: on }; },
  setInCache: async () => true,
});
mock('../src/lib/push/sendSignal', { sendSignalPushes: async (items: SignalPushItem[]) => {
  if (fail) throw Error('simulated');
  sent.push(...items); return new Map(items.map(i => [i.id, 'ok']));
} });
const load = (Module as any)._load;
(Module as any)._load = function (name: string, ...rest: unknown[]) { return name === 'server-only' ? {} : load.call(this, name, ...rest); };
const { GET } = require('../src/app/api/cron/year-recap-push/route');
(Module as any)._load = load;
const auth = randomUUID();
const call = (q: string, ok = true) => GET(new Request('https://local.invalid/x?' + q, { headers: ok ? { authorization: 'Bearer ' + auth } : {} }));
const json = async (q: string) => (await call(q)).json();
(async () => {
  Object.assign(process.env, { NODE_ENV: 'production', CRON_SECRET: auth });
  assert.equal((await call('locale=en', false)).status, 401);
  assert.equal((await call('')).status, 400);
  assert.equal((await json('locale=en')).reason, 'switch-off');
  on = 1;
  file.asOf = '2026-12-24'; assert.equal((await json('locale=en')).reason, 'stale-data'); file.asOf = '2026-12-31';
  for (const t of ['2026-12-31T22:07:00Z', '2027-01-02T06:00:00Z', '2028-01-01T22:07:00Z']) {
    now = Date.parse(t); assert.equal((await json('locale=en')).reason, 'outside-day');
  }
  now = Date.parse('2027-01-01T22:07:00Z');
  const dry = await json('dry=1');
  assert.deepEqual([dry.targets, dry.count], [4, { en: 3, ko: 1 }]); assert.equal(marked.size, 1); assert.equal(sent.length, 0);
  const r = await json('locale=en');
  assert.deepEqual([r.targets, r.sent, r.fail, r.unattempted, r.iosSent, r.androidSent], [2, 2, 0, 0, 1, 1]);
  assert.deepEqual(sent.map(x => [x.token, x.title, x.data.t, x.data.src]), [
    ['a1', 'Best of your stocks in 2026: NVDA +38.9%', 'NVDA', 'push_year'], ['fcm:x', 'S&P 500 ETF in 2026: +8.6%. And your stocks?', undefined, 'push_year']]);
  assert.equal((await json('locale=en')).reason, 'no-targets'); assert.equal(sent.length, 2);
  now = Date.parse('2027-01-02T01:33:00Z'); fail = true;
  assert.equal((await json('locale=ko')).fail, 1); fail = false;
  assert.equal((await json('locale=ko')).reason, 'no-targets');
  assert.ok(marked.has(recapMark('k1')));
  console.log('yearRecap PASS');
})().catch(e => { console.error(e); process.exit(1); });
