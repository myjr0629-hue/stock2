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
const below = renderToStaticMarkup(<PriceMap price={130.87} maxPain={141} gammaFlip={147} vwap={129.86} low={126.5} high={132.5} netGex={-2e8} session="REG" locale="ko" />);
assert.match(below, /data-price-map/);
assert.equal(gammaFlipDistancePct(130.87, 147)!.toFixed(2), '-12.33');
assert.match(text(below), /감마 플립 \$147 아래\(-12\.33%\) — 순 GEX 마이너스/);
assert.match(text(below), /맥스페인 \$141 .*괴리 -7\.18%/);
assert.match(text(below), /오늘 거래량 가중 평균가\(VWAP\) \$129\.86 대비 \+0\.78% — 오늘 거래된 물량의 평균 단가보다 위에서 거래 중/);
assert.equal(/우세/.test(text(below)), false, 'VWAP 으로 장중 우세를 단정하지 않는다');

// ② 감마 구간 성격은 순 GEX 부호로 — 플립 위인데 순 GEX 음수면 «증폭»(거꾸로 칠하지 않는다)
const invAbove = renderToStaticMarkup(<PriceMap price={102} gammaFlip={100} maxPain={101} netGex={-5e7} session="REG" locale="ko" />);
assert.match(text(invAbove), /감마 플립 \$100 위\(\+1\.96%\) — 순 GEX 마이너스/);
assert.match(invAbove, /data-zone="amp" style="position:absolute;left:[\d.]+%;right:0/, '현재가 쪽(오른쪽)이 증폭');
const longAbove = renderToStaticMarkup(<PriceMap price={450.2} maxPain={445} gammaFlip={438} vwap={460} netGex={3e8} session="REG" locale="en" />);
assert.match(text(longAbove), /Above the \$438 gamma flip \(\+2\.71%\) — net GEX positive/);
assert.match(text(longAbove), /-2\.13% vs today's VWAP \$460\.00 — trading below the average price paid today/);
// 순 GEX 를 모르면 칠하지도, 완충·증폭을 말하지도 않는다
const noReg = renderToStaticMarkup(<PriceMap price={102} gammaFlip={100} maxPain={101} session="REG" locale="ko" />);
assert.equal(/data-zone/.test(noReg), false);
assert.equal(/변동 완충|변동 증폭/.test(text(noReg)), false);
assert.match(text(noReg), /넘나들면 딜러 헤지 방향이 바뀝니다/);

// ③ 시간외: 핀은 정규장 종가(위 칸과 같은 값), 시간외 가격은 점선 표식 + «정규장 종가 기준»
const pre = renderToStaticMarkup(<PriceMap price={100} gammaFlip={105} maxPain={102} vwap={99} netGex={-1e8} session="PRE" extPrice={110} locale="ko" />);
assert.match(pre, /data-ext/);
assert.match(text(pre), /정규장 종가 기준 위치/);
assert.match(text(pre), /프리마켓 가격은 감마 플립 위로 넘어가 있습니다/);
assert.match(text(pre), /프리마켓 \$110\.00\(정규장 종가 대비 \+10\.00%\)/);
assert.match(text(pre), /직전 정규장 거래량 가중 평균가\(VWAP\) \$99\.00 대비 \+1\.01% — 그날 평균 단가보다 위에서 마감/);
assert.equal(/오늘/.test(text(pre)), false, 'PRE 에 전일 VWAP 을 «오늘»이라 부르지 않는다');
// 정규장에는 시간외 표식을 그리지 않는다
assert.equal(/data-ext/.test(renderToStaticMarkup(<PriceMap price={100} gammaFlip={105} session="REG" extPrice={110} locale="ko" />)), false);

// ④ $1,000 이상: 가격은 센트까지, 레벨은 위 칸과 같은 글자($1,062.5)
const big = renderToStaticMarkup(<PriceMap price={1062.49} gammaFlip={1062.5} maxPain={1100} netGex={1e9} session="REG" locale="en" />);
assert.match(text(big), /\$1,062\.49/);
assert.match(text(big), /\$1,062\.5 /);
assert.equal(/\$1,063/.test(text(big)), false);

// ⑤ 같은 가격은 «위»가 아니라 «걸침/부근»
const at = renderToStaticMarkup(<PriceMap price={100} gammaFlip={100} vwap={100} maxPain={110} netGex={1e8} session="REG" locale="ko" />);
assert.match(text(at), /감마 플립 \$100에 걸침\(0\.00%\) — 딜러 헤지 방향이 바뀌는 경계/);
assert.match(text(at), /VWAP\) \$100\.00 부근\(0\.00%\)/);
assert.equal(/data-zone/.test(at), false);

// ⑥ 경계 35% 는 포함(부동소수점), 그 밖·결측·0 은 그리지 않는다
assert.match(renderToStaticMarkup(<PriceMap price={100} maxPain={135} locale="ko" />), /data-price-map/);
assert.match(renderToStaticMarkup(<PriceMap price={100} maxPain={65} locale="ko" />), /data-price-map/);
assert.equal(renderToStaticMarkup(<PriceMap price={100} vwap={99} locale="ja" />), '');
assert.equal(renderToStaticMarkup(<PriceMap price={100} maxPain={300} gammaFlip={0} locale="ja" />), '');
assert.equal(renderToStaticMarkup(<PriceMap price={0} maxPain={100} locale="ko" />), '');

// ⑦ 고·저 한쪽만 있으면 축에 넣지 않는다(보이지 않는 값이 핀을 옮기지 않게)
const pinLeft = (h: string) => Number(/data-pin="" style="position:absolute;left:([\d.]+)%/.exec(h)![1]);
const none = renderToStaticMarkup(<PriceMap price={100} maxPain={101} locale="ko" />);
const lowOnly = renderToStaticMarkup(<PriceMap price={100} maxPain={101} low={70} locale="ko" />);
assert.equal(pinLeft(none), pinLeft(lowOnly));

// ⑧ 현재가는 속이 빈 고리 — 지표 선을 고리 뒤에 그리지 않는다(선이 고리 다음에 나온다)
const close = renderToStaticMarkup(<PriceMap price={100} gammaFlip={100.1} vwap={99.9} maxPain={120} netGex={1e8} session="REG" locale="ko" />);
const pinAt = close.indexOf('data-pin');
assert.ok(pinAt > 0 && close.indexOf('background:#a78bfa', pinAt) > pinAt && close.indexOf('background:#22d3ee', pinAt) > pinAt);
assert.equal(/data-pin="" style="[^"]*background:/.test(close), false, '고리 속은 비어 있다');

// ⑨ 권유·매매 표현 없음(세 언어 × 세션 × 부호)
const BANNED = /매수하|매도하|추천|권유|사세요|파세요|\bbuy\b|\bsell\b|recommend|買い推奨|売り推奨/i;
for (const locale of ['ko', 'en', 'ja']) for (const session of ['REG', 'PRE', 'POST', 'CLOSED']) for (const netGex of [1e8, -1e8, null]) {
    const h = text(renderToStaticMarkup(<PriceMap price={100} gammaFlip={97} maxPain={104} vwap={101} low={96} high={103} netGex={netGex} session={session} extPrice={98} locale={locale} />));
    assert.equal(BANNED.test(h), false, h);
}
console.log('ok - 가격 지도 ko/en/ja · 관문 9건(거리 기준·감마 방향·VWAP·시간외·자리수·같은 가격·경계·고저·고리)');
