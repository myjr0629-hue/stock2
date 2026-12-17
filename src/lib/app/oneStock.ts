import { stockReleasePending, type StockRelease } from './watchlistInsights';
import { normalizeTicker } from './watchlist';
import { hardGateDue, type HardGateRun } from './hardGateDelay';

export const ONE_STOCK_KEY = 'signumhq.app.oneStock.v1';
export const ONE_STOCK_PICKS_KEY = 'signumhq.app.oneStock.picks.v1';

export function oneStockRun(run: HardGateRun | null, config: { on: boolean; oneStock: boolean; delay: number } | null, platform: string) {
  return !!(run?.count === 1 && config?.on && config.oneStock && hardGateDue(run, config.delay) === 'pass'
    && (platform === 'ios' || platform === 'android'));
}

export type StockCard = StockRelease & { ticker: string; pct: number };
export function validStockCard(card: StockCard | undefined | null, now = Date.now()): card is StockCard {
  return !!card && !!card.ticker && normalizeTicker(card.ticker) === card.ticker &&
    /^\d{4}-\d{2}-\d{2}$/.test(card.date) && stockReleasePending(card, now) && Number.isFinite(card.pct) && card.pct > 0;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Event = 'onestock_card_shown' | 'onestock_open';
type Source = 'card' | 'self';
export type AskMoment = 'a' | 'b' | 'c';
export type AskAction = 'show' | 'cta' | 'buy' | 'close' | 'ad' | 'code' | 'restore' | 'terms' | 'privacy' | 'monthly' | 'annual' | 'lifetime';
type AskCOpportunity = { destination?: string | null };
type Progress = { s1?: boolean; day0?: boolean; navigating?: boolean; detailTicker?: string; detailAt?: number; askC?: AskCOpportunity; ask?: AskMoment; askedA?: boolean; askedC?: boolean; events?: Set<string>; gated?: boolean; stockGate?: boolean; shown?: boolean; gateCounted?: boolean };
const progressByRun = new WeakMap<HardGateRun, Progress>();
export function oneStockProgress(run: HardGateRun) {
  const progress = progressByRun.get(run) ?? {};
  progressByRun.set(run, progress);
  return progress;
}

// 한 WebView 실행의 소유자. 최초 표식은 다시 읽어 일치해야 효력이 생긴다.
export function createOneStockSession(store: Store, allowed: () => boolean, changed: () => void,
  record: (event: Event, src: Source) => void, progress: Progress = {}, askEnabled = false, askCEnabled = askEnabled) {
  let ticker: string | null = null;
  let failed = false;
  let cardTarget: string | null = null;
  const raw = store.getItem(ONE_STOCK_KEY);
  if (raw !== null) {
    const saved = JSON.parse(raw);
    if (!saved?.ticker || normalizeTicker(saved.ticker) !== saved.ticker || !Number.isSafeInteger(saved.at) || saved.at <= 0) throw Error('invalid marker');
    ticker = saved.ticker;
  } else {
    const probe = ONE_STOCK_KEY + '.check';
    store.setItem(probe, '1');
    if (store.getItem(probe) !== '1') throw Error('storage unavailable');
    store.removeItem(probe);
  }
  function isOtherStock(raw?: string | null) {
    const other = normalizeTicker(raw);
    return !!other && !!ticker && other !== ticker;
  }
  function lock(raw: string) {
    if (!isOtherStock(raw) || failed || !allowed()) return false;
    if (!progress.gated) {
      progress.ask = undefined;
      progress.gated = true;
      progress.stockGate = true;
      changed();
    }
    return true;
  }
  return {
    get ticker() { return ticker; },
    get gated() { return !!progress.gated; },
    get failed() { return failed; },
    get available() { return !failed && !progress.gated && allowed(); },
    lock,
    askEnabled,
    get askC(): AskCOpportunity | null {
      if (progress.s1 || progress.day0 || !askCEnabled || failed || progress.askedA || progress.askedC || progress.ask || progress.gated) return null;
      return progress.askC ??= {};
    },
    get askedC() { return !!progress.askedC; },
    get openingCard() { return cardTarget !== null; },
    get ask() { return progress.ask; },
    requestAsk(moment: AskMoment, lockedTicker?: string | null) {
      // 첫 회차 자동 제안(A·C)은 S1 또는 day0이 맡는다. 잠긴 기능·다른 종목의 접근 제한(B)은 유지한다.
      if ((progress.s1 || progress.day0) && moment !== 'b') return false;
      if (!(moment === 'c' ? this.askC : askEnabled) || failed || !allowed() || document.visibilityState !== 'visible') return false;
      if (progress.ask === moment || progress.ask === 'b') return true;
      if (progress.gated) return false;
      if (moment === 'a' && (!ticker || progress.askedA)) return false;
      progress.ask = moment;
      if (moment === 'a') progress.askedA = true;
      else if (moment === 'c') progress.askedC = true;
      else {
        progress.gated = true;
        progress.stockGate = isOtherStock(lockedTicker);
      }
      changed();
      return true;
    },
    dismissAsk() {
      if (progress.ask !== 'a' && progress.ask !== 'c') return;
      progress.ask = undefined;
      changed();
    },
    claimAskEvent(moment: AskMoment, action: AskAction) {
      const src = `os_ask_${moment}_${action}` as const;
      const events = progress.events ??= new Set();
      if (events.has(src)) return null;
      events.add(src);
      return src;
    },
    showCard() {
      if (progress.shown || ticker || !this.available) return;
      progress.shown = true;
      record('onestock_card_shown', 'card');
    },
    claimGateView() {
      if (!progress.stockGate || progress.gateCounted) return false;
      progress.gateCounted = true;
      return true;
    },
    // origin/main 그대로 — 매번 대상만 갱신(이동 취소 뒤 같은 카드 재탭이 막히지 않게, 관문 검토 2차 12/9).
    // 자동 열기 직후 같은 카드의 중복 이동은 OneStockCard 의 짧은 시간 중복 무시로 막는다.
    fromCard(target: string) {
      // 화면 재연결로 cardTarget이 먼저 지워져도 이동 중인 카드 위에 day0을 열지 않는다.
      progress.navigating = true;
      cardTarget = target;
      return true;
    },
    takeCardTarget(target?: string) {
      const matches = cardTarget !== null && target === cardTarget;
      cardTarget = null;
      return matches;
    },
    // 저장소에서 복원한 ticker만으로는 이번 회차의 실제 상세 열람을 알 수 없다.
    noteDetail(target: string) {
      if (ticker !== target || progress.detailTicker === target) return;
      progress.detailTicker = target;
      progress.detailAt = performance.now();
      if (progress.day0) changed();
    },
    open(raw: string, source: Source = 'self') {
      const target = normalizeTicker(raw);
      if (!target || !this.available || progress.ask === 'c') return;
      if (ticker) { lock(target); return; }
      try {
        const mark = JSON.stringify({ ticker: target, at: Date.now() });
        if (store.getItem(ONE_STOCK_KEY) !== null) throw Error('marker changed');
        store.setItem(ONE_STOCK_KEY, mark);
        if (store.getItem(ONE_STOCK_KEY) !== mark) throw Error('marker unavailable');
      } catch { failed = true; changed(); return; }
      ticker = target;
      record('onestock_open', source);
      changed();
    },
  };
}

export type OneStockSession = ReturnType<typeof createOneStockSession>;
const listeners = new Set<() => void>();
let current: OneStockSession | null = null;
let version = 0;
export function notifyOneStock() { version++; listeners.forEach(listen => listen()); }
export function publishOneStock(session: OneStockSession | null) {
  if (current === session) return;
  current = session;
  notifyOneStock();
}
export const oneStockVersion = () => version;
export const currentOneStock = () => current;
export const onOneStockChange = (listen: () => void) => { listeners.add(listen); return () => { listeners.delete(listen); }; };
export const gateOtherStock = (ticker?: string | null) => !!ticker && !!current?.lock(ticker);

// 잠금 탭은 B를 우선하고, 기존에 종목 제한이 있던 진입점만 두 번째 종목을 검사한다.
export const gateLockedFeature = (ticker?: string | null) => current?.requestAsk('b', ticker) === true || gateOtherStock(ticker);

export function oneStockCopy(locale: string) {
  return locale === 'ko' ? { title: '무료 PRO 분석 1회', earnings: '실적일', move: '옵션 예상 변동폭', open: '무료로 열기', sub: 'AI 해석·퀀트 시그널·기관 보유까지 PRO 전체를 이 종목에서 무료로 봅니다.',
    gate: (t: string, trial: boolean) => `방금 본 ${t} 분석을 모든 종목에 — ${trial ? '무료 체험' : 'PRO'}` }
    : locale === 'ja' ? { title: '1銘柄のPRO分析を無料で', earnings: '決算日', move: 'オプション予想変動幅', open: '無料で見る', sub: 'AI解説・クオンツシグナル・機関保有まで、この銘柄でPROのすべてを無料で見られます。',
      gate: (t: string, trial: boolean) => `${t}で見た分析をすべての銘柄で — ${trial ? '無料体験' : 'PRO'}` }
    : { title: 'One free PRO analysis', earnings: 'Earnings', move: 'Options-implied move', open: 'Open for free', sub: 'See the full PRO view for this stock free: AI read, quant signals and institutional holdings.',
      gate: (t: string, trial: boolean) => `Get the analysis you saw for ${t} on every stock — ${trial ? 'start your free trial' : 'PRO'}` };
}
