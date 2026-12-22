/**
 * 첫 실행 «가치 먼저» 시험 — src/lib/app/firstRunValue.ts · firstRunCopy.ts · app/api/app/onboarding-config · AppFirstRunOnboarding(소스 대조)
 * 실행: node_modules/.bin/ts-node -r tsconfig-paths/register --transpile-only -O '{"module":"commonjs","moduleResolution":"node","esModuleInterop":true,"jsx":"react-jsx"}' tests/firstRunValue.test.ts
 *
 * 지키는 것
 *  ① 단계 흐름(v2·legacy·웹/네이티브) · 끄기 스위치(레디스 onb2:off · 환경변수) · 설정 응답 해석 — 못 읽으면 옛 흐름
 *  ② 고르기(최대 3 · 중복·빼기·잘못된 티커) · 내 종목에 담기(토스트 없이 저장소에 직접 · 이미 있으면 건너뜀 · 저장 실패 표시)
 *  ③ 카드 = 내 종목 목록 행과 같은 판정(자리표를 지금 가격으로 · 지형이 바뀌면 그리지 않고 stale · 지도가 안 서면 AI 줄 없음)
 *  ④ 실적 임박(14일 · ET 날짜 + 발표 시각) · 옵션 반영 변동폭 · 글자 모양이 앱 실적 화면·내 종목 칩과 같음
 *  ⑤ 글: 금지어 0 · 금융 공통어 번역 안 함 · 3개 언어 완비 · 알림 안내문 = 옛 2/2 단계의 글 그대로 · 법적 고지 글 불변
 *  ⑥ 계측: 닫힌 목록에 새 단계·출처 · 소스가 보내는 모든 (단계, 출처) 쌍이 닫힌 목록 안 · 식별자·종목 없음
 *  ⑦ 기존 사용자(첫 안내 마침)에게는 다시 뜨지 않는다 — 저장 키·판정이 그대로
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';

// ── 레디스(메모리) 바꿔 끼우기 — 라우트 import 보다 먼저 ──
const store = new Map<string, unknown>();
let redisMode: 'ok' | 'slow' | 'throw' = 'ok';
const rcPath = require.resolve('../src/services/redisClient');
require.cache[rcPath] = {
  id: rcPath, filename: rcPath, loaded: true,
  exports: {
    mgetFromCache: async (ks: string[]) => ks.map((k) => (store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : null)),
    getFromCache: async (k: string) => {
      if (redisMode === 'throw') throw new Error('redis down');
      if (redisMode === 'slow') return new Promise(() => { /* 영영 안 옴 */ });
      return store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : null;
    },
  },
} as unknown as Module;

