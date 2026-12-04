// 뉴스 펄스 v3 — 지시·항목 검사(순수 함수). 실행: node -r ./scripts/offline-test-typescript.cjs tests/newsPulsePrompt.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { NEWS_PULSE_SYSTEM, NEWS_PULSE_SYSTEM_B, buildNewsPulseUser, checkPulseItem, checkPulseBatch, publicSource, pulseMarketFacts, pulseNumberSig, type PulseArticle } from '@/lib/ai/newsPulsePrompt';
import { morningMetrics } from '@/lib/ai/morningBriefingV2';
import { INDEX_NAMES } from '@/lib/ai/tacticalIndexFacts';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log(`ok ${name}`); };

const art: PulseArticle = { id: 'fmp-stock-abc123', title: 'Bloom Energy raises Q4 guidance to $1.2 billion on data-center demand', desc: 'Revenue rose 35% to $800 million; capacity target above 5 GW.', source: 'Reuters', publishedET: '10/24 08:10 ET', ageMin: 42 };
const facts = pulseMarketFacts(
    [{ id: 'nq', name: INDEX_NAMES.nq, kind: 'futures', chgPct: -0.08, asOfET: '2026-10-24 08:00 ET', sessionDate: null, basis: { ko: '정산 대비', en: 'vs prior settlement near previous cash close', ja: '清算値比' } }],
    morningMetrics({ us10y: { level: 5.0, bp: 4 }, oil: { level: 103.27, chgPct: 3.82 }, vix: 19.45 }),
);
const good = {
    id: art.id, headline: 'Bloom Energy raises Q4 guidance',
    summaryKR: '블룸 에너지가 데이터센터 수요를 이유로 4분기 가이던스를 12억 달러로 높였고, 매출은 35% 늘어난 8억 달러입니다.',
    summaryEN: 'Bloom Energy raised Q4 guidance to $1.2 billion on data-center demand, with revenue up 35% to $800 million.',
    summaryJP: 'ブルーム・エナジーはデータセンター需要を理由に4Q見通しではなくガイダンスを12億ドルに引き上げ、売上高は35%増の8億ドルです。'.replace('見通しではなく', ''),
    analysisKR: '데이터센터 전력 수요가 분산형 발전 업체의 수주와 증설로 이어지는 구조라, 전력 인프라 종목의 실적 기대에 직접 닿습니다.',
    analysisEN: 'Data-center power demand flows into orders and capacity build-outs at distributed-generation suppliers, which ties directly into earnings expectations for power-infrastructure stocks.',
    analysisJP: 'データセンターの電力需要が分散型発電企業の受注と増設につながる構造で、電力インフラ銘柄の業績期待に直接結びついています。',
    category: 'SECTOR', impact: 'BULLISH', urgency: 4,
};

