// ============================================================================
// /[locale]/learn/[concept] — 개념 설명 페이지 (공개, 색인 대상)
// ----------------------------------------------------------------------------
// 왜 (2026-08-22 Bing Keyword Research 실측):
//   `dark pool` 3개월 527노출. 상위 10위가 Investopedia·Wikipedia·FINRA 같은
//   «설명 콘텐츠» + Unusual Whales·Cheddar Flow 같은 경쟁 도구였는데,
//   우리는 이 층에 페이지가 하나도 없었다.
//
// 두 가지 일을 한다:
//   ① 정보성 질의(dark pool, max pain, gamma exposure …)에서 자리를 잡는다
//   ② 595개 티커 페이지가 여기로 링크하는 «개념 허브» — 링크 그래프를 한 층 더 만든다
//
// 정적(SSG). 데이터 호출이 없어 항상 200이고 항상 빠르다.
// ============================================================================
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { publicBase } from '@/lib/net/publicBase';
import { CONCEPTS, CONCEPT_SLUGS, type ConceptSlug } from '@/lib/seo/concepts';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { MAX_PAIN_TICKERS } from '@/lib/seo/maxPainTickers';
import { bankMoveLegend, bankMoves, bankRows } from '@/lib/seo/bankEarnings';
import { bigTechDesc, bigTechLead, bigTechRows, bigTechText } from '@/lib/seo/bigTechEarnings';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';
import { EM_COPY } from '@/lib/seo/expectedMoveTool';
import { macroBlocks, opexRows } from '@/lib/seo/macroDates2027';
import { etClock } from '@/lib/marketSession';

export const revalidate = 86400;

const LOCALES = ['en', 'ko', 'ja'] as const;
type Loc = (typeof LOCALES)[number];
const loc = (l: string): Loc => (LOCALES as readonly string[]).includes(l) ? (l as Loc) : 'en';
const isSlug = (s: string): s is ConceptSlug => (CONCEPT_SLUGS as readonly string[]).includes(s);

const UI: Record<Loc, { back: string; more: string; tickers: string; disc: string; leaders: string; flowLeaders: string; appCta: string; appNote: string }> = {
  en: {
    back: 'All concepts',
    more: 'Related',
    tickers: 'See this on a live ticker',
    appCta: 'Free app — our AI reads the whole chain',
    appNote: 'iOS and Android. The same numbers explained here, live.',
    leaders: 'Today’s off-exchange leaders — the whole market, ranked',
    flowLeaders: 'Today’s biggest new options positions — the whole market, ranked',
    disc: 'Information and education only. Not investment advice and not a recommendation to buy or sell any security.',
  },
  ko: {
    back: '전체 개념',
    more: '관련 개념',
    tickers: '실제 종목에서 보기',
    appCta: '무료 앱 — AI가 체인 전체를 읽습니다',
    appNote: 'iOS·안드로이드. 여기서 설명한 수치를 실시간으로.',
    leaders: '오늘의 장외 상위 종목 — 시장 전체 순위',
    flowLeaders: '오늘 새로 열린 옵션 포지션 상위 — 시장 전체 순위',
    disc: '정보 제공·교육 목적입니다. 투자 자문이나 매수·매도 추천이 아닙니다.',
  },
  ja: {
    back: 'すべての概念',
    more: '関連する概念',
    tickers: '実際の銘柄で見る',
    appCta: '無料アプリ — AIがチェーン全体を読みます',
    appNote: 'iOS・Android。ここで説明した数値をリアルタイムで。',
    leaders: '今日の場外上位銘柄 — 市場全体のランキング',
    flowLeaders: '今日の新規オプション建玉の上位 — 市場全体のランキング',
    disc: '情報提供・教育目的です。投資助言や売買推奨ではありません。',
  },
};

// 2026-12-26 검색어가 «{종목} max pain» 꼴로 온다 — 개념을 읽은 사람이 바로 그 종목 값으로 가게 한다(전부 현재 맥스페인이 있는 종목, 12/26 확인)
const MAX_PAIN_LIST: Record<Loc, { h: string; word: string }> = {
  en: { h: 'Max pain by ticker', word: 'max pain' },
  ko: { h: '종목별 맥스페인', word: '맥스페인' },
  ja: { h: '銘柄別マックスペイン', word: 'マックスペイン' },
};

