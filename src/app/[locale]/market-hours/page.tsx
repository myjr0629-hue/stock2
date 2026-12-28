// /[locale]/market-hours — 「오늘 미국 증시 열리나·몇 시에 끝나나·휴장일」 한 장. 공개·색인 대상. (2026-12-24)
// 왜: «미국 증시 휴장일», «米国株 取引時間 日本時間 今日», "is the stock market open today" 를 찾는 사람에게 줄 화면이 없었다.
// 숫자는 전부 lib/marketCalendar(정본)에서 요청 시각으로 계산한다. 외부 호출·저장소 읽기 0.
import { OPENAI_COPY } from '@/lib/seo/openaiIpo';
import { SPCX_COPY } from '@/lib/seo/spcxLockup';
import { ANT_COPY } from '@/lib/seo/antLockup';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import { PRICE_COPY, priceDatePath } from '@/lib/seo/priceOnDate';
import type { Metadata } from 'next';
import { CES_COPY } from '@/lib/seo/ces';
import { JANUARY_COPY } from '@/lib/seo/januaryEffect';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { etDateOf } from '@/lib/marketCalendar';
import { MH_LOCALES, answerText, calendarYears, dateText, dstDays, holidaySearchText, hoursRow, marketNow, mhLoc, nameText, specialDays, type MhLoc } from '@/lib/seo/marketHours';
import { CalendarAdd } from '@/components/seo/CalendarAdd';
import { icsPath } from '@/lib/seo/marketCalendarIcs';
import { macroLink, opexLink } from '@/lib/seo/macroDates2027';
import { HM_COPY } from '@/lib/seo/heatmapPage';
import { SPT_COPY } from '@/lib/seo/spTargets';
import { SP_COPY } from '@/lib/seo/yearReturns';
import { MY_COPY } from '@/lib/seo/my2026';
import { NDX_COPY } from '@/lib/seo/ndxChanges';
import { DIVIDEND_COPY } from '@/lib/seo/dividendYields';

export const dynamic = 'force-dynamic';

