import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { convertStructureEdition, fromPreviousKey } from '../src/lib/gammaCache';
import { calculateGammaScore, normalizeGuardianSnapshot } from '../src/lib/guardianGamma';
import { gammaCacheBasis, gammaFacts, isGammaSqueezeAt } from '../src/lib/gammaModel';
import { optionMetrics } from '../src/lib/optionMetrics';
import { completeOptionBasis } from '../src/services/optionMetricsService';
import { dailyGex } from '../src/lib/gexHistoryModel';
import { mergeGexHistory } from '../src/lib/gexBackfillMerge';
import { resolveTrustCache } from '../src/lib/ai/trustCache';
import { flowStaleness } from '../src/lib/ai/trustLayer';
import { shouldFallbackToUpstash } from '../src/services/redisClient';

const src = (path: string) => readFileSync('src/' + path, 'utf8');
// Execute the relevant page effects and route branches with in-memory bindings only.
function run(code: string, scope: Record<string, any> = {}) {
    const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    return Function(...Object.keys(scope), js)(...Object.values(scope));
}
const shield = { spyGex: -1e8, spyGexSource: 'structure', qqqGex: 3e8, qqqGexSource: 'harvest',
    spySqueezeScore: 50, qqqSqueezeScore: 25, netGex: 2e8, source: 'LIVE' };

test('1 Guardian converts each known source independently and discards an ambiguous total', () => {
    const restore = (changes: any) => fromPreviousKey('guardian:snapshot:v3:ko', { gammaShield: { ...shield, ...changes } });
    const mixed = restore({});
    const g = mixed.gammaShield;
    assert.deepEqual([g.spyGex, g.qqqGex, g.netGex, g.spySqueezeScore, g.qqqSqueezeScore], [1e8, 3e8, 4e8, 41, 25]);
    assert.equal(normalizeGuardianSnapshot(mixed), mixed);
    assert.equal(restore({spyGexSource:'harvest_lambda', qqqGexSource:'structure'}).gammaShield.netGex, -4e8);
    const one = restore({qqqGexSource:'CACHE'}).gammaShield;
    assert.deepEqual([one.netGex, one.qqqGex, one.qqqGexIndex, one.squeezeLevel], [1e8, null, null, null]);
    const neither = restore({spyGexSource:null, qqqGexSource:null}).gammaShield;
    assert.deepEqual([neither.netGex, neither.gexIndex, neither.gexLabel], [null, null, '—']);
});

test('2 ranking excludes a touch at zero and selects only a strict crossing', () => {
    const row = { t:'MU', px:100, oi:60000, fl:100, gex:5, strikes:[95,100,105], flipDirection:'POS_TO_NEG' };
    const rows = convertStructureEdition({ rows: [
        {...row, gexCum:[5,0,5]}, row, {...row, fl:95, gexCum:[5,0,-5]}, {...row, gexCum:[0,0,5]}
    ] }, true).rows;
    assert.deepEqual(rows.map((r:any) => [r.fl,r.flipDirection]), [[null,null],[null,null],[100,'NEG_TO_POS'],[null,null]]);
    const route = src('app/api/ranking/deviation/route.ts');
    const edge = route.slice(route.indexOf('if (r.fl !== null'), route.indexOf('// ⑤⑥ 맥스페인'));
    const hits: any[] = [];
    run('for (const r of rows) {' + edge + '}', { rows, STRUCT_MIN_PRICE:10, NEAR:.01, pushStruct:(o:any)=>hits.push(o) });
    assert.deepEqual(hits.map(h=>h.metric), ['gammaFlipEdge']);
});

test('3 missing gamma never restores zero/HIGH or blocks a completed edition', () => {
    const debug = { contractsUsedForGex:2, gammaMissing:2 };
    const old = { netGex:0, squeezeScore:45, squeezeRisk:'HIGH', debug };
    for (const data of [old, {...old,debug:undefined,structure:{gexCum:[null,null]}}, {...old,debug:{gammaCoverage:0}}]) {
        const restored = convertStructureEdition({data}, true).data;
        assert.deepEqual([restored.netGex,restored.squeezeScore,restored.squeezeRisk], [null,null,null]);
    }
    const part = convertStructureEdition({rows:[{gex:0,sq:45,debug},{gex:0,sq:45}]},true);
    assert.deepEqual(part.rows.map((r:any)=>[r.gex,r.sq]), [[null,null],[null,null]]);
    assert.equal(convertStructureEdition({data:{...old,debug:{gammaMissing:0,contractsUsedForGex:2}}},true).data.netGex,0);
    for (const gex of [0,null]) {
        const metrics = new Map([['MU',optionMetrics({netGex:gex,squeezeScore:45},null)]]);
        const result = completeOptionBasis(metrics,'MU',{options_status:'OK',expiration:'2026-12-18',
            netGex:-1e8,squeezeScore:55,squeezeRisk:'HIGH'}, Date.parse('2026-12-11T16:00Z'));
        assert.deepEqual([result?.gex,result?.squeezeScore],[-1e8,55]);
    }
});

