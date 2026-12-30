import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveDirection, REVIEW_SYSTEM, type MoveFacts } from '../src/lib/ai/watchlistMove';
import { checkMove, groupExplains } from '../src/lib/ai/watchlistMoveGuard';
import { memoryStore } from '../src/lib/ai/llmStore';

const redis = require.resolve('../src/services/redisClient');
require.cache[redis] = { id: redis, filename: redis, loaded: true, exports: {
    mgetFromCacheStrict: async () => [null, null], setInCache: async () => true,
} } as NodeModule;
const { decideMove, statedCauses } = require('../src/services/watchlistMoveShadow') as typeof import('../src/services/watchlistMoveShadow');

function facts(ticker: string, change: number, title: string, source = 'Benzinga', date = '2026-12-30'): MoveFacts {
    return { ticker, change, session: 'closed', date, market: null, sector: null, releaseAt: null,
        start: Date.parse(date + 'T09:00:00Z'), end: Date.parse(date + 'T21:00:00Z'),
        articles: [{ title, source, publishedAt: date + 'T18:00:00Z', via: 'ticker' }] };
}
const gemini = 'Google Confirms Gemini Code Theft — Why Are Palo Alto Networks and Crowdstrike Rallying';
const midcap = 'Stock Market Today, Dec. 29: IonQ Jumps on S&P MidCap 400 Inclusion';
const question = 'Why Is IonQ Stock Rising on Wednesday?';

test('12/29·30 실제 제목의 종목과 방향, 기존 연결어 회귀', () => {
    for (const [ticker, change, title] of [
        ['CRWD', 6.3, gemini], ['PANW', 5.2, gemini],
        ['MRNA', 6.9, 'Why Moderna (MRNA) Stock Is Up Today: Appeals Court Spares $1.3B Patent Payment'],
        ['IONQ', 3.2, 'IonQ Shares Edge Higher Following Inclusion in S&P MidCap 400 Index'],
        ['CRWD', 1.5, 'CrowdStrike Stock Gains amid Wyoming Cyber Emergency'],
        ['NET', 1, 'Cloudflare shares gain 1% as $8.6 billion AI deal and cyber threats boost momentum'],
        ['MU', -4.5, 'Micron shares fall as export rules and CXMT delisting weigh'],
        ['ZS', 1.3, "Okta Inc. shares rose Tuesday as cybersecurity stocks climbed following Google's disclosure of a hack on its Gemini testing system."],
    ] as const) assert.deepEqual(statedCauses(facts(ticker, change, title)), [1], title);
});

test('사건 앞뒤, 하락, 복수 주어, 방향과 시각', () => {
    for (const title of ['Court rejects appeal — Why is Nvidia stock falling today?',
        'Why Nvidia is falling: Court rejects appeal', 'Why Nvidia and AMD are sliding: Export ban takes effect']) {
        const f = facts('NVDA', -3, title);
        assert.deepEqual(statedCauses(f), [1], title);
        assert.deepEqual(statedCauses({ ...f, change: 3 }), [], title);
        assert.deepEqual(statedCauses({ ...f, start: f.end }), [], title);
    }
    const zs = { ...facts('ZS', 6.3, gemini), sector: { symbol: 'HACK', change: 4.73 } };
    assert.equal(groupExplains(zs, gemini), true);
    assert.equal(moveDirection('ZS', gemini, zs.change, 'sector', zs.date), false);
    assert.deepEqual(statedCauses(zs), []);
});

