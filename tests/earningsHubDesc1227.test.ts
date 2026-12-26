// 실적 허브 설명문 — 달·현지 시간·대표 종목이 회사 공지에서만 나오고 길이를 지킨다
import assert from 'node:assert/strict';
import { CONFIRMED_EARNINGS } from '../src/lib/earningsConfirmed';
import { hubNoticeDesc } from '../src/lib/seo/earningsPage';

const NOW = Date.parse('2026-12-27T00:00:00Z');
assert.equal(hubNoticeDesc('ko', NOW), '미국 주식 2027년 1월 실적 발표일을 한국 시간으로 모았습니다. JP모간체이스 1월 14일, 넷플릭스 1월 22일 등. 옵션이 보는 예상 변동폭과 지난번 실제 움직임도 함께 봅니다.');
for (const l of ['ko', 'ja', 'en'] as const) {
  // 1월 내내 매일 — 길이·과거 날짜·빈 값
  for (let d = 0; d < 34; d++) {
    const at = NOW + d * 864e5, text = hubNoticeDesc(l, at);
    if (!text) continue;
    assert.ok(l === 'en' ? text.length <= 160 : text.length >= 80 && text.length <= 110, `${l} ${text.length} ${text}`);
    assert.doesNotMatch(text, /undefined|NaN|null|매수|매도|買い|売り/);
  }
  console.log(l, hubNoticeDesc(l, NOW)!.length, hubNoticeDesc(l, NOW));
  assert.equal(hubNoticeDesc(l, NOW, []), null); assert.equal(hubNoticeDesc(l, Date.parse('2028-01-01T00:00:00Z')), null);
}
// 현지 날짜 — 장후는 한국·일본에서 다음 날(해 넘김 포함), 장전은 같은 날, 영어는 뉴욕 날짜. 시간대를 공지하지 않은 회사는 쓰지 않는다
const n = [{ ticker: 'TSLA', date: '2026-12-31', hour: 'amc' }, { ticker: 'JPM', date: '2027-01-14', hour: 'bmo' }, { ticker: 'AAPL', date: '2027-01-20', hour: '' }];
assert.match(hubNoticeDesc('ko', NOW, n)!, /2027년 1월 실적 .+ 테슬라 1월 1일, JP모간체이스 1월 14일 등/); assert.match(hubNoticeDesc('ja', NOW, n)!, /2027年1月の.+。テスラ1月1日、/);
assert.match(hubNoticeDesc('en', NOW, n)!, /December 2026 & January 2027: Tesla Dec 31, JPMorgan Chase Jan 14 and more/);
// 새 공지가 등록되면 저절로 바뀐다
assert.match(hubNoticeDesc('ko', NOW, [...CONFIRMED_EARNINGS, { ticker: 'MSFT', date: '2027-01-27', hour: 'amc' }])!, /마이크로소프트 1월 28일/);
console.log('실적 허브 설명문 통과');
