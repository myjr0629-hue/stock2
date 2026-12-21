/** Offline: node node_modules/ts-node/dist/bin.js -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/robotsFunnelBots.test.ts */
import assert from 'node:assert/strict';
import Module from 'node:module';
import fs from 'node:fs';

function mock(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as Module;
}
mock('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
const writes = new Map<string, unknown>();
mock('../src/services/redisClient', {
  getFromCache: async (key: string) => writes.get(key) ?? null,
  setInCache: async (key: string, value: unknown) => { writes.set(key, value); },
});
const server = require('next/server');
const pending: Promise<void>[] = [];
mock('next/server', { ...server, after: (fn: () => Promise<void>) => { pending.push(fn()); } });
const robots = require('../src/app/robots').default();
const { resolveRobots } = require('next/dist/build/webpack/loaders/metadata/resolve-route-data');
const { POST } = require('../src/app/api/funnel-hit/route');

async function main() {
  const routing = fs.readFileSync('src/i18n/routing.ts', 'utf8');
  const localeList = routing.match(/export const locales = \[([^\]]+)\]/)?.[1];
  assert.ok(localeList);
  const locales = [...localeList.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual([...locales].sort(), ['en', 'ja', 'ko']);
  const routes = ['app-view', 'login', 'settings', 'dashboard', 'intel', 'intel-guardian', 'quant-radar', 'watchlist', 'portfolio', 'ticker'];
  const oldRules = ['/api/', '/admin/', ...['', '/en', '/ko', '/ja'].flatMap((prefix) =>
    routes.flatMap((route) => [`${prefix}/${route}$`, `${prefix}/${route}?`, `${prefix}/${route}/`]))];
  const output: string = resolveRobots(robots);
  for (const rule of oldRules) assert.ok(output.split('\n').includes(`Disallow: ${rule}`), rule);
  assert.ok(output.includes('User-Agent: *\nAllow: /\n'));
  assert.ok(output.includes('Sitemap: https://local.test/sitemap.xml'));
  assert.ok(output.includes('Host: https://local.test'));
  const patterns: string[] = robots.rules.disallow;
  const blocked = (path: string) => patterns.some((pattern) => pattern.endsWith('$') ? path === pattern.slice(0, -1) : path.startsWith(pattern));
  for (const locale of locales) {
    for (const route of routes) for (const suffix of ['', '?x=1', '/', '/detail']) assert.ok(blocked(`/${locale}/${route}${suffix}`));
    for (const path of ['', '/', '/earnings', '/earnings/NVDA', '/blog', '/how-it-works/intel', '/app-view-public']) assert.ok(!blocked(`/${locale}${path}`));
  }
  console.log('✓ robots: 기존 출력과 전체 로케일·공개 경로');

  process.env.VERCEL_ENV = 'preview';
  const bots = ['HeadlessChrome/130', 'ExampleBot/1', 'Crawler/1', 'Spider/1', 'Googlebot/2.1', 'bingbot/2.0', 'Lighthouse', 'Playwright', 'Puppeteer', 'Slackbot',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36 signum-integrity-probe',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 signum-ext-check',
    'Mozilla/5.0 (compatible; signum-integrity-watch/1.0)', 'signumhq-aso-probe/1.0'];
  const humans: Array<[string, string]> = [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', 'ios'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36', 'android'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36', 'web'],
    ['Mozilla/5.0 (Linux; Android 13; CUBOT P80; wv) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36', 'android'],
    ['Mozilla/5.0 (Linux; Android 10; HUAWEI BOT-L21; wv) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36', 'android'],
    ['', 'ios'],
  ];
  async function hit(ua: string, platform: string) {
    const response = await POST(new server.NextRequest(`https://local.test/api/funnel-hit?st=onb_show&s=onb_legal&p=${platform}&v=1.0`, { method: 'POST', headers: { 'user-agent': ua } }));
    assert.equal(response.status, 204);
    await Promise.all(pending.splice(0));
  }
  for (const ua of bots) { writes.clear(); await hit(ua, 'web'); assert.equal(writes.size, 0, ua); }
  for (const [ua, platform] of humans) {
    writes.clear(); await hit(ua, platform);
    const keys = [...writes.keys()];
    assert.equal(keys.length, platform === 'android' ? 3 : 2, ua);
    if (platform === 'android') {
      const countryKey = keys.find(key => /^fxp:onb_show:onb_legal:android:\d{4}-\d{2}-\d{2}:country:xx$/.test(key));
      assert.ok(countryKey, ua);
      assert.equal(writes.get(countryKey), 1);
    }
    assert.ok(keys.some((key) => new RegExp(`^fxp:onb_show:onb_legal:${platform}:\\d{4}-\\d{2}-\\d{2}$`).test(key)));
    assert.ok(keys.some((key) => /^fxp:v:\d{4}-\d{2}-\d{2}$/.test(key)));
    assert.deepEqual([...writes.values()].find((v) => typeof v === 'object'), { [`onb_show|${platform}|1.0`]: 1 });
  }
  for (const platform of ['ios', 'android']) {
    for (const src of ['os_autoopen', 'os_auto_route', 'os_auto_used', 'os_auto_blocked', 'os_auto_timeout', 'os_auto_nocard', 'os_auto_storage', 'os_ao_try', 'os_ao_off', 'os_ao_wait']) {
      const { etDay } = require('../src/lib/app/funnelSchema');
      await POST(new server.NextRequest(`https://local.test/api/funnel-hit?st=onestock_why&s=${src}&p=${platform}`));
      await Promise.all(pending.splice(0));
      assert.equal(writes.get(`fxp:onestock_why:${src}:${platform}:${etDay()}`), 1);
    }
  }
  const { paywallCtaRows, FIRST_ACTIONS } = require('../scripts/mkt-funnel.js');
  assert.deepEqual(FIRST_ACTIONS, require('../src/lib/app/funnelSchema').FIRST_ACTIONS);
  writes.clear();
  async function paywallHit(stage: string, action = '') {
    await POST(new server.NextRequest(`https://local.test/api/funnel-hit?st=${stage}&s=hard_gate&p=ios&act=${action}`));
    await Promise.all(pending.splice(0));
  }
  await paywallHit('first_act', 'unexpected');
  await paywallHit('first_act');
  assert.equal(writes.size, 0);
  await paywallHit('cta_below');
  await paywallHit('cta_scrolled');
  await paywallHit('first_act', 'restore');
  const below = [...writes.keys()].find(key => key.startsWith('fxp:cta_below:hard_gate:ios:'));
  assert.ok(below, '서버가 신규 관문 iOS 노출 단계를 집계한다');
  const day = below.split(':').pop();
  const rows = await paywallCtaRows('fxp', [day, 'other-day'], async (keys: string[]) => keys.map(key => writes.get(key)));
  assert.equal(rows.length, 10);
  assert.match(rows[8], /7일 체험 재제안 · ios/);
  assert.match(rows[9], /7일 체험 재제안 · android/);
  assert.match(rows[2], /신규 설치 관문 · ios \| 0\/1\/1 \| cta 0 · code 0 · restore 1 · close 0 · plan_change 0 · ad 0/);
  assert.ok(rows.filter((_: string, index: number) => index !== 2).every((row: string) => row.includes('0/0/0') && row.includes('restore 0')));
  writes.clear();
  for (const st of ['hg_cta_ready', 'hg_cta_disabled', 'hg_cta_clipped', 'hg_cta_covered']) {
    for (const [s, p] of [['hard_gate_all', 'android'], ['hard_gate', 'android'], ['hard_gate_all', 'ios']]) {
      await POST(new server.NextRequest(`https://local.test/api/funnel-hit?st=${st}&s=${s}&p=${p}`));
      await Promise.all(pending.splice(0));
    }
    assert.equal(writes.get(`fxp:${st}:hard_gate_all:android:${day}`), 1);
  }
  assert.equal(writes.size, 4, '안드 기존 관문만 집계하고 open·cta·버전표는 그대로 둔다');
  console.log('✓ funnel: 새 단계와 첫 동작 저장·플랫폼별 리포트');
  console.log('✓ funnel: 봇 수집 차단 및 브라우저·네이티브 집계');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
