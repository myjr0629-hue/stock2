// 고정 시장 재료로 프롬프트·가드·관리자 dry를 재생한다.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTacticalPrompt, checkTacticalOutput } from '../src/lib/ai/tacticalPrompt';
import { buildPickV2Prompt, systemFor, checkPickV2Why } from '../src/lib/ai/todayPicksV2';
import { forecastHits } from '../src/lib/ai/trustLayer';
import type { EconFacts } from '../src/lib/todayPicks/types';

const { context } = JSON.parse(readFileSync('tests/fixtures/tactical-story/post-1030.json', 'utf8'));
const prompt = buildTacticalPrompt(context, 'ko', 'b');
const tactical = [
    '10/30(금) 정규장에서 나스닥 종합은 2.9%, S&P500은 1.8% 동반 하락했고, 지금 종가 이후 선물 변화는 미확인입니다.',
    '기술주 급락을 다룬 10/30(금) 16:08 ET 보도와 맞물려 공포·탐욕 지수 26도 주가와 심리가 함께 약한 모습임을 보여 줍니다.',
    '시장 건강도(RLSI 30.8)가 약해 반등을 받칠 힘이 부족하고, 옵션 포지션(GEX +8)은 중립이라 흔들림을 완충하지도 증폭하지도 않습니다.',
    '다음 시험대는 S&P 500 옵션 지지선 7500으로, 지키면 하단 방어가 유지되는지, 이탈하면 그 방어가 약해졌는지가 쟁점입니다.',
].join(' ');
assert.match(prompt, /only a supplied gamma flip marks a change/);
assert.deepEqual(checkTacticalOutput(tactical, 'ko', prompt), []);
assert.ok(checkTacticalOutput(tactical.replace('쟁점입니다', '쟁점이니 매수하세요'), 'ko', prompt).includes('tactical:advice'));
assert.ok(forecastHits(tactical.replace('쟁점입니다', '쟁점이며 주가는 상승할 것입니다'), 'ko').length);
assert.ok(checkTacticalOutput(tactical.replace('7500', '9999'), 'ko', prompt).includes('tactical:number'));

const event: EconFacts = { kind: 'econ', event: 'Nonfarm Payrolls', utcMs: Date.parse('2026-12-04T13:30:00Z'),
    etDate: '2026-12-04', etTime: '08:30', estimate: 90000, previous: 165000, unit: null, alsoCount: 0 };
const pick = { ko: '두 기준 사이면 고용 증가가 둔화돼도 시장 합의치는 웃돕니다',
    en: 'Between the two marks, job gains beat consensus even as hiring slows.',
    ja: '両水準の間なら、雇用の伸びが鈍っても市場コンセンサスを上回ります。' };
const checkPick = (en: string) => checkPickV2Why(JSON.stringify({ ...pick, en }), '', event, 2026, '2026-12-03');
assert.match(buildPickV2Prompt('', event, '2026-12-03', undefined, 'b'), /two benchmarks/);
assert.match(systemFor(event, 'b'), /checkpoint/);
assert.match(systemFor(event, 'b'), /result between them.*which benchmark is higher.*Omit numbers/s);
assert.equal(checkPick(pick.en).ok, true, checkPick(pick.en).reasons.join(','));
for (const bad of ['Buy this stock now.', 'Stocks will rise after the release.', 'Consensus is 876K.']) {
    assert.equal(checkPick(bad).ok, false, bad);
}

// b5e0c1f54의 실제 출력 28개를 직렬화한 값. 프롬프트 바깥의 공백 하나도 잡는다.
const fixtureRows = JSON.parse(readFileSync('tests/fixtures/today-picks-v2/existing-model.json', 'utf8'));
fixtureRows.push({ ticker: '', etDate: '2026-12-03', facts: event });
const basePrompts = ['PRE', 'REG', 'POST', 'CLOSED'].flatMap(session => (['ko', 'en', 'ja'] as const)
    .map(locale => buildTacticalPrompt({ ...context, session }, locale)));
for (const row of fixtureRows) {
    const rule = '\nRefer to option expiry by its supplied calendar date or as the listed expiry. Never use a relative date or countdown.';
    const input = buildPickV2Prompt(row.ticker, row.facts, row.etDate, row.context);
    const hasExpiry = ['whale', 'gamma'].includes(row.facts.kind) || !!row.facts.impliedExpiry;
    assert.equal(input.includes(rule), hasExpiry);
    basePrompts.push(systemFor(row.facts), input.replace(rule, ''));
}
assert.equal(createHash('sha256').update(JSON.stringify(basePrompts)).digest('hex'),
    '55cc405b3dbe18f12a01e29647ce702ea03f58b932dd69458906a3ae8bc6edd0');