test('4 Flow effect repeats on sign/version change, skips same regime and retries the held key', async () => {
    const code = src('app/[locale]/app-view/flow/page.tsx');
    const start = code.indexOf('  useEffect(', code.indexOf('const [aiRetry,'));
    const effects = code.slice(start, code.indexOf('  const convictionLabel',start));
    const aiFlowKeyRef = {current:''};
    const calls: any[] = [];
    let aiFlow: any, retry: any;
    const render = async (net:number, modelVersion:number) => {
        const flowGamma = {...gammaFacts(net,100),modelVersion};
        run(effects, {ticker:'SPY',effectiveSession:'REG',locale:'ko',opiKnown:true,aiReady:true,aiRetry:0,
            aiFlow, aiFlowKeyRef, flowGamma, aiPayloadRef:{current:{regime:flowGamma}},
            useEffect:(fn:any)=>fn(), setAiFlow:(d:any)=>{aiFlow=d;}, setRiskExpanded:()=>{}, setAiRetry:()=>{},
            setTimeout:(f:any)=>{retry=f;}, fetch:async (_url:string, init:any)=>{
                calls.push(JSON.parse(init.body).flowData.regime);
                return {ok:true,json:async()=>({structuralThesis:{ko:'A'},retryAfterMs:1000})};
            }});
        await new Promise<void>(resolve=>setImmediate(resolve));
    };
    await render(1e7,3); await render(-1e7,3); await render(-2e7,3); await render(-2e7,4);
    assert.deepEqual(calls.map(r=>[r.gammaRegime,r.modelVersion]),[['long',3],['short',3],['short',4]]);
    await render(-2e7,4); retry(); await render(-2e7,4);
    assert.equal(calls.length,4);
    assert.match(effects,/opiKnown, flowGamma\.gammaRegime, flowGamma\.modelVersion/);
});

test('5 default history and both timeline readers keep two Intrinio days without mixing Harvest', async () => {
    const code = src('app/api/history/route.ts');
    const branch = code.slice(code.indexOf('const series ='),code.indexOf('data = downsample(merged.data)'));
    const bf = [{date:'2026-10-19',gex:10},{date:'2026-10-20',gex:-20}];
    let reads=0;
    const history = run('return async () => {'+branch+'return merged.data;}', {
        ticker:'MU',sym:'MU',days:10000,searchParams:new URLSearchParams(),getGexHistory:async()=>[],
        readGexBackfill:async()=>{reads++;return bf;},mergeGexHistory
    });
    const rows = await history();
    assert.equal(rows.length,2);
    assert.deepEqual(dailyGex<any>(rows).map(r=>r.gex),[-10,20]);
    const harvest = {producer:'harvest_lambda',timestamp:rows[1].timestamp,gex:30};
    assert.deepEqual(dailyGex<any>([...rows,harvest]).map(r=>r.gex),[30]);
    assert.equal(mergeGexHistory('MU',[harvest],bf as any,0).filled,0);
    assert.equal(reads,1);
    assert.match(src('components/history/GexTimeline.tsx'),/dailyGex\(data\)/);
    assert.match(src('components/app/AppGexTimeline.tsx'),/dailyGex\(raw\)/);
});

test('6 restored RLSI uses the live gamma formula and replaces the dampened contribution', () => {
    const result = normalizeGuardianSnapshot({gammaShield:{...shield,spyGex:-1e7,qqqGex:null,currentPrice:100,gammaFlipPoint:110},
        rlsi:{score:70,level:'NEUTRAL',gammaAdjustment:-1,components:{gammaScore:40,vixMultiplier:.8}}});
    assert.equal(calculateGammaScore(result.gammaShield).score,50);
    assert.deepEqual([result.rlsi.components.gammaScore,result.rlsi.gammaAdjustment,result.rlsi.score,result.rlsi.level],[50,0,71.2,'OPTIMAL']);
});

test('7 raw 0.599 and exact 0.600 have identical decisions across fresh, analysis and legacy paths', () => {
    const expression = (path:string,re:RegExp) => src(path).match(re)![1];
    const structure = expression('services/structureService.ts',/const pcr = (.*);/);
    const analysis = expression('services/stockApi.ts',/const putCallRatio = (totalCallsOI .*);/);
    const dash = expression('app/api/dashboard/unified/route.ts',/isGammaSqueeze: (isGammaSqueezeAt\(.*\)),/);
    for (const puts of [599,600,601]) {
        const pcr = run('return '+structure,{totalCallOI:1000,totalPutOI:puts});
        const ac = {gex:-109800000,callWall:101,pcr:run('return '+analysis,{totalCallsOI:1000,totalPutsOI:puts})};
        const old = convertStructureEdition({data:{netGex:-ac.gex,pcr:.60,underlyingPrice:100,levels:{callWall:101},
            structure:{callsOI:[1000],putsOI:[puts]}}},true).data;
        assert.equal(pcr,puts/1000);
        assert.equal(isGammaSqueezeAt(ac.gex,100,101,pcr),puts<600);
        assert.equal(run('return '+dash,{ac,price:100,isGammaSqueezeAt}),puts<600);
        assert.equal(old.isGammaSqueeze,puts<600);
    }
});

