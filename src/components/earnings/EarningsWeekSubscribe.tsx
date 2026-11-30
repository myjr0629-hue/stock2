import { SeoStoreLinks } from '../seo/SeoStoreLinks';
import type { Loc } from '../../lib/earningsWeek';

const COPY: Record<Loc, { title: string; subscribe: string }> = {
  ko: { title: '매주 월요일, 이번 주 실적 예상 변동폭을 메일로', subscribe: 'Substack 구독하기' },
  en: { title: "Get this week's expected earnings moves every Monday", subscribe: 'Subscribe on Substack' },
  ja: { title: '毎週月曜、今週の決算想定変動幅をメールで', subscribe: 'Substackを購読' },
};

export function EarningsWeekSubscribe({ locale }: { locale: Loc }) {
  const c = COPY[locale];
  return (
    <section className="ew-subscribe" aria-labelledby="ew-subscribe-title">
      <h2 id="ew-subscribe-title">{c.title}</h2>
      <div className="ew-subscribe-actions">
        <a className="ew-subscribe-link" href="https://signumhq.substack.com/">{c.subscribe}</a>
        <SeoStoreLinks locale={locale} />
      </div>
    </section>
  );
}
