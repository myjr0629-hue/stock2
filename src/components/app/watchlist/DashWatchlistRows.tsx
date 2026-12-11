'use client';

import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import { fmtPrice, fmtSignedPct, type WlLocale } from '@/lib/app/watchlistInsights';
import { FlashPrice } from '@/components/ui/PriceDisplay';
import { useStarLongPress, lpRowClass } from './useLongPress';
import { useWatchlistData, wlTickerName } from './useWatchlistData';
import s from './watchlist.module.css';

export default function DashWatchlistRows({ top, loc, surf, goAll }: {
  top: string[];
  loc: WlLocale;
  surf: string;
  goAll: () => void;
}) {
  const data = useWatchlistData(top);
  const lp = useStarLongPress();
  const pxSkel = <><i className={`${s.dSk} ${s.dSkPx}`} /><i className={`${s.dSk} ${s.dSkP}`} /></>;
  return (
    <div className={`${surf} ${s.dSurf} ${s.dRows}`}>
      {top.map((x) => {
        const rt = data.rows[x];
        const ch = rt?.changePct ?? null;
        const dir = ch == null ? s.flat : ch > 0 ? s.up : ch < 0 ? s.dn : s.flat;
        // 이름 공급원은 목록·편집 목록과 같다(이름표 → 실적 브리프 이름 · A14)
        const name = wlTickerName(x, loc);
        const wait = !rt && data.pending;
        const px = rt?.price ? fmtPrice(rt.price) : null;
        // 목록이 오래됐거나(요청 실패 중) 이 행만 옛 값을 붙들었으면 흐리게(E4)
        const dim = data.stale || data.isRowStale(x) ? s.dStale : '';
        return (
          <button key={x} type="button" className={`${s.dRow} ${lpRowClass}`}
            // 레이블이 행 전체의 이름이 된다 — 보이는 가격·등락도 같이 읽히게 싣는다(예전엔 티커·이름만 읽혀 가격이 가려졌다 · B10)
            aria-label={[`${x}${name ? ` ${name}` : ''}`, px, ch != null ? fmtSignedPct(ch, 2) : null].filter(Boolean).join(', ')}
            // 누름 신호는 햅틱 한 번 — 앱 레이아웃이 모든 버튼 클릭에 Light 한 번을 이미 낸다(layout.tsx · 네이티브만). 여기서 또 부르면 두 번이다
            // 행을 누르면 «내 종목» 화면으로 — 종목 상세(cmd)는 그 목록 안에서 누른다(대표 9/30 «카드 → 내 종목 → 종목» 순서)
            onClick={goAll}
            {...lp(x, { name, price: rt?.price ?? null, changePct: ch })}>
            <AppTickerLogo symbol={x} size={18} />
            <b className={s.dT}>{x}</b>
            <span className={s.dN}>{name}</span>
            {wait ? pxSkel : (
              <>
                {/* 값이 바뀌면 공용 반짝임(usePriceFlash — FlashPrice) */}
                {px && rt?.price ? <FlashPrice className={`${s.dPx} ${dim}`} value={rt.price}>{px}</FlashPrice>
                  : <span className={`${s.dPx} ${dim}`}>—</span>}
                <b className={`${s.dP} ${dir} ${dim}`}>{ch != null ? fmtSignedPct(ch, 2) : ''}</b>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
