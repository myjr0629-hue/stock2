// 구글 시트 수식 설명 — 세 언어의 수식이 실제 화면 주소를 가리키고 길이·관련 링크가 맞는지
import assert from 'node:assert/strict';
import { CONCEPTS, CONCEPT_SLUGS } from '../src/lib/seo/concepts';
for (const l of ['en', 'ko', 'ja'] as const) {
  const c = CONCEPTS[l]['google-sheets-earnings-date'];
  const codes = c.sections.flatMap((s) => s.code ?? []);
  assert.deepEqual(codes.map((x) => x.match(/HYPERLINK\("(.+?)"&UPPER\(TRIM\(A2\)\),".+?"\)\)$/)?.[1]), [`https://www.signumhq.com/${l}/earnings/`, `https://www.signumhq.com/${l}/why/`]);
  for (const x of codes) { assert.ok(!/[“”‘’]/.test(x)); assert.equal((x.match(/\(/g) ?? []).length, (x.match(/\)/g) ?? []).length); }
  assert.ok(c.title.length <= 60 && c.desc.length <= 185);
  for (const r of c.related) assert.ok((CONCEPT_SLUGS as readonly string[]).includes(r));
}
console.log('구글 시트 수식 3개 언어 통과');
