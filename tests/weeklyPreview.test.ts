import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import { runInNewContext } from 'node:vm';
import { devKey } from '../src/lib/signals/plan';
import { ANN_KEYS } from '../src/lib/push/announce';
import { nextPreviewWeek, topWeeklyStocks, weeklyAheadKey, weeklyPayload, weeklyStockSentKey } from '../src/lib/push/weeklyPreview';

const now = Date.parse('2026-12-06T11:07:00Z');
Date.now = () => now;
const week = nextPreviewWeek(now);
const stocks = [{ ticker: 'A', marketCap: 2, pct: 1 }, { ticker: 'B', marketCap: 1, pct: 2 }];
assert.deepEqual(week, { today: '2026-12-06', start: '2026-12-07', end: '2026-12-11' });
assert.deepEqual(nextPreviewWeek(Date.parse('2027-01-04T03:00Z')), { today: '2027-01-03', start: '2027-01-04', end: '2027-01-08' });
assert.equal(nextPreviewWeek(Date.parse('2026-12-28T12:00Z')).start, '2027-01-04');
assert.deepEqual(topWeeklyStocks([
  { ticker: 'MISSING', marketCap: 0, pct: 30 }, ...stocks, stocks[0],
  { ticker: 'BAD', marketCap: 10, pct: NaN }, { ticker: 'C', marketCap: 3, pct: 5 },
]).map(s => s.ticker), ['C', 'A', 'B']);
assert.deepEqual(topWeeklyStocks([...stocks, { ticker: 'C', pct: 3, marketCap: null }, { ticker: 'D', pct: 4, marketCap: null }]).map(s => s.ticker), ['A', 'B', 'C']);
assert.match(weeklyPayload('ko', week, stocks)!.body, /12\/10\(목\) 새벽 4시/);
assert.match(weeklyPayload('en', week, stocks)!.body, /12\/9 \(Wed\) at 2 p.m. ET/);
assert.match(weeklyPayload('ja', nextPreviewWeek(Date.parse('2027-06-06T12:00Z')), stocks)!.body, /6\/10\(木\)午前3時/);
for (const day of ['2026-12-13', '2027-10-24']) {
  assert.doesNotMatch(weeklyPayload('en', nextPreviewWeek(Date.parse(day + 'T12:00Z')), stocks)!.body, /FOMC|\n/);
}
assert.match(weeklyPayload('en', nextPreviewWeek(Date.parse('2027-11-14T12:00Z')), stocks)!.body, /FOMC/);
// 12/30: FOMC 없는 주의 고용·물가 발표 + 변동폭 큰 순서 — 서머타임 주는 한 시간 이르다
{
  const at = (d: string) => nextPreviewWeek(Date.parse(d + 'T12:00Z'));
  assert.match(weeklyPayload('ko', at('2027-01-03'), stocks, '2027-01-21')!.body, /^1\/8\(금\) 22:30 미국 고용보고서 발표\. \n/);
  assert.match(weeklyPayload('en', at('2027-01-03'), stocks)!.body, /US jobs report: 1\/8 \(Fri\) at 8:30 a\.m\. ET/);
  assert.match(weeklyPayload('ja', at('2027-01-10'), stocks)!.body, /1\/13\(水\) 22:30に米CPI発表/);
  assert.match(weeklyPayload('ko', at('2027-07-11'), stocks)!.body, /7\/14\(수\) 21:30 미국 소비자물가 발표/);
  assert.doesNotMatch(weeklyPayload('en', at('2027-12-05'), stocks)!.body, /jobs/);
  assert.match(weeklyPayload('en', at('2027-01-03'), stocks)!.title, /B ±2.*A ±1/);
}

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
const cache = new Map<string, any>();
const reads: string[] = [];
let flag: unknown = null;
let switchFails = false;
let statsFailure: 'hash' | 'snapshot-false' | 'snapshot-throw' | null = null;
let markFailures = 0;
let markAttempts = 0;
let releaseFails = false;
mock('../src/services/redisClient', {
  getAuthoritativeCache: async (key: string) => {
    assert.equal(key, 'weekly-push:on');
    if (switchFails) throw Error();
    return { ok: true, value: flag };
  },
  getFromCache: async (key: string) => { reads.push(key); return cache.get(key) ?? null; },
  setInCache: async (key: string, value: unknown, ttl: number) => {
    assert.match(key, /^push:stats:weekly:/);
    assert.equal(ttl, 60 * 86400);
    if (statsFailure === 'snapshot-false') return false;
    if (statsFailure === 'snapshot-throw') throw Error();
    cache.set(key, value);
    return true;
  },
  mgetFromCache: async (keys: string[]) => { reads.push(...keys); return keys.map(k => cache.get(k) ?? null); },
});
let network = 0;
globalThis.fetch = async () => { network++; throw Error('unexpected network'); };
const devices = new Map([
  ['ios-a', { locale: 'ko', tier: 'free' }], ['android:b', { locale: 'ko', platform: 'android', tier: 'pro' }],
  ['ios-c', { locale: 'ja' }], ['ios-d', { locale: 'en' }],
  ['ios-e', { locale: 'ko', preferences: { enabled: false } }], ['ios-f', { locale: 'ko', preferences: { morning: false } }],
]);
let plans = 0;
const claims = new Set<string>();
const locks = new Map<string, string>();
const counts = new Map<string, number>();
const history = new Set<string>();
const aheadReads: string[] = [];
const aheadWrites: string[] = [];
const promoMarks = new Map<string, string>();
const alertKeys = new Set<string>();
const messages: string[] = [];
let enableAlerts = false;
let snsFails = false;
mock('../src/lib/ai/creditAlert', {
  alertsEnabled: () => enableAlerts,
  snsOpsAlert: async (subject: string, message: string) => {
    messages.push(subject + '\n' + message);
    return !snsFails;
  },
});
let historyFails = false;
const redis = {
  pipeline: () => {
    const keys: string[] = [];
    return {
      set: (k: string, value: string, opts: { ex: number }) => {
        if (k.startsWith('push:weekly:ahead:')) {
          assert.equal(value, week.start);
          assert.equal(opts.ex, 40 * 86400);
          aheadWrites.push(k);
          return;
        }
        assert.equal(value, '1');
        assert.equal(opts.ex, 14 * 86400);
        keys.push(k);
      },
      exec: async () => {
        if (historyFails) throw Error();
        for (const k of keys) history.add(k);
      },
    };
  },
  smembers: async (key: string) => { assert.equal(key, 'push:token_list'); plans++; return [...devices.keys()]; },
  mget: async (...keys: string[]) => {
    aheadReads.push(...keys.filter(k => k.startsWith('push:weekly:ahead:')));
    return keys.map(k => k.startsWith('push:tokens:')
      ? devices.get(k.slice('push:tokens:'.length)) : promoMarks.get(k));
  },
  eval: async (script: string, keys: string[], [owner]: string[]) => {
    if (keys.length === 2) {
      assert.match(script, /'NX', 'EX', 900/);
      if (claims.has(keys[0])) return 'already-sent';
      if (locks.has(keys[1])) return 'in-progress';
      locks.set(keys[1], owner);
      return 'acquired';
    }
    assert.equal(locks.get(keys[0]), owner);
    if (releaseFails) throw Error();
    locks.delete(keys[0]);
    return 1;
  },
  del: async (k: string) => Number(alertKeys.delete(k)),
  set: async (k: string, value: string, opts: { ex: number; nx?: boolean }) => {
    assert.ok(opts.ex >= 7 * 86400);
    if (k.startsWith('push:alert:weekly-skip:')) {
      assert.equal(opts.nx, true);
      if (alertKeys.has(k)) return null;
      alertKeys.add(k);
      return 'OK';
    }
    assert.ok(deliveries.length > 0);
    markAttempts++;
    if (markAttempts <= markFailures) {
      if (markAttempts % 2) throw Error();
      return null;
    }
    claims.add(k); return 'OK';
  },
  multi: () => {
    const totals: number[] = [];
    return {
      hincrby(k: string, field: string, n: number) {
        assert.equal(k, 'push:stats:weekly:2026-12-06');
        const v = (counts.get(field) || 0) + n;
        counts.set(field, v); totals.push(v);
      },
      expire(k: string, ttl: number) { assert.equal(ttl, 60 * 86400); },
      exec: async () => {
        if (statsFailure === 'hash') throw Error();
        return totals;
      },
    };
  },
};
mock('@upstash/redis', { Redis: { fromEnv: () => redis } });
const load = (Module as any)._load;
(Module as any)._load = function(name: string, ...args: unknown[]) {
  if (name === 'server-only') return {};
  return load.call(this, name, ...args);
};
const deliveries: string[] = [];
let failAll = false;
let customOutcomes: Map<string, string> | undefined;
let throwBatch = 0;
let active = 0;
const batches: number[] = [];
let expectedWeekQuery = '';
let afterBatch = () => {};
mock('../src/lib/push/sendSignal', { sendSignalPushes: async (items: any[]) => {
  assert.equal(active, 0);
  active += items.length;
  batches.push(items.length);
  await new Promise(resolve => setImmediate(resolve));
  active -= items.length;
  if (batches.length === throwBatch) throw Error();
  afterBatch();
  for (const it of items) {
    const lead = /: ?([A-Z][A-Z0-9.-]*) ±/.exec(it.title.replace('：', ': '))![1]; // 제목 맨 앞 종목이 경로에도 그대로
    assert.equal(it.data.path, `/${it.data.locale}/app-view/earnings${expectedWeekQuery ? `${expectedWeekQuery}&` : '?'}f=${lead}`);
    assert.equal(it.data.src, 'push_weekly');
    assert.equal(it.data.type, 'weekly');
    deliveries.push(it.token);
  }
  return customOutcomes ?? new Map(items.map(it => [it.id, !failAll && it.platform === 'ios' ? 'ok' : 'fail']));
} });
mock('../src/services/eodSnapshot', { readEodCloses: async () => ({
  date: '2026-10-30', rows: new Map([['SHOP', { c: 200 }]]),
}) });
const { GET } = require('../src/app/api/cron/weekly-preview-push/route');
(Module as any)._load = load;

