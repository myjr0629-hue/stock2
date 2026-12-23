import assert from 'node:assert/strict';
import { test } from 'node:test';

function stub(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule;
}
const until = async (ok: () => boolean) => { for (let i = 0; i < 80 && !ok(); i++) await new Promise(r => setTimeout(r, 5)); };

const data = new Map<string, any>();
const urls: string[] = [];
const pending: Promise<void>[] = [];
stub('../src/services/redisClient', { getFromCache: async (k: string) => data.get(k), setInCache: async (k: string, v: unknown) => data.set(k, v),
  getAuthoritativeCache: async (k: string) => ({ ok: true, value: data.get(k) ?? null }), setAuthoritativeCache: async (k: string, v: unknown) => { data.set(k, v); return true; } });
const server = require('next/server');
stub('next/server', { ...server, after: (fn: () => Promise<void>) => pending.push(fn()) });
let platform = 'ios', sandbox: boolean | undefined = true, late = false;
const cap = { isNativePlatform: () => true, getPlatform: () => platform, isPluginAvailable: () => false };
stub('@capacitor/core', { Capacitor: cap });
stub('../src/config/iap', { IAP_LIVE: true, RC_API_KEY_ANDROID: true, RC_API_KEY_IOS: true, PRO_ENTITLEMENT_ID: 'pro', INDIA_PREPAID_BASE_PLAN_ID: 'weekly' });
stub('../src/lib/app/hardGate', { activeHardGateRun: () => null });
const info = (empty = false) => {
  const date = new Date().toISOString();
  return { entitlements: { active: empty ? {} : { pro: { isActive: true, isSandbox: sandbox, ownershipType: 'PURCHASED', store: 'APP_STORE',
    productIdentifier: 'monthly', periodType: 'TRIAL', originalPurchaseDate: date, latestPurchaseDate: date } } } };
};
stub('@revenuecat/purchases-capacitor', { LOG_LEVEL: {}, Purchases: { setLogLevel: async () => {}, configure: async () => {},
  purchasePackage: async () => ({ customerInfo: info(late) }), purchaseDiscountedPackage: async () => ({ customerInfo: info() }),
  getPromotionalOffer: async () => ({ identifier: 'off' }) } });
(globalThis as any).fetch = async (url: string) => { urls.push(url); return new Response(); };
Object.assign(globalThis, { window: { Capacitor: cap, location: { hostname: 'app.test', pathname: '/ko/app-view' },
  localStorage: { getItem: () => null, setItem() {} }, setInterval: () => 0, clearInterval() {}, addEventListener() {}, removeEventListener() {} } });
const pkg = { packageType: 'MONTHLY', product: { identifier: 'monthly', price: 9, currencyCode: 'USD' } } as any;

test('시험 결제만 sandbox 표시를 싣는다 · 권한이 늦게 와도 · iOS 할인 결제도', async () => {
  const { purchasePro, purchaseExpiredOffer } = require('../src/services/revenueCat');
  const { createProPurchaseState } = require('../src/lib/app/proPurchaseState');
  const buy = () => createProPurchaseState().run(() => purchasePro('monthly', pkg, 'hard_gate_all'), async (seen: (i: unknown) => void) => { seen(info()); return true; });
  assert.deepEqual(await buy(), { ok: true, isPro: true, sandbox: true });
  late = true;
  assert.deepEqual(await buy(), { ok: true, isPro: true, sandbox: true });
  const offer = { platform: 'ios', pkg, discount: { identifier: 'off' } };
  assert.equal((await purchaseExpiredOffer(offer)).sandbox, true);
  for (sandbox of [false, undefined]) {
    assert.deepEqual(await buy(), { ok: true, isPro: true });
    assert.equal('sandbox' in await purchaseExpiredOffer(offer), false);
  }
  late = false; sandbox = true; urls.length = 0;
  await buy();
  await until(() => urls.some(u => u.includes('st=hg_trial_start')));
  assert.match(urls.find(u => u.includes('st=hg_trial_start'))!, /&sb=1/);
});

test('비콘 → 수신 → 판독: 본표 합계는 그대로 두고 시험 결제 포함분만 따로 센다', async () => {
  const { trackFunnel, trackFunnelOutcome } = require('../src/lib/app/funnel');
  const { POST } = require('../src/app/api/funnel-hit/route');
  urls.length = 0;
  const src = 'hard_gate';
  trackFunnelOutcome('buy', { ok: true, isPro: true, sandbox: true }, src);
  trackFunnelOutcome('buy', { ok: true, isPro: true }, src);
  trackFunnelOutcome('buy', { ok: false, isPro: false, cancelled: true, sandbox: true }, src);
  trackFunnel('hg_trial_start', { src, sandbox: true });
  trackFunnel('open', { src, sandbox: true });
  await until(() => urls.length >= 5);
  assert.equal(urls.filter(u => u.includes('&sb=1')).length, 2, '두 단계의 시험 결제에만 붙는다');
  for (const url of [...urls, '/api/funnel-hit?st=open&s=hard_gate&p=ios&v=1&sb=1', '/api/funnel-hit?st=buy_ok&s=hard_gate&p=web&v=1&sb=1']) {
    await POST(new server.NextRequest(new URL(url, 'https://local.test')));
    await Promise.all(pending.splice(0));
  }
  const main = [...data.keys()].find(k => /:buy_ok:hard_gate:ios:[0-9-]+$/.test(k))!;
  const day = main.split(':')[4], ns = main.split(':')[0];
  assert.equal(data.get(main), 2);
  assert.deepEqual([...data.keys()].filter(k => k.includes(':sandbox:')).sort(), [`${ns}:sandbox:buy_ok:ios:${day}`, `${ns}:sandbox:hg_trial_start:ios:${day}`]);
  assert.deepEqual(data.get(`${ns}:sandbox:buy_ok:ios:${day}`), { hard_gate: 1 });
  const { sandboxRow } = require('../scripts/mkt-funnel.js');
  const row = await sandboxRow(ns, [day, 'prior'], async (keys: string[]) => keys.map(k => data.get(k) ?? null), { n: 0 });
  assert.match(row, /결제 성공 ios 1 \(.+ 1\) · 관문 체험 시작 ios 1 \(.+ 1\)$/);
  assert.match(await sandboxRow(ns, [day], async (keys: string[]) => keys.map(() => null), { n: 0 }), /기록 없음/);
  assert.match(await sandboxRow(ns, [day], async (_: string[], miss: { n: number }) => { miss.n++; return []; }, { n: 0 }), /미조회$/);
});
