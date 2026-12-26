import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WhyPage } from '@/components/seo/WhyPage';
import { toLoc } from '@/lib/earningsWeek';
import { markPageView } from '@/lib/marketing/pageViewMark';
import { publicBase } from '@/lib/net/publicBase';
import { WHY_BUSINESS_COPY, WHY_BUSINESS_PATH } from '@/lib/seo/whyBusiness';
import { WHY_COPY, whyMetadata, whyPath } from '@/lib/seo/whyPage';

type Props = { params: Promise<{ locale: string }> };
// 문구를 고치면 함께 바꾼다
const UPDATED = Date.parse('2026-12-26T00:00:00Z');

async function load({ params }: Props) {
  const { locale } = await params;
  const l = toLoc(locale);
  if (locale !== l) notFound();
  const c = WHY_BUSINESS_COPY[l];
  return { l, c, heading: { title: c.title, description: c.description } };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { l, heading } = await load(props);
  const base = whyMetadata(l, heading, true, WHY_BUSINESS_PATH);
  // 전용 그림이 없어 시장 화면의 그림을 함께 쓴다
  const images = [{ url: publicBase() + whyPath(l, 'market') + '/opengraph-image', width: 1200, height: 630 }];
  return { ...base, openGraph: { ...base.openGraph, images }, twitter: { ...base.twitter, images } };
}

export default async function WhyBusiness(props: Props) {
  const { l, c, heading } = await load(props);
  await markPageView('biz', l);
  const mail = 'mailto:contact@signumhq.com?subject=' + encodeURIComponent(c.subject);
  return <WhyPage l={l} ticker={WHY_BUSINESS_PATH} heading={heading} modified={UPDATED} faq={c.faq}>
    <section className="quote">
      <strong>{c.sampleH}</strong>
      <p>{c.sample}</p>
      <small>{c.sampleSource}</small>
    </section>
    <a className="cta" href={mail}>{c.cta} →<small>{c.ctaSub}</small></a>
    <section><h2>{c.getH}</h2><ul>{c.get.map(x => <li key={x}>{x}</li>)}</ul></section>
    <section><h2>{c.priceH}</h2><ul>{c.plans.map(([name, price, what]) =>
      <li key={name}><strong>{name} · {price}</strong><p>{what}</p></li>)}</ul>
      <p>{c.terms}</p></section>
    <p><a href={mail}>contact@signumhq.com</a></p>
    <p><a href={whyPath(l)}>{WHY_COPY[l].hub}</a></p>
    <small>SIGNUM HQ, LLC · 131 Continental Dr Ste 305, Newark, DE 19713, USA</small>
  </WhyPage>;
}
