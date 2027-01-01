import type { MetadataRoute } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { FLOW_TICKERS } from '@/lib/seo/flowTickers';
import { isFlowTicker } from './flowTicker';
import { hasIndexablePicks, buildView } from '@/lib/todayPicks/view';
import { readPicks } from '@/services/todayPicksService';
import { CONCEPT_SLUGS } from '@/lib/seo/concepts';
import { hubIndexable, indexableTickers, isDatePage } from '@/lib/seo/earningsPage';
import { SPLIT_TICKERS, splitPath } from '@/lib/seo/splitHistory';
import { splitHubPath } from '@/lib/seo/splitHub';
import { buildScorecardPage } from '@/lib/seo/earningsScorecardPage';

// Programmatic sitemap. Starts with a curated set of high-search tickers for the
// /flow/[ticker] pages (expand later toward the full universe). Without this, Google
// had no way to discover these pages. `new Date()` is fine here (server route, not a
// workflow script). x-default + per-locale URLs help Google pick the right language.
const LOCALES = ['en', 'ko', 'ja'] as const;
// 랭킹 상세 11종 — 각각 노리는 검색어가 다르다(맥스페인 이격 / 감마플립 /
// 내부자 매수는 서로 다른 사람이 찾는다). 등록부에서 직접 읽어 «표류»를 막는다.
import { RANKINGS as RANKING_SPECS } from '@/lib/rankings/registry';
const RANKING_IDS = RANKING_SPECS.map((r) => r.id);

// ⛔ 2026-08-20: '/wim' 이 빠져 있었다. 라이브 200 인데 sitemap 에 없어 3개 로케일 전부
//    검색엔진에 «존재하지 않는» 페이지였다. /app·/app-uc·/app-wim 은 404(리다이렉트 전용)라 넣지 않는다.
// '/tickers' = 595 티커 페이지의 허브. 이게 없으면 티커 페이지는 «고아»다.
const STATIC_PATHS = ['', '/undercurrent', '/wim', '/how-it-works', '/pricing', '/tickers', '/learn'];
// 개념 설명 6종 — 정보성 질의(dark pool, max pain …)를 겨냥하고,
// 동시에 595 티커 페이지가 링크하는 «개념 허브» 로 링크 그래프를 한 층 더 만든다.
const LEARN_PATHS = CONCEPT_SLUGS.map((c) => `/learn/${c}`);

// 티커 목록은 단일 진실원천에서 가져온다 (허브 페이지·상호링크와 공유)


/**
 * ⚠️ lastmod 를 «요청 시각»으로 주면 안 된다.
 *
 *   예전에는 모든 URL 이 `lastModified: now` 였다. 그러면 구글이 매번
 *   「전부 방금 바뀌었다」는 신호를 받는데, 그건 사실이 아니므로 구글은
 *   **lastmod 를 통째로 무시한다**(공식 문서: 신뢰할 수 없으면 쓰지 않는다).
 *   즉 재크롤 신호가 있으나 마나였다.
 *
 *   지금은 «실제로 그 페이지 내용이 바뀐 날»을 준다:
 *     · 티커 페이지 → 시장 데이터 기준일(전 거래일)
 *     · 정적/개념   → 실제로 고친 날(상수. 고칠 때 같이 올린다)
 */
const STATIC_LASTMOD = new Date('2026-08-31T00:00:00Z');  // 다크풀 복원으로 전 페이지 내용 변경

// 연말·연초 자료 화면 — 내용을 실제로 고친 날(고칠 때 같이 올린다). 날짜가 없으면 구글이 확정 자료로 바뀐 것을 알 수 없다(1/1).
const DATA_LASTMOD: Record<string, string> = {
  '/dogs-of-the-dow-2027': '2027-01-01', '/best-stocks-2026': '2027-01-01', '/sp500-stocks-2026': '2027-01-01',
  '/my-2026': '2027-01-01', '/korean-investors-2026': '2027-01-01', '/stock-splits-2027': '2027-01-01',
  '/sp500-forecast-2027': '2027-01-01', '/sp500-dividend-stocks': '2027-01-01', '/nasdaq-100-changes': '2027-01-01',
};

/**
 * 언어 대체 URL(hreflang) — 페이지 메타의 alternates.languages 와 같은 모양(세 언어 + x-default=en).
 *   ★2026-10-25 T28: flow·실적 주간은 페이지 메타에만 있었다(감사 seo-gift-loop-audit-1025 P1) — 제출 URL 과 페이지 메타를 맞춘다.
 */
