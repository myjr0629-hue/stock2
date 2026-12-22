/**
 * 제공자 사다리 — ①Anthropic 크레딧(Haiku 5.5) → ②Bedrock 5.5 → ③현행 Bedrock Haiku 4.5
 * (src/lib/ai/llmLadder.ts · llmRequest.ts · llmPricing.ts · awsSigV4.ts · bedrockClient.callBedrock)
 * 실행: node_modules/.bin/ts-node -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/llmLadder.test.ts
 *
 * 고정하는 것: 전환 조건(키 없음·월 상한·401/403·429·5xx·시간 초과·refusal·잘림·JSON 불가·가드 실패) · 프리필 제거 · temperature 제거 ·
 *   월 원장 · 허용 목록(비면 예전 그대로) · 킬 스위치 · 저장소 장애 무영향 · SigV4 서명(@smithy/signature-v4 와 대조).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { costOf, periodId, nextRenewal, overCap, LEDGER_CAP_USD } from '@/lib/ai/llmPricing';
import {
    shapeH55Body, h55MaxTokens, normalizeJsonText, parseMessageResponse, classifyHttpFailure, JSON_ONLY_INSTRUCTION,
} from '@/lib/ai/llmRequest';
import { signV4 } from '@/lib/ai/awsSigV4';
import { memoryStore, type LlmStore } from '@/lib/ai/llmStore';
import { adminAuthorized } from '@/lib/ai/adminAuth';
import { withFreshTier } from '@/lib/ai/freshTier';
import { _flushCreditAlertsForTest } from '@/lib/ai/creditAlert';
import { depthSuffixFor, A55S_MODEL } from '@/lib/ai/llmLadder';
import { DEPTH_CORE } from '@/lib/ai/depthDirective';
import { repairDroppedClosers } from '@/lib/ai/llmRequest';
import { summarizeCalls } from '@/lib/ai/llmStats';
import { evaluateOutput, waivedBySource, newsDigestGate, jsonKeysGate, triLangGate, textGate, collectLocaleStrings } from '@/lib/ai/ladderGates';
import { tickerNewsGate } from '@/lib/ai/tickerNewsGuard';
import {
    runLadder, LADDER_PURPOSES, TRACKED_PURPOSES, LLM_KEYS, LadderRungError, hourId, interpretGate, ladderStatus, purposeOfLabel,
    _resetLadderStateForTest, tierOfCall, type LadderDeps, type RungResult, type LegacyResult, type CallRecord,
} from '@/lib/ai/llmLadder';

const root = path.join(__dirname, '..');
let n = 0;
const t = async (name: string, fn: () => void | Promise<void>) => { _resetLadderStateForTest(); await fn(); n++; console.log('ok -', name); };

const ok = (text: string, extra: Partial<RungResult['parsed']> = {}): RungResult => ({
    modelUsed: 'claude-haiku-5-5',
    parsed: { text, stopReason: 'end_turn', refusalCategory: null, hadThinking: false, usage: { input: 1000, output: 500, cacheWrite: 0, cacheRead: 0 }, ...extra },
});
const legacyOk = (text = 'LEGACY'): (() => Promise<LegacyResult>) => async () => ({
    text, model: 'claude-haiku-4.5', priceModel: 'haiku-4.5', usage: { input: 1000, output: 500, cacheWrite: 0, cacheRead: 0 },
});
const req = (over: Record<string, unknown> = {}) => ({ purpose: 'FlowAI', system: 'SYS', userPrompt: 'USER', maxTokens: 1000, ...over }) as any;

interface Spy { a: number; b: number; bodies: any[]; keys: string[]; store: ReturnType<typeof memoryStore>; deps: Partial<LadderDeps> }
function mk(opts: {
    allow?: Record<string, any>; key?: string | undefined; aws?: boolean;
    a?: (n: number, c: any) => RungResult | Promise<RungResult>;
    b?: (n: number, v: string) => RungResult | Promise<RungResult>;
    store?: LlmStore & { data?: Map<string, any> };
    now?: () => number;
} = {}): Spy {
    const store = (opts.store as any) || memoryStore();
    store.data?.set('bedrock:off', '0');  // Exercise the explicitly enabled emergency path.
    const spy: Spy = { a: 0, b: 0, bodies: [], keys: [], store, deps: {} };
    spy.deps = {
        store,
        now: opts.now ?? (() => Date.UTC(2026, 9, 10, 12, 0, 0)),
        anthropicKey: () => ('key' in opts ? opts.key : 'sk-test'),
        openaiKey: () => undefined,
        hasAws: () => opts.aws !== false,
        allowlist: () => opts.allow ?? { FlowAI: {} },
        log: () => undefined,
        callAnthropic: async (c, key) => { spy.a++; spy.bodies.push(c.body); spy.keys.push(key); return (opts.a ?? (() => ok('A55')))(spy.a, c); },
        callBedrock55: async (v, c) => { spy.b++; spy.bodies.push(c.body); return (opts.b ?? (() => { throw new LadderRungError('access', 21600, 'denied'); }))(spy.b, v); },
    };
    return spy;
}
const records = (s: Spy): CallRecord[] => {
    const out: CallRecord[] = [];
    for (const [k, v] of s.store.data) if (k.startsWith('llm:calls:')) for (const x of v) out.push(JSON.parse(x));
    return out;
};

(async () => {
    await t('관리자 dry: 정상·폴백·모델 오류·캡처 활성에도 쓰기와 경보 0', async () => {
        const attempts: string[] = [];
        const forbid = async (key: string): Promise<never> => { attempts.push(key); throw Error('unexpected write'); };
        const store: LlmStore = { ...memoryStore(), get: async key => key === LLM_KEYS.capOn ? '1' : null,
            setEx: forbid, incrByFloat: forbid, rpush: forbid, lpushTrim: forbid, del: forbid };
        const s = mk({ store, allow: LADDER_PURPOSES });
        s.deps.alert = forbid;
        const dry = () => withFreshTier(() => runLadder(req({ purpose: 'TodayPicks', dryRun: true }), legacyOk(), s.deps));
        assert.equal((await dry()).provider, 'a55');
        s.deps.callAnthropic = async () => { throw new LadderRungError('credit', 600, 'offline'); };
        s.deps.openaiKey = () => 'offline';
        s.deps.callOpenAI = async () => ({ text: 'answer', stop: 'end_turn', usage: { input: 1000, output: 1000 } } as any);
        assert.equal((await dry()).provider, 'oa');
        s.deps.callOpenAI = async () => { throw new LadderRungError('rate', 600, 'offline'); };
        await assert.rejects(dry);
        await _flushCreditAlertsForTest();
        assert.deepEqual(attempts, []);
    });
    // ───────────── 순수 함수 ─────────────
    await t('단가: Haiku 5.5 입력 $0.10·출력 $0.50 / 백만 (프롬프트 100K 이하) · Haiku 4.5 는 $1/$5', () => {
        assert.ok(Math.abs(costOf({ input: 100_000, output: 1e6 }, 'haiku-5.5') - (0.01 + 0.5)) < 1e-9);
        assert.ok(Math.abs(costOf({ input: 1000, output: 500 }, 'haiku-5.5') - 0.00035) < 1e-12);
        assert.ok(Math.abs(costOf({ input: 1e6, output: 1e6 }, 'haiku-4.5') - 6) < 1e-9);
        assert.ok(Math.abs(costOf({ cacheRead: 50_000, cacheWrite: 50_000 }, 'haiku-5.5') - (50_000 * 0.125 + 50_000 * 0.01) / 1e6) < 1e-12);
        assert.equal(costOf(null, 'haiku-5.5'), 0);
    });
    await t('단가: 프롬프트 100K 초과는 긴 프롬프트 단가(입력 $0.50·출력 $2.50) — 캐시 읽기도 프롬프트 길이에 센다', () => {
        assert.ok(Math.abs(costOf({ input: 100_001, output: 1e6 }, 'haiku-5.5') - (100_001 * 0.5 / 1e6 + 2.5)) < 1e-9);
        assert.ok(Math.abs(costOf({ input: 50_000, cacheRead: 60_000 }, 'haiku-5.5') - (50_000 * 0.5 + 60_000 * 0.05) / 1e6) < 1e-9);
    });
    await t('원장 주기: 매월 6일(UTC)에 새 주기 — 10/10→2026-10 · 11/5→2026-10 · 11/6→2026-11 · 1/3→전년 12', () => {
        assert.equal(periodId(new Date(Date.UTC(2026, 9, 10))), '2026-10');
        assert.equal(periodId(new Date(Date.UTC(2026, 10, 5, 23, 59))), '2026-10');
        assert.equal(periodId(new Date(Date.UTC(2026, 10, 6, 0, 0))), '2026-11');
        assert.equal(periodId(new Date(Date.UTC(2027, 0, 3))), '2026-12');
        assert.equal(nextRenewal(new Date(Date.UTC(2026, 9, 10))).toISOString(), '2026-11-06T00:00:00.000Z');
        assert.equal(nextRenewal(new Date(Date.UTC(2026, 10, 2))).toISOString(), '2026-11-06T00:00:00.000Z');
    });
    await t('월 상한: $199 이상이면 넘김 · 미만이면 통과 (2026-10-10 대표 «남는 것 없이» 로 190 → 199)', () => {
        assert.equal(LEDGER_CAP_USD, 199);
        assert.equal(overCap(198.99), false); assert.equal(overCap(199), true); assert.equal(overCap(NaN), false);
    });
    await t('요청: temperature·top_p·top_k 키가 «없다» (Haiku 5.5 는 400) · 마지막 turn 은 user(프리필 없음)', () => {
        const b: any = shapeH55Body('claude-haiku-5-5', { system: 'S', userPrompt: 'U', maxTokens: 4000, jsonPrefill: true });
        for (const k of ['temperature', 'top_p', 'top_k']) assert.ok(!(k in b), k);
        assert.equal(b.messages.length, 1); assert.equal(b.messages[b.messages.length - 1].role, 'user');
        assert.deepEqual(b.output_config, { effort: 'low' });
        assert.ok(!('thinking' in b), '기본은 thinking 생략(적응형)');
    });
    await t('요청: 프리필 대신 지시로 JSON 요구 — jsonPrefill 이면 system 뒤에 형식 지시가 붙고, 아니면 그대로', () => {
        const j: any = shapeH55Body('m', { system: 'S', userPrompt: 'U', maxTokens: 100, jsonPrefill: true });
        assert.equal(j.system, 'S' + JSON_ONLY_INSTRUCTION); assert.ok(/first character of your reply must be "\{"/.test(j.system));
        const p: any = shapeH55Body('m', { system: 'S', userPrompt: 'U', maxTokens: 100 });
        assert.equal(p.system, 'S');
    });
    await t('요청: max_tokens 는 +30% +1024 (토큰화 증가·사고분), 상한 32,000 · thinking disabled 옵션 · effort 지정', () => {
        assert.equal(h55MaxTokens(4096), Math.ceil(4096 * 1.3) + 1024);
        assert.equal(h55MaxTokens(100000), 32000);
        assert.equal(h55MaxTokens(NaN), Math.ceil(4096 * 1.3) + 1024);
        const b: any = shapeH55Body('m', { system: 'S', userPrompt: 'U', maxTokens: 100, thinking: 'disabled', effort: 'medium' });
        assert.deepEqual(b.thinking, { type: 'disabled' }); assert.equal(b.output_config.effort, 'medium');
    });
    await t('응답: thinking 블록이 앞서도 text 블록만 이어 붙인다 · 펜스 제거 · usage 매핑 · refusal 사유', () => {
        const p = parseMessageResponse({
            content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: '```json\n{"a":1}\n```' }],
            stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 2, cache_read_input_tokens: 3 },
        });
        assert.equal(p.text, '{"a":1}'); assert.equal(p.hadThinking, true);
        assert.deepEqual(p.usage, { input: 10, output: 5, cacheWrite: 2, cacheRead: 3 });
        const r = parseMessageResponse({ content: [], stop_reason: 'refusal', stop_details: { category: 'general_harms' }, usage: { input_tokens: 4, output_tokens: 0 } });
        assert.equal(r.stopReason, 'refusal'); assert.equal(r.refusalCategory, 'general_harms'); assert.equal(r.text, '');
    });
    await t('JSON 정리: 앞 군말은 걷고 · 뒤 군말은 자르고 · JSON 아니면 실패', () => {
        assert.deepEqual(normalizeJsonText('{"a":1}'), { ok: true, text: '{"a":1}' });
        assert.deepEqual(normalizeJsonText('Here you go: {"a":1}'), { ok: true, text: '{"a":1}' });
        assert.deepEqual(normalizeJsonText('{"a":1} hope that helps'), { ok: true, text: '{"a":1}' });
        assert.equal(normalizeJsonText('sorry, I cannot').ok, false);
        assert.equal(normalizeJsonText('{"a":').ok, false);
    });
    await t('HTTP 분류: 401/403/404=접근(30분) · 크레딧 소진 문구=1시간 · 429=retry-after · 5xx=120초 · 그 외 400=닫지 않음', () => {
        assert.equal(classifyHttpFailure(401, 'x').kind, 'auth'); assert.equal(classifyHttpFailure(401, 'x').closeSec, 1800);
        assert.equal(classifyHttpFailure(403, 'x').kind, 'access');
        assert.equal(classifyHttpFailure(404, 'x').kind, 'access');
        const c = classifyHttpFailure(400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API"}}');
        assert.equal(c.kind, 'credit'); assert.equal(c.closeSec, 3600);
        assert.equal(classifyHttpFailure(429, '{"error_code":"enforced_spend_limit_reached"}').kind, 'credit');
        const r = classifyHttpFailure(429, 'rate', '17'); assert.equal(r.kind, 'rate'); assert.equal(r.closeSec, 17);
        assert.equal(classifyHttpFailure(429, 'rate').closeSec, 60);
        assert.equal(classifyHttpFailure(529, 'overloaded').kind, 'server'); assert.equal(classifyHttpFailure(503, '').closeSec, 120);
        const bad = classifyHttpFailure(400, 'temperature: only 1 allowed'); assert.equal(bad.kind, 'bad-request'); assert.equal(bad.closeSec, 0);
    });
    await t('SigV4: 우리 서명이 @smithy/signature-v4 의 서명과 같다 (Bedrock Mantle 호출용)', async () => {
        const { SignatureV4 } = require('@smithy/signature-v4');
        const { Sha256 } = require('@aws-crypto/sha256-js');
        const { HttpRequest } = require('@smithy/protocol-http');
        const now = new Date(Date.UTC(2026, 9, 10, 12, 34, 56));
        const body = JSON.stringify({ model: 'anthropic.claude-haiku-5-5', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] });
        const host = 'bedrock-mantle.us-east-1.api.aws';
        const mine = signV4({ method: 'POST', host, path: '/anthropic/v1/messages', body, region: 'us-east-1', service: 'bedrock-mantle',
            accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', now,
            headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' } });
        const signer = new SignatureV4({ credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }, region: 'us-east-1', service: 'bedrock-mantle', sha256: Sha256 });
        const signed = await signer.sign(new HttpRequest({ method: 'POST', protocol: 'https:', hostname: host, path: '/anthropic/v1/messages', headers: { host, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }, body }), { signingDate: now });
        const theirs = Object.fromEntries(Object.entries(signed.headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
        assert.equal(mine.authorization.split('Signature=')[1], theirs.authorization.split('Signature=')[1]);
        assert.equal(mine['x-amz-date'], theirs['x-amz-date']);
    });

    // ───────────── 사다리 ─────────────
    await t('허용 목록이 비면 예전 그대로 — ①② 를 한 번도 부르지 않고 legacy 만 실행한다', async () => {
        const s = mk({ allow: {} });
        const o = await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(o.text, 'OLD'); assert.equal(o.provider, 'legacy'); assert.equal(s.a, 0); assert.equal(s.b, 0);
        assert.equal(records(s)[0].v, 'legacy'); assert.equal(records(s)[0].p, 'FlowAI');
    });
    await t('운영 목록에서 UC와 Guardian Tactical만 OpenAI 우선이다', () => {
        assert.deepEqual(Object.keys(LADDER_PURPOSES), TRACKED_PURPOSES);
        assert.deepEqual(Object.keys(LADDER_PURPOSES).filter(k => LADDER_PURPOSES[k].openai?.primary).sort(), ['Guardian', 'UC']);
        assert.equal(LADDER_PURPOSES.UC.openai?.model, 'gpt-6-luna');
        assert.equal(LADDER_PURPOSES.UC.openai?.primaryWhen, undefined);
        assert.equal(LADDER_PURPOSES.Guardian.openai?.primaryWhen, 'Write a SIGNUM Tactical Insight');
        assert.equal(LADDER_PURPOSES.Guardian.openai?.primaryModel, 'gpt-6.1-terra');
        assert.equal(LADDER_PURPOSES.TickerNews.thinking, 'disabled');
        assert.ok(LADDER_PURPOSES.TickerNews.timeoutMs! <= 15_000, '종목 뉴스: ① 시간(14초) + Nova 가 라우트 한도(45초) 안');
        for (const off of ['WIM', 'Disclosures', 'IntelAnalysisLegacy']) assert.ok(off in LADDER_PURPOSES, off);   // IntelAnalysis 는 2026-10-12 aiq55 로 올라갔다(IntelAnalysisLegacy = aiq55:off 때 예전 그대로)
        assert.ok(TRACKED_PURPOSES.includes('IntelAnalysisLegacy') && LADDER_PURPOSES.IntelAnalysis.thinking === 'disabled' && LADDER_PURPOSES.IntelAnalysis.timeoutMs! <= 30_000);
        // CrossSector 만 예외(2026-10-24 장마감 리포트 v2, 출력 약 8천 토큰): 라우트 한도 300초·모델 예산 240초 안에서 ① 2회 + 현행 이어받기 60초
        for (const [k, v] of Object.entries(LADDER_PURPOSES)) assert.ok((v.timeoutMs ?? 30000) <= (k === 'CrossSector' ? 90_000 : 30000) && (v.effort ?? 'low') === 'low', k);
        assert.ok(LADDER_PURPOSES.CrossSector.timeoutMs! * 2 + 60_000 <= 240_000, '크로스섹터: ① 두 번 + 현행이 모델 예산 240초 안');
        { const r = fs.readFileSync('src/app/api/intel/cross-sector-brief/route.ts', 'utf8'); assert.match(r, /export const maxDuration = 300;/); assert.match(r, /timeoutMs: 240_000/); }
        assert.equal(LADDER_PURPOSES.UC.thinking, 'disabled'); assert.equal(LADDER_PURPOSES.NewsDigest.thinking, 'disabled'); assert.equal(LADDER_PURPOSES.UCTranslate.thinking, undefined);
        assert.ok(LADDER_PURPOSES.NewsDigest.timeoutMs! + 19_000 <= 45_000 + 1000, '뉴스 다이제스트: ① 시간 + 현행 나머지가 라우트 한도 안');
        // 10/10 저녁 전환 용도: 전부 사고 끔(적응형·중간 사고는 같은 표본에서 통과율이 같거나 낮고 느렸다) · ① 시간은 «현행이 이어받을 시간»을 남긴다(라우트 한도 안)
        for (const k of ['SectorHeadlines', 'MorningBriefing', 'EarningsBrief', 'IntelSnapshot', 'Guardian', 'GuardianTranslate', 'FlowAI', 'CrossSector', 'DeepAnalysis']) assert.equal((LADDER_PURPOSES as any)[k].thinking, 'disabled', k);
        // retries 는 «현행으로 넘길 수 없는» 용도만: 크로스섹터(현행이 한도 안에 못 끝난다) · 내 종목 AI 한 줄(크레딧 전용 — 현행 경로가 없다, 2026-10-12)
        assert.equal(LADDER_PURPOSES.CrossSector.retries, 2, '크로스섹터: ① 재시도 2회(예산 검사 안에서) — 현행 4.5 는 서빙 대상 아님'); assert.equal(LADDER_PURPOSES.WatchlistLine.retries, 1, '내 종목 AI 한 줄: 크레딧 전용'); assert.equal(LADDER_PURPOSES.TodayPicks.retries, 1, '오늘 볼 것 해설: 크레딧 전용');
        assert.deepEqual(Object.entries(LADDER_PURPOSES).filter(([, v]) => v.retries).map(([k]) => k).sort(), ['CrossSector', 'IntelAnalysis', 'MorningBriefing', 'TodayPicks', 'TodaySummaryEcon', 'WatchlistLine']);   // MorningBriefing: 10/25 v2 사실 계약 검사 — 크레딧 1회 재시도 · IntelAnalysis: 10/12 aiq55 — 3종목 중 1종목만 오는 경우 크레딧 재시도
        assert.ok(LADDER_PURPOSES.IntelSnapshot.timeoutMs! <= 14_000, '스냅샷: 라우트 30초 중 ① 14초 + 현행 이어받기 16초');
        assert.ok(LADDER_PURPOSES.EarningsBrief.timeoutMs! + 15_000 <= 40_000, '실적 브리핑: 라우트 40초 중 ① + 현행 15초');
        assert.ok(LADDER_PURPOSES.Guardian.timeoutMs! <= 14_000, '가디언: 첫 호출 32초 중 ① 14초 + 현행 이어받기 18초');
        for (const k of Object.keys(LADDER_PURPOSES)) assert.ok(TRACKED_PURPOSES.includes(k), `허용 목록 ${k} 는 추적 용도여야 한다`);
    });
    await t('retries: ① 가 JSON 깨짐이면 같은 ① 을 한 번 더(크로스섹터) — 두 번째가 통과하면 ① 로 끝, 현행·② 는 부르지 않는다', async () => {
        const s = mk({ allow: { FlowAI: { retries: 1 } }, a: (n) => (n === 1 ? ok('{"a":1}}') : ok('{"a":1}')) });
        const o = await runLadder(req({ expectJson: true }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55'); assert.equal(s.a, 2); assert.equal(s.b, 0);
        assert.deepEqual(o.trail, ['a55:json', 'a55:ok']);
        assert.ok(o.costUsd > 0 && records(s)[0].c > o.costUsd * 1.5, '실패한 첫 시도의 비용도 센다');
    });
    await t('retries: 두 번 다 깨지면 그때 현행으로 · 시간 초과·거절·429 는 다시 부르지 않는다 · retries 가 없으면 예전처럼 한 번', async () => {
        const s = mk({ allow: { FlowAI: { retries: 1 } }, a: () => ok('not json') });
        const o = await runLadder(req({ expectJson: true }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'legacy'); assert.equal(s.a, 2);
        const s2 = mk({ allow: { FlowAI: { retries: 1 } }, a: () => { throw new LadderRungError('timeout', 0, 't'); } });
        const o2 = await runLadder(req({ expectJson: true }), legacyOk('OLD'), s2.deps);
        assert.equal(o2.provider, 'legacy'); assert.equal(s2.a, 1);
        const s3 = mk({ allow: { FlowAI: { retries: 1 } }, a: () => ok('x', { stopReason: 'refusal', refusalCategory: 'cyber' }) });
        await runLadder(req({ expectJson: true }), legacyOk('OLD'), s3.deps); assert.equal(s3.a, 1);
        const s4 = mk({ allow: { FlowAI: {} }, a: () => ok('not json') });
        await runLadder(req({ expectJson: true }), legacyOk('OLD'), s4.deps); assert.equal(s4.a, 1);
    });
    await t('retries: 다시 부를 시간이 라우트 남은 시간에 안 들어오면 곧바로 현행으로', async () => {
        let clock = Date.UTC(2026, 9, 10, 12, 0, 0);
        const s = mk({ allow: { FlowAI: { retries: 1 } }, now: () => clock, a: () => { clock += 30_000; return ok('not json'); } });
        const o = await runLadder(req({ expectJson: true, timeoutMs: 55_000 }), legacyOk('OLD'), s.deps);
        assert.equal(s.a, 1, '30초 걸린 시도 + 1.2배(36초) > 라우트 55초 → 재시도 없음'); assert.equal(o.provider, 'legacy');
    });
    await t('추적 밖 용도(마케팅 등)는 사다리·기록 없이 곧장 legacy', async () => {
        const s = mk({ allow: { Marketing: {} } });
        const o = await runLadder(req({ purpose: 'Marketing' }), legacyOk('M'), s.deps);
        assert.equal(o.text, 'M'); assert.equal(s.a, 0); assert.equal(records(s).length, 0);
    });
    await t('① 성공: Haiku 5.5 응답을 쓴다 · legacy 는 부르지 않는다 · 월 원장에 비용이 쌓인다 · 호출 기록', async () => {
        let legacyCalls = 0;
        const s = mk({});
        const o = await runLadder(req(), async () => { legacyCalls++; return legacyOk()(); }, s.deps);
        assert.equal(o.provider, 'a55'); assert.equal(o.text, 'A55'); assert.equal(o.model, 'claude-haiku-5.5'); assert.equal(legacyCalls, 0);
        const cost = (1000 * 0.1 + 500 * 0.5) / 1e6;
        assert.ok(Math.abs(Number(s.store.data.get(LLM_KEYS.cost('2026-10'))) - cost) < 1e-12);
        const r = records(s)[0]; assert.equal(r.v, 'a55'); assert.equal(r.ok, 1); assert.equal(r.i, 1000); assert.equal(r.o, 500); assert.ok(Math.abs(r.ca - cost) < 1e-12);
        assert.equal(s.keys[0], 'sk-test');
    });
    await t('① 요청 본문에 temperature·top_p·top_k 가 없고 마지막 turn 이 user 다', async () => {
        const s = mk({});
        await runLadder(req({ temperature: 0.9, jsonPrefill: true }), legacyOk(), mk({ a: () => ok('{"x":1}') }).deps);
        const s2 = mk({ a: () => ok('{"x":1}') });
        await runLadder(req({ temperature: 0.9, jsonPrefill: true }), legacyOk(), s2.deps);
        const b = s2.bodies[0];
        for (const k of ['temperature', 'top_p', 'top_k']) assert.ok(!(k in b), k);
        assert.equal(b.messages[b.messages.length - 1].role, 'user'); assert.ok(b.system.endsWith(JSON_ONLY_INSTRUCTION));
        void s;
    });
    await t('429 → ② Bedrock 5.5 로(① 문은 retry-after 동안 닫힘)', async () => {
        const s = mk({ a: () => { throw new LadderRungError('rate', 17, '429'); }, b: () => ok('B55') });
        const o = await runLadder(req(), legacyOk(), s.deps);
        assert.equal(o.provider, 'b55'); assert.equal(o.text, 'B55'); assert.deepEqual(o.trail, ['a55:rate', 'b55i:ok']);
        const o2 = await runLadder(req(), legacyOk(), s.deps);   // 문이 닫혀 있으니 ① 은 다시 부르지 않는다
        assert.equal(s.a, 1); assert.equal(o2.provider, 'b55');
    });
    await t('401/403 → 30분 닫힘 · ②③ 으로 · 다음 호출은 ① 을 건너뛴다', async () => {
        const s = mk({ a: () => { throw new LadderRungError('auth', 1800, '401'); } });
        const o = await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'legacy'); assert.equal(o.text, 'OLD'); assert.equal(o.usedFallback, true);
        await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(s.a, 1, '문이 닫힌 ① 은 다시 두드리지 않는다');
        assert.ok(Number(s.store.data.get(LLM_KEYS.breaker('a55'))) > 0);
    });
    await t('② 모델 접근 없음(403/404) → 6시간 닫힘 → ③ (현재 이 계정의 상태)', async () => {
        const s = mk({ a: () => { throw new LadderRungError('server', 0, '503'); } });   // ① 실패, ② 기본 동작 = access 거부
        const o = await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'legacy'); assert.deepEqual(o.trail, ['a55:server', 'b55i:access', 'b55m:access', 'legacy:ok']);
        await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(s.b, 2, '닫힌 ② 는 다시 부르지 않는다(지연 0)');
    });
    await t('5xx·시간 초과·네트워크 → 다음 단', async () => {
        for (const kind of ['server', 'timeout', 'network'] as const) {
            const s = mk({ a: () => { throw new LadderRungError(kind, 0, kind); }, b: () => ok('B55') });
            const o = await runLadder(req(), legacyOk(), s.deps);
            assert.ok(o.provider === 'b55' || o.provider === 'legacy', kind);
        }
    });
    await t('refusal(HTTP 200) → 같은 5.5 분류기라 ② 도 건너뛰고 곧장 ③ · 거절된 요청의 비용도 원장에 센다', async () => {
        const s = mk({ a: () => ok('', { stopReason: 'refusal', refusalCategory: 'general_harms' }), b: () => ok('B55') });
        const o = await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'legacy'); assert.equal(s.b, 0); assert.equal(o.trail[0], 'a55:refusal:general_harms');
        assert.ok(Number(s.store.data.get(LLM_KEYS.cost('2026-10'))) > 0);
    });
    await t('잘림(max_tokens)·빈 응답 → 다음 단', async () => {
        const s = mk({ a: () => ok('partial…', { stopReason: 'max_tokens' }), b: () => ok('') });
        const o = await runLadder(req(), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'legacy'); assert.equal(o.trail[0], 'a55:truncated'); assert.equal(o.trail[1], 'b55i:empty');
    });
    await t('JSON 기대(jsonPrefill)인데 JSON 이 아니면 다음 단 · 앞 군말은 걷어 호환', async () => {
        const bad = mk({ a: () => ok('죄송합니다 요청을 처리할 수 없습니다') });
        assert.equal((await runLadder(req({ jsonPrefill: true }), legacyOk('OLD'), bad.deps)).provider, 'legacy');
        const pre = mk({ a: () => ok('Here: {"k":"v"}') });
        const o = await runLadder(req({ jsonPrefill: true }), legacyOk('OLD'), pre.deps);
        assert.equal(o.provider, 'a55'); assert.equal(o.text, '{"k":"v"}'); assert.ok(o.text.startsWith('{'));
    });
    await t('출구 품질 가드 실패 → 다음 단 · 통과하면 그대로 · 가드가 던져도 통과로 본다', async () => {
        const failing = mk({ a: () => ok('영어 거절문 I cannot help'), b: () => ok('여전히 실패') });
        const o = await runLadder(req({ validate: (x: string) => (/[가-힣]/.test(x) ? false : 'refusal') }), legacyOk('OLD'), failing.deps);
        assert.equal(o.provider, 'legacy'); assert.ok(o.trail[0].startsWith('a55:guard:'));
        const pass = mk({ a: () => ok('좋은 한국어 문장') });
        assert.equal((await runLadder(req({ validate: (x: string) => /[가-힣]/.test(x) }), legacyOk(), pass.deps)).provider, 'a55');
        const thrower = mk({ a: () => ok('text') });
        assert.equal((await runLadder(req({ validate: () => { throw new Error('boom'); } }), legacyOk(), thrower.deps)).provider, 'a55');
        assert.deepEqual([interpretGate(true).ok, interpretGate(false).ok, interpretGate('x').ok, interpretGate({ ok: false, reasons: ['a'] }).ok, interpretGate(undefined).ok], [true, false, false, false, true]);
    });
    await t('③ legacy 응답의 가드 결과는 «기록만» 한다(막지 않는다)', async () => {
        const s = mk({ allow: {} });
        const o = await runLadder(req({ validate: () => false }), legacyOk('OLD'), s.deps);
        assert.equal(o.text, 'OLD'); assert.equal(records(s)[0].g, 0);
    });
    await t('월 상한: 원장이 $199 이상이면 ① 을 건너뛰고(② 는 시도) · 미만이면 ① 사용', async () => {
        const s = mk({ b: () => ok('B55') });
        s.store.data.set(LLM_KEYS.cost('2026-10'), '199.5');
        const o = await runLadder(req(), legacyOk(), s.deps);
        assert.equal(s.a, 0); assert.equal(o.provider, 'b55'); assert.equal(o.trail[0], 'a55:cap');
        _resetLadderStateForTest();   // 인스턴스 안 30초 캐시를 비운다
        const s2 = mk({}); s2.store.data.set(LLM_KEYS.cost('2026-10'), '198.99');
        assert.equal((await runLadder(req(), legacyOk(), s2.deps)).provider, 'a55');
    });
    await t('등급별 정지선(2026-11-06): 필수(CrossSector)는 잔액 − $0.2 까지 ① · 일반은 − $1 · 증가분은 − $1.5 · Sonnet 단도 같은 등급선', async () => {
        _resetLadderStateForTest();
        const cross = LADDER_PURPOSES.CrossSector;
        const s = mk({ allow: { CrossSector: cross, FlowAI: {} } });
        s.store.data.set(LLM_KEYS.cost('2026-10'), '199.0007');   // 11/5 16:00Z 실측 원장
        const o = await runLadder(req({ purpose: 'CrossSector' }), legacyOk(), s.deps);
        assert.equal(o.provider, 'a55'); assert.deepEqual(o.trail, ['a55:ok']);
        const f = await runLadder(req(), legacyOk(), s.deps);   // FlowAI(일반)는 $199 에서 건너뛴다
        assert.equal(f.trail[0], 'a55:cap');
        _resetLadderStateForTest();
        const s2 = mk({ allow: { CrossSector: cross } }); s2.store.data.set(LLM_KEYS.cost('2026-10'), '199.8');
        assert.equal((await runLadder(req({ purpose: 'CrossSector' }), legacyOk(), s2.deps)).trail[0], 'a55:cap');
        _resetLadderStateForTest();
        // 증가분(extra) — $198.5 에서 멈춘다(AWS 로 안 넘어감). 같은 원장에서 일반 호출은 아직 ①
        const s3 = mk({ allow: { FlowAI: {} } }); s3.store.data.set(LLM_KEYS.cost('2026-10'), '198.6');
        await assert.rejects(withFreshTier(() => runLadder(req(), legacyOk(), s3.deps)), (e: any) => e?.name === 'FreshTierSkipped' && e.trail[0] === 'a55:cap');
        assert.equal((await runLadder(req(), legacyOk(), s3.deps)).provider, 'a55');
        _resetLadderStateForTest();
    });
    await t('등급 분류: 증가분 문맥 = extra(크레딧 전용 필수 WatchlistLine·TodayPicks·TodaySummaryEcon 제외) · 필수 목록 = essential · 그 밖 standard', async () => {
        assert.equal(tierOfCall('CrossSector'), 'essential'); assert.equal(tierOfCall('MorningBriefing'), 'essential'); assert.equal(tierOfCall('Guardian'), 'essential');
        assert.equal(tierOfCall('UC'), 'standard'); assert.equal(tierOfCall('DeepAnalysis'), 'standard');
        await withFreshTier(async () => {
            assert.equal(tierOfCall('UC'), 'extra'); assert.equal(tierOfCall('NewsDigest'), 'extra'); assert.equal(tierOfCall('DeepAnalysis'), 'extra');
            assert.equal(tierOfCall('WatchlistLine'), 'essential'); assert.equal(tierOfCall('TodayPicks'), 'essential'); assert.equal(tierOfCall('TodaySummaryEcon'), 'essential');
        });
        for (const p of ['CrossSector', 'MorningBriefing', 'Guardian', 'GuardianTranslate', 'SectorHeadlines', 'EarningsBrief', 'NewsDigest', 'WatchlistLine', 'TodayPicks', 'TodaySummaryEcon']) {
            assert.ok(TRACKED_PURPOSES.includes(p), `필수 용도 ${p} 는 추적 목록에 있어야 한다`);
        }
    });
    await t('실제 잔액 기준점(11/5 13:18Z $205.83): 그 뒤 원장은 새 키 · 11/5 16:00Z(옛 원장 $199)에도 일반 용도 ① 사용 · 필수는 $205.63 까지', async () => {
        _resetLadderStateForTest();
        const at1600 = () => Date.UTC(2026, 10, 5, 16, 0, 48);
        const s = mk({ now: at1600, allow: { FlowAI: {}, CrossSector: LADDER_PURPOSES.CrossSector } });
        s.store.data.set(LLM_KEYS.cost('2026-10'), '199.0007');
        const o = await runLadder(req(), legacyOk(), s.deps);
        assert.equal(o.provider, 'a55', '11/5 그날 끊겼던 호출 — 이제는 ①');
        assert.ok(s.store.data.has(LLM_KEYS.cost('b20261105T131800')));
        _resetLadderStateForTest();
        const s2 = mk({ now: at1600, allow: { FlowAI: {}, CrossSector: LADDER_PURPOSES.CrossSector } });
        s2.store.data.set(LLM_KEYS.cost('b20261105T131800'), '200.73');   // + opening $4.27 = $205.00
        assert.equal((await runLadder(req(), legacyOk(), s2.deps)).trail[0], 'a55:cap');
        assert.equal((await runLadder(req({ purpose: 'CrossSector' }), legacyOk(), s2.deps)).provider, 'a55');
        _resetLadderStateForTest();
        // 관리자가 넣은 기준점(Redis)이 코드 기본값보다 우선
        const s3 = mk({ now: () => Date.UTC(2026, 10, 20, 0, 0, 0) });
        s3.store.data.set('llm:credit:checkpoint', JSON.stringify({ at: '2026-11-19T00:00:00Z', balanceUsd: 150 }));
        s3.store.data.set(LLM_KEYS.cost('b20261105T131800'), '205.7');
        assert.equal((await runLadder(req(), legacyOk(), s3.deps)).provider, 'a55');
        assert.ok(s3.store.data.has(LLM_KEYS.cost('b20261119T000000')));
        const st = await ladderStatus(s3.deps);
        assert.equal(st.period, 'b20261119T000000'); assert.equal(st.capUsd, 149); assert.equal(st.cycle.amountUsd, 150); assert.equal(st.cycle.stopsUsd.essential, 149.8);
        _resetLadderStateForTest();
    });
    await t('경보(응답을 기다리게 하지 않음): 80%·95% 이상이면 한 번씩 · 등급이 처음 끊길 때 한 번 · 실제 크레딧 거절(credit) 때 한 번 — 보낸 뒤 같은 주기엔 다시 안 보낸다', async () => {
        _resetLadderStateForTest();
        const sent: string[] = [];
        const alert = async (subject: string) => { sent.push(subject); return true; };
        const s = mk({ allow: { FlowAI: {} } }); (s.deps as any).alert = alert;
        s.store.data.set(LLM_KEYS.cost('2026-10'), String(160 - 0.0001));   // $200 의 80% = $160 바로 아래
        await runLadder(req(), legacyOk(), s.deps); await _flushCreditAlertsForTest();
        assert.equal(sent.length, 1); assert.match(sent[0], /80%/);
        _resetLadderStateForTest();   // 인스턴스 안 기억을 지워 «다른 인스턴스»처럼 — 다시 80% 를 넘겨도
        s.store.data.set(LLM_KEYS.cost('2026-10'), String(160 - 0.0001));
        await runLadder(req(), legacyOk(), s.deps); await _flushCreditAlertsForTest();
        assert.equal(sent.length, 1, '저장소 카운터가 이미 1 — 다른 인스턴스도 다시 안 보낸다');
        s.store.data.set(LLM_KEYS.cost('2026-10'), '199.2');
        _resetLadderStateForTest();
        await runLadder(req(), legacyOk(), s.deps); await runLadder(req(), legacyOk(), s.deps); await _flushCreditAlertsForTest(); await _flushCreditAlertsForTest();
        assert.equal(sent.filter((x) => /standard 정지/.test(x)).length, 1, '일반 등급 정지 경보는 한 번');
        _resetLadderStateForTest();
        const s2 = mk({ allow: { FlowAI: {} }, a: () => { throw new LadderRungError('credit', 3600, '400 credit balance is too low'); } }); (s2.deps as any).alert = alert;
        await runLadder(req(), legacyOk(), s2.deps); await _flushCreditAlertsForTest();
        assert.equal(sent.filter((x) => /실제 크레딧 거절/.test(x)).length, 1);
        assert.ok(s2.store.data.has('llm:credit:alert:2026-10:real-credit:sent'));
        _resetLadderStateForTest();
        // 느린 SNS 는 응답을 늦추지 않는다 · 실패하면 저장소 표시를 지워 다시 시도할 수 있게
        let calls = 0;
        const slow = () => new Promise<boolean>((r) => { calls++; setTimeout(() => r(false), 400); });
        const s3 = mk({ allow: { FlowAI: {} } }); (s3.deps as any).alert = slow;
        s3.store.data.set(LLM_KEYS.cost('2026-10'), '199.5');
        const t0 = Date.now();
        await runLadder(req(), legacyOk(), s3.deps);
        assert.ok(Date.now() - t0 < 300, `경보를 기다리지 않는다(${Date.now() - t0}ms)`);
        await _flushCreditAlertsForTest();
        assert.equal(calls, 1); assert.equal(s3.store.data.has('llm:credit:alert:2026-10:shed-standard:sent'), false); assert.equal([...s3.store.data.keys()].some((k) => k.startsWith('llm:credit:alert:2026-10:shed-standard:lock')), false, '실패하면 잠금을 풀어 다른 인스턴스가 다시 시도');
        _resetLadderStateForTest();
    });
    await t('관리자 차단기 해제(llm:cb:clearedAt)는 인스턴스 안 기억(최대 10분)도 30초 안에 버리게 한다 — 크레딧 충전 뒤 바로 ①', async () => {
        _resetLadderStateForTest();
        let now = Date.UTC(2026, 10, 10, 12, 0, 0); let fail = true;
        const s = mk({ now: () => now, a: () => { if (fail) throw new LadderRungError('credit', 3600, '400 credit balance is too low'); return ok('A55'); } });
        assert.equal((await runLadder(req(), legacyOk(), s.deps)).trail[0], 'a55:credit');
        now += 60_000;
        assert.equal((await runLadder(req(), legacyOk(), s.deps)).trail[0], 'a55:breaker');
        fail = false; s.store.data.delete('llm:cb:a55'); s.store.data.set('llm:cb:clearedAt', String(now));
        now += 31_000;
        assert.equal((await runLadder(req(), legacyOk(), s.deps)).provider, 'a55');
        _resetLadderStateForTest();
    });
    await t('기준점 뒤 배포 전 지출: openingUsd + 옛 원장 키(carry)를 이 주기 지출에 더한다', async () => {
        _resetLadderStateForTest();
        const s = mk({ now: () => Date.UTC(2026, 10, 6, 2, 0, 0), allow: { FlowAI: {}, CrossSector: LADDER_PURPOSES.CrossSector } });
        s.store.data.set(LLM_KEYS.cost('2026-11'), '200.6');   // 옛 코드가 11/6 00Z 뒤 쌓은 키(가정 값) + opening 4.27 → $204.87
        assert.equal((await runLadder(req(), legacyOk(), s.deps)).trail[0], 'a55:cap', '일반 정지선 $204.83 위');
        assert.equal((await runLadder(req({ purpose: 'CrossSector' }), legacyOk(), s.deps)).provider, 'a55', '필수는 $205.63 까지');
        const st = await ladderStatus(s.deps);
        assert.ok(Math.abs(st.spentUsd - (200.6 + 4.27 + Number(s.store.data.get(LLM_KEYS.cost('b20261105T131800'))))) < 1e-4);
        assert.equal(Number(s.store.data.get(LLM_KEYS.cost('2026-11'))), 200.6, '옛 키에는 더 쓰지 않는다');
        // carry 가 아직 늘 수 있는 동안(배포 직후 ~ 13:30Z)은 다른 인스턴스가 옛 키에 쓴 지출을 캐시 없이 바로 본다
        _resetLadderStateForTest();
        const s2 = mk({ now: () => Date.UTC(2026, 10, 6, 2, 0, 0) });
        assert.equal((await runLadder(req(), legacyOk(), s2.deps)).provider, 'a55');
        s2.store.data.set(LLM_KEYS.cost('2026-11'), '201.0');   // 옛 배포 인스턴스가 방금 씀 → 합 $205.27+ ≥ 일반 정지선 $204.83
        assert.equal((await runLadder(req(), legacyOk(), s2.deps)).trail[0], 'a55:cap', '30초 캐시를 기다리지 않는다');
        _resetLadderStateForTest();
    });
    await t('월 상한: 실제 갱신(기준점 11/5 13:18Z) 이후에는 새 주기 키라 원장이 0 에서 다시 시작한다', async () => {
        _resetLadderStateForTest();
        const s = mk({ now: () => Date.UTC(2026, 10, 6, 1, 0, 0) });
        s.store.data.set(LLM_KEYS.cost('2026-10'), '199.5');
        assert.equal((await runLadder(req(), legacyOk(), s.deps)).provider, 'a55');
        assert.ok(s.store.data.has(LLM_KEYS.cost('b20261105T131800')));
        _resetLadderStateForTest();
    });
    await t('키가 없으면 ① 을 건너뛴다(오류 없이)', async () => {
        const s = mk({ key: undefined, b: () => ok('B55') });
        const o = await runLadder(req(), legacyOk(), s.deps);
        assert.equal(s.a, 0); assert.equal(o.trail[0], 'a55:nokey');
    });
    await t('킬 스위치(llm:ladder:off): "*" 또는 용도 목록이면 즉시 예전 그대로', async () => {
        const s = mk({}); s.store.data.set(LLM_KEYS.off, '*');
        assert.equal((await runLadder(req(), legacyOk('OLD'), s.deps)).provider, 'legacy'); assert.equal(s.a, 0);
        _resetLadderStateForTest();
        const s2 = mk({}); s2.store.data.set(LLM_KEYS.off, JSON.stringify(['FlowAI']));
        assert.equal((await runLadder(req(), legacyOk('OLD'), s2.deps)).provider, 'legacy');
        _resetLadderStateForTest();
        const s3 = mk({}); s3.store.data.set(LLM_KEYS.off, JSON.stringify(['DeepAnalysis']));
        assert.equal((await runLadder(req(), legacyOk('OLD'), s3.deps)).provider, 'a55');
    });
    await t('legacy 가 던지면 그대로 던진다(호출 지점이 기대하던 실패 모양) · 실패도 기록', async () => {
        const s = mk({ allow: {} });
        await assert.rejects(runLadder(req(), async () => { throw new Error('All Bedrock attempts exhausted'); }, s.deps), /All Bedrock attempts exhausted/);
        assert.equal(records(s)[0].ok, 0);
    });
    await t('저장소가 죽어도(모든 연산 예외/무응답) AI 호출은 정상 — 원장을 못 읽으면 한도 미만으로 본다', async () => {
        const dead: LlmStore = {
            get: async () => null, setEx: async () => undefined, incrByFloat: async () => null,
            rpush: async () => undefined, lrange: async () => [], lpushTrim: async () => undefined, del: async () => undefined,
        };
        const s = mk({ store: dead as any });
        const o = await runLadder(req(), legacyOk(), s.deps);
        assert.equal(o.provider, 'a55');
    });
    await t('호출 기록 키는 시간 단위(UTC) · 기록은 용도·제공자·지연·비용·가드를 담는다', async () => {
        const s = mk({});
        await runLadder(req({ validate: () => true }), legacyOk(), s.deps);
        const key = LLM_KEYS.calls(hourId(Date.UTC(2026, 9, 10, 12)));
        assert.equal(key, 'llm:calls:2026101012');
        const r = JSON.parse(s.store.data.get(key)[0]);
        assert.equal(r.g, 1); assert.ok(r.ms >= 0 && r.c > 0 && r.p === 'FlowAI');
    });
    await t('운영 상태: 원장·잔여·주기·갱신일·허용 목록·킬 스위치·브레이커를 키 없이 돌려준다', async () => {
        const s = mk({ allow: { FlowAI: {}, UC: {} } });
        s.store.data.set(LLM_KEYS.cost('2026-10'), '12.5');
        const st = await ladderStatus(s.deps);
        assert.equal(st.period, '2026-10'); assert.equal(st.spentUsd, 12.5); assert.equal(st.remainingUsd, 186.5);
        assert.equal(st.renewsAt, '2026-11-05T13:18:00.000Z', '예전 달력 주기는 실제 기준점(11/5 13:18Z)에서 끝난다'); assert.deepEqual(st.allowlist, ['FlowAI', 'UC']); assert.equal(st.keyConfigured, true);
        assert.ok(!JSON.stringify(st).includes('sk-test'), '키 값은 응답에 없다');
    });


    await t('현행(③)은 ①② 가 쓴 시간을 알고 그만큼 줄인다 — 사다리를 안 쓰면 0(예전 시간 제한 그대로)', async () => {
        let seen = -1;
        await runLadder(req(), async (ctx) => { seen = ctx.elapsedMs; return { text: 'OLD', model: 'm' }; }, mk({ allow: {} }).deps);
        assert.equal(seen, 0);
        let clock = Date.UTC(2026, 9, 10, 12);
        const s = mk({ now: () => clock, a: () => { clock += 7000; throw new LadderRungError('timeout', 0, 'slow'); } });
        await runLadder(req(), async (ctx) => { seen = ctx.elapsedMs; return { text: 'OLD', model: 'm' }; }, s.deps);
        assert.ok(seen >= 7000, `elapsed ${seen}`);
        const src = fs.readFileSync(path.join(root, 'src/services/bedrockClient.ts'), 'utf8');
        assert.ok(/Math\.max\(8000, \(options\.timeoutMs \?\? 55000\) - ctx\.elapsedMs\)/.test(src));
    });

    // ───────────── 부가: 라벨 매핑·가드·집계·인증 ─────────────
    await t('label → 용도: 호출 지점의 제각각 label 을 한 곳에서 묶는다 · 모르는 label(마케팅 등)은 그대로(= 추적 밖)', () => {
        assert.equal(purposeOfLabel('FlowAI'), 'FlowAI'); assert.equal(purposeOfLabel('DeepAnalysis'), 'DeepAnalysis');
        assert.equal(purposeOfLabel('Guardian/TACTICAL_ko'), 'Guardian'); assert.equal(purposeOfLabel('Guardian/ROTATION_TRI/retry'), 'Guardian');
        assert.equal(purposeOfLabel('Translate/gamma/ko->ja'), 'GuardianTranslate');
        assert.equal(purposeOfLabel('NewsDigest-Batch5'), 'NewsDigest'); assert.equal(purposeOfLabel('SectorHeadlines'), 'SectorHeadlines');
        assert.equal(purposeOfLabel('CrossSectorBrief'), 'CrossSector'); assert.equal(purposeOfLabel('IntelAI'), 'IntelAnalysis');
        assert.equal(purposeOfLabel('Snapshot/News'), 'IntelSnapshot');
        for (const l of ['RedditComment', 'ContentGen', 'Bedrock', 'XRay']) assert.ok(!TRACKED_PURPOSES.includes(purposeOfLabel(l)), l);
    });
    await t('가드: 영어 거절문이 한국어 글에 새면 실패 · 정상 한국어 문장은 통과', () => {
        assert.equal(evaluateOutput({ purpose: 'Guardian', locale: 'ko', text: "I apologize, but I cannot provide this analysis.", source: '', expectJson: false }).ok, false);
        const good = '나스닥 선물이 장 초반 소폭 상승했고 VIX 는 18 수준에서 안정적으로 관찰됨. 감마 노출은 양(+)의 영역에 머물러 변동성이 눌린 상태로 확인됨.';
        assert.equal(evaluateOutput({ purpose: 'Guardian', locale: 'ko', text: good, source: '', expectJson: false }).ok, true);
    });
    await t('가드: 금융 공통어 음차(맥스 페인·マックスペイン) 실패 · JSON 키별 언어(KR/EN/JP) 검사 · 잘림/거절 stop 은 실패', () => {
        const bad = evaluateOutput({ purpose: 'UC', locale: 'ko', text: '이번 만기의 맥스 페인 수준에 가격이 끌려가는 흐름이 관찰됨. 콜 매수세가 이어졌음.', source: '', expectJson: false });
        assert.ok(bad.reasons.some((r) => r.includes('transliterated')), bad.reasons.join('|'));
        const okTxt = JSON.stringify({ summaryKR: '반도체 업종 전반이 강세를 보인 하루로 관찰되었습니다.', summaryEN: 'Semiconductors led the session with broad participation.', summaryJP: '半導体セクター全体が堅調に推移した一日と観測されました。' });
        assert.equal(evaluateOutput({ purpose: 'NewsDigest', locale: 'multi', text: okTxt, source: '', expectJson: true }).ok, true);
        const swapped = JSON.stringify({ summaryKR: 'Semiconductors led the session with broad participation.', summaryEN: '반도체 업종 전반이 강세를 보인 하루로 관찰되었습니다.', summaryJP: '半導体セクター全体が堅調に推移した一日と観測されました。' });
        assert.equal(evaluateOutput({ purpose: 'NewsDigest', locale: 'multi', text: swapped, source: '', expectJson: true }).ok, false);
        assert.ok(evaluateOutput({ purpose: 'UC', locale: 'ko', text: '정상 문장 정상 문장 정상 문장 정상 문장입니다.', source: '', expectJson: false, truncated: true }).reasons.includes('truncated'));
        assert.ok(evaluateOutput({ purpose: 'UC', locale: 'ko', text: '', source: '', expectJson: false, refusal: true }).reasons.includes('stop:refusal'));
        assert.equal(collectLocaleStrings({ a: { insightKR: '한국어 문장이 열다섯 글자를 넘습니다 충분히' } }, null)[0].loc, 'ko');
    });
    await t('비교 가드 거짓 양성 제거: 재료에 있는 연도·표현은 통과 · 짧은 한글 필드(비율 정상)는 통과 · 재료에 없는 연도는 실패', () => {
        assert.equal(waivedBySource('year:2032', 'target by 2032 announced'), true);
        assert.equal(waivedBySource('year:2019', 'nothing here'), false);
        assert.equal(waivedBySource('refusal:ko:"AI 모델"', 'new AI 모델 launched'), true);
        assert.equal(waivedBySource('language:ko-hangul=1.00', ''), true);
        assert.equal(waivedBySource('language:ko-hangul=0.20', ''), false);
        assert.equal(waivedBySource('language:ja-kana+kanji=0.90,kana=2', ''), true);
        const r = evaluateOutput({ purpose: 'UC', locale: 'ko', text: '2019년 이후 처음으로 분기 실적이 시장 예상을 웃돌았음이 관찰됨.', source: 'plain text', expectJson: false });
        assert.ok(r.reasons.some((x) => x.includes('year:2019')), r.reasons.join('|'));
        const r2 = evaluateOutput({ purpose: 'UC', locale: 'ko', text: '2019년 이후 처음으로 분기 실적이 시장 예상을 웃돌았음이 관찰됨.', source: 'since 2019 the company', expectJson: false });
        assert.equal(r2.ok, true, r2.reasons.join('|'));
    });
    await t('가드: 금액 자릿수 — 원문 $1 billion 을 «10억 달러» 가 아니라 «100억 달러»로 옮기면 실패', () => {
        const src = 'The company announced a $1 billion buyback.';
        assert.equal(evaluateOutput({ purpose: 'UCTranslate', locale: 'ko', text: '회사는 10억 달러 규모의 자사주 매입을 발표했음.', source: src, expectJson: false }).ok, true);
        assert.equal(evaluateOutput({ purpose: 'UCTranslate', locale: 'ko', text: '회사는 100억 달러 규모의 자사주 매입을 발표했음.', source: src, expectJson: false }).ok, false);
    });
    await t('가드 함수: 뉴스 다이제스트 배열 80% · 필수 키 · 세 언어 칸', () => {
        const item = (kr: string, en: string, jp: string) => ({ summaryKR: kr, summaryEN: en, summaryJP: jp });
        const good = item('반도체 강세가 이어졌음', 'Chips extended gains', '半導体の上昇が続いた');
        assert.equal(newsDigestGate(JSON.stringify([good, good, good, good, good])), true);
        assert.notEqual(newsDigestGate(JSON.stringify([good, good, item('English only', 'English', 'English')])), true);
        assert.notEqual(newsDigestGate('not json'), true);
        assert.equal(jsonKeysGate(['a', 'b'])('{"a":1,"b":2}'), true); assert.notEqual(jsonKeysGate(['a', 'b'])('{"a":1}'), true);
        assert.equal(triLangGate()(JSON.stringify({ ko: '한국어 분석 문장이 충분히 길게 관찰된 구조를 설명합니다.', en: 'English analysis sentence long enough to be read as a normal paragraph.', ja: '日本語の分析文が十分な長さで構造を観測として説明しています。' })), true);
        assert.notEqual(textGate('ja')('한국어로 쓴 문장이 일본어 자리에 들어왔습니다. 이것은 실패여야 합니다.'), true);
    });
    await t('집계: 용도별 p50/p95·전환율·가드 통과율·토큰·비용 (변경 전/후 비교표의 원천)', () => {
        const rec = (o: Partial<CallRecord>): CallRecord => ({ t: 1, p: 'UC', v: 'legacy', m: 'm', ms: 1000, tr: 'legacy:ok', i: 2000, o: 800, c: 0.006, ca: 0, ch: 500, g: 1, ok: 1, ...o });
        const rs = [
            rec({ ms: 1000 }), rec({ ms: 2000 }), rec({ ms: 3000, g: 0 }), rec({ ms: 4000 }),
            rec({ v: 'a55', ms: 500, tr: 'a55:ok', c: 0.0006, ca: 0.0006 }),
            rec({ v: 'legacy', ms: 6000, tr: 'a55:rate,b55i:access,legacy:ok' }),
        ];
        const [u] = summarizeCalls(rs);
        assert.equal(u.purpose, 'UC'); assert.equal(u.n, 6); assert.equal(u.okRate, 1);
        assert.equal(u.transitionRate, 0.167); assert.equal(u.reasons['a55:rate'], 1); assert.equal(u.reasons['b55i:access'], 1);
        assert.equal(u.byProvider.legacy.n, 5); assert.equal(u.byProvider.legacy.p50Ms, 3000); assert.equal(u.byProvider.legacy.p95Ms, 6000);
        assert.equal(u.byProvider.legacy.guardPass, 0.8); assert.equal(u.byProvider.a55.avgCostUsd, 0.0006); assert.equal(u.byProvider.a55.totalCreditUsd, 0.0006);
    });
    await t('관리자 인증: CRON_SECRET 을 헤더로만 · 틀리면 거부 · 운영에서 비밀이 없으면 닫힘(fail closed)', () => {
        const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });
        const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
        assert.equal(adminAuthorized(h({ authorization: 'Bearer s3cret' }), env({ CRON_SECRET: 's3cret', NODE_ENV: 'production' })), true);
        assert.equal(adminAuthorized(h({ 'x-cron-secret': 's3cret' }), env({ CRON_SECRET: 's3cret', NODE_ENV: 'production' })), true);
        assert.equal(adminAuthorized(h({ authorization: 'Bearer wrong' }), env({ CRON_SECRET: 's3cret', NODE_ENV: 'production' })), false);
        assert.equal(adminAuthorized(h({}), env({ CRON_SECRET: 's3cret', NODE_ENV: 'production' })), false);
        assert.equal(adminAuthorized(h({ authorization: 'Bearer x' }), env({ NODE_ENV: 'production' })), false);
        assert.equal(adminAuthorized(h({}), env({ NODE_ENV: 'development' })), true);
    });
    await t('관리자 엔드포인트는 쿼리스트링 비밀을 받지 않는다(로그에 남는다) · 응답에 키 환경변수 이름이 값으로 나가지 않는다', () => {
        for (const f of ['src/app/api/admin/ai-ladder/route.ts', 'src/app/api/admin/ai-ab/route.ts', 'src/lib/ai/adminAuth.ts']) {
            const src = fs.readFileSync(path.join(root, f), 'utf8');
            assert.ok(!/searchParams\.get\(['"]secret['"]\)/.test(src), f);
        }
    });

    // ───────────── 소스 불변식 ─────────────
    await t('callBedrock: 현행 호출(legacy)은 그대로 temperature 를 보낸다 — 5.5 규칙(temperature 제거)은 ①② 본문에만 적용', () => {
        const src = fs.readFileSync(path.join(root, 'src/services/bedrockClient.ts'), 'utf8');
        assert.ok(/temperature,\s*\n\s*\/\/ ★2026-10-08/.test(src), 'InvokeModel 본문의 temperature 유지');
        assert.ok(/runLadder\(/.test(src));
        const lad = fs.readFileSync(path.join(root, 'src/lib/ai/llmLadder.ts'), 'utf8');
        assert.ok(/const body = shapeH55Body\(/.test(lad), '①② 본문은 shapeH55Body 한 곳에서만 만든다');
        const reqSrc = fs.readFileSync(path.join(root, 'src/lib/ai/llmRequest.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        assert.ok(!/\b(temperature|top_p|top_k)\s*:/.test(reqSrc), 'shapeH55Body 는 sampling 키를 만들지 않는다');
    });
    await t('직접 호출 3곳(UC·모닝 브리핑·실적 브리핑)이 사다리 입구를 지난다', () => {
        for (const f of ['src/app/api/undercurrent/shared.ts', 'src/app/api/guardian/briefing/generate/route.ts', 'src/app/api/cron/earnings-brief/route.ts']) {
            assert.ok(/runLadder\(/.test(fs.readFileSync(path.join(root, f), 'utf8')), f);
        }
    });
    await t('종목 뉴스: 사다리 입구를 지나고, 현행 Nova Lite 호출이 대체(legacy)로 그대로 남아 있다', () => {
        const src = fs.readFileSync(path.join(root, 'src/app/api/live/ticker-news/route.ts'), 'utf8');
        assert.ok(/runLadder\(/.test(src) && /purpose: 'TickerNews'/.test(src));
        assert.ok(/modelId: LIGHT_MODEL/.test(src) && /us\.amazon\.nova-lite-v1:0/.test(src), 'Nova Lite 대체 경로 유지');
        assert.ok(/validate: tickerNewsGate\(/.test(src), '출구 가드(checked) 연결');
    });

    // ── 2026-10-10 잘림 표지·종목 뉴스 ─────────────────────────────────────────
    await t('현행(③) 응답이 max_tokens 에서 잘렸으면 기록은 가드 실패(truncated)로 남고 호출 지점에는 truncated 표지가 간다', async () => {
        const s = mk({ allow: {} });
        const cut: () => Promise<LegacyResult> = async () => ({ text: '{"analyses":[{"ticker":"A"', model: 'claude-haiku-4.5', priceModel: 'haiku-4.5', usage: { input: 10, output: 5600, cacheWrite: 0, cacheRead: 0 }, truncated: true });
        const o = await runLadder(req({ purpose: 'IntelAnalysis', validate: jsonKeysGate(['analyses']) }), cut, s.deps);
        assert.equal(o.truncated, true); assert.equal(o.provider, 'legacy');
        const r = records(s)[0]; assert.equal(r.g, 0); assert.ok(/^truncated/.test(r.gr || ''), r.gr);
        const ok = await runLadder(req({ purpose: 'IntelAnalysis' }), legacyOk('{}'), s.deps);
        assert.equal(ok.truncated, false); assert.equal(records(s)[1].g, -1);
    });
    await t('종목 뉴스 사다리: ① 가 5건 모두 통과하면 ① 만 쓰고, 묶음의 40% 넘게 오염되면 현행(Nova)으로 넘긴다', async () => {
        const titles = ['Micron posts record quarterly revenue on AI memory demand', 'Nvidia to invest in Groq in new deal', 'Delta CEO says no tit for tat'];
        const good = JSON.stringify({ items: titles.map((tt, i) => ({ id: i + 1, ko: `마이크론 관련 보도: ${tt.slice(0, 18)} 내용을 전한 기사다`, ja: 'マイクロンに関する報道で、業績の内容を伝える記事です', impact: 'NEUTRAL' })) });
        const bad = JSON.stringify({ items: titles.map((_, i) => ({ id: i + 1, ko: 'Short', ja: 'x', impact: 'NEUTRAL' })) });
        const base = { purpose: 'TickerNews', expectJson: true, validate: tickerNewsGate(titles) };
        const s1 = mk({ allow: { TickerNews: { effort: 'low', thinking: 'disabled', timeoutMs: 14000 } }, a: () => ok(good) });
        const o1 = await runLadder(req(base), legacyOk('NOVA'), s1.deps);
        assert.equal(o1.provider, 'a55'); assert.equal(s1.a, 1);
        const s2 = mk({ allow: { TickerNews: { effort: 'low', thinking: 'disabled', timeoutMs: 14000 } }, a: () => ok(bad) });
        const o2 = await runLadder(req(base), legacyOk('NOVA'), s2.deps);
        assert.equal(o2.provider, 'legacy'); assert.equal(o2.text, 'NOVA'); assert.ok(o2.trail[0].startsWith('a55:guard'), o2.trail.join());
    });
    await t('종목 뉴스: 킬 스위치(TickerNews) 한 줄이면 재배포 없이 Nova Lite 만 쓴다', async () => {
        const s = mk({ allow: { TickerNews: { effort: 'low', thinking: 'disabled', timeoutMs: 14000 } }, a: () => ok('{"items":[]}') });
        await s.store.setEx(LLM_KEYS.off, JSON.stringify(['TickerNews']), 3600);
        const o = await runLadder(req({ purpose: 'TickerNews', expectJson: true }), legacyOk('NOVA'), s.deps);
        assert.equal(o.provider, 'legacy'); assert.equal(s.a, 0);
    });

    await t('Sonnet 5.5: 사고 끄기는 {type:disabled} 가 아니라 between_tools(400 방지) · Haiku 5.5 는 disabled · 단가 $2/$10 · 캐시읽기 $0.10', async () => {
        const so = shapeH55Body('claude-sonnet-5-5', { system: 'S', userPrompt: 'U', maxTokens: 1000, effort: 'low', thinking: 'disabled' }) as any;
        assert.deepEqual(so.thinking, { type: 'between_tools' });
        assert.equal(so.output_config.effort, 'low');
        assert.equal('temperature' in so, false);
        const ha = shapeH55Body('claude-haiku-5-5', { system: 'S', userPrompt: 'U', maxTokens: 1000, effort: 'low', thinking: 'disabled' }) as any;
        assert.deepEqual(ha.thinking, { type: 'disabled' });
        // Sonnet 5.6 은 사고 끄기를 모두 400 으로 거절한다 — 키를 보내지 않는다
        assert.ok(!('thinking' in shapeH55Body('claude-sonnet-5-6', { system: 'S', userPrompt: 'U', maxTokens: 1000, effort: 'low', thinking: 'disabled' })));
        const ad = shapeH55Body('claude-sonnet-5-5', { system: 'S', userPrompt: 'U', maxTokens: 1000, effort: 'low' }) as any;
        assert.equal('thinking' in ad, false);
        assert.ok(Math.abs(costOf({ input: 1_000_000, output: 1_000_000, cacheWrite: 0, cacheRead: 0 }, 'sonnet-5.5') - 12) < 1e-9);
        assert.ok(Math.abs(costOf({ input: 0, output: 0, cacheWrite: 0, cacheRead: 1_000_000 }, 'sonnet-5.5') - 0.10) < 1e-9);
        // 긴 프롬프트 할증은 Haiku 5.5 만 있다
        assert.ok(Math.abs(costOf({ input: 200_000, output: 0, cacheWrite: 0, cacheRead: 0 }, 'sonnet-5.5') - 0.4) < 1e-9);
    });

    // ───────────── 해석의 깊이 (2026-10-11) ─────────────
    const UC_ALLOW = { UC: { effort: 'low', thinking: 'disabled', timeoutMs: 20000, depth: true, depthWhen: 'HOW TO READ THE MONEY SIGNALS' } } as any;
    const UC_SYS = 'You write for "Undercurrent"... HOW TO READ THE MONEY SIGNALS (be precise): ...';
    await t('깊이: 지시문은 ①의 system 끝에만 붙고(요청 객체는 그대로) 호출 기록에 dp:1 이 남는다', async () => {
        const s = mk({ allow: UC_ALLOW, a: () => ok('{"cards":[]}') });
        const rq = req({ purpose: 'UC', system: UC_SYS, jsonPrefill: true });
        const o = await runLadder(rq, legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55');
        assert.ok(s.bodies[0].system.includes('<depth_standard>') && s.bodies[0].system.includes('<depth_slots>'));
        assert.ok(s.bodies[0].system.indexOf(UC_SYS) >= 0 && s.bodies[0].system.indexOf(UC_SYS) < s.bodies[0].system.indexOf('<depth_standard>'));
        assert.ok(!rq.system.includes('<depth_standard>'), '요청 객체의 system 은 바뀌지 않는다 → ③ 현행은 예전 프롬프트');
        assert.equal(records(s)[0].dp, 1);
    });
    await t('깊이: ① 가 실패해 ③ 현행으로 가면 예전 프롬프트 그대로 — 호출 기록에 dp 없음', async () => {
        const s = mk({ allow: UC_ALLOW, a: () => { throw new LadderRungError('server', 120, 'x'); }, aws: false });
        let legacySystem = 'unset';
        const rq = req({ purpose: 'UC', system: UC_SYS });
        const o = await runLadder(rq, async () => { legacySystem = rq.system; return { text: 'OLD', model: 'claude-haiku-4.5', priceModel: 'haiku-4.5' as const, usage: { input: 1, output: 1 } }; }, s.deps);
        assert.equal(o.provider, 'legacy'); assert.ok(!legacySystem.includes('<depth_standard>'));
        assert.equal(records(s)[0].dp, undefined);
    });
    await t('깊이: depthWhen 표지가 없는 호출(UC 매크로·교정)·지시문 설정이 없는 용도·이미 붙은 system 은 두 번 붙지 않는다', async () => {
        const s1 = mk({ allow: UC_ALLOW, a: () => ok('{}') });
        await runLadder(req({ purpose: 'UC', system: 'You fix one short paragraph' }), legacyOk(), s1.deps);
        assert.ok(!s1.bodies[0].system.includes('<depth_standard>'));
        const s2 = mk({ allow: { FlowAI: { effort: 'low', thinking: 'disabled' } } as any, a: () => ok('{}') });
        await runLadder(req({ purpose: 'FlowAI', system: 'SYS' }), legacyOk(), s2.deps);
        assert.ok(!s2.bodies[0].system.includes('<depth_standard>'));
        const s3 = mk({ allow: UC_ALLOW, a: () => ok('{}') });
        await runLadder(req({ purpose: 'UC', system: UC_SYS + '\n\n' + DEPTH_CORE }), legacyOk(), s3.deps);
        assert.equal(s3.bodies[0].system.split('<depth_standard>').length - 1, 1);
        assert.equal(records(s3)[0].dp, 1);
    });
    await t('깊이: depth-off 스위치(용도 배열·*) 한 줄이면 재배포 없이 지시문만 빠진다 — Haiku 5.5 는 그대로', async () => {
        const s = mk({ allow: UC_ALLOW, a: () => ok('{}') });
        await s.store.setEx(LLM_KEYS.depthOff, JSON.stringify(['UC']), 3600);
        const o = await runLadder(req({ purpose: 'UC', system: UC_SYS }), legacyOk(), s.deps);
        assert.equal(o.provider, 'a55'); assert.ok(!s.bodies[0].system.includes('<depth_standard>')); assert.equal(records(s)[0].dp, undefined);
        _resetLadderStateForTest();
        const s2 = mk({ allow: UC_ALLOW, a: () => ok('{}') });
        await s2.store.setEx(LLM_KEYS.depthOff, '*', 3600);
        await runLadder(req({ purpose: 'UC', system: UC_SYS }), legacyOk(), s2.deps);
        assert.ok(!s2.bodies[0].system.includes('<depth_standard>'));
        _resetLadderStateForTest();
        const s3 = mk({ allow: UC_ALLOW, a: () => ok('{}') });
        await s3.store.setEx(LLM_KEYS.depthOff, JSON.stringify(['DeepAnalysis']), 3600);
        await runLadder(req({ purpose: 'UC', system: UC_SYS }), legacyOk(), s3.deps);
        assert.ok(s3.bodies[0].system.includes('<depth_standard>'), '다른 용도의 스위치는 UC 에 영향 없음');
    });
    await t('깊이: 킬 스위치가 켜지면 지시문도 붙지 않는다(③ 만 부른다) · 라우트가 직접 붙일 때(모닝 브리핑)도 같은 스위치 — depthSuffixFor', async () => {
        const s = mk({ allow: { MorningBriefing: { effort: 'low', thinking: 'disabled', depth: true } } as any });
        assert.ok((await depthSuffixFor('MorningBriefing', 'SYS', s.deps)).includes('<depth_standard>'));
        assert.equal(await depthSuffixFor('MorningBriefing', 'SYS ' + DEPTH_CORE, s.deps), '');
        assert.equal(await depthSuffixFor('WIM', 'SYS', s.deps), '');
        await s.store.setEx(LLM_KEYS.off, JSON.stringify(['MorningBriefing']), 3600);
        _resetLadderStateForTest();
        assert.equal(await depthSuffixFor('MorningBriefing', 'SYS', s.deps), '');
    });
    await t('Sonnet 단: 딥 분석 설정이면 첫 호출이 Sonnet 5.5(적응형 사고 low) · 기록은 a55s · 비용은 Sonnet 단가($2/$10) · 월 원장과 오늘 Sonnet 지출에 쌓인다', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', timeoutMs: 24000, depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: () => ok('SONNET') });
        const o = await runLadder(req({ purpose: 'DeepAnalysis', timeoutMs: 55000 }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55s'); assert.equal(o.model, 'claude-sonnet-5.5'); assert.deepEqual(o.trail, ['a55s:ok']);
        assert.equal(s.bodies[0].model, A55S_MODEL); assert.deepEqual(s.bodies[0].output_config, { effort: 'low' }); assert.ok(!('thinking' in s.bodies[0]));
        const cost = (1000 * 2 + 500 * 10) / 1e6;
        assert.ok(Math.abs(o.costUsd - cost) < 1e-12);
        const month = Number(s.store.data.get(LLM_KEYS.cost(periodId(new Date(Date.UTC(2026, 9, 10, 12)))))); assert.ok(Math.abs(month - cost) < 1e-12);
        const day = Number(s.store.data.get(LLM_KEYS.sonnetDay('20261010'))); assert.ok(Math.abs(day - cost) < 1e-12);
        const r = records(s)[0]; assert.equal(r.v, 'a55s'); assert.equal(r.dp, 1); assert.ok(Math.abs(r.ca - cost) < 1e-12);
        assert.ok(s.bodies[0].system.includes('<depth_standard>'));
    });
    await t('Sonnet 단: 실패(가드 불통과)하면 Haiku 5.5 가 이어받고(depth:true 면 같은 깊이) Sonnet 몫의 비용도 센다 · Sonnet 문 닫힘은 Haiku 를 막지 않는다', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: (n) => (n === 1 ? ok('BAD') : ok('GOOD')) });
        const o = await runLadder(req({ purpose: 'DeepAnalysis', validate: (t: string) => t === 'GOOD' }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55'); assert.equal(o.text, 'GOOD'); assert.equal(o.trail[0].startsWith('a55s:guard'), true); assert.equal(o.trail[1], 'a55:ok');
        assert.equal(s.bodies[0].model, A55S_MODEL); assert.equal(s.bodies[1].model, 'claude-haiku-5-5');
        assert.ok(s.bodies[1].system.includes('<depth_standard>'));
        const r = records(s)[0]; assert.ok(Math.abs(r.ca - ((1000 * 2 + 500 * 10) + (1000 * 0.1 + 500 * 0.5)) / 1e6) < 1e-12);
        // Sonnet 429 → a55s 문만 닫힌다
        _resetLadderStateForTest();
        const s2 = mk({ allow, a: (n, c) => { if (c.body.model === A55S_MODEL) throw new LadderRungError('rate', 60, '429'); return ok('H'); } });
        const o2 = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s2.deps);
        assert.equal(o2.provider, 'a55');
        assert.ok(Number(s2.store.data.get(LLM_KEYS.breaker('a55s'))) > 0); assert.equal(s2.store.data.get(LLM_KEYS.breaker('a55')), undefined);
        const o3 = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s2.deps);
        assert.equal(o3.provider, 'a55'); assert.equal(s2.bodies.filter((b: any) => b.model === A55S_MODEL).length, 1, 'Sonnet 문이 닫혀 있는 동안은 다시 두드리지 않는다');
    });
    await t("깊이 'sonnet-only': 지시문은 Sonnet 단에만 — 이어받는 Haiku 5.5 단은 예전 프롬프트 그대로이고 호출 기록에 dp 가 없다", async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: 'sonnet-only', sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: (n) => (n === 1 ? ok('BAD') : ok('GOOD')) });
        const o = await runLadder(req({ purpose: 'DeepAnalysis', validate: (t: string) => t === 'GOOD' }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55');
        assert.ok(s.bodies[0].system.includes('<depth_standard>'), 'Sonnet 단에는 붙는다');
        assert.ok(!s.bodies[1].system.includes('<depth_standard>'), 'Haiku 이어받기에는 안 붙는다');
        assert.equal(records(s)[0].dp, undefined);
        // Sonnet 이 답하면 dp:1
        _resetLadderStateForTest();
        const s2 = mk({ allow, a: () => ok('S') });
        const o2 = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s2.deps);
        assert.equal(o2.provider, 'a55s'); assert.equal(records(s2)[0].dp, 1);
        // 일일 상한으로 Sonnet 을 건너뛰면 예전 프롬프트의 Haiku
        _resetLadderStateForTest();
        const s3 = mk({ allow, a: () => ok('H') });
        await s3.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.5', 3600);
        await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s3.deps);
        assert.ok(!s3.bodies[0].system.includes('<depth_standard>')); assert.equal(records(s3)[0].dp, undefined);
    });
    await t('Sonnet 단: 일일 상한($) 도달 · sonnet-off 스위치 · 월 상한이면 건너뛰고 Haiku 5.5 부터', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: () => ok('H') });
        await s.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.5', 3600);
        const o = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55'); assert.deepEqual(o.trail, ['a55s:sonnet-daycap', 'a55:ok']);
        assert.ok(s.bodies.every((b: any) => b.model !== A55S_MODEL));
        _resetLadderStateForTest();
        const s2 = mk({ allow, a: () => ok('H') });
        await s2.store.setEx(LLM_KEYS.sonnetOff, '1', 3600);
        const o2 = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s2.deps);
        assert.deepEqual(o2.trail, ['a55s:sonnet-off', 'a55:ok']);
        _resetLadderStateForTest();
        const s3 = mk({ allow, a: () => ok('H') });
        await s3.store.setEx(LLM_KEYS.cost(periodId(new Date(Date.UTC(2026, 9, 10)))), '199', 3600);
        const o3 = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s3.deps);
        assert.equal(o3.provider, 'legacy'); assert.deepEqual(o3.trail.slice(0, 2), ['a55s:cap', 'a55:cap']);
    });
    await t('Sonnet 단: 신선도 «증가분»(freshTier)에는 쓰지 않는다 — Haiku 5.5 만', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: () => ok('H') });
        const o = await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s.deps));
        assert.equal(o.provider, 'a55'); assert.ok(s.bodies.every((b: any) => b.model !== A55S_MODEL));
    });
    await t('Sonnet 단: 딥 분석 예열(withFreshTier sonnet) — 크레딧 안에서 Sonnet → Haiku 5.5 만, AWS(②③)로는 안 넘어간다 · 일일 상한이면 Sonnet 건너뜀', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: () => ok('S') });
        const o = await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s.deps), { sonnet: true });
        assert.equal(o.provider, 'a55s'); assert.equal(s.bodies[0].model, 'claude-sonnet-5-6'); assert.equal(o.model, 'claude-sonnet-5.6'); // 예열만 5.6
        // Sonnet·Haiku 둘 다 가드 실패 → AWS 로 넘기지 않고 건너뜀(옛 글 유지)
        const s2 = mk({ allow, a: () => ok('BAD') });
        let skipped = false;
        try { await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis', validate: (x: string) => x !== 'BAD' }), legacyOk('OLD'), s2.deps), { sonnet: true }); }
        catch (e: any) { skipped = e?.name === 'FreshTierSkipped'; }
        assert.ok(skipped, 'AWS·현행으로 넘어가지 않는다');
        // 일일 상한에 닿았으면 Sonnet 은 건너뛰고 Haiku 5.5
        const s3 = mk({ allow, a: () => ok('H') });
        await s3.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.6', 3600);
        _resetLadderStateForTest();
        const o3 = await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s3.deps), { sonnet: true });
        assert.equal(o3.provider, 'a55'); assert.deepEqual(o3.trail, ['a55s:sonnet-daycap', 'a55:ok']);
    });
    await t('Sonnet 단: 예열 몫 분리(warmDailyCapUsd) — 사용자는 예열 지출을 뺀 값으로 일일 상한을 세고, 예열은 자기 몫으로만 돈다 · 스위치를 끄면 옛 공용 규칙', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5, warmDailyCapUsd: 0.7 } } } as any;
        // ① 오늘 합계 3.6 중 예열 0.7 → 사용자 몫 2.9 < 3.5 → 사용자는 Sonnet 을 쓴다
        const s = mk({ allow, a: () => ok('S') });
        await s.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.6', 3600); await s.store.setEx(LLM_KEYS.sonnetWarmDay('20261010'), '0.7', 3600);
        const o = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55s', '예열을 뺀 사용자 지출 2.9 < 3.5');
        // ② 같은 합계인데 예열 0 이면 사용자 몫 3.6 ≥ 3.5 → 건너뜀
        _resetLadderStateForTest();
        const s2 = mk({ allow, a: () => ok('H') });
        await s2.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.6', 3600);
        const o2 = await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s2.deps);
        assert.deepEqual(o2.trail, ['a55s:sonnet-daycap', 'a55:ok']);
        // ③ 예열은 사용자 상한이 가득 차도 자기 몫이 남아 있으면 Sonnet — 그리고 쓴 만큼 예열 몫에 쌓인다
        _resetLadderStateForTest();
        const s3 = mk({ allow, a: () => ok('S') });
        await s3.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.6', 3600);
        const o3 = await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s3.deps), { sonnet: true });
        assert.equal(o3.provider, 'a55s', '사용자 상한이 가득 차도 예열 몫으로 돈다');
        assert.ok(Number(await s3.store.get(LLM_KEYS.sonnetWarmDay('20261010'))) > 0, '예열 지출이 예열 몫에 쌓인다');
        // ④ 예열 몫이 소진되면 예열은 Sonnet 을 건너뛴다(Haiku 5.5 → 그래도 AWS 로는 안 감)
        _resetLadderStateForTest();
        const s4 = mk({ allow, a: () => ok('H') });
        await s4.store.setEx(LLM_KEYS.sonnetWarmDay('20261010'), '0.7', 3600);
        const o4 = await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s4.deps), { sonnet: true });
        assert.deepEqual(o4.trail, ['a55s:sonnet-warmcap', 'a55:ok']);
        // ⑤ 스위치를 끄면 옛 규칙 — 합계 3.6 ≥ 3.5 이면 예열도 건너뜀(예열 몫 0.7 은 무시)
        _resetLadderStateForTest();
        const s5 = mk({ allow, a: () => ok('H') });
        await s5.store.setEx(LLM_KEYS.sonnetDay('20261010'), '3.6', 3600); await s5.store.setEx(LLM_KEYS.warmSepOff, '1', 3600);
        const o5 = await withFreshTier(() => runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s5.deps), { sonnet: true });
        assert.deepEqual(o5.trail, ['a55s:sonnet-daycap', 'a55:ok']);
        // 상태에 몫이 나온다
        _resetLadderStateForTest();
        const st = await ladderStatus(s5.deps);
        assert.equal(st.warmSeparation, false); assert.deepEqual(st.sonnet, { DeepAnalysis: { dailyCapUsd: 3.5, warmDailyCapUsd: 0.7 } });
    });
    await t('허용 목록: 깊이 지시문은 UC(표지 있음)·모닝 브리핑·딥 분석에만, Sonnet 은 딥 분석에만(일일 상한 5달러 이하) — 가디언·플로우·크로스섹터는 예전 프롬프트', () => {
        const dep = Object.entries(LADDER_PURPOSES).filter(([, c]) => c.depth).map(([k]) => k).sort();
        assert.deepEqual(dep, ['DeepAnalysis', 'MorningBriefing', 'UC']);
        assert.equal(LADDER_PURPOSES.DeepAnalysis.depth, 'sonnet-only');
        assert.equal(LADDER_PURPOSES.UC.depthWhen, 'HOW TO READ THE MONEY SIGNALS');
        const so = Object.entries(LADDER_PURPOSES).filter(([, c]) => c.sonnet).map(([k]) => k);
        assert.deepEqual(so, ['DeepAnalysis']);
        assert.ok(LADDER_PURPOSES.DeepAnalysis.sonnet!.dailyCapUsd <= 5);
        assert.ok(LADDER_PURPOSES.DeepAnalysis.sonnet!.timeoutMs + (LADDER_PURPOSES.DeepAnalysis.timeoutMs ?? 0) <= 60_000, 'Sonnet + Haiku 이어받기가 라우트 60초 안');
    });
    await t('상태: ladderStatus 에 깊이·Sonnet 스위치와 오늘 Sonnet 지출이 나온다 · summarizeCalls 가 a55s 를 따로 센다', async () => {
        const allow = { DeepAnalysis: { effort: 'low', thinking: 'disabled', depth: true, sonnet: { timeoutMs: 34000, effort: 'low', thinking: 'adaptive', dailyCapUsd: 3.5 } } } as any;
        const s = mk({ allow, a: () => ok('X') });
        await s.store.setEx(LLM_KEYS.depthOff, JSON.stringify(['UC']), 3600);
        await runLadder(req({ purpose: 'DeepAnalysis' }), legacyOk('OLD'), s.deps);
        const st = await ladderStatus(s.deps);
        assert.equal(st.depthOff, JSON.stringify(['UC'])); assert.equal(st.sonnetOff, null); assert.ok(st.sonnetTodayUsd > 0);
        assert.deepEqual(st.depth, { DeepAnalysis: true }); assert.deepEqual(st.sonnet, { DeepAnalysis: { dailyCapUsd: 3.5 } });
        const stats = summarizeCalls(records(s));
        assert.ok(stats[0].byProvider['a55s'] && stats[0].byProvider['a55s'].n === 1);
    });
    await t('배선: 모닝 브리핑 — v1(되돌림 스위치)은 라우트가 같은 스위치로 지시문을 붙이고 ③ 은 옛 지시 그대로 · v2 는 지시문 안의 <depth_standard> 로 일반 깊이 지시를 받지 않는다(10/25)', async () => {
        const src = fs.readFileSync(path.join(root, 'src/app/api/guardian/briefing/generate/route.ts'), 'utf8');
        assert.match(src, /legacy\.systemPrompt \+ await depthSuffixFor\('MorningBriefing', legacy\.systemPrompt\)/);
        assert.match(src, /prompts: \{ systemPrompt: system, userPrompt \}/);
        assert.match(src, /system: dateAnchor\(\) \+ financeTermsRule\(\) \+ system,/);
        assert.match(src, /bedrockLegacy\(legacy \? legacy\.systemPrompt : v2System, userPrompt\)/);
        assert.match(src, /system: financeTermsRule\(\) \+ system,/);
        const { MORNING_V2_SYSTEM } = await import('../src/lib/ai/morningBriefingV2');
        const s = mk({ allow: { MorningBriefing: { effort: 'low', thinking: 'disabled', depth: true } } as any });
        assert.equal(await depthSuffixFor('MorningBriefing', MORNING_V2_SYSTEM, s.deps), '', 'v2 지시엔 일반 깊이 지시가 붙지 않는다');
    });
    await t('관리자: depth-off · sonnet-off 액션과 깊이 전·후 필터(depth=1|0)가 있다', () => {
        const src = fs.readFileSync(path.join(root, 'src/app/api/admin/ai-ladder/route.ts'), 'utf8');
        assert.match(src, /action === 'depth-off'/); assert.match(src, /action === 'sonnet-off'/); assert.match(src, /depthOnly === '1' && !r\.dp/);
    });

    await t('JSON 복구: 객체 배열 항목의 «}» 하나가 빠진 응답(Sonnet·Haiku 5.5 의 알려진 실수)을 구조 문자만 더해 읽는다 — 글 내용·정상 JSON 은 그대로', () => {
        const good = { currentState: { ko: 'a' }, sections: [{ title: { ko: 't1' }, content: { ko: 'c1 "q"' } }, { title: { ko: 't2' }, content: { ko: 'c2' } }, { title: { ko: 't3' }, content: { ko: 'c3, {x}' } }], keyInsight: { ko: 'k' }, riskFlag: 'LOW' };
        const goodTxt = JSON.stringify(good);
        // 각 섹션의 «}» 하나씩 빠뜨린다: …"content":{…}},{"title"… → …"content":{…},{"title"… (마지막은 …}}] → …}])
        const broken = goodTxt.replace(/\}\},\{"title"/g, '},{"title"').replace('}}],"keyInsight"', '}],"keyInsight"');
        assert.notEqual(broken, goodTxt); assert.throws(() => JSON.parse(broken));
        const r = repairDroppedClosers(broken);
        assert.equal(r.repairs, 3); assert.deepEqual(JSON.parse(r.text), good);
        const j = normalizeJsonText(broken, 'object'); assert.equal(j.ok, true); assert.equal(j.repaired, true); assert.deepEqual(JSON.parse(j.text), good);
        // 정상 JSON 은 손대지 않는다
        assert.equal(repairDroppedClosers(goodTxt).repairs, 0); assert.equal(normalizeJsonText(goodTxt).repaired, undefined);
        // 문자열 안의 따옴표·중괄호·쉼표는 구조로 읽지 않는다 / 잘린 JSON 은 고치지 않는다
        assert.equal(repairDroppedClosers('{"a":"x,{y}","b":[1,2]}').repairs, 0);
        assert.equal(normalizeJsonText('{"a":{"b":1},"c":{"d":', 'object').ok, false);
        // 배열 응답은 복구 대상이 아니다
        assert.equal(normalizeJsonText('[{"a":1},{"b":2]', 'array').ok, false);
    });
    await t('JSON 복구: 사다리 ① 가 괄호 하나 빠진 JSON 을 주면 «json» 실패로 다음 단(비싼 재호출)으로 가지 않고 복구해 쓴다 — 기록에 rj:1', async () => {
        const good = { sections: [{ title: { ko: 't1' }, content: { ko: 'c1' } }, { title: { ko: 't2' }, content: { ko: 'c2' } }], keyInsight: { ko: 'k' } };
        const broken = JSON.stringify(good).replace(/\}\},\{"title"/g, '},{"title"').replace('}}],"keyInsight"', '}],"keyInsight"');
        const s = mk({ allow: { DeepAnalysis: { effort: 'low', thinking: 'disabled' } } as any, a: () => ok(broken) });
        const o = await runLadder(req({ purpose: 'DeepAnalysis', expectJson: true, validate: jsonKeysGate(['sections', 'keyInsight']) }), legacyOk('OLD'), s.deps);
        assert.equal(o.provider, 'a55'); assert.deepEqual(JSON.parse(o.text), good); assert.equal(s.a, 1);
        assert.equal(records(s)[0].rj, 1);
    });

    console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