test('빈 질문, 요일, 의견, 다른 주어·방향과 기간은 재질문 근거가 아니다', () => {
    for (const [ticker, change, title] of [
        ['PANW', 5.2, 'Why is Palo Alto Networks stock surging today?'],
        ['ZS', 6.3, 'Why is Zscaler stock up 5.1% today?'],
        ['IONQ', 3.2, question],
        ['CRWD', 6.3, 'Up 140%, Why CrowdStrike Stock Could Keep Rising In 2027'],
        ['IONQ', 3.2, 'Why IonQ Looks Like the Quantum Stock to Own as It Joins the S&P MidCap 400'],
        ['CRWD', -6.3, gemini], ['GOOGL', 1, gemini],
        ['NVDA', 3, 'Why Nvidia is rising: ...'],
        ['NVDA', 3, 'Why Nvidia is rising: My opinion on AI'],
        ['NVDA', 3, 'Why Nvidia is rising: Should You Buy?'],
        ['NVDA', 3, 'Nvidia wins contract — Why is AMD stock rising?'],
        ['NVDA', 3, 'Why AMD is rising: Nvidia rises on chip deal'],
        ['NVDA', 3, 'New chip deal — Why is Nvidia revenue rising?'],
        ['NVDA', 3, 'New chip deal — Why is Nvidia stock rising this week?'],
        ['NVDA', 3, 'New chip deal — Why is Nvidia stock rising after hours?'],
    ] as const) assert.deepEqual(statedCauses(facts(ticker, change, title)), [], title);
});

function inclusion(en: string, ko = en, ja = en) {
    return { cause: 'company', evidence: [1], en: 'IonQ rose on news it is joining the ' + en + ' index.',
        ko: '아이온큐는 ' + ko + ' 지수 편입 소식에 상승했습니다.', ja: 'IonQは' + ja + 'への組み入れを受けて上昇しました。' };
}
const ionq = inclusion('S&P MidCap 400', 'S&P 미드캡 400');
const indexFacts = facts('IONQ', 8.4, midcap, 'Yahoo Finance', '2026-12-29');
function verdict(f: MoveFacts, line: object) {
    const c = checkMove(JSON.stringify(line), f);
    return c.ok ? 'pass' : c.reason;
}
test('선두 인용에서 확인한 지수 이름만 세 언어에서 허용', () => {
    assert.equal(verdict(indexFacts, ionq), 'pass');
    for (const [name, ko, ja] of [
        ['S&P 500', 'S&P500', 'S&P500'], ['S&P SmallCap 600', 'S&P 스몰캡 600', 'S&P スモールキャップ 600'],
        ['Nasdaq-100', '나스닥 100', 'ナスダック100'], ['Russell 1000', '러셀 1000', 'ラッセル1000'],
        ['Russell 2000', '러셀 2000', 'ラッセル2000'], ['Russell 3000', '러셀 3000', 'ラッセル3000'],
    ]) {
        const f = facts('IONQ', 3.2, 'IonQ rises on inclusion in the ' + name + ' index');
        assert.equal(verdict(f, inclusion(name.replace('-', ' '), ko, ja)), 'pass', name);
        assert.equal(verdict(f, ionq), 'number', name);
    }
});
test('지수 이름 뒤에 주·shares 같은 말이 이어져도 지수 이름이다', () => {
    const f = facts('IONQ', 3.2, 'IonQ rises as S&P 500 shares rally on Fed rate cut');
    assert.equal(verdict(f, { ...ionq, en: 'IonQ rose as S&P 500 shares climbed on a Fed rate cut.',
        ko: '아이온큐는 연준 금리 인하에 S&P 500 주요 종목과 함께 상승했습니다.', ja: 'IonQはFRBの利下げを受けてS&P 500 株とともに上昇しました。' }) === 'number', false);
});

test('지수와 같은 가격·수량, 부분 일치, 다른 제목에서 빌린 지수는 차단', () => {
    const f = facts('IONQ', 3.2, question);
    assert.equal(verdict({ ...f, articles: [...f.articles, ...indexFacts.articles] }, ionq), 'number');
    assert.equal(verdict(facts('IONQ', 3.2, 'IonQ rises after winning a $400 contract'), ionq), 'number');
    assert.equal(verdict(facts('IONQ', 3.2, 'IonQ rises on S&P MidCap 4000 inclusion'), ionq), 'number');
    for (const patch of [
        { en: ionq.en.replace('S&P MidCap 400 index', '$400 deal') },
        { en: ionq.en.replace('400', '400%') }, { en: ionq.en.replace('400', '400 million') },
        { ko: ionq.ko.replace('S&P 미드캡 400', '400주') }, { ja: ionq.ja.replace('400', '400ドル') },
        { ko: ionq.ko.replace('400', '400 및 러셀 2000') }, { en: ionq.en.replace('rose', 'rose 3%') },
    ]) assert.equal(verdict(indexFacts, { ...ionq, ...patch }), 'number', JSON.stringify(patch));
});