const EARN_PAGES = new Set<string>(['google-sheets-earnings-date', 'bank-earnings-dates', 'fomc-cpi-jobs-dates-2027', 'big-tech-earnings-dates']);
/** 날짜가 저장된 일정에서 나오는 화면 — 첫 문단·설명문도 표와 같은 자료로 만든다 */
const bigTech = async (concept: ConceptSlug, l: Loc) => {
  if (concept !== 'big-tech-earnings-dates') return null;
  const nowMs = Date.now();
  const rows = bigTechRows(l, await readEarningsPageSnapshot(nowMs), nowMs);
  return { rows, lead: bigTechLead(l, rows, nowMs), desc: bigTechDesc(l, rows, nowMs) };
};
const SHEETS_CTA: Record<Loc, { cta: string; note: string }> = {
  en: { cta: 'See why your own stocks moved', note: 'SIGNUM HQ for iPhone and Android · Free to start' },
  ko: { cta: '내 종목이 움직인 이유 보기', note: 'SIGNUM HQ 앱 · 아이폰·안드로이드 · 무료로 시작' },
  ja: { cta: '自分の銘柄が動いた理由を見る', note: 'SIGNUM HQアプリ · iPhone・Android · 無料で始める' },
};

export async function generateStaticParams() {
  return LOCALES.flatMap((l) => CONCEPT_SLUGS.map((c) => ({ locale: l, concept: c })));
}

export async function generateMetadata(
  { params }: { params: Promise<{ locale: string; concept: string }> },
): Promise<Metadata> {
  const { locale, concept } = await params;
  if (!isSlug(concept)) return {};
  const lc = loc(locale);
  const c = CONCEPTS[lc][concept];
  const desc = (await bigTech(concept, lc))?.desc ?? c.desc;
  const base = publicBase();
  return {
    title: `${c.title} | SIGNUM HQ`,
    description: desc,
    // 이 층은 Undercurrent 콘텐츠다 — 루트 layout 의 SIGNUM 기본값을 덮는다.
    alternates: {
      canonical: `${base}/${lc}/learn/${concept}`,
      languages: {
        ...Object.fromEntries(LOCALES.map((x) => [x, `${base}/${x}/learn/${concept}`])),
        'x-default': `${base}/en/learn/${concept}`,
      },
    },
    openGraph: { title: c.title, description: desc, url: `${base}/${lc}/learn/${concept}`, type: 'article', images: [`${base}/og-brand.png`] },
    twitter: { card: 'summary_large_image', title: c.title, description: desc, images: [`${base}/og-brand.png`] },
  };
}

