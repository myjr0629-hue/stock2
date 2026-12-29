import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fromMain } from './helpers/fromMain';
import { AVG_COPY } from '../src/lib/seo/averagePriceCopy';
import { isFunnelStage } from '../src/lib/app/funnelSchema';
import { YEAR_COPY } from '../src/lib/app/yearCard';

const labels = {
  ko: ['평단가 계산기', '보유 수량·평단가와 추가 매수 가격·수량', '완료', '내 종목'],
  en: ['Average price calculator', 'Enter your shares held, average cost', 'Done', 'My Watchlist'],
  ja: ['平均取得単価の計算', '保有株数と平均取得単価、買い増しの価格と株数', '完了', 'マイ銘柄'],
};
const locales = ['ko', 'en', 'ja'] as const;
let locale: typeof locales[number] = 'ko';
let pro = false, loading = false, error = false, editing = false, hydrated = true;
let writes = 0;
const events: unknown[][] = [];
const tickers = ['AAPL', 'MSFT', 'IBM', 'AMD', 'META', 'SPY', 'MU', 'TSLA', 'GOOG'];
let prices = { MSFT: { price: 99.125, changePct: -3 }, AAPL: { price: 110, changePct: 1 } };

function stub(name: string, exports: unknown) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
require.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (_, k) => k === '__esModule' ? false : k }); };
stub('next-intl', { useLocale: () => locale });
stub('next/navigation', { useRouter: () => ({}), useSearchParams: () => new URLSearchParams(editing ? 'edit=1' : '') });
stub('next/dynamic', () => () => null);
stub('@/i18n/routing', { usePathname: () => '/app-view/watchlist' });
stub('@/components/app/AppTickerLogo', { AppTickerLogo: () => null });
stub('@/components/ui/PriceDisplay', { FlashPrice: ({ children }: any) => children });
stub('@/components/app/InviteShareButton', { InviteShareButton: () => null });
stub('@/components/app/watchlist/useLongPress', { useStarLongPress: () => () => ({}), lpRowClass: 'lp' });
stub('@/lib/app/proEntitlement', { isPreviewHost: () => true, useFeaturePro: () => ({ ready: true, isPro: pro, unlocked: pro }) });
stub('@/lib/app/watchlistFlags', { useWatchlistAlertsEnabled: () => true, WATCHLIST_CHIP_TIERING: false });
stub('@/components/app/watchlist/useWatchlistAiLines', { useWatchlistAiLines: () => ({ get: () => null }) });
stub('@/components/app/watchlist/useWatchlistData', {
  useWlNow: () => Date.parse('2026-12-28T16:00:00Z'), wlTickerName: () => '',
  useWatchlistData: () => ({
    rows: loading ? {} : prices, loading, pending: loading, error, earnings: {}, whales: {}, darkPool: {},
    levelsReadyFor: () => true, extrasReadyFor: () => true, isRowStale: () => false,
  }),
});
stub('@/lib/app/funnelBeacon', { trackFunnel: (...args: unknown[]) => events.push(args) });
const watch = require('@/lib/app/watchlist') as typeof import('../src/lib/app/watchlist');
const { wlUI } = require('@/lib/app/watchlistUI');
const { WatchlistHost } = require('@/components/app/watchlist/WatchlistHost');
const { BottomSheet } = require('@/components/app/watchlist/BottomSheet');
const pageFile = 'src/app/[locale]/app-view/watchlist/page.tsx';
const Page = require('../' + pageFile).default;
const Before = fromMain(pageFile, '760dd47e5').default;

function populate(symbols: string[]) {
  const raw = watch.serializeWatchlist(symbols.map(t => ({ t, addedAt: 1, src: 'list' })));
  const store = watch.createWatchlistStore({ storage: () => ({ getItem: () => raw, setItem() { writes++; } }) });
  watch._setWatchlistStoreForTest(store);
  return store;
}

