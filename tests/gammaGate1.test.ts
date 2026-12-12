import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as model from '../src/lib/gammaModel';
import * as cache from '../src/lib/gammaCache';
import { getGexLevel, normalizeGexToIndex } from '../src/lib/guardianGamma';
import { gammaCrossings, levelsAt, flipDirectionOf } from '../src/lib/optionLevelGate';
import { optionMetrics, applyOptionMetrics } from '../src/lib/optionMetrics';
import { completeOptionBasis, editionLevels } from '../src/services/optionMetricsService';
import { normalizedGex, dailyGex } from '../src/lib/gexHistoryModel';
import { mergeGexHistory } from '../src/lib/gexBackfillMerge';
import { computeGexStats } from '../src/lib/ai/deepSnapshot';
import { staleBasisFromFlowData, staleNowFromFlowData } from '../src/lib/ai/flowTrust';
import { staleBasisFromDeepSnapshot, staleNowFromDeepSnapshot } from '../src/lib/ai/deepTrust';
import { guardianNumsFromAiContext, guardianNumsFromContext } from '../src/lib/ai/guardianGammaBasis';
import { flowStaleness } from '../src/lib/ai/trustLayer';
import { resolveTrustCache } from '../src/lib/ai/trustCache';

const src = (path: string) => readFileSync('src/' + path, 'utf8');
// Exercise private functions in isolation without loading page effects, workers or real storage.
function run(code: string, bindings: Record<string, any> = {}) {
    const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    return Function(...Object.keys(bindings), 'exports', js)(...Object.values(bindings), {});
}
function fn(file: string, name: string, deps: Record<string, any> = {}) {
    const tree = ts.createSourceFile(file, src(file), ts.ScriptTarget.Latest, true);
    const f = tree.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
    return run(f.getText(tree) + '\nreturn ' + name, deps);
}
const profile = (gexCum: number[]) => ({ strikes: [95,100,105], callsOI: [1,2,3], putsOI: [3,2,1], gexCum });
const data = { netGex: -1e8, squeezeScore: 50, levelsProducer: 'structureService', underlyingPrice: 100, pcr: .5,
    levels: { callWall: 101, putFloor: 95 }, structure: profile([5, -1, -5]), gammaFlipLevel: 100, gammaFlipType: 'EXACT',
    options_status: 'OK', expiration: '2026-12-18', modelVersion: 3, flipDirection: 'POS_TO_NEG' };
const intel = 'app/api/intel/snapshot/route.ts';
const dashboard = 'components/LiveTickerDashboard.tsx';
const radar = 'components/FlowRadar.tsx';

test('G01 Intel legacy null', () => {
    const sanitize = fn(intel, 'sanitizeStoredSnapshot', {...model});
    const result = sanitize({ tickers: [{ gex: -100 }], sector_summary: { total_gex: -100 } }).data;
    const fmt = fn('components/intel/TacticalReportDeck.tsx','fmtGex');
    assert.equal(fmt(result.sector_summary.total_gex), '—');
    assert.equal(result.sector_summary.dominant_regime,'UNKNOWN');
    assert.match(src('components/intel/TacticalReportDeck.tsx'),/regime === 'NEUTRAL' \? 'NEUTRAL' : '—'/);
    assert.equal(fmt(0), '0');
    assert.equal(fmt(-1e6), '-1M');
});

test('G02 dashboard v2 hydration', () => {
    const code = src('stores/dashboardStore.ts');
    const merge = run('return (' + code.slice(code.indexOf('merge: (persisted')+7, code.indexOf('},\n        }\n    )', code.indexOf('merge: (persisted'))+1) + ')', {...model});
    const old = { tickers: { NVDA: { netGex: -100, squeezeScore: 71 } }, selectedTicker: 'NVDA' };
    for (const version of [undefined,2]) {
        const restored = merge({ ...old, modelVersion: version }, { tickers: {} });
        assert.deepEqual(restored.tickers, {});
        assert.equal(restored.selectedTicker, 'NVDA');
    }
    assert.equal(merge({ ...old, modelVersion: 3 }, {}).tickers.NVDA.squeezeScore, 71);
    const update = run('return (updated,incoming)=>{' + code.slice(code.indexOf("for (const field of ['netGex'"), code.indexOf('// Explicit null invalidates')) + 'return updated;}');
    assert.equal(update({ ...old.tickers.NVDA }, { netGex: null, squeezeScore: null }).squeezeScore, null);
});