export default async function ConceptPage(
  { params }: { params: Promise<{ locale: string; concept: string }> },
) {
  const { locale, concept } = await params;
  if (!isSlug(concept)) notFound();
  const lc = loc(locale);
  await markPageView('learn', lc); // 사람 페이지뷰 — 응답 뒤 집계(lib/marketing/pageViewHuman)
  const c = CONCEPTS[lc][concept];
  const big = await bigTech(concept, lc);
  const nowMs = Date.now();
  const banks = concept === 'bank-earnings-dates' ? bankRows(lc, etClock().date) : [];
  const moves = banks.length ? bankMoves(lc, banks, await readEarningsPageSnapshot(nowMs), nowMs) : {};
  const t = UI[lc];
  const base = publicBase();
  const url = `${base}/${lc}/learn/${concept}`;

  const jsonLd = [
    {
      '@context': 'https://schema.org', '@type': 'Article', '@id': `${url}#article`,
      headline: c.h1, description: big?.desc ?? c.desc, url, inLanguage: lc,
      articleSection: 'Investing education',
      publisher: { '@type': 'Organization', name: 'SIGNUM HQ', url: base },
      isAccessibleForFree: true,
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${lc}` },
        { '@type': 'ListItem', position: 2, name: t.back, item: `${base}/${lc}/learn` },
        { '@type': 'ListItem', position: 3, name: c.h1, item: url },
      ],
    },
  ];

  const S = {
    wrap: { maxWidth: 720, margin: '0 auto', padding: '32px 20px 64px', fontFamily: 'Pretendard, system-ui, sans-serif', color: '#17191E', lineHeight: 1.68 } as const,
    kicker: { fontSize: 12, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase' as const, color: '#C2410C' },
    h1: { fontSize: 32, fontWeight: 900, margin: '6px 0 12px', letterSpacing: '-0.02em' },
    lead: { fontSize: 17, color: '#3A424C', margin: '0 0 30px' },
    h2: { fontSize: 19, fontWeight: 850 as any, margin: '30px 0 8px' },
    p: { fontSize: 16, color: '#3A424C', margin: 0 },
    code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, lineHeight: 1.6, color: '#17191E', background: '#FAF8F3', border: '1px solid #E7E3DA', borderRadius: 12, padding: '14px 16px', margin: '10px 0 0', whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const, userSelect: 'all' as const },
    rows: { borderTop: '1px solid #E7E3DA' } as const,
    row: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, padding: '11px 0', borderBottom: '1px solid #E7E3DA', color: '#17191E', textDecoration: 'none' } as const,
    rowName: { fontSize: 15, fontWeight: 750 as any, minWidth: 0 },
    rowDate: { fontSize: 14, textAlign: 'right' as const, whiteSpace: 'nowrap' as const },
    rowWhen: { display: 'block', fontSize: 12.5, color: '#6B7280' },
    table: { width: '100%', borderCollapse: 'collapse' as const, tableLayout: 'fixed' as const, borderTop: '1px solid #E7E3DA' },
    th: { fontSize: 12.5, fontWeight: 700, color: '#6B7280', textAlign: 'left' as const, verticalAlign: 'bottom' as const, padding: '9px 8px 9px 0', borderBottom: '1px solid #E7E3DA', lineHeight: 1.4 },
    td: { fontSize: 14, textAlign: 'left' as const, verticalAlign: 'top' as const, padding: '11px 8px 11px 0', borderBottom: '1px solid #E7E3DA', lineHeight: 1.5, fontWeight: 400 },
    chips: { display: 'flex', flexWrap: 'wrap' as const, gap: 8, marginTop: 10 },
    chip: { fontSize: 14, fontWeight: 700, color: '#17191E', textDecoration: 'none', border: '1px solid #E7E3DA', borderRadius: 10, padding: '9px 12px', whiteSpace: 'nowrap' as const },
    ctaBox: { margin: '34px 0 0', padding: '16px 18px', background: '#FAF8F3', border: '1px solid #E7E3DA', borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 8 } as const,
    cta: { display: 'block', textAlign: 'center' as const, background: '#17191E', color: '#fff', textDecoration: 'none', fontWeight: 800, borderRadius: 12, padding: '13px 16px' },
    cta2: { display: 'block', textAlign: 'center' as const, background: '#fff', color: '#17191E', textDecoration: 'none', fontWeight: 750 as any, borderRadius: 12, padding: '12px 16px', border: '1px solid #DED9CE' },
    appNote: { fontSize: 12, color: '#7C848E', textAlign: 'center' as const, margin: 0 },
    relH: { fontSize: 12, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase' as const, color: '#8A939E', margin: '30px 0 8px' },
    relA: { display: 'block', fontSize: 15, fontWeight: 700, color: '#17191E', textDecoration: 'none', borderTop: '1px solid #EEE9E0', padding: '11px 0' },
    back: { display: 'inline-block', marginTop: 26, fontSize: 14, fontWeight: 700, color: '#C2410C', textDecoration: 'none' },
    disc: { fontSize: 12, color: '#9AA3AD', marginTop: 26, borderTop: '1px solid #EEE9E0', paddingTop: 14 },
  };

  return (
    <main style={S.wrap}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <div style={S.kicker}>SIGNUM HQ · {t.back}</div>
      <h1 style={S.h1}>{c.h1}</h1>
      <p style={S.lead}>{big?.lead ?? c.lead}</p>

      {concept === 'bank-earnings-dates' && (
        <>
          <div style={S.rows}>
            {banks.map((r) => (
              <a key={r.ticker} href={`/${lc}/earnings/${r.ticker}`} style={S.row}>
                <span><b style={S.rowName}>{r.name}</b>{(moves[r.ticker] ?? []).map((x, i) => <small key={x} style={i || !x.includes('±') ? S.rowWhen : { ...S.rowWhen, color: '#17191E' }}>{x}</small>)}</span>
                <span style={S.rowDate}>{r.date}<small style={S.rowWhen}>{r.when}</small></span>
              </a>
            ))}
          </div>
          {Object.values(moves).some((x) => x.length) && <p style={{ ...S.appNote, textAlign: 'left', marginTop: 10 }}>{bankMoveLegend(lc)}</p>}
        </>
      )}

      {big && (
        <>
          <table style={S.table}>
            <thead>
              <tr>
                <th scope="col" style={{ ...S.th, width: '31%' }}>{bigTechText(lc).company}</th>
                <th scope="col" style={{ ...S.th, width: '34%' }}>{bigTechText(lc).date}</th>
                <th scope="col" style={{ ...S.th, paddingRight: 0 }}>{bigTechText(lc).move}<br />{bigTechText(lc).last}</th>
              </tr>
            </thead>
            <tbody>
              {big.rows.map((r) => (
                <tr key={r.ticker} data-ticker={r.ticker} data-date={r.etDate ?? ''} data-status={r.status ?? ''}>
                  <th scope="row" style={S.td}><a href={`/${lc}/earnings/${r.ticker}`} style={{ color: '#17191E', fontWeight: 750 as any, textDecoration: 'underline', textUnderlineOffset: 3 }}>{r.name}</a><small style={S.rowWhen}>{r.ticker}</small></th>
                  <td style={S.td}><b>{r.day}</b>{r.status && <> <span style={{ whiteSpace: 'nowrap', fontWeight: 700, color: r.status === 'confirmed' ? '#166534' : '#9A3412' }}>{bigTechText(lc)[r.status]}</span></>}<small style={S.rowWhen}>{r.when}{r.note && <> <span style={{ whiteSpace: 'nowrap' }}>{r.note}</span></>}</small></td>
                  <td style={{ ...S.td, paddingRight: 0 }}>{r.move ? <b>{r.move}</b> : <span style={{ color: '#6B7280' }}>{r.moveText}</span>}<small style={S.rowWhen}>{r.last ? <>{r.last.date} {r.last.expected} <span style={{ whiteSpace: 'nowrap' }}>→ {r.last.actual}</span></> : r.lastText}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ ...S.appNote, textAlign: 'left', marginTop: 10 }}>{bigTechText(lc).legend}</p>
        </>
      )}

      {concept === 'options-expiration-dates-2027' && (
        <div style={S.rows}>
          {opexRows(lc).map((r) => (
            <div key={r.key} style={S.row}>
              <b style={S.rowName}>{r.label}</b>
              <span style={S.rowDate}>{r.date}<small style={S.rowWhen}>{r.when}</small></span>
            </div>
          ))}
        </div>
      )}

      {concept === 'fomc-cpi-jobs-dates-2027' && macroBlocks(lc).map((b) => (
        <section key={b.id}>
          <h2 style={S.h2}>{b.h}</h2>
          <div style={S.rows}>
            {b.rows.map((r) => (
              <div key={r.key} style={S.row}>
                <b style={S.rowName}>{r.label}</b>
                <span style={S.rowDate}>{r.date}<small style={S.rowWhen}>{r.when}</small></span>
              </div>
            ))}
          </div>
        </section>
      ))}

      {concept === 'earnings-expected-move' && (
        <p style={S.p}><a href={`/${lc}/tools/expected-move`} style={{ fontWeight: 700 }}>{EM_COPY[lc].h1} →</a></p>
      )}

      {c.sections.map((s) => (
        <section key={s.h}>
          <h2 style={S.h2}>{s.h}</h2>
          <p style={S.p}>{s.p}</p>
          {s.code && <pre style={S.code}>{s.code}</pre>}
        </section>
      ))}

      <div style={S.ctaBox}>
        {/* ★ 개념 페이지는 «노출이 유일하게 오르는» 표면인데 여기엔 앱 링크가
            아예 없었다 — 읽고 나가는 것 말고 갈 곳이 없었다. 앱 스마트링크를
            «첫 번째» 버튼으로 둔다. /app 은 UA 로 분기해 App Store / Play(install
            referrer 포함) 로 꽂히므로 설치가 측정된다. 내부 웹 경로로 보내면
            페이지뷰만 늘고 설치가 안 는다(다크풀 페이지가 이미 적어 둔 규칙이다).
            from 태그는 `[a-z0-9_]` 만 허용된다 — 슬러그의 하이픈을 지워야
            install referrer 가 에러 없이 삼켜지지 않는다. */}
        <a style={S.cta} href={`${base}/app?from=seo_learn_${concept.replace(/-/g, '')}`} rel="noopener">{EARN_PAGES.has(concept) ? SHEETS_CTA[lc].cta : t.appCta} →</a>
        <p style={S.appNote}>{EARN_PAGES.has(concept) ? SHEETS_CTA[lc].note : t.appNote}</p>
        {/* 다크풀 개념을 읽고 온 사람에게 「오늘 실제로 그런 종목」을 바로 준다.
            순위표는 이 개념 페이지의 자연스러운 다음 단계다. */}
        {concept === 'dark-pool' && (
          <a href={`/${lc}/dark-pool`} style={S.cta2}>{t.leaders} →</a>
        )}
        {concept === 'options-flow' && (
          <a href={`/${lc}/options-flow`} style={S.cta2}>{t.flowLeaders} →</a>
        )}
        {concept === 'max-pain' && (
          <a href={`/${lc}/rankings/maxpain-gap`} style={S.cta2}>{{ en: 'Max pain today: popular tickers', ko: '오늘의 맥스페인: 많이 찾는 종목', ja: '本日のマックスペイン：よく検索される銘柄' }[lc]} →</a>
        )}
        {concept === 'gamma-squeeze' && (
          <a href={`/${lc}/rankings/gamma-flip`} style={S.cta2}>{{ en: 'Stocks near their gamma flip today', ko: '오늘 감마가 바뀌는 가격에 가까운 종목', ja: '今日、ガンマの転換点に近い銘柄' }[lc]} →</a>
        )}
        {concept === 'earnings-expected-move' && (
          <a href={`/${lc}/earnings-week`} style={S.cta2}>{{ en: 'Earnings this week', ko: '이번 주 실적', ja: '今週の決算' }[lc]} →</a>
        )}
        {EARN_PAGES.has(concept) && (
          <a href={`/${lc}/earnings`} style={S.cta2}>{{ en: 'Earnings calendar', ko: '실적 캘린더', ja: '決算カレンダー' }[lc]} →</a>
        )}
        <a href={`/${lc}/tickers`} style={S.cta2}>{t.tickers} →</a>
      </div>

      {concept === 'max-pain' && (
        <section>
          <h2 style={S.h2}>{MAX_PAIN_LIST[lc].h}</h2>
          <div style={S.chips}>
            {MAX_PAIN_TICKERS.map((x) => <a key={x} href={`/${lc}/flow/${x}`} style={S.chip}>{x} {MAX_PAIN_LIST[lc].word}</a>)}
          </div>
        </section>
      )}

      <div style={S.relH}>{t.more}</div>
      {c.related.map((r) => (
        <a key={r} href={`/${lc}/learn/${r}`} style={S.relA}>
          {CONCEPTS[lc][r as ConceptSlug].h1} →
        </a>
      ))}

      <a href={`/${lc}/learn`} style={S.back}>← {t.back}</a>
      <footer style={S.disc}>{t.disc}</footer>
    </main>
  );
}
