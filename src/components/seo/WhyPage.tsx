import type { ReactNode } from 'react';
import type { Loc } from '@/lib/earningsWeek';
import { publicBase } from '@/lib/net/publicBase';
import { EP_LOCALES } from '@/lib/seo/earningsPage';
import { whyPath, WHY_COPY, type Heading } from '@/lib/seo/whyPage';

const css = `
.why{box-sizing:border-box;width:100%;max-width:800px;margin:0 auto;padding:28px 16px 76px;background:#fff;color:#17191e;font:16px/1.6 Pretendard,system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}
.why *{box-sizing:border-box}
.why a{color:#075985;text-decoration:underline;text-underline-offset:3px}
.why nav{font-size:13px;margin-top:24px}
.why nav a{display:inline-block;padding:8px 14px 8px 0}
.why nav a[aria-current]{font-weight:800;color:#17191e;text-decoration:none}
.why .kicker{color:#b53f0f;font-weight:800;font-size:13px;letter-spacing:.04em;text-decoration:none}
.why h1{font-size:26px;line-height:1.3;letter-spacing:-.02em;margin:7px 0 12px;font-weight:900;text-wrap:balance}.why h1:lang(ko){word-break:keep-all}
.why .lead{font-size:17px;line-height:1.6;margin:0 0 18px}
.why .quote{border:1px solid #e7e3da;background-color:#faf8f3;border-radius:14px;padding:14px 16px;font-variant-numeric:tabular-nums}
.why .number{font-size:25px;font-weight:850;line-height:1.4}
.why strong{font-weight:800}
.why small,.why footer{display:block;font-size:13px;color:#55606b;line-height:1.55}
.why h2{font-size:18px;font-weight:850;line-height:1.4;margin:26px 0 10px}
.why ul,.why dl{margin:0;padding:0;list-style:none}
.why li{padding:12px 0;border-bottom:1px solid #e7e3da;font-size:15px}
.why li:first-child{border-top:1px solid #e7e3da}
.why li small{margin:4px 0}
.why p{margin:6px 0}
.why .quote p{font-size:14px}
.why summary{cursor:pointer;color:#075985;font-size:14px}
.why .cta{display:block;margin:22px 0;padding:14px;background-color:#bd420f;color:#fff;border-radius:12px;text-align:center;text-decoration:none;font-weight:800}
.why .cta small{color:#ffe8dd;font-size:12.5px;font-weight:500;margin-top:2px}
.why dt{font-size:15px;font-weight:700;margin-top:12px}
.why dd{margin:2px 0 0;font-size:14px;color:#475361}
.why footer{border-top:1px solid #e7e3da;margin-top:16px;padding-top:14px}
@media(min-width:760px){.why{padding:40px 32px 76px}.why h1{font-size:34px}.why .lead{font-size:19px}}
`;

export type Questions = [string, string][];
export function WhyPage({ l, ticker, shareVia, heading, modified, published, top, faq = [], children }: {
  l: Loc; ticker?: string; shareVia?: 'ios' | 'android' | 'web' | 'na'; heading: Heading; modified: number | null; /** 지금 보여 주는 이유가 확인된 시각 — 있을 때만 글(Article)로 표시한다 */ published?: number | null; /** 제목 바로 아래(첫 문장 앞) */ top?: ReactNode; faq?: Questions; children: ReactNode;
}) {
  const c = WHY_COPY[l];
  const url = publicBase() + whyPath(l, ticker);
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': url + '#page', name: heading.title, description: heading.description, url, inLanguage: l,
      isAccessibleForFree: true, ...(modified && { dateModified: new Date(modified).toISOString() }) },
    ...(published ? [{ '@type': 'Article', '@id': url + '#article', headline: heading.title, description: heading.description, inLanguage: l,
      datePublished: new Date(published).toISOString(), dateModified: new Date(Math.max(published, modified ?? 0)).toISOString(),
      image: [url + '/opengraph-image'], mainEntityOfPage: { '@id': url + '#page' },
      author: { '@type': 'Organization', name: 'SIGNUM HQ', url: publicBase() }, publisher: { '@type': 'Organization', name: 'SIGNUM HQ', url: publicBase() } }] : []),
    ...(faq.length ? [{ '@type': 'FAQPage', '@id': url + '#faq', inLanguage: l,
      mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }] : []),
  ] };
  return <main className="why" lang={l} data-indexable={modified ? '1' : '0'}>
    <style dangerouslySetInnerHTML={{ __html: css }} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
    <a className="kicker" href={ticker ? whyPath(l) : '/' + l}>SIGNUM HQ{ticker && ' · ' + c.hub}</a>
    {/* 일본어는 낱말 가운데서 줄이 바뀌므로 «なぜ下がった？»를 한 덩어리로 둔다 */}
    <h1>{heading.title.split(/(なぜ[^？]*？)/).map((s, i) => i % 2 ? <span key={i} style={{ display: 'inline-block' }}>{s}</span> : s)}</h1>
    {top}
    <p className="lead">{heading.description}</p>
    {children}
    {faq.length > 0 && <section><h2>{c.faq}</h2><dl>{faq.map(([q, a]) =>
      <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl></section>}
    <nav aria-label="Language">{EP_LOCALES.map(x => <a key={x} href={whyPath(x, ticker) + (shareVia ? '?from=share_why&via=' + shareVia : '')} hrefLang={x}
      aria-current={x === l ? 'page' : undefined}>{{ ko: '한국어', en: 'English', ja: '日本語' }[x]}</a>)}</nav>
    <footer>{c.note}</footer>
  </main>;
}
