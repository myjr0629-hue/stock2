'use client';

// ============================================================================
// WatchlistHost — 앱 레이아웃에 «하나만» 두는 토스트·시트·페이월 자리
// ----------------------------------------------------------------------------
// .app-viewport 안에 그린다(포털 아님) — --app-bottom-safe·--app-anchor-ad-height 같은
// 레이아웃 변수가 여기서 살아 있다(탭바·광고 위 8px 토스트, 떠 있는 섬 시트).
// 시트 본문은 열릴 때만 불러온다(레이아웃 번들을 가볍게).
// ============================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { paywallMounted } from '@/lib/app/paywallPresence';
import dynamic from 'next/dynamic';
import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { usePathname } from '@/i18n/routing';
import { useBannerSuppression } from '@/hooks/useBannerSuppression';
import { storeProSignal } from '@/lib/app/gatePaywall';
import { proPurchaseState } from '@/lib/app/proPurchaseState';
import { useOneStockSession } from '../useOneStock';
import { useWatchlistUI, wlUI } from '@/lib/app/watchlistUI';
import { alertSheetIdFor, finishAlertPaywall } from '@/lib/app/watchlistAlertFlow';
import { notifyProPurchased, useWatchlistPro } from '@/lib/app/proEntitlement';
import { toWlLocale } from '@/lib/app/watchlistInsights';
import { WATCHLIST_CHIP_TIERING, useWatchlistAlertsEnabled } from '@/lib/app/watchlistFlags';
import { getWatchlistStore } from '@/lib/app/watchlist';
import { ensureAndroidAlertChannels, maybeResyncPriceAlerts, readPriceAlerts, syncPriceAlerts, writePriceAlerts } from '@/lib/app/watchlistAlerts';
import { dropTicker } from '@/lib/app/priceAlerts';
import { trackWatchlist } from '@/lib/app/watchlistAnalytics';
import { noteInAppPath } from '@/lib/app/inAppHistory';
import { startWidgetBridge } from '@/lib/app/widgetBridge';
import { BottomSheet, afterSheetHistory, useBackToClose, useLayer } from './BottomSheet';
import { addStar, undoRemove } from './starActions';
import { wlCopy } from './copy';
import { WlIcon } from './icons';
import { levelOutOfRangeText } from '@/lib/optionLevelGate';
import s from './watchlist.module.css';

const LongPressSheet = dynamic(() => import('./LongPressSheet').then((m) => m.LongPressSheet), { ssr: false });
const ProUpsellSheet = dynamic(() => import('./ProUpsellSheet').then((m) => m.ProUpsellSheet), { ssr: false });
// PRO 알림 설정 = «가격 레벨 알림»(11/12 · PriceAlertSheet). 옛 7개 이벤트 시트(AlertSettingsSheet)는 더 열지 않는다.
const PriceAlertSheet = dynamic(() => import('./PriceAlertSheet').then((m) => m.PriceAlertSheet), { ssr: false });
const ProPaywall = dynamic(() => import('@/components/app/ProPaywall').then((m) => m.ProPaywall), { ssr: false });