const calendarKey = 'market:earnings-calendar:v4';
const packKey = 'earnings:implied:v1';
function aheadCalendar(confirmed = true) {
  const scheduled = [
    ['2026-12-15', 'AAA', 'BBB', 'CCC', 'DDD'],
    ['2026-12-22', 'EEE', 'FFF'],
    ['2027-01-05', 'GGG', 'HHH'],
    ['2027-01-12', 'III', 'JJJ'],
  ].flatMap(([date, ...names]) => names.map(ticker => ({ ticker, date, hour: 'amc', dateStatus: confirmed ? 'confirmed' : 'est' })));
  const rows = [
    ...scheduled,
    { ticker: 'EST', date: '2026-12-22', hour: 'bmo', etTime: '07:00', dateStatus: 'est' },
    { ticker: 'UNK', date: '2026-12-22', hour: 'bmo' },
  ];
  cache.set(calendarKey, { ok: true, rows });
  cache.set(packKey, { v: 1, at: now, cells: Object.fromEntries(rows.map(({ ticker, date }) =>
    [ticker + '|' + date, { p: 3, f: '2027-01-15', e: '2027-01-15' }])) });
  return scheduled.map(r => weeklyAheadKey(r.ticker, r.date));
}
const day = '2026-12-09';
const rows = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'].map(ticker => ({
  ticker, date: day, hour: 'amc', ...(ticker === 'ONE' && { dateStatus: 'est' }),
}));
const cal = { ok: true, rows: [...rows, { ticker: 'LATER', date: '2026-12-14', hour: 'amc' }] };
const pack = { v: 1, cells: Object.fromEntries(['ONE', 'THREE', 'FOUR', 'FIVE', 'LATER'].map(t => [
  `${t}|${t === 'LATER' ? '2026-12-14' : day}`, { p: 1.2, f: '2026-12-18', e: '2026-12-18', b: 'eod', s: '2026-12-04' },
])) };
cache.set(calendarKey + ':last-good', cal);
cache.set(packKey, pack);
for (const [i, t] of ['TWO', 'ONE', 'THREE', 'FOUR', 'FIVE', 'LATER'].entries()) {
  cache.set('swr:fundamentals:v4:' + t, { data: { marketCap: 100 - i } });
}
cache.set('swr:fundamentals:v4:LATER', { data: { marketCap: 1000 } });
cache.delete('swr:fundamentals:v4:THREE');
cache.set('cache:command:unified:v5:THREE', { fundamentals: { marketCap: 98 } });