const UI: Record<MhLoc, {
  title: (y: string) => string; h1: (y: string) => string; desc: (y: string) => string; kicker: string;
  hoursT: string; hoursNote: string; cols: [string, string, string]; rows: [string, string, string, string];
  dst: (start: string, end: string) => string;
  listT: string; full: string; early: string; listNote: string; calT: string;
  /** 첫 질문은 2026년 12월 31일 이야기 — 2027년 1월 1일이 지나면 내린다 */
  faqT: string; faq: [string, string][]; appT: string; app: string; appNote: string; more: string; earnings: string; why: string; disc: string;
}> = {
  en: {
    title: (y) => `Is the Stock Market Open Today? US Market Hours and Holidays ${y}`,
    h1: (y) => `US stock market hours and holidays ${y}`,
    desc: (y) => `Whether the NYSE and Nasdaq are open right now, when the next session starts, and every full holiday and 1 p.m. early close in ${y}.`,
    kicker: 'Market hours', hoursT: 'Trading hours (Eastern Time)', hoursNote: 'Pre-market and after-hours times vary by broker. On early-close days the late session usually ends at 5:00 PM ET.',
    cols: ['Session', 'Standard time', 'Daylight time'], rows: ['Pre-market', 'Regular session', 'After hours', 'Early-close day'],
    dst: (a, b) => `In 2027, US clocks go forward on ${a} and back on ${b}. Market hours in Eastern Time stay the same.`,
    listT: 'Upcoming holidays and early closes', full: 'Closed', early: '1 PM close', listNote: 'NYSE and Nasdaq. Early closes are at 1:00 PM ET. Checked against the official NYSE calendar.',
    calT: 'Add these dates to your calendar',
    faqT: 'Common questions', faq: [
      ["Is the stock market open on New Year's Eve?", "December 31, 2026 is a full trading day. The market is closed on January 1, 2027."],
      ['Is the stock market open on weekends?', 'No. The NYSE and Nasdaq do not hold a regular session on Saturday or Sunday.'],
      ['Which holidays stay open?', 'Columbus Day and Veterans Day are federal holidays, but the stock market trades normally. The bond market usually closes.'],
    ],
    appT: 'See why your stocks moved', app: 'Get the free app', appNote: 'iPhone and Android. A closing report after each session.',
    more: 'More', earnings: 'US earnings this week', why: 'Why stocks moved', disc: 'Information only. Not investment advice.',
  },
  ko: {
    title: (y) => `미국 증시 휴장일 ${y} · 오늘 미국장 시간(한국시간)`,
    h1: (y) => `미국 증시 휴장일 ${y}과 오늘 장 시간`,
    desc: (y) => `지금 미국 증시가 열려 있는지, 다음 정규장이 한국시간 몇 시인지, ${y}년 휴장일과 조기 폐장일을 한 번에 봅니다.`,
    kicker: '미국장 시간', hoursT: '거래 시간 (한국시간)', hoursNote: '프리마켓·애프터마켓 시간은 증권사마다 다릅니다. 조기 폐장일의 애프터마켓은 보통 오전 7시(한국시간)에 끝납니다.',
    cols: ['구분', '겨울', '여름 (서머타임)'], rows: ['프리마켓', '정규장', '애프터마켓', '조기 폐장일 정규장'],
    dst: (a, b) => `2027년 서머타임은 미국 날짜로 ${a}에 시작해 ${b}에 끝납니다. 서머타임에는 한국시간으로 한 시간 일찍 열리고 닫힙니다.`,
    listT: '다가오는 휴장일과 조기 폐장일', full: '휴장', early: '조기 폐장', listNote: '뉴욕증권거래소·나스닥 기준, 미국 날짜입니다. 조기 폐장은 한국시간 새벽 3시입니다. 뉴욕증권거래소 공식 달력과 대조했습니다.',
    calT: '내 캘린더에 휴장일 추가',
    faqT: '자주 묻는 질문', faq: [
      ['12월 31일에도 미국 증시가 열리나요?', '네. 2026년 12월 31일은 평소와 같은 시간에 거래합니다. 2027년 1월 1일은 휴장입니다.'],
      ['한국 공휴일에도 미국 증시가 열리나요?', '네. 설날·추석 같은 한국 공휴일은 미국 증시와 관계가 없습니다. 위 표의 날짜에만 쉽니다.'],
      ['주말에도 거래할 수 있나요?', '토요일과 일요일에는 정규장이 없습니다. 한국시간으로는 토요일 새벽에 금요일 장이 끝납니다.'],
    ],
    appT: '내 종목이 왜 움직였는지 앱에서 보기', app: '무료 앱 받기', appNote: '아이폰·안드로이드. 장이 끝나면 마감 리포트를 볼 수 있습니다.',
    more: '함께 보기', earnings: '이번 주 미국 실적', why: '오늘 왜 움직였나', disc: '정보 제공 목적이며 투자 자문이 아닙니다.',
  },
  ja: {
    title: (y) => `米国株の休場日 ${y}・今日の取引時間（日本時間）`,
    h1: (y) => `米国株の休場日 ${y}と今日の取引時間`,
    desc: (y) => `米国株が今開いているか、次の取引は日本時間の何時からか、${y}年の休場日と短縮取引日をまとめて確認できます。`,
    kicker: '米国株の取引時間', hoursT: '取引時間（日本時間）', hoursNote: '時間外取引の時間は証券会社によって異なります。短縮取引日のアフターマーケットは通常、日本時間の午前7時に終わります。',
    cols: ['区分', '冬時間', 'サマータイム'], rows: ['プレマーケット', '通常取引', 'アフターマーケット', '短縮取引日の通常取引'],
    dst: (a, b) => `2027年のサマータイムは米国の日付で${a}に始まり、${b}に終わります。期間中は日本時間で1時間早く始まり、1時間早く終わります。`,
    listT: 'これからの休場日と短縮取引日', full: '休場', early: '短縮取引', listNote: 'ニューヨーク証券取引所・ナスダック、米国の日付です。短縮取引は日本時間の午前3時に終わります。ニューヨーク証券取引所の公式カレンダーと照合しました。',
    calT: '休場日をカレンダーに追加',
    faqT: 'よくある質問', faq: [
      ['大晦日も米国株は取引できますか？', 'はい。2026年12月31日は通常どおりの時間で取引があります。2027年1月1日は休場です。'],
      ['日本の祝日や年末年始も開いていますか？', 'はい。日本の祝日は米国市場に関係しません。上の表の日だけ休場になります。'],
      ['土日に取引はありますか？', '土曜日と日曜日に通常取引はありません。日本時間では土曜日の早朝に金曜日の取引が終わります。'],
    ],
    appT: '保有銘柄が動いた理由をアプリで見る', app: '無料アプリを入手', appNote: 'iPhone・Android。取引終了後に引けレポートを読めます。',
    more: 'あわせて見る', earnings: '今週の米国決算', why: '今日動いた理由', disc: '情報提供を目的としており、投資助言ではありません。',
  },
};