export function WatchlistHost() {
  const locale = useLocale();
  const loc = toWlLocale(locale);
  const c = wlCopy(loc);
  const router = useRouter();
  const pathname = usePathname();
  const ui = useWatchlistUI();
  const alertsOn = useWatchlistAlertsEnabled();
  const sheet = ui.sheet;
  const hasDoneButton = sheet?.kind === 'alertSettings' || sheet?.kind === 'averageCalc' || sheet?.kind === 'widgetGuide';
  // ★12/18 결제 시트는 «열기 요청» 순간부터 센다(동적 로딩 중에도) — 안드 신규 관문이 그 위에 겹쳐 열리지 않게.
  const paySheetOpen = sheet?.kind === 'limit' || sheet?.kind === 'alertUpsell' || sheet?.kind === 'proGeneric';
  useLayoutEffect(() => (paySheetOpen ? paywallMounted() : undefined), [paySheetOpen]);
  const toast = ui.toast;
  // 시트 → 시트(길게 누르기 → 한도)·시트 → 페이월로 넘어갈 때 «열린 개수»가 0 을 스치지 않게 잡아 둔다
  //   (한 커밋 안에서 닫힘 정리가 먼저 돌아 배너가 한 번 올라왔다 내려가는 깜빡임을 막는다)
  useBannerSuppression(!!sheet || !!ui.paywall);

  // 시트가 닫힌 뒤(히스토리 한 칸을 걷은 뒤) 이동 — 새 화면이 되돌려지지 않게
  const navigate = useCallback((path: string) => {
    void afterSheetHistory().then(() => {
      // 이미 목록 화면이면 «정리하기»는 이동이 아니라 편집 모드 켜기(검색 팝업도 닫는다)
      if (path.startsWith('watchlist?edit=1') && window.location.pathname.includes('/app-view/watchlist')) {
        window.dispatchEvent(new CustomEvent('sg:watchlist-edit'));
        return;
      }
      router.push(`/${loc}/app-view/${path}`);
    });
  }, [router, loc]);

  // ── 홈 화면 위젯(새 앱 바이너리 · WidgetBridge 플러그인이 있을 때만) — 목록·순서·언어를 위젯에 넘기고, 위젯을 눌러 들어오면 그 종목 화면으로.
  //    웹·옛 앱에서는 아무 일도 없다. 페이지당 한 번만 시작하고, 언어가 바뀌면 위젯 글자도 따라간다(widgetBridge.ts).
  useEffect(() => startWidgetBridge({ navigate: (p) => router.push(p), locale: loc }), [router, loc]);

  // ── 알림(플래그 켜짐)만: 안드로이드 채널 · 앱을 열 때 하루 한 번 서버 사본 다시 보내기 · 토큰 교체 ──
  useEffect(() => {
    if (!alertsOn) return;
    void ensureAndroidAlertChannels(loc);
    const run = () => { void maybeResyncPriceAlerts(loc); };   // 권한은 묻지 않는다 · 실패는 조용히(다음에 다시)
    run();
    // 앱 시작 때 온보딩이 푸시 토큰을 다시 등록한다(비동기) — 토큰이 바뀌었으면 그 뒤에 잡는다
    const late = window.setTimeout(run, 12_000);
    document.addEventListener('app:resume', run);
    return () => { window.clearTimeout(late); document.removeEventListener('app:resume', run); };
  }, [alertsOn, loc]);

  // 내 종목에서 뺀 종목의 알림도 걷는다 — 되돌리기 창(4초)이 지난 뒤에도 빠져 있을 때만
  useEffect(() => {
    if (!alertsOn) return;
    const timers = new Set<number>();
    const onRemoved = (e: Event) => {
      const t = (e as CustomEvent<{ t?: string }>).detail?.t;
      if (!t) return;
      const id = window.setTimeout(() => {
        timers.delete(id);
        if (getWatchlistStore().has(t)) return;
        const p = readPriceAlerts();
        if (!p.tickers[t]) return;
        const next = dropTicker(p, t);
        writePriceAlerts(next);
        void syncPriceAlerts(next, loc, { askPermission: false });
      }, 4600);
      timers.add(id);
    };
    window.addEventListener('sg:watchlist-removed', onRemoved);
    return () => {
      window.removeEventListener('sg:watchlist-removed', onRemoved);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [alertsOn, loc]);

  // 토스트 자동 닫힘
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => wlUI.dismissToast(toast.id), toast.duration);
    return () => window.clearTimeout(id);
  }, [toast]);

  // 앱 안 이동 기록 — «내 종목» 화면의 «뒤로»가 앱 밖으로 나가지 않게(뒤에 앱 화면이 없으면 Dashboard 로)
  useEffect(() => { noteInAppPath(pathname || ''); }, [pathname]);

  // 화면을 옮기면 떠 있던 시트는 닫는다(뒤로가기로 이미 닫힌 경우 포함)
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current !== pathname) {
      const sheet = wlUI.getSnapshot().sheet;
      // 종목 관문에서 문서를 읽는 동안에는 담기·벨 요청과 복귀할 원래 경로를 보관한다.
      const readingDocument = sheet?.oneStockPending && /\/app-view\/(terms|privacy)\/?$/.test(pathname ?? '');
      if (!readingDocument) {
        lastPath.current = pathname;
        if (sheet) wlUI.closeSheet();
      }
      if (wlUI.getSnapshot().paywall) wlUI.closePaywall();
    }
  }, [pathname]);

  // 시트가 열리면 측정
  const trackedSheet = useRef<number | null>(null);
  useEffect(() => {
    if (!sheet || sheet.oneStockPending || trackedSheet.current === sheet.id) return;
    trackedSheet.current = sheet.id;
    if (sheet.kind === 'alertUpsell' || sheet.kind === 'proGeneric') {
      trackWatchlist('wl_upsell_sheet', { src: sheet.src, t: sheet.kind === 'alertUpsell' ? sheet.ticker ?? '' : '' });
    }
  }, [sheet]);

  const close = useCallback(() => wlUI.closeSheet(), []);

  // 한도 시트에서 PRO 가 되면 담으려던 종목을 그대로 담는다 — 시트 하나에 한 번만.
  // 자동 담기는 한도 시트를 다시 열지 않는다(막히면 토스트) — 시트 → PRO → 담기 → 시트 … 로 돌지 않게.
  const limitTicker = sheet?.kind === 'limit' ? sheet.ticker : null;
  const alertTicker = sheet?.kind === 'alertUpsell' ? sheet.ticker ?? null : null;
  const alertLevels = sheet?.kind === 'alertUpsell' ? sheet.levels ?? null : null;
  const alertMeta = sheet?.kind === 'alertUpsell' ? sheet.meta : undefined;
  const alertLevelsOut = sheet?.kind === 'alertUpsell' ? !!sheet.levelsOut : false;
  const alertLevelsDelayAsOf = sheet?.kind === 'alertUpsell' ? sheet.levelsDelayAsOf ?? null : null;
  const becameProFor = useRef<number | null>(null);
  const onBecamePro = useCallback(() => {
    const cur = wlUI.getSnapshot().sheet;
    if (!cur || becameProFor.current === cur.id) return;
    becameProFor.current = cur.id;
    wlUI.closeSheet();
    if (limitTicker) {
      void afterSheetHistory().then(() => addStar(limitTicker, 'restore', null, { sheet: false }));
    } else if (cur.kind === 'alertUpsell' && alertsOn && alertTicker) {
      void afterSheetHistory().then(() => wlUI.openSheet({ kind: 'alertSettings', ticker: alertTicker, levels: alertLevels, levelsOut: alertLevelsOut, levelsDelayAsOf: alertLevelsDelayAsOf, meta: alertMeta }));
    }
  }, [limitTicker, alertsOn, alertTicker, alertLevels, alertLevelsOut, alertLevelsDelayAsOf, alertMeta]);

  const onWatchlistPage = pathname?.includes('/app-view/watchlist');

  return (
    <>
      {toast && (
        <div className={s.toastHost}>
          <div key={toast.id} className={s.toast} role="status" aria-live="polite">
            {toast.kind === 'added' && (
              <>
                <WlIcon name="heart" className={s.toastStarOn} />
                <span className={s.toastMsg}>{c.added}</span>
                {toast.limit > 0 && <span className={s.toastCount}>{toast.count}/{toast.limit}</span>}
                {!onWatchlistPage ? (
                  <>
                    <i className={s.toastDv} aria-hidden="true" />
                    <button type="button" className={s.toastAct} onClick={() => { wlUI.dismissToast(); navigate('watchlist'); }}>{c.view}</button>
                  </>
                ) : <span className={s.toastPad} />}
              </>
            )}
            {toast.kind === 'removed' && (
              <>
                <WlIcon name="heart" className={s.toastStarOff} />
                <span className={s.toastMsg}>{c.removed}{toast.unsaved && <small className={s.toastNote}>{c.removeNotSaved}</small>}</span>
                <i className={s.toastDv} aria-hidden="true" />
                <button type="button" className={s.toastAct} onClick={() => { void undoRemove(toast.undo); }}>{c.undo}</button>
              </>
            )}
            {toast.kind === 'text' && (
              <>
                <WlIcon name={toast.tone === 'warn' ? 'info' : 'bell'} className={s.toastStarOff} />
                <span className={s.toastMsg}>{toast.text[loc]}</span>
                <span className={s.toastPad} />
              </>
            )}
          </div>
        </div>
      )}

      {sheet?.oneStockPending && <PendingOneStockSheet id={sheet.id} onBecamePro={onBecamePro} />}
      {sheet && !sheet.oneStockPending && (
        <BottomSheet
          key={sheet.id}
          open
          onClose={close}
          closeLabel={c.close}
          returnFocusTo={sheet.trigger}
          variant={sheet.kind === 'longpress' || sheet.kind === 'mapInfo' ? 'plain' : hasDoneButton ? 'cy' : 'pro'}
          closeButton={!hasDoneButton && sheet.kind !== 'longpress'}
          bodyClassName={sheet.kind === 'longpress' ? s.sheetBodyTight : undefined}
        >
          {({ titleId }) => {
            switch (sheet.kind) {
              case 'averageCalc':
              case 'widgetGuide':
                return sheet.render(titleId, close);
              case 'longpress':
                return <LongPressSheet loc={loc} ticker={sheet.ticker} meta={sheet.meta} titleId={titleId} onClose={close} onNavigate={navigate} />;
              case 'limit':
                return <ProUpsellSheet mode="limit" loc={loc} ticker={sheet.ticker} alertsOn={alertsOn} titleId={titleId} onClose={close} onNavigate={navigate} onBecamePro={onBecamePro} />;
              case 'alertUpsell':
                return <ProUpsellSheet mode="alerts" loc={loc} ticker={sheet.ticker} levels={sheet.levels} alertsOn={alertsOn} titleId={titleId} onClose={close} onNavigate={navigate} onBecamePro={onBecamePro} />;
              case 'proGeneric':
                // 칩 문맥은 칩 차등이 켜졌을 때만(꺼지면 잠긴 칩 자체가 없다 — 혹시 와도 일반 안내로)
                return <ProUpsellSheet mode={sheet.focus === 'chips' && WATCHLIST_CHIP_TIERING ? 'chips' : alertsOn ? 'alerts' : 'generic'} loc={loc} alertsOn={alertsOn} titleId={titleId} onClose={close} onNavigate={navigate} onBecamePro={onBecamePro} />;
              case 'alertSettings':
                return alertsOn
                  ? <PriceAlertSheet loc={loc} ticker={sheet.ticker} levels={sheet.levels} meta={sheet.meta} titleId={titleId} onClose={close} />
                  : null;
              case 'mapInfo':
                return <MapInfo loc={loc} titleId={titleId} />;
              default:
                return null;
            }
          }}
        </BottomSheet>
      )}

      {ui.paywall && <HostPaywall key={ui.paywall.id} id={ui.paywall.id} loc={loc} lead={ui.paywall.lead} alerts={alertsOn} onBecamePro={onBecamePro} />}
    </>
  );
}