function mockModule(id: string, exports: unknown) {
    const filename = require.resolve(id);
    require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeModule;
}

async function dryRoutes() {
    const writes: string[] = [];
    const forbid = (key: string) => { writes.push(key); throw new Error('unexpected write'); };
    const core = { timestamp: context.asOf, market: { vix: context.vix, indexBasis: context.indexBasis },
        rlsi: { score: context.rlsiScore, session: 'POST' }, gammaShield: { gexIndex: context.gexIndex,
            gexLevel: context.gexLevel, supportWall: context.triggerSupport }, sectors: [], scheduledEvents: context.scheduledEvents };
    let value: unknown = null;
    let fail = false, pending = false, reads = 0;
    mockModule('@/services/redisClient', {
        getFromCache: async (key: string) => {
            reads++;
            if (pending) return new Promise(() => {});
            if (fail) throw new Error('read unavailable');
            if (key === 'gcore:v1') return core;
            return value;
        },
        setInCache: forbid, deleteFromCache: forbid,
    });
    mockModule('@upstash/redis', { Redis: class { set = forbid; del = forbid; } });
    mockModule('@/lib/sessionArchive', { saveSessionArchive: forbid });
    const { readPromptVariant } = await import('../src/lib/ai/promptVariant');
    for (const key of ['tp:prompt:b', 'tactical:prompt:b', 'close:gamma:b', 'news:pulse:b'] as const) {
        for (const [raw, want] of [[null, 'a'], [0, 'a'], [1, 'b'], ['on', 'b']] as const) {
            value = raw;
            assert.equal(await readPromptVariant(key), want);
        }
        fail = true;
        assert.equal(await readPromptVariant(key), 'a');
        fail = false;
    }
    pending = true;
    assert.equal(await readPromptVariant('tp:prompt:b'), 'a');
    pending = false;
    const { IntelligenceNode, _setModelCallerForTest } = await import('../src/services/guardian/intelligenceNode');
    let calls = 0;
    const prompts: string[] = [];
    _setModelCallerForTest(async opts => {
        calls++;
        assert.equal(opts.dryRun, true);
        prompts.push(opts.userPrompt);
        return { text: JSON.stringify({ ko: tactical, en: 'Bad draft.', ja: '仮。' }), model: 'fake', elapsedMs: 0, usedFallback: false };
    });
    // One accepted language must also bypass memory/Redis writes. A retry must return its real gate reasons.
    const rows = await IntelligenceNode.dryTactical({ ...context, vectors: [] }, 'b');
    assert.equal(rows.ko.ok, true, rows.ko.reasons.join(','));
    assert.equal(rows.en.ok, false);
    assert.equal(rows.en.text, 'Bad draft.');
    assert.ok(rows.en.reasons.length);
    assert.equal(calls, 2);
    const { GET } = await import('../src/app/api/debug/guardian/route');
    const { randomUUID } = await import('node:crypto');
    const secret = randomUUID();
    process.env.CRON_SECRET = secret;
    const send = (q: string, auth = true) => GET(new Request('http://localhost/api/debug/guardian?' + q,
        { headers: auth ? { authorization: 'Bearer ' + secret } : {} }));
    const before = reads;
    assert.equal((await send('dry=1&v=b', false)).status, 401);
    assert.equal((await send('dry=1&v=x')).status, 400);
    assert.equal(reads, before);
    let inputHash = '';
    for (const v of ['a', 'b']) {
        prompts.length = 0;
        const res = await send('dry=1&force=true&v=' + v);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.variant, v);
        assert.deepEqual(Object.keys(body.rows), ['ko', 'en', 'ja']);
        assert.ok(prompts.length);
        assert.ok(prompts.every(p => p.includes('Make it the headline') === (v === 'b')));
        if (inputHash) assert.equal(body.inputHash, inputHash);
        inputHash = body.inputHash;
    }
    fail = true;
    const count = calls;
    assert.equal((await send('dry=1&v=b')).status, 503);
    assert.equal(calls, count);
    assert.deepEqual(writes, []);
}

dryRoutes().catch(error => { console.error(error); process.exitCode = 1; });
