import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import { devKey } from '../src/lib/signals/plan';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';
import { nightPushPath } from '../src/lib/app/reportLink';
import { nightMark } from '../src/lib/push/nightFeature';
import { ANN_KEYS } from '../src/lib/push/announce';
import { TRIAL_VALUE_SENT_KEY } from '../src/lib/push/trialValuePush';
import type { SignalPushItem } from '../src/lib/push/sendSignal';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}

let now = Date.parse('2026-12-09T05:32:00Z');
Date.now = () => now;
const devices = new Map<string, object>([
  ['free', { locale: 'ko' }], ['android:pro', { platform: 'android', locale: 'ko', tier: 'pro' }],
  ['trial', { locale: 'ja', tier: 'trial' }], ['expired', { locale: 'ja', tier: 'expired' }],
  ['en', { locale: 'en' }], ['other', { locale: 'fr' }],
  ['off', { locale: 'ko', preferences: { enabled: false } }], ['muted', { locale: 'ja', preferences: { morning: false } }],
  ['first-day', { locale: 'ko' }], ['fifth-day', { locale: 'ja' }], ['today', { locale: 'ko' }], ['yesterday', { locale: 'ko' }], ['prior', { locale: 'ja' }],
]);
const marked = new Map<string, number>([
  [TRIAL_VALUE_SENT_KEY('d1', 'first-day'), now],
  [TRIAL_VALUE_SENT_KEY('d5', 'fifth-day'), now],
  [ANN_KEYS.dev(devKey('today')), Date.parse('2026-12-09T05:00:00Z')],
  [TRIAL_VALUE_SENT_KEY('d3', 'yesterday'), Date.parse('2026-12-09T04:59:59.999Z')],
  [nightMark('prior'), 0],
]);
let switchValue: unknown = null;
let reads = 0;
let sends = 0;
let writes = 0;
let transportFails = false;
let afterClaim = () => {};
const delivered: string[] = [];
const snapshots: Record<string, Record<string, number>> = {};
// Redis double uses the original campaign claim times for TTL-backed keys.
function select(script: string, keys: string[], [midnight, weekly, ...ttls]: number[], claim: boolean) {
  assert.equal(script.includes("redis.call('SET'"), claim);
  assert.match(script, /redis.call\('PTTL'/);
  if (keys.slice(0, weekly).some(k => marked.has(k))) return [];
  const indices: number[] = [];
  for (let i = weekly; i < keys.length; i += 1 + ttls.length) {
    if (marked.has(keys[i])) continue;
    assert.match(keys[i], /^push:sent:night:[a-f0-9]+$/);
    const other = keys.slice(i + 1, i + 1 + ttls.length);
    if (other.some((k, j) => marked.has(k) && now - marked.get(k)! < ttls[j] && marked.get(k)! >= midnight)) continue;
    indices.push((i - weekly) / (1 + ttls.length) + 1);
    if (claim) { writes++; marked.set(keys[i], now); }
  }
  if (claim) {
    assert.match(script, /redis\.call\('SET', KEYS\[weeklyKeys \+ 1 \+ \(i - 1\) \* stride\], ARGV\[1\]\)/);
    afterClaim();
  }
  return indices;
}
mock('@upstash/redis', { Redis: { fromEnv: () => ({
  smembers: async () => { reads++; return [...devices.keys()]; },
  mget: async (...keys: string[]) => keys.map(k => devices.get(k.slice('push:tokens:'.length))),
  eval: async (s: string, k: string[], a: number[]) => select(s, k, a, true),
  evalRo: async (s: string, k: string[], a: number[]) => select(s, k, a, false),
  del: async (...keys: string[]) => keys.forEach(k => marked.delete(k)),
  multi: () => {
    const result: number[] = [];
    return {
      hincrby: (_k: string, _f: string, n: number) => { writes++; result.push(n); },
      expire: (_k: string, ttl: number) => assert.equal(ttl, 60 * 86400),
      exec: async () => result,
    };
  },
}) } });
mock('../src/services/redisClient', {
  getAuthoritativeCache: async (k: string) => { assert.equal(k, 'night-push:on'); return { ok: true, value: switchValue }; },
  setInCache: async (k: string, summary: Record<string, number>) => { snapshots[k] = summary; return true; },
});
mock('../src/lib/push/sendSignal', { sendSignalPushes: async (items: SignalPushItem[]) => {
  sends++;
  if (transportFails) throw Error('simulated');
  for (const item of items) {
    assert.equal(item.data.src, 'push_night');
    assert.equal(item.data.type, 'night');
    const ko = item.data.locale === 'ko';
    assert.equal(item.title, ko ? '미국 주식 야간 세션 가격' : '米国株の夜間セッション価格');
    assert.equal(item.body, ko ? '지금(한국 낮) 거래 중인 나스닥 야간 가격을 종목 화면 NIGHT 칸에서 확인하세요.' :
      '日本の昼間に取引中のナスダック夜間価格を、銘柄画面のNIGHT欄で確認できます。');
    delivered.push(item.token);
  }
  return new Map(items.map(item => [item.id, 'ok']));
} });
const originalLoad = (Module as any)._load;
(Module as any)._load = function(name: string, ...args: unknown[]) {
  return name === 'server-only' ? {} : originalLoad.call(this, name, ...args);
};
const { GET } = require('../src/app/api/cron/night-feature-push/route');
(Module as any)._load = originalLoad;
globalThis.fetch = async () => { throw Error('unexpected network'); };
const auth = randomUUID();
const call = (params: string, authorized = true) => GET(new Request('https://local.invalid/api/cron/night-feature-push?' + params,
  { headers: authorized ? { authorization: 'Bearer ' + auth } : {} }));
const json = async (params: string) => (await call(params)).json();

async function main() {
  Object.assign(process.env, { NODE_ENV: 'production', CRON_SECRET: auth });
  assert.equal((await call('dry=1', false)).status, 401);
  assert.equal((await call('locale=en')).status, 400);
  assert.equal((await call('dry=1&locale=fr')).status, 400);
  assert.equal((await call('')).status, 400);
  assert.equal((await json('locale=ko')).reason, 'switch-off');
  assert.equal(reads, 0);
  assert.deepEqual(await json('dry=1'), { targets: 5, byLocale: { ko: 3, ja: 2 } });
  switchValue = '1';
  for (const time of ['2026-12-09T09:00:00Z', '2026-12-10T01:59:59Z', '2026-07-08T08:00:00Z', '2026-12-12T03:00:00Z']) {
    now = Date.parse(time);
    assert.equal((await json('locale=ja')).reason, 'outside-night');
  }
  assert.equal(reads, 1);
  now = Date.parse('2026-12-07T02:00:00Z'); // 일요일 ET 21:00
  const weekly = 'push:sent:weekly:2026-12-07:ko';
  marked.set(weekly, now);
  assert.deepEqual(await json('dry=1&locale=ko'), { targets: 0, byLocale: { ko: 0 } });
  assert.equal((await json('locale=ko')).sent, 0);
  marked.delete(weekly);
  assert.equal(writes, 0);
  assert.equal(sends, 0);

  now = Date.parse('2026-12-09T05:32:00Z');
  await Promise.all([call('locale=ko'), call('locale=ko')]);
  assert.deepEqual(delivered.sort(), ['android:pro', 'free', 'yesterday']);
  assert.equal(snapshots['push:stats:night:2026-12-09:ko'].targets, 3);
  assert.equal((await json('locale=ko')).reason, 'no-targets');
  now = Date.parse('2026-12-10T02:00:00Z'); // ET 21:00 포함
  assert.equal((await json('locale=ja')).sent, 2);
  assert.deepEqual(delivered.slice(-2), ['trial', 'expired']);
  assert.equal(snapshots['push:stats:night:2026-12-09:ja'].iosSent, 2);
  devices.set('unknown', { locale: 'ja' });
  transportFails = true;
  assert.equal((await call('locale=ja')).status, 503);
  assert.equal((await json('locale=ja')).reason, 'no-targets');
  transportFails = false;

  devices.set('late', { locale: 'ja' });
  afterClaim = () => { now = Date.parse('2026-12-10T09:00:00Z'); };
  assert.equal((await json('locale=ja')).unattempted, 1);
  assert.ok(!marked.has(nightMark('late')));
  afterClaim = () => {};
  now = Date.parse('2027-07-07T01:00:00Z'); // 서머타임 ET 21:00
  assert.equal((await json('locale=ja')).sent, 2);
  assert.deepEqual(delivered.slice(-2).sort(), ['fifth-day', 'late']); // the d5 day has long since passed
  assert.equal(nightPushPath('ja', ['BRK.B', 'AAPL']), '/ja/app-view/cmd?t=BRK.B');
  assert.equal(nightPushPath('ko', []), '/ko/app-view/cmd?t=NVDA');
  assert.ok(isFunnelSrc('push_night'));
  const layout = fs.readFileSync('src/app/[locale]/app-view/layout.tsx', 'utf8');
  assert.match(layout, /type === 'night' \? nightPushPath\(loc, getWatchlistStore\(\).tickers\(\)\)/);
  assert.match(layout, /type === 'night'\) trackFunnel\('push_open', \{ src: 'push_night' \}\)/);
  console.log('nightFeaturePush PASS');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
