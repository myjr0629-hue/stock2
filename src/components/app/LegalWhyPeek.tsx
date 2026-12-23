'use client';

// 안드 첫 실행 — 법적 고지 위에 «이 앱이 알려 주는 것» 한 줄(오늘 인기 종목이 움직인 확인된 이유).
// 고지·동의 문장·버튼은 그대로다. 동의 버튼은 화면 아래 고정이라 이 줄이 늦게 떠도 밀리지 않는다. 이유가 없거나 못 읽으면 아무것도 그리지 않는다.
import { useEffect, useState } from 'react';
import { readGateValue, type GateValue } from '@/lib/app/gateValue';
import { trackFunnel } from '@/lib/app/funnelBeacon';
import { etDateOf, isNonTradingDay } from '@/lib/marketCalendar';
import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import styles from './LegalWhyPeek.module.css';

const HEAD = { ko: '오늘 이 종목이 움직인 이유', en: 'Why this stock moved today', ja: 'この銘柄が今日動いた理由' } as const;
// 주말·휴장일에는 직전 거래일의 이유다
const HEAD_CLOSED = { ko: '이 종목이 움직인 이유', en: 'Why this stock moved', ja: 'この銘柄が動いた理由' } as const;

export function LegalWhyPeek({ loc }: { loc: 'ko' | 'en' | 'ja' }) {
  const [card, setCard] = useState<GateValue | null>(null);
  useEffect(() => {
    let alive = true;
    void readGateValue(loc).then((c) => {
      if (!alive || c?.kind !== 'whypop' || (c.expiresAt != null && c.expiresAt <= Date.now())) return;
      setCard(c);
      trackFunnel('onb_card', { src: 'onb_lwhy' });
    });
    return () => { alive = false; };
  }, [loc]);
  if (!card || card.locale !== loc) return null;
  return (
    <div className={styles.peek} data-legal-why="">
      <p className={styles.head}><AppTickerLogo symbol={card.ticker} size={22} /><b>{card.ticker}</b><span>{(isNonTradingDay(etDateOf(Date.now())) ? HEAD_CLOSED : HEAD)[loc]}</span></p>
      <p className={styles.text}><i role="img" aria-label="AI">✦ AI</i>{card.why}</p>
    </div>
  );
}