const auth = randomUUID();
const call = (query: string, header = true) => GET(new Request('https://local.invalid/api/cron/weekly-preview-push?' + query,
  { headers: header ? { authorization: 'Bearer ' + auth } : {} }));

async function checkReports(statsKey: string) {
  for (const script of ['mkt-funnel', 'mkt-push']) {
    const lines: string[] = [];
    const taps = new Set<string>();
    const code = fs.readFileSync('scripts/' + script + '.js', 'utf8');
    await runInNewContext(code + '\nproxyKey = () => ""; main()', {
      module: { exports: {} }, __dirname: 'scripts', AbortSignal,
      Date: class extends Date { static now() { return now; } },
      process: { argv: ['node', script, '1', '--json'] },
      require: (name: string) => name === 'path' ? require('node:path') : { readFileSync: () => '' },
      console: { log: (line: string) => lines.push(line) },
      fetch: async (url: string) => {
        const keys = new URL(url).searchParams.get('keys')!.split(',');
        return { ok: true, json: () => ({ results: keys.map(k => {
          if (k.startsWith(statsKey)) return cache.get(k);
          if (/^fx:(open|onestock_gate):hard_gate_onestock:ios:/.test(k)) return 1;
          if (k.startsWith('fx:push_open:push_night:')) return k.split(':')[3] === 'android' ? 3 : 0;
          if (!k.startsWith('fx:push_open:push_weekly:')) return null;
          const platform = k.split(':')[3];
          taps.add(platform); return platform === 'ios' ? 7 : 1;
        }) }) };
      },
    });
    assert.deepEqual([...taps].sort(), ['android', 'ios', 'web']);
    if (script === 'mkt-funnel') {
      const report = lines.join('\n');
      assert.match(report, /주간 미리보기 푸시 탭 .*ios 7/);
      assert.match(report, /야간 기능 푸시 탭 +ios 0 · android 3 · web 0/);
      const [before, after] = report.split('── 종목 1개 무료 (횟수) ──');
      const [sample, rest] = after.split('── 기존 사용자 관문');
      assert.doesNotMatch(before + rest, /종목 1개 무료 관문/);
      assert.match(before, /^합계 +1 /m);
      assert.match(sample, /ios  카드 노출 0 .*관문 열림 1/);
      assert.match(sample, /종목 1개 무료 관문 +ios +1 /);
      const newInstall = before.split('── 신규 설치 관문 (횟수')[1].split('android')[0];
      assert.match(newInstall, /열림 0 · 버튼/);
      assert.match(newInstall, /열림 1\/2\/3\/4\+\/미상 0\/0\/0\/0\/0/);
    } else {
      const row = JSON.parse(lines[0]).rows[week.today].weekly;
      assert.equal(row.taps.ios, 7); assert.equal(row.stats.sent, 47); assert.equal(row.stats.fail, 2);
    }
  }
}