// 실제 목록·저장소·공용 시트·계산기를 그린다. 외부 입출력은 막고 JSX 핸들러를 호출한다.
function controls(t: TestContext) {
  events.length = writes = 0;
  const state: any[] = [];
  let cursor = 0;
  let sheetProps: any;
  const buttons: any[] = [], inputs: any[] = [];
  const jsx = require('react/jsx-runtime');
  for (const method of ['jsx', 'jsxs']) {
    const original = jsx[method];
    t.mock.method(jsx, method, (type: any, props: any, key: any) => {
      if (type === 'button') buttons.push(props);
      if (type === 'input') inputs.push(props);
      if (type === BottomSheet) sheetProps = props;
      return original(type, props, key);
    });
  }
  t.mock.method(React, 'useSyncExternalStore', (_sub: unknown, snapshot: Function, server: Function) =>
    hydrated ? snapshot() : server());
  t.mock.method(React, 'useState', (init: any) => {
    const i = cursor++;
    if (!(i in state)) state[i] = typeof init === 'function' ? init() : init;
    return [state[i], (v: any) => { state[i] = typeof v === 'function' ? v(state[i]) : v; }];
  });
  t.mock.method(React, 'useRef', (init: any) => state[cursor++] ??= { current: init });
  t.mock.method(React, 'useLayoutEffect', (effect: Function) => effect());
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected fetch'));
  const write = () => { writes++; };
  (globalThis as any).localStorage = { getItem: () => null, setItem: write, removeItem: write, clear: write };
  t.after(() => {
    delete (globalThis as any).localStorage;
    watch._setWatchlistStoreForTest(null);
    wlUI.closeSheet();
    pro = editing = loading = error = false;
    hydrated = true;
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(writes, 0);
  });
  function render(Component = Page) {
    cursor = buttons.length = inputs.length = 0;
    const html = renderToStaticMarkup(<><Component /><WatchlistHost /></>);
    state.length = cursor;
    return html;
  }
  return {
    buttons, inputs, render, get sheetProps() { return sheetProps; },
    fresh(Component = Page) { state.length = 0; return render(Component); },
    click(text: string) {
      const button = buttons.find(b => b.children === text);
      assert.ok(button, text);
      button.onClick({ currentTarget: {} });
      return render();
    },
    change(i: number, value: string) { inputs[i].onChange({ target: { value } }); },
  };
}

test('목록·빈 화면 맨 끝에만 한 개, 편집·목록 및 미리보기 로딩 때 없음. 기존 HTML 동일', t => {
  const ui = controls(t);
  for (locale of locales) {
    const [title] = labels[locale];
    for (const symbols of [[], tickers.slice(0, 2)]) {
      populate(symbols);
      for (pro of [false, true]) {
        for (error of [false, true]) {
          const before = ui.fresh(Before);
          const entry = `<div class="entry"><button type="button" class="pkSrch" aria-haspopup="dialog">${title}</button></div>`;
          assert.ok(before.endsWith('</div></div>'));
          const year = `<div class="yearIn"><button type="button" class="pkSrch">${YEAR_COPY[locale].title}</button></div>`;   // 12/30 2026년 성적표 입구
          assert.equal(ui.fresh(), before.slice(0, -12) + year + entry + '</div></div>');
        }
        error = false;
        loading = true;
        assert.equal(ui.fresh(), ui.fresh(Before));
        loading = false;
        hydrated = false;
        assert.equal(ui.fresh(), ui.fresh(Before));
        hydrated = true;
      }
    }
    editing = true;
    assert.equal(ui.fresh(), ui.fresh(Before));
    editing = false;
  }
});