test('재질문 후에도 출처·검토 유지, 지수 없는 신뢰 제목에 숫자를 반복하면 FOCUS 한 번으로 종료', async () => {
    const line = { cause: 'company', evidence: [1], en: 'CrowdStrike rose after Google confirmed the theft of Gemini code.',
        ko: '구글이 제미나이 코드 도난을 확인한 뒤 크라우드스트라이크가 올랐습니다.',
        ja: 'グーグルがジェミニのコード盗難を確認した後、クラウドストライクが上昇しました。' };
    const f = facts('CRWD', 6.3, gemini);
    assert.equal(verdict(f, line), 'pass');
    assert.equal(verdict(facts('CRWD', 6.3, gemini, 'Unknown Wire'), line), 'publisher');
    const none = { cause: 'none', evidence: [], en: '', ko: '', ja: '' };
    const review = { supported: true, one_event: true, today: true, fresh: false, direction_ok: true,
        same_meaning: true, ko_natural: true, ja_natural: true, reason: '전날 보도' };
    const play = async (view: MoveFacts, answers: object[]) => {
        const calls: { stated?: number[]; focus?: number; titles?: string[] }[] = [];
        const decision = await decideMove(view, view.end, memoryStore(), async () => true, async (system, input) => {
            calls.push(input);
            return { raw: JSON.stringify(system === REVIEW_SYSTEM ? review : answers.shift()) };
        });
        return { calls, reason: decision.status === 'none' ? decision.reason : 'pass' };
    };
    const retry = await play(f, [none, line, none]);
    assert.deepEqual(retry.calls[1].stated, [1]);
    assert.deepEqual(retry.calls[2].titles, [gemini]);
    assert.equal(retry.reason, 'review-fresh');
    const lead = facts('CRWD', 6.3, 'Why Cybersecurity Stocks Okta, CrowdStrike and Palo Alto Are Climbing Wednesday, and What Wall Street Sees Next', 'TipRanks');
    const mixed = await play({ ...f, articles: [...lead.articles, ...f.articles] },
        [{ ...line, evidence: [1, 2] }, { ...line, evidence: [2] }]);
    assert.deepEqual(mixed.calls[2].stated, [2]);
    assert.deepEqual(mixed.calls[3].titles, [gemini]);
    assert.equal(mixed.reason, 'review-fresh');
    const failed = await play(facts('IONQ', 3.2, question), [ionq, ionq]);
    assert.deepEqual(failed.calls.map(c => c.focus), [undefined, 1]);
    assert.equal(failed.reason, 'number');
});

