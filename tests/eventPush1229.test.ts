import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import { shares, FIXED } from '../src/lib/seo/antLockup';
import { EVENTS, eventMark, eventOn } from '../src/lib/push/eventPush';
import { marketEventTap } from '../src/lib/app/reportLink';
import { isFunnelSrc } from '../src/lib/app/funnelSchema';
import { isNonTradingDay } from '../src/lib/marketCalendar';
import { ANN_KEYS } from '../src/lib/push/announce';
import { devKey } from '../src/lib/signals/plan';
import type { SignalPushItem } from '../src/lib/push/sendSignal';

assert.equal(new Set(EVENTS.map(e => e.id)).size, EVENTS.length);
assert.equal(new Set(EVENTS.map(e => e.day)).size, EVENTS.length);
const crons = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).crons.filter((c: any) => c.path.includes('/event-push'));
for (const e of EVENTS) {
  assert.ok(!isNonTradingDay(e.day));
  for (const l of ['ko', 'en', 'ja'] as const) {
    const { title, body } = e.copy[l];
    assert.ok(title.length <= (l === 'en' ? 48 : 28) && body.length <= (l === 'en' ? 110 : 60), `${l} ${title.length}/${body.length}`);
    assert.ok(crons.some((c: any) => c.path.endsWith('locale=' + l) && c.schedule.endsWith(` ${+e.day.slice(8)} ${+e.day.slice(5, 7)} *`)));
  }
}
const lock = FIXED.find(s => s.date === '2027-01-05')!, ant = eventOn('2027-01-05')!;
assert.ok(ant.copy.ko.title.includes(shares(lock.max, 'ko')) && ant.copy.en.title.includes(shares(lock.max, 'en')) && ant.copy.ja.body.includes(shares(lock.max, 'ja')));
assert.equal(marketEventTap({ type: 'market_event', t: 'ANT' }, 'ja'), '/ja/app-view/cmd?t=ANT');
assert.equal(marketEventTap({ type: 'market_event', t: '//evil' }, 'ko'), null);
assert.equal(marketEventTap({ type: 'year_recap', t: 'ANT' }, 'ko'), null);
assert.ok(isFunnelSrc('push_event') && require('../scripts/mkt-funnel.js').SRCS.includes('push_event'));
const layout = fs.readFileSync('src/app/[locale]/app-view/layout.tsx', 'utf8');
assert.match(layout, /if \(marketEvent\) trackFunnel\('push_open', \{ src: 'push_event' \}\)/);
assert.match(layout, /\|\| marketEvent\n/);

const mock = (name: string, exports: unknown) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
};
let now = Date.parse('2027-01-05T12:45:00Z');
Date.now = () => now;
const devices = new Map<string, object>([
  ['a1', { locale: 'en', watchlist: { t: ['AAPL', 'NVDA'] } }], ['fcm:x', { platform: 'android', locale: 'en' }],
  ['k1', { locale: 'ko', watchlist: { t: ['AAPL'] } }], ['off', { locale: 'en', preferences: { enabled: false } }],
  ['muted', { locale: 'en', preferences: { morning: false } }], ['wim', { locale: 'en', app: 'wim' }], ['today', { locale: 'en' }],
]);
const marked = new Map<string, number>([[ANN_KEYS.dev(devKey('today')), Date.parse('2027-01-05T10:00:00Z')]]);
let on: unknown = null; let sent: SignalPushItem[] = []; let fail = false;
mock('@upstash/redis', { Redis: { fromEnv: () => ({
  smembers: async () => [...devices.keys()],
  mget: async (...keys: string[]) => keys.map(k => devices.get(k.slice('push:tokens:'.length))),
  eval: async (_s: string, keys: string[], [midnight, weekly, ...ttls]: number[]) => {
    const out: number[] = []; const stride = ttls.length + 1;
    for (let i = weekly; i < keys.length; i += stride) {
      assert.match(keys[i], /^push:sent:event:antlock0105:/);
      if (marked.has(keys[i]) || keys.slice(i + 1, i + stride).some(k => (marked.get(k) ?? -1) >= midnight)) continue;
      marked.set(keys[i], now); out.push((i - weekly) / stride + 1);
    }
    return out;
  },
  multi: () => { const r: number[] = []; return { hincrby: (_k: string, _f: string, n: number) => { r.push(n); }, expire() {}, exec: async () => r }; },
}) } });
mock('../src/services/redisClient', {
  getAuthoritativeCache: async (k: string) => { assert.equal(k, 'event-push:on'); return { ok: true, value: on }; },
  setInCache: async () => true,
});
mock('../src/lib/push/sendSignal', { sendSignalPushes: async (items: SignalPushItem[]) => {
  if (fail) throw Error('simulated');
  sent.push(...items); return new Map(items.map(i => [i.id, 'ok']));
} });
const load = (Module as any)._load;
(Module as any)._load = function (name: string, ...rest: unknown[]) { return name === 'server-only' ? {} : load.call(this, name, ...rest); };
const { GET } = require('../src/app/api/cron/event-push/route');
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
  for (const t of ['2027-01-04T12:45:00Z', '2027-01-06T12:45:00Z', '2028-01-05T12:45:00Z']) {
    now = Date.parse(t); assert.equal((await json('locale=en')).reason, 'outside-day');
  }
  now = Date.parse('2026-12-29T03:00:00Z');
  const dry = await json('dry=1');
  assert.deepEqual([dry.id, dry.targets, dry.count], ['antlock0105', 4, { en: 3, ko: 1 }]); assert.equal(marked.size, 1); assert.equal(sent.length, 0);
  now = Date.parse('2027-01-05T12:45:00Z');
  const r = await json('locale=en');
  assert.deepEqual([r.targets, r.sent, r.fail, r.unattempted, r.iosSent, r.androidSent], [2, 2, 0, 0, 1, 1]);
  assert.deepEqual(sent.map(x => [x.token, x.title, x.data.type, x.data.t, x.data.src]), ['a1', 'fcm:x'].map(k => [k, ant.copy.en.title, 'market_event', 'ANT', 'push_event']));
  assert.equal((await json('locale=en')).reason, 'no-targets'); assert.equal(sent.length, 2);
  fail = true; assert.equal((await json('locale=ko')).fail, 1); fail = false;
  assert.equal((await json('locale=ko')).reason, 'no-targets');
  assert.ok(marked.has(eventMark('antlock0105')('k1')));
  console.log('eventPush PASS');
})().catch(e => { console.error(e); process.exit(1); });
