import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gammaRegimeFromNet, gammaFacts, gammaLabel, gammaStateFromNet, signedGamma, gammaPinning } from '../src/lib/gammaModel';
import { gammaRegimeOf } from '../src/lib/app/flowEmptyStates';
import { levelsAt, gammaFlipTypeOf, displayLevels, levelsFromStructure, flipDirectionOf } from '../src/lib/optionLevelGate';
import { applyUnifiedOptionMetrics, optionMetrics } from '../src/lib/optionMetrics';
import { normalizedGex, dailyGex } from '../src/lib/gexHistoryModel';
import { computeGexStats } from '../src/lib/ai/deepSnapshot';
import { buildTrustFlowXml } from '../src/lib/ai/flowTrust';
import { deepMetricXml } from '../src/lib/ai/deepMaterialPrompt';
import { buildLineFacts, gammaClaimMismatch } from '../src/lib/ai/watchlistLine';
import { localChipLine } from '../src/lib/app/watchlistAiLine';
import { computeVolatilityRegime } from '../src/lib/metrics/volatilityRegime';
import { convictionInputsOf, scoreCommandConviction } from '../src/lib/commandConviction';

const cases = [
  [100, [5,7,-10], -1000, 'ALL_SHORT', null, 'short'],
  [101, [5,-7,-10], -1010, 'EXACT', 'POS_TO_NEG', 'short'],
  [101, [-5,7,10], 1010, 'EXACT', 'NEG_TO_POS', 'long'],
  [100, [0,0,0], 0, 'NO_DATA', null, 'unknown'],
  [100, [null,null,null], null, 'NO_DATA', null, 'unknown'],
] as const;

for (const [price, values, netGex, type, direction, expected] of cases) {
  for (const ticker of type === 'ALL_SHORT' ? ['MU', 'NFLX', 'AVGO'] : ['TEST']) {
    test(ticker + ' synthetic ' + JSON.stringify(values), () => {
      const profile = { strikes: [90,100,120], callsOI: [1,2,3], putsOI: [2,1,3], gexCum: [...values], netGex };
      const levels = levelsAt(profile, price);
      const flip = direction ? 100 : null;
      assert.equal(levels.gammaFlipType, type);
      assert.equal(levels.gammaFlipLevel, flip);
      assert.equal(flipDirectionOf(profile, flip), direction);
      const structure = { structure: profile, underlyingPrice: price, options_status: 'OK', levelsProducer: 'structureService',
        ...levels, netGex, flipDirection: direction };
      const lv = levelsFromStructure(structure);
      assert.equal(gammaFlipTypeOf(lv, displayLevels(lv, price), price), type);
      const m = optionMetrics(structure, null);
      const web = applyUnifiedOptionMetrics({ structure: {}, volatility: {} }, m);
      assert.equal(m.gammaRegime, expected.toUpperCase());
      assert.equal(gammaRegimeOf(m.gex), expected);
      assert.equal(web.structure.gammaRegime, expected === 'unknown' ? 'UNKNOWN' : expected.toUpperCase() + '_GAMMA');
      assert.equal(web.volatility.gexLabel, expected.toUpperCase());
      assert.equal(gammaRegimeFromNet(m.gexM), expected);
      const rt = { ...structure, price, levelsSource: 'structure', levelsChainDate: '2026-10-19',
        chainDate: '2026-10-19', maxPain: 99, callWall: 110, putFloor: 90 };
      const facts = buildLineFacts(ticker, rt)!;
      assert.equal(facts.gamma.gammaRegime, expected);
      assert.equal(gammaClaimMismatch('positive gamma zone', 'en', facts), expected !== 'long');
      assert.equal(gammaClaimMismatch('negative gamma zone', 'en', facts), expected !== 'short');
      if (flip) assert.match(localChipLine(rt,'en',4)!, expected === 'long' ? /above Gamma Flip.*positive gamma/ : /above Gamma Flip.*negative gamma/);
      const literal = JSON.stringify({ netGex, gammaRegime: expected, gammaFlipLevel: flip, flipDirection: direction, modelVersion: 3 });
      for (const prompt of [facts.factsText, deepMetricXml({ structure }), buildTrustFlowXml(ticker, { regime: structure, currentPrice: price }, '', '')]) {
        assert.ok(prompt.includes(literal));
        assert.ok(prompt.includes('Never infer gamma regime'));
      }
    });
  }
}