test('G03 dual TTL and legacy XS shard', async () => {
    const writes = new Map<string,any>();
    let jitterCalls = 0;
    const save = fn('services/redisClient.ts','setInCache', { gammaEditionKey:()=>true, require:()=>cache, applyJitter: (n:number) => n + ++jitterCalls,
        setSingleCache: async (k:string,v:any,_ttl:number,ttl:number) => { writes.set(k,{v,ttl}); return true; } });
    await save('structure:part:v3:0',{ rows: [{ t: 'MU', gex: -1e8, sq: 50, cOI: 3, pOI: 4 }], ts: 123 },259200);
    const legacy = writes.get('structure:part:v2:0');
    assert.equal(legacy.ttl,writes.get('structure:part:v3:0').ttl);
    assert.equal(legacy.v.rows[0].gex,1e8);
    assert.equal(legacy.v.rows[0].sq,41);
    const upgrade = fn('../scripts/lambda-xs/source-adapter.js', 'upgradePart');
    assert.deepEqual(upgrade(legacy.v),cache.convertStructureEdition(legacy.v,true));
    assert.equal(upgrade(legacy.v).rows[0].sq,50);
    await save('structure:v3:MU',{data,timestamp:123},259200);
    const {v,ttl} = writes.get('structure:v2:MU');
    assert.equal(ttl,writes.get('structure:v3:MU').ttl);
    assert.deepEqual(v.data.structure.gexCum,[-5,1,5]);
    assert.equal(v.data.netGex,1e8);
    assert.equal(v.data.flipDirection,'NEG_TO_POS');
    assert.deepEqual(v.data.structure.callsOI,data.structure.callsOI);
    assert.equal(cache.convertStructureEdition(v,true).data.squeezeScore,50);
    assert.equal(data.netGex,-1e8);
});