test('12/30 실제 탈락: 고유명사 많은 문장, 코로나19, 한 매체 인용의 확인 기사', async () => {
    const spcx = { cause: 'company', evidence: [1],
        en: "SpaceX fell after a report that its engineers used Anthropic's Claude to train Grok, with Anthropic cutting off access.",
        ko: 'SpaceX 주가는 엔지니어들이 Anthropic의 Claude로 Grok을 훈련했다는 보도 이후 하락했습니다. Anthropic이 접근을 차단한 것으로 전해졌습니다.',
        ja: 'SpaceXの株価は、エンジニアがAnthropicのClaudeを使ってGrokを訓練したとの報道を受けて下落しました。Anthropicが利用を遮断したと伝えられています。' };
    const grok = facts('SPCX', -2.3, "SpaceX Stock Falls on Report Engineers Trained Grok with Anthropic's AI");
    const r = checkMove(JSON.stringify(spcx), grok);
    assert.ok(r.ok && r.line.ko.endsWith('하락했습니다.') && !/차단/.test(r.line.ko));
    // 이름이 아닌 영어 글은 여전히 막는다
    assert.equal(checkMove(JSON.stringify({ ...spcx, ko: 'SpaceX fell after a report that engineers trained Grok 하락했습니다.' }), grok).ok, false);

    const mrna = { cause: 'company', evidence: [1],
        en: 'Moderna rose after a federal appeals court eliminated a patent payout in a COVID vaccine case.',
        ko: '모더나는 연방 항소법원이 코로나19 백신 특허 배상 판결을 무효화한 뒤 올랐습니다.',
        ja: 'モデルナは、連邦控訴裁判所がコロナ19ワクチン特許の支払い判決を覆したことを受けて上昇しました。' };
    const court = 'Moderna Shares Rise as Federal Appeals Court Eliminates COVID Patent Payout';
    assert.equal(checkMove(JSON.stringify(mrna), facts('MRNA', 3.5, court)).ok, true);
    assert.equal(checkMove(JSON.stringify(mrna), facts('MRNA', 3.5, court.replace('COVID ', ''))).ok, true);
    const made = checkMove(JSON.stringify({ ...mrna, ko: mrna.ko.replace('배상', '19건 배상') }), facts('MRNA', 3.5, court));
    assert.ok(!made.ok && made.reason === 'number');

    const googl = { cause: 'company', evidence: [1], en: 'Alphabet fell after disclosing a theft of its Gemini code.',
        ko: '알파벳은 제미나이 코드 도난을 공개한 뒤 하락했습니다.', ja: 'アルファベットは、ジェミニのコード盗難を公表した後に下落しました。' };
    const one = facts('GOOGL', -1.3, 'Alphabet Stock Slips as FBI Probes Theft of Gemini 4 Code', 'GuruFocus');
    const add = (title: string, source: string): MoveFacts => ({ ...one, articles: [...one.articles, { ...one.articles[0], title, source }] });
    const why = (f: MoveFacts) => { const c = checkMove(JSON.stringify(googl), f); return c.ok ? c.cited.length : c.reason; };
    assert.equal(why(one), 'publisher');
    assert.equal(why(add('Google Stock Falls 1.6% as Alphabet Reports Gemini Theft', 'FinanceFeeds')), 2);
    assert.equal(why(add('Google Stock Falls 1.6% as Alphabet Reports Gemini Theft', 'GuruFocus')), 'publisher');
    assert.equal(why(add('Alphabet Stock Rises as Gemini Theft Contained', 'FinanceFeeds')), 'publisher');
    assert.equal(why(add('Google Stock Falls 1.6% on Antitrust Ruling', 'FinanceFeeds')), 'publisher');
});

test('같은 사건을 다른 낱말로 쓴 두 매체는 한 사건이다', () => {
    const line = { cause: 'sector', evidence: [1, 2], en: 'Rubrik rose with cybersecurity stocks after reports of a Google AI code theft.',
        ko: '루브릭은 구글 AI 코드 도난 보도 이후 사이버 보안주와 함께 올랐습니다.', ja: 'ルブリックは、グーグルのAIコード盗難の報道を受け、サイバーセキュリティ株とともに上昇しました。' };
    const f = facts('RBRK', 10.2, 'Rubrik (NYSE:RBRK) Stock Surges 11% Today as Cybersecurity Rally Extends After Alphabet Gemini Intrusion', 'kalkine.com');
    const two = (title: string): MoveFacts => ({ ...f, articles: [...f.articles, { ...f.articles[0], title, source: 'International Business Times Australia' }] });
    const why = (t: string) => { const c = checkMove(JSON.stringify(line), two(t)); return c.ok ? 'pass' : c.reason; };
    assert.equal(why('Rubrik Stock Surges Nearly 9% Above $162 as Investors Rush to Cyber Recovery Firms After Google AI Code Theft'), 'pass');
    assert.equal(why('Rubrik Stock Surges After Winning a Pentagon Contract'), 'unrelated-citation');
});
