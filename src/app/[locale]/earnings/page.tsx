// ============================================================================
// /[locale]/earnings — 종목별 실적 채점표 허브 (2026-11-12)
//   다가오는 발표(옵션 예상 변동폭) · 최근 채점(예상 vs 실제) · 전체 종목 → /[locale]/earnings/[symbol] 로 내부 링크.
//   읽기는 services/earningsPageService.ts 한 벌(저장본만 · 공급사 호출 0).
// ============================================================================
import { MOVES_COPY } from '@/lib/seo/earningsMoves';
import { YEAR_COPY } from '@/lib/seo/yearReturns';
import { MY_COPY } from '@/lib/seo/my2026';
import { SeoStoreLinks } from '@/components/seo/SeoStoreLinks';
import { bankLink } from '@/lib/seo/bankEarnings';
import { bigTechLink } from '@/lib/seo/bigTechEarnings';
import type { Metadata } from 'next';
import { CalendarAdd } from '@/components/seo/CalendarAdd';
import { earningsIcsPath, earningsIcsTitle } from '@/lib/seo/earningsIcs';
import { publicBase } from '@/lib/net/publicBase';
import { INDEX_ROBOTS } from '@/lib/seo/robots';
import {
  EARNINGS_PAGE_TICKERS, EP_COPY, EP_LOCALES, actualText, buildEarningsPageView, companyNames, earningsPath, earningsStickyHref, expectedText, hubIndexable, hubNoticeDesc,
  confirmedLocalWhen, localWhenText, md, hubMonths, nameWithTicker, recentConfirmedThisWeek, toLoc, upcomingViews, weekWindows, type EpCalendarRow,
} from '@/lib/seo/earningsPage';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';
import EarningsAppBar from '@/components/seo/EarningsAppBar';
import { etDateOf } from '@/lib/marketCalendar';
import type { ScorecardRow } from '@/lib/earnings/earningsScorecard';
import { EM_COPY } from '@/lib/seo/expectedMoveTool';
import { macroLink } from '@/lib/seo/macroDates2027';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ locale: string }> };

async function load(locale: string) {
  const nowMs = Date.now();
  const snap = await readEarningsPageSnapshot(nowMs);
  const views = EARNINGS_PAGE_TICKERS.map((t) => buildEarningsPageView(t, snap, nowMs));
  const upcoming = upcomingViews(snap, nowMs);
  const graded: ScorecardRow[] = views.flatMap((v) => v.history)
    .sort((a, b) => b.date.localeCompare(a.date) || a.ticker.localeCompare(b.ticker)).slice(0, 60);
  // 이번 주(월~일)·다음 주 발표 — 캘린더 일정 + 이번 주 지난 날은 회사 공지 목록(예상 변동폭 없어도 내부 링크) · 이미 발표한 종목도 «이번 주 발표 종목»이라 남긴다
  const { thisWeek, nextWeek } = weekWindows(nowMs);
  //   (화면 모델 next 는 오늘 발표가 끝나면 다음 분기로 넘어가므로, 캘린더 행 자체를 기간으로 고른다. 예상 변동폭은 그 행이 화면 모델의 발표일 때만)
  const recent = recentConfirmedThisWeek(nowMs);
  const today = etDateOf(nowMs);
  const inWin = (w: [string, string]): WeekItem[] => views
    .flatMap((v) => {
      // 캘린더 행은 «지금» 기준 오늘 이후만(자정 넘어 재사용된 저장본의 어제 미확정 일정 제외) — 지난 날은 회사 공지(recent)만
      const row = [...recent.filter((r) => r.ticker === v.ticker), ...(snap.next[v.ticker] ?? []).filter((r) => r.date >= today)].find((r) => r.date >= w[0] && r.date <= w[1]);
      return row ? [{ ticker: v.ticker, row, pct: v.implied && v.next?.date === row.date ? v.implied.pct : null }] : [];
    })
    .sort((a, b) => a.row.date.localeCompare(b.row.date) || (b.pct ?? 0) - (a.pct ?? 0) || a.ticker.localeCompare(b.ticker));
  const l = toLoc(locale), c = EP_COPY[l];
  const title = snap.calendarOk && upcoming.length && c.hubMonthTitle
    ? c.hubMonthTitle(hubMonths(upcoming.map((v) => v.next!.date), l), upcoming.some((v) => confirmedLocalWhen(v.next!, l, nowMs))) : c.hubTitle;
  return { l, title, nowMs, snap, upcoming, graded, thisWeek: inWin(thisWeek), nextWeek: inWin(nextWeek), pastDays: thisWeek[0] < today };
}