test('8 MobileGuardianShield has no low-compression claim for an absent grade', () => {
    const code = src('components/guardian/mobile/MobileGuardianShield.tsx');
    const body = run(code.slice(code.indexOf('function getCompressionBody'),code.indexOf('function getAiLogicPoints'))+'return getCompressionBody;');
    for (const lang of ['ko','ja','en']) {
        assert.equal(body(null,lang),'—');
        assert.equal(body(undefined,lang),'—');
        assert.notEqual(body('LOW',lang),'—');
    }
});

test('9 alternating gamma cannot bypass the existing slot, including competing claims', async () => {
    for (const kind of ['flow','deep']) {
        const slotKey = 'ai-'+kind+'-analysis:regen:g3:MU';
        assert.equal(shouldFallbackToUpstash(slotKey,true),true);
        let slot:any=null,claims=0,reads=0;
        const cached = {trust:1,tpl:{},basisTokens:{},generatedAt:new Date(Date.now()-600000).toISOString(),
            basisState:{price:100,gammaRegime:'long',modelVersion:3}};
        const io = {get:async(k:string)=>{if(k==='key')return cached;reads++;return slot;},
            set:async(k:string,v:any,ttl:number)=>{assert.equal(k,slotKey);assert.equal(ttl,300);if(slot)return false;slot=v;claims++;return true;}};
        const request = (gammaRegime:string) => resolveTrustCache({key:'key',ticker:'MU',slotKey,io,
            material:{ok:true,reasons:[]},recheck:()=>[],staleness:c=>flowStaleness(c.basisState,{price:100,gammaRegime,modelVersion:3})});
        for (let i=0;i<6;i++) {
            const sign=i%2?'long':'short';
            const result=await request(sign);
            if (i===0) {assert.equal(result.action,'generate'); cached.basisState.gammaRegime=sign;}
            else {
                assert.equal(result.action,'serve');
                assert.equal(result.mode,'plain');
                assert.equal(result.cached,cached);
                if (sign==='long') assert.ok(result.retryAfterMs!>0);
            }
        }
        assert.equal(claims,1); assert.equal(reads,4);
        slot=null;
        const next=await Promise.all([request('long'),request('long')]);
        assert.deepEqual(next.map(r=>r.action).sort(),['generate','serve']);
        assert.equal(claims,2);

        // Web and older clients take a different branch, including explicit event triggers.
        const route = src('app/api/'+(kind==='flow'?'flow/ai-analysis':'command/deep-analysis')+'/route.ts');
        const start = route.indexOf(kind==='flow'?'const storedAnalysis =':'if (!trust) {',route.indexOf('const forceRefresh ='));
        const branch = route.slice(start,route.indexOf('// ★ 재료가 없으면',start));
        const stored = {modelVersion:3,gammaRegime:'long',basis:{price:100},structuralThesis:'A',currentState:'A'};
        const attempt = run('return async (forceRefresh,regenDelayMs)=>{'+branch+'return "generate";}',{
            getFromCache:async()=>stored, TICKER:'MU',cacheKey:'key',GAMMA_MODEL_VERSION:3,trust:false,
            flowData:{regime:{netGex:-1e7}},snapshot:{structure:{netGex:-1e7}},gammaCacheBasis,
            reqBasis:{price:100},SERVER_PRICE_TOL:.03,hasEnoughFlowData:()=>true,isPoisoned:()=>false,
            checkFlowAnalysis:()=>({ok:true}),checkDeepAnalysis:()=>({ok:true}),NextResponse:{json:(v:any)=>v}
        });
        for (const forced of [false,true]) {
            const held = await attempt(forced,async (k:string)=>{assert.equal(k,slotKey);return 5000;});
            assert.equal(held.fromCache,true);
            assert.equal(held.retryAfterMs,5000);
            assert.equal(await attempt(forced,async()=>0),'generate');
        }
    }
});

test('UI original flip warnings and missing values', () => {
    const radar=src('components/FlowRadar.tsx');
    assert.match(radar,/ui\('gexFlipWarningAbove', \{ dist: gexFlipDist!\.toFixed\(1\)/);
    assert.match(radar,/ui\('gexFlipWarningBelow', \{ dist: Math\.abs\(gexFlipDist!\)\.toFixed\(1\)/);
    assert.match(src('app/[locale]/ticker/CommandSSRCards.tsx'),/gexLabel === 'UNKNOWN' \? '—' : gexLabel/);
    for (const file of ['components/intel/TacticalReportDeck.tsx','app/[locale]/watchlist/WatchlistClientPage.tsx'])
        assert.doesNotMatch(src(file),/\bUNKNOWN\b/);
});
