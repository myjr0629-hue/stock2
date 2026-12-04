import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimScreenView } from '../src/lib/app/screenView';
import { VIEW_SCREENS, etDay } from '../src/lib/app/funnelSchema';
import { assembleToday, type AssembleBroadIn } from '../src/lib/todayPicks/select';
import { appPickList, canReadWhy, FREE_PICK_COUNT } from '../src/lib/todayPicks/appList';
import { lastFourMoves } from '../src/lib/todayPicks/weeklyHistory';
import { earningsExpiry } from '../src/lib/todayPicks/view';
import { ruleTexts, viewOf } from '../src/lib/todayPicks/copy';
import { buildPickV2Prompt, checkPickV2Why } from '../src/lib/ai/todayPicksV2';
import type { Cand, EarnFacts, EconFacts, MoverFacts, WhaleFacts } from '../src/lib/todayPicks/types';
import { record, NOW } from './earningsScorecardFixture';

const day = '2026-11-30';
const next = '2026-12-01';
const event: EconFacts = { kind: 'econ', event: 'ISM Manufacturing PMI', utcMs: Date.parse(next+'T15:00:00Z'),
    etDate: next, etTime: '10:00', estimate: 49, previous: 48, unit: null, alsoCount: 0 };
const calendar: Cand<EconFacts> = { kind: 'econ', id: 'econ:ism', asOf: day, score: 0, ticker: '', facts: event };
const earn: Cand<EarnFacts> = { kind: 'earnings', ticker: 'E', score: 1, id: 'earnings:E', asOf: day,
    facts: { kind: 'earnings', date: '2026-12-04', hour: 'amc', etTime: null, impliedPct: 4, impliedExpiry: '2026-12-04', session: day } };
