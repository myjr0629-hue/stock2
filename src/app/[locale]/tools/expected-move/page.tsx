// /[locale]/tools/expected-move — 예상 변동폭 계산기. 공개·색인 대상. 입력값만 쓰므로 시세·공급사 호출이 없다. (2026-12-26)
import type { Metadata } from 'next';
import { publicBase } from '@/lib/net/publicBase';
import { INDEX_ROBOTS } from '@/lib/seo/robots';
import { toLoc } from '@/lib/earningsWeek';
import { AVG_COPY, averagePricePath } from '@/lib/seo/averagePriceCopy';
import { PROFIT_COPY, stockProfitPath } from '@/lib/seo/stockProfitCopy';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { EM_COPY, EM_LOCALES } from '@/lib/seo/expectedMoveTool';
import { opexLink } from '@/lib/seo/macroDates2027';
import Calculator from './Calculator';

type Props = { params: Promise<{ locale: string }> };
const path = (l: string) => `/${l}/tools/expected-move`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const l = toLoc((await params).locale), t = EM_COPY[l], base = publicBase(), url = `${base}${path(l)}`;
  return {
    title: t.title, description: t.desc, robots: INDEX_ROBOTS,
    alternates: { canonical: url, languages: { ...Object.fromEntries(EM_LOCALES.map((x) => [x, `${base}${path(x)}`])), 'x-default': `${base}${path('en')}` } },
    openGraph: { title: t.title, description: t.desc, url, type: 'website', siteName: 'SIGNUM HQ', images: [`${base}/og-brand.png`] },
    twitter: { card: 'summary_large_image', title: t.title, description: t.desc, images: [`${base}/og-brand.png`] },
  };
}

const CSS = `
.em{max-width:720px;margin:0 auto;padding:28px 16px 64px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}
.em:lang(ja){word-break:normal}
.em *{box-sizing:border-box}
.em-k{font-size:12px;font-weight:800;color:#C2410C}
.em h1{font-size:26px;line-height:1.3;font-weight:900;margin:6px 0 14px}
.em h2{font-size:19px;font-weight:850;margin:32px 0 10px}
.em h3{font-size:16px;font-weight:800;margin:16px 0 2px}
.em-lead,.em-a{font-size:15.5px;color:#3A424C;margin:0}
.em-note{font-size:13px;color:#66707B;margin:14px 0 0}
.em-card{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:16px;margin:14px 0 0}
.em-card h2{font-size:17px;margin:0 0 8px}
.em-card label{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14.5px;padding:5px 0}
.em-card input{width:112px;flex-shrink:0;min-height:44px;border:1px solid #CFC9BB;border-radius:10px;padding:8px 12px;background:#fff;color:#17191E;font-size:16px;font-weight:700;text-align:right;font-variant-numeric:tabular-nums}
.em-card input:focus-visible{outline:2px solid #C2410C;outline-offset:1px}
.em-out{border-top:1px solid #E1DCCF;margin-top:10px;padding-top:12px;font-variant-numeric:tabular-nums}
.em-out span{display:block;font-size:12.5px;font-weight:700;color:#66707B}
.em-out strong{display:block;font-size:23px;font-weight:900;line-height:1.3;margin:0 0 8px}
.em-out b{font-size:16px}
.em-out p{margin:0;font-size:14.5px;color:#9A3412}
.em-app{margin:28px 0 0;padding:16px;border:1px solid #E7E3DA;border-radius:14px;background:#FAF8F3}
.em-app b{display:block;font-size:17px;margin-bottom:10px}
.em-app a{display:block;text-align:center;background:#17191E;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:13px 16px}
.em-app p{font-size:13px;color:#66707B;text-align:center;margin:8px 0 0}
.em-more a{display:block;font-size:15.5px;font-weight:700;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
.em footer{font-size:12.5px;color:#66707B;margin-top:24px;border-top:1px solid #EEE9E0;padding-top:12px}
`;

export default async function ExpectedMovePage({ params }: Props) {
  const l = toLoc((await params).locale), t = EM_COPY[l], base = publicBase();
  await markPageView('tools', l);
  const ld = {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: t.h1, description: t.desc, url: `${base}${path(l)}`, inLanguage: l,
    applicationCategory: 'FinanceApplication', operatingSystem: 'Any', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
  return (
    <main className="em" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div className="em-k">SIGNUM HQ</div>
      <h1>{t.h1}</h1>
      <p className="em-lead">{t.lead}</p>
      <Calculator locale={l} />
      <div className="em-app">
        <b>{t.appT}</b>
        <a href={`${base}/app?from=seo_tool_expectedmove`} rel="noopener">{t.app}</a>
        <p>{t.appNote}</p>
      </div>
      <h2>{t.faqT}</h2>
      {t.faq.map(([q, a]) => <section key={q}><h3>{q}</h3><p className="em-a">{a}</p></section>)}
      <h2>{t.more}</h2>
      <div className="em-more">
        <a href={averagePricePath(l)}>{AVG_COPY[l].title}</a>
        <a href={stockProfitPath(l)}>{PROFIT_COPY[l].title}</a>
        <a href={`/${l}/earnings-week`}>{t.links.earnings}</a>
        <a href={`/${l}/learn/earnings-expected-move`}>{t.links.concept}</a>
        {opexLink(l) && <a href={`/${l}/learn/options-expiration-dates-2027`}>{t.links.opex}</a>}
      </div>
      <footer>{t.disc}</footer>
    </main>
  );
}
