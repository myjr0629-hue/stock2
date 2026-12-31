// /[locale]/my-2026 — 「내 종목 2026 성적표」. 종목을 고르면 평균 등락률·S&P 500 안의 위치·공유 카드. 저장 자료만, 입력은 주소에만 남는다. (2026-12-27)
import { WhyAppBar } from '@/components/seo/WhyAppBar';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { WASH_COPY, washSalePath } from '@/lib/seo/washSaleCopy';
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EP_LOCALES, toLoc } from '@/lib/seo/earningsPage';
import { RANK_CSS } from '@/lib/seo/rankPageCss';
import { SP_COPY, dayText, moveText } from '@/lib/seo/yearReturns';
import { KR_COPY } from '@/lib/seo/koreaHoldings';
import { MY_COPY, MY_MAX, MY_POPULAR, myCard, myName, myOptions, parsePicks } from '@/lib/seo/my2026';
import { Picker, ShareButtons } from './Picker';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ locale: string }>; searchParams: Promise<{ t?: string | string[]; s?: string | string[] }> };
const path = (l: string) => `/${l}/my-2026`;

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const l = toLoc((await params).locale), c = MY_COPY[l], base = publicBase(), url = `${base}${path(l)}`, card = myCard(parsePicks((await searchParams).t));
  const q = card ? `?t=${card.picks.map((p) => p.t).join(',')}` : '';
  const title = card ? `${c.h1}: ${moveText(card.avg)}` : c.title, description = card ? `${c.beat(card.beat)}${l === 'ja' ? '。' : '. '}${c.lead}` : c.desc, image = `${url}/og${q}`;
  return {
    title, description, ...(card ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: url, languages: { ...Object.fromEntries(EP_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title, description, url: `${url}${q}`, type: 'website', siteName: 'SIGNUM HQ', images: [{ url: image, width: 1200, height: 630, alt: c.h1 }] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

const CSS = `
.my-l,.my-l2{display:block;font-size:14px;font-weight:800;margin:20px 0 8px}
.my-l2{color:#66707B;font-size:13px;margin-top:10px}
.my-chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.my-chips button{min-height:40px;padding:8px 13px;border-radius:999px;border:1px solid #D9D3C7;background:#fff;color:#17191E;font:inherit;font-size:14px;font-weight:750;cursor:pointer}
.my-chips .on{background:#17191E;color:#fff;border-color:#17191E}
.my-row{display:flex;gap:8px}
.my-row input{flex:1;min-width:0;min-height:48px;padding:10px 14px;border:1px solid #BDB6A8;border-radius:12px;background:#fff;color:#17191E;font:inherit;font-size:16px}
.my-row button{min-height:48px;padding:0 18px;border-radius:12px;border:1px solid #17191E;background:#fff;color:#17191E;font:inherit;font-size:15px;font-weight:800;cursor:pointer;white-space:nowrap}
.mv .my-msg{font-size:13.5px;color:#B42318;min-height:22px;margin-top:4px}
.my-go{width:100%;min-height:52px;margin-top:12px;border:0;border-radius:12px;background:#C2410C;color:#fff;font:inherit;font-size:16.5px;font-weight:850;cursor:pointer}
.my-go:disabled{background:#E3DED3;color:#66707B;cursor:default}
.my-card{margin:22px 0 0;border:1px solid #E7E3DA;border-radius:16px;background:#FAF8F3;padding:20px 18px}
.my-tier{font-size:15px;font-weight:850;color:#C2410C}
.my-big{font-size:52px;line-height:1.1;font-weight:900;font-variant-numeric:tabular-nums;margin:12px 0 6px}
.mv .my-cap{font-size:13.5px;color:#66707B}
.mv .my-beat{font-size:17px;font-weight:800;color:#17191E;margin-top:12px}
.my-card table{margin-top:14px}
.my-card td{font-size:15.5px;font-weight:750}
.my-share{display:flex;gap:8px;margin-top:14px}
.my-share>*{flex:1;display:flex;align-items:center;justify-content:center;min-height:50px;border-radius:12px;font:inherit;font-size:15.5px;font-weight:850;text-decoration:none;cursor:pointer;border:1px solid #17191E;background:#fff;color:#17191E}
.my-share>button{background:#17191E;color:#fff}
.my-own{display:flex;align-items:center;justify-content:center;min-height:52px;margin-top:14px;border-radius:12px;background:#C2410C;color:#fff;font-weight:850;text-decoration:none}
.mv :focus-visible{outline:2px solid #C2410C;outline-offset:2px}
`;

export default async function My2026Page({ params, searchParams }: P) {
  const l = toLoc((await params).locale), q = await searchParams, c = MY_COPY[l], base = publicBase();
  const picks = parsePicks(q.t), card = myCard(picks), shared = !!card && q.s === '1';
  await markPageView(shared ? 'my_2026_shared' : card ? 'my_2026_result' : 'my_2026', l);
  const list = card?.picks.map((p) => p.t) ?? [];
  const app = (
    <div className="mv-app">
      <b>{c.appT}</b>
      <a href={`${base}/app?from=${shared ? 'my2026_shared' : 'my2026'}&l=${l}`} rel="nofollow noopener">{c.app}</a>
      <p>{c.appNote}</p>
    </div>
  );
  return (
    <main className="mv" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: RANK_CSS + CSS }} />
      <div className="mv-k">SIGNUM HQ</div>
      <h1>{c.h1}</h1>
      <p>{shared ? c.shared : c.lead}</p>

      {card && <>
        <section className="my-card" aria-label={c.h1}>
          <div className="my-tier">{c.tiers[card.tier]}</div>
          <div className="my-big">{moveText(card.avg)}</div>
          <p className="my-cap">{c.avg} · {c.asOf(dayText(card.asOf, l), card.full)}</p>
          <p className="my-beat">{c.beat(card.beat)}</p>
          <p className="my-cap">S&P 500 ETF (SPY) {moveText(card.spy)}</p>
          <table><tbody>{card.picks.map((p) => <tr key={p.t}><td>{p.t}{myName(p.t, l) !== p.t && <small>{myName(p.t, l)}</small>}</td><td>{moveText(p.pct)}</td></tr>)}</tbody></table>
          {card.unknown.length > 0 && <p className="note">{c.unknown(card.unknown.join(', '))}</p>}
        </section>
        {shared
          ? <a className="my-own" href={path(l)}>{c.own}</a>
          : <ShareButtons url={`${base}${path(l)}?t=${list.join(',')}&s=1`} text={c.shareText(moveText(card.avg), card.beat)} image={`${path(l)}/og?t=${list.join(',')}&sq=1`} c={{ share: c.share, copied: c.copied, save: c.save }} />}
        {app}
      </>}

      {!shared && <Picker action={path(l)} options={myOptions(l)} popular={MY_POPULAR[l]} initial={list} limit={MY_MAX}
        c={{ pick: c.pick, ph: c.ph, add: c.add, make: c.make, popular: c.popular, remove: c.remove, none: c.none, max: c.max }} />}
      {!card && app}

      <h2>{c.howT}</h2>
      <p>{c.how}</p>
      <div className="mv-more" style={{ marginTop: 20 }}>
        <a href={`/${l}/korean-investors-2026`}>{KR_COPY[l].link}</a>
        <a href={averagePricePath(l)}>{AVG_COPY[l].link}</a>
        <a href={stockProfitPath(l)}>{PROFIT_COPY[l].link}</a>
        {l === 'en' && <a href={washSalePath(l)}>{WASH_COPY[l].link}</a>}
        <a href={`/${l}/sp500-stocks-2026`}>{SP_COPY[l].link}</a>
      </div>
      <footer>{c.disc}</footer>
      <WhyAppBar l={l} from={shared ? 'my2026_shared' : 'my2026'} />
    </main>
  );
}