import {
  sampleWhyCard, type ValueCard,
  ONB2_OFF_KEY, ONB_EARNINGS_WINDOW_DAYS, ONB_NUMBERED_STEPS, ONB_PICK_MAX, ONB_POPULAR, buildValueCard, commitPicks, defaultEarningsPicks, defaultPickSrc, earningsText, firstNotifStock, imminentEarnings, nextWeekEndEt,
  impliedBasisLine, impliedPctLabel, onb2Enabled, onbStepNo, parseOnbConfig, permSrc, pickSrc, stepAfterLegal, stepAfterValue,
  stepSrc, togglePick, valueSearchScroll, isNativeShell,
} from '../src/lib/app/firstRunValue';
import {
  claimOnbShow, ONB_SHOWN_SESSION_KEY, ONB_DRAFT_SESSION_KEY, ONB_LOCALE_WAIT_MS, onbLocalePending,
  writeOnbDraft, readOnbDraftForLocaleSwitch, clearOnbDraft,
} from '../src/lib/app/onboardingConfig';
import { firstRunCopy } from '../src/lib/app/firstRunCopy';
import { FUNNEL_SRCS, FUNNEL_STAGES, isFunnelSrc, isFunnelStage, funnelKeys } from '../src/lib/app/funnelSchema';
import { createWatchlistStore, FREE_LIMIT, type StorageLike } from '../src/lib/app/watchlist';
import { ONBOARDING_DONE_KEY } from '../src/lib/gift/giftAnnounce';
import type { AiLineEntry } from '../src/lib/app/watchlistAiLine';
import { briefDateIso, morningPreview } from '../src/lib/app/pushPreview';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${name}`); };
const ta = async (name: string, fn: () => Promise<void>) => { await fn(); n++; console.log(`  ✓ ${name}`); };
const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

class MemStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
}

(async () => {
  console.log('첫 실행 «가치 먼저»');

  // ── ① 단계 흐름 ──
  t('번호가 붙는 단계는 둘(법적 고지 1/2 · 가치 2/2) — 알림은 번호 없이 «선택 · 알림»(법적 고지의 «1 / 2» 글자를 건드리지 않는다)', () => {
    assert.equal(ONB_NUMBERED_STEPS, 2);
    assert.equal(firstRunCopy('ko').value.stepLabel(2, ONB_NUMBERED_STEPS), '2 / 2 · 내 종목');
    assert.equal(firstRunCopy('en').value.stepLabel(2, ONB_NUMBERED_STEPS), '2 / 2 · My stocks');
    assert.equal(firstRunCopy('ja').value.stepLabel(2, ONB_NUMBERED_STEPS), '2 / 2 · マイ銘柄');
    assert.deepEqual((['ko', 'en', 'ja'] as const).map((l) => firstRunCopy(l).notif.stepLabel()), ['선택 · 알림', 'Optional · Notifications', '任意 · 通知']);
  });
  t('단계 번호·다음 단계', () => {
    assert.deepEqual(['legal', 'value', 'notif', 'alert'].map((s) => onbStepNo(s as never)), [1, 2, 3, 2]);
    assert.equal(stepAfterLegal('v2'), 'value');
    assert.equal(stepAfterLegal('legacy'), 'alert');
    assert.equal(stepAfterValue(true), 'notif');
    assert.equal(stepAfterValue(false), 'done');
  });
  t('단계 → 계측 출처: 법적 고지는 두 흐름 공통 · 옛 2/2 는 따로', () => {
    assert.equal(stepSrc('legal', 'v2'), 'onb_legal');
    assert.equal(stepSrc('legal', 'legacy'), 'onb_legal');
    assert.equal(stepSrc('value', 'v2'), 'onb_value');
    assert.equal(stepSrc('notif', 'v2'), 'onb_notif');
    assert.equal(stepSrc('alert', 'legacy'), 'onb_oldalert');
  });
  t('웹·시험 환경은 네이티브가 아니다 / Capacitor 전역이 있으면 네이티브', () => {
    assert.equal(isNativeShell(), false);
    (globalThis as any).Capacitor = { isNativePlatform: () => true };
    assert.equal(isNativeShell(), true);
    (globalThis as any).Capacitor = { isNativePlatform: () => { throw new Error('x'); } };
    assert.equal(isNativeShell(), false);
    delete (globalThis as any).Capacitor;
  });

  // ── ② 끄기 스위치 ──
  t('onb2Enabled: 키가 없거나 거짓 같은 값이면 켜짐 · 아무 값이나 있으면 꺼짐 · 환경변수 1 도 꺼짐', () => {
    assert.equal(onb2Enabled({ redis: null }), true);
    assert.equal(onb2Enabled({ redis: '' }), true);
    assert.equal(onb2Enabled({ redis: '0' }), true);
    assert.equal(onb2Enabled({ redis: 'false' }), true);
    assert.equal(onb2Enabled({ redis: 1 }), false);
    assert.equal(onb2Enabled({ redis: '1' }), false);
    assert.equal(onb2Enabled({ redis: 'off' }), false);
    assert.equal(onb2Enabled({ redis: { a: 1 } }), false);
    assert.equal(onb2Enabled({ env: '1', redis: null }), false);
    assert.equal(onb2Enabled({ env: '0', redis: null }), true);
    assert.equal(ONB2_OFF_KEY, 'onb2:off');
  });
  t('parseOnbConfig: 모르는 응답은 null(호출자가 옛 흐름)', () => {
    assert.equal(parseOnbConfig({ v2: true }), 'v2');
    assert.equal(parseOnbConfig({ v2: false, reason: 'switch' }), 'legacy');
    for (const bad of [null, undefined, 'x', 1, {}, { v2: 'true' }, { v2: 1 }, []]) assert.equal(parseOnbConfig(bad), null);
  });

  t('서버 라우트는 React·내 종목 저장소를 가져오지 않는다(RSC 경계 — 클라이언트 훅을 서버 라우트가 import 하면 빌드가 멈춘다, 10/12 로컬 실측)', () => {
    const route = read('src/app/api/app/onboarding-config/route.ts');
    const imports = [...route.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
    assert.deepEqual(imports.sort(), ['@/lib/app/onboardingConfig', '@/services/redisClient', 'next/server']);
    assert.ok(!/^import (?!type )/m.test(read('src/lib/app/onboardingConfig.ts')), 'onboardingConfig 는 타입 말고는 아무것도 가져오지 않는다');
  });
  const { GET } = await import('../src/app/api/app/onboarding-config/route');
  const call = async () => { const r = await GET(); return { j: await r.json(), cc: r.headers.get('cache-control') || '' }; };
  await ta('설정 라우트: 키 없음 → v2:true · CDN 15초', async () => {
    store.clear(); redisMode = 'ok'; delete process.env.ONB2_OFF;
    const { j, cc } = await call();
    assert.deepEqual(j, { v2: true });
    assert.ok(/s-maxage=15/.test(cc));
  });
  await ta('설정 라우트: onb2:off 에 값이 있으면 v2:false(재배포 없이) · 지우면 다시 true', async () => {
    store.set('onb2:off', 1);
    const a = await call();
    assert.equal(a.j.v2, false); assert.equal(a.j.reason, 'switch');
    store.delete('onb2:off');
    assert.equal((await call()).j.v2, true);
  });
  await ta('설정 라우트: 환경변수 ONB2_OFF=1 → 꺼짐 · 레디스를 읽지도 않는다', async () => {
    process.env.ONB2_OFF = '1'; redisMode = 'throw';
    const { j } = await call();
    assert.equal(j.v2, false); assert.equal(j.reason, 'env');
    delete process.env.ONB2_OFF; redisMode = 'ok';
  });
  await ta('설정 라우트: 레디스 오류·1.5초 초과 → v2:false(모르면 옛 흐름) + 캐시하지 않는다', async () => {
    redisMode = 'throw';
    const e = await call();
    assert.equal(e.j.v2, false); assert.equal(e.j.reason, 'error'); assert.equal(e.cc, 'no-store');
    redisMode = 'slow';
    const t0 = Date.now();
    const s = await call();
    assert.equal(s.j.v2, false); assert.equal(s.j.reason, 'slow'); assert.equal(s.cc, 'no-store');
    assert.ok(Date.now() - t0 < 2500, '1.5초 안에 답한다');
    redisMode = 'ok';
  });

  // ── ③ 고르기·담기 ──
  t('togglePick: 담기·빼기·최대 3·대소문자·잘못된 티커', () => {
    let p: string[] = [];
    let r = togglePick(p, 'nvda'); assert.deepEqual(r, { picks: ['NVDA'], change: 'added' }); p = r.picks;
    r = togglePick(p, 'TSLA'); p = r.picks;
    r = togglePick(p, 'AAPL'); p = r.picks;
    assert.deepEqual(p, ['NVDA', 'TSLA', 'AAPL']);
    r = togglePick(p, 'MSFT'); assert.equal(r.change, 'full'); assert.deepEqual(r.picks, p);
    r = togglePick(p, 'tsla'); assert.equal(r.change, 'removed'); assert.deepEqual(r.picks, ['NVDA', 'AAPL']);
    assert.equal(togglePick(p, '').change, 'invalid');
    assert.equal(togglePick(p, '$$$').change, 'invalid');
    assert.equal(ONB_PICK_MAX, 3);
  });
  t('안드 검색 중 버튼에 가린 부분만 올린다 · 첫 결과 도착 뒤에도 검색칸이 남는다', () => {
    // 360×640, 키보드로 높이 300 감소, 위 36·아래 48. 첫 결과가 나중에 와도 같은 위치다.
    const field = valueSearchScroll(44, 227, 271, 203);
    assert.equal(field, 68);
    const hit = valueSearchScroll(44, 227 - field, 317 - field, 203);
    assert.equal(field + hit, 114);
    assert.equal(valueSearchScroll(44, 113, 203, 203), 0, '이미 올렸으면 다시 움직이지 않는다');
    assert.equal(valueSearchScroll(44, 227, 317, 343), 0, '높이 780은 그대로');
    assert.equal(valueSearchScroll(44, 60, 300, 180), 12, '공간이 부족하면 검색칸 위쪽을 보존');
    assert.equal(valueSearchScroll(44, 40, 300, 180), 0, '이미 지나간 검색칸으로 되감지 않는다');
  });
  t('pickSrc: 1·2·3 → onb_n1·n2·n3, 0 은 null', () => {
    assert.deepEqual([0, 1, 2, 3, 4].map(pickSrc), [null, 'onb_n1', 'onb_n2', 'onb_n3', 'onb_n3']);
  });
  t('commitPicks: 저장소에 직접 담는다 — 이미 있는 종목은 건너뛰고 src=onb', () => {
    const mem = new MemStorage();
    const wl = createWatchlistStore({ storage: () => mem, now: () => 1 });
    wl.add('AAPL', 'cmd', FREE_LIMIT);
    const r = commitPicks(wl, ['NVDA', 'AAPL', 'TSLA'], FREE_LIMIT);
    assert.deepEqual(r.added, ['NVDA', 'TSLA']); assert.deepEqual(r.skipped, ['AAPL']); assert.equal(r.unsaved, false);
    assert.deepEqual(wl.tickers(), ['AAPL', 'NVDA', 'TSLA']);
    const stored = JSON.parse(mem.getItem('sg-watchlist-v1')!);
    assert.equal(stored.items.find((i: any) => i.t === 'NVDA').src, 'onb');
  });
  t('commitPicks: 한도에 걸리면 못 담은 종목은 skipped · 저장소가 막혀 있으면 unsaved 로 알린다', () => {
    const wl = createWatchlistStore({ storage: () => new MemStorage(), now: () => 1 });
    for (const x of ['A', 'B', 'C', 'D']) wl.add(x, 'x', FREE_LIMIT);
    const r = commitPicks(wl, ['NVDA', 'TSLA'], FREE_LIMIT);
    assert.deepEqual(r.added, ['NVDA']); assert.deepEqual(r.skipped, ['TSLA']);
    const blocked = createWatchlistStore({ storage: () => { throw new Error('SecurityError'); }, now: () => 1 });
    assert.equal(commitPicks(blocked, ['NVDA'], FREE_LIMIT).unsaved, true);
  });
  t('인기 칩 12개: 예열 대상 100종목 안(AI 한 줄이 저장돼 있다) · 중복 없음 · QQQ 제외(체인 날짜 없음)', () => {
    const src = read('src/lib/popularTickers.ts');   // 2026-11-13 creditPacing.ts 에서 옮김(값·순서 불변 — creditPacing 은 다시 내보낸다)
    const block = src.slice(src.indexOf('export const PREWARM_TICKERS'));
    for (const tk of ONB_POPULAR) assert.ok(new RegExp(`'${tk}'`).test(block), `${tk} 가 PREWARM_TICKERS 에 없다`);
    assert.equal(new Set(ONB_POPULAR).size, ONB_POPULAR.length);
    assert.equal(ONB_POPULAR.length, 12);
    assert.ok(!ONB_POPULAR.includes('QQQ'));
  });

  // ── ④ 카드 ──
  const NOW = Date.UTC(2026, 9, 12, 15, 0, 0);   // 2026-10-12(월) 11:00 ET — 정규장 전, 직전 마감 10/9
  const rtNvda = {
    price: 229.7, changePct: 1.2, session: 'closed', ext: false, receivedAt: NOW,
    maxPain: 215, callWall: 250, putFloor: 220, gammaFlipLevel: 220,
    levelsChainDate: '2026-10-09', levelsSource: 'structure', hasLevelsMeta: true, levelsDropped: null, levelsRefPrice: 229.7,
  };
  const aiNvda: AiLineEntry = {
    text: 'Max Pain $215 위 {MP} · Call Wall $250까지 {CW} · 양(+) 감마 구간', chain: '2026-10-09',
    lv: { mp: 215, cw: 250, pf: 220, gf: 220 }, sides: { mp: 'a', cw: 'b', pf: 'a', gf: 'a' }, at: NOW,
  };
  t('buildValueCard: 자리표를 «지금 가격»으로 채운다(운영 NVDA 실물 줄과 같은 글자)', () => {
    const c = buildValueCard('NVDA', rtNvda, aiNvda, 'ko', NOW);
    assert.equal(c.levels.ok, true);
    assert.equal(c.aiText, 'Max Pain $215 위 6.4% · Call Wall $250까지 8.8% · 양(+) 감마 구간');
    assert.equal(c.aiStale, false);
    assert.equal(c.price, 229.7); assert.equal(c.changePct, 1.2);
    assert.match(c.basisShort, /10\/9/);
  });
  t('buildValueCard: 가격이 레벨을 건너 지형이 바뀌면 그리지 않고 stale(서버에 다시 써 달라고 알린다)', () => {
    // 풋 플로어 200 · 감마 플립 205 · 맥스 페인 215 · 콜 월 250 — 가격 229.7(맥스 페인 위)에서 쓴 글이 212(맥스 페인 아래)에서는 맞지 않는다
    const lv = { putFloor: 200, gammaFlipLevel: 205 };
    const ai: AiLineEntry = { ...aiNvda, lv: { mp: 215, cw: 250, pf: 200, gf: 205 }, sides: { mp: 'a', cw: 'b', pf: 'a', gf: 'a' } };
    const ok = buildValueCard('NVDA', { ...rtNvda, ...lv }, ai, 'ko', NOW);
    assert.equal(ok.aiStale, false); assert.ok(ok.aiText);
    const c = buildValueCard('NVDA', { ...rtNvda, ...lv, price: 212, levelsRefPrice: 212 }, ai, 'ko', NOW);
    assert.equal(c.levels.ok, true);
    assert.equal(c.aiText, null);
    assert.equal(c.aiStale, true);
    // 체인 날짜가 바뀐 글도 stale
    assert.equal(buildValueCard('NVDA', { ...rtNvda, levelsChainDate: '2026-10-08' }, aiNvda, 'ko', NOW).aiStale, true);
  });
  t('buildValueCard: AI 글이 없으면 줄이 없다 · 지도가 안 서면(가격 없음·메타 없음) AI 줄도 없다 · 값을 지어내지 않는다', () => {
    assert.equal(buildValueCard('NVDA', rtNvda, null, 'ko', NOW).aiText, null);
    const noPrice = buildValueCard('NVDA', { ...rtNvda, price: null }, aiNvda, 'ko', NOW);
    assert.equal(noPrice.levels.ok, false); assert.equal(noPrice.aiText, null); assert.equal(noPrice.price, null);
    const empty = buildValueCard('ZZZZ', undefined, null, 'en', NOW);
    assert.equal(empty.levels.ok, false); assert.equal(empty.price, null); assert.equal(empty.changePct, null); assert.equal(empty.aiText, null);
    const noMeta = buildValueCard('NVDA', { ...rtNvda, hasLevelsMeta: false, levelsSource: undefined } as any, aiNvda, 'ko', NOW);
    assert.equal(noMeta.levels.ok, false); assert.equal(noMeta.aiText, null);
  });
  t('buildValueCard: 같은 입력이면 내 종목 목록(fillAiLine)과 같은 글자 — 3개 언어', () => {
    const en: AiLineEntry = { ...aiNvda, text: '{MP} above Max Pain $215 · {CW} below Call Wall $250 · positive gamma zone' };
    assert.equal(buildValueCard('NVDA', rtNvda, en, 'en', NOW).aiText, '6.4% above Max Pain $215 · 8.8% below Call Wall $250 · positive gamma zone');
    const ja: AiLineEntry = { ...aiNvda, text: 'Max Pain $215の{MP}上 · Call Wall $250まで{CW} · 正ガンマ圏' };
    assert.equal(buildValueCard('NVDA', rtNvda, ja, 'ja', NOW).aiText, 'Max Pain $215の6.4%上 · Call Wall $250まで8.8% · 正ガンマ圏');
  });

  // ── ⑤ 실적 임박 ──
  const rows = [
    { ticker: 'NFLX', date: '2026-10-20', hour: 'amc', implied: { pct: 8.5, expiry: '2026-10-23', basis: 'eod', session: '2026-10-09' } },
    { ticker: 'TSLA', date: '2026-10-21', hour: 'amc', implied: { pct: 7.5, expiry: '2026-10-23', basis: 'eod', session: '2026-10-09' } },
    { ticker: 'TSLA', date: '2027-02-03', hour: '', implied: null },
    { ticker: 'AAPL', date: '2026-11-02', hour: 'amc', implied: null },           // 21일 뒤 — 임박 아님
    { ticker: 'C', date: '2026-10-13', hour: 'bmo', implied: null },             // 내일 · 변동폭 값 없음
    { ticker: 'JPM', date: '2026-10-12', hour: 'bmo', implied: { pct: 3, expiry: '2026-10-16', basis: 'eod', session: '2026-10-09' } },   // 오늘 장 시작 전 — 11:00 ET 라 이미 지났다
    { ticker: 'KO', date: '2026-10-14', hour: 'bmo', implied: { pct: -1, expiry: '2026-10-16', basis: 'eod', session: null } },   // 값이 이상하다
  ];
  t('imminentEarnings: 14일 안 · 옵션 반영 변동폭은 행의 값 그대로', () => {
    const e = imminentEarnings(rows, 'NFLX', NOW)!;
    assert.equal(e.date, '2026-10-20'); assert.equal(e.hour, 'amc'); assert.equal(e.days, 8);
    assert.deepEqual(e.implied, { pct: 8.5, expiry: '2026-10-23', session: '2026-10-09' });
    assert.equal(imminentEarnings(rows, 'tsla', NOW)!.days, 9);
    assert.equal(ONB_EARNINGS_WINDOW_DAYS, 14);
  });
  t('imminentEarnings: 먼 실적(21일)·없는 종목·지난 실적·빈 입력은 null · 값이 없거나 이상하면 implied 만 null', () => {
    assert.equal(imminentEarnings(rows, 'AAPL', NOW), null);
    assert.equal(imminentEarnings(rows, 'NVDA', NOW), null);
    assert.equal(imminentEarnings(rows, 'JPM', NOW), null);
    assert.equal(imminentEarnings(null, 'NFLX', NOW), null);
    assert.equal(imminentEarnings([], 'NFLX', NOW), null);
    const c = imminentEarnings(rows, 'C', NOW)!;
    assert.equal(c.days, 1); assert.equal(c.implied, null);
    assert.equal(imminentEarnings(rows, 'KO', NOW)!.implied, null);
  });
  t('실적 글: 내 종목 실적 칩과 같은 말(D-n · M/D 시각) + 앱 실적 화면의 변동폭 글', () => {
    const e = imminentEarnings(rows, 'NFLX', NOW)!;
    assert.equal(earningsText(e, 'ko'), '실적 D-8 · 10/20 장 마감 후');
    assert.equal(earningsText(e, 'en'), 'Earnings D-8 · 10/20 after close');
    assert.equal(earningsText(e, 'ja'), '決算 D-8 · 10/20 引け後');
    assert.equal(earningsText({ date: '2026-10-13', hour: 'bmo', days: 1 }, 'ko'), '실적 D-1 · 10/13 장 시작 전');
    assert.equal(earningsText({ date: '2026-10-12', hour: '', days: 0 }, 'ko'), '실적 오늘 · 10/12');
    assert.equal(impliedPctLabel(8.5), '±8.5%');
    assert.equal(impliedBasisLine(e.implied!, 'ko'), '10/23 만기 · 10/9 세션');
    assert.equal(impliedBasisLine(e.implied!, 'ja'), '10/23満期 · 10/9セッション');
    assert.equal(impliedBasisLine(e.implied!, 'en'), '10/23 expiry · 10/9 session');
    // 앱 실적 화면(earningsImplied.impliedBasisText)과 같은 글자
    const { impliedBasisText, IMPLIED_LABEL } = require('../src/lib/earnings/earningsImplied');
    for (const loc of ['ko', 'en', 'ja'] as const) {
      assert.equal(impliedBasisLine(e.implied!, loc), impliedBasisText({ pct: 8.5, expiry: '2026-10-23', basis: 'eod', session: '2026-10-09' }, loc));
      assert.ok(IMPLIED_LABEL[loc]);
    }
  });

  // ── ⑥ 글 ──
  const FORBIDDEN = /매수|매도|추천|목표가|예측|전망|수익|보장|\bbuy\b|\bsell\b|recommend|forecast|\bwill\b|should|guarantee|買い|売り|推奨|予測|見通し|予想|利益/i;
  const allStrings = (loc: 'ko' | 'en' | 'ja'): string[] => {
    const c = firstRunCopy(loc);
    const out: string[] = [];
    const walk = (o: any) => {
      if (typeof o === 'string') out.push(o);
      else if (typeof o === 'function') { try { out.push(String(o(2, 3)), String(o('NVDA', 3))); } catch { /* 인자 모양이 다른 함수 */ } }
      else if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === 'object') Object.values(o).forEach(walk);
    };
    walk(c);
    return out;
  };
  t('새 단계의 글: 3개 언어 모두 있다 · 투자 권유·예측·수익 약속 문구 없음', () => {
    for (const loc of ['ko', 'en', 'ja'] as const) {
      const strs = allStrings(loc);
      assert.ok(strs.length > 25, `${loc} 문구 수`);
      for (const s of strs) {
        assert.ok(s.trim().length > 0, `${loc} 빈 문구`);
        // 알림 안내문은 옛 2/2 단계의 글 그대로 — «투자 추천이나 매매 신호가 아니며» 같은 부정문을 담고 있다(따로 검사)
        if (s === firstRunCopy(loc).notif.notice) continue;
        assert.ok(!FORBIDDEN.test(s), `${loc} 금지어: ${s}`);
      }
    }
    for (const loc of ['ko', 'en', 'ja'] as const) {
      const keys = (o: any): string[] => Object.keys(o).sort();
      assert.deepEqual(keys(firstRunCopy(loc).value), keys(firstRunCopy('ko').value));
      assert.deepEqual(keys(firstRunCopy(loc).notif), keys(firstRunCopy('ko').notif));
    }
  });
  t('알림 첫 줄은 첫 선택의 카드 실적만 사용한다 · 3개 언어의 날짜·빈 선택·날짜 없음', () => {
    const earnings = (ticker: string) => imminentEarnings([{ ticker: 'MU', date: '2026-12-17', hour: 'amc' }], ticker, Date.parse('2026-12-10T17:00:00Z'));
    const all = () => true;
    assert.deepEqual(firstNotifStock(['MU', 'AAPL'], all, earnings), { ticker: 'MU', date: '2026-12-17' });
    assert.equal(firstNotifStock([], all, earnings), null);
    // 관문 12100448 ①: 저장된 종목이 있지만 실적일이 없으면 날짜 없는 일반 문구(종목 알림은 이상 신호로 갈 수 있다)
    assert.deepEqual(firstNotifStock(['AAPL', 'MU'], all, earnings), { ticker: 'AAPL', date: null });
    // 관문 12100448 ②: 무료 한도 등으로 저장 못 한 종목은 약속하지 않는다 — 저장된 첫 종목 기준, 하나도 없으면 줄 없음
    assert.deepEqual(firstNotifStock(['MU', 'AAPL'], (tk) => tk === 'AAPL', earnings), { ticker: 'AAPL', date: null });
    assert.equal(firstNotifStock(['MU'], () => false, earnings), null);
    const expected = {
      ko: ['내 종목 알림', 'MU 실적 12/17 · 이상 신호', '고른 종목의 실적·이상 신호'],
      en: ['Your stocks', 'MU earnings 12/17 · unusual activity', 'Earnings and unusual activity for your picks'],
      ja: ['マイ銘柄', 'MU 決算 12/17 · 異常シグナル', '選んだ銘柄の決算・異常シグナル'],
    };
    for (const loc of ['ko', 'en', 'ja'] as const) {
      const { rows: [stock], stockText } = firstRunCopy(loc).notif;
      const labels = [stock.title, stockText('MU', '12/17'), stock.text];
      assert.equal(stock.icon, '🔔');
      assert.deepEqual(labels, expected[loc]);
      assert.ok(labels.every(s => !FORBIDDEN.test(s)));
    }
  });
  // 12/22: 처음 온 사람에게 보이는 빈 카드 안내는 레벨 이름 대신 «지금 주가와 움직인 이유»를 말한다
  t('금융 공통어(Put Floor · Max Pain · Call Wall)를 한·일 화면에서 옮겨 적지 않는다 · 빈 카드 안내엔 레벨 이름이 없다', () => {
    for (const loc of ['ko', 'en', 'ja'] as const) {
      const e = firstRunCopy(loc).value.empty;
      assert.ok(!/Put Floor|Max Pain|Call Wall/.test(e), `${loc}: ${e}`);
    }
    const strs = [...allStrings('ko'), ...allStrings('ja')].join('\n');
    for (const bad of ['풋 플로어', '콜 월', '맥스 페인', '맥스페인', 'プットフロア', 'コールウォール', 'マックスペイン', '감마 노출', 'ガンマエクスポージャー']) assert.ok(!strs.includes(bad), `번역된 용어: ${bad}`);
  });
  const onbSrc = read('src/components/app/AppFirstRunOnboarding.tsx');
  t('알림 단계 안내문 = 옛 2/2 알림 단계의 안내문(alertBody) 글자 그대로 · 설명 두 줄도 옛 알림 알약의 글', () => {
    for (const loc of ['ko', 'en', 'ja'] as const) {
      const c = firstRunCopy(loc).notif;
      assert.ok(onbSrc.includes(`'${c.notice}'`) || onbSrc.includes(`"${c.notice}"`), `${loc}: alertBody 와 다르다`);
      assert.equal(c.rows.length, 3);
      for (const r of c.rows.slice(1)) assert.ok(onbSrc.includes(r.text), `${loc}: 옛 알림 알약에 없는 설명 «${r.text}»`);
      assert.ok(onbSrc.includes(c.subtitle), `${loc}: alertSubtitle 과 다르다`);
    }
  });
  t('법적 고지 단계의 글은 한 글자도 바뀌지 않았다(제목·본문·네 줄·동의 문장·링크 이름)', () => {
    const must = [
      // ko
      '금융 데이터 고지', 'SIGNUM HQ는 교육과 리서치를 위한 시장 데이터 앱입니다.',
      '지표, AI 요약, 알림은 투자 조언이나 매수/매도 권유가 아닙니다. 정확성, 수익, 손실 회피를 보장하지 않으며 모든 투자 판단과 책임은 사용자에게 있습니다.',
      '1 / 2 · 필수 고지', '투자 조언 또는 매수/매도 권유가 아닙니다.', '교육, 리서치, 시장 데이터 참고용입니다.', '정확성, 수익, 손실 회피를 보장하지 않습니다.',
      '광고 시청은 데이터 접근 권한만 해제하며 수익 가능성을 의미하지 않습니다.', 'SIGNUM HQ 앱 약관과 금융 고지를 읽고 동의합니다.', '앱 약관', '앱 개인정보 처리방침',
      // en
      'Financial Data Notice', 'SIGNUM HQ is a market data app for education and research.',
      'Indicators, AI summaries, and notifications in this app are not investment advice or buy/sell recommendations. Accuracy, returns, and loss avoidance are not guaranteed. All investment decisions remain your responsibility.',
      '1 / 2 · Required notice', 'Not investment advice or a buy/sell recommendation.', 'For education, research, and market-data reference only.',
      'Accuracy, returns, and loss avoidance are not guaranteed.', 'Watching ads unlocks data access only; it does not imply profit potential.',
      'I confirm that I have read and agree to the SIGNUM HQ app terms and financial disclaimer.', 'App Terms', 'App Privacy Policy',
      // ja
      '金融データに関する注意', 'SIGNUM HQは教育とリサーチのための市場データアプリです。',
      '指標、AI要約、通知は投資助言または売買推奨ではありません。正確性、収益、損失回避は保証されず、すべての投資判断と責任は利用者本人にあります。',
      '1 / 2 · 必須確認', '投資助言または売買推奨ではありません。', '教育、リサーチ、市場データの参照用です。', '正確性、収益、損失回避を保証しません。',
      '広告視聴はデータアクセスを解除するだけで、利益可能性を示すものではありません。', 'SIGNUM HQアプリ利用規約および金融データに関する注意を読み、同意します。', 'アプリ利用規約', 'アプリプライバシーポリシー',
    ];
    for (const m of must) assert.ok(onbSrc.includes(m), `법적 고지 글이 바뀌었다: ${m}`);
    // 단계 표시 «1 / 2 · 필수 고지»도 그대로 그린다(분모를 흐름에 따라 바꾸지 않는다 — 시키지 않은 라벨 변경 금지)
    assert.ok(onbSrc.includes('{legal ? copy.legalStep : copy.alertStep}'));
    assert.ok(!/legalStep\.replace|replace\('1 \/ 2'/.test(onbSrc));
    // 옛 알림 단계(2/2)의 글도 그대로 — 끄기 스위치로 되돌아가는 화면
    for (const m of ['리포트 알림', '장마감 리포트와 주요 시장 브리핑이 생성되면 알림을 받을 수 있습니다.', '데이터 잠금해제', '광고 기반 미리보기 안내', '2 / 2 · 알림 설정', '2 / 2 · Notifications', '2 / 2 · 通知設定']) {
      assert.ok(onbSrc.includes(m), `옛 알림 단계 글이 바뀌었다: ${m}`);
    }
  });
  t('약관 체크 → [계속] 순서: 동의하지 않으면 계속이 막힌다 · 건너뛰기는 가치·알림 단계에만 있다', () => {
    // ★11/17 동의 전 [계속]은 aria-disabled(회색 그대로) — 눌러도 진행하지 않고 동의 체크 줄로 데려간다(tests/legalNudge.test.ts)
    assert.ok(/aria-disabled=\{blocked \|\| undefined\}/.test(onbSrc) && /const blocked = legalContinueBlocked\(legal, accepted\);/.test(onbSrc), '계속 버튼은 동의 전 막힘');
    assert.ok(/onClick=\{\(\) => \(blocked \? onBlockedContinue\(\) : legal \? onLegalNext\(\) : finish\(\)\)\}/.test(onbSrc), '막힘이면 다음 단계로 가지 않는다');
    const valueSrc = read('src/components/app/FirstRunValueStep.tsx');
    assert.ok(/finishSkip/.test(valueSrc) && /onLater/.test(valueSrc));
    // 법적 고지 단계 화면 조각에는 건너뛰기 버튼이 없다
    const legalPart = onbSrc.slice(onbSrc.indexOf('const legal = step'));
    assert.ok(!/skip|건너뛰기|スキップ/i.test(legalPart));
  });
  t('기존 사용자: 저장 키·판정이 그대로(accepted 면 뜨지 않는다) · 선물 안내가 읽는 키와 같다', () => {
    assert.ok(onbSrc.includes("const STORAGE_KEY = 'signumhq.app.onboarding.v1'"));
    assert.match(onbSrc, /const acceptedBefore = window\.localStorage\.getItem\(STORAGE_KEY\) === 'accepted';\s*show = !isDocumentRoute && !acceptedBefore;/);
    assert.equal(ONBOARDING_DONE_KEY, 'signumhq.app.onboarding.v1');
    assert.ok(/setItem\(STORAGE_KEY, 'accepted'\)/.test(onbSrc));
  });
  t('모든 앱 화면에 실리는 오버레이는 무거운 가치 단계를 «필요할 때만» 불러온다 — 이미 마친 기기(대부분)의 번들·요청이 늘지 않는다', () => {
    assert.ok(!/from '\.\/FirstRunValueStep'/.test(onbSrc) && !/from '\.\/firstRunValueData'/.test(onbSrc) && !/from '@\/lib\/app\/firstRunValue'/.test(onbSrc), '정적 import 금지');
    assert.equal((onbSrc.match(/import\('\.\/FirstRunValueStep'\)/g) || []).length, 1);
    assert.match(onbSrc, /createChunkLoader\(\(\) => import\('\.\/FirstRunValueStep'\)\)/);
    assert.match(onbSrc, /valueChunk\.get\(\)\.catch\(\(\) => valueChunk\.get\(\)\)/);
    assert.match(onbSrc, /valueChunk\.get\(\)\.then\(m => m\.ValuePrefetch, \(\) => \(\) => null\)/);
    for (const step of ['FirstRunValueStep', 'FirstRunNotifStep']) {
      assert.ok(onbSrc.includes(`loadValueSteps().then(m => m.${step}), { ssr: false, loading: ValueLoading }`));
    }
    for (const heavy of ['useLiveQuotes', 'useWatchlistAiLines', 'PositionMap', 'watchlistInsights', 'useWatchlistData']) assert.ok(!onbSrc.includes(heavy), `오버레이가 ${heavy} 를 직접 가져온다`);
    // 이미 마친 기기: 설정도 읽지 않는다(보이는 동안만 · useOnbMode(mounted && visible …))
    assert.ok(/useOnbMode\(mounted && visible && !isDocumentRoute\)/.test(onbSrc));
  });
  t('푸시 권한 요청 코드는 한 곳 — 옛 [시작하기]와 새 [알림 받기]가 같은 함수를 부른다 · 가치 단계는 권한을 요청하지 않는다', () => {
    assert.equal((onbSrc.match(/requestPermissions\(\)/g) || []).length, 1);
    assert.equal((onbSrc.match(/await requestPushAndRegister\(\)/g) || []).length, 2);
    const valueSrc = read('src/components/app/FirstRunValueStep.tsx') + read('src/components/app/firstRunValueData.ts');
    assert.ok(!/requestPermissions|push-notifications/.test(valueSrc));
  });
  t('가치 단계는 새 AI 생성을 부르지 않는다 — 읽기 API 만(ai-line 저장본·시세·레벨·실적 캘린더·검색)', () => {
    const d = read('src/components/app/firstRunValueData.ts');
    const urls = [...d.matchAll(/'(\/api\/[^'`?]+)/g)].map((m) => m[1]);
    for (const u of urls) assert.ok(['/api/app/onboarding-config', '/api/market/earnings-calendar', '/api/tickers/search', '/api/watchlist/ai-line'].includes(u), `예상 밖 API: ${u}`);
    assert.ok(/'\/api\/watchlist\/ai-line|\/api\/watchlist\/ai-line\?/.test(d) && /fetchLevels/.test(d) && /useLiveQuotes/.test(d));
    const v = read('src/components/app/FirstRunValueStep.tsx');
    assert.ok(!/\/api\/(ai|cron|deep|analysis)/.test(v + d));
    // src/lib/ai 는 건드리지 않는다(다른 작업자 영역) — 새 파일들은 그쪽을 가져오지 않는다
    for (const f of ['src/lib/app/firstRunValue.ts', 'src/lib/app/firstRunCopy.ts', 'src/components/app/firstRunValueData.ts', 'src/components/app/FirstRunValueStep.tsx', 'src/app/api/app/onboarding-config/route.ts']) {
      assert.ok(!/from '@\/lib\/ai\//.test(read(f)), `${f} 가 lib/ai 를 가져온다`);
    }
  });

  // ── ⑥-2 알림 단계 재설계 · 실제 푸시 미리보기 ──
  const MORNING_KO = '화요일 개장 전 거래에서 S&P 500 선물이 7,864(+0.48%), NASDAQ 100 선물이 31,513(+0.62%)으로 소폭 상승 출발함. 금리와 달러는 보합권이다.';
  const MORNING_EN = "Tuesday pre-market trading shows S&P 500 futures at 7,864 (+0.48%) and NASDAQ 100 futures at 31,513 (+0.62%), a modest rise. Yields and the dollar are flat.";
  const NOW_PV = new Date(Date.UTC(2026, 9, 13, 5, 0, 0));   // 10/13 01:00 ET
  const rec = (briefing: string, o: Record<string, unknown> = {}) => ({ briefing, date: '2026-10-13', source: 'claude', degraded: false, ...o });
  t('briefDateIso: YYYY-MM-DD · M/D/YYYY(생성기 형식) 둘 다', () => {
    assert.equal(briefDateIso('2026-10-13'), '2026-10-13');
    assert.equal(briefDateIso('10/13/2026'), '2026-10-13');
    assert.equal(briefDateIso('9/5/2026'), '2026-09-05');
    assert.equal(briefDateIso('어제'), null);
  });
  t('morningPreview: 푸시가 쓰는 «AI 한 줄»과 같은 글(첫 문장 · 원문 slice) · 날짜를 함께', () => {
    const p = morningPreview({ ko: rec(MORNING_KO), en: rec(MORNING_EN) }, 'ko', NOW_PV);
    assert.equal(p.reason, 'ok');
    assert.equal(p.date, '2026-10-13');
    assert.ok(p.body && p.body.startsWith('화요일 개장 전 거래에서 S&P 500 선물이 7,864(+0.48%)'), String(p.body));
    const e = morningPreview({ en: rec(MORNING_EN) }, 'en', NOW_PV);
    assert.ok(e.body && /^Tuesday pre-market trading shows S&P 500 futures at 7,864 \(\+0\.48%\)/.test(e.body), String(e.body));
    assert.ok(Array.from(p.body!).length <= 90);
  });
  t('morningPreview: 이틀 전 것은 받고(주말 걸침) 5일 전·미래·날짜 모름은 null — 템플릿·degraded·금지어·예측어는 푸시와 똑같이 null', () => {
    assert.equal(morningPreview({ ko: rec(MORNING_KO, { date: '2026-10-11' }) }, 'ko', NOW_PV).reason, 'ok');
    assert.equal(morningPreview({ ko: rec(MORNING_KO, { date: '2026-10-08' }) }, 'ko', NOW_PV).reason, 'not-recent');
    assert.equal(morningPreview({ ko: rec(MORNING_KO, { date: '2026-10-20' }) }, 'ko', NOW_PV).reason, 'not-recent');
    assert.equal(morningPreview({ ko: rec(MORNING_KO, { date: undefined }) }, 'ko', NOW_PV).reason, 'not-recent');
    assert.equal(morningPreview({ ko: rec(MORNING_KO, { source: 'template' }) }, 'ko', NOW_PV).reason, 'template');
    assert.equal(morningPreview({ ko: rec(MORNING_KO, { degraded: true }) }, 'ko', NOW_PV).reason, 'template');
    assert.equal(morningPreview({ ko: null }, 'ko', NOW_PV).reason, 'no-text');
    const buy = morningPreview({ ko: rec('화요일 개장 전 거래에서 반도체 대형주를 매수하기 좋은 구간이 열렸다고 평가함.') }, 'ko', NOW_PV);
    assert.equal(buy.body, null); assert.match(buy.reason, /banned/);
    const fc = morningPreview({ ko: rec('화요일 개장 전 거래에서 S&P 500 선물이 7,864(+0.48%)로 오르며 내일은 더 오를 전망이다.') }, 'ko', NOW_PV);
    assert.equal(fc.body, null);
    assert.equal(morningPreview({ ko: rec('Tuesday pre-market trading shows S&P 500 futures at 7,864 (+0.48%) and tracking the 2019 pattern.') }, 'en', NOW_PV).body, null);
  });
  const { GET: PV_GET } = await import('../src/app/api/app/push-preview/route');
  const callPv = async (loc: string) => { const r = await PV_GET({ nextUrl: new URL(`https://x.test/api/app/push-preview?loc=${loc}`) } as any); return { j: await r.json(), cc: r.headers.get('cache-control') || '' }; };
  await ta('푸시 미리보기 라우트: 저장본만 읽는다(읽기만) · 3개 언어 · CDN 5분 · 없으면 body null', async () => {
    store.clear(); redisMode = 'ok';
    let r = await callPv('ko');
    assert.deepEqual(r.j, { morning: { body: null, date: null } });
    // 날짜는 «지금(ET)»과 견주므로 시험 시각에 맞춰 오늘 날짜로
    const nowIso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    store.set('guardian:morning_briefing:v3:ko', rec(MORNING_KO, { date: nowIso }));
    store.set('guardian:morning_briefing:v3:en', rec(MORNING_EN, { date: nowIso }));
    r = await callPv('ko');
    assert.ok(r.j.morning.body.startsWith('화요일 개장 전 거래에서'), JSON.stringify(r.j));
    assert.equal(r.j.morning.date, nowIso);
    assert.ok(/s-maxage=300/.test(r.cc));
    r = await callPv('en');
    assert.ok(r.j.morning.body.startsWith('Tuesday pre-market trading shows'));
    r = await callPv('ja');    // 일본어 저장본이 없다 → body null
    assert.equal(r.j.morning.body, null);
    r = await callPv('xx');    // 모르는 언어 → en
    assert.ok(r.j.morning.body);
    // ★2026-10-25 당일 키(24시간)가 비었거나 템플릿이면 정상 보존본(lastgood)으로 — 주말·월요일 아침 미리보기 null 수리
    store.delete('guardian:morning_briefing:v3:ko');
    store.set('guardian:morning_briefing:v3:lastgood:ko', rec(MORNING_KO, { date: nowIso }));
    r = await callPv('ko');
    assert.ok(r.j.morning.body.startsWith('화요일 개장 전 거래에서'), JSON.stringify(r.j));
    store.set('guardian:morning_briefing:v3:ko', rec(MORNING_KO, { date: nowIso, source: 'template' }));
    r = await callPv('ko');
    assert.ok(r.j.morning.body.startsWith('화요일 개장 전 거래에서'), '템플릿 당일 판 대신 보존본');
  });
  t('알림 단계 화면: 주 버튼이 크고(bigPrimary) 바로 권한 창(onAllow) · [나중에]는 작은 글자 링크(laterLink) · 실제 푸시 본문 미리보기', () => {
    const v = read('src/components/app/FirstRunValueStep.tsx');
    const css = read('src/components/app/FirstRunValueStep.module.css');
    assert.ok(/className=\{`\$\{base\.primaryButton\} \$\{st\.bigPrimary\}`\}[^>]*onClick=\{onAllow\}/.test(v));
    assert.ok(/className=\{st\.laterLink\}[^>]*onClick=\{onLater\}/.test(v));
    assert.ok(/\.barNotif \.bigPrimary \{[^}]*height: 58px/.test(css) && /\.laterLink \{[^}]*font: 600 13px/.test(css) && /text-decoration: underline/.test(css));
    assert.ok(/preview\?\.body \?\? morning\.text/.test(v), '미리보기 본문이 없으면 옛 설명 글');
    assert.ok(/\/api\/app\/push-preview/.test(read('src/components/app/firstRunValueData.ts')));
    assert.equal((v.match(/usePushPreview\(/g) || []).length, 3, '알림 단계 + 가치 단계 + 미리받기가 같은 모듈 캐시를 쓴다');
    // 알림 단계 제목은 시각·«내일 아침» 같은 약속을 하지 않는다(모닝 푸시는 미국장 기준 — 한국 저녁에 도착한다)
    for (const loc of ['ko', 'en', 'ja'] as const) assert.ok(!/내일|아침|tomorrow|morning|明日|朝/i.test(firstRunCopy(loc).notif.title), firstRunCopy(loc).notif.title);
    // 푸시 제목은 실제 푸시(send.ts PUSH_CONTENT)와 같은 글
    const send = read('src/lib/push/send.ts');
    for (const loc of ['ko', 'en', 'ja'] as const) for (const r of firstRunCopy(loc).notif.rows.slice(1)) assert.ok(send.includes(`'${r.icon} ${r.title}'`), `${loc}: ${r.icon} ${r.title}`);
  });
  t('계측: 카드 상태는 «떠날 때까지 한 번이라도» 떴는가(스냅숏 아님) — 담고 계속·건너뛰기 둘 다에서, 종목 이름 없이', () => {
    const v = read('src/components/app/FirstRunValueStep.tsx');
    assert.equal((v.match(/trackCards\(\)/g) || []).length, 2);
    assert.ok(/shownAi\.current\.add/.test(v) && /seenPicks\.current/.test(v));
    assert.ok(/cancelAiFollowUps\(\)/.test(v));
  });
  t('운영 크론: 마감 뒤 체인이 넘어간 아침에 «내 종목 AI 한 줄» 예열을 다시 돈다(13:20 + 21:30 · 22:45 · 00:30 UTC)', () => {
    const cron = JSON.parse(read('vercel.json')).crons.filter((c: any) => c.path === '/api/cron/watchlist-ai-line').map((c: any) => c.schedule).sort();
    assert.deepEqual(cron, ['20 13 * * 1-5', '30 0 * * 2-6', '30 21 * * 1-5', '45 22 * * 1-5']);
  });
  t('stale 알림은 고른 종목뿐 아니라 칩 12개 전부에 대해(다음 사람을 위해) — 체인이 넘어간 아침에 첫 사용자가 재생성을 일으킨다', () => {
    const d = read('src/components/app/firstRunValueData.ts');
    assert.ok(/const staleKey = \[\.\.\.all\.values\(\)\]/.test(d));
  });

  // ── ⑥-3 기본 선택(2026-11-13) — 이번 주·다음 주 실적 발표 인기 종목 ≤3 을 골라 둔 채 시작 ──
  t('nextWeekEndEt: 주(월~일) 기준 다음 주 일요일 — 월·금·토·일 · 월말·연말 넘김 · 잘못된 입력 null', () => {
    assert.equal(nextWeekEndEt('2026-11-13'), '2026-11-22');   // 금
    assert.equal(nextWeekEndEt('2026-11-09'), '2026-11-22');   // 월
    assert.equal(nextWeekEndEt('2026-11-14'), '2026-11-22');   // 토
    assert.equal(nextWeekEndEt('2026-11-15'), '2026-11-22');   // 일 — 이번 주의 마지막 날
    assert.equal(nextWeekEndEt('2026-11-16'), '2026-11-29');   // 월 — 새 주
    assert.equal(nextWeekEndEt('2026-12-28'), '2027-01-10');
    assert.equal(nextWeekEndEt('bad'), null);
  });
  // 11/13(금) 10:00 ET — 운영 캘린더(11/13 실측) 모양: 다음 주 NVDA·DIS·HD·LOW·PANW·TJX·WMT
  const NOW_D = Date.UTC(2026, 10, 13, 15, 0, 0);
  const dRows = [
    { ticker: 'DIS', date: '2026-11-17', hour: 'bmo', implied: { pct: 6.2, expiry: '2026-11-20', basis: 'eod', session: '2026-11-12' } },
    { ticker: 'HD', date: '2026-11-17', hour: 'bmo', implied: null },
    { ticker: 'NVDA', date: '2026-11-17', hour: 'amc', implied: { pct: 7.1, expiry: '2026-11-20', basis: 'eod', session: '2026-11-12' } },
    { ticker: 'LOW', date: '2026-11-18', hour: 'bmo', implied: null },
    { ticker: 'PANW', date: '2026-11-18', hour: 'amc', implied: null },
    { ticker: 'TJX', date: '2026-11-18', hour: 'bmo', implied: null },
    { ticker: 'WMT', date: '2026-11-19', hour: 'bmo', implied: null },
    { ticker: 'TSLA', date: '2026-11-25', hour: 'amc', implied: null },   // 다다음 주 — 창 밖
    { ticker: 'AAPL', date: '2026-11-12', hour: 'amc', implied: null },   // 이미 지났다
    { ticker: 'MSFT', date: '2026-11-13', hour: 'bmo', implied: null },   // 오늘 장 시작 전 — 10:00 ET 라 지났다
  ];
  t('defaultEarningsPicks: 이번 주·다음 주 · 발표 전 · 인기 순(PREWARM_TICKERS) 최대 3 — NVDA·DIS·PANW', () => {
    assert.deepEqual(defaultEarningsPicks(dRows, NOW_D), ['NVDA', 'DIS', 'PANW']);
    assert.ok(defaultEarningsPicks(dRows, NOW_D).length <= ONB_PICK_MAX);
  });
  t('defaultEarningsPicks: 다다음 주·지난 실적·오늘 이미 발표·인기 목록 밖은 고르지 않는다 · 순서는 인기 순', () => {
    const got = defaultEarningsPicks(dRows, NOW_D, ['AAPL', 'MSFT', 'TSLA', 'WMT', 'HD', 'ZZZZ']);
    assert.deepEqual(got, ['WMT', 'HD']);
    assert.deepEqual(defaultEarningsPicks(dRows, NOW_D, ['HD', 'NVDA', 'DIS', 'LOW'], 2), ['HD', 'NVDA']);
    // NVDA 가 발표를 마친 다음 날(11/18 10:00 ET) — 빠지고, 새 주(11/16~)라 창이 다음 주까지 넓어진다
    assert.deepEqual(defaultEarningsPicks(dRows, Date.UTC(2026, 10, 18, 15, 0, 0)), ['TSLA', 'PANW', 'WMT']);   // 수요일엔 창이 11/29 까지 — 다음 주(11/25) TSLA 가 들어온다
  });
  t('defaultEarningsPicks: 캘린더 없음·빈 행·이상한 행 → [] (예전처럼 빈 채 시작)', () => {
    assert.deepEqual(defaultEarningsPicks(null, NOW_D), []);
    assert.deepEqual(defaultEarningsPicks([], NOW_D), []);
    assert.deepEqual(defaultEarningsPicks([null, 3, { ticker: 7 }, { ticker: 'NVDA', date: 'x' }] as unknown[], NOW_D), []);
    assert.deepEqual(defaultEarningsPicks(dRows, NOW_D, [], 3), []);
    assert.deepEqual(defaultEarningsPicks(dRows, NOW_D, undefined, 0), []);
  });
  t('defaultPickSrc: 그대로(순서 무관) onb_dkeep · 하나라도 바꾸면 onb_dedit · 기본 선택이 없었으면 null', () => {
    assert.equal(defaultPickSrc(['NVDA', 'DIS', 'PANW'], ['PANW', 'NVDA', 'DIS']), 'onb_dkeep');
    assert.equal(defaultPickSrc(['NVDA', 'DIS', 'PANW'], ['NVDA', 'DIS']), 'onb_dedit');
    assert.equal(defaultPickSrc(['NVDA', 'DIS', 'PANW'], ['NVDA', 'DIS', 'TSLA']), 'onb_dedit');
    assert.equal(defaultPickSrc(null, ['NVDA']), null);
    assert.equal(defaultPickSrc([], ['NVDA']), null);
  });
  t('화면: 기본 선택은 사용자가 아무것도 안 건드렸을 때 한 번만 · 칩·검색·✕는 «건드림» · 해제 가능(같은 togglePick·✕) · 건너뛰기는 담지 않는다', () => {
    const v = read('src/components/app/FirstRunValueStep.tsx');
    assert.ok(/if \(dfltDone\.current \|\| touched\.current \|\| !d \|\| !d\.length\) return;/.test(v));
    assert.ok(/const toggle = \(raw: string, name\?: string\) => \{\n\s+touched\.current = true;/.test(v));
    assert.ok(/onChange=\{\(e\) => \{ touched\.current = true; setQuery/.test(v));
    assert.ok(/onRemove=\{\(\) => \{ touched\.current = true; setPicks\(\(p\) => p\.filter/.test(v));
    const skip = v.slice(v.indexOf('const finishSkip'), v.indexOf('return (', v.indexOf('const finishSkip')));
    assert.ok(!/commitPicks|getWatchlistStore/.test(skip), '건너뛰기가 담는다');
    const d = read('src/components/app/firstRunValueData.ts');
    assert.ok(/const wantEarn = active;/.test(d), '실적 캘린더는 단계가 켜지면 바로(기본 선택용)');
    assert.ok(/earnRows && !earnStale && !earnServerStale\(earnMem\) \? defaultEarningsPicks\(earnRows, Date\.now\(\)\) : earnDone \? \[\] : null/.test(d), '옛 행(재요청 실패)으로는 기본 선택하지 않는다');
    assert.ok(/const earnFresh = \(\) => !!earnMem && Date\.now\(\) - earnMem\.at < EARN_TTL_MS;/.test(d), '30분 지난 캐시는 다시 받는다');
    assert.ok(/now - m\.genAt > EARN_SERVER_STALE_MS/.test(d) && /const EARN_SERVER_STALE_MS = 12 \* 60 \* 60_000;/.test(d), '서버 폴백(generatedAt 12시간 초과 — 쓰는 순간 판정)은 기본 선택에 쓰지 않는다');
  });
  t('카드 열은 패널보다 넓어지지 않는다 — 한 줄보다 긴 AI 조각은 안에서 접힌다(en DIS 실측 342px > 309px, 11/13 로컬)', () => {
    const css = read('src/components/app/FirstRunValueStep.module.css');
    assert.ok(/\.cards \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/.test(css));
    assert.ok(/\.aiSeg \{ display: inline-block; max-width: 100%; white-space: normal; \}/.test(css));
  });
  t('creditPacing 은 같은 PREWARM_TICKERS 를 다시 내보낸다(예열 크론 3곳 값 불변)', () => {
    const cp = require('../src/lib/ai/creditPacing');
    const pt = require('../src/lib/popularTickers');
    assert.equal(cp.PREWARM_TICKERS, pt.PREWARM_TICKERS);
    assert.equal(pt.PREWARM_TICKERS.length, 100);
    assert.equal(pt.PREWARM_TICKERS[0], 'NVDA');
    assert.ok(!/^import (?!type )/m.test(read('src/lib/popularTickers.ts')), 'popularTickers 는 아무것도 가져오지 않는다(클라이언트 번들용)');
  });

  // ── ⑦ 계측 ──
  t('닫힌 목록에 새 단계 6 · 출처 12 가 있다', () => {
    for (const st of ['onb_show', 'onb_done', 'onb_skip', 'onb_pick', 'onb_perm', 'onb_card']) assert.ok(isFunnelStage(st) && FUNNEL_STAGES.includes(st as never), st);
    for (const s of ['onb_legal', 'onb_value', 'onb_notif', 'onb_oldalert', 'onb_n1', 'onb_n2', 'onb_n3', 'onb_allow', 'onb_deny', 'onb_ai', 'onb_noai', 'onb_earn', 'onb_dflt', 'onb_dkeep', 'onb_dedit']) assert.ok(isFunnelSrc(s) && FUNNEL_SRCS.includes(s as never), s);
  });
  t('소스가 보내는 모든 (단계, 출처) 쌍이 닫힌 목록 안 · 식별자·종목은 싣지 않는다', () => {
    const files = ['src/components/app/AppFirstRunOnboarding.tsx', 'src/components/app/FirstRunValueStep.tsx'].map(read).join('\n');
    const pairs = [...files.matchAll(/trackFunnel\('(onb_[a-z]+)',\s*\{\s*src:\s*'(onb_[a-z0-9]+)'/g)].map((m) => [m[1], m[2]]);
    assert.ok(pairs.length >= 7, `쌍 ${pairs.length}`);
    for (const [st, src] of pairs) assert.ok(isFunnelStage(st) && isFunnelSrc(src), `${st}/${src}`);
    // 삼항·변수로 보내는 값까지: 소스에 적힌 onb_* 글자는 전부 단계 또는 출처 닫힌 목록에 있다
    const all = new Set([...files.matchAll(/'(onb_[a-z0-9]+)'/g)].map((m) => m[1]));
    for (const w of all) assert.ok(isFunnelStage(w) || isFunnelSrc(w), `닫힌 목록에 없는 글자: ${w}`);
    // 변수로 보내는 src 는 permSrc·pickSrc·stepSrc 가 돌려주는 값뿐
    assert.deepEqual([permSrc('granted'), permSrc('denied'), permSrc('na')], ['onb_allow', 'onb_deny', null]);
    for (const m of files.matchAll(/trackFunnel\([^)]*\)/g)) assert.ok(!/ticker|\bt\b:|code:|symbol/i.test(m[0]), `계측 호출에 종목/식별자: ${m[0]}`);
    assert.deepEqual(funnelKeys('fx', '2026-10-12', 'onb_pick', 'onb_n2', 'ios').main, 'fx:onb_pick:onb_n2:ios:2026-10-12');
  });
  t('계측 단계 노출은 실행당 단계마다 한 번만(Set 가드) · 안드로이드 앱은 Play 데이터 보안 선언(10/14) 뒤 보낸다', () => {
    assert.ok(/shownSteps\.current\.has\(src\)/.test(onbSrc));
    // 11/12: 언어 자가 이동(/en→/ko)으로 다시 마운트돼도 실행(세션)당 한 번 — sessionStorage 가드
    assert.ok(/if \(!claimOnbShow\(src, ss\)\) return;\s*trackFunnel\('onb_show'/.test(onbSrc), 'onb_show 앞에 claimOnbShow 가드');
    const mem = new Map<string, string>();
    const ss = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    assert.equal(claimOnbShow('onb_legal', ss), true, '첫 마운트(/en) 는 센다');
    assert.equal(claimOnbShow('onb_legal', ss), false, '다시 마운트(/ko) 는 안 센다');
    assert.equal(claimOnbShow('onb_value', ss), true, '다음 단계는 센다');
    assert.equal(mem.get(ONB_SHOWN_SESSION_KEY), 'onb_legal,onb_value');
    assert.equal(claimOnbShow('onb_legal', null), true, '저장소 없으면 예전처럼 센다');
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    assert.equal(claimOnbShow('onb_legal', broken), true, '저장소 오류여도 센다(마운트당 한 번)');
    const beacon = read('src/lib/app/funnelBeacon.ts');
    assert.ok(/FUNNEL_SEND_ANDROID = true/.test(beacon));
    assert.ok(/from '@\/lib\/app\/funnelBeacon'/.test(onbSrc), '부작용 없는 비콘 모듈을 쓴다');
  });
  // ── ⑧ 네이티브 첫 실행 언어 (11/12) — /en 셸 시작 → 기기 언어 자가 이동 사이 영어 법적 고지·체크 풀림 ──
  t('네이티브에서 URL 언어 ≠ 가야 할 언어인 동안만 법적 고지를 늦춘다 · 웹은 늘 그대로 · 시간 상한이 있다', () => {
    assert.equal(onbLocalePending({ native: true, urlLocale: 'en', desired: 'ko' }), true);
    assert.equal(onbLocalePending({ native: true, urlLocale: 'en', desired: 'ja' }), true);
    assert.equal(onbLocalePending({ native: true, urlLocale: 'ko', desired: 'ko' }), false, '기기 언어 도착 → 바로 고지');
    assert.equal(onbLocalePending({ native: true, urlLocale: 'en', desired: 'en' }), false, '영어 기기는 기다림 0');
    assert.equal(onbLocalePending({ native: false, urlLocale: 'en', desired: 'ko' }), false, '웹 방문자는 그대로');
    assert.equal(onbLocalePending({ native: true, urlLocale: 'en', desired: '' }), false);
    assert.ok(ONB_LOCALE_WAIT_MS >= 3000 && ONB_LOCALE_WAIT_MS <= 10000, `시간 상한 ${ONB_LOCALE_WAIT_MS}`);
    // 소스: 기다리는 동안 글자 없는 로딩만 · 시간 상한 타이머 · 노출 계측은 기다리는 동안 안 센다
    assert.ok(/if \(localePending\) \{\s*return \(\s*<div className=\{styles\.overlay\}/.test(onbSrc), '기다리는 동안 오버레이(앱 화면 가림) 유지');
    assert.ok(/setTimeout\(\(\) => setLocaleWaitOver\(true\), ONB_LOCALE_WAIT_MS\)/.test(onbSrc), '시간 상한 뒤 반드시 고지');
    assert.ok(/if \(!mounted \|\| !visible \|\| isDocumentRoute \|\| localePending\) return;/.test(onbSrc), '기다리는 동안 onb_show 안 셈');
    // layout 의 자가 이동과 같은 판정(resolveAppLocale)을 쓴다
    assert.ok(/desired: resolveAppLocale\(\)/.test(onbSrc));
    assert.ok(/const desired = resolveAppLocale\(\);/.test(read('src/app/[locale]/app-view/layout.tsx')));
  });
  t('동의 체크·단계는 «언어가 바뀌는» 재마운트에만 살아남는다 · 같은 언어 새로고침은 예전처럼 처음부터', () => {
    const mem = new Map<string, string>();
    const ss = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };
    writeOnbDraft(ss, { accepted: false, step: 'legal', loc: 'en' });
    assert.equal(mem.has(ONB_DRAFT_SESSION_KEY), false, '아무것도 안 했으면 적지 않는다');
    writeOnbDraft(ss, { accepted: true, step: 'legal', loc: 'en' });
    assert.deepEqual(readOnbDraftForLocaleSwitch(ss, 'ko'), { accepted: true, step: 'legal', loc: 'en' }, '/en 체크 → /ko 재마운트에 체크 유지');
    assert.equal(readOnbDraftForLocaleSwitch(ss, 'en'), null, '같은 언어(새로고침)는 되살리지 않는다');
    writeOnbDraft(ss, { accepted: true, step: 'value', loc: 'en' });
    assert.deepEqual(readOnbDraftForLocaleSwitch(ss, 'ja'), { accepted: true, step: 'value', loc: 'en' }, '[계속] 뒤 단계도 유지');
    writeOnbDraft(ss, { accepted: true, step: 'legal', loc: 'en' });
    writeOnbDraft(ss, { accepted: false, step: 'legal', loc: 'en' });
    assert.equal(readOnbDraftForLocaleSwitch(ss, 'ko'), null, '체크를 풀면 지운다');
    mem.set(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: false, step: 'value', loc: 'en' }));
    assert.equal(readOnbDraftForLocaleSwitch(ss, 'ko'), null, '동의 없이 다음 단계로 가는 길은 없다');
    mem.set(ONB_DRAFT_SESSION_KEY, JSON.stringify({ accepted: true, step: 'bogus', loc: 'en' }));
    assert.equal(readOnbDraftForLocaleSwitch(ss, 'ko'), null);
    const stock = { ticker: 'MU', date: '2026-12-17' };
    writeOnbDraft(ss, { accepted: true, step: 'notif', loc: 'ko', stock });
    assert.deepEqual(readOnbDraftForLocaleSwitch(ss, 'ja')?.stock, stock);
    writeOnbDraft(ss, { accepted: true, step: 'notif', loc: 'ko', stock: { ...stock, date: '?' } });
    assert.equal(readOnbDraftForLocaleSwitch(ss, 'ja')?.stock, undefined);
    mem.set(ONB_DRAFT_SESSION_KEY, '{not json');
    assert.equal(readOnbDraftForLocaleSwitch(ss, 'ko'), null);
    writeOnbDraft(ss, { accepted: true, step: 'legal', loc: 'en' });
    clearOnbDraft(ss);
    assert.equal(mem.has(ONB_DRAFT_SESSION_KEY), false);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    assert.doesNotThrow(() => writeOnbDraft(broken, { accepted: true, step: 'legal', loc: 'en' }));
    assert.equal(readOnbDraftForLocaleSwitch(broken, 'ko'), null);
    assert.doesNotThrow(() => clearOnbDraft(broken));
    assert.equal(readOnbDraftForLocaleSwitch(null, 'ko'), null);
    // 소스: 마운트 때 되살리고 · 바뀔 때마다 적고 · 마치면 지운다
    assert.ok(/readOnbDraftForLocaleSwitch\(sessionStore\(\), locale\)/.test(onbSrc));
    assert.ok(/writeOnbDraft\(sessionStore\(\), \{ accepted, step, loc: locale, stock:/.test(onbSrc));
    assert.ok(/const markDone = \(\) => \{[\s\S]{0,240}clearOnbDraft\(sessionStore\(\)\);/.test(onbSrc));
  });
  t('법적 고지 머리(키커·제목·부제)는 <header> 가 아니다 — 앱 화면의 header 숨김 규칙에 걸리지 않게', () => {
    assert.ok(/\.is-app-view header:not\(\.app-header\)/.test(read('src/styles/app-view.css')), '숨김 규칙이 여전히 있다(그래서 header 를 쓰면 안 된다)');
    assert.ok(!/<header\s+className/.test(onbSrc), '오버레이에 <header> 요소 없음');
    assert.ok(/<div className=\{`\$\{styles\.hero\}/.test(onbSrc));
  });

  t('scripts/mkt-funnel.js 의 새 목록 = 닫힌 목록(funnel.test.ts 가 전체 대조)', () => {
    const r = require('../scripts/mkt-funnel.js');
    for (const st of r.ONB_STAGES) assert.ok(FUNNEL_STAGES.includes(st), st);
    for (const s of r.ONB_SRCS) assert.ok(FUNNEL_SRCS.includes(s), s);
    assert.deepEqual(r.STAGES, [...FUNNEL_STAGES]);
    assert.deepEqual(r.SRCS, [...FUNNEL_SRCS]);
  });

  // ── 고르기 전 예시(2026-12-22) ──
  t('예시 카드: 이유·가격이 있는 종목 중 가장 크게 움직인 것, 보이던 종목은 이유가 남아 있으면 유지', () => {
    const c = (t: string, changePct: number | null, whyText: string | null, price: number | null = 10) => ({ t, changePct, whyText, price }) as ValueCard;
    const cards = [c('NVDA', -5.3, 'a'), c('AMD', -5.6, 'b'), c('TSLA', -9, null), c('MU', null, 'c'), c('SPY', 8, 'd', null)];
    assert.equal(sampleWhyCard(cards)?.t, 'AMD');
    assert.equal(sampleWhyCard(cards, 'NVDA')?.t, 'NVDA');
    assert.equal(sampleWhyCard(cards, 'TSLA')?.t, 'AMD');
    assert.equal(sampleWhyCard([c('TSLA', -9, null)]), null);
    for (const s of ['onb_smp', 'onb_smptap']) assert.ok(isFunnelSrc(s));
  });

  console.log(`\n✅ firstRunValue: ${n}건 통과`);
})().catch((e) => { console.error(e); process.exit(1); });