const yearText = (now: number, l: MhLoc) => calendarYears(now).join(l === 'en' ? ' & ' : '·');

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const l = mhLoc((await params).locale), t = UI[l], base = publicBase(), now = Date.now(), y = yearText(now, l), soon = holidaySearchText(now, l);
  const url = `${base}/${l}/market-hours`, title = soon?.title ?? t.title(y), description = (soon ? soon.lead + ' ' : '') + t.desc(y);
  return {
    title, description,
    alternates: { canonical: url, languages: { ...Object.fromEntries(MH_LOCALES.map((x) => [x, `${base}/${x}/market-hours`])), 'x-default': `${base}/en/market-hours` } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ', images: [`${base}/og-brand.png`] },
    twitter: { card: 'summary_large_image', title, description, images: [`${base}/og-brand.png`] },
  };
}

const CSS = `
.mh{max-width:720px;margin:0 auto;padding:28px 16px 64px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}
.mh:lang(ja){word-break:normal}
.mh *{box-sizing:border-box}
.mh-k{font-size:12px;font-weight:800;color:#C2410C}
.mh h1{font-size:26px;line-height:1.3;font-weight:900;margin:6px 0 14px}
.mh h2{font-size:19px;font-weight:850;margin:32px 0 10px}
.mh-now{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:16px}
.mh-now strong{display:block;font-size:20px;font-weight:900;line-height:1.35}
.mh-now p{font-size:16px;color:#3A424C;margin:6px 0 0}
.mh table{width:100%;border-collapse:collapse;font-size:14.5px;font-variant-numeric:tabular-nums}
.mh th{font-size:12.5px;font-weight:750;color:#66707B;text-align:left;padding:8px 6px;border-bottom:1px solid #D9D4C8;vertical-align:bottom}
.mh td{padding:10px 6px;border-bottom:1px solid #EEE9E0;vertical-align:top}
.mh td:first-child{font-weight:700}
.mh-days td:first-child{white-space:nowrap}
.mh-days th{font-size:14px;color:#17191E;padding-top:16px}
.mh-tag{white-space:nowrap;font-weight:700}
.mh-tag.e{color:#9A5B00}
.mh-note{font-size:13px;color:#66707B;margin:10px 0 0}
.mh h3{font-size:16px;font-weight:800;margin:16px 0 2px}
.mh-a{font-size:15.5px;color:#3A424C;margin:0}
.mh-app{margin:28px 0 0;padding:16px;border:1px solid #E7E3DA;border-radius:14px;background:#FAF8F3}
.mh-app b{display:block;font-size:17px;margin-bottom:10px}
.mh-app a{display:block;text-align:center;background:#17191E;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:13px 16px}
.mh-app p{font-size:13px;color:#66707B;text-align:center;margin:8px 0 0}
.mh-more a{display:block;font-size:15.5px;font-weight:700;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
.mh footer{font-size:12.5px;color:#66707B;margin-top:24px;border-top:1px solid #EEE9E0;padding-top:12px}
`;