async function checkSkipAlerts() {
  const sentBefore = deliveries.length;
  assert.equal(alertKeys.size + messages.length, 0);
  enableAlerts = true;
  cache.set(calendarKey, cal);
  cache.set(packKey, pack);
  devices.clear();
  promoMarks.clear();
  const mark = (id: string) => promoMarks.set(ANN_KEYS.dev(devKey(id)), 'earn');
  devices.set('ios-a', { locale: 'ko' });
  devices.set('android:b', { locale: 'ko', platform: 'android' });
  devices.set('ios-c', { locale: 'en' });
  devices.set('ios-d', { locale: 'en' });
  devices.set('ios-off', { locale: 'ko', preferences: { morning: false } });
  mark('ios-a'); mark('ios-c');
  const half = await (await call('dry=1')).json();
  assert.equal(half.alert, 'ok'); // 전체·ko·en 정확히 절반, ja 대상 없음
  assert.deepEqual(half.skipSummary.map((r: any) => [r.targets, r.skipped]), [[4, 2], [2, 1], [2, 1], [0, 0]]);
  assert.equal(alertKeys.size + messages.length, 0);

  promoMarks.clear();
  mark('ios-a'); mark('android:b');
  assert.equal((await (await call('locale=ko')).json()).reason, 'no-targets');
  assert.equal(alertKeys.size + messages.length, 0); // 실발송은 전원 제외여도 경보 없음
  Date.now = () => now - 86400_000; // 토요일, 다음 날 실발송과 같은 주
  const checks = await Promise.all([call('dry=1'), call('dry=1&locale=ko')]);
  const results = await Promise.all(checks.map(r => r.json()));
  assert.deepEqual(results.map(r => r.alert).sort(), ['duplicate', 'sent']);
  assert.deepEqual([...alertKeys], ['push:alert:weekly-skip:2026-12-07']);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /2026-12-07.*50% 초과/);
  assert.match(messages[0], /전체 대상 4 · 건너뜀 2/);
  assert.match(messages[0], /ko 대상 2 · 건너뜀 2 · 사유 earn-7d 2/);
  assert.match(messages[0], /en 대상 2 · 건너뜀 0/);
  assert.match(messages[0], /ja 대상 0 · 건너뜀 0/);
  for (const id of devices.keys()) assert.ok(!messages[0].includes(id) && !messages[0].includes(devKey(id)));
  Date.now = () => now;
  assert.equal((await (await call('dry=1')).json()).alert, 'duplicate');
  assert.equal(messages.length, 1);

  // 다음 주에는 새 경보. 종목 부족과 7일 제한이 겹쳐도 기기당 한 번만 센다.
  Date.now = () => now + 6 * 86400_000;
  cache.set(calendarKey, { ok: true, rows: [] });
  cache.delete(calendarKey + ':last-good');
  promoMarks.clear();
  mark('ios-c');
  snsFails = true;
  const log = console.error;
  try {
    console.error = () => {};
    const failed = await call('dry=1');
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).alert, 'failed');
  } finally { console.error = log; }
  assert.equal(alertKeys.size, 1);
  snsFails = false;
  assert.equal((await (await call('dry=1')).json()).alert, 'sent');
  assert.ok(alertKeys.has('push:alert:weekly-skip:2026-12-14'));
  assert.match(messages.at(-1)!, /전체 대상 4 · 건너뜀 4 · 사유 insufficient-stocks 3, earn-7d 1/);
  assert.equal(deliveries.length, sentBefore);
  assert.equal(network, 0);
}