// 구매가 승인됐지만 권한이 늦으면 기존 관문이 먼저 닫힌다. 원래 요청은 권한 확인까지 보관한다.
function PendingOneStockSheet({ id, onBecamePro }: { id: number; onBecamePro: () => void }) {
  const session = useOneStockSession();
  const { isPro } = useWatchlistPro();
  const shared = useSyncExternalStore(storeProSignal.subscribe, storeProSignal.active, () => false);
  const buying = useSyncExternalStore(proPurchaseState.subscribe, proPurchaseState.getSnapshot, () => false);
  useEffect(() => {
    if (wlUI.getSnapshot().sheet?.id !== id) return;
    if (isPro || shared) {
      notifyProPurchased(true);
      onBecamePro();
    } else if (!session?.gated && !buying) {
      wlUI.closeSheet(id);
    }
  }, [id, isPro, shared, session, buying, onBecamePro]);
  return null;
}

/**
 * 기존 ProPaywall 그대로 — 안드로이드 뒤로가기로 닫히게 감싼다(안 감싸면 뒤 화면만 넘어가고 페이월이 남는다).
 * · 맨 위 층: Esc 는 페이월만 닫고, 아래 한도 시트는 inert(초점·Tab 이 시트로 새지 않는다)
 * · 약관·개인정보: 페이월과 아래 시트를 닫고 얹었던 칸을 모두 걷은 «뒤»에 이동 — 돌아올 때 뒤로가기 한 번이면 된다
 */
