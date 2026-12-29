// 마감 뒤 «두 선물이 함께 보합» 문장이 «변화율 없음»으로 떨어져 한국어 화면에 장중 글이 남았다(2026-12-29 운영 실측)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tacticalIndexReasons } from '../src/lib/ai/tacticalPrompt';

const prompt = (nq: number, es: number) => `SESSION: POST\nINDEX_FACTS: ${JSON.stringify([
  { id: 'nasdaq', kind: 'spot', chgPct: -0.38, sessionDate: '2026-12-28' }, { id: 'spx', kind: 'spot', chgPct: -0.21, sessionDate: '2026-12-28' },
  { id: 'nq', kind: 'futures', chgPct: nq }, { id: 'es', kind: 'futures', chgPct: es }])}\n`;
const KO = '12/28(월) 정규장에서 나스닥 종합은 0.4%, S&P 500은 0.2% 내렸고, 지금 장후 나스닥 100 선물과 S&P 500 선물은 각각 정규장 마감 시점 대비 ';
const JA = '12/28(月)の通常取引でナスダック総合は0.4%、S&P 500は0.2%下落し、現在の時間外ではナスダック100先物とS&P 500先物がそれぞれ通常取引終了時点比で';
const EN = 'In the 12/28 (Mon) cash session, the Nasdaq Composite fell 0.4% and the S&P 500 fell 0.2%, while now after-hours Nasdaq 100 futures and S&P 500 futures are both ';

test('두 선물이 정말 보합이면 통과', () => {
  for (const s of [KO + '보합입니다.', JA + '横ばいです。', EN + 'flat versus that close.']) assert.deepEqual(tacticalIndexReasons(s, prompt(0.05, 0.02)), [], s);
});
test('하나라도 보합이 아니면 여전히 떨어진다', () => {
  for (const [nq, es] of [[0.42, 0.02], [0.02, -0.35]] as const)
    for (const s of [KO + '보합입니다.', JA + '横ばいです。', EN + 'flat versus that close.']) assert.ok(tacticalIndexReasons(s, prompt(nq, es)).includes('tactical:index-direction'), `${nq}/${es} ${s}`);
});
test('숫자 없는 방향은 물려받지 않고, 하나뿐인 숫자는 두 값이 모두 맞을 때만 통과한다(12/30 변경)', () => {
  assert.ok(tacticalIndexReasons(KO + '하락 중입니다.', prompt(-0.3, -0.3)).includes('tactical:index-change-required'));
  assert.deepEqual(tacticalIndexReasons(KO + '0.3% 하락했습니다.', prompt(-0.3, -0.3)), []);
  assert.ok(tacticalIndexReasons(KO + '0.3% 하락했습니다.', prompt(-0.6, -0.3)).includes('tactical:index-value'));
});