test('G04 XS rejects old map', async () => {
    let version: number | undefined;
    const code = src('services/xsScores.ts').split('type Grade')[1];
    const service = run('type Grade'+code+'\nreturn {load,xsSnapshotOverride,xsOverride}', { ...model,
        process:{env:{}}, ALPHA_V3_CONFIG:{GRADE_THRESHOLDS:{}}, getFromCache: async () => ({modelVersion:version, date:'today',
            scores: Object.fromEntries(Array.from({length:101},(_,i)=>['T'+i,88]))}) });
    for (version of [undefined,3,2]) {
        await service.load();
        const original = {score:61,ticker:'T0'};
        assert.equal(service.xsSnapshotOverride('T0',original).score,version===3?88:61);
        assert.equal(service.xsOverride(original).score,version===3?88:61);
    }
    assert.match(src('../scripts/lambda-xs/index.js'),/redisSet\('cache:xs:scores', \{ modelVersion: 3/);
});

test('G05 squeeze parity', () => {
    for (const net of [1e8, -1e8, 0, null]) assert.equal(model.isGammaSqueezeAt(net,100,100,.5),net===-1e8);
    assert.equal(model.isGammaSqueezeAt(-1e8,100,100,null), false);
    assert.deepEqual([null,0,20,45,70].map(model.squeezeRiskOf),[null,'LOW','MEDIUM','HIGH','EXTREME']);
    for (const file of ['services/powerEngine.ts','services/structureService.ts','app/api/dashboard/unified/route.ts'])
        assert.match(src(file),/isGammaSqueezeAt\(/);
});

test('G06 bar and Flow warning', () => {
    assert.equal(model.gammaBar(-1010,101,100),false);
    assert.equal(model.gammaBar(-1010,99,100),true);
    assert.equal(model.gammaBar(null,101,100),null);
    const code = src(radar);
    const warn = run('return (netGex,flipDirection)=>{'+code.slice(code.indexOf('const kind = gammaRegimeFromNet(netGex);', code.indexOf('const isNearGexFlip')),code.indexOf('if (warning) warning +=',code.indexOf('const isNearGexFlip')))+'return flipWarning;}',{
        ...model, currentPrice:101, flipLevel:100, ui:(k:string)=>k, gexFlipDist:1,formatLevelPrice:String });
    assert.equal(warn(-1010,'POS_TO_NEG'),'gexFlipWarningAbove');
    assert.equal(warn(1010,'NEG_TO_POS'),'gexFlipWarningAbove');
    assert.equal(warn(null,null),'—');
});

test('G07 strict crossing', () => {
    for (const values of [[5,0,5],[-5,0,-5],[0,0,1],[5,0,0]]) {
        const p=profile(values);
        assert.deepEqual(gammaCrossings(p),[]);
        assert.equal(levelsAt(p,100).gammaFlipLevel,null);
        assert.equal(flipDirectionOf(p,100),null);
    }
    const lambdaCross = fn('../scripts/lambda-cross-sector/indexLevels.js','isGammaCrossing');
    assert.equal(lambdaCross(profile([5,0,5]),100),false);
    assert.equal(lambdaCross(profile([5,0,-5]),100),true);
    assert.equal(flipDirectionOf(profile([5,0,-5]),100),'POS_TO_NEG');
    assert.equal(flipDirectionOf(profile([-5,0,5]),100),'NEG_TO_POS');
});

test('G08 dealer zero and dash', () => {
    const polarity = model.gammaRegimeFromNet(0);
    assert.equal(polarity, 'unknown');
    const page=src('app/[locale]/app-view/dash/page.tsx');
    const read=run('return '+page.slice(page.indexOf('const readGamma = ')+18,page.indexOf('\n  };',page.indexOf('const readGamma = '))+5));
    assert.equal(read({polarity}), '—');
    assert.match(page,/value: dealerGamma && \(dealerGamma.polarity === 'long' \|\| dealerGamma.polarity === 'short'\)/);
});

test('G09 sector sum', () => {
    for (const component of ['SectorPulseDashboard','SectorSessionGrid','M7OptionsPulse']) {
        const code=src('components/intel/'+component+'.tsx');
        assert.match(code,/const totalGex = totalNetGex/);
        assert.doesNotMatch(code,/gammaShort > (stats\.)?gammaLong/);
    }
    const total = model.totalNetGex([1,1,-10,null]);
    assert.equal(total,-8);
    assert.equal(model.gammaLabel(total),'SHORT');
    assert.equal(model.totalNetGex([null,NaN]),null);
    for (const file of [intel,'app/[locale]/app-view/intel/page.tsx']) {
        assert.match(src(file),/dominantRegime = gammaLabel\(totalGex\)/);
        assert.doesNotMatch(src(file),/gammaLong > .*gammaShort/);
    }
});

test('G10 unrounded Guardian fallback', () => {
    const brief = fn('../scripts/ec2-guardian-worker.js','generateFallbackBriefing');
    const netGex=1e7, gexIndex=normalizeGexToIndex(netGex);
    assert.equal(gexIndex,0);
    assert.equal(getGexLevel(netGex),'LONG_GAMMA');
    const text=brief({gammaShield:{netGex,gexIndex}},'2026-12-11');
    assert.match(text.en,/long gamma/);
    assert.match(text.ko,/롱 감마/);
    assert.match(text.ja,/ロングガンマ/);
    assert.doesNotMatch(brief({gammaShield:{netGex:0,gexIndex}},'').en,/short gamma/);
});

test('G11 RLSI invariant to flip side', () => {
    const score=fn('lib/guardianGamma.ts','calculateGammaScore',{...model});
    const calc=(gammaFlipPoint:number,netGex:number)=>score({netGex,gammaFlipPoint,currentPrice:100,gexIndex:0,squeezeRisk:30,confidence:'HIGH'}).score;
    assert.deepEqual([calc(90,1e7),calc(110,1e7),calc(90,-1e7),calc(110,-1e7)],[50,50,40,40]);
});

test('G12 AI changed gamma or version', async () => {
    const before={currentPrice:101,price:101,session:'REG',regime:{netGex:1e7,modelVersion:3}};
    const oldShield = guardianNumsFromContext({gammaShield:{...before.regime,gexIndex:0}});
    const newShield = guardianNumsFromAiContext({netGex:-1e7,modelVersion:3,gexIndex:0});
    assert.equal(oldShield.gammaRegime,'long');
    assert.equal(newShield.gammaRegime,'short');
    assert.equal(newShield.modelVersion,3);
    const basis=staleBasisFromFlowData(before);
    const now=staleNowFromFlowData({...before,regime:{netGex:-1e7,modelVersion:3}});
    assert.equal(flowStaleness(basis,now).level,'stale');
    assert.equal(flowStaleness({...basis,modelVersion:2},staleNowFromFlowData(before)).level,'stale');
    assert.equal(flowStaleness(basis,staleNowFromFlowData(before)).level,'fresh');
    assert.equal(flowStaleness(staleBasisFromDeepSnapshot({...before,structure:before.regime}),
        staleNowFromDeepSnapshot({...before,structure:{netGex:-1e7}})).level,'stale');
    const stage = await resolveTrustCache({key:'test',slotKey:'test',ticker:'T',material:{ok:true,reasons:[]},recheck:()=>[],
        staleness:c=>flowStaleness(c.basisState,now),io:{get:async()=>({tpl:{},basisState:basis,trust:1,basisTokens:{},generatedAt:new Date().toISOString()}),set:async()=>{assert.fail()}}});
    assert.equal(stage.action,'serve');
    assert.ok(stage.action === 'serve' && stage.mode === 'plain' && stage.retryAfterMs! > 0);
    for (const path of ['command/deep-analysis','flow/ai-analysis']) {
        assert.match(src('app/api/'+path+'/route.ts'),/storedAnalysis\?\.modelVersion === nowGamma.modelVersion\s*&& storedAnalysis.gammaRegime === nowGamma.gammaRegime/);
    }
});

const harvest = { timestamp: Date.parse('2026-10-20T19:00Z'), producer:'harvest_lambda', expiryScope:'ALL', gex:-100,flipLevel:110 };
test('G13 no mixed maturity transitions', () => {
    const weekly={...harvest, timestamp:harvest.timestamp-86400000, producer:'structureService', expiryScope:'WEEKLY',gex:-10};
    assert.equal(normalizedGex<{gex:number; producer:string}>(weekly)?.gex,10);
    assert.deepEqual(dailyGex([weekly,harvest]).map(r=>r.gex),[-100]);
    assert.equal(computeGexStats([weekly,harvest]),null);
    const next={...harvest,timestamp:harvest.timestamp+86400000};
    assert.deepEqual(computeGexStats([weekly,harvest,next])?.flipEvents,[]);
    assert.equal(computeGexStats([weekly,harvest,{...next,gex:10}])?.flipEvents.length,1);
    assert.equal(mergeGexHistory('MU',[harvest],[{date:'2026-10-19',gex:-10} as any],0).filled,0);
});

test('G14 no midpoint events', () => {
    const rows=dailyGex([harvest,{...harvest,flipLevel:120,timestamp:harvest.timestamp+86400000}]);
    assert.deepEqual(rows.map(r=>r.flipLevel),[null,null]);
    assert.match(src('../harvest_lambda/index.js'),/flipMethod:'NONE',flipLevel:null/);
    assert.doesNotMatch(src('app/api/command/unified/route.ts'),/curr.flipLevel - prev.flipLevel/);
});

test('G15 cron query and nested flow', async () => {
    const code=src('app/api/cron/harvest-history/route.ts');
    let saved:any;
    const collect=run('return async ()=>{'+code.slice(code.indexOf('const gexResults:'),code.indexOf('results.gex ='))+'}',{
        ...model, HARVEST_TICKERS:['MU'],baseUrl:'https://example.invalid',process:{env:{}},saveGexSnapshot:async (x:any)=>{saved=x;},
        fetch:async (url:string)=>({ok:new URL(url).searchParams.get('t')==='MU',json:async()=>({flow:{gex:0,modelVersion:3,gammaFlipLevel:99},price:100})})});
    await collect();
    assert.equal(saved.gex,0);
    assert.equal(saved.expiryScope,'WEEKLY');
    assert.equal(saved.flipLevel,99);
    assert.equal(saved.gammaRegime,'UNKNOWN');
});

test('G16 Guardian legacy worker and marked echo', async () => {
    const current = {gammaShield:{netGex:50,modelVersion:3}};
    const old = {gammaShield:{spyGex:-8e6,spyGexSource:'structure',qqqGex:-2e6,qqqGexSource:'structure',gexIndex:-1,gexChange:27}};
    const db:any = {'guardian:snapshot:v3:ko':current,'guardian:snapshot:en':old,'guardian:snapshot:lastgood:ja':current};
    const calls:string[][]=[];
    const rows=await cache.readGammaEditions<any>(['guardian:snapshot:v3:ko','guardian:snapshot:v3:en','guardian:snapshot:v3:lastgood:ja','other'],
        async keys=>{calls.push(keys);return keys.map(k=>db[k]??null)});
    assert.deepEqual(calls[1],['guardian:snapshot:en','guardian:snapshot:lastgood:ja']);
    assert.equal(rows[0],current);
    assert.equal(rows[1].gammaShield.netGex,1e7);
    assert.equal(rows[1].gammaShield.gexLevel,'LONG_GAMMA');
    assert.equal(rows[1].gammaShield.gexChange,null);
    assert.equal(rows[1].gammaShield.squeezeLevel,null);
    assert.equal(rows[1].gammaShield.squeezeRisk,null);
    assert.equal(rows[2],current);
    assert.equal(rows[3],null);
});

test('G17 cold metrics and gauge', () => {
    const m=optionMetrics(null,null);
    m.pcr=1.1;
    const basis=new Map([['MU',m]]);
    const out=completeOptionBasis(basis,'MU',data,Date.parse('2026-12-11T16:00Z'));
    assert.equal(applyOptionMetrics({},basis.get('MU')).netGex,-1e8);
    assert.equal(out?.pcr,1.1);
    assert.equal(out?.squeezeScore,50);
    assert.equal(editionLevels(out)?.gammaFlipLevel,100);
    assert.match(src('app/api/live/ticker/route.ts'),/completeOptionBasis\(await optionBasis, ticker, structureResult\)/);
    assert.match(src(dashboard),/netGex=\{structure\?\.netGex \?\? null\}/);
    assert.match(src(dashboard),/SQZ \{volatilityData\?\.squeezeScore == null \? '—'/);
    assert.doesNotMatch(src(dashboard),/const risk = structure\?\.squeezeRisk \|\| 'LOW'/);
    const gauge=src('components/GammaPressureGauge.tsx');
    assert.doesNotMatch(gauge,/squeezeRisk = 'LOW'|netGex == null\) return null/);
    assert.match(gauge,/squeezeRisk \?\? '—'/);
});

test('G17b complete legacy editions', async () => {
    const wrapped={data,timestamp:123};
    const keys=['structure:v3:T','structure:lastgood:v3:T:auto','structure:exp:v3:T:2026-12-18','session:levels:v3:T:2026-12-11:p'];
    const old=['structure:v2:T','structure:lastgood:T:auto','structure:v1:T:2026-12-18','session:levels:T:2026-12-11:p'];
    const rows=await cache.readGammaEditions<any>(keys,async batch=>batch.map(k=>!old.includes(k)?null:k.startsWith('session:')?{kind:'levels',value:wrapped}:wrapped));
    rows.forEach(row=>assert.equal((row.value??row).data.netGex,1e8));
    assert.equal(cache.oldStructureKey('other:v3:T'),null);
});

test('G18 watchlist empty denominator', () => {
    assert.equal(model.longGammaRatioOf([null,undefined,NaN,0]),null);
    assert.equal(model.longGammaRatioOf([-1,null]),0);
    assert.equal(model.longGammaRatioOf([1,-1,null]),.5);
    assert.match(src('app/[locale]/watchlist/WatchlistClientPage.tsx'),/longGammaRatio == null \? '—'/);
});

test('UI1 SSR unknown', () => {
    assert.match(src('app/[locale]/ticker/CommandSSRCards.tsx'),/gammaLabel\(structure\?\.netGex/);
    assert.equal(model.gammaLabel(null),'UNKNOWN');
});
test('UI2 NET GEX missing', () => {
    assert.match(src(dashboard),/Number.isFinite\(structure\?\.netGex\).*"—"/);
    assert.match(src(dashboard),/_gexShort \? t\('netGexVolatile'\) : '—'/);
});
test('UI3 Flow unknown', () => {
    assert.match(src(radar),/regime === 'EXPLOSIVE' \? 'VOLATILE' : '—'/);
    assert.match(src(radar),/squeezeProbability.isLoading \? '—' : pct/);
    assert.match(src(radar),/gammaRegimeFromNet\(netGex\) === 'unknown'\) return '—'/);
});
test('UI4 Intel three locales original all-short copy', () => {
    const briefing = fn(intel,'generateNextDayBriefing',{...model})([{ticker:'MU',change_pct:-1,gex:-1,rsi:50,rvol:1}],
        {dominantRegime:'SHORT',avgPcr:1,totalGex:-1,gainers:0,losers:1,outlook:'NEUTRAL'}).briefing;
    assert.match(briefing.bullets.join(' '),/1종 Short Gamma<\/mark> — 혼조세/);
    assert.match(briefing.bulletsEN.join(' '),/1 Short Gamma<\/mark> — mixed/);
    assert.match(briefing.bulletsJP.join(' '),/1銘柄ショートガンマ<\/mark> — 混在/);
});
