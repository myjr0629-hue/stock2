/**
 * 12/4 장마감 문장 검사(closingWordingProblems) 소급 측정 — 저장본(tsv: key\t{"result":…})과 푸시 본문(push:stats:closing)에 돌려 걸리는 것을 출력.
 * 실행: ts-node scripts/close-wording-measure.ts <stored.tsv> <push.tsv>
 */
import fs from 'node:fs';
import { closingWordingProblems } from '../src/lib/ai/closingReport';

const [storedPath, pushPath] = process.argv.slice(2);
const parse = (line: string) => { const i = line.indexOf('\t'); const k = line.slice(0, i); let v: any = JSON.parse(line.slice(i + 1)); v = v?.result ?? null; if (typeof v === 'string') v = JSON.parse(v); return [k, v] as const; };
let n = 0, hit = 0;
for (const line of fs.readFileSync(storedPath, 'utf8').split('\n').filter(Boolean)) {
    const [k, v] = parse(line);
    if (!v?.structured?.closingNarrative) continue;
    n++;
    const r = closingWordingProblems(v);
    if (r.length) { hit++; console.log('STORED', k, r.join(','), '|', JSON.stringify(v.structured.closingNarrative.verdict).slice(0, 300)); }
    else console.log('STORED', k, 'ok');
}
console.log(`stored ${hit}/${n}`);
// 푸시 본문: verdict 만(잘린 글) — 수치는 영어 본문에서 읽는다
let pn = 0, ph = 0;
for (const line of fs.readFileSync(pushPath, 'utf8').split('\n').filter(Boolean)) {
    const [k, v] = parse(line);
    const b = v?.body; if (!b?.en?.text) continue;
    const num = (re: RegExp) => { const m = b.en.text.match(re); return m ? Number(m[1].replace('−', '-')) : undefined; };
    const sp = num(/S&P 500[^+\-−\d]{0,30}([+\-−]?\d+(?:\.\d+)?)%/), nq = num(/NASDAQ[^+\-−\d]{0,40}([+\-−]?\d+(?:\.\d+)?)%/), dj = num(/Dow[^+\-−\d]{0,30}([+\-−]?\d+(?:\.\d+)?)%/);
    const brief = { structured: { closingNarrative: { verdict: { ko: b.ko?.text, en: b.en?.text, ja: b.ja?.text } } }, reportEvidence: { regularClose: { spx: { changePct: sp }, nasdaq: { changePct: nq }, dow: { changePct: dj } } } };
    pn++;
    const r = closingWordingProblems(brief);
    if (r.length) { ph++; console.log('PUSH', k, `sp=${sp} nq=${nq} dj=${dj}`, r.join(','), '|', b.ko?.text, '|', b.ja?.text); }
}
console.log(`push ${ph}/${pn}`);