test('시장 사실 — 선물은 이름·현물/선물·기준을 단다(«NASDAQ 100» 만 넘기지 않는다)', () => {
    assert.match(facts[0], /^Nasdaq 100 futures -0\.08% \(futures; vs prior settlement/);
    assert.ok(facts.some(f => f === 'the 10-year Treasury yield: 5.00% (+4bp vs previous close)'));
});

test('지시 — IF→THEN·«주목할 필요» 요구가 없고 금지로 바뀌었다 · 기사 id 그대로', () => {
    assert.doesNotMatch(NEWS_PULSE_SYSTEM, /use "IF → THEN" format|~에 주목할 필요가 있습니다", "~할 가능성을 시사합니다/);
    assert.match(NEWS_PULSE_SYSTEM, /Never write IF\/THEN/);
    assert.match(NEWS_PULSE_SYSTEM, /Copy each selected article's "id" EXACTLY/);
    const u = buildNewsPulseUser([art], facts, '2026-10-24T12:52:00.000Z');
    assert.ok(u.includes('MARKET_FACTS: [') && u.includes('"publishedET":"10/24 08:10 ET"'));
});

test('선물 계약과 등락률이 같아도 기준 세 가지를 맞바꾸면 탈락한다', () => {
    const bases = [
        ['정규장 마감 시점의 같은 선물 가격 대비', 'versus the same futures at the cash close', '通常取引終了時の同じ先物価格比'],
        ['직전 선물 정산가 대비', 'versus prior futures settlement', '前回の先物清算値比'],
        ['현물지수 종가 대비', 'versus the cash index close', '現物終値比'],
    ];
    const render = ([ko, en, ja]: string[]) => ({
        summaryKR: `나스닥100 선물이 ${ko} 1.74% 하락했습니다.`,
        summaryEN: `Nasdaq 100 futures are down 1.74% ${en}.`,
        summaryJP: `ナスダック100先物は${ja}1.74%安です。`,
    });
    for (const ref of bases) {
        const correct = render(ref);
        const input = { ...art, title: correct.summaryEN, desc: '' };
        assert.deepEqual(checkPulseItem({ ...good, ...correct }, input, []).reasons, []);
        for (const wrong of bases.filter(b => b !== ref)) {
            for (const key of ['summaryKR', 'summaryEN', 'summaryJP'] as const) {
                const errors = checkPulseItem({ ...good, ...correct, [key]: render(wrong)[key] }, input, []).reasons;
                assert.deepEqual(errors, ['summary:futures-basis']);
            }
            assert.deepEqual(checkPulseItem({ ...good, ...render(wrong) }, input, []).reasons, ['summary:futures-basis']);
        }
    }
    const correct = render(bases[0]);
    const fact = 'Nasdaq 100 futures -1.74% (futures; vs same futures at 2026-12-03 cash close; as of 2026-12-03 18:05 ET)';
    const input = { ...art, title: 'Nasdaq 100 futures fall after hours', desc: '' };
    assert.deepEqual(checkPulseItem({ ...good, ...correct }, input, [fact]).reasons, []);
    assert.ok(checkPulseItem({ ...good, ...render(bases[1]) }, input, [fact]).reasons.includes('summary:futures-basis'));
    assert.ok(checkPulseItem({ ...good, ...correct, summaryJP: correct.summaryJP.replace('ナスダック100', 'S&P 500') }, input, [fact]).reasons.includes('summary:futures-basis'));
});

test('한 계약의 두 비교가 한 문장에 있을 때도 수치별 기준을 보존한다', () => {
    const item = { ...good, summaryEN: 'Nasdaq 100 futures fell 1.74% versus the same futures at the cash close and 0.52% versus prior settlement.',
        summaryKR: '나스닥100 선물은 정규장 마감 시점의 같은 선물 가격 대비 1.74%, 직전 정산가 대비 0.52% 하락했습니다.',
        summaryJP: 'ナスダック100先物は通常取引終了時の同じ先物価格比1.74%安、前回の清算値比0.52%安です。' };
    const input = { ...art, title: item.summaryEN, desc: '' };
    assert.deepEqual(checkPulseItem(item, input, []).reasons, []);
    const swap = item.summaryJP.replace('1.74%', 'x').replace('0.52%', '1.74%').replace('x', '0.52%');
    assert.ok(checkPulseItem({ ...item, summaryJP: swap }, input, []).reasons.includes('summary:futures-basis'));
});

test('루피와 에너지 동행 기사 및 A/B 지시 범위', () => {
    const input = { ...art, title: 'Indian rupee falls while energy prices rise', desc: 'The report records both moves but does not measure capital flows.' };
    const rupee = { ...good, summaryKR: '인도 루피가 약세를 보인 가운데 에너지 가격이 올랐습니다.',
        summaryEN: 'The Indian rupee weakened as energy prices rose.', summaryJP: 'インドルピーが下落する中、エネルギー価格が上昇しました。',
        analysisKR: '두 가격이 엇갈렸으며 기사에서 자금 이동은 측정하지 않았습니다.',
        analysisEN: 'The two prices diverged and the article gives no measure of capital flows.',
        analysisJP: '両者の価格は異なる方向に動き、記事では資金移動を計測していません。' };
    assert.deepEqual(checkPulseItem(rupee, input, facts).reasons, []);
    assert.match(NEWS_PULSE_SYSTEM, /A valuation measure is distinct from a price level. One currency is one currency/);
    assert.match(NEWS_PULSE_SYSTEM_B, /transmission channel supported by the article.*only co-movement/);
    assert.equal(createHash('sha256').update(NEWS_PULSE_SYSTEM.replace(/  · Keep the observed subject[^\n]*\n/, '')).digest('hex'),
        '719c855261b6a8824e671def6b52b69d69ea398fa45c12bf3d0e9fdda044dc0b');
});
test('출처 칸 — 내부 공급사 이름은 비운다', () => {
    assert.equal(publicSource('FMP'), '');
    assert.equal(publicSource('fmp-stock'), '');
    assert.equal(publicSource('Reuters'), 'Reuters');
});

test('정상 항목 통과', () => {
    assert.deepEqual(checkPulseItem(good, art, facts).reasons, []);
});

test('조건·예측·독자 할 일 해석은 탈락(옛 운영 120건 중 115건의 말투)', () => {
    const bad = { ...good, analysisKR: '만약 AI 데이터센터 전력 수요가 확대된다면, 분산형 발전 업체의 실적이 개선될 수 있습니다.' };
    assert.ok(checkPulseItem(bad, art, facts).reasons.includes('analysisKR:conditional-or-forecast'));
    const bad2 = { ...good, analysisEN: 'IF data-center demand persists, THEN power stocks may re-rate.' };
    assert.ok(checkPulseItem(bad2, art, facts).reasons.includes('analysisEN:conditional-or-forecast'));
    const bad3 = { ...good, analysisJP: 'もしデータセンター需要が続けば、電力株の再評価が予想されます。' };
    assert.ok(checkPulseItem(bad3, art, facts).reasons.includes('analysisJP:conditional-or-forecast'));
    const todo = { ...good, analysisKR: '전력 인프라 종목의 밸류에이션이 이미 반영됐는지 점검할 필요가 있습니다.' };
    assert.ok(checkPulseItem(todo, art, facts).reasons.includes('analysisKR:conditional-or-forecast'));
});

test('지어낸 숫자·id 불일치·언어 혼입·3언어 숫자 불일치는 탈락', () => {
    assert.ok(checkPulseItem({ ...good, summaryEN: good.summaryEN.replace('35%', '45%') }, art, facts).reasons.some(r => r.startsWith('summaryEN:number')));
    assert.deepEqual(checkPulseItem(good, undefined, facts).reasons, ['pulse:id-mismatch']);
    assert.ok(checkPulseItem({ ...good, summaryKR: 'Bloom Energy raised guidance to $1.2 billion and revenue grew 35%.' }, art, facts).reasons.includes('summaryKR:script'));
    assert.ok(checkPulseItem({ ...good, summaryJP: good.summaryJP.replace('、売上高は35%増の8億ドルです', 'です') }, art, facts).reasons.includes('summary:cross-numbers'));
});

test('배열 — 80% 이상 통과해야 응답을 쓴다 · 중복 id 탈락', () => {
    const ok = checkPulseBatch(JSON.stringify([good]), [art], facts);
    assert.ok(ok.ok, JSON.stringify(ok.reasons));
    const dup = checkPulseBatch(JSON.stringify([good, good]), [art], facts);
    assert.ok(!dup.ok);
    assert.ok(!checkPulseBatch('not json', [art], facts).ok);
    // 적격 기사 0건([])은 정상 — 다음 단을 부르지 않는다 · 라우트는 v3 실패 때 원문 대체 항목을 저장하지 않는다(관문 10250319)
    assert.ok(checkPulseBatch('[]', [art], facts).ok);
    // 범위 금액을 정확히 풀어 쓰면 통과(관문 10250345 ②)
    const rangeArt = { ...art, desc: 'Capex guidance of $10-$12 billion for next year.' };
    const rangeItem = { ...good, summaryKR: '블룸 에너지는 내년 설비투자 가이던스를 100억~120억 달러로 제시했습니다.', summaryEN: 'Bloom Energy guided capex of $10-$12 billion for next year.', summaryJP: 'ブルーム・エナジーは来年の設備投資見通しではなく計画を100億～120億ドルと示しました。'.replace('見通しではなく', '') };
    assert.ok(!checkPulseItem(rangeItem, rangeArt, facts).reasons.some(r => /number/.test(r)), JSON.stringify(checkPulseItem(rangeItem, rangeArt, facts).reasons));
    for (const [src0, ko0, en0, ja0] of [['Backlog of $1.2bn.', '수주잔고는 12억 달러입니다.', 'Backlog is $1.2bn.', '受注残は12億ドルです。'], ['Capex of $1,000–$1,200 million.', '설비투자는 10억~12억 달러입니다.', 'Capex is $1,000–$1,200 million.', '設備投資は10億～12億ドルです。']]) {
        const it = { ...good, summaryKR: `블룸 에너지 ${ko0}`, summaryEN: `Bloom Energy: ${en0}`, summaryJP: `ブルーム・エナジーの${ja0}` };
        const r = checkPulseItem(it, { ...art, desc: src0 }, facts).reasons.filter(x => /number|amount/.test(x));
        assert.deepEqual(r, [], src0);
    }

    const src = fs.readFileSync(path.join(__dirname, '../src/app/api/guardian/news-digest/route.ts'), 'utf8');
    assert.match(src, /let parsed = parsePulseArray\(bedrockResult\.text, v3\);/);
    assert.match(src, /if \(v3\) return \[\];\n\s+\/\/ Fallback: return raw top items without AI/);
    // 운영 코드에는 비교 드라이런이 없다(비교는 preview 배포에서 마침, 관문 10250424) · 회계연도 표기는 3언어 서명 밖
    assert.doesNotMatch(src, /dryCompare|dry'\) === 'compare'/);
    assert.deepEqual(pulseNumberSig('FY2027 guidance'), pulseNumberSig('2027회계연도 가이던스'));
    assert.deepEqual(pulseNumberSig('2027年度の見通し'), []);
    // 한·일 지수 이름 속 100 은 숫자 근거 대상이 아니다
    const ndx = { ...art, title: 'Nasdaq 100 futures edge down 0.08% as yields rise', desc: '' };
    const ndxItem = { ...good, summaryKR: '나스닥100 선물이 금리 상승 속에 0.08% 내렸습니다.', summaryEN: 'Nasdaq 100 futures edged down 0.08% as yields rose.', summaryJP: 'ナスダック100先物は金利上昇の中で0.08%下落しました。' };
    assert.ok(!checkPulseItem(ndxItem, ndx, facts).reasons.some(r => /summary(KR|JP):number/.test(r)), JSON.stringify(checkPulseItem(ndxItem, ndx, facts).reasons));
    const nk = { ...art, title: 'Nikkei 225 rises 1% while the Dow 30 slips 0.5%', desc: '' };
    const nkItem = { ...good, summaryKR: '닛케이225는 1% 올랐고 다우30은 0.5% 내렸습니다.', summaryEN: 'The Nikkei 225 rose 1% while the Dow 30 slipped 0.5%.', summaryJP: '日経225は1%上昇し、ダウ30は0.5%下落しました。' };
    assert.ok(!checkPulseItem(nkItem, nk, facts).reasons.some(r => /summary/.test(r)), JSON.stringify(checkPulseItem(nkItem, nk, facts).reasons));
});

test('라우트 배선 — v3 항목 검사로 거르고, 원문 id 가 없으면 다른 기사(articles[i])에 붙이지 않는다', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/app/api/guardian/news-digest/route.ts'), 'utf8');
    assert.match(src, /validate: v3 \? \(text: string\) => checkPulseBatch\(text, pulseInputs, marketFacts\) : newsDigestGate/);
    assert.match(src, /const matchedArticle = v3 \? articles\.find\(a => String\(a\.id\) === String\(item\.id\)\) : \(articles\.find\(a => a\.id === item\.id\) \|\| articles\[i\]\)/);

});

console.log(`newsPulsePrompt: ${passed} passed`);

// ★12/4 운영 재생 오탐: 기준을 정규식이 못 읽는 표현(현금장 종가·the cash close)으로 쓴 언어는 충돌이 아니다
{
    const { futuresBasisMatches } = require('../src/lib/news/pulseFuturesBasis');
    assert.equal(futuresBasisMatches([
        'Nasdaq 100 futures는 현금장 종가 대비 1.87% 하락했고, AI 투자 우려를 키웠습니다.',
        'Nasdaq 100 futures fell 1.87% versus the cash close as AI investment concerns revived.',
        'Nasdaq 100 futuresは現物市場の終値比で1.87%下落しました。',
    ], '', []), true);
    console.log('newsPulsePrompt: 1204 운영 오탐 회귀 ok');
}
