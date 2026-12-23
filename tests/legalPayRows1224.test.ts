import assert from 'node:assert/strict';
import test from 'node:test';

const { legalFirstShowRow, payMarketRows } = require('../scripts/mkt-funnel.js');
const day = '2026-12-23';
const run = (data: Record<string, unknown>) => payMarketRows('fx', [day, '2026-12-22'], async (keys: string[]) => keys.map(k => data[k] ?? null), { n: 0 });

test('법적 고지 통과율은 같은 기기의 재노출을 빼고, 전부 재노출이면 비율을 지어내지 않는다', () => {
  assert.match(legalFirstShowRow(10, 4, 3), /재노출 제외 통과율  6→3 \(50%\)  · 노출 10 중 재노출 4 뺌/);
  assert.match(legalFirstShowRow(2, 3, 0), /0→0 \(—\)/);
});

test('결제창 결과를 결제 시장·그 외·미상으로, 체험·할인·정가로 가른다', async () => {
  const rows = await run({
    [`fx:buy_ok:android:${day}:purchase:monthly`]: { '1|USD|en': 1, '1|KRW|ko': 1 },
    [`fx:buy_cancel:android:${day}:purchase:monthly`]: { '1|CAD|en': 1, '1|PLN|en': 2, '1|xx|en': 1, '0|USD|en': 2 },
    'fx:buy_cancel:android:2026-12-22:purchase:annual': { '1|AUD|en': 1 },
    [`fx:buy_err:android:${day}:purchase:lifetime`]: { '0|INR|en': 1 },
    [`fx:buy_cancel:gate_exit_offer:android:${day}`]: 1,
    [`fx:buy_cancel:trial_off:android:${day}`]: 1,          // 안내가 연 정가 결제 — 할인으로 세지 않는다
    [`fx:buy_cancel:hard_gate:android:${day}`]: 9,
  });
  assert.match(rows[0], /결제 시장 2\/4\/0 \(6번 중 2\) · 그 외 0\/2\/1 \(3번 중 0\) · 미상 0\/1\/0 \(1번 중 0\)$/);
  assert.match(rows[1], /7일 체험 2\/5\/0 \(7번 중 2\) · 할인 0\/1\/0 \(1번 중 0\) · 정가 0\/1\/1 \(2번 중 0\)$/);
});

test('할인 전용 단계는 trial_off 에만 쓰고, 두 기록이 어긋나면 정가를 지어내지 않는다', async () => {
  const rows = await run({ [`fx:buy_cancel:android:${day}:purchase:monthly`]: { '0|USD|en': 1 }, [`fx:price_offer_cancel:trial_off:android:${day}`]: 2 });
  assert.match(rows[1], /할인 0\/2\/0 .* 정가 구분 불가\(체험 아님 0\/1\/0 < 할인\)$/);
});

test('기록 없음과 조회 실패를 0 으로 적지 않는다', async () => {
  assert.ok((await run({})).every((r: string) => r.endsWith('기록 없음')));
  const failed = await payMarketRows('fx', [day], async (_: string[], miss: { n: number }) => { miss.n++; return []; }, { n: 0 });
  assert.ok(failed.every((r: string) => r.endsWith('미조회')));
});