/** 설명 앞머리용 «엔비디아 11/17» 몇 개 — 예상 변동폭이 큰 순(검색에서 많이 찾는 종목이 앞에 오도록 값 기준, 임의 선택 없음) */
type WeekItem = { ticker: string; row: EpCalendarRow; pct: number | null };

function soonItems(list: WeekItem[], l: ReturnType<typeof toLoc>, estTag: string): string[] {
  return [...list].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || a.row.date.localeCompare(b.row.date))
    .slice(0, 4).map((v) => `${l === 'en' ? v.ticker : companyNames(v.ticker)?.[l] || v.ticker} ${md(v.row.date, l)}${v.row.dateStatus === 'confirmed' ? '' : estTag}`);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { l, title, nowMs, snap, thisWeek, nextWeek } = await load((await params).locale);
  const c = EP_COPY[l];
  const base = publicBase();
  const url = `${base}${earningsPath(l)}`;
  const any = hubIndexable(snap, nowMs);
  const soon = snap.calendarOk ? soonItems([...thisWeek, ...nextWeek], l, c.estTag) : [];
  // 12/27: 회사 공지가 있으면 달·현지 시간·대표 종목이 든 설명문, 없으면 기존 문구
  const description = hubNoticeDesc(l, nowMs) ?? (soon.length ? `${c.hubSoonDesc(soon)} ${c.hubMetaDesc}` : c.hubMetaDesc);
  const images = [{ url: `${base}/${l}/earnings-week/opengraph-image`, width: 1200, height: 630 }];
  return {
    title, description,
    robots: any ? INDEX_ROBOTS : { index: false, follow: true },
    alternates: {
      canonical: url,
      languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${earningsPath(x)}`])), 'x-default': `${base}${earningsPath('en')}` },
    },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ', images },
    twitter: { card: 'summary_large_image', title, description, images },
  };
}

const CSS = `
.eh{max-width:960px;margin:0 auto;padding:28px 16px 72px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;background:#fff;line-height:1.6;overflow-wrap:anywhere}
.eh *{box-sizing:border-box}
.eh-kicker{font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#C2410C}
.eh h1{font-size:26px;line-height:1.28;font-weight:900;margin:6px 0 8px}
.eh-lead{font-size:15px;color:#55606B;margin:0 0 16px}
.eh-langs{display:flex;gap:12px;flex-wrap:wrap;font-size:13px;margin:0 0 8px}
.eh-langs a{color:#075985}
.eh h2{font-size:18px;font-weight:900;margin:28px 0 10px}
.eh-list{list-style:none;margin:0;padding:0;border-top:1px solid #E7E3DA}
.eh-list li{border-bottom:1px solid #EEE9E0}
.eh-list a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:12px 2px;color:#17191E;text-decoration:none;min-height:48px}
.eh-list b{font-size:16px;font-weight:900}
.eh-list .n{font-size:12.5px;color:#7C848E;grid-column:1}
.eh-list .v{grid-column:2;grid-row:1/3;align-self:center;text-align:right;font-weight:900;font-variant-numeric:tabular-nums;color:#C2410C;font-size:17px}
.eh-list .v small{display:block;font-size:12px;font-weight:700;color:#55606B}
.eh-list .v[data-range="outside"] small{color:#9a3412}
.eh-list .v[data-range="within"] small{color:#166534}
.eh-all{display:flex;flex-wrap:wrap;gap:8px}
.eh-all a{font-size:13px;font-weight:700;color:#17191E;text-decoration:none;border:1px solid #E7E3DA;border-radius:999px;padding:6px 11px;background:#fff;min-height:36px;display:inline-flex;align-items:center}
.eh-empty{font-size:14px;color:#55606B}
.eh-note{font-size:12.5px;color:#7C848E;margin:-4px 0 8px}
.eh-cta{margin:24px 0 6px;background:#17191E;border-radius:14px;padding:14px}
.eh-cta a{display:flex;align-items:center;justify-content:center;min-height:48px;text-align:center;background:#C2410C;color:#fff;text-decoration:none;font-weight:900;font-size:15px;border-radius:12px;padding:12px 14px}
.eh-cta p{margin:8px 0 0;text-align:center;font-size:12px;color:#B5BCC6}
.eh-more{display:flex;flex-wrap:wrap;gap:8px}
.eh-more a{font-size:13.5px;font-weight:700;color:#17191E;text-decoration:none;border:1px solid #E7E3DA;border-radius:999px;padding:8px 12px;background:#fff}
.eh-foot{font-size:12px;color:#9AA3AD;margin-top:26px;border-top:1px solid #EEE9E0;padding-top:14px}
@media (min-width:760px){.eh h1{font-size:34px}}
`;

export default async function EarningsHubPage({ params }: Props) {
  const { l, title, nowMs, snap, upcoming, graded, thisWeek, nextWeek, pastDays } = await load((await params).locale);
  const c = EP_COPY[l];
  const base = publicBase();
  const url = `${base}${earningsPath(l)}`;
  const weekList = snap.calendarOk ? [...thisWeek, ...nextWeek] : [];
  const ld = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description: hubNoticeDesc(l, nowMs) ?? c.hubMetaDesc, url, inLanguage: l,
    isPartOf: { '@type': 'WebSite', name: 'SIGNUM HQ', url: base }, isAccessibleForFree: true,
    dateModified: new Date(snap.at).toISOString(),
    ...(weekList.length ? {
      mainEntity: {
        '@type': 'ItemList', name: `${c.hubThisWeekT} · ${c.hubNextWeekT}`,
        itemListElement: weekList.map((v, i) => ({ '@type': 'ListItem', position: i + 1, name: nameWithTicker(v.ticker, l), url: `${base}${earningsPath(l, v.ticker)}` })),
      },
    } : {}),
  };
  // 캘린더를 못 읽었으면 목록이 일부(회사 공지 지난 날)뿐이다 — 정상 목록처럼 보이지 않게 «읽지 못함»만 낸다
  const weekSec = (title: string, list: WeekItem[], id: string, note?: string) => (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {snap.calendarOk && note ? <p className="eh-note">{note}</p> : null}
      {snap.calendarOk && list.length ? (
        <ul className="eh-list">
          {list.map((v) => {
            const local = localWhenText(v.row, l);
            return (
              <li key={v.ticker} data-week-ticker={v.ticker}><a href={earningsPath(l, v.ticker)}>
                <b>{nameWithTicker(v.ticker, l)}</b>
                <span className="n">{c.when({ date: v.row.date, hour: v.row.hour, etTime: v.row.etTime })}{v.row.dateStatus !== 'confirmed' ? c.estTag : ''}{local ? ` · ${local}` : ''}</span>
                {v.pct != null ? <span className="v">{expectedText(v.pct)}</span> : null}
              </a></li>
            );
          })}
        </ul>
      ) : <p className="eh-empty">{snap.calendarOk ? c.hubWeekEmpty : c.nextUnknown}</p>}
    </section>
  );
  return (
    <main className="eh" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      <div className="eh-kicker">{c.kicker}</div>
      <h1>{c.hubH1}</h1>
      <p className="eh-lead">{c.hubLead}</p>
      <nav className="eh-langs" aria-label="language">
        {EP_LOCALES.map((x) => <a key={x} href={earningsPath(x)} hrefLang={x} aria-current={x === l ? 'page' : undefined}>{{ ko: '한국어', en: 'English', ja: '日本語' }[x]}</a>)}
      </nav>

      {weekSec(c.hubThisWeekT, thisWeek, 'eh-this-week', pastDays ? c.hubWeekPastNote : undefined)}
      {weekSec(c.hubNextWeekT, nextWeek, 'eh-next-week')}

      <h2>{c.hubUpcomingT}</h2>
      {upcoming.length ? (
        <ul className="eh-list">
          {upcoming.map((v) => {
            const local = l === 'ja' ? confirmedLocalWhen(v.next!, l, nowMs) : null;
            return (
              <li key={v.ticker}><a href={earningsPath(l, v.ticker)}>
                <b>{v.ticker}</b>
                <span className="n">{nameWithTicker(v.ticker, l) === v.ticker ? '' : `${nameWithTicker(v.ticker, l)} · `}{l === 'ja' ? '米国' : ''}{md(v.next!.date, l)}{l === 'ja' && v.next!.dateStatus !== 'confirmed' ? c.estTag : ''}{local ? ` · ${local}` : ''}</span>
                <span className="v">{expectedText(v.implied!.pct)}</span>
              </a></li>
            );
          })}
        </ul>
      ) : <p className="eh-empty">{!snap.calendarOk ? c.nextUnknown : snap.packAt == null ? c.moveUnknown : c.hubEmpty}</p>}

      <CalendarAdd locale={l} title={earningsIcsTitle(l)} path={earningsIcsPath(l)} />

      <h2>{c.hubGradedT}</h2>
      {graded.length ? (
        <ul className="eh-list">
          {graded.map((r) => (
            <li key={`${r.ticker}-${r.date}`}><a href={earningsPath(l, r.ticker)}>
              <b>{r.ticker}</b>
              <span className="n">{md(r.date, l)} · {c.col.expected} {expectedText(r.expectedPct)}</span>
              <span className="v" data-range={r.beyond ? 'outside' : 'within'}>{actualText(r.actualPct, r.expectedPct)}<small>{r.beyond ? c.outside : c.within}</small></span>
            </a></li>
          ))}
        </ul>
      ) : <p className="eh-empty">{snap.recordsOk ? c.hubEmpty : c.histUnknown}</p>}

      <h2>{c.hubAllT}</h2>
      <div className="eh-all">
        {EARNINGS_PAGE_TICKERS.map((t) => <a key={t} href={earningsPath(l, t)}>{l === 'en' ? t : nameWithTicker(t, l)}</a>)}
      </div>

      <div className="eh-cta">
        <a href={`/app?from=seo_earnings&l=${l}`} rel="nofollow">{c.hubCta} →</a>
        <SeoStoreLinks locale={l} />
        <p>{c.ctaSub}</p>
      </div>

      <h2>{c.moreT}</h2>
      <div className="eh-more">
        <a href={`/${l}/earnings-week`}>{c.moreWeek}</a>
        <a href={`/${l}/earnings-moves`}>{MOVES_COPY[l].link}</a>
        <a href={`/${l}/best-stocks-2026`}>{YEAR_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={`/${l}/receipts/earnings`}>{c.moreReceipts}</a>
        <a href={`/${l}/learn/earnings-expected-move`}>{c.moreLearn}</a>
        {bankLink(l) && <a href={`/${l}/learn/bank-earnings-dates`}>{bankLink(l)}</a>}
        {bigTechLink(l) && <a href={`/${l}/learn/big-tech-earnings-dates`}>{bigTechLink(l)}</a>}
        {macroLink(l) && <a href={`/${l}/learn/fomc-cpi-jobs-dates-2027`}>{macroLink(l)}</a>}
        <a href={`/${l}/tools/expected-move`}>{EM_COPY[l].h1}</a>
      </div>

      <EarningsAppBar href={earningsStickyHref(null, l)} line={c.stickyHubLine} sub={c.stickySub} button={c.stickyBtn} closeLabel={c.stickyClose} />

      <footer className="eh-foot"><p>{c.disc}</p></footer>
    </main>
  );
}
