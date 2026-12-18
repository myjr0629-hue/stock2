import { ImageResponse } from 'next/og';
import type { Loc } from '@/lib/earningsWeek';
import { loadCardFonts, type OgFont } from '@/lib/invite/ogFonts';
import {
  EP_COPY, actualText, buildEarningsPageView, companyNames, expectedText, isEarningsPageTicker,
  longDate, toLoc, type EarningsPageView, type EpCalendarRow,
} from '@/lib/seo/earningsPage';
import { readEarningsPageSnapshot } from '@/services/earningsPageService';

// page.tsx와 같은 동적 렌더. 신선도와 동시 읽기 병합은 저장본 서비스(5분)가 담당한다.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'SIGNUM HQ — Earnings';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const C = { bg: '#0B0E14', title: '#F4F1E8', label: '#8B92A5', value: '#D2D8E4', accent: '#F59E4B', foot: '#566074' };

function when(row: Pick<EpCalendarRow, 'date' | 'hour' | 'etTime'>, l: Loc) {
  // ★관문 12180344: 회사가 시각을 밝힌 경우(etTime)만 장전·장후를 붙인다 — 공급사 추정 BMO/AMC 를 단정하지 않는다.
  const slot = row.etTime && (row.hour === 'amc' || row.hour === 'bmo') ? row.hour.toUpperCase() : '';
  if (!row.etTime) return longDate(row.date, l) + ' (ET)';   // 시각 미확정 — 날짜만
  return [longDate(row.date, l), row.etTime ? `${row.etTime} ET` : 'ET', slot].filter(Boolean).join(' · ');
}

/** ET 날짜 'YYYY-MM-DD' 가 지금부터 7일 안의 과거인가(그날 포함) */
function recentResult(date: string, nowMs: number): boolean {
  const t = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(t)) return false;
  const days = (nowMs - t) / 86_400_000;
  return days >= 0 && days <= 8;
}

function cardOf(view: EarningsPageView, l: Loc) {
  const { ticker, next, implied, history } = view;
  const c = EP_COPY[l];
  // 오늘 발표 직후에는 지난 분기 채점을 붙이지 않는다. 다음 분기 일정만 있으면 채점과 날짜를 분리한다.
  const pending = next?.phase === 'done';
  // 12/19 발표 뒤 7일 동안은 다음 분기 예상폭이 있어도 직전 «예상 vs 실제»를 먼저 보여 준다(결과 공유 글의 카드가 다음 일정만 보이던 문제 — MU 12/17).
  const recent = !!history[0] && recentResult(history[0].date, Date.now());
  const last = !pending && (!implied || recent) ? history[0] : null;
  if (!next && !last) return null;
  const schedule = next ? when(next, l) + (next.dateStatus === 'confirmed' ? '' : c.estTag) : '';
  const name = companyNames(ticker)?.[l];
  return {
    kicker: c.kicker,
    name: name?.toUpperCase() === ticker ? '' : name,
    date: last ? when(last, l) : schedule,
    expected: last ? expectedText(last.expectedPct) : implied ? expectedText(implied.pct) : '',
    expectedLabel: last ? c.col.expected : c.moveT,
    actual: last ? actualText(last.actualPct, last.expectedPct) : '',
    actualLabel: c.col.actual,
    // 발표 완료 판정은 미확정 시각에서 이를 수 있어 공유 이미지에는 «발표됨»을 쓰지 않는다(관문 12180344).
    note: !pending && last && next ? c.followingLine(schedule) : '',
  };
}

