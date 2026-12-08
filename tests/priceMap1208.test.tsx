import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { PriceMap } from '../src/components/app/PriceMap';

const src = readFileSync(join(__dirname, '../src/components/app/PriceMap.tsx'), 'utf8');
assert.equal(src.includes('(?<'), false, '구형 WKWebView 번들 파싱');
assert.equal(/className=/.test(src), false, 'iOS 15.0~15.3 @layer — 인라인 스타일만');

const text = (h: string) => h.replace(/<[^>]*>/g, ' ');
const below = renderToStaticMarkup(<PriceMap price={130.87} maxPain={141} gammaFlip={147} vwap={129.86} low={126.5} high={132.5} locale="ko" />);
assert.match(below, /data-price-map/);
assert.match(text(below), /감마 플립 \$147\.00 아래\(-11\.0%\)/);
assert.match(text(below), /맥스페인 \$141\.00 .*\+7\.7%/);
assert.match(text(below), /VWAP\) \$129\.86보다 0\.8% 높게/);
const above = renderToStaticMarkup(<PriceMap price={450.2} maxPain={445} gammaFlip={438} vwap={460} locale="en" />);
assert.match(text(above), /Above the \$438\.00 gamma flip \(\+2\.8%\)/);
assert.match(text(above), /below today(&#x27;|')s VWAP/);
// 옵션 가격대가 없거나 이상값(±35% 밖)뿐이면 그리지 않는다
assert.equal(renderToStaticMarkup(<PriceMap price={100} vwap={99} locale="ja" />), '');
assert.equal(renderToStaticMarkup(<PriceMap price={100} maxPain={300} gammaFlip={0} locale="ja" />), '');
assert.equal(renderToStaticMarkup(<PriceMap price={0} maxPain={100} locale="ko" />), '');
console.log('ok - 가격 지도 ko/en/ja·이상값 제외');
