// /[locale]/heatmap — 공개 시장 히트맵. 앱이 이미 데워 둔 저장본(/api/intel/fast-all)을 5분에 한 번만 읽는다. (2026-12-26)
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { INDEX_ROBOTS } from '@/lib/seo/robots';
import { toLoc } from '@/lib/earningsWeek';
import { SP_COPY } from '@/lib/seo/yearReturns';
import { MY_COPY } from '@/lib/seo/my2026';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { ShareLanding } from '@/components/share/ShareLanding';
import { readShareQuery } from '@/lib/share/shareQuery';
import { TodayPicksShare } from '@/components/share/TodayPicksShare';
import { FLOW_TICKERS } from '@/lib/seo/flowTickers';
import { HM_COPY, HM_LOCALES, buildHeatmap, loadHeatmap, heatColor, pctText, type HmCell } from '@/lib/seo/heatmapPage';

type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/heatmap`;
const FLOW_SET = new Set<string>(FLOW_TICKERS as readonly string[]);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), t = HM_COPY[l], base = publicBase(), url = `${base}${path(l)}`;
  return {
    title: t.title, description: t.desc, robots: INDEX_ROBOTS,
    alternates: { canonical: url, languages: { ...Object.fromEntries(HM_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title: t.title, description: t.desc, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title: t.title, description: t.desc },
  };
}

const CSS = `
.hm{max-width:920px;margin:0 auto;padding:28px 16px 64px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}
.hm:lang(ja){word-break:normal}
.hm *{box-sizing:border-box}
.hm-k{font-size:12px;font-weight:800;color:#C2410C}
.hm h1{font-size:26px;line-height:1.3;font-weight:900;margin:6px 0 10px}
.hm h2{font-size:19px;font-weight:850;margin:32px 0 10px}
.hm h3{font-size:16px;font-weight:800;margin:16px 0 2px}
.hm-lead,.hm-a{font-size:15.5px;color:#3A424C;margin:0}
.hm-as{font-size:13px;color:#66707B;margin:6px 0 0}
.hm-sum{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:14.5px;margin:12px 0 0;font-variant-numeric:tabular-nums}
.hm-sum b{font-weight:800}
.hm .tp-share{display:flex;align-items:center;gap:10px;margin:12px 0 0}
.hm .tp-btn{display:inline-flex;align-items:center;gap:7px;min-height:44px;padding:0 16px;border:1px solid #CFC9BB;border-radius:12px;background:#fff;color:#17191E;font:inherit;font-size:14.5px;font-weight:800;cursor:pointer}
.hm .tp-btn:focus-visible{outline:2px solid #C2410C;outline-offset:1px}
.hm .tp-note{font-size:13px;color:#66707B}
.hm-s{margin:18px 0 0}
.hm-sh{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin:0 0 6px}
.hm-sh h2{font-size:15.5px;margin:0}
.hm-sh span{font-size:13px;color:#66707B;font-variant-numeric:tabular-nums;white-space:nowrap}
.hm-g{display:grid;grid-template-columns:repeat(12,1fr);gap:3px}
.hm-c{grid-column:span 3;min-height:58px;border-radius:6px;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-decoration:none;font-variant-numeric:tabular-nums;line-height:1.25}
.hm-c:nth-child(-n+3){grid-column:span 4}
.hm-c b{font-size:15px;font-weight:850}
.hm-c span{font-size:13px;font-weight:650}
a.hm-c:focus-visible{outline:2px solid #17191E;outline-offset:1px}
@media(min-width:720px){.hm-g{grid-template-columns:repeat(7,1fr)}.hm-c,.hm-c:nth-child(-n+3){grid-column:span 1;min-height:70px}}
.hm-app{margin:28px 0 0;padding:16px;border:1px solid #E7E3DA;border-radius:14px;background:#FAF8F3}
.hm-app b{display:block;font-size:17px;margin-bottom:10px}
.hm-app a{display:block;text-align:center;background:#17191E;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:13px 16px}
.hm-app p{font-size:13px;color:#66707B;text-align:center;margin:8px 0 0}
.hm-more a{display:block;font-size:15.5px;font-weight:700;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
.hm footer{font-size:12.5px;color:#66707B;margin-top:24px;border-top:1px solid #EEE9E0;padding-top:12px}
`;

export default async function HeatmapPublicPage({ params }: Props) {
  const l = toLoc((await params).locale), t = HM_COPY[l], base = publicBase();
  await markPageView('heatmap', l);
  const share = await readShareQuery();
  const v = buildHeatmap(await loadHeatmap(base));
  const tag = l === 'ko' ? 'ko-KR' : l === 'ja' ? 'ja-JP' : 'en-US';
  const day = new Intl.DateTimeFormat(tag, { month: l === 'en' ? 'short' : 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${v.date}T00:00:00Z`));
  const time = v.asOf ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' }).format(v.asOf) : '';
  const cell = (c: HmCell) => {
    const body = <><b>{c.t}</b><span>{pctText(c.p)}</span></>, style = { background: heatColor(c.p) };
    return FLOW_SET.has(c.t) ? <a key={c.t} className="hm-c" style={style} href={`/${l}/flow/${c.t}`}>{body}</a> : <div key={c.t} className="hm-c" style={style}>{body}</div>;
  };
  return (
    <main className="hm" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      {share.fromShare && <ShareLanding app="signum" surface="heat" locale={l} via={share.via} variant="card" />}
      <div className="hm-k">SIGNUM HQ</div>
      <h1>{t.h1}</h1>
      <p className="hm-lead">{t.lead}</p>
      <p className="hm-as">{v.measured ? (v.live ? t.live(time) : t.closed(day)) : t.none}</p>
      {v.measured > 0 && (
        <div className="hm-sum">
          <span><b>{t.sum(v.up, v.down)}</b></span>
          {v.top && <span>{t.best} <b>{v.top.t} {pctText(v.top.p)}</b></span>}
          {v.bottom && <span>{t.worst} <b>{v.bottom.t} {pctText(v.bottom.p)}</b></span>}
        </div>
      )}
      {v.measured > 0 && <TodayPicksShare path="heatmap" locale={l} label={t.share} copiedLabel={t.copied} title={t.h1} text={`${t.h1} · ${v.live ? t.live(time) : day} · ${t.sum(v.up, v.down)}`} />}
      {v.bands.map((b) => (
        <section key={b.id} className="hm-s">
          <div className="hm-sh"><h2>{b[l]}</h2><span>{t.avg} {pctText(b.avg)}</span></div>
          <div className="hm-g">{b.cells.map(cell)}</div>
        </section>
      ))}
      <div className="hm-app">
        <b>{t.appT}</b>
        <a href={`${base}/app?from=${share.fromShare ? `share&l=${l}` : 'seo_heatmap'}`} rel="noopener">{t.app}</a>
        <p>{t.appNote}</p>
      </div>
      <h2>{t.faqT}</h2>
      {t.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p className="hm-a">{a}</p></section>)}
      <h2>{t.more}</h2>
      <div className="hm-more">
        <a href={`/${l}/why`}>{t.links.why}</a>
        <a href={`/${l}/today`}>{t.links.today}</a>
        <a href={`/${l}/rankings`}>{t.links.rankings}</a>
        <a href={`/${l}/market-hours`}>{t.links.hours}</a>
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
        <a href={`/${l}/my-2026`}>{MY_COPY[l].link}</a>
      </div>
      <footer>{t.disc}</footer>
    </main>
  );
}