function HostPaywall({ id, loc, lead, alerts, onBecamePro }: { id: number; loc: 'ko' | 'en' | 'ja'; lead: 'watchlist' | 'alerts' | 'ads'; alerts: boolean; onBecamePro: () => void }) {
  const router = useRouter();
  // ★11/11 알림 벨 경로 — 열릴 때 아래 시트가 그 종목의 알림 안내면, PRO 확인 시 페이월을 닫고 그 종목 설정으로 넘긴다(lib/app/watchlistAlertFlow)
  const [alertSheetId] = useState(() => alertSheetIdFor(lead, wlUI.getSnapshot()));
  const onProConfirmed = useCallback(() => {
    finishAlertPaywall(wlUI.getSnapshot(), id, alertSheetId, { close: wlUI.closePaywall, notifyPro: () => notifyProPurchased(true), becamePro: onBecamePro });
  }, [id, alertSheetId, onBecamePro]);
  // 쿠폰(코드 화면 → 앱 복귀)은 공용 PRO 상태로 온다 — 페이월의 RevenueCat 리스너가 늦어도 같은 길로 마무리
  const sharedPro = useWatchlistPro().isPro;
  useEffect(() => { if (alertSheetId != null && sharedPro) onProConfirmed(); }, [alertSheetId, sharedPro, onProConfirmed]);
  // 닫힌 뒤 초점이 돌아갈 곳(보통 시트의 «PRO 시작하기») — 첫 렌더에서 잡는다. 아래 useLayer 가 시트를 inert 로 만들며
  //   그 안의 초점을 놓기(blur) 전에. 페이월 본문은 동적 로드라 늦게 마운트돼 그땐 이미 body 였다(E6)
  const [returnFocus] = useState<HTMLElement | null>(() => {
    if (typeof document === 'undefined') return null;
    const a = document.activeElement;
    return a instanceof HTMLElement && a !== document.body ? a : null;
  });
  // ★12/18 ProPaywall 동적 로딩 중에도 «열린 결제 화면»으로 센다.
  useLayoutEffect(() => paywallMounted(), []);
  const close = useCallback(() => wlUI.closePaywall(), []);
  useBackToClose(true, close);
  useBannerSuppression(true);   // 전체 화면 페이월 — 배너가 구매 버튼·약관 줄을 덮지 않게
  useLayer(true, close);
  const onNavigate = useCallback((path: string) => {
    wlUI.closePaywall();
    wlUI.closeSheet();
    void afterSheetHistory().then(() => router.push(`/${loc}/app-view/${path}`));
  }, [router, loc]);
  return <ProPaywall locale={loc} lead={lead} alerts={alerts} onClose={close} onNavigate={onNavigate} returnFocus={returnFocus} {...(alertSheetId != null ? { subscriptionOnly: true, onProConfirmed } : {})} />;
}