export default async function MarketHoursPage({ params }: { params: Promise<{ locale: string }> }) {
  const l = mhLoc((await params).locale), t = UI[l], base = publicBase(), now = Date.now();
  await markPageView('market_hours', l);
  const y = yearText(now, l), m = marketNow(now), a = answerText(m, l), days = specialDays(etDateOf(now));
  const winter = hoursRow('2027-01-04', l), summer = hoursRow('2027-06-01', l), dst = dstDays(2027);
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'SIGNUM HQ', item: `${base}/${l}` },
    { '@type': 'ListItem', position: 2, name: t.h1(y), item: `${base}/${l}/market-hours` },
  ] };
  const app = (
    <div className="mh-app">
      <b>{t.appT}</b>
      <a href={`${base}/app?from=seo_hours`} rel="noopener">{t.app}</a>
      <p>{t.appNote}</p>
    </div>
  );
  return (
    <main className="mh" lang={l} data-phase={m.phase} data-session={m.session.date}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="mh-k">{t.kicker}</div>
      <h1>{t.h1(y)}</h1>
      <div className="mh-now">
        <strong>{a.head}</strong>
        <p>{a.body}</p>
        {a.why.map((w) => <p key={w}>{w}</p>)}
      </div>
      {app}

      <h2>{t.listT}</h2>
      <table className="mh-days">
        {[...new Set(days.map((d) => d.date.slice(0, 4)))].map((year) => (
          <tbody key={year}>
            <tr><th colSpan={3} scope="rowgroup">{year}{{ en: '', ko: '년', ja: '年' }[l]}</th></tr>
            {days.filter((d) => d.date.startsWith(year)).map((d) => (
              <tr key={d.date}>
                <td>{dateText(d.date, l)}</td>
                <td>{nameText(d.name, l)}</td>
                <td className={d.early ? 'mh-tag e' : 'mh-tag'}>{d.early ? t.early : t.full}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="mh-note">{t.listNote}</p>
      <CalendarAdd locale={l} title={t.calT} path={icsPath(l)} />

      <h2>{t.hoursT}</h2>
      <table>
        <thead><tr><th>{t.cols[0]}</th>{l === 'en' ? <th>Time</th> : <><th>{t.cols[1]}</th><th>{t.cols[2]}</th></>}</tr></thead>
        <tbody>
          {(['pre', 'reg', 'post', 'early'] as const).map((k, i) => (
            <tr key={k}><td>{t.rows[i]}</td><td>{winter[k]}</td>{l !== 'en' && <td>{summer[k]}</td>}</tr>
          ))}
        </tbody>
      </table>
      <p className="mh-note">{t.hoursNote}</p>
      <p className="mh-note">{t.dst(dateText(dst.start, l), dateText(dst.end, l))}</p>

      <h2>{t.faqT}</h2>
      {(etDateOf(now) <= '2027-01-01' ? t.faq : t.faq.slice(1)).map(([q, ans]) => <section key={q}><h3>{q}</h3><p className="mh-a">{ans}</p></section>)}

      <h2>{t.more}</h2>
      <div className="mh-more">
        <a href={`/${l}/january-effect`}>{JANUARY_COPY[l].link}</a>
        <a href={`/${l}/ces-2027-stocks`}>{CES_COPY[l].link}</a>
        <a href={`/${l}/heatmap`}>{HM_COPY[l].link}</a>
        <a href={`/${l}/sp500-forecast-2027`}>{SPT_COPY[l].link}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/nasdaq-100-changes`}>{NDX_COPY[l].link}</a>
        <a href={`/${l}/anthropic-lockup`}>{ANT_COPY[l].link}</a>
        <a href={`/${l}/spacex-lockup`}>{SPCX_COPY[l].link}</a>
        <a href={`/${l}/openai-ipo`}>{OPENAI_COPY[l].link}</a>
        <a href={`/${l}/sp500-dividend-stocks`}>{DIVIDEND_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
        <a href={averagePricePath(l)}>{AVG_COPY[l].link}</a>
        <a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a>
        <a href={washSalePath(l)}>{WASH_COPY[l].link}</a>
        <a href={priceDatePath(l)}>{PRICE_COPY[l].h1}</a>
        {macroLink(l) && <a href={`/${l}/learn/fomc-cpi-jobs-dates-2027`}>{macroLink(l)}</a>}
        {opexLink(l) && <a href={`/${l}/learn/options-expiration-dates-2027`}>{opexLink(l)}</a>}
        <a href={`/${l}/santa-rally`}>{{ en: 'Santa Claus rally: dates and odds', ko: '산타랠리 기간과 확률', ja: 'サンタクロースラリーの期間と確率' }[l]}</a>
        <a href={`/${l}/why`}>{t.why}</a>
        <a href={`/${l}/earnings-week`}>{t.earnings}</a>
      </div>
      <footer>{t.disc}</footer>
    </main>
  );
}
