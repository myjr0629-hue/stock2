'use client';

import { useLayoutEffect, useRef } from 'react';
import Calculator from '@/app/[locale]/tools/average-price/Calculator';
import type { WlLocale } from '@/lib/app/watchlistInsights';
import { wlUI } from '@/lib/app/watchlistUI';
import { wlCopy } from './copy';
import ws from './watchlist.module.css';
import s from './AverageCalcButton.module.css';

const copy = {
  ko: { title: '평단가 계산기', hint: '보유 수량·평단가와 추가 매수 가격·수량을 넣으면 새 평단가가 나옵니다.' },
  en: { title: 'Average price calculator', hint: 'Enter your shares held, average cost, and the price and quantity of each new purchase to see your new average cost.' },
  ja: { title: '平均取得単価の計算', hint: '保有株数と平均取得単価、買い増しの価格と株数を入力すると、新しい平均取得単価が表示されます。' },
};

type Props = {
  loc: WlLocale;
  done: string;
  className: string;
  rows: readonly { t: string; rt?: { price?: number | null } }[];
};

export default function AverageCalcButton({ loc, done, className, rows }: Props) {
  const { title, hint } = copy[loc];
  // 칩 순서는 열 때 고정하고, 가격은 칩을 누른 순간의 목록에서만 읽는다.
  const latest = useRef(rows);
  useLayoutEffect(() => { latest.current = rows; }, [rows]);

  function open(trigger: HTMLButtonElement) {
    const symbols = rows.slice(0, 8).map(row => row.t);
    // 계산기 본문은 목록 화면에서 제공해 다른 앱 화면의 공용 번들에 넣지 않는다.
    wlUI.openSheet({
      kind: 'averageCalc',
      render: (titleId, close) => <>
        <div className={ws.shHd}>
          <div className={ws.tt}><b id={titleId} tabIndex={-1}>{title}</b></div>
          <button type="button" className={ws.done} onClick={close}>{done}</button>
        </div>
        <div className={s.body}>
          <Calculator locale={loc} app={{
            hint,
            renderChips: (ticker, pick) => symbols.length > 0 && (
              <div className={s.chips} role="group" aria-label={wlCopy(loc).myList} data-nodrag>
                {symbols.map(symbol => (
                  <button key={symbol} type="button" aria-pressed={symbol === ticker}
                    className={`${ws.paQ} ${symbol === ticker ? ws.paQOn : ''}`}
                    onClick={() => pick(symbol, latest.current.find(row => row.t === symbol)?.rt?.price)}>
                    {symbol}
                  </button>
                ))}
              </div>
            ),
          }} />
        </div>
      </>,
    }, trigger);
    void import('@/lib/app/funnelBeacon').then(m => m.trackFunnel('avgcalc_open', { src: 'app' })).catch(() => {});
  }

  return (
    <div className={s.entry}>
      <button type="button" className={className} aria-haspopup="dialog" onClick={e => open(e.currentTarget)}>{title}</button>
    </div>
  );
}