function render(ticker: string, card: ReturnType<typeof cardOf>, fonts: OgFont[] = []) {
  const hero = !!card?.expected;
  return new ImageResponse(
    <div style={{
      width: '1200px', height: '630px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
      backgroundColor: C.bg, padding: '38px 68px 34px', fontFamily: 'Card, sans-serif',
      backgroundImage: 'radial-gradient(ellipse 90% 70% at 85% 5%, rgba(245,158,75,0.14), transparent 55%)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
        <div style={{ width: '10px', height: '10px', borderRadius: '5px', backgroundColor: C.accent }} />
        <div style={{ display: 'flex', fontSize: '20px', fontWeight: 700, letterSpacing: '0.14em', color: C.accent }}>
          {card ? `SIGNUM HQ · ${card.kicker}` : 'SIGNUM HQ'}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center', gap: hero ? '10px' : '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '22px' }}>
          <div style={{ display: 'flex', fontSize: hero ? '80px' : '104px', fontWeight: 700, color: C.title, lineHeight: 1 }}>{ticker}</div>
          {card?.name ? <div style={{ display: 'flex', fontSize: '28px', fontWeight: 700, color: C.value }}>{card.name}</div> : null}
        </div>
        <div style={{ display: 'flex', fontSize: card ? '38px' : '54px', fontWeight: 700, color: C.value, lineHeight: 1.15 }}>
          {card?.date ?? 'Earnings'}
        </div>
        {card?.actual ? (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '30px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div style={{ display: 'flex', fontSize: '24px', fontWeight: 700, color: C.label }}>{card.expectedLabel}</div>
              <div style={{ display: 'flex', fontSize: '80px', fontWeight: 700, color: C.accent, lineHeight: 1 }}>{card.expected}</div>
            </div>
            <div style={{ display: 'flex', fontSize: '34px', fontWeight: 700, color: C.label, paddingBottom: '12px' }}>vs</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div style={{ display: 'flex', fontSize: '24px', fontWeight: 700, color: C.label }}>{card.actualLabel}</div>
              <div style={{ display: 'flex', fontSize: '80px', fontWeight: 700, color: C.title, lineHeight: 1 }}>{card.actual}</div>
            </div>
          </div>
        ) : card?.expected ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
            <div style={{ display: 'flex', fontSize: '84px', fontWeight: 700, color: C.accent, lineHeight: 1 }}>{card.expected}</div>
            <div style={{ display: 'flex', fontSize: '30px', fontWeight: 700, color: C.value }}>{card.expectedLabel}</div>
          </div>
        ) : null}
        {card?.note ? <div style={{ display: 'flex', fontSize: '20px', color: C.label }}>{card.note}</div> : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: '20px', color: C.foot }}>signumhq.com</div>
    </div>,
    // ★12/18 관문 12180349: 글꼴 요청 폭주는 공용 ogFonts(기존 경로) 문제 — 공용은 그대로 두고, 이 카드는 CDN 30분 캐시로 재생성 자체를 줄인다.
    { ...size, fonts: fonts.length ? fonts : undefined, headers: { 'Cache-Control': 'public, max-age=0, s-maxage=1800, stale-while-revalidate=600' } },
  );
}

export default async function EarningsOg({ params }: { params: Promise<{ locale: string; symbol: string }> }) {
  const { locale, symbol } = await params;
  const ticker = /^[a-z]{1,5}(?:-b)?$/i.test(symbol) ? symbol.toUpperCase() : '';
  try {
    const now = Date.now();
    const view = isEarningsPageTicker(ticker)
      ? buildEarningsPageView(ticker, await readEarningsPageSnapshot(now), now) : null;
    const l = toLoc(locale);
    let card = view && cardOf(view, l);
    const glyphs = [ticker, ...Object.values(card ?? {}), 'SIGNUM HQ · signumhq.com vs'].join(' ');
    const { fonts, cjk } = await loadCardFonts(card ? l : 'en', glyphs);
    if (view && card && l !== 'en' && !cjk) card = cardOf(view, 'en');
    // ImageResponse는 본문을 읽을 때 글꼴 파싱·렌더 오류가 날 수 있다.
    const image = render(ticker, card, fonts);
    return new Response(await image.arrayBuffer(), { headers: image.headers });
  } catch {
    return render(ticker, null);
  }
}