function MapInfo({ loc, titleId }: { loc: 'ko' | 'en' | 'ja'; titleId: string }) {
  const c = wlCopy(loc);
  return (
    <>
      <h2 className={s.shT} id={titleId} tabIndex={-1}>{c.mapTitle}</h2>
      <ul className={s.infoList}>
        <li>
          <span className={s.infoKey} aria-hidden="true"><i className={s.gCap} /></span>
          <span><b>{c.mapWalls}</b> — {c.mapWallsSub}</span>
        </li>
        <li>
          <span className={s.infoKey} aria-hidden="true"><i className={s.gMp} /></span>
          <span><b>{c.mapMp}</b> — {c.mapMpSub}</span>
        </li>
        <li>
          <span className={s.infoKey} aria-hidden="true"><i className={s.gPx} /></span>
          <span><b>{c.mapPx}</b> — {c.mapPxSub}</span>
        </li>
        {/* 감마 플립은 지도엔 없고 칩(«감마 플립 230 위»)에 나온다 — 뜻만 한 줄 */}
        <li>
          <span className={s.infoKey} aria-hidden="true"><WlIcon name="gamma" className={`${s.ci} ${s.cGam}`} /></span>
          <span><b>{c.mapGf}</b> — {c.mapGfSub}</span>
        </li>
        <li>
          <span className={s.infoKey} aria-hidden="true"><WlIcon name="clock" size={14} /></span>
          <span><b>{c.mapWait}</b> — {c.mapWaitSub}</span>
        </li>
        {/* 지도 자리의 두 번째 말 — «범위 밖»(공용 글자 · 시계 없음: 오지 않을 갱신을 약속하지 않는다) */}
        <li>
          <span className={s.infoKey} aria-hidden="true"><i className={s.gNa} /></span>
          <span><b>{levelOutOfRangeText(loc)}</b> — {c.mapOutSub}</span>
        </li>
        {/* 고래 칩의 뜻 — 칩 문장(«고래 신규 풋 +2,100 · 9/25»)이 무엇을 셌는지 */}
        <li>
          <span className={s.infoKey} aria-hidden="true"><WlIcon name="bolt" className={`${s.ci} ${s.cFlow}`} /></span>
          <span><b>{c.mapWhale}</b> — {c.mapWhaleSub}</span>
        </li>
      </ul>
    </>
  );
}
