import type { Metadata } from 'next';
import type { Loc } from '@/lib/earningsWeek';
import { publicBase } from '@/lib/net/publicBase';
import { EP_LOCALES } from '@/lib/seo/earningsPage';
import { INDEX_ROBOTS } from '@/lib/seo/robots';

type Copy = { title: string; desc: string };

export function calculatorMetadata(l: Loc, { title, desc: description }: Copy, path: (locale: Loc) => string, locales = EP_LOCALES): Metadata {
  const base = publicBase(), url = base + path(l);
  return {
    title, description, robots: INDEX_ROBOTS,
    alternates: { canonical: url, languages: {
      ...Object.fromEntries(locales.map(x => [x, base + path(x)])),
      'x-default': base + path('en'),
    } },
    openGraph: { title, description, url, type: 'website', siteName: 'SIGNUM HQ' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export function calculatorSchema(l: Loc, c: Copy, url: string) {
  return {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: c.title, description: c.desc,
    url, inLanguage: l, applicationCategory: 'FinanceApplication',
    operatingSystem: 'Any', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
}
