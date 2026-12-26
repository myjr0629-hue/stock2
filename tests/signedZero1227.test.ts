import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { signedPercent } from '../src/lib/app/displayNumbers';
import { signedPct } from '../src/lib/todayPicks/copy';

// ① 반올림해 0 이면 부호가 없다
for (const v of [0, -0, 0.004, -0.004, -0.0049]) assert.equal(signedPercent(v, 2), '0.00%');
for (const v of [0.04, -0.04]) { assert.equal(signedPercent(v, 1), '0.0%'); assert.equal(signedPct(v), '0.0%'); }
// ② 0 이 아닌 값(정규장 등락 대부분)은 숫자·방향이 예전과 같다 — 빼기표 글자만 «−»로 통일
for (let i = -2000; i <= 2000; i++) {
    const v = i / 97; if (Math.abs(v) < 0.005) continue;
    const old = `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
    assert.equal(signedPercent(v, 2), old.replace('-', '−'));
}
// ③ 앱 화면(가디언·플로우·인텔 제외)에 «부호를 반올림 전에 정하는» 옛 식이 남지 않았다
const root = join(__dirname, '../src/app/[locale]/app-view');
const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : []; });
for (const dir of ['cmd', 'dash', 'rankings', 'heatmap', 'today', 'earnings', 'movers', 'watchlist']) for (const f of walk(join(root, dir))) {
    const bad = readFileSync(f, 'utf8').split('\n').filter(l => /\? '(?:▲ )?\+' : /.test(l) && /toFixed\([012]\)\}?(?:%|\s*\+\s*'%)/.test(l));
    assert.deepEqual(bad.filter(l => !/dev\.toFixed\(0\)/.test(l)), [], f);   // dev 는 |값| ≥ 4 일 때만 그린다
}
console.log('signedZero1227 ok');
