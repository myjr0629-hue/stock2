/** 오프라인. 저장본과 외부 글꼴만 대체하고 next/og PNG 본문까지 확인한다.
 * node node_modules/ts-node/dist/bin.js -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/seoEarningsOg.test.ts
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { ImageResponse } from 'next/og';
import { emptySnapshot, EP_COPY } from '../src/lib/seo/earningsPage';
import { NOW, record } from './earningsScorecardFixture';

function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

Date.now = () => NOW;
const snap = emptySnapshot(NOW);
let reads = 0, fetches = 0;
let down = false, brokenFont = false;
let html = '', glyphs = '';
globalThis.fetch = async () => { fetches++; throw new Error('Unexpected fetch'); };
stub('../src/services/earningsPageService', {
  readEarningsPageSnapshot: async () => {
    reads++;
    if (down) throw new Error('offline');
    return snap;
  },
});
stub('../src/lib/invite/ogFonts', {
  loadCardFonts: async (_lang: string, text: string) => {
    glyphs = text;
    const fonts = brokenFont ? [{ name: 'Card', data: new ArrayBuffer(16), weight: 400, style: 'normal' }] : [];
    return { fonts, cjk: false };
  },
});
stub('next/og', {
  ImageResponse: class extends ImageResponse {
    constructor(...args: ConstructorParameters<typeof ImageResponse>) {
      super(...args);
      html = renderToStaticMarkup(args[0]);
    }
  },
});
const route = require('../src/app/[locale]/earnings/[symbol]/opengraph-image');

async function png(label: string, locale = 'en', symbol = 'MU') {
  html = glyphs = '';
  const before = reads;
  const res: Response = await route.default({ params: Promise.resolve({ locale, symbol }) });
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.doesNotMatch(res.headers.get('cache-control') ?? '', /immutable/);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
  assert.equal(bytes.subarray(-8, -4).toString(), 'IEND');
  assert.equal(reads - before, symbol === 'ZZZZ' ? 0 : 1);
  assert.ok(html.includes(`>${symbol}</div>`));
  console.log(`${label} ${res.status} image/png ${bytes.length} bytes`);
  return bytes;
}

async function run() {
  assert.equal(route.dynamic, 'force-dynamic');
  const empty = await png('자료 없음');
  assert.match(html, />Earnings<\/div>/);
  down = true;
  assert.ok((await png('읽기 오류')).equals(empty));
  down = false;
  await png('미등록 종목', 'en', 'ZZZZ');
  assert.match(html, />Earnings<\/div>/);

  const next = { ticker: 'MU', date: '2026-10-22', hour: 'amc', dateStatus: 'confirmed', etTime: '16:20' };
  snap.calendarOk = true;
  snap.next.MU = [next];
  await png('일정만');
  assert.match(html, /Oct 22, 2026 · 16:20 ET · AMC/);
  assert.doesNotMatch(html, /±/);
  snap.cells['MU|2026-10-22'] = { p: 8.4, e: '2026-10-23', f: '2026-10-23', b: 'eod', s: '2026-10-19', r: null };
  const sample = await png('발표 전');
  assert.match(html, /Micron Technology/);
  assert.match(html, /±8\.4%/);
  assert.ok(html.includes(EP_COPY.en.moveT));
  brokenFont = true;
  assert.ok((await png('글꼴 파싱 오류')).equals(empty));
  brokenFont = false;
  for (const [l, name] of [['ko', '마이크론'], ['ja', 'マイクロン']] as const) {
    await png(`${l} 글꼴 미수신`, l);
    assert.ok(glyphs.includes(name) && glyphs.includes(EP_COPY[l].moveT));
    assert.match(html, /Micron Technology/);
  }

  snap.recordsOk = true;
  snap.records.MU = [record('MU', 6.1, -8.2)];
  snap.next.MU = [{ ...next, date: '2026-10-20', hour: 'bmo', etTime: '08:00' }];
  await png('발표 직후');
  assert.ok(!html.includes(EP_COPY.en.phaseDone));   // ★12/18 공유 이미지에는 «발표됨» 단정 안 함(관문 12180344)
  assert.doesNotMatch(html, /8\.2%|6\.1%/);
  snap.next.MU = [];
  await png('발표 후');
  assert.match(html, /Tue, Oct 13, 2026 \(ET\)</);   // ★12/18 시각 미확정이면 날짜만(관문 12180344)
  assert.match(html, /±6\.1%/);
  assert.match(html, /−8\.2%/);
  assert.ok(html.includes(EP_COPY.en.col.actual));
  snap.next.MU = [{ ...next, dateStatus: 'est' }];
  // ★12/19 발표 뒤 7일 안에는 다음 분기 예상폭이 있어도 직전 «예상 vs 실제»를 먼저(결과 공유 카드)
  await png('다음 일정과 과거 채점 — 발표 7일 안');
  assert.match(html, /±6\.1%/);
  assert.match(html, /−8\.2%/);
  assert.doesNotMatch(html, /±8\.4%/);
  assert.ok(html.includes('Oct 22'), '다음 일정은 아랫줄로');
  snap.cells = {};
  await png('다음 일정만 있고 과거 채점 완료');
  assert.match(html, /Tue, Oct 13, 2026 \(ET\)</);   // ★12/18 시각 미확정이면 날짜만(관문 12180344)
  assert.match(html, /−8\.2%/);
  assert.ok(html.includes(EP_COPY.en.followingLine('Thu, Oct 22, 2026 · 16:20 ET · AMC (est.)')));
  snap.records.MU = [record('MU', 6.1, 0)];
  await png('실제 변동 0%');
  assert.match(html, />0\.0%<\/div>/);
  assert.equal(fetches, 0);
  if (process.argv.includes('--sample')) {
    mkdirSync('out', { recursive: true });
    writeFileSync('out/og-earn-1218.png', sample);
  }
}
run().catch((err) => { console.error(err); process.exitCode = 1; });

