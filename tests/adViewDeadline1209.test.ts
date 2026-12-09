import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FullScreenAdSession, FULL_SCREEN_AD_VIEW_TIMEOUT_MS } from '../src/services/fullScreenAdSession';

// 12/9: an Android rewarded ad that sends Showed and then nothing must not leave its caller waiting
// forever — and releasing the caller must never let a later ad start while the old one may still
// deliver events (native events carry no ad id).
function fakeAd() {
  const listeners = new Map<string, (v: any) => void>();
  const ad = {
    addListener: async (event: string, cb: (v: any) => void) => { listeners.set(event, cb); return { remove: async () => { listeners.delete(event); } }; },
    showRewardVideoAd: async () => {},
    showInterstitial: async () => {},
  };
  const emit = (event: string, v?: any) => listeners.get(event)?.(v);
  return { ad, emit, listeners };
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const coin = { type: 'coin', amount: 1 };

async function startShown(t: any, s: FullScreenAdSession, emit: (e: string, v?: any) => void, ad: any) {
  let out: any = null;
  void s.run({ format: 'rewarded', load: async () => ({ ad }), prepare: async () => {}, answerAfterShowedMs: FULL_SCREEN_AD_VIEW_TIMEOUT_MS }).then(r => { out = r; });
  await flush();
  emit('onRewardedVideoAdShowed');
  await flush();
  return () => out;
}

test('Showed then silence → caller answered at 180s; session stays busy; later ads refused until the old ad closes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = new FullScreenAdSession();
  const { ad, emit } = fakeAd();
  const a = await startShown(t, s, emit, ad);
  t.mock.timers.tick(FULL_SCREEN_AD_VIEW_TIMEOUT_MS - 1); await flush();
  assert.equal(a(), null);
  t.mock.timers.tick(1); await flush();
  assert.deepEqual(a(), { reward: null, shown: true });
  assert.equal(s.isBusy(), true, 'session held: the old ad may still deliver events');
  const b = await s.run({ format: 'rewarded', load: async () => ({ ad }), prepare: async () => {} });
  assert.deepEqual(b, { reward: null, shown: false }, 'a later ad is refused, never credited with the old reward');
  emit('onRewardedVideoAdReward', coin); // old ad, late: kept by the old run only
  emit('onRewardedVideoAdDismissed');
  await flush();
  assert.deepEqual(a(), { reward: null, shown: true }, 'caller answer does not change');
  assert.equal(s.isBusy(), false, 'old ad closed → session free');
  const c = await startShown(t, s, emit, ad);
  emit('onRewardedVideoAdReward', coin);
  emit('onRewardedVideoAdDismissed');
  await flush();
  assert.deepEqual(c(), { reward: coin, shown: true });
});

test('reward at 100s, close at 200s → reward kept (caller deadline cleared by the reward)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = new FullScreenAdSession();
  const { ad, emit } = fakeAd();
  const a = await startShown(t, s, emit, ad);
  t.mock.timers.tick(100_000);
  emit('onRewardedVideoAdReward', coin);
  t.mock.timers.tick(100_000); await flush();
  assert.equal(a(), null);
  emit('onRewardedVideoAdDismissed'); await flush();
  assert.deepEqual(a(), { reward: coin, shown: true });
  assert.equal(s.isBusy(), false);
});

test('normal 30s ad + close → unchanged', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = new FullScreenAdSession();
  const { ad, emit } = fakeAd();
  const a = await startShown(t, s, emit, ad);
  t.mock.timers.tick(30_000); emit('onRewardedVideoAdReward', coin);
  t.mock.timers.tick(10_000); emit('onRewardedVideoAdDismissed'); await flush();
  assert.deepEqual(a(), { reward: coin, shown: true });
  assert.equal(s.isBusy(), false);
});

test('old ad sends only a late Reward after the caller deadline → session freed by the existing close deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = new FullScreenAdSession();
  const { ad, emit } = fakeAd();
  const a = await startShown(t, s, emit, ad);
  t.mock.timers.tick(FULL_SCREEN_AD_VIEW_TIMEOUT_MS); await flush();
  emit('onRewardedVideoAdReward', coin); await flush();
  assert.equal(s.isBusy(), true);
  t.mock.timers.tick(120_000); await flush();
  assert.equal(s.isBusy(), false);
  assert.deepEqual(a(), { reward: null, shown: true });
});

test('callers that do not opt in keep waiting for the close (ValueWall, interstitials)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = new FullScreenAdSession();
  const { ad, emit } = fakeAd();
  let out: any = null;
  void s.run({ format: 'rewarded', load: async () => ({ ad }), prepare: async () => {} }).then(r => { out = r; });
  await flush(); emit('onRewardedVideoAdShowed'); await flush();
  t.mock.timers.tick(10 * 60_000); await flush();
  assert.equal(out, null);
  emit('onRewardedVideoAdDismissed'); await flush();
  assert.deepEqual(out, { reward: null, shown: true });
});