test('세 언어 · 예시 없는 입력 · 빈칸 안내 · 계산 · 닫고 다시 열기 · 열림 계측만', async t => {
  const ui = controls(t);
  const store = populate(tickers);
  const before = JSON.stringify(store.getSnapshot());
  pro = true;
  for (locale of locales) {
    const [title, hint, done, list] = labels[locale];
    ui.fresh();
    const html = ui.click(title);
    assert.match(html, /class="sheet sheetCy" role="dialog"/);
    assert.equal(html.split(title).length - 1, 2);
    assert.ok(html.includes(hint) && !html.includes(AVG_COPY[locale].invalid));
    assert.ok(!html.includes(AVG_COPY[locale].example));
    assert.doesNotMatch(html, /aria-invalid="true"|avg-error|<datalist|placeholder="NVDA"/);
    assert.ok(html.includes(`role="group" aria-label="${list}"`));
    assert.equal(ui.inputs.length, locale === 'en' ? 8 : 9);
    assert.ok(ui.inputs.every(i => i.value === ''));
    assert.deepEqual(ui.buttons.filter(b => b.className?.startsWith('paQ')).map(b => b.children),
      ['MSFT', 'AAPL', ...tickers.slice(2, 8)]);
    ui.click('MSFT');
    assert.deepEqual(ui.inputs.slice(0, 6).map(i => i.value), ['MSFT', '99.125', '', '', '', '']);
    ui.change(4, '80.25');
    ui.change(5, '2.5');
    ui.change(ui.inputs.length - 1, '105');
    assert.doesNotMatch(ui.render(), /aria-invalid="true"|avg-error/);
    ui.change(2, '2.5');
    assert.ok(ui.render().includes(hint));
    ui.change(3, '120.25');
    const result = ui.render();
    assert.ok(result.includes('$100.25') && !result.includes(hint));
    assert.doesNotMatch(ui.click(done), /role="dialog"/);
    assert.ok(ui.click(title).includes(hint));
    assert.ok(ui.inputs.every(i => i.value === ''));
    ui.click(done);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(isFunnelStage('avgcalc_open'));
  assert.deepEqual(events, Array(6).fill(['avgcalc_open', { src: 'app' }]));
  assert.equal(JSON.stringify(store.getSnapshot()), before);
});

test('시세 갱신·같은 칩·코드 타이핑은 수동가 보존, 다른 칩은 최신 가격 또는 빈칸', t => {
  const ui = controls(t);
  locale = 'ko';
  populate(tickers.slice(0, 3));
  const original = prices;
  t.after(() => { prices = original; });
  ui.fresh();
  ui.click(labels.ko[0]);
  ui.click('MSFT');
  ui.change(1, '77');
  prices = { ...prices, AAPL: { price: 115.125, changePct: 9 } };
  ui.render();
  assert.equal(ui.inputs[1].value, '77');
  ui.click('MSFT');
  assert.equal(ui.inputs[1].value, '77');
  ui.change(0, 'test');
  ui.render();
  assert.equal(ui.inputs[1].value, '77');
  ui.click('AAPL');
  assert.deepEqual(ui.inputs.slice(0, 2).map(i => i.value), ['AAPL', '115.125']);
  ui.change(1, '');
  ui.render();
  ui.click('AAPL');
  assert.equal(ui.inputs[1].value, '');
  ui.click('MSFT');
  ui.click('IBM');
  assert.deepEqual(ui.inputs.slice(0, 2).map(i => i.value), ['IBM', '']);
});

test('빈 목록은 미리보기 칩 없이 수동 계산', t => {
  const ui = controls(t);
  locale = 'ko';
  populate([]);
  ui.fresh();
  const html = ui.click(labels.ko[0]);
  assert.doesNotMatch(html, /data-nodrag|aria-invalid="true"|avg-error/);
  assert.ok(ui.inputs.every(i => i.value === ''));
  ['TEST', '55', '1', '60', '40', '1'].forEach((value, i) => ui.change(i, value));
  assert.match(ui.render(), /\$50\.00/);
});

test('완료 키는 입력 초점만 해제하고 공용 시트의 뒤로 가기는 시트만 닫는다', t => {
  const ui = controls(t);
  locale = 'ko';
  populate(['MSFT']);
  ui.fresh();
  ui.click(labels.ko[0]);
  assert.ok(ui.inputs.every(i => i.enterKeyHint === 'done'));
  const blur = t.mock.fn();
  ui.inputs[1].onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {}, currentTarget: { blur } });
  assert.equal(blur.mock.callCount(), 1);
  assert.equal(wlUI.getSnapshot().sheet.kind, 'averageCalc');
  assert.equal(ui.sheetProps.returnFocusTo, wlUI.getSnapshot().sheet.trigger);

  // 실제 BottomSheet의 마운트 효과만 실행한다. 히스토리와 타이머는 기기 대신 시험용 객체를 쓴다.
  const history = { state: null as unknown, pushState(value: unknown) { this.state = value; }, back: t.mock.fn() };
  const win = Object.assign(new EventTarget(), { history, setTimeout: () => 0, clearTimeout() {} });
  (globalThis as any).window = win;
  (globalThis as any).document = new EventTarget();
  const cleanups: Function[] = [];
  t.after(() => {
    cleanups.reverse().forEach(clean => clean());
    delete (globalThis as any).window;
    delete (globalThis as any).document;
  });
  t.mock.method(require('@/hooks/useBannerSuppression'), 'useBannerSuppression', () => {});
  t.mock.method(React, 'useEffect', (effect: Function) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  });
  renderToStaticMarkup(<BottomSheet {...ui.sheetProps} returnFocusTo={null}>{() => null}</BottomSheet>);
  assert.ok(history.state);
  history.state = null;
  win.dispatchEvent(new Event('popstate'));
  assert.equal(wlUI.getSnapshot().sheet, null);
  assert.equal(history.back.mock.callCount(), 0);
});

test('공개 화면 설치 링크는 네이티브 판정 시에만 제외', t => {
  const { WebOnlyAppLink } = require('@/components/seo/EarningsAppBar');
  const cap = require('@capacitor/core').Capacitor;
  let native = false;
  t.mock.method(React, 'useSyncExternalStore', (_subscribe: unknown, snapshot: Function) => snapshot());
  t.mock.method(cap, 'isNativePlatform', () => native);
  const render = () => renderToStaticMarkup(<WebOnlyAppLink><a href="/app">App</a></WebOnlyAppLink>);
  assert.equal(render(), '<a href="/app">App</a>');
  native = true;
  assert.equal(render(), '');
});

test('공개 계산기 HTML은 세 언어 모두 기존 예시·결과·입력 그대로', () => {
  const file = 'src/app/[locale]/tools/average-price/Calculator.tsx';
  const Calculator = require('../' + file).default;
  const Original = fromMain(file).default;
  for (const lang of locales) {
    const props = { locale: lang, tickers: [['MSFT', 'Microsoft']] };
    assert.equal(renderToStaticMarkup(<Calculator {...props} />), renderToStaticMarkup(<Original {...props} />));
  }
});
