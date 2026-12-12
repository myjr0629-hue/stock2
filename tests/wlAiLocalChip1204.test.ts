/**
 * 12/4 «내 종목 AI 줄이 빠지는 행» — 저장 글이 지금 지형과 다르면 화면이 지금 가격으로 사실 줄을 그린다.
 * 실행: node_modules/.bin/ts-node -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true}' tests/wlAiLocalChip1204.test.ts
 */
import assert from 'node:assert/strict';
import { aiLineOrLocal, fillAiLine, localChipLine, type AiLineEntry, type AiLineRow } from '../src/lib/app/watchlistAiLine';
import { chipFragments } from '../src/lib/ai/watchlistV3';
import { AI_LEVEL_KEYS, distPct, fmtDistPct, sidesFor } from '../src/lib/app/watchlistAiLine';

// ANT 12/3 실제 사례: 글은 가격이 Gamma Flip $120 «위»일 때 썼고, 지금 $119.96 → 저장 글은 stale
const entry: AiLineEntry = {
  modelVersion: 3, gammaRegime: 'long',
  text: 'Gamma Flip $120 위 {GF}, 양(+) 감마 구간 · Call Wall $125까지 {CW}',
  chain: '2026-12-02', lv: { mp: 99, cw: 125, pf: 100, gf: 120 }, sides: { mp: 'a', cw: 'b', pf: 'a', gf: 'a' }, at: 1,
};
const row: AiLineRow = { netGex: -1, price: 119.96 * 0.99, maxPain: 99, callWall: 125, putFloor: 100, gammaFlipLevel: 120, chainDate: '2026-12-02' };
assert.equal(fillAiLine(entry, row), null, '옛 판: 줄 없음');
const got = aiLineOrLocal(entry, row, 'ko');
assert.ok(got && got.local, '새 판: 사실 줄');
assert.equal(got!.text, 'Gamma Flip $120 아래 1.0%, 음(−) 감마 구간 · Call Wall $125까지 5.3%');

// 지형이 맞으면 저장 글 그대로
const okRow: AiLineRow = { ...row, netGex: 1, price: 121 };
assert.equal(fillAiLine({ ...entry, modelVersion: undefined }, okRow), null);
assert.equal(fillAiLine(entry, { ...okRow, netGex: -1 }), null);
const ok = aiLineOrLocal(entry, okRow, 'ko');
assert.deepEqual(ok, { text: fillAiLine(entry, okRow), local: false });

// 서버 칩 조각과 같은 문구(가까운 둘, 자리표를 지금 가격 거리로 채움) — 세 언어 × 여러 가격
for (const price of [80, 99.5, 100.05, 110, 119.99, 120, 122, 124.99, 130]) {
  const lv = { mp: 99, cw: 125, pf: 100, gf: 120 } as const;
  const order = AI_LEVEL_KEYS.filter(k => lv[k] != null).sort((a, b) => distPct(price, lv[a]) - distPct(price, lv[b]));
  const f: any = { ticker: 'ANT', gamma: { gammaRegime: 'unknown' }, lv, sides: sidesFor(price, { ...lv }), order, darkPool: null };
  const fr = chipFragments(f);
  for (const loc of ['ko', 'en', 'ja'] as const) {
    const want = fr[loc].slice(0, 2).join(' · ').replace(/\{(MP|CW|PF|GF)\}/g, (_m, c: string) => fmtDistPct(distPct(price, (lv as any)[c.toLowerCase()])));
    assert.equal(localChipLine({ price, maxPain: 99, callWall: 125, putFloor: 100, gammaFlipLevel: 120, chainDate: '2026-12-02' }, loc), want, `${loc} ${price}`);
  }
}
// 가격·체인 없으면 줄 없음
assert.equal(localChipLine({ ...row, price: null }, 'ko'), null);
assert.equal(localChipLine({ ...row, chainDate: null }, 'ko'), null);
assert.equal(localChipLine({ price: 10, maxPain: null, callWall: null, putFloor: null, gammaFlipLevel: null, chainDate: '2026-12-02' }, 'ko'), null);
console.log('wlAiLocalChip1204 ok');