function langAlternates(base: string, path: string): { languages: Record<string, string> } {
  return { languages: { ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}${path}`])), 'x-default': `${base}/en${path}` } };
}

/** 마지막 미국 거래일(주말 보정). 데이터는 T+1 이므로 «전 거래일»이 기준이다. */
function lastSessionDate(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  // 미 동부 기준 자정 이후에도 당일 마감 데이터는 아직 없다 → 하루 뒤로
  d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

/** Both sitemap routes read the same stored picks and apply the page's index gate.
 * No generation or vendor requests. Dynamic routes avoid freezing today's state at build time.
 */
export async function buildSitemap(locales: readonly (typeof LOCALES[number])[] = LOCALES): Promise<MetadataRoute.Sitemap> {
  const base = publicBase();
  const session = lastSessionDate();
  const entries: MetadataRoute.Sitemap = [];
  const picks = await readPicks().catch(() => ({ doc: null, off: false }));
  // 종목별 실적 페이지 — 페이지 메타의 index 판정과 같은 목록만 싣는다. 읽기 실패 = 0개(noindex 주소를 내지 않는다).
  const now = Date.now();
  const { earningsTickers, hasHub, hasScorecard } = await import('@/services/earningsPageService')
    .then((m) => m.readEarningsPageSnapshot(now))
    .then((snap) => {
      const earningsTickers = indexableTickers(snap, now);
      const hubTickers = earningsTickers.filter(t => !isDatePage(t));
      const hasHub = hubIndexable(snap, now);
      const hasScorecard = hasHub && buildScorecardPage(snap, now, hubTickers).indexable;
      return { earningsTickers, hasHub, hasScorecard };
    })
    .catch(() => ({ earningsTickers: [], hasHub: false, hasScorecard: false }));

  const why: { path: string; at: number }[] = await import('@/services/whyPageService').then(m => m.whySitemapEntries()).catch(() => []);

  const market = await import('@/services/whyMarketService').then(m => m.readWhyMarket(now)).catch(() => null);
  if (market?.modified) why.push({ path: '/why/market', at: market.modified });

  for (const loc of locales) {
    entries.push({ url: `${base}/${loc}/why/business`, lastModified: new Date('2026-12-26'), changeFrequency: 'monthly',
      priority: 0.6, alternates: langAlternates(base, '/why/business') });
    for (const { path, at } of why) {
      entries.push({ url: `${base}/${loc}${path}`, lastModified: new Date(at), changeFrequency: 'hourly',
        priority: 0.7, alternates: langAlternates(base, path) });
    }
    for (const p of STATIC_PATHS) {
      entries.push({
        url: `${base}/${loc}${p}`,
        lastModified: p === '' ? session : STATIC_LASTMOD,
        changeFrequency: p === '' ? 'daily' : 'weekly',
        priority: p === '' ? 0.9 : 0.6,
        ...(p === '' || p === '/tickers' ? { alternates: langAlternates(base, p) } : {}),
      });
    }
    // /rankings — 랭킹 11종 허브. 매일 값이 바뀌고, 여기서 티커 페이지로
    // 내부 링크가 나간다(3,585개의 발견을 돕는다).
    entries.push({
      url: `${base}/${loc}/rankings`,
      lastModified: session,
      changeFrequency: 'daily',
      priority: 0.9,
    });
    for (const rid of RANKING_IDS) {
      entries.push({
        url: `${base}/${loc}/rankings/${rid}`,
        lastModified: session,
        changeFrequency: 'daily',
        priority: 0.8,
      });
    }
    // 다크풀 순위표는 «매 거래일 값이 바뀌는 허브»다. 정적 상수 날짜를 주면
    // 구글에 「안 바뀐다」고 거짓말하는 셈이 된다 — 실제 거래일을 준다.
    for (const hub of ['/dark-pool', '/options-flow', '/earnings-week', ...(hasIndexablePicks(buildView(picks.doc, loc, picks.off)) ? ['/today'] : [])]) {
      entries.push({
        url: `${base}/${loc}${hub}`,
        lastModified: session,
        changeFrequency: 'daily',
        priority: 0.9,
        ...(hub === '/earnings-week' ? { alternates: langAlternates(base, hub) } : {}),
      });
    }
    for (const p of LEARN_PATHS) {
      entries.push({ url: `${base}/${loc}${p}`, lastModified: p === '/learn/market-selloff' ? new Date('2026-11-06T00:00:00Z') : STATIC_LASTMOD, changeFrequency: 'monthly', priority: 0.5 });
    }
    // 휴장일·오늘 장 시간 — 답이 거래일마다 바뀐다
    entries.push({ url: `${base}/${loc}/market-hours`, lastModified: session, changeFrequency: 'daily', priority: 0.8, alternates: langAlternates(base, '/market-hours') });
    entries.push({ url: `${base}/${loc}/santa-rally`, lastModified: session, changeFrequency: 'daily', priority: 0.8, alternates: langAlternates(base, '/santa-rally') });
    entries.push({ url: `${base}/${loc}/january-effect`, lastModified: session, changeFrequency: 'daily', priority: 0.8, alternates: langAlternates(base, '/january-effect') });
    entries.push({ url: `${base}/${loc}/ces-2027-stocks`, lastModified: session, changeFrequency: 'daily', priority: 0.8, alternates: langAlternates(base, '/ces-2027-stocks') });
    entries.push({ url: `${base}/${loc}/nasdaq-100-changes`, changeFrequency: 'weekly', priority: 0.8, alternates: langAlternates(base, '/nasdaq-100-changes') });
    entries.push({ url: `${base}/${loc}/anthropic-lockup`, changeFrequency: 'weekly', priority: 0.8, alternates: langAlternates(base, '/anthropic-lockup') });
    entries.push({ url: `${base}/${loc}/spacex-lockup`, changeFrequency: 'weekly', priority: 0.8, alternates: langAlternates(base, '/spacex-lockup') });
    entries.push({ url: `${base}/${loc}/openai-ipo`, changeFrequency: 'weekly', priority: 0.8, alternates: langAlternates(base, '/openai-ipo') });
    entries.push({ url: `${base}/${loc}/sp500-dividend-stocks`, changeFrequency: 'weekly', priority: 0.8, alternates: langAlternates(base, '/sp500-dividend-stocks') });
    // 영수증 허브. 변경 시각을 알 수 없어 lastModified는 주장하지 않는다.
    entries.push({
      url: `${base}/${loc}/receipts/earnings`, changeFrequency: 'weekly', priority: 0.7,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/receipts/earnings`])),
        'x-default': `${base}/en/receipts/earnings`,
      } },
    });
    // 무료 해석 진단. 영수증과 같은 언어 대체 링크를 제공한다.
    entries.push({
      url: `${base}/${loc}/tools/read-check`, changeFrequency: 'weekly', priority: 0.7,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/tools/read-check`])),
        'x-default': `${base}/en/tools/read-check`,
      } },
    });
    // 시장 히트맵(12/26)
    entries.push({
      url: `${base}/${loc}/heatmap`, changeFrequency: 'daily', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/heatmap`])),
        'x-default': `${base}/en/heatmap`,
      } },
    });
    // 실적 뒤 변동폭 순위(12/27)
    entries.push({
      url: `${base}/${loc}/earnings-moves`, changeFrequency: 'weekly', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/earnings-moves`])),
        'x-default': `${base}/en/earnings-moves`,
      } },
    });
    // 올해 상승률 순위(12/27)
    entries.push({
      url: `${base}/${loc}/best-stocks-2026`, changeFrequency: 'weekly', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/best-stocks-2026`])),
        'x-default': `${base}/en/best-stocks-2026`,
      } },
    });
    // 올해 S&P 500 순위(12/27)
    entries.push({
      url: `${base}/${loc}/sp500-stocks-2026`, changeFrequency: 'weekly', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/sp500-stocks-2026`])),
        'x-default': `${base}/en/sp500-stocks-2026`,
      } },
    });
    entries.push({
      url: `${base}/${loc}/stock-price-on-date`, changeFrequency: 'weekly', priority: 0.8,
      alternates: langAlternates(base, '/stock-price-on-date'),
    });
    // 액면분할 기록 모음 + 종목별(12/27)
    entries.push({
      url: `${base}${splitHubPath(loc)}`, changeFrequency: 'weekly', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}${splitHubPath(l)}`])),
        'x-default': `${base}${splitHubPath('en')}`,
      } },
    });
    for (const t of SPLIT_TICKERS) entries.push({
      url: `${base}${splitPath(loc, t)}`, changeFrequency: 'weekly', priority: 0.7,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}${splitPath(l, t)}`])),
        'x-default': `${base}${splitPath('en', t)}`,
      } },
    });
    // S&P 500 2027년 전망(12/27)
    entries.push({
      url: `${base}/${loc}/sp500-forecast-2027`, changeFrequency: 'daily', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/sp500-forecast-2027`])),
        'x-default': `${base}/en/sp500-forecast-2027`,
      } },
    });
    // 미국 주식 액면분할 2027(12/27)
    entries.push({
      url: `${base}/${loc}/stock-splits-2027`, changeFrequency: 'daily', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/stock-splits-2027`])),
        'x-default': `${base}/en/stock-splits-2027`,
      } },
    });
    // 다우의 개 2027(12/27)
    entries.push({
      url: `${base}/${loc}/dogs-of-the-dow-2027`, changeFrequency: 'daily', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/dogs-of-the-dow-2027`])),
        'x-default': `${base}/en/dogs-of-the-dow-2027`,
      } },
    });
    // 서학개미 보유 순위와 2026년 성적(12/27)
    entries.push({
      url: `${base}/${loc}/korean-investors-2026`, changeFrequency: 'weekly', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/korean-investors-2026`])),
        'x-default': `${base}/en/korean-investors-2026`,
      } },
    });
    // 내 종목 2026 성적표(12/27)
    entries.push({
      url: `${base}/${loc}/my-2026`, changeFrequency: 'weekly', priority: 0.8,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/my-2026`])),
        'x-default': `${base}/en/my-2026`,
      } },
    });
    // 미국 주식 평단가 계산기(12/28)
    entries.push({
      url: `${base}/${loc}/tools/average-price`, changeFrequency: 'monthly', priority: 0.7,
      alternates: langAlternates(base, '/tools/average-price'),
    });
    entries.push({
      url: `${base}/${loc}/tools/stock-profit`, changeFrequency: 'monthly', priority: 0.7,
      alternates: langAlternates(base, '/tools/stock-profit'),
    });
    entries.push({
      url: `${base}/${loc}/tools/wash-sale`, changeFrequency: 'monthly', priority: 0.7,
      alternates: langAlternates(base, '/tools/wash-sale'),
    });
    if (loc === 'en') {
      const url = `${base}/en/tools/superficial-loss`;
      entries.push({ url, changeFrequency: 'monthly', priority: 0.7, alternates: { languages: { en: url, 'x-default': url } } });
    }
    // 예상 변동폭 계산기(12/26)
    entries.push({
      url: `${base}/${loc}/tools/expected-move`, changeFrequency: 'monthly', priority: 0.7,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/tools/expected-move`])),
        'x-default': `${base}/en/tools/expected-move`,
      } },
    });
    // 실적 옵션 시나리오. 2142/read-check와 같은 canonical·hreflang 등록 방식.
    entries.push({
      url: `${base}/${loc}/tools/earnings-scenario`, changeFrequency: 'weekly', priority: 0.7,
      alternates: { languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}/tools/earnings-scenario`])),
        'x-default': `${base}/en/tools/earnings-scenario`,
      } },
    });
    // 종목별 실적 채점표 허브 + 종목 페이지(/earnings/[symbol]) — 저장본 기준 매 거래일 바뀐다
    //   허브는 기존 채점표 색인 종목이 하나라도 있을 때만(허브 메타의 noindex 판정과 같다)
    if (hasHub) entries.push({
      url: `${base}/${loc}/earnings`, lastModified: session, changeFrequency: 'daily', priority: 0.8,
      alternates: langAlternates(base, '/earnings'),
    });
    if (hasScorecard) entries.push({
      url: `${base}/${loc}/earnings/scorecard`, changeFrequency: 'weekly', priority: 0.7,
      alternates: langAlternates(base, '/earnings/scorecard'),
    });
    for (const t of earningsTickers) {
      entries.push({
        url: `${base}/${loc}/earnings/${t}`, lastModified: session, changeFrequency: 'daily', priority: 0.7,
        alternates: langAlternates(base, `/earnings/${t}`),
      });
    }
    for (const t of FLOW_TICKERS) {
      // Invalid symbols must never become submitted 404s; regression tests inspect the full list.
      if (!isFlowTicker(t)) continue;
      entries.push({
        url: `${base}/${loc}/flow/${t}`,
        // 티커 페이지는 매 거래일 «실제로» 값이 바뀐다 — 그 날짜를 준다
        lastModified: session,
        changeFrequency: 'daily',
        priority: 0.7,
        alternates: langAlternates(base, `/flow/${t}`),
      });
    }
  }

  for (const e of entries) {
    const at = e.lastModified ? undefined : DATA_LASTMOD[e.url.slice(base.length + 3)];
    if (at) e.lastModified = new Date(at);
  }

  return entries;
}
