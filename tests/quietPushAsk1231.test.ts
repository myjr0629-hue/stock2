// 조용히 배달(provisional) iOS 기기 — 사용자가 알림을 켤 때만 허용 창을 한 번, 그 밖의 기기는 아무 일도 없다
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const st = { platform: 'ios', native: true, plugin: true, status: 'provisional', receive: 'granted', check: 'granted', asked: 0, probed: 0 };
const mock = (id: string, exports: unknown) => { const p = require.resolve(id); require.cache[p] = { id: p, filename: p, loaded: true, exports } as NodeJS.Module; };
mock('@capacitor/core', { Capacitor: {
  isNativePlatform: () => st.native, getPlatform: () => st.platform, isPluginAvailable: () => st.plugin,
  registerPlugin: () => ({ requestProvisional: async () => { st.probed++; return { status: st.status }; } }),
} });
mock('@capacitor/push-notifications', { PushNotifications: {
  checkPermissions: async () => ({ receive: st.check }), requestPermissions: async () => { st.asked++; return { receive: st.receive }; },
} });
const sent: string[] = [];
mock('../src/lib/app/funnelBeacon', { trackFunnel: (stage: string, o: { src: string }) => sent.push(`${stage}:${o.src}`) });
const { checkPushPermLoud } = require('../src/lib/native/pushPerm') as typeof import('../src/lib/native/pushPerm');
const { askLoudPushIfQuiet } = require('../src/lib/native/pushLoud') as typeof import('../src/lib/native/pushLoud');
const set = (o: Partial<typeof st>) => Object.assign(st, { platform: 'ios', native: true, plugin: true, status: 'provisional', receive: 'granted', check: 'granted', asked: 0, probed: 0 }, o);
(async () => {
  set({}); assert.equal(await askLoudPushIfQuiet(), 'granted'); assert.equal(st.asked, 1); assert.deepEqual(sent, ['onb_perm:onb_loud']);
  set({ receive: 'denied' }); assert.equal(await askLoudPushIfQuiet(), 'denied'); assert.equal(sent.at(-1), 'onb_perm:onb_loudno');
  const n = sent.length;
  for (const o of [{ status: 'granted' }, { platform: 'android' }, { plugin: false }, { native: false }, { check: 'prompt' }, { check: 'denied' }]) {
    set(o); assert.equal(await askLoudPushIfQuiet(), 'none', JSON.stringify(o)); assert.equal(st.asked, 0, JSON.stringify(o));
  }
  assert.equal(sent.length, n);
  set({ check: 'prompt' }); await checkPushPermLoud(); assert.equal(st.probed, 0, '미결정 기기에는 조용한 권한을 요청하지 않는다');
  set({}); const two = await Promise.all([askLoudPushIfQuiet(), askLoudPushIfQuiet()]); assert.deepEqual(two.sort(), ['granted', 'none']); assert.equal(st.asked, 1);
  set({}); assert.equal(await checkPushPermLoud(), 'prompt'); assert.equal(st.asked, 0);
  set({ status: 'granted' }); assert.equal(await checkPushPermLoud(), 'granted');
  const src = (p: string) => readFileSync(p, 'utf8');
  assert.match(src('src/components/app/PromoAskSheet.tsx'), /onDone\('yes', true\);\s+void askLoudPushIfQuiet\(\)/);
  assert.match(src('src/app/[locale]/app-view/settings/page.tsx'), /some\(v => v === true\)\) void askLoudPushIfQuiet/);
  for (const f of ['TrialPushOptInGate', 'TrialPushOptInSheet']) assert.ok(src(`src/components/app/${f}.tsx`).includes('checkPushPermLoud'));
  console.log('quietPushAsk1231 통과');
})().catch((e) => { console.error(e); process.exit(1); });
