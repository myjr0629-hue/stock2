import assert from 'node:assert/strict';
import { buildLineFacts, checkLineOutput, fitsLine, lineWidthEm, WL_LINE_MAX_EM } from '../src/lib/ai/watchlistLine';
import { stockFactsOf, quoteSessionValidUntil, quoteSessionLive } from '../src/lib/ai/watchlistStockFacts';
import { checkWatchlistV3Output, checkWatchlistV3Insight, watchlistMetricReasons, watchlistInternalReasons, buildWatchlistV3Prompt, chipFragments, factChips, quoteLevelClaimReasons, WL_INSIGHT_MAX_EM, WL_V3_SYSTEM, WL_V3_SYSTEM_B, wlV3System } from '../src/lib/ai/watchlistV3';
const row = { netGex: 100, price: 145, changePct: -1.2, session: 'pre', extendedPrice: 146, extendedChangePct: 0.69, maxPain: 155, callWall: 160, putFloor: 135, gammaFlipLevel: 140, levelsChainDate: '2026-10-20', levelsExpiration: '2026-10-30', levelsSource: 'structure', darkPoolPct: 40, darkPoolDate: '2026-10-20', impliedMovePct: 3.2, impliedMoveDef: 'atm-straddle-mid/1', impliedMoveExpiry: '2026-10-30' };
const now = Date.parse('2026-10-21T12:00:00Z');
const f = buildLineFacts('NVDA', row, now)!;
const chips = { ko: 'Put Floor $135 위 {PF}', en: '{PF} above Put Floor $135', ja: 'Put Floor $135の{PF}上' };
const insight = { ko: 'NVDA 장전 예상 변동 ±3.2%, 양감마가 완충', en: 'NVDA pre-market implied move ±3.2%; positive gamma dampens swings', ja: 'NVDA 寄り前の想定変動幅±3.2%、正ガンマが緩和' };
const good = { ...chips, insight };
const check = (obj: unknown) => checkWatchlistV3Output(JSON.stringify(obj), f);
let n = 0;
function test(name: string, fn: () => void) { fn(); n++; console.log('ok -', name); }
test('세션 가격·등락 기준·관측 시각 미상·수집 시각 분리', () => {
    assert.equal(f.quote.price, 146); assert.equal(f.quote.changePct, 0.69);
    assert.equal(f.quote.comparisonBasis, 'regular-close'); assert.equal(f.quote.observedAt, null);
    assert.equal(f.quote.inputAsOf, '2026-10-21T12:00:00.000Z');
    const reg = buildLineFacts('NVDA', { ...row, session: 'reg' }, now)!;
    assert.equal(reg.quote.price, 145); assert.equal(reg.quote.changePct, -1.2);
    assert.equal(reg.quote.comparisonBasis, 'previous-regular-close');
    assert.equal(buildLineFacts('NVDA', { ...row, session: 'closed' }, now)!.quote.session, 'closed');
    assert.equal(buildLineFacts('NVDA', { ...row, extendedPrice: null }, now)!.quote.session, 'closed');
    assert.equal(buildLineFacts('NVDA', { ...row, session: 'reg', missingFields: ['changePct'] }, now)!.quote.changePct, null);
    assert.equal(buildLineFacts('NVDA', { ...row, extendedChangePct: null }, now)!.quote.changePct, null);
    assert.equal(buildLineFacts('NVDA', { ...row, session: 'post' }, now)!.quote.session, 'post');
    const unknown = buildLineFacts('NVDA', { ...row, session: undefined }, now)!;
    assert.equal(unknown.quote.session, 'reference');
    assert.equal(stockFactsOf(f).contractVersion, 3); assert.equal(stockFactsOf(f).levels[0].chainDate, '2026-10-20');
});
test('주체·세션·숫자·감마 근거를 담은 정상 3언어 통과', () => {
    const c = check(good); assert.equal(c.ok, true, c.reasons.join(',')); assert.deepEqual(c.insight, insight);
});
test('일본어 오기 교정 — 12/22 운영 문장, 정상 문장·영어 고유명은 그대로', () => {
    const { repairJaInsight } = require('../src/lib/ai/watchlistDepth');
    assert.equal(repairJaInsight('MSTR 時間外、負ガンマ圏で解ヘッジが値動きを増幅する構造'), 'MSTR 時間外、負ガンマ圏でディーラーのヘッジが値動きを増幅する構造');
    assert.equal(repairJaInsight('AAPL 時間外、正ガンマ圏で dealer ヘッジが値動きを抑える構図'), 'AAPL 時間外、正ガンマ圏でディーラーのヘッジが値動きを抑える構図');
    assert.equal(repairJaInsight('SPY 時間外、正ガンマ圏で dealer hedgingが変動を抑える構造、次の節目はCall Wall $750'), 'SPY 時間外、正ガンマ圏でディーラーのヘッジが変動を抑える構造、次の節目はCall Wall $750');
    for (const same of ['PLTR 時間外、正ガンマ圏でありディーラーのヘッジが変動を抑える傾向、次の節目はCall Wall $215', '呼値の単位が変わり']) assert.equal(repairJaInsight(same), same);
    const { checkDepthLine } = require('../src/lib/ai/watchlistDepth');
    assert.ok(!checkDepthLine('iPhone需要とxAI投資の報道、Call Wall $160', 'ja', 'x', now).includes('insight:ja-latin'));
});
test('일본어 해석의 잘못된 헤지·호가 표현만 거절하고 정상 용어와 다음 절은 보존', () => {
    for (const [ticker, netGex, bad, valid] of [
        ['MSTR', -100, '負ガンマ圏で解ヘッジが値動きを増幅する構造', '負ガンマ圏でディーラーのヘッジが値動きを増幅する構造'],
        ['COIN', 100, '正ガンマ圏で変動を抑える呼値', '正ガンマ圏で変動を抑える構造'],
    ] as const) {
        const facts = { ...buildLineFacts(ticker, { ...row, netGex }, now)!, insightVariant: 'b' as const };
        const ja = (body: string) => `${ticker} 寄り前、${body}、次の節目はCall Wall $160`;
        assert.deepEqual(checkWatchlistV3Insight(ja(bad), 'ja', facts, now), ['insight:ja-term']);
        assert.deepEqual(checkWatchlistV3Insight(ja(valid), 'ja', facts, now), []);
    }
    const fb = { ...f, insightVariant: 'b' as const };
    assert.deepEqual(checkWatchlistV3Insight('NVDA 寄り前、呼値の単位が変わり、正ガンマ圏で次の節目はCall Wall $160', 'ja', fb, now), []);
    const ja = 'NVDA 寄り前の想定変動幅±3.2%、正ガンマ圏で変動を抑える呼値';
    const repaired = check({ ...good, insight: { ...insight, ja } });
    assert.equal(repaired.ok, true, '고칠 수 있는 오기로 세 언어를 버리지 않는다');
    assert.equal(repaired.insight!.ja, 'NVDA 寄り前の想定変動幅±3.2%、正ガンマ圏で変動を抑える構造');
    assert.deepEqual(check({ ...good, insight: { ...insight, ja: 'NVDA 寄り前の想定変動幅±3.2%、正ガンマ圏で value' } }).reasons, ['ja:insight:ja-latin']);
});
test('결손·일부 언어 실패는 후보 전체 거절', () => {
    for (const value of [null, { ko: insight.ko }, { ...insight, en: '' }]) assert.equal(check({ ...chips, insight: value }).ok, false);
    assert.equal(check(null).ok, false);
    assert.equal(check({ options_map: chips, insight }).ok, true);
});
test('잘못된 주체·세션·같은 입력 안 다른 지표 숫자 차용 거절', () => {
    for (const ko of [insight.ko.replace('NVDA', 'AAPL'), insight.ko.replace('장전', '시간외'), insight.ko.replace('3.2', '40'), insight.ko.replace('3.2', '3.3')]) assert.equal(check({ ...good, insight: { ...insight, ko } }).ok, false, ko);
    assert.ok(check({ ...good, insight: { ...insight, ko: insight.ko.replace('3.2', '40') } }).reasons.includes('ko:v3:metric:implied'));
});
test('언어 간 숫자·부호 불일치, 내부 라벨·권유·숫자 없는 일반론 차단', () => {
    for (const ko of ['NVDA 장전 양감마가 움직임을 누르는 자리', 'NVDA 장전 GEX 예상 변동 ±3.2% 완충', 'NVDA 장전 예상 변동 ±3.2% 매수하세요', 'NVDA 장전 예상 변동 ±3.2% 시간외 준비 중']) assert.equal(check({ ...good, insight: { ...insight, ko } }).ok, false, ko);
    const changed = check({ ...good, insight: { ...insight, en: insight.en.replace('±3.2%', '3.2%') } });
    assert.ok(changed.reasons.includes('v3:locale-numbers'));
    assert.equal(check({ ...good, ko: chips.ko + ' · STOCK_FACTS' }).ok, false);
});
test('정상 문장 오탈락 방지: 준비 중·매개·자료 같은 일반어는 내부 라벨 아님', () => {
    for (const label of ['STOCK_FACTS', 'inputAsOf', 'changePct', 'impliedMove']) assert.deepEqual(watchlistInternalReasons(label), ['v3:internal-label']);
    assert.deepEqual(watchlistInternalReasons('implied move'), []);
    for (const s of ['NVDA 장전 실적 준비 중, 예상 변동 ±3.2%가 완충', '요인과 근거 데이터의 관계', 'Facts about the business']) assert.deepEqual(watchlistInternalReasons(s), []);
    assert.equal(checkWatchlistV3Insight(insight.ko.replace('양감마가 완충', '양감마가 변동 완충'), 'ko', f, now).length, 0);
    assert.deepEqual(checkWatchlistV3Insight(insight.ko.replace('NVDA ', 'NVDA는 '), 'ko', f, now), []);
    assert.deepEqual(checkWatchlistV3Insight(insight.ja.replace('NVDA ', 'NVDAは'), 'ja', f, now), []);
});
test('숫자 계약: 역순 주어·레벨 교체·콜/풋 비중 교체·숫자 나열 차단', () => {
    assert.deepEqual(watchlistMetricReasons('off-exchange 40%', f), []);
    assert.ok(watchlistMetricReasons('40%의 예상 변동', f).includes('v3:metric:implied'));
    assert.ok(watchlistMetricReasons('주가 $135', f).includes('v3:metric:quote-number'));
    assert.ok(watchlistMetricReasons('現在値$135', f).includes('v3:metric:quote-number'));
    assert.ok(checkWatchlistV3Insight('NVDA 장전 +3.2%, 양감마가 완충', 'ko', f, now).includes('v3:metric:quote-number'));
    assert.ok(watchlistMetricReasons('Call Wall $135', f).includes('v3:metric:cw'));
    const flow = { ...f, contextText: '[options flow; EOD 2026-10-20; contract volume x close, trade direction unknown] NVDA large-premium (>= $50k) contracts: 10; calls 70% / puts 30% of that premium (not net buying)' };
    assert.deepEqual(watchlistMetricReasons('calls 70% / puts 30%', flow), []);
    assert.ok(watchlistMetricReasons('calls 30%', flow).includes('v3:metric:flow-calls'));
    const flowFacts = { ...flow, topLine: 'TOP EVIDENCE [flow]: dated EOD options flow, trade direction unknown' };
    assert.deepEqual(checkWatchlistV3Insight('NVDA pre-market EOD calls 70%; positive gamma dampens swings', 'en', flowFacts, now), []);
    assert.deepEqual(checkWatchlistV3Insight('NVDA pre-market calls 70% at last close; positive gamma dampens swings', 'en', flowFacts, now), []);
    assert.ok(checkWatchlistV3Insight('NVDA 장전 예상 변동 ±3.2%', 'ko', f, now).includes('v3:no-interpretation'));
});
test('저장 당시 사실으로 검사: 생성 시각이 달라도 숫자를 현재 값으로 바꾸지 않음', () => {
    assert.deepEqual(checkWatchlistV3Insight(insight.ko, 'ko', f, now + 3600_000), []);
    // 모델 입력에 시세 가격·등락·수집 시각이 없다(36시간 저장 글에 지금 가격을 박지 않는다 · 입력 해시가 15분마다 바뀌지 않는다)
    const p = buildWatchlistV3Prompt(f);
    assert.doesNotMatch(p, /146|0\.69|inputAsOf|2026-10-21T12/);
    assert.equal(buildWatchlistV3Prompt(buildLineFacts('NVDA', { ...row, extendedPrice: 147.3, extendedChangePct: 1.5 }, now + 900_000)!), p);
    assert.match(p, /"sessionLabel"/);
});
test('관문 10241926 ①: 지표 이름과 숫자 사이 콜론·수식어로 결속을 우회하지 못한다 — 시세 숫자는 해석에 못 쓴다', () => {
    const cases: Record<'ko' | 'en' | 'ja', string[]> = {
        ko: ['NVDA 장전 주가: $135, 양감마가 완충', 'NVDA 장전 주가는 현재 $135로 양감마가 완충', 'NVDA 장전 $135 수준에서 양감마가 완충', 'NVDA 장전 주가 $146.00, 양감마가 완충', 'NVDA 장전 가격 = $135, 양감마가 완충'],
        en: ['NVDA pre-market: price: $135; positive gamma dampens swings', 'NVDA pre-market price is now $135; positive gamma dampens swings', 'NVDA pre-market $135 area; positive gamma dampens swings', 'NVDA pre-market, quote $146; positive gamma dampens swings'],
        ja: ['NVDA 寄り前、株価:$135で正ガンマが緩和', 'NVDA 寄り前、株価は現在$135、正ガンマが緩和', 'NVDA 寄り前、$135付近で正ガンマが緩和'],
    };
    for (const loc of ['ko', 'en', 'ja'] as const) for (const text of cases[loc]) {
        const r = checkWatchlistV3Insight(text, loc, f, now);
        assert.ok(r.some(x => /^v3:metric:(?:quote-number|unbound-price)$/.test(x)), `${loc} ${text} → ${r.join(',')}`);
        assert.equal(check({ ...good, insight: { ...insight, [loc]: text } }).ok, false, text);
    }
    // 같은 $135 라도 Put Floor 의 값으로 결속되면 정상(앞·뒤 모두)
    assert.deepEqual(watchlistMetricReasons('Put Floor: $135 위', f), []);
    assert.deepEqual(watchlistMetricReasons('$135 Put Floor 위', f), []);
    assert.deepEqual(watchlistMetricReasons('$135의 Put Floor', f), []);
    assert.deepEqual(checkWatchlistV3Insight('NVDA 장전 Put Floor $135 위에서 양감마가 변동을 완충', 'ko', f, now), []);
    assert.deepEqual(checkWatchlistV3Insight('NVDA pre-market: Put Floor $135 below; positive gamma dampens swings', 'en', f, now), []);
    // 다른 지표 값을 빌리면(예상 변동 자리에 장외 비중 40%) 이름과 숫자 사이가 떨어져 있어도 탈락
    assert.ok(watchlistMetricReasons('예상 변동은 대략 40%', f).includes('v3:metric:implied'));
    assert.ok(watchlistMetricReasons('Call Wall: $135', f).includes('v3:metric:cw'));
    // 이름 없는 ±% 는 예상 변동과 같을 때만
    assert.deepEqual(watchlistMetricReasons('±3.2% 범위', f), []);
    assert.ok(watchlistMetricReasons('5.5% 범위', f).includes('v3:metric:unbound-pct'));
    // 칩 줄의 날짜(10/20)는 지표 숫자로 결속하지 않는다
    assert.deepEqual(watchlistMetricReasons('장외 비중 40% (10/20)', f), []);
});
test('관문 10242158 ②: 세션 기한은 시세 수집 시각 기준 — 09:29:58 수집 «직전 종가»를 09:30:02 에 저장해도 09:30 에 끝난다', () => {
    const q = { session: 'closed' as const, inputAsOf: '2026-10-21T13:29:58.000Z' };
    const saved = Date.parse('2026-10-21T13:30:02Z');
    assert.equal(quoteSessionValidUntil(q, saved), Date.parse('2026-10-21T13:30:00Z'));
    assert.equal(quoteSessionLive(q, saved, Date.parse('2026-10-21T16:00:00Z')), false, '정오에 «직전 종가» 해석 미표시');
    const pre = buildLineFacts('NVDA', { ...row, extendedPrice: null }, Date.parse('2026-10-21T13:29:58Z'))!;
    assert.equal(pre.quote.session, 'closed');
    assert.equal(quoteSessionValidUntil(pre.quote, saved), Date.parse('2026-10-21T13:30:00Z'));
});
test('관문 10242207 ②: 정규장 시간에 수집한 «직전 종가» 행(시세 원천 세션 지연)은 바로 만료 → 생성 안 함(session-lag)', () => {
    const lag = buildLineFacts('NVDA', { ...row, extendedPrice: null }, Date.parse('2026-10-21T13:30:02Z'))!;
    assert.equal(lag.quote.session, 'closed');
    assert.equal(quoteSessionLive(lag.quote, Date.parse('2026-10-21T13:30:02Z'), Date.parse('2026-10-21T13:30:03Z')), false);
    assert.equal(quoteSessionLive(lag.quote, Date.parse('2026-10-21T13:30:02Z'), Date.parse('2026-10-21T16:00:00Z')), false);
    // 주말·장 마감 뒤 «직전 종가»는 다음 개장까지
    const sat = buildLineFacts('NVDA', { ...row, session: 'closed' }, Date.parse('2026-10-24T12:00:00Z'))!;
    assert.equal(quoteSessionLive(sat.quote, Date.parse('2026-10-24T12:00:00Z'), Date.parse('2026-10-26T13:29:00Z')), true);
});
test('세션 기한: 장전→09:30 · 정규장→마감(조기 폐장 13:00) · 시간외→20:00 · 직전 종가→다음 개장', () => {
    const et = (iso: string) => Date.parse(iso);
    assert.equal(quoteSessionValidUntil({ session: 'pre' }, et('2026-10-21T12:00:00Z')), et('2026-10-21T13:30:00Z'));
    assert.equal(quoteSessionValidUntil({ session: 'reg' }, et('2026-10-21T15:00:00Z')), et('2026-10-21T20:00:00Z'));
    assert.equal(quoteSessionValidUntil({ session: 'reg' }, et('2026-11-27T15:00:00Z')), et('2026-11-27T18:00:00Z'), '조기 폐장 13:00 ET(EST)');
    assert.equal(quoteSessionValidUntil({ session: 'post' }, et('2026-10-21T21:00:00Z')), et('2026-10-22T00:00:00Z'));
    assert.equal(quoteSessionValidUntil({ session: 'closed' }, et('2026-10-24T12:00:00Z')), et('2026-10-26T13:30:00Z'), '토 → 월 09:30 ET');
    assert.equal(quoteSessionValidUntil({ session: 'closed' }, et('2026-11-25T23:00:00Z')), et('2026-11-27T14:30:00Z'), '추수감사절 휴장 건너뜀(EST)');
    assert.equal(quoteSessionLive({ session: 'pre' }, et('2026-10-21T12:00:00Z'), et('2026-10-21T16:00:00Z')), false);
    assert.equal(quoteSessionLive({ session: 'pre' }, et('2026-10-21T12:00:00Z'), et('2026-10-21T13:29:00Z')), true);
    assert.equal(quoteSessionLive(null, 0, 0), false);
});
test('칩 조각: 쪽을 사실로 미리 만든다 · 모델 칩 줄이 틀리면 사실 그대로의 칩 줄(같은 검사 통과) · 해석은 모델 것 그대로 검사', () => {
    const fr = chipFragments(f);
    assert.equal(fr.ko[0], 'Gamma Flip $140 위 {GF}, 양(+) 감마 구간');
    assert.ok(fr.ko.includes('Put Floor $135 위 {PF}') && fr.ko.includes('Call Wall $160까지 {CW}') && fr.ko.includes('Max Pain $155 아래 {MP}'));
    assert.ok(fr.en.includes('{PF} above Put Floor $135') && fr.ja.includes('Call Wall $160まで{CW}'));
    assert.match(buildWatchlistV3Prompt(f), /CHIP FRAGMENTS[\s\S]*ko: Gamma Flip \$140 위 \{GF\}/);
    // 쪽을 뒤집은 모델 칩 줄(Put Floor 아래) → 사실 칩 줄로 바뀌어 통과, 표식 남김
    const wrong = check({ ko: 'Put Floor $135 아래 {PF}', en: '{PF} below Put Floor $135', ja: 'Put Floor $135の{PF}下', insight });
    assert.equal(wrong.ok, true, wrong.reasons.join(','));
    assert.equal((wrong as any).chipFallback, true);
    assert.deepEqual(wrong.text, checkLineOutput(JSON.stringify(factChips(f)), f).text, '사실 칩 줄(길이 넘치면 뒤 조각부터 덜어 낸 것)');
    assert.equal(wrong.text!.ko, 'Gamma Flip $140 위 {GF}, 양(+) 감마 구간 · Max Pain $155 아래 {MP}');
    // 권유어 칩 줄도 사실 칩 줄로 — 모델 글이 화면에 나가지 않는다
    assert.doesNotMatch(check({ ...chips, ko: 'Put Floor $135 위 {PF} · 매수 구간', insight }).text!.ko, /매수/);
    // 해석이 틀리면 칩 대체와 무관하게 탈락
    assert.equal(check({ ko: 'Put Floor $135 아래 {PF}', en: chips.en, ja: chips.ja, insight: { ...insight, ko: 'NVDA 장전 주가 $146, 양감마가 완충' } }).ok, false);
    // 모델 칩 줄의 «부근» 자리 주장(at 아님) → 사실 칩 줄
    const nearChip = check({ ko: 'Put Floor $135 부근 {PF}', en: '{PF} near Put Floor $135', ja: 'Put Floor $135付近{PF}', insight });
    assert.equal((nearChip as any).chipFallback, true);
    assert.doesNotMatch(nearChip.text!.ko, /부근/);
    // 지형이 정상인 모델 칩 줄은 그대로(대체 표식 없음)
    assert.equal((check(good) as any).chipFallback, undefined);
});
test('해석만 세 줄 허용(B 판), 네 줄과 글자 상한 초과 거절 · 옛 판(A)은 두 줄 그대로', () => {
    const fb = { ...f, insightVariant: 'b' as const };
    const three = 'NVDA 장전, 예상 변동 ±3.2%가 양감마 구간에 걸쳐 있어 움직임이 커질 때 딜러 헤지가 변동을 누르기 쉬운 자리';
    const four = three.replace('쉬운 자리', '쉬워 옵션 만기까지 헤지 수요가 추가 움직임을 완충하는 구조');
    assert.ok(lineWidthEm(three) > WL_LINE_MAX_EM && lineWidthEm(three) <= WL_INSIGHT_MAX_EM);
    assert.ok(lineWidthEm(four) > WL_INSIGHT_MAX_EM && [...four].length <= 96);
    assert.deepEqual(checkWatchlistV3Insight(three, 'ko', fb, now), []);
    assert.ok(checkWatchlistV3Insight(four, 'ko', fb, now).includes('v3:too-long'));
    assert.equal(fitsLine(three, 'ko'), false);
    for (const [loc, cap] of [['ko', 96], ['en', 150], ['ja', 96]] as const) {
        const atCap = insight[loc].padEnd(cap, ' ');
        assert.ok(lineWidthEm(atCap + 'a') < WL_INSIGHT_MAX_EM);
        assert.ok(!checkWatchlistV3Insight(atCap, loc, fb, now).includes('v3:too-long'));
        assert.ok(checkWatchlistV3Insight(atCap + 'a', loc, fb, now).includes('v3:too-long'));
    }
    assert.match(buildWatchlistV3Prompt(fb), /INSIGHT BUDGET[^\n]*ko ≤ 48[^\n]*en ≤ 85[^\n]*ja ≤ 48/);
    // 옛 판: 세 줄 글은 too-long, 예산 38·64·38, 지시문은 옛 것
    assert.ok(checkWatchlistV3Insight(three, 'ko', f, now).includes('v3:too-long'));
    assert.match(buildWatchlistV3Prompt(f), /INSIGHT BUDGET[^\n]*ko ≤ 38[^\n]*en ≤ 64[^\n]*ja ≤ 38/);
    assert.equal(wlV3System(f), WL_V3_SYSTEM);
    assert.equal(wlV3System(fb), WL_V3_SYSTEM_B);
    assert.notEqual(WL_V3_SYSTEM, WL_V3_SYSTEM_B);
});
test('두 절의 근거와 기제는 통과, 구분자·말줄임·권유·단정은 거절', () => {
    const t = {
        ko: 'NVDA 장전, Gamma Flip $140 위라 딜러 헤지가 추가 변동을 누르기 쉬운 구간',
        en: 'NVDA pre-market: above Gamma Flip $140, dealer hedging can dampen further swings',
        ja: 'NVDA 寄り前、Gamma Flip $140の上にあり、ディーラーのヘッジが値動きを抑えやすい局面',
    };
    assert.deepEqual(check({ ...chips, insight: t }).reasons, []);
    for (const separator of [' · ', '…', '...']) {
        assert.ok(checkWatchlistV3Insight(t.ko.replace('라 ', '라' + separator), 'ko', f, now).includes('insight:format'));
    }
    assert.ok(checkWatchlistV3Insight(t.ko.replace('딜러 헤지가 추가 변동을 누르기 쉬운 구간', '매수하세요'), 'ko', f, now).includes('insight:advice'));
    assert.ok(checkWatchlistV3Insight(t.en.replace('can dampen', 'will dampen'), 'en', f, now).includes('insight:forecast'));
});
test('12/3 레벨 모의: 현재 위치와 별도 절의 다음 시험대, 잘못된 쪽·근접·숫자 구분', () => {
    const soxl = buildLineFacts('SOXL', { ...row, session: 'reg', price: 47.7, maxPain: 40, callWall: 50, putFloor: 40, gammaFlipLevel: 44 }, now)!;
    const ant = buildLineFacts('ANT', { ...row, session: 'reg', price: 120, maxPain: 99, callWall: 125, putFloor: 100, gammaFlipLevel: 120 }, now)!;
    assert.deepEqual(soxl.sides, { mp: 'a', cw: 'b', pf: 'a', gf: 'a' });
    assert.equal(ant.sides.gf, 'at');
    const side = {
        ko: 'SOXL 정규장, Gamma Flip $44 위인데, 다음 시험대는 Call Wall $50 자리',
        en: 'SOXL regular session: above Gamma Flip $44, the next test is Call Wall $50',
        ja: 'SOXL 通常取引、Gamma Flip $44の上にあり、次の節目はCall Wall $50',
    };
    const near = {
        ko: 'ANT 정규장, Gamma Flip $120 부근인데, 다음 시험대는 Call Wall $125 자리',
        en: 'ANT regular session: near Gamma Flip $120, the next test is Call Wall $125',
        ja: 'ANT 通常取引、Gamma Flip $120付近にあり、次の節目はCall Wall $125',
    };
    for (const [facts, insight] of [[soxl, side], [ant, near]] as const)
        assert.deepEqual(checkWatchlistV3Output(JSON.stringify({ ...factChips(facts), insight }), facts).reasons, []);
    for (const [loc, t] of [['ko', side.ko.replace('위인데', '아래인데')], ['en', side.en.replace('above', 'below')], ['ko', side.ko.replace('$50 자리', '$50 위')]] as const)
        assert.ok(checkWatchlistV3Insight(t, loc, soxl, now).includes('insight:level-side'));
    for (const t of [near.ko + ' 부근', near.ko.replace('Gamma Flip $120', 'Put Floor $100')])
        assert.ok(checkWatchlistV3Insight(t, 'ko', ant, now).includes('v3:metric:quote-level-near'));
    assert.ok(checkWatchlistV3Insight(near.ko.replace('$125', '$120'), 'ko', ant, now).includes('v3:metric:cw'));
});
test('칩 줄 언어 간 숫자가 다르면 사실 칩 줄(세 언어 같은 조각 수)', () => {
    const r = check({ ko: chips.ko + ' · 장외 비중 40.0%', en: chips.en, ja: chips.ja, insight });
    assert.equal(r.ok, true, r.reasons.join(','));
    assert.equal((r as any).chipFallback, true);
    const sig = (t: string) => (t.match(/\$[\d.]+|[\d.]+%|\{[A-Z]+\}/g) || []).sort().join('|');
    assert.equal(new Set(['ko', 'en', 'ja'].map(l => sig((r.text as any)[l]))).size, 1);
});
test('언어 판정은 세션 표지 포함 전체 글로(짧은 정상 문장 오탈락 방지) · 외국어 글은 그대로 탈락', () => {
    const reg = buildLineFacts('NVDA', { ...row, session: 'reg' }, now)!;
    assert.ok(!checkWatchlistV3Insight('NVDA 정규장 예상 변동 ±3.2%가 Put Floor $135 위 자리', 'ko', reg, now).some(r => r.startsWith('language:')));
    assert.ok(checkWatchlistV3Insight('NVDA 정규장 implied move ±3.2% dampens swings', 'ko', reg, now).some(r => r.startsWith('language:')));
    assert.ok(!checkWatchlistV3Insight('NVDA 通常取引、想定変動幅±3.2%が正ガンマ圏で緩和される位置', 'ja', reg, now).some(r => r.startsWith('language:')));
});
test('관문 10242151 ①: «주가는 Put Floor $135와 같은» 류 가격=레벨 주장 탈락(레벨 값이 맞아도) · 쪽 주장·at 사실은 통과', () => {
    const bad: Record<'ko' | 'en' | 'ja', string[]> = {
        ko: ['NVDA 장전 주가는 Put Floor $135와 같은 자리로 양감마 완충', 'NVDA 장전 주가가 Put Floor $135에 붙어 양감마가 완충하는 자리', 'NVDA 장전 가격이 Put Floor $135와 일치하는 양감마 자리', 'NVDA 장전 주가는 Put Floor $135, 양감마가 변동을 완충', 'NVDA 장전 주가가 Put Floor $135 근처라 양감마가 변동을 완충'],
        en: ['NVDA pre-market: price is Put Floor $135; positive gamma dampens swings', 'NVDA pre-market: price near Put Floor $135; positive gamma dampens swings', 'NVDA pre-market: price equals the Put Floor $135; positive gamma dampens swings', 'NVDA pre-market: the stock sits at Put Floor $135; positive gamma dampens swings', 'NVDA pre-market: price matches Put Floor $135 as positive gamma dampens swings'],
        ja: ['NVDA 寄り前、株価はPut Floor $135と同じ水準で正ガンマが緩和', 'NVDA 寄り前、株価がPut Floor $135に一致し正ガンマが緩和する位置', 'NVDA 寄り前、株価はPut Floor $135で正ガンマが変動を緩和する位置'],
    };
    for (const loc of ['ko', 'en', 'ja'] as const) for (const t of bad[loc]) {
        assert.ok(checkWatchlistV3Insight(t, loc, f, now).some(r => /quote-level-(?:equal|near)/.test(r)), `${loc} ${t}`);
        assert.equal(check({ ...good, insight: { ...insight, [loc]: t } }).ok, false, t);
    }
    // 주가 말 없이도(주어 = 이 종목) 등치·부근 주장 탈락 — 관문 10242207 ①
    for (const [loc, t] of [['ko', 'NVDA 장전 Put Floor $135와 같은 자리에서 양감마가 변동을 완충'], ['en', 'NVDA pre-market: same level as the Put Floor $135; positive gamma dampens swings'], ['ja', 'NVDA 寄り前、Put Floor $135と同じ水準で正ガンマが変動を緩和'], ['ko', 'NVDA 장전 예상 변동 ±3.2%가 Put Floor $135 부근 자리'], ['en', 'NVDA pre-market: implied move ±3.2% near Put Floor $135'], ['ja', 'NVDA 寄り前、想定変動幅±3.2%がPut Floor $135付近の位置']] as const) {
        assert.ok(checkWatchlistV3Insight(t, loc, f, now).some(r => /quote-level-(?:equal|near)/.test(r)), `${loc} ${t}`);
        assert.equal(check({ ...good, insight: { ...insight, [loc]: t } }).ok, false, t);
    }
    // 관문 10242219 ①: «에서·で·on» 위치 주장도 at 이 아니면 탈락
    for (const [loc, t] of [['ko', 'NVDA 장전 Put Floor $135에서 양감마가 변동을 완충하는 자리'], ['en', 'NVDA pre-market: on Put Floor $135, positive gamma dampens swings'], ['ja', 'NVDA 寄り前、Put Floor $135で正ガンマが変動を緩和する位置']] as const) {
        assert.ok(checkWatchlistV3Insight(t, loc, f, now).some(r => /quote-level-(?:equal|near)/.test(r)), `${loc} ${t}`);
    }
    // 관문 10242219 ②: «부근»은 at(0.1% 안)일 때만 — 0.7% 떨어진 레벨도 탈락(저장 뒤 가격이 같은 쪽으로 움직여도 «부근»이 남지 않게). at 이면 쪽이 바뀌는 순간 화면이 낡은 글을 버린다
    const nearF = buildLineFacts('NVDA', { ...row, gammaFlipLevel: 145 }, now)!;
    assert.notEqual(nearF.sides.gf, 'at');
    assert.ok(quoteLevelClaimReasons('NVDA 장전 예상 변동 ±3.2%가 Gamma Flip $145 부근 자리', nearF).length > 0);
    const atGf = buildLineFacts('NVDA', { ...row, gammaFlipLevel: 146 }, now)!;
    assert.equal(atGf.sides.gf, 'at');
    assert.deepEqual(quoteLevelClaimReasons('NVDA 장전 예상 변동 ±3.2%가 Gamma Flip $146 부근 자리', atGf), []);
    // 관문 10242229: 천 단위 쉼표 레벨($1,350)도 같은 절 — 위치 주장 탈락, 화면 노출 0
    const big = buildLineFacts('MU', { ...row, price: 1450, extendedPrice: 1460, maxPain: 1550, callWall: 1600, putFloor: 1350, gammaFlipLevel: 1400 }, now)!;
    for (const [loc, t] of [['ko', 'MU 장전 Put Floor $1,350에서 양감마가 변동을 완충하는 자리'], ['en', 'MU pre-market: on Put Floor $1,350, positive gamma dampens swings'], ['ja', 'MU 寄り前、Put Floor $1,350で正ガンマが変動を緩和する位置'], ['ko', 'MU 장전 주가는 Put Floor $1,350, 양감마가 변동을 완충']] as const) {
        assert.ok(quoteLevelClaimReasons(t, big).length > 0, `${loc} ${t}`);
    }
    assert.deepEqual(quoteLevelClaimReasons('MU 장전 Put Floor $1,350 위에서 양감마가 변동을 완충하는 자리', big), []);
    // 관문 10242237: «right on» · 나열 중 at 레벨이 섞여도 다른 레벨의 자리 주장 탈락
    assert.ok(quoteLevelClaimReasons('NVDA pre-market: price right on Put Floor $135, positive gamma dampens swings', f).length > 0);
    assert.ok(quoteLevelClaimReasons('NVDA pre-market: right on Put Floor $135, positive gamma dampens swings', f).length > 0);
    const mix = buildLineFacts('MU', { ...row, price: 1450, extendedPrice: 1460, maxPain: 1550, callWall: 1600, putFloor: 1350, gammaFlipLevel: 1460 }, now)!;
    assert.equal(mix.sides.gf, 'at'); assert.notEqual(mix.sides.pf, 'at');
    for (const [loc, t] of [['ko', 'MU 장전 Gamma Flip $1,460과 Put Floor $1,350에 붙어 있는 자리'], ['en', 'MU pre-market: near Gamma Flip $1,460 and Put Floor $1,350, gamma flips'], ['ja', 'MU 寄り前、Gamma Flip $1,460とPut Floor $1,350に張り付く位置']] as const) {
        assert.ok(quoteLevelClaimReasons(t, mix).length > 0, `${loc} ${t}`);
    }
    // 관문 10242246: 쉼표 나열·세션 바로 뒤 «right on» — 글 전체 판정
    const mix2 = buildLineFacts('NVDA', { ...row, gammaFlipLevel: 146 }, now)!;
    assert.ok(quoteLevelClaimReasons('NVDA 장전 Put Floor $135, Gamma Flip $146 부근에서 감마 전환', mix2).length > 0);
    assert.ok(quoteLevelClaimReasons('NVDA pre-market right on Put Floor $135; positive gamma dampens swings', f).length > 0);
    assert.ok(quoteLevelClaimReasons('NVDA pre-market on Put Floor $135; positive gamma dampens swings', f).length > 0);
    assert.ok(quoteLevelClaimReasons('NVDA pre-market on the Put Floor $135; positive gamma dampens swings', f).length > 0, '관문 10242256');
    assert.deepEqual(quoteLevelClaimReasons('NVDA pre-market: puts at 70% lean on Put Floor $135 defense', f), []);
    assert.deepEqual(quoteLevelClaimReasons('NVDA pre-market: puts at 70% keep focus on the Put Floor $135 defense', f), []);
    // at 레벨만 나온 글의 자리 말은 참
    assert.deepEqual(quoteLevelClaimReasons('MU 장전 Gamma Flip $1,460 부근에서 감마 부호가 바뀌는 자리', mix), []);
    // 예상 변동이 레벨을 «덮는다·겹친다»(가격 위치 주장 아님)는 허용 — 실모델 정상 문장
    assert.deepEqual(quoteLevelClaimReasons('NVDA 장전 예상 변동 ±3.2%가 Max Pain $155 자리와 겹치는 구간', f), []);
    assert.deepEqual(quoteLevelClaimReasons('NVDA pre-market: implied move ±3.2% spans the Max Pain $155 zone', f), []);
    // «lean on the Put Floor defense»·«focus on» 은 위치 주장이 아니다(10/24 실모델 정상 문장)
    assert.deepEqual(quoteLevelClaimReasons('NVDA pre-market: puts at 70% lean on the Put Floor $135 defense', f), []);
    assert.ok(quoteLevelClaimReasons('NVDA pre-market: the stock sits at Put Floor $135, positive gamma', f).length > 0);
    // 쪽 말 뒤의 «에서»(«Put Floor $135 위에서»)는 위치 주장이 아니다
    assert.deepEqual(quoteLevelClaimReasons('NVDA 장전 Put Floor $135 위에서 양감마가 변동을 완충하는 자리', f), []);
    // 쪽 주장(주가가 Put Floor $135 위)은 이 검사가 아니라 쪽 검사가 본다 — 사실과 맞으면 통과
    assert.deepEqual(quoteLevelClaimReasons('NVDA 장전 주가가 Put Floor $135 위에서 양감마가 변동을 완충하는 자리', f), []);
    // 가격이 실제로 그 레벨에 있는(at) 사실이면 «같은 자리»는 참
    const atF = buildLineFacts('NVDA', { ...row, extendedPrice: 135 }, now)!;
    assert.equal(atF.sides.pf, 'at');
    assert.deepEqual(quoteLevelClaimReasons('NVDA 장전 주가는 Put Floor $135와 같은 자리', atF), []);
});
test('B 판: «다음 시험대»가 앞에서 말한 레벨과 같으면 거절(12/4 COIN), 다른 레벨·옛 판은 해당 없음', () => {
    const fb = { ...f, insightVariant: 'b' as const };
    const rep = 'NVDA 장전, Gamma Flip $140 위라 다음 시험대는 Gamma Flip $140';
    const repEn = 'NVDA pre-market: above Gamma Flip $140, so the next test is Gamma Flip $140';
    const diff = 'NVDA 장전, Gamma Flip $140 위라 딜러 헤지가 변동을 누르는 구간, 다음 시험대는 Put Floor $135';
    assert.ok(checkWatchlistV3Insight(rep, 'ko', fb, now).includes('insight:repeat-level'));
    assert.ok(checkWatchlistV3Insight(repEn, 'en', fb, now).includes('insight:repeat-level'));
    assert.ok(!checkWatchlistV3Insight(diff, 'ko', fb, now).includes('insight:repeat-level'));
    assert.ok(!checkWatchlistV3Insight(rep, 'ko', f, now).includes('insight:repeat-level'));
});
test('B 판: 해석에 장외 비중 금지(칩 줄은 허용) · 옛 판은 해당 없음', () => {
    const fb = { ...f, insightVariant: 'b' as const };
    const t = 'NVDA 장전, 장외 비중 38.5%라 현물 쪽 매물이 많은 구간, 다음 시험대는 Put Floor $135';
    assert.ok(checkWatchlistV3Insight(t, 'ko', fb, now).includes('insight:offex'));
    assert.ok(checkWatchlistV3Insight('NVDA pre-market: off-exchange 38.5% keeps spot demand firm', 'en', fb, now).includes('insight:offex'));
    assert.ok(!checkWatchlistV3Insight(t, 'ko', f, now).includes('insight:offex'));
    assert.doesNotMatch(WL_V3_SYSTEM_B, /calls\/puts share or off-exchange share/);
});
console.log(`${n} passed`);