async function main() {
  Object.assign(process.env, { NODE_ENV: 'production' });
  delete process.env.CRON_SECRET;
  assert.equal((await call('dry=1')).status, 401);
  process.env.CRON_SECRET = auth;
  assert.equal((await call('dry=1', false)).status, 401);
  assert.equal((await call('locale=bad')).status, 400);
  assert.equal((await call('')).status, 400);
  assert.equal((await (await call('locale=ko')).json()).reason, 'switch-off');
  switchFails = true;
  assert.equal((await (await call('locale=ko')).json()).sent, 0);
  assert.equal(plans, 0);
  assert.equal(reads.length, 0);

  const dry = await (await call('dry=1&secret=' + auth, false)).json();
  assert.equal(dry.on, false);
  for (const [loc, n] of Object.entries({ ko: 2, en: 1, ja: 1 })) {
    const { targets, payload, reason } = dry.previews[loc];
    assert.equal(reason, null); assert.equal(targets, n);
    assert.equal(payload.path, `/${loc}/app-view/earnings?f=ONE`);
    assert.match(payload.title, /ONE ±1.2% · THREE ±1.2% · FOUR ±1.2%/);
    assert.doesNotMatch(payload.title, /TWO|FIVE|LATER/);
  }
  assert.deepEqual(Object.keys((await (await call('dry=1&locale=ko')).json()).previews), ['ko']);
  assert.ok(reads.includes(calendarKey + ':last-good'));
  assert.equal(claims.size + counts.size + deliveries.length, 0);

  // 주간 원천의 발표 완료 행은 카드 순위를 매기기 전에 제외한다. 푸시는 기존 순위를 쓴다.
  const { readWeeklyStocks } = require('../src/services/weeklyPreviewStocks');
  // 원래 주는 확정 제한을 켜고 다시 읽어도 예정·표식 없는 행 모두 유지한다.
  const original = await readWeeklyStocks(week, now, true, {
    through: '2027-01-08', clock: Date.now, min: 2, confirmedOnly: true,
  });
  assert.deepEqual(original.map((s: { ticker: string }) => s.ticker), ['ONE', 'THREE', 'FOUR']);
  for (const actual of [{ epsActual:0 }, { revenueActual:0 }]) {
    cache.set(calendarKey, { ...cal, rows: cal.rows.map(row => row.ticker === 'ONE'
      ? { ...row, ...actual } : { ...row, confirmedEtTime:'16:15' }) });
    const pending = await readWeeklyStocks(week, now, true);
    assert.deepEqual(pending.map((stock: { ticker:string }) => stock.ticker), ['THREE','FOUR','FIVE']);
    assert.equal(pending[0].etTime, '16:15');
    assert.equal((await readWeeklyStocks(week, now))[0].ticker, 'ONE');
  }
  cache.delete(calendarKey);

  // 만료된 묶음, 저장된 종목별 관측만으로 순위·세 언어 출력. 시총 미상 동률은 티커순.
  const observation = (pct: number, expiry: string, session: string) => ({
    first: expiry, im: { def: 'atm-straddle-mid/1', pct, expiry, basis: 'eod', chainDate: session },
  });
  // 같은 첫 만기만 허용한다. pack·관측 충돌, 두 표식 모두 미상, 관측 만기 누락은 제외.
  const probeKey = (ticker: string) => `earnings:event-probe:v3:${ticker}:${day}:next`;
  const empty = { p: null, e: null, f: '2026-12-11' };
  cache.set(packKey, { v: 1, cells: { ['ONE|' + day]: empty, ['TWO|' + day]: empty } });
  cache.set(probeKey('ONE'), observation(9.9, '2026-12-18', '2026-12-04'));
  cache.set(probeKey('TWO'), { ...observation(2.1, '2026-12-11', '2026-12-04'), first: null });
  cache.set(probeKey('THREE'), { ...observation(3, '2026-12-11', '2026-12-04'), first: null });
  cache.set(probeKey('FOUR'), observation(4, '2026-12-11', '2026-12-04'));
  cache.set(probeKey('FIVE'), { first: '2026-12-11', im: { ...observation(5, '', '2026-12-04').im, expiry: null } });
  const matched = (await (await call('dry=1')).json()).stocks;
  assert.deepEqual(matched.map((s: any) => [s.ticker, s.pct, s.expiry, s.sourceKey]), [
    ['TWO', 2.1, '2026-12-11', probeKey('TWO')], ['FOUR', 4, '2026-12-11', probeKey('FOUR')],
  ]);
  for (const row of rows) cache.delete(probeKey(row.ticker));

  // 3차 관문: 통합 사본은 다른 필드 갱신에도 시각이 바뀐다 → 직접 시총이 있으면 직접 값, 없을 때만 통합 사본.
  const capOne = cache.get('swr:fundamentals:v4:ONE');
  cache.set(packKey, pack);
  cache.set('swr:fundamentals:v4:ONE', { timestamp: 30, data: { marketCap: 600, _sourceFetchedAt: 10 } });
  cache.set('cache:command:unified:v5:ONE', { timestamp: 99, fundamentals: { marketCap: 5, _sourceFetchedAt: 90 } });
  const direct = (await (await call('dry=1')).json()).stocks[0];
  assert.deepEqual([direct.ticker, direct.marketCap, direct.marketCapSourceKey], ['ONE', 600, 'swr:fundamentals:v4:ONE']);
  cache.delete('swr:fundamentals:v4:ONE');
  cache.set('cache:command:unified:v5:ONE', { timestamp: 25, fundamentals: { marketCap: 500, _sourceFetchedAt: 20 } });
  const viaUnified = (await (await call('dry=1')).json()).stocks[0];
  assert.deepEqual([viaUnified.ticker, viaUnified.marketCap, viaUnified.marketCapSourceKey], ['ONE', 500, 'cache:command:unified:v5:ONE']);
  cache.set('swr:fundamentals:v4:ONE', capOne);
  cache.delete('cache:command:unified:v5:ONE');

  cache.delete(packKey);
  for (const t of ['ONE', 'FOUR', 'FIVE']) {
    cache.set(`earnings:event-probe:v3:${t}:${day}:next`, observation(4.2, '2026-12-11', '2026-12-04'));
  }
  const capFive = cache.get('swr:fundamentals:v4:FIVE');
  cache.delete('swr:fundamentals:v4:FIVE');
  const fallback = (await (await call('dry=1')).json()).previews;
  for (const loc of ['ko', 'ja', 'en']) assert.match(fallback[loc].payload.title, /ONE ±4.2% · FOUR ±4.2% · FIVE ±4.2%/);
  for (const t of ['ONE', 'FOUR', 'FIVE']) cache.delete(`earnings:event-probe:v3:${t}:${day}:next`);
  cache.set('swr:fundamentals:v4:FIVE', capFive);

  // 11/1 공통 캘린더 밖의 SHOP 장전 행과 same 관측값. 오래된 관측·첫 만기 불일치는 제외.
  Date.now = () => Date.parse('2026-11-01T12:00Z');
  const common = { ...cal, rows: [{ ticker: 'OTHER', date: '2026-11-04', hour: 'amc' }] };
  cache.set(calendarKey, common);
  cache.set('earnings:event-probe:v3:SHOP:2026-11-03:same', observation(7.8, '2026-11-06', '2026-10-30'));
  cache.set('earnings:event-probe:v3:MET:2026-11-04:next', observation(9, '2026-11-06', '2026-10-22'));
  cache.set('earnings:event-probe:v3:APO:2026-11-03:same', { ...observation(8, '2026-11-20', '2026-10-30'), first: '2026-11-06' });
  cache.set('earnings:event-probe:v3:OTHER:2026-11-04:next', observation(2, '2026-11-06', '2026-10-30'));
  cache.set('swr:fundamentals:v4:OTHER', { data: { marketCap: 1 } });
  const extra = (await (await call('dry=1&locale=en')).json()).previews.en;
  assert.match(extra.payload.title, /SHOP ±7.8% · OTHER ±2.0%$/);
  // 동일한 앱 함수를 실제로 호출한다. 저장값 7.8과 종가가 달라지면 3.9를 새로 산출한다.
  cache.delete('earnings:event-probe:v3:SHOP:2026-11-03:same');
  const expiry = '2026-11-06';
  cache.set('structure:v3:SHOP', { timestamp: Date.now(), data: {
    options_status: 'OK', expiration: expiry, availableExpirations: [expiry], underlyingPrice: 100,
    impliedMove: { ...observation(7.8, expiry, '2026-10-30').im, spot: 100, strike: 100,
      session: '2026-10-30', straddle: 7.8, callPrice: 3.9, putPrice: 3.9 },
  } });
  const { attachCalendarOnlyImplied } = require('../src/services/earningsCalendarOnlyService');
  const calendarOnly = await attachCalendarOnlyImplied([{ ticker: 'SHOP', date: '2026-11-03', hour: 'bmo' }]);
  assert.equal(calendarOnly.rows[0].implied?.pct, 3.9);
  reads.length = 0;
  const structureOnly = await (await call('dry=1&locale=en')).json();
  assert.equal(structureOnly.previews.en.reason, 'insufficient-stocks');
  assert.ok(!reads.some(k => k.startsWith('structure:') || k.startsWith('polygon:snapshot:')));
  cache.delete(calendarKey);
  Date.now = () => now;
  switchFails = false; flag = '1';
  cache.set(packKey, { v: 1, cells: { ['ONE|' + day]: pack.cells['ONE|' + day] } });
  assert.equal((await (await call('locale=en')).json()).reason, 'insufficient-stocks');
  const short = (await (await call('dry=1&locale=en')).json()).previews.en;
  assert.equal(short.reason, 'insufficient-stocks'); assert.equal(short.payload, null);
  assert.equal(claims.size, 0);
  // 먼 주가 전부 미확정이면 이력 조회·발송·기록 없이 기존 경로로 건너뛴다.
  aheadCalendar(false);
  aheadReads.length = 0;
  const skipped = await (await call('locale=en')).json();
  assert.equal(skipped.reason, 'insufficient-stocks');
  assert.equal(skipped.sent, 0);
  assert.deepEqual(aheadReads, []);
  assert.equal(claims.size + deliveries.length + history.size + aheadWrites.length, 0);
  // 이력은 주별로 상위 3개를 자르기 전에 적용한다. 구형 '1'과 다른 주 기록은 제외한다.
  const keys = aheadCalendar();
  const aheadNames = async () => (await (await call('dry=1&locale=en')).json()).stocks.map((s: any) => s.ticker);
  promoMarks.set(keys[0], '1');
  promoMarks.set(keys[1], '2026-11-30');
  promoMarks.set(keys[2], week.start);
  assert.deepEqual(await aheadNames(), ['CCC', 'DDD']);
  promoMarks.set(keys[2], '1');
  assert.deepEqual(await aheadNames(), ['EEE', 'FFF']);
  for (const k of keys.slice(3, 6)) promoMarks.set(k, '1');
  assert.deepEqual(await aheadNames(), ['GGG', 'HHH']);
  promoMarks.set(keys[6], '1');
  assert.deepEqual(await aheadNames(), []); // 4주 밖은 제외
  promoMarks.clear();
  cache.delete(calendarKey);
  cache.set(packKey, pack);
  assert.equal(history.size, 0);
  // [5] 실적 7일 기록이 있는 기기는 미리보기와 실발송 모두 제외한다.
  devices.set('ios-recent', { locale: 'ko' });
  promoMarks.set(ANN_KEYS.dev(devKey('ios-recent')), 'earn');
  promoMarks.set(ANN_KEYS.dev(devKey('ios-a')), 'other-announcement');
  assert.equal((await (await call('dry=1&locale=ko')).json()).previews.ko.targets, 2);
  const real = await Promise.all([call('locale=ko'), call('locale=ko')]);
  const results = await Promise.all(real.map(r => r.json()));
  assert.ok(results.some(r => r.sent === 1 && r.fail === 1));
  assert.ok(results.some(r => r.reason === 'in-progress'));
  assert.equal((await (await call('locale=ko')).json()).reason, 'already-sent');
  assert.deepEqual(deliveries, ['ios-a', 'android:b']);
  promoMarks.clear();
  assert.equal((await (await call('dry=1&locale=ko')).json()).previews.ko.targets, 3);
  assert.deepEqual([...history], ['ONE', 'THREE', 'FOUR'].map(ticker => weeklyStockSentKey(devKey('ios-a'), ticker, day)));
  assert.equal((await (await call('locale=ja')).json()).sent, 1);
  assert.deepEqual([...claims], ['push:sent:weekly:2026-12-07:ko', 'push:sent:weekly:2026-12-07:ja']);
  assert.equal(counts.get('targets'), 3); assert.equal(counts.get('ko_fail'), 1); assert.equal(counts.get('sent'), 2);
  const enMark = 'push:sent:weekly:2026-12-07:en';
  failAll = true;
  const failed = await call('locale=en');
  assert.equal(failed.status, 503);
  assert.equal((await failed.json()).fail, 1);
  assert.equal(history.size, 6);
  assert.equal(locks.size, 0); assert.ok(!claims.has(enMark));
  failAll = false;
  for (let i = 0; i < 44; i++) devices.set('bulk-' + i, { locale: 'en' });
  batches.length = 0;
  afterBatch = () => assert.equal(claims.has(enMark), batches.length > 1);
  const retried = await (await call('locale=en')).json();
  assert.equal(retried.sent, 45); assert.equal(retried.fail, 0);
  assert.deepEqual(retried.failReasons, { ios: {}, android: {} });
  assert.deepEqual(batches, [20, 20, 5]); assert.equal(locks.size, 0);
  assert.equal((await (await call('locale=en')).json()).reason, 'already-sent');
  const statsKey = 'push:stats:weekly:2026-12-06';
  assert.deepEqual(cache.get(statsKey + ':en'), {
    targets: 46, sent: 45, fail: 1, unattempted: 0, iosSent: 45, androidSent: 0,
    failReasons: { ios: { fail: 1 }, android: {} },
  });
  await checkReports(statsKey);

  claims.delete(enMark);
  batches.length = 0;
  throwBatch = 2;
  const interrupted = await (await call('locale=en')).json();
  assert.deepEqual([interrupted.sent, interrupted.fail, interrupted.unattempted], [20, 20, 5]);
  assert.deepEqual(interrupted.failReasons, { ios: { 'batch-error': 20 }, android: {} });
  assert.deepEqual(cache.get(statsKey + ':en').failReasons, { ios: { fail: 1, 'batch-error': 20 }, android: {} });
  assert.equal((await (await call('locale=en')).json()).reason, 'already-sent');

  claims.delete(enMark);
  batches.length = 0;
  throwBatch = 0;
  afterBatch = () => { Date.now = () => now + 270_000; };
  const slow = await (await call('locale=en')).json();
  assert.deepEqual([slow.sent, slow.unattempted, batches.length], [20, 25, 1]);
  assert.deepEqual(slow.failReasons, { ios: {}, android: {} });
  Date.now = () => now;
  assert.equal(network, 0);

  afterBatch = () => {};
  // iOS 4대, Android 3대. 알 수 없는 상태와 누락된 결과는 원문 없이 other로만 센다.
  claims.delete('push:sent:weekly:2026-12-07:ja');
  for (let i = 0; i < 3; i++) {
    devices.set('mixed-' + i, { locale: 'ja' });
    devices.set('mixed:' + i, { locale: 'ja', platform: 'android' });
  }
  customOutcomes = new Map([['0', 'ok'], ['1', 'dead'], ['2', 'dead'], ['3', 'unknown'], ['4', 'fail'], ['5', 'ok']]);
  const mixed = await (await call('locale=ja')).json();
  customOutcomes = undefined;
  const reasons = { ios: { dead: 2, other: 1 }, android: { fail: 1, other: 1 } };
  assert.deepEqual([mixed.sent, mixed.fail, mixed.unattempted], [2, 5, 0]);
  assert.deepEqual(mixed.failReasons, reasons);
  assert.deepEqual(cache.get(statsKey + ':ja').failReasons, reasons);
  assert.equal(counts.get('failReasons.android.fail'), 2);
  assert.equal(counts.get('ja_failReasons.android.fail'), 1);
  assert.equal(counts.get('ja_failReasons.ios.dead'), 2);

  // 마지막 묶음이 20대 미만이어도 예외는 실제 시도한 플랫폼별 대수만 센다.
  claims.delete('push:sent:weekly:2026-12-07:ja');
  batches.length = 0;
  throwBatch = 1;
  const batchFailure = await call('locale=ja');
  throwBatch = 0;
  assert.equal(batchFailure.status, 503);
  const aborted = await batchFailure.json();
  assert.deepEqual([aborted.sent, aborted.fail, aborted.unattempted], [0, 7, 0]);
  assert.deepEqual(aborted.failReasons, { ios: { 'batch-error': 4 }, android: { 'batch-error': 3 } });
  assert.deepEqual(cache.get(statsKey + ':ja').failReasons, {
    ios: { ...reasons.ios, 'batch-error': 4 }, android: { ...reasons.android, 'batch-error': 3 },
  });

  const lockKey = 'push:lock:weekly:2026-12-07:en';
  claims.delete(enMark);
  markAttempts = 0; markFailures = 3;
  const recovered = await call('locale=en');
  assert.equal(recovered.status, 200); assert.equal(markAttempts, 4);
  assert.deepEqual((await recovered.json()).warnings, []);
  assert.equal((await (await call('locale=en')).json()).reason, 'already-sent');

  claims.delete(enMark);
  markAttempts = 0; markFailures = Infinity;
  const alerts: unknown[][] = [];
  const log = console.error;
  let unmarked;
  try {
    console.error = (...args) => { alerts.push(args); };
    unmarked = await call('locale=en');
  } finally { console.error = log; }
  assert.equal(unmarked.status, 200); assert.equal(markAttempts, 4);
  const partial = await unmarked.json();
  assert.deepEqual([partial.sent, partial.unattempted, partial.warnings], [20, 25, ['weekly-mark-failed']]);
  assert.deepEqual(alerts, [['[weekly-preview] weekly-mark-failed', week.start, 'en', 20]]);
  assert.equal((await (await call('locale=en')).json()).reason, 'in-progress');
  locks.delete(lockKey); markFailures = 0;

  for (const failure of ['hash', 'snapshot-false', 'snapshot-throw'] as const) {
    claims.delete(enMark);
    statsFailure = failure;
    const res = await call('locale=en');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.sent, 45);
    assert.deepEqual(body.warnings, ['weekly-stats-failed']);
    assert.equal((await (await call('locale=en')).json()).reason, 'already-sent');
  }
  claims.delete(enMark); failAll = true;
  const unsent = await call('locale=en');
  assert.equal(unsent.status, 503);
  assert.deepEqual((await unsent.json()).warnings, ['weekly-stats-failed']);
  assert.ok(!claims.has(enMark));
  failAll = false; statsFailure = null; releaseFails = true; historyFails = true;
  const lostHistory = await call('locale=en');
  assert.equal(lostHistory.status, 200);
  assert.deepEqual((await lostHistory.json()).warnings, ['weekly-history-failed']);
  assert.equal((await (await call('locale=en')).json()).reason, 'already-sent');
  assert.equal(network, 0);

  // 성공 기기 45대(20+20+5)에도 전역 이력은 발표마다 한 번만 쓴다.
  historyFails = releaseFails = false;
  claims.delete(enMark);
  locks.delete(lockKey);
  history.clear();
  const aheadKeys = aheadCalendar();
  expectedWeekQuery = '?week=2026-12-21'; // 12/15 발송 이력 제외 후 12/22 발표
  for (const k of aheadKeys.slice(0, 4)) promoMarks.set(k, '1');
  aheadReads.length = 0;
  failAll = true;
  assert.equal((await call('locale=en')).status, 503);
  assert.deepEqual(aheadReads, aheadKeys.slice(0, 6));
  assert.deepEqual(aheadWrites, []);
  failAll = false;
  const aheadResult = await (await call('locale=en')).json();
  assert.equal(aheadResult.sent, 45);
  assert.deepEqual(aheadWrites, aheadKeys.slice(4, 6));
  assert.equal(history.size, 90);
  assert.ok([...history].every(k => /:(EEE|FFF):2026-12-22$/.test(k)));

  const cron = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).crons;
  assert.deepEqual(cron.filter((c: any) => c.path.startsWith('/api/cron/weekly-preview-push?dry')),
    [{ path: '/api/cron/weekly-preview-push?dry=1', schedule: '7 11 * * 6' }]);
  await checkSkipAlerts();
  for (const [loc, schedule] of [['ko', '7 11 * * 0'], ['ja', '13 11 * * 0'], ['en', '7 22 * * 0']]) {
    assert.deepEqual(cron.filter((c: any) => c.path === '/api/cron/weekly-preview-push?locale=' + loc)
      .map((c: any) => c.schedule), [schedule]);
  }
  assert.ok(6 * 60 > require('../src/app/api/cron/weekly-preview-push/route').maxDuration);
  const layout = fs.readFileSync('src/app/[locale]/app-view/layout.tsx', 'utf8');
  assert.ok(layout.includes("type === 'weekly' ? weeklyTap(loc, action?.notification?.data?.path) : null"));
  assert.ok(layout.includes("if (weekly) trackFunnel('push_open', { src: 'push_weekly', wide: weekly.wide })"));
  assert.ok(layout.includes('const target = weekly?.target'));
  assert.ok(layout.includes("sessionStorage.setItem('signumhq.pendingDeepLink', target)"));
  assert.ok(layout.includes('router.push(target)'));
  console.log('weeklyPreview PASS');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