const empty: AssembleBroadIn = { earnings: [], whale: [], darkpool: [], gamma: [], mover: [] };
function mover(ticker: string): Cand<MoverFacts> {
    return { kind: 'mover', ticker, id: 'mover:'+ticker, score: 1, asOf: day, facts: {
        kind: 'mover', price: 150, changePct: 6, session: day, value: 5e9, earnings: null, news: null } };
}
function render(c: Cand) {
    const rt = ruleTexts(c.ticker, c.facts);
    return viewOf({ ...c, ...rt, why: rt.fallback, whyAi: false }, 'ko');
}
test('같은 NVDA 저장본을 만기 전날 23:59 ET·만기일 00:00 ET·만기 후에 읽는다', (t) => {
    const facts: WhaleFacts = { kind: 'whale', openedOn: '2026-12-02', notional: 99000, callPct: 100, jump: 10,
        best: { type: 'call', expiry: '2026-12-04', strike: 220, added: 90, oi: 100, notional: 1980000 } };
    const why = { ko: '12/4 만기가 하루 남은 NVDA $220 콜의 기존 미결제약정이 열 배 가까이 늘었습니다.',
        en: 'The 12/4 $220 call, expiring tomorrow, saw existing NVDA open interest grow nearly tenfold.',
        ja: '12/4満期で一日後に迫ったNVDAの220ドルコールで既存の建玉が約十倍に増えました。' };
    const want = { ko: why.ko.replace('만기가 하루 남은', '만기'), en: why.en.replace(', expiring tomorrow,', ''),
        ja: why.ja.replace('満期で一日後に迫った', '満期の') };
    const pick = { ...ruleTexts('NVDA', facts), id: 'whale:NVDA', kind: facts.kind, ticker: 'NVDA', asOf: facts.openedOn, facts, why, whyAi: true };
    const original = structuredClone(pick);
    const clock = t.mock.method(Date, 'now');
    for (const readAt of ['2026-12-03T23:59:00-05:00', '2026-12-04T00:00:00-05:00', '2026-12-05T10:00:00-05:00']) {
        clock.mock.mockImplementation(() => Date.parse(readAt));
        for (const loc of ['ko', 'en', 'ja'] as const) assert.equal(viewOf(pick, loc).why, want[loc]);
    }
    assert.deepEqual(pick, original);
    assert.equal(viewOf({ ...pick, why: { ...why, ko: '내일 만기인 콜의 미결제약정 증가' } }, 'ko').why, '12/4 만기인 콜의 미결제약정 증가');
    assert.equal(viewOf({ ...pick, why: { ...why, en: 'Open interest rose in the put expiring tomorrow.' } }, 'en').why, 'Open interest rose in the put expiring on 12/4.');
    const otherEvent = '실적 발표까지 하루 남은 콜옵션의 미결제약정이 늘었습니다.';
    assert.equal(viewOf({ ...pick, why: { ...why, ko: otherEvent } }, 'ko').why, otherEvent);
    for (const expiry of ['', '2026-02-30']) assert.equal(viewOf({ ...pick, facts: { ...facts, best: { ...facts.best, expiry } } }, 'ja').why, why.ja);
    assert.equal(viewOf({ ...pick, facts: event }, 'en').why, why.en);
    for (const variant of ['a', 'b'] as const) {
        const prompt = buildPickV2Prompt('NVDA', facts, '2026-12-03', undefined, variant);
        assert.match(prompt, /Never use a relative date or countdown/);
        assert.equal(prompt.includes('Carry no position across expiry'), variant === 'b');
    }
});
test('확인된 후보가 0~7개일 때 부족분을 만들지 않고 5개까지 채운다', () => {
    for (let n = 0; n <= 7; n++) {
        const rows = Array.from({ length: n }, (_, i) => mover('S'+i));
        const { items } = assembleToday({ ...empty, mover: rows }, null, {});
        assert.equal(items.length, Math.min(n, 5));
        assert.equal(new Set(items.map(x => x.ticker)).size, items.length);
    }
    const { items } = assembleToday({ ...empty, earnings: [earn], mover: [mover('A')] }, calendar, {});
    assert.deepEqual(new Set(items.map(p => p.kind)), new Set(['earnings', 'mover', 'econ']));
});
test('주간 실적·지표·등락·내 종목을 함께 표시하며 무료는 카드와 동일한 2건', () => {
    const { items, alternates } = assembleToday({ ...empty, earnings: [earn],
        mover: ['A','B','C','D','E','F','G','H','I','J'].map(mover) }, calendar, {});
    assert.ok(alternates.length > 2);
    const watch = alternates[alternates.length - 1].ticker;
    const view = { legacyIds: [], items: items.map(render), alternates: alternates.map(render), sel: 'broad1' as const, hasFinra: false, off: false };
    const selected = appPickList(view, [watch], event.utcMs - 1).items;
    assert.equal(selected.length, 5);
    assert.ok(selected.find(p => p.ticker === watch)?.watched);
    assert.ok(selected.some(p => p.kind === 'econ') && selected.some(p => p.kind === 'earnings'));
    assert.deepEqual(selected.filter((_, i) => canReadWhy(i, false, selected[i].id, view.legacyIds)), selected.slice(0, FREE_PICK_COUNT));
    assert.ok(selected.every((_, i) => canReadWhy(i, true, selected[i].id, view.legacyIds)));
    assert.ok(!appPickList(view, ['OTHER'], event.utcMs).items.some(p => p.watched || p.kind === 'econ'));
});
test('실적 최근 네 번은 각 발표 전 예상과 절대 등락을 비교한다. 누락·중복·다른 종목은 제외', () => {
    const entries = ['2026-10-13','2026-10-12','2026-10-09','2026-10-08'].map(date => ({ ticker: 'ACME', date, hour: 'bmo' as const }));
    const rows = entries.map((e, i) => record(e.ticker, 3, [-2, 4, 0, 3][i], 'fmp', e.date));
    const lastFour = lastFourMoves(entries, rows, NOW);
    assert.deepEqual(lastFour, { smaller: 2, larger: 1 }); // equal counts as neither.
    assert.equal(lastFourMoves(entries, rows.slice(1), NOW), undefined);
    assert.equal(lastFourMoves([entries[0], ...entries.slice(0, 3)], rows, NOW), undefined);
    assert.equal(lastFourMoves(entries, [{ ...rows[0], ticker: 'OTHER' }, ...rows.slice(1)], NOW), undefined);
    assert.match(ruleTexts('ACME', { ...earn.facts, lastFour }).what.ko, /±4.0%.*4번 중 2번 작게·1번 크게/);
    assert.doesNotMatch(ruleTexts('ACME', earn.facts).what.ko, /최근/);
});
test('실적·지표 입력과 세 언어 출구에서 근거 없는 숫자·정의·권유 차단', () => {
    assert.equal(earningsExpiry({ date: '2026-11-27', hour: 'amc' }), Date.parse('2026-11-27T18:00:00Z'));
    assert.equal(earningsExpiry({ date: '2026-11-30', hour: 'bmo', etTime: '08:10' }), Date.parse('2026-11-30T13:10:00Z'));
    const prompt = buildPickV2Prompt('', event, day);
    assert.match(prompt, /consensus.*49/); assert.match(prompt, /above the previous/);
    const lines = { ko: '시장 집계치는 직전 발표보다 높습니다', en: 'Consensus is above the previous reading', ja: '市場の集計値は前回の数値を上回っています' };
    const check = (extra: Partial<typeof lines>) => checkPickV2Why(JSON.stringify({ ...lines, ...extra }), '', event, 2026, day);
    assert.deepEqual(check({}).reasons, []);
    for (const extra of [{ en: 'Buy the stock before the release' }, { ja: '今すぐ買いましょう' }, { ko: '매수를 추천합니다' },
        { ko: '직전 발표보다 873% 높습니다' }, { en: 'This index is a measure of inflation' }, { ja: '物価の変化を示す指標です' }])
        assert.equal(check(extra).ok, false);
    const noPrice = { ...earn.facts, impliedPct: null, impliedExpiry: null };
    assert.match(buildPickV2Prompt('E', noPrice, day), /No options comparison available/);
});
test('항목 FACTS의 날짜·부호·단위만 허용하고 합의치 뒤 권유와 단정도 검사한다', () => {
    const f = { ...earn.facts, impliedPct: 13.7 };
    const lines = { ko: '12월 4일 실적에 ±13.7% 변동폭이 반영됐습니다',
        en: 'The 12/4 report has a priced range of 13.7%', ja: '４日の決算に１３．７％の値幅が織り込まれています' };
    const check = (patch: Partial<typeof lines>) => checkPickV2Why(JSON.stringify({ ...lines, ...patch }), 'E', f, 2026, day);
    assert.deepEqual(check({}).reasons, []);
    for (const [loc, value] of [['ko', '12월 30일에 실적을 발표합니다'], ['en', 'The report has a priced range of 13.71%'],
        ['ja', '決算には４％が織り込まれています'], ['ko', '발표 직후 1건이 있습니다'], ['en', 'The priced range is -13.7%']]) {
        assert.ok(check({ [loc]: value }).reasons.includes(loc + ':v2:numeric-event-line'));
    }
    const consensus = { ko: '시장 예상치 49는 이전 48보다 높습니다', en: 'The market forecast of 49 exceeds the prior 48',
        ja: '市場予想値の49は前回の48を上回っています' };
    const econ = (patch: Partial<typeof lines>) => checkPickV2Why(JSON.stringify({ ...consensus, ...patch }), '', event, 2026, day);
    assert.deepEqual(econ({}).reasons, []);
    for (const patch of [{ ko: '시장 예상치가 높아 주가가 오를 것입니다' }, { en: 'Buy before the market forecast is released' },
        { ja: '市場予想値から株を売りましょう' }, { en: 'The market forecast says prices will rise' }, { en: 'Consensus is 49 billion this month' },
        { ko: '합의치는 49%로 집계됐습니다' }])
        assert.equal(econ(patch).ok, false);
});
test('같은 저장소에서 화면별 ET 하루 1회. 언어·유입·세부경로 중복 배제', () => {
    const data = new Map<string,string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k,v); } };
    const before = etDay(new Date('2026-12-01T04:59:59Z')), after = etDay(new Date('2026-12-01T05:00:00Z'));
    for (const s of VIEW_SCREENS) {
        assert.equal(claimScreenView('/ko/app-view/'+s, before, store), s);
        assert.equal(claimScreenView('/ja/app-view/'+s+'/', before, store), null);
        assert.equal(claimScreenView('/en/app-view/'+s, after, store), s);
    }
    assert.equal(claimScreenView('/ko/app-view/guardian/news', after, store), null);
    assert.equal(claimScreenView('/ko/app-view/settings', after, store), null);
    assert.equal(data.size, 10);
});
