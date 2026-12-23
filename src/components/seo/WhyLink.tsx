import { toLoc } from '@/lib/earningsWeek';
import { mdName } from '@/lib/seo/earningsPage';
import { recentMove, whyHeading, whyPath } from '@/lib/seo/whyPage';
import { canonicalShareClass } from '@/lib/tickerSymbol';
import { isWhyTicker, readWhyPage } from '@/services/whyPageService';

export async function whyLink(t: string, locale: string) {
  const ticker = canonicalShareClass(t), l = toLoc(locale);
  if (!isWhyTicker(ticker)) return null;
  const view = await readWhyPage(ticker, 'link');
  if (!view.modified) return null;
  const { title } = whyHeading(view, l);
  return <p style={{ fontSize: 15, margin: '12px 0' }}>
    <a style={{ textDecoration: 'underline' }} href={whyPath(l, ticker)}>
      {title}{!view.current && !recentMove(view) && ' · ' + mdName(view.history[0].date, l)} →
    </a>
  </p>;
}
