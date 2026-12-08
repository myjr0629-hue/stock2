import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { PriceMap } from '../src/components/app/PriceMap';
import { gammaFlipDistancePct } from '../src/lib/gammaFlipDistance';

const src = readFileSync(join(__dirname, '../src/components/app/PriceMap.tsx'), 'utf8');
assert.equal(src.includes('(?<'), false, '구형 WKWebView 번들 파싱');
assert.equal(/className=/.test(src), false, 'iOS 15.0~15.3 @layer — 인라인 스타일만');

const text = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

// ① 거리는 위 칸과 같은 기준(감마 = (현재−플립)/현재, 맥스페인 괴리 = (현재−MP)/MP) · 소수 둘째 자리
const below = renderToStaticMarkup(<PriceMap price={130.87} maxPain={141} gammaFlip={147} vwap={129.86} low={126.5} high={132.5} locale="ko" />);
assert.match(below, /data-price-map/);
assert.equal(gammaFlipDistancePct(130.87, 147)!.toFixed(2), '-12.33');
assert.match(text(below), /감마 플립 \$147 아래\(-12\.33%\) — 이 가격을 넘나들면 딜러 헤지 방향이 바뀝니다/);
assert.match(text(below), /맥스페인 \$141 .*괴리 -7\.18%/);
assert.match(text(below), /거래량 가중 평균가\(VWAP\) \$129\.86 대비 \+0\.78% — 평균 체결 단가보다 위입니다/);
const en = renderToStaticMarkup(<PriceMap price={450.2} maxPain={445} gammaFlip={438} vwap={460} locale="en" />);
assert.match(text(en), /Above the \$438 gamma flip \(\+2\.71%\) — crossing it switches the direction of dealer hedging/);
assert.match(text(en), /-2\.13% vs the VWAP \$460\.00 — below the average price paid/);

// ② 2차 관문 — 근거가 약하거나 PRO 잠금 안의 해석은 지도에서 말하지 않는다
for (const h of [below, en]) {
    const tx = text(h);
    assert.equal(/완충|증폭|dampen|amplif|우세|upper hand|오늘|today|어제|직전|yesterday/i.test(tx), false, tx);
    assert.equal(/data-zone|data-ext/.test(h), false);
}

// ③ $1,000 이상: 가격은 센트까지, 레벨은 위 칸과 같은 글자($1,062.5)
const big = renderToStaticMarkup(<PriceMap price={1062.49} gammaFlip={1062.5} maxPain={1100} locale="en" />);
assert.match(text(big), /\$1,062\.49/);
assert.match(text(big), /\$1,062\.5 /);
assert.equal(/\$1,063/.test(text(big)), false);

// ④ 같은 가격은 «위»가 아니라 «걸침/부근»
const at = renderToStaticMarkup(<PriceMap price={100} gammaFlip={100} vwap={100} maxPain={110} locale="ko" />);
assert.match(text(at), /감마 플립 \$100에 걸침\(0\.00%\) — 딜러 헤지 방향이 바뀌는 경계/);
assert.match(text(at), /VWAP\) \$100\.00 부근\(0\.00%\)/);

// ⑤ 경계 35% 는 포함(부동소수점), 그 밖·결측·0 은 그리지 않는다
assert.match(renderToStaticMarkup(<PriceMap price={100} maxPain={135} locale="ko" />), /data-price-map/);
assert.match(renderToStaticMarkup(<PriceMap price={100} maxPain={65} locale="ko" />), /data-price-map/);
assert.equal(renderToStaticMarkup(<PriceMap price={100} vwap={99} locale="ja" />), '');
assert.equal(renderToStaticMarkup(<PriceMap price={100} maxPain={300} gammaFlip={0} locale="ja" />), '');
assert.equal(renderToStaticMarkup(<PriceMap price={0} maxPain={100} locale="ko" />), '');

// ⑥ 고·저 한쪽만 있으면 축에 넣지 않는다(보이지 않는 값이 핀을 옮기지 않게)
const pinLeft = (h: string) => Number(/data-pin="" style="position:absolute;left:([\d.]+)%/.exec(h)![1]);
assert.equal(pinLeft(renderToStaticMarkup(<PriceMap price={100} maxPain={101} locale="ko" />)),
    pinLeft(renderToStaticMarkup(<PriceMap price={100} maxPain={101} low={70} locale="ko" />)));

// ⑦ 현재가는 속이 빈 고리 — 지표 선을 고리 뒤에 그리지 않는다(선이 고리 다음에 나온다)
const close = renderToStaticMarkup(<PriceMap price={100} gammaFlip={100.1} vwap={99.9} maxPain={120} locale="ko" />);
const pinAt = close.indexOf('data-pin');
assert.ok(pinAt > 0 && close.indexOf('background:#a78bfa', pinAt) > pinAt && close.indexOf('background:#22d3ee', pinAt) > pinAt);
assert.equal(/data-pin="" style="[^"]*background:/.test(close), false, '고리 속은 비어 있다');

// ⑧ 권유·매매 표현 없음(세 언어)
const BANNED = /매수하|매도하|추천|권유|사세요|파세요|\bbuy\b|\bsell\b|recommend|買い推奨|売り推奨/i;
for (const locale of ['ko', 'en', 'ja']) for (const [p, g] of [[100, 97], [100, 103], [100, 100]]) {
    const h = text(renderToStaticMarkup(<PriceMap price={p} gammaFlip={g} maxPain={104} vwap={101} low={96} high={103} locale={locale} />));
    assert.equal(BANNED.test(h), false, h);
}
console.log('ok - 가격 지도 ko/en/ja · 관문 1·2차(거리 기준·근거 약한 해석 제거·자리수·같은 가격·경계·고저·고리)');
