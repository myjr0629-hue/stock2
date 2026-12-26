import { toLoc } from '@/lib/earningsWeek';
import { buildEarningsPageView, earningsPath, md, nameWithTicker } from '@/lib/seo/earningsPage';
import { canonicalShareClass } from '@/lib/tickerSymbol';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';

/** 종목 화면이 기다릴 수 있는 시간 — 넘으면 이번 요청은 링크 없이 낸다(읽기는 5분 메모라 다음 요청부터 바로 나온다) */
const WAIT_MS = 1200;

/**
 * 종목 화면 → 그 종목의 실적 화면. 색인하는 실적 화면이 있을 때만(사이트맵과 같은 판정).
 * 12/26: 실적 화면 420여 개가 구글에 «발견됨 · 아직 색인 안 됨»이었는데, 색인된 종목 화면에서 가는 링크가 하나도 없었다.
 */
export async function earningsLink(t: string, locale: string, nowMs: number = Date.now()) {
  const ticker = canonicalShareClass(t), l = toLoc(locale);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const snap = await Promise.race([
    readEarningsPageSnapshot(nowMs),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); }),
  ]).catch(() => null).finally(() => clearTimeout(timer));
  if (!snap) return null;
  const view = buildEarningsPageView(ticker, snap, nowMs);
  if (!view.indexable) return null;
  const name = nameWithTicker(ticker, l), next = view.next && view.next.phase !== 'done' ? view.next : null;
  const est = next && next.dateStatus !== 'confirmed' ? { en: ' (est.)', ko: ' (예정)', ja: '（予定）' }[l] : '';
  const text = {
    en: `${name} earnings date${next ? `: ${md(next.date, 'en')}${est}` : ' and past reactions'}`,
    ko: `${name} 실적 발표일${next ? ` ${md(next.date, 'ko')}${est}` : '과 발표 뒤 주가'}`,
    ja: `${name}の決算発表日${next ? ` ${md(next.date, 'ja')}${est}` : 'と発表後の株価'}`,
  }[l];
  return <p style={{ fontSize: 15, margin: '18px 0 0' }}>
    <a style={{ textDecoration: 'underline' }} href={earningsPath(l, ticker)}>{text} →</a>
  </p>;
}