test('sign, invalid inputs and unsigned proximity', () => {
  assert.equal(signedGamma('call',.1,20),200);
  assert.equal(signedGamma('put',.1,20),-200);
  for (const x of [null, undefined, 0, NaN, Infinity, -Infinity, '1']) {
    assert.equal(gammaLabel(x),'UNKNOWN');
    assert.equal(gammaStateFromNet(x),'UNKNOWN');
    assert.equal(gammaFacts(x,100).gammaRegime,'unknown');
  }
  assert.equal(gammaPinning(-10,6).regime,'EXPLOSIVE');
  assert.equal(gammaPinning(10,-6).regime,'STABLE');
  assert.equal(levelsAt({ strikes:[100], callsOI:[1], putsOI:[1], gexCum:[0], netGex:-0.01 },100).gammaFlipType,'ALL_SHORT');
});

test('provenance, idempotence, ET day ordering and Deep statistics', () => {
  const base = { totalContracts:30, totalCallOI:10, totalPutOI:20, gex:7 };
  const legacy = { ...base, expiration:'2026-10-23', squeezeScore:0, atmIv:12, timestamp:Date.parse('2026-10-20T00:00Z') };
  const harvest = { ...base, optionVolume:100, ivSkew:0, impliedMovePct:1, timestamp:Date.parse('2026-10-20T19:00Z') };
  assert.equal(normalizedGex(legacy)?.gex,-7);
  assert.equal(normalizedGex(normalizedGex(legacy)!)?.gex,-7);
  assert.equal(normalizedGex(harvest)?.gex,7);
  assert.equal(normalizedGex({ ...base, producer:'structureService' })?.gex,-7);
  assert.equal(normalizedGex({ ...base, producer:'structureService', modelVersion:3 })?.gex,7);
  assert.equal(normalizedGex({ ...base, producer:'harvest_lambda' })?.gex,7);
  assert.equal(normalizedGex(base,true)?.gex,-7);
  assert.equal(normalizedGex({ ...base, signConvention:'unknown' }), null);
  assert.equal(normalizedGex(base), null);
  const rows = [harvest, {...base,timestamp:harvest.timestamp+100}, legacy, {...legacy,timestamp:legacy.timestamp-100,gex:5}];
  assert.deepEqual(dailyGex(rows).map(x=>x.gex),[-7,7]);
  assert.equal(computeGexStats(rows)?.totalDays,2);
  assert.equal(computeGexStats(rows)?.flipEvents.length,1);
});

test('negative exposure increases squeeze and volatility, decreases conviction', () => {
  const s = readFileSync('src/services/structureService.ts','utf8');
  const squeeze = new Function('netGex',s.slice(s.indexOf('let squeezeScore = 0;'),s.indexOf('// 2. ATM Gamma Concentration'))+'return squeezeScore;');
  assert.deepEqual([-350e6,350e6].map(n=>squeeze(n)),[35,4]);
  const scores = [-1e8,1e8].map(netGex=>computeVolatilityRegime({netGex, underlyingPrice:100, gammaFlipLevel:100, squeezeScore:0, atmIv:20, gammaConcentration:0}).regimeScore);
  assert.deepEqual(scores,[35,15]);
  assert.deepEqual([-1e8,1e8].map(gex=>scoreCommandConviction(convictionInputsOf({gex}))?.score),[45,55]);
});

test('structure cache, last-good, archive and shard keys isolate v3', () => {
  for (const [file,key] of [['services/structureService','structure:v3:'],['services/structureService','structure:lastgood:v3:'],
    ['lib/sessionArchive','levels:v3'],['services/optionMetricsService','structure:v3:'],['app/api/cron/structure-build/route','structure:part:v3']]) {
    const s = readFileSync('src/'+file+'.ts','utf8');
    assert.ok(s.includes(key),file);
    assert.doesNotMatch(s,/structure:(?:part:)?v2:/);
  }
});
