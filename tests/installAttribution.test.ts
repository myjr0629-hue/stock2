import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { etDay } from '../src/lib/app/funnelSchema';
import { appleStoreUrl } from '../src/lib/marketing/storeRedirect';

function stub(name: string, exports: object) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test('실적 공유·검색 CPP는 SIGNUM에서만 적용', () => {
  const base = 'https://apps.apple.com/app/example';
  const cpp = appleStoreUrl(base, 'medium_earn', 'signum', null);
  assert.match(cpp, /[?]ppid=/);
  for (const tag of ['seo_earnings', 'seo_mu', 'seo_nvda_sticky', 'share_earn']) {
    assert.equal(appleStoreUrl(base, tag, 'signum', null), cpp);
    for (const app of ['uc', 'wim'] as const) assert.equal(appleStoreUrl(base, tag, app, null), base);
  }
  for (const tag of ['seo_', 'share_line', 'share_earnings', 'seo_x&extra']) {
    assert.equal(appleStoreUrl(base, tag, 'signum', null), base);
  }
});

test('사람 클릭 → Play 귀속 첫 실행·체험 → 보고, iOS·웹 국가별 비교', async t => {
  process.env.VERCEL_ENV = 'preview';
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-21T04:59:59Z') });
  t.mock.method(globalThis, 'fetch', async () => { throw Error('offline'); });
  const cache = new Map<string, Record<string, number>>();
  let readable = true;
  const save = async (key: string, value: Record<string, number>) => !!cache.set(key, value);
  stub('../src/services/redisClient', {
    getFromCache: async (key: string) => cache.get(key), setInCache: save,
    getAuthoritativeCache: async (key: string) => ({ ok: readable, value: cache.get(key) ?? null }),
    setAuthoritativeCache: save,
  });
  const tasks: (() => Promise<void>)[] = [];
  stub('next/server', { ...require('next/server'), after: (fn: () => Promise<void>) => tasks.push(fn) });
  async function flush() { for (const task of tasks.splice(0)) await task(); }
  const { CLICK_INDEX_SLOTS, _setIndexRecheckMsForTest } = require('../src/lib/marketing/clickHuman');
  _setIndexRecheckMsForTest(0);
  const { GET } = require('../src/app/app/route');
  const { POST } = require('../src/app/api/funnel-hit/route');
  const { installRows } = require('../scripts/mkt-funnel.js');
  const first = etDay();
  const ua = { ios: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1 Mobile/15E148 Safari/604.1',
    web: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1 Safari/604.1',
    android: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/129 Mobile Safari/537.36' };
  const click = async (from: string, platform: keyof typeof ua, prefetch = false) => {
    const res = await GET(new NextRequest('https://www.signumhq.com/app?from=' + from, { headers: {
      'user-agent': ua[platform], 'accept-language': 'ko', 'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document', 'x-vercel-ip-country': 'KR', purpose: prefetch ? 'prefetch' : '',
    } }));
    await flush();
    return res.headers.get('location');
  };
  const play = new URL(await click('SEO-MU', 'android'));
  const ref = new URLSearchParams(play.searchParams.get('referrer')!);
  assert.equal(ref.get('utm_source'), 'seo_mu');
  assert.equal(ref.get('utm_campaign'), 'signumhq_web');
  assert.ok(new URL(await click('seo_mu', 'ios')).searchParams.has('ppid'));
  await click('seo_mu', 'ios', true);
  await click('fresh_topic', 'ios');
  await click('fresh_topic', 'web');
  await click('pc_only', 'web');
  const hit = async (st: string, p = 'android', s = 'app', extra = '', country = 'KR') => {
    const res = await POST(new NextRequest(`https://www.signumhq.com/api/funnel-hit?st=${st}&p=${p}&s=${s}&v=1.4${extra}`,
      { method: 'POST', headers: { 'user-agent': ua[p as keyof typeof ua], 'x-vercel-ip-country': country } }));
    await flush();
    return res.headers.get('X-Signum-Native-Open');
  };
  const tags = '&src=' + ref.get('utm_source') + '&campaign=' + ref.get('utm_campaign');
  const openKey = 'fxp:install:open:android:' + first;
  assert.equal(await hit('native_open', 'android', 'app', tags), '1');
  for (const extra of ['', '&src=bad%26extra', '&src=x&src=y', '&src=' + 'a'.repeat(65)]) {
    assert.equal(await hit('native_open', 'android', 'app', extra), '1');
    await hit('play_trial', 'android', 'app', extra);
  }
  await hit('play_trial', 'ios', 'app', tags);
  await hit('play_trial', 'android', 'other', tags);
  assert.ok(!cache.has('fxp:install:trial:android:' + first));
  assert.deepEqual(cache.get(openKey), { 'seo_mu|signumhq_web': 1 });
  await hit('native_open', 'android', 'app', '&src=seo_mu&campaign=bad%20value');
  assert.deepEqual(cache.get(openKey), { 'seo_mu|signumhq_web': 1, 'seo_mu|': 1 });
  await hit('fr_judge', 'ios', 'hg_mark');
  await hit('trial_start_route', 'ios', 'trial_watchlist');
  await hit('fr_judge', 'ios', 'hg_mark', '', 'JP');
  await hit('onb_show', 'web', 'onb_legal');
  await hit('onb_show', 'web', 'onb_legal');
  await hit('onb_show', 'web', 'onb_lrep');
  t.mock.timers.tick(1000);
  const second = etDay();
  assert.notEqual(first, second);
  await hit('play_trial', 'android', 'app', tags);
  readable = false;
  await hit('play_trial', 'android', 'app', '&src=ignored');
  readable = true;
  assert.deepEqual(cache.get('fxp:install:trial:android:' + second), { 'seo_mu|signumhq_web': 1 });
  await hit('fr_judge', 'ios', 'hg_mark');
  const read = (keys: string[]) => {
    if (keys[0]?.includes(':idx:')) assert.equal(keys.length, 2 * CLICK_INDEX_SLOTS);
    return keys.map(k => cache.get(k));
  };
  const rows = await installRows('fxp', [first, second], ['seo_mu'], read, { n: 0 });
  assert.ok(rows.includes('seo_mu | 1 → 2 → 1 | 1 | 0'));
  assert.ok(rows.includes('fresh_topic | 0 → 0 → 0 | 1 | 1'));
  // PC 클릭만 있는 태그는 채널 줄·합계에서 빠지고 따로 적힌다.
  assert.ok(rows.includes('합계(PC 뺌) | 1 → 2 → 1 | 2'));
  assert.ok(rows.includes('PC(수집기 섞임·판정 제외) 전체 2 · PC 클릭만 있는 태그 1개: pc_only 1'));
  assert.ok(!rows.some((r: string) => r.startsWith('pc_only |')));
  assert.ok(rows.indexOf(second + ' KR ios | — | 1 | 0') < rows.indexOf('아래부터 PC(수집기 섞임·판정 제외)'), 'iOS 줄이 PC 줄보다 먼저');
  assert.ok(rows.indexOf('아래부터 PC(수집기 섞임·판정 제외)') < rows.findIndex((r: string) => r.startsWith(first + ' KR web')));
  assert.ok(rows.includes(first + ' KR ios | fresh_topic=1, seo_mu=1 | 1 | 1'));
  assert.ok(rows.includes(first + ' KR web | fresh_topic=1, pc_only=1 | 1 | —'));
  assert.ok(rows.includes(first + ' JP ios | — | 1 | 0'));
  assert.ok(rows.includes(second + ' KR ios | — | 1 | 0'));
  assert.ok(!(await installRows('fx', [first, second], [], read, { n: 0 })).join('').includes('seo_mu'));
  assert.match((await installRows('fx', [first], [], (_: unknown, m: { n: number }) => {
    m.n++; return [];
  }, { n: 0 })).join(''), /미조회/);
});
