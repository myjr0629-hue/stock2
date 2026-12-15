import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { normalize, insert } from '@/lib/rcCohort/core';
import { dailyTrials, readTrials } from '../scripts/rc-trial-t24.mjs';
import { summarize } from '../scripts/rc-cohort.mjs';

const day = 86400_000, at = Date.UTC(2026, 11, 15);
const seed = randomUUID();
function record(extra = {}) {
  const result = normalize({ event: { id: randomUUID(), app_user_id: 'test', original_transaction_id: 'purchase',
    environment: 'PRODUCTION', event_timestamp_ms: at, purchased_at_ms: at, expiration_at_ms: at + day * 7,
    type: 'INITIAL_PURCHASE', period_type: 'TRIAL', ...extra } }, seed);
  assert(result && result !== 'ignore');
  return result;
}
test('체험 시작만 오퍼 분류 저장, 원문 제외, 기존 v1 집계 호환', async () => {
  const raw = randomUUID();
  const item = record({ offer_code: raw, presented_offering_id: raw });
  let saved = '';
  await insert({ eval: async (_, keys, args) => {
    assert.match(keys[0], /^rc:cohort:v1:event:/);
    saved = String(args[0]); return 1;
  } }, item, at);
  assert.ok(!saved.includes(raw));
  assert.equal(JSON.parse(saved).offerType, 'code');
  assert.equal(JSON.parse(saved).presentedOffering, true);
  assert.equal(record({ presented_offering: raw }).event.offerType, 'unknown');
  assert.equal(record({ period_type: 'NORMAL' }).event.offerType, undefined);
  assert.equal(record({ type: 'CANCELLATION' }).event.presentedOffering, undefined);
  const { offerType, presentedOffering, ...legacy } = item.event;
  assert.deepEqual(summarize([item.event], '2026-12-15', '2026-12-16', at), summarize([legacy], '2026-12-15', '2026-12-16', at));
  assert.equal(dailyTrials([legacy], '2026-12-15', '2026-12-16', [], at)[0].unknown, 1);
});

test('UTC T0·T24 · 정확히 24시간 · 거래 일치 · 미성숙·누락·코드·테스트·대표 기기 분리', () => {
  const trial = record({ offer_code: null }).event;
  const cancel = record({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', event_timestamp_ms: at + day }).event;
  const count = (extra: object[], now = at + day * 2) => dailyTrials([trial, ...extra], '2026-12-15', '2026-12-16', [], now)[0];
  assert.equal(count([cancel], at + day - 1).pending, 1);
  assert.equal(count([cancel], at + day).unsubscribe24, 1);
  assert.equal(count([cancel]).T24, 0);
  for (const patch of [{ transaction:'other' }, { reason:'BILLING_ERROR' }, { at:at - 1 }, { at:at + day + 1 }, { purchased: at - day }]) {
    assert.equal(count([{ ...cancel, ...patch }]).T24, 1);
  }
  const excluded = record({ app_user_id:'owner', offer_code:null }).event;
  const rows = dailyTrials([trial, excluded, { ...trial, transaction:null }, { ...trial, environment:'SANDBOX' },
    { ...trial, purchased:at + day, transaction:'b' }, record({ offer_code:randomUUID(), original_transaction_id:'c' }).event,
    { ...trial, transaction:'d', offerType: undefined }], '2026-12-15', '2026-12-17', [excluded.user], at + day);
  assert.deepEqual(rows[0], { utc:'2026-12-15', code:1, unknown:1, T0:2, pending:0, unlinked:1, unsubscribe24:0, T24:1 });
  assert.equal(rows[1].pending, 1);
  assert.throws(() => dailyTrials([], '2026-02-30', '2026-03-01'));
  assert.throws(() => dailyTrials([], '2026-12-15', '2026-12-16', ['bad']));
});

test('읽기 명령 제한 · 중복 SCAN · 누락된 이벤트로 T24 산출 금지', async () => {
  const item = record({ offer_code: null });
  const commands: string[] = [];
  const data = await readTrials(async ([command, cursor]: string[]) => {
    commands.push(command);
    if (command === 'scan') return [cursor === '0' ? '12' : '0', [item.key]];
    return [JSON.stringify(item.event)];
  });
  assert.deepEqual(commands, ['scan', 'scan', 'mget']);
  assert.deepEqual(data, [item.event]);
  await assert.rejects(readTrials(async ([cmd]: string[]) => cmd === 'scan' ? ['0', [item.key]] : [null]));
});
