import assert from 'node:assert/strict';
import { restatedInSession } from '../src/lib/ai/watchlistMoveGuard';
import { lastCloseLines, type LastClose } from '../src/services/watchlistMovePublic';
import { closeDateLead } from '../src/services/gateMyInsight';
import { moveDirection, type MoveArticle, type MoveFacts } from '../src/lib/ai/watchlistMove';

const a = (title: string, source: string, publishedAt: string): MoveArticle => ({ title, source, publishedAt, via: 'rss' });
const f = (ticker: string, change: number, session = 'closed', date = '2026-12-29') => ({ ticker, change, session, date }) as MoveFacts;
// 12/29 운영 저장본 그대로
const mu = [a('SK Hynix and Micron shares fell 4% as Chinese memory maker CXMT came off the Pentagon blacklist.', '24/7 Wall Street', '2026-12-29T18:48:25.000Z'),
    a('Micron shares fall as export rules and CXMT delisting weigh', 'StreetInsider', '2026-12-29T15:33:37.000Z')];
assert.equal(restatedInSession(mu, f('MU', -4.54), 'company'), true, '그날 두 언론사가 다시 이유로 지목');
assert.equal(restatedInSession(mu.slice(0, 1), f('MU', -4.54), 'company'), false, '한 곳뿐이면 안 된다');
assert.equal(restatedInSession([mu[0], { ...mu[1], source: '24/7 Wall Street' }], f('MU', -4.54), 'company'), false, '같은 언론사 둘은 한 곳');
assert.equal(restatedInSession([mu[0], { ...mu[1], publishedAt: '2026-12-29T13:00:00.000Z' }], f('MU', -4.54), 'company'), false, '개장 전 기사는 그날 장의 이유로 세지 않는다');
assert.equal(restatedInSession(mu, f('MU', 4.54), 'company'), false, '방향이 반대');
assert.equal(restatedInSession(mu, f('MU', -1.2), 'company'), false, '작은 움직임');
assert.equal(restatedInSession(mu, f('MU', -4.54, 'pre'), 'company'), false, '프리마켓에는 쓰지 않는다');
assert.equal(restatedInSession([a('Lam Research stock rebounds after new export control law', 'StreetInsider', '2026-12-28T15:23:00.000Z')], f('LRCX', 3.84, 'closed', '2026-12-28'), 'company'), false);

// 12/30 S +7.74% — 하나만 인용했지만 그날 다른 매체들도 같은 침해 사건을 이유로 썼다
const day = { ...f('S', 7.74, 'closed', '2026-12-30'), start: Date.parse('2026-12-29T21:00:00Z'), end: Date.parse('2026-12-30T21:00:00Z') };
const s = [a('SentinelOne climbs 9% as cybersecurity shares rise on Google AI-code breach (S)', 'Seeking Alpha', '2026-12-30T16:00:00Z'),
    a('SentinelOne Stock Jumps as Cyber Rally Extends After Alphabet Gemini Intrusion', 'kalkine.com', '2026-12-30T17:00:00Z')];
const within = (articles: MoveArticle[]) => ({ ...day, articles }) as MoveFacts;
assert.equal(restatedInSession(s.slice(0, 1), within(s), 'company'), true);
assert.equal(restatedInSession(s.slice(1), within(s), 'company'), true, '검증된 매체가 함께 썼으면 된다');
assert.equal(restatedInSession(s.slice(1), within([s[1], { ...s[0], source: 'tikr.com' }]), 'company'), false, '검증된 매체가 하나도 없다');
assert.equal(restatedInSession(s.slice(0, 1), within([s[0], a('SentinelOne Stock Jumps After Winning a Navy Contract', 'kalkine.com', '2026-12-30T17:00:00Z')]), 'company'), false, '다른 사건');
assert.equal(restatedInSession(s.slice(0, 1), within([s[0], { ...s[1], publishedAt: '2026-12-29T17:00:00Z' }]), 'company'), false, '전날 기사');

const last: LastClose = { date: '2026-12-29', until: 1_798_646_400_000, moves: { IONQ: { change: 8.39, text: { ko: '아이온큐는 S&P 미드캡 400 지수 편입이 발표되면서 상승했습니다.', en: 'IonQ rose after it was named to join the S&P MidCap 400.', ja: 'IonQは、S&P MidCap 400への組み入れが発表されたことを受けて上昇しました。' } } } };
assert.equal(lastCloseLines(last, 'ko', closeDateLead).IONQ.why, '12/29(화) 아이온큐는 S&P 미드캡 400 지수 편입이 발표되면서 상승했습니다.');
assert.equal(lastCloseLines(last, 'en', closeDateLead).IONQ.why, 'Dec 29: IonQ rose after it was named to join the S&P MidCap 400.');
assert.equal(lastCloseLines(last, 'ja', closeDateLead).IONQ.why.startsWith('12/29(火) '), true);
assert.deepEqual(lastCloseLines(null, 'ko', closeDateLead), {});
// 12/29 CSCO +2.08% — «사상 최고»는 상승이다. 내린 날에는 이유가 되지 않는다.
const high = 'Cisco stock hits all-time high amid cybersecurity rally';
assert.equal(moveDirection('CSCO', high, 2.08, 'company', '2026-12-29'), true);
assert.equal(moveDirection('CSCO', high, -2.08, 'company', '2026-12-29'), false);
assert.equal(moveDirection('CSCO', 'Cisco supplier stock hits all-time high amid cybersecurity rally', 2.08, 'company', '2026-12-29'), false, '다른 회사의 최고가');
assert.equal(moveDirection('CSCO', 'Cisco revenue hits a record high on AI orders', 2.08, 'company', '2026-12-29'), false, '매출의 최고 기록');
assert.equal(moveDirection('CSCO', 'Cisco stock hits 52-week low after guidance cut', -3, 'company', '2026-12-29'), true);
console.log('moveRestated1230: ok');
