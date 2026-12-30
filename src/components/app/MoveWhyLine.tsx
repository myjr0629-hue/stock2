'use client';
// «왜 움직였나» 한 줄 — 근거 기사로 확인된 이유가 있을 때만 그린다. 없으면 자리도 없다.
import { useEffect } from 'react';
import { whyFits, type WatchlistWhyLine } from '@/lib/app/watchlistAiLine';
import { useWatchlistAiLines } from './watchlist/useWatchlistAiLines';
import s from './MoveWhyLine.module.css';

type Loc = 'ko' | 'en' | 'ja';
const ARIA: Record<Loc, string> = { ko: 'AI가 쓴 글', en: 'Written by AI', ja: 'AIが書いた文' };
const seen = new Set<string>();

export function MoveWhyText({ why, loc, ticker, place, onOpen }: { why: WatchlistWhyLine; loc: Loc; ticker: string; place: 'dash' | 'hero'; onOpen?: () => void }) {
  useEffect(() => {
    const key = place + ticker;
    if (seen.has(key)) return;
    seen.add(key);
    void import('@/lib/app/funnelBeacon').then(m => m.trackFunnel(place === 'dash' ? 'why_dash' : 'why_hero', { src: 'dash' })).catch(() => {});
  }, [place, ticker]);
  return (
    <p className={`${s.line} ${s[place]}`} {...(onOpen ? { onClick: onOpen } : {})} data-move-why={ticker}>
      <span className={s.tag} role="img" aria-label={ARIA[loc]}><i aria-hidden="true">✦</i>AI</span>
      <span className={s.text}>{place === 'dash' && !why.why.includes(ticker) && <b className={s.ticker}>{ticker}</b>}{why.why}</span>
    </p>
  );
}

/** 이유가 확인되지 않은 종목 — 업종·시장과 견준 실측 한 줄. AI 글이 아니므로 AI 표식을 붙이지 않는다. */
export function MoveContextText({ line, ticker, place, onOpen }: { line: WatchlistWhyLine; ticker: string; place: 'dash' | 'hero'; onOpen?: () => void }) {
  return (
    <p className={`${s.line} ${s[place]}`} {...(onOpen ? { onClick: onOpen } : {})} data-move-context={ticker}>
      <span className={s.text}>{place === 'dash' && <b className={s.ticker}>{ticker}</b>}{line.why}</span>
    </p>
  );
}

/** 종목 화면 — 가격 바로 아래. session·changePct 는 화면이 보여 주는 그 값이다. */
export function MoveWhyHero({ ticker, session, changePct, loc }: { ticker: string; session: string; changePct: number | null; loc: Loc }) {
  const { getWhy, getContext, getLast } = useWatchlistAiLines([ticker], loc, !!ticker);
  const why = getWhy(ticker), context = getContext(ticker), last = getLast(ticker);
  if (whyFits(why, session, changePct)) return <MoveWhyText why={why} loc={loc} ticker={ticker} place="hero" />;
  // 오늘 이유가 아직 없는 저녁(프리마켓) — 오늘 움직임의 비교 한 줄 뒤에, 직전 정규장의 확인된 이유를 날짜와 함께 이어 준다
  const prior = session !== 'reg' && last && last.until > Date.now() ? last : null;
  const fits = whyFits(context, session, changePct);
  if (!fits && !prior) return null;
  return <>
    {fits && <MoveContextText line={context} ticker={ticker} place="hero" />}
    {prior && <MoveWhyText why={prior} loc={loc} ticker={ticker} place="hero" />}
  </>;
}
