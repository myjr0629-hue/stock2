'use client';

import { gammaFacts } from '@/lib/gammaModel';
import { listenForFlowPush } from '@/lib/app/signalTap';
import { compactUsd, ivSkewRatioText } from '@/lib/app/displayNumbers';

import { OptionsEodNotice } from '@/components/app/OptionsEodNotice';
import { selectVwap, vwapDistancePct } from '@/lib/vwap';
import { gammaFlipDistancePct } from '@/lib/gammaFlipDistance';

import { useState, useEffect, useMemo, useRef, Fragment, type SyntheticEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AdBanner } from '@/components/app/AdBanner';
import { AppTickerLogo } from '@/components/app/AppTickerLogo';
import { MobileAppFooter } from '@/components/mobile/MobileAppFooter';
import { SwipeableTabs } from '@/components/app/SwipeableTabs';
import { ValueWall, adScopeUnlockedNow } from '@/components/app/ValueWall';
import dashStyles from '../dash/dash.module.css';
import s from '../cmd/cmd.module.css';
import { premiumLabel, totalPremiumOf, fmtPremiumM } from '@/lib/premiumFlow';

import { useMarketStatus } from '@/hooks/useMarketStatus';
import { useLivePrice } from '@/hooks/useLivePrice';
import { liveWsTick } from '@/lib/liveTickFreshness';
import { useRealtimeData } from '@/providers/WebSocketProvider';
import { calcPriceDisplay } from '@/utils/calcPriceDisplay';
import { AiBadge } from '@/components/app/AiBadge';
import { LevelValue } from '@/components/app/LevelValue';
import { formatLevelPrice, levelInfoNoteMany, levelCellState, type LevelMeta } from '@/lib/optionLevelGate';
import { FLOW_TICKER_TTFB_MS, FLOW_QUICK_RETRIES, FLOW_QUICK_RETRY_MS, fetchWithTtfbLimit, ivHistoryUnavailable, notProvidedText, gammaPlaceholder, gammaRegimeOf, noFlipRegimeText } from '@/lib/app/flowEmptyStates';
import { ivRankIsCollecting, ivRankCollectingText } from '@/lib/ivRank';
import { putCallRatio, pcScoreOf, pcBiasOf, cpText, pcRailColor, PC_AI_DEFINITION, type PcBias } from '@/lib/app/flowPcRatio';
import { measuredOiPcr, opiFromOiPcr, opiScoreOf, opiSigned, opiExtreme, opiGaugeStatus, pickOiPcrReading, newerReading, OI_PCR_PREV_BASIS } from '@/lib/app/flowOpi';
import { optionExpiryJudge, shownRegularSessionDate } from '@/lib/marketCalendar';
import { StarButton, StarBadge, starToggleAria } from '@/components/app/watchlist/StarButton';
import { recordRecentTicker, useAppWatchlist } from '@/lib/app/watchlist';
import wlStyles from '@/components/app/watchlist/watchlist.module.css';
import { closeLabelOr } from '@/lib/marketSession';
import { optionFlowBadgeLabel } from '@/lib/app/optionFlowBasis';
import { selectWhaleSession, WHALE_PREMIUM_FLOOR } from '@/lib/app/flowWhaleSession';
import { fetchSqueezeFallback, flowSqueeze } from '@/lib/app/flowSqueeze';
import { SessionErrorMark } from '@/components/app/SessionErrorMark';

// Single unified logo source — /api/logo picks the best provider per ticker
// (Parqet app-icons, FMP for overrides like SPCX) so logos match on every page.
const LOGO = (t: string) => `/api/logo/${t}?v=4`;
const APP_LOGO = (t: string) => `/api/logo/${t}?v=4`;

function handleLogoFallback(event: SyntheticEvent<HTMLImageElement>, ticker: string) {
  const img = event.currentTarget;
  if (img.dataset.logoFallback !== 'parqet') {
    img.dataset.logoFallback = 'parqet';
    img.src = LOGO(ticker);
    return;
  }
  img.style.display = 'none';
}

/* ═══════════════════════════════════════════════════════════
   3-LANGUAGE LOCALIZATION DICTIONARY
   ═══════════════════════════════════════════════════════════ */

const TRANSLATIONS: Record<string, Record<string, string>> = {
  ko: {
    title: '실시간 옵션 플로우',
    searchPlaceholder: '티커 입력 (예: NVDA)...',
    opiGauge: '옵션 압박 지수 (OPI)',
    pcRatio: 'Volume P/C 비율',
    totalPremium: '총 프리미엄',
    callBullish: 'Call (상승 베팅)',
    putBearish: 'Put (하락 베팅)',
    liveFlow: '실시간 옵션 체인 거래 내역',
    maxPain: '맥스 페인 레벨',
    lockTitle: '기관급 실시간 옵션 체인',
    lockDesc: '30초 광고를 시청하시면 1시간 동안 실시간 옵션 체인 분석 및 맥스페인 레벨을 즉시 잠금 해제합니다.',
    unlockBtn: '광고 시청 후 해제',
    regime: '변동성 모드',
    underlyer: '기초자산 가격',
    whaleRadar: '고래 블록 거래 (Whale Sweep)',
    uoaTitle: '이례적 옵션 거래 폭발 (UOA)',
    darkPoolTitle: '내부자 & 기관 거래 (Insider & Institutional)',
    vol: '거래량',
    oi: '미결제약정',
    ratio: '배수',
    whaleLockDesc: '30초 광고를 시청하시면 $100K 이상의 고래 거래 전체 내역과 내부자(SEC Form 4) 신고 거래를 1시간 동안 해금합니다.',
    opiLabel: '옵션 압박 지수 (OPI)',
    atmIvPctLabel: 'ATM IV 분위수',
    whaleNetBetLabel: '대형 고래 순베팅',
    support: '지지선',
    resistance: '저항선',
    expiry: '만기',
    lowVol: '저변동',
    neutral: '중립',
    highVol: '고변동',
    bullishMomentum: '상방 추세',
    neutralLabel: '중립',
    bearishPressure: '하방 압력',
  },
  en: {
    title: 'Live Options Flow',
    searchPlaceholder: 'Enter ticker (e.g. NVDA)...',
    opiGauge: 'Options Pressure Index (OPI)',
    pcRatio: 'Volume P/C Ratio',
    totalPremium: 'Total Premium',
    callBullish: 'Call (Bullish)',
    putBearish: 'Put (Bearish)',
    liveFlow: 'Live Options Chain Transactions',
    maxPain: 'Max Pain Level',
    lockTitle: 'Institutional Options Flow',
    lockDesc: 'Watch a 30-second video to unlock live options flow and max pain levels for 1 hour.',
    unlockBtn: 'Watch & Unlock',
    regime: 'Volatility Regime',
    underlyer: 'Underlying Price',
    whaleRadar: 'Whale Sweep Radar',
    uoaTitle: 'Unusual Options Activity (UOA)',
    darkPoolTitle: 'Insider & Institutional',
    vol: 'Volume',
    oi: 'OI',
    ratio: 'Ratio',
    whaleLockDesc: 'Watch a 30-second video to unlock the full list of Whale Sweeps (>$100K) and insider (SEC Form 4) filings for 1 hour.',
    opiLabel: 'Options Pressure Index (OPI)',
    atmIvPctLabel: 'ATM IV Percentile',
    whaleNetBetLabel: 'Whale Net Bet',
    support: 'Support',
    resistance: 'Resistance',
    expiry: 'exp',
    lowVol: 'LOW VOL',
    neutral: 'NEUTRAL',
    highVol: 'HIGH VOL',
    bullishMomentum: 'BULLISH MOMENTUM',
    neutralLabel: 'NEUTRAL',
    bearishPressure: 'BEARISH PRESSURE',
  },
  ja: {
    title: 'オプション・フロー',
    searchPlaceholder: 'ティッカー入力 (例: NVDA)...',
    opiGauge: 'オプション圧力指数 (OPI)',
    pcRatio: 'Volume P/C比率',
    totalPremium: '総プレミアム',
    callBullish: 'コール (強気)',
    putBearish: 'プット (弱気)',
    liveFlow: 'リアルタイム・オプション・チェーン取引履歴',
    maxPain: 'マックス・ペイン・レベル',
    lockTitle: '機関投資家向けオプション・フロー',
    lockDesc: '30秒の広告を視聴すると、1時間リアルタイム・オプション・フローとマックス・ペインを即座にアンロックします。',
    unlockBtn: '広告を視聴して解除',
    regime: 'ボラティリティ・レジーム',
    underlyer: '原資産価格',
    whaleRadar: 'クジラ大口取引 (Whale Sweep)',
    uoaTitle: '異常オプション取引爆発 (UOA)',
    darkPoolTitle: 'インサイダー & 機関取引 (Insider & Institutional)',
    vol: '出来高',
    oi: '建玉',
    ratio: '倍率',
    whaleLockDesc: '30秒の動画を視聴すると、1時間$100K以上のクジラ取引全履歴とインサイダー（SEC Form 4）報告取引をアンロックできます。',
    opiLabel: 'オプション圧力指数 (OPI)',
    atmIvPctLabel: 'ATM IV パーセンタイル',
    whaleNetBetLabel: 'クジラ純ベット',
    support: 'サポート',
    resistance: 'レジスタンス',
    expiry: '満期',
    lowVol: '低変動',
    neutral: 'ニュートラル',
    highVol: '高変動',
    bullishMomentum: '上昇トレンド',
    neutralLabel: '中立',
    bearishPressure: '下落圧力',
  }
};

/* ═══════════════════════════════════════════════════════════
   DEMO FALLBACK DATA — Always show content even if APIs fail
   ═══════════════════════════════════════════════════════════ */

const APP_FLOW_COPY = {
  ko: {
    searchPlaceholder: '티커를 입력하거나 옵션 흐름을 바로 분석',
    searchCta: 'FLOW',
    searchHint: '옵션, 내부자, 감마 구조를 하나의 흐름으로 압축',
    overviewEyebrow: 'OPTIONS FLOW OVERVIEW',
    drivers: '핵심 드라이버',
    opiFactors: 'OPI 구성 요인',
    factorPcr: 'P/C 압력',
    factorPremium: '프리미엄 우위',
    factorGamma: '감마 위치',
    pressurePair: 'Pressure Pair',
    pressureConclusion: '수급 압력 결론',
    netPremium: '순 프리미엄',
    callShare: 'Call Share',
    putShare: 'Put Share',
    sourceFreshness: 'Source',
    liveSource: 'LIVE FLOW',
    estimatedSource: 'ESTIMATED',
    gammaFlip: 'Gamma Flip',
    spot: 'Spot',
    flipDistance: 'Flip 거리',
    volatilityEffect: '변동성 효과',
    absorbsVol: '변동성 흡수',
    amplifiesVol: '변동성 확대',
    premiumFlow: '콜/풋 거래량',
    gammaMap: '감마 위치',
    riskState: '리스크 상태',
    highConviction: 'HIGH CONVICTION',
    mediumConviction: 'WATCH',
    lowConviction: 'NEUTRAL',
    callDominant: '콜 우위',
    putDominant: '풋 우위',
    balanced: '균형',
    aboveGamma: '감마 플립 위',
    belowGamma: '감마 플립 아래',
    stable: '안정',
    loaded: '변동성 장전',
    erupting: '분출 가능',
    opiInfoTitle: 'OPI 설명',
    opiInfo: '콜/풋 프리미엄, 거래량, P/C 비율을 합성해 옵션 압력이 어느 방향으로 기울었는지 보여줍니다.',
    intraday: '장중 작동',
    closed: '장마감',
    underlyingOpi: '기초자산 OPI',
    compositeIndex: '종합 수급 지수',
    compStrong: '강한 상방',
    compNeutral: '중립 혼조',
    compBear: '하방 압력',
    compositeInfoTitle: '종합지수 설명',
    compositeInfo: 'OPI, IV Rank, P/C, 감마 위치, 고래 플로우를 합성해 방향성 일치도를 점수화합니다.',
    squeezeProbability: '스퀴즈 분출 확률',
    squeezeHigh: '높음 (주의)',
    squeezeModerate: '보통 (대기)',
    squeezeLow: '낮음 (안정)',
    squeezeInfoTitle: '스퀴즈 확률 설명',
    squeezeInfo: '공매도 비율과 변동성, 옵션 포지셔닝을 결합해 급격한 가격 압축 해소 가능성을 추정합니다.',
    totalPremium: '총 프리미엄',
    callBias: 'Call 상방 베팅',
    putBias: 'Put 하방 베팅',
    spotTitle: '현재가 위치',
    spotInfoTitle: '현재가 위치 설명',
    spotInfo: '풋 플로어와 콜 월 사이에서 현재 가격이 어디에 놓여 있는지 보여줍니다.',
    support: '지지선',
    resistance: '저항선',
    optionsRegime: '옵션 시장 & GEX 레짐',
    longGamma: 'LONG GAMMA (안정적 레짐)',
    shortGamma: 'SHORT GAMMA (변동성 레짐)',
    regimeInfoTitle: '감마 레짐 설명',
    regimeInfo: 'GEX 기반의 변동성 레짐입니다. Long Gamma는 변동성 흡수, Short Gamma는 변동성 확대 가능성을 뜻합니다.',
    regimeInsight: 'IV Rank {ivRank}%, P/C {pcRatio} 기준으로 현재 옵션 구조는 {bias}에 가깝습니다.',
    signals: {
      bullish: {
        title: '상방 플로우 우위',
        body: '종합 플로우 점수가 상방 쪽으로 기울어져 있습니다. OPI가 중립권이어도 고래 포지션, 스마트머니, UOA가 상방 결론을 강화합니다.',
        action: '콜 월 돌파 시 모멘텀 확인, 감마 플립 이탈 시 속도 둔화 가능성을 우선 체크하세요.'
      },
      neutral: {
        title: '균형 구간 압축',
        body: '프리미엄과 P/C가 균형권에 있어 방향성보다 레인지와 레짐 변화가 더 중요합니다.',
        action: '풋 플로어와 콜 월 사이에서 체결 강도 변화가 먼저 나타나는 쪽을 추적하세요.'
      },
      bearish: {
        title: '하방 헤지 압력',
        body: '풋 수요와 변동성 압력이 커지고 있습니다. 반등보다 지지선 방어 여부가 먼저입니다.',
        action: '풋 플로어 하향 이탈과 Short Gamma 전환이 겹치는지 확인하세요.'
      }
    }
  },
  en: {
    searchPlaceholder: 'Enter a ticker or scan options flow',
    searchCta: 'FLOW',
    searchHint: 'Options, insider filings, and gamma structure compressed into one read',
    overviewEyebrow: 'OPTIONS FLOW OVERVIEW',
    drivers: 'Key Drivers',
    opiFactors: 'OPI Factor Rail',
    factorPcr: 'P/C Pressure',
    factorPremium: 'Premium Bias',
    factorGamma: 'Gamma Position',
    pressurePair: 'Pressure Pair',
    pressureConclusion: 'Pressure Read',
    netPremium: 'Net Premium',
    callShare: 'Call Share',
    putShare: 'Put Share',
    sourceFreshness: 'Source',
    liveSource: 'LIVE FLOW',
    estimatedSource: 'ESTIMATED',
    gammaFlip: 'Gamma Flip',
    spot: 'Spot',
    flipDistance: 'Flip Distance',
    volatilityEffect: 'Vol Effect',
    absorbsVol: 'Vol absorbing',
    amplifiesVol: 'Vol amplifying',
    premiumFlow: 'Call/put volume',
    gammaMap: 'Gamma Map',
    riskState: 'Risk State',
    highConviction: 'HIGH CONVICTION',
    mediumConviction: 'WATCH',
    lowConviction: 'NEUTRAL',
    callDominant: 'Call dominant',
    putDominant: 'Put dominant',
    balanced: 'Balanced',
    aboveGamma: 'Above gamma flip',
    belowGamma: 'Below gamma flip',
    stable: 'Stable',
    loaded: 'Volatility loaded',
    erupting: 'Breakout risk',
    opiInfoTitle: 'OPI Info',
    opiInfo: 'Combines call/put premium, volume, and P/C ratio to show which direction options pressure is leaning.',
    intraday: 'Intraday',
    closed: 'Closed',
    underlyingOpi: 'Underlying OPI',
    compositeIndex: 'Composite Index',
    compStrong: 'Strong Bullish',
    compNeutral: 'Neutral Mixed',
    compBear: 'Bearish Flow',
    compositeInfoTitle: 'Composite Info',
    compositeInfo: 'Scores alignment across OPI, IV Rank, P/C, gamma position, and whale flow.',
    squeezeProbability: 'Squeeze Probability',
    squeezeHigh: 'High Squeeze',
    squeezeModerate: 'Moderate',
    squeezeLow: 'Low Squeeze',
    squeezeInfoTitle: 'Squeeze Info',
    squeezeInfo: 'Estimates compression-release risk by combining short volume, volatility, and options positioning.',
    totalPremium: 'Total Premium',
    callBias: 'Call bullish bet',
    putBias: 'Put bearish bet',
    spotTitle: 'Spot Price Position',
    spotInfoTitle: 'Ruler Info',
    spotInfo: 'Shows where the current price sits between Put Floor support and Call Wall resistance.',
    support: 'Support',
    resistance: 'Resistance',
    optionsRegime: 'Options Market & GEX Regime',
    longGamma: 'LONG GAMMA (STABLE)',
    shortGamma: 'SHORT GAMMA (VOLATILE)',
    regimeInfoTitle: 'Regime Info',
    regimeInfo: 'Gamma exposure regime. Long Gamma tends to absorb volatility, while Short Gamma can amplify moves.',
    regimeInsight: 'At IV Rank {ivRank}% and P/C {pcRatio}, the current options structure is near {bias}.',
    signals: {
      bullish: {
        title: 'Bullish flow dominance',
        body: 'The composite flow score is leaning bullish. Even when OPI is neutral, whale positioning, smart money, and UOA can carry the top-level verdict.',
        action: 'Confirm momentum on a Call Wall break, and watch for speed loss if price loses gamma flip.'
      },
      neutral: {
        title: 'Compressed balance zone',
        body: 'Premium and P/C are in balance, so range control and regime change matter more than direction.',
        action: 'Track which side prints stronger first between Put Floor and Call Wall.'
      },
      bearish: {
        title: 'Downside hedge pressure',
        body: 'Put demand and volatility pressure are rising. Support defense matters before chasing rebounds.',
        action: 'Watch whether a Put Floor break overlaps with a Short Gamma transition.'
      }
    }
  },
  ja: {
    searchPlaceholder: 'ティッカーを入力してオプションフローを分析',
    searchCta: 'FLOW',
    searchHint: 'オプション、インサイダー、ガンマ構造を一つの読み筋に集約',
    overviewEyebrow: 'OPTIONS FLOW OVERVIEW',
    drivers: '主要ドライバー',
    opiFactors: 'OPI構成要因',
    factorPcr: 'P/C圧力',
    factorPremium: 'プレミアム優位',
    factorGamma: 'ガンマ位置',
    pressurePair: 'Pressure Pair',
    pressureConclusion: '需給圧力の結論',
    netPremium: 'ネットプレミアム',
    callShare: 'Call Share',
    putShare: 'Put Share',
    sourceFreshness: 'Source',
    liveSource: 'LIVE FLOW',
    estimatedSource: 'ESTIMATED',
    gammaFlip: 'Gamma Flip',
    spot: 'Spot',
    flipDistance: 'Flip距離',
    volatilityEffect: '変動性効果',
    absorbsVol: '変動性吸収',
    amplifiesVol: '変動性拡大',
    premiumFlow: 'コール/プット出来高',
    gammaMap: 'ガンマ位置',
    riskState: 'リスク状態',
    highConviction: 'HIGH CONVICTION',
    mediumConviction: 'WATCH',
    lowConviction: 'NEUTRAL',
    callDominant: 'コール優勢',
    putDominant: 'プット優勢',
    balanced: '均衡',
    aboveGamma: 'ガンマフリップ上',
    belowGamma: 'ガンマフリップ下',
    stable: '安定',
    loaded: '変動性蓄積',
    erupting: 'ブレイク警戒',
    opiInfoTitle: 'OPI説明',
    opiInfo: 'コール/プットのプレミアム、出来高、P/C比率を合成し、オプション圧力の方向を示します。',
    intraday: '取引中',
    closed: '引け後',
    underlyingOpi: '原資産 OPI',
    compositeIndex: '総合需給指数',
    compStrong: '強い上方向',
    compNeutral: '中立混合',
    compBear: '下方向圧力',
    compositeInfoTitle: '総合指数説明',
    compositeInfo: 'OPI、IV Rank、P/C、ガンマ位置、ホエールフローの方向一致度を点数化します。',
    squeezeProbability: 'スクイーズ確率',
    squeezeHigh: '高い (注意)',
    squeezeModerate: '中程度',
    squeezeLow: '低い (安定)',
    squeezeInfoTitle: 'スクイーズ説明',
    squeezeInfo: 'ショート出来高、変動性、オプションポジションから価格圧縮の解放リスクを推定します。',
    totalPremium: '総プレミアム',
    callBias: 'コール上昇ベット',
    putBias: 'プット下落ベット',
    spotTitle: '現在値の位置',
    spotInfoTitle: '現在値位置説明',
    spotInfo: 'プットフロアとコールウォールの間で現在価格がどこにあるかを示します。',
    support: '支持線',
    resistance: '抵抗線',
    optionsRegime: 'オプション市場 & GEXレジーム',
    longGamma: 'LONG GAMMA (安定)',
    shortGamma: 'SHORT GAMMA (変動性)',
    regimeInfoTitle: 'ガンマレジーム説明',
    regimeInfo: 'GEXに基づく変動性レジームです。Long Gammaは変動性を吸収し、Short Gammaは値動きを拡大しやすくします。',
    regimeInsight: 'IV Rank {ivRank}%、P/C {pcRatio} 基準で現在のオプション構造は {bias} に近い状態です。',
    signals: {
      bullish: {
        title: '上方向フロー優勢',
        body: '総合フロースコアは上方向に傾いています。OPIが中立圏でも、ホエール、スマートマネー、UOAが上方向の結論を補強します。',
        action: 'コールウォール突破時はモメンタム確認、ガンマフリップ割れでは減速を優先確認します。'
      },
      neutral: {
        title: '均衡圏で圧縮',
        body: 'プレミアムとP/Cが均衡圏にあり、方向よりもレンジとレジーム変化が重要です。',
        action: 'プットフロアとコールウォールの間で先に強く約定する側を追跡します。'
      },
      bearish: {
        title: '下方向ヘッジ圧力',
        body: 'プット需要と変動性圧力が高まっています。反発より支持線防衛が先です。',
        action: 'プットフロア割れとShort Gamma転換が重なるか確認します。'
      }
    }
  }
} as const;

/* FlowTransaction & DEMO_FLOW — removed (orphan: never read in JSX) */

/* ═══════════════════════════════════════════════════════════
   OPI GAUGE ARC HELPER
   ═══════════════════════════════════════════════════════════ */

function describeArc(x: number, y: number, radius: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(x, y, radius, endAngle);
  const end = polarToCartesian(x, y, radius, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return [
    'M', start.x, start.y,
    'A', radius, radius, 0, largeArcFlag, 0, end.x, end.y
  ].join(' ');
}

function polarToCartesian(centerX: number, centerY: number, radius: number, angleInDegrees: number) {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180.0;
  return {
    x: centerX + radius * Math.cos(angleInRadians),
    y: centerY + radius * Math.sin(angleInRadians)
  };
}

// Last REAL dark-pool trades, cached at module scope so the (gated) preview
// always holds real data across remounts — never the demo placeholder — and
// unlocking reveals it instantly. Data is prefetched while the gate is locked.
let lastGoodDarkPool: any[] | null = null;


// Quick-pick ticker chips (same set/behaviour as the Command page): the shared
// recently-viewed list is prepended, then these popular names fill the rest —
// so a searched ticker leads, with variety for when the user has nothing in mind.
const POPULAR_TICKERS = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'SPY', 'QQQ'];

const WHALE_DP_COPY = {
  ko: {
    sectionEyebrow: 'LEVEL 3 FLOW',
    sectionTitle: '기관 플로우 총량',
    sectionInfoTitle: '기관 플로우 설명',
    sectionInfo: '고래 옵션 체결과 내부자(임원·이사) 신고 거래를 같은 화면에서 압축해 기관성 수급이 어느 방향으로 쏠리는지 보여줍니다. 내부자 거래는 SEC Form 4 공시 기준입니다. 투자 조언이 아니라 시장 구조 참고용 지표입니다.',
    liveBadge: '실시간 집계',
    dayTotal: '당일 추적 총량',
    whaleOptions: '고래 옵션',
    darkBlocks: '내부자 순매매',
    callFlow: 'Call 흐름',
    putFlow: 'Put 흐름',
    buySide: '매수 판정',
    sellSide: '매도 판정',
    psychology: '심리 판독',
    psychologyInfoTitle: '심리 판독 설명',
    psychologyInfo: '고래 Call 비중과 숏볼륨 압력을 가중 합산한 파생 판독입니다. 사용할 수 없는 신호는 «중립 표»로 채우지 않고 가중치를 재분배합니다. 원천 데이터의 방향 일치도를 보여주며 투자 조언은 아닙니다.',
    chase: '추격 매수 심리',
    hedge: '헤지 방어 심리',
    mixed: '혼합 수급',
    conviction: '확신도',
    dpDominance: '내부자 순매매',
    shortPressure: '숏 압력',
    blockIntensity: '내부자 강도',
    netBias: '순방향',
    whaleTab: '고래',
    darkTab: '내부자',
    chainTitle: '기관급 실시간 체인',
    chainSubtitle: '고래 스윕, 내부자 신고 거래, 가격대별 충격도를 1시간 동안 확인합니다.',
    unlockCta: '광고 보고 1시간 해제',
    freePreview: '무료 미리보기',
    largestPrint: '최대 체결',
    prints: '건',
    cost: '비용',
    bep: '손익분기',
    premium: '프리미엄',
    strike: '행사가',
    value: '거래대금',
    price: '체결가',
    shares: '주',
    impactHigh: 'HIGH',
    impactMid: 'MED',
    impactLow: 'LOW',
    sourceFresh: '데이터 신선도',
    liveData: 'LIVE',
    recentData: 'RECENT',
    closedData: 'CLOSED DATA',
    delayedData: 'DELAYED',
    noData: '현재 표시할 기관성 체결이 없습니다',
  },
  en: {
    sectionEyebrow: 'LEVEL 3 FLOW',
    sectionTitle: 'Institutional Flow Total',
    sectionInfoTitle: 'Institutional Flow',
    sectionInfo: 'Combines whale options prints and insider (officer/director) filings to show where institutional pressure is leaning. Insider data is from SEC Form 4. Educational market-structure signal, not investment advice.',
    liveBadge: 'Live aggregate',
    dayTotal: 'Tracked today',
    whaleOptions: 'Whale options',
    darkBlocks: 'Insider net',
    callFlow: 'Call flow',
    putFlow: 'Put flow',
    buySide: 'Buy classified',
    sellSide: 'Sell classified',
    psychology: 'Psychology Read',
    psychologyInfoTitle: 'Psychology Read',
    psychologyInfo: 'Derived read from weighted whale call share and short-volume pressure. Unavailable signals are excluded and the remaining weights are renormalized rather than voting neutral. It shows signal alignment, not investment advice.',
    chase: 'Chase demand',
    hedge: 'Hedge defense',
    mixed: 'Mixed flow',
    conviction: 'Conviction',
    dpDominance: 'Insider net',
    shortPressure: 'Short pressure',
    blockIntensity: 'Insider intensity',
    netBias: 'Net bias',
    whaleTab: 'Whale',
    darkTab: 'Insider',
    chainTitle: 'Institutional Live Chain',
    chainSubtitle: 'Unlock whale sweeps, insider filings, and strike-level impact for 1 hour.',
    unlockCta: 'Watch ad to unlock 1HR',
    freePreview: 'Free preview',
    largestPrint: 'Largest print',
    prints: 'prints',
    cost: 'Cost',
    bep: 'BEP',
    premium: 'Premium',
    strike: 'Strike',
    value: 'Value',
    price: 'Price',
    shares: 'shares',
    impactHigh: 'HIGH',
    impactMid: 'MED',
    impactLow: 'LOW',
    sourceFresh: 'Freshness',
    liveData: 'LIVE',
    recentData: 'RECENT',
    closedData: 'CLOSED DATA',
    delayedData: 'DELAYED',
    noData: 'No institutional prints available right now',
  },
  ja: {
    sectionEyebrow: 'LEVEL 3 FLOW',
    sectionTitle: '機関フロー総量',
    sectionInfoTitle: '機関フロー説明',
    sectionInfo: '大口オプション約定とインサイダー（役員・取締役）の報告取引を圧縮し、機関性資金がどちらへ傾いているかを示します。インサイダー情報はSEC Form 4 に基づきます。投資助言ではなく市場構造の参考指標です。',
    liveBadge: 'リアルタイム集計',
    dayTotal: '本日追跡総量',
    whaleOptions: '大口オプション',
    darkBlocks: 'インサイダー純額',
    callFlow: 'Call フロー',
    putFlow: 'Put フロー',
    buySide: '買い判定',
    sellSide: '売り判定',
    psychology: '心理判定',
    psychologyInfoTitle: '心理判定',
    psychologyInfo: '大口Call比率とショート出来高圧力を加重した派生判定です。利用できない指標は中立票で埋めず、残りの重みを再配分します。原データの方向一致度を示すもので投資助言ではありません。',
    chase: '追随買い心理',
    hedge: 'ヘッジ防衛心理',
    mixed: '混合フロー',
    conviction: '確信度',
    dpDominance: 'インサイダー純額',
    shortPressure: 'ショート圧力',
    blockIntensity: 'インサイダー強度',
    netBias: 'ネット方向',
    whaleTab: '大口',
    darkTab: 'インサイダー',
    chainTitle: '機関級ライブチェーン',
    chainSubtitle: '大口スイープ、インサイダー報告取引、価格帯別インパクトを1時間確認できます。',
    unlockCta: '広告視聴で1時間解除',
    freePreview: '無料プレビュー',
    largestPrint: '最大約定',
    prints: '件',
    cost: 'コスト',
    bep: 'BEP',
    premium: 'プレミアム',
    strike: '権利行使価格',
    value: '取引代金',
    price: '約定価格',
    shares: '株',
    impactHigh: 'HIGH',
    impactMid: 'MED',
    impactLow: 'LOW',
    sourceFresh: '鮮度',
    liveData: 'LIVE',
    recentData: 'RECENT',
    closedData: 'CLOSED DATA',
    delayedData: 'DELAYED',
    noData: '現在表示できる機関性約定はありません',
  }
} as const;

function formatCompactMoney(value: number | null | undefined, digits = 1) {
  const n = Number(value || 0);
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1000000000) return `${sign}$${(abs / 1000000000).toFixed(digits)}B`;
  if (abs >= 1000000) return `${sign}$${(abs / 1000000).toFixed(digits)}M`;
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function pctNumber(value: string | number | null | undefined) {
  if (value == null || value === '') return null;
  const numeric = typeof value === 'number';
  const text = numeric ? '' : String(value).replace(/[%\s,]/g, '');
  const n = numeric ? value : (text === '' ? NaN : Number(text));
  if (!Number.isFinite(n)) return null;
  return numeric && n <= 1 ? n * 100 : n;
}

function SparklineBg({ up, seed = 'default', series }: { up: boolean; seed?: string; series?: number[] | null }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // ⚠️ 2026-09-05: 여기는 티커 문자열을 해시해 `Math.sin` 의사난수로 40포인트를
  //    만들어 히어로 배경에 «가격 곡선»처럼 깔고 있었다. 같은 화면 아래쪽 차트는
  //    실제 캔들을 그리므로 위아래가 서로 다른 모양을 말했다.
  //    이제 실측 종가(series)만 그린다. 없으면 아무것도 그리지 않는다.
  const pts = useMemo(() => {
    if (!mounted || !series || series.length < 2) return '';
    let min = Infinity, max = -Infinity;
    for (const v of series) { if (v < min) min = v; if (v > max) max = v; }
    const range = (max - min) || 1;
    const n = series.length;
    return series
      .map((v, i) => {
        const x = (i / (n - 1)) * 100;
        const y = 100 - (((v - min) / range) * 80 + 10);   // 상하 10% 여백
        return `${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(' ');
  }, [series, mounted]);

  if (!pts) return null;

  const gradId = `sparkGrad-${seed}`;

  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%"
      style={{ position: 'absolute', inset: 0 }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={up ? 'var(--green)' : 'var(--red)'} stopOpacity="0.15" />
          <stop offset="100%" stopColor={up ? 'var(--green)' : 'var(--red)'} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polyline points={pts} fill="none" stroke={up ? 'var(--green)' : 'var(--red)'}
        strokeWidth="0.8" opacity="0.4" />
      <polygon points={`0,100 ${pts} 100,100`} fill={`url(#${gradId})`} />
    </svg>
  );
}

const BROKEN_COPY_NEEDLES = ['?', '?명', '媛', '而', '뚮', '꺍', '궥', '誤', '鸚', '쨌'];

function isSafeLocaleCopy(value: unknown) {
  try {
    const text = JSON.stringify(value);
    return !BROKEN_COPY_NEEDLES.some(needle => text.includes(needle));
  } catch {
    return false;
  }
}

export default function AppFlowPage() {
  const locale = useLocale();
  const t = useMemo(() => {
    const copy = TRANSLATIONS[locale];
    return copy && isSafeLocaleCopy(copy) ? copy : TRANSLATIONS.en;
  }, [locale]);
  const flowCopy = useMemo(() => {
    const copy = APP_FLOW_COPY[locale as keyof typeof APP_FLOW_COPY];
    return copy && isSafeLocaleCopy(copy) ? copy : APP_FLOW_COPY.en;
  }, [locale]);
  const tIndicators = useTranslations('indicators');

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const queryTicker = new URLSearchParams(window.location.search).get('t')?.trim().toUpperCase();
    const select = (next: string) => {
      setTicker(next);
      setSearchInput(next);
    };
    const initial = queryTicker || localStorage.getItem('app-active-ticker');
    if (initial) select(initial);
    return listenForFlowPush(select);
  }, []);

  const [ticker, setTicker] = useState('NVDA');
  const [searchInput, setSearchInput] = useState('NVDA');
  const [recentTickers, setRecentTickers] = useState<string[]>([]);

  // Sync ticker to localStorage (Flow ↔ Command) + maintain the shared
  // recently-viewed list so the quick-pick chips lead with what was searched.
  useEffect(() => {
    // 첫 렌더의 임시 NVDA를 조회로 기록하지 않고 URL·직전 종목 복원을 기다린다.
    if (!mounted || !ticker) return;
    try {
      localStorage.setItem('app-active-ticker', ticker);
      setRecentTickers(recordRecentTicker(ticker));
    } catch { /* storage unavailable */ }
  }, [mounted, ticker]);

  // Quick-pick chips: 내 종목(하트 배지 · 담은 순서) → 최근 본 → 인기 — 커맨드와 같다(기획서 11-1 ②).
  const watchlist = useAppWatchlist();
  const favTickers = watchlist.tickers;
  const chipTickers = useMemo(() => {
    const seen = new Set<string>(favTickers);
    const out: string[] = [...favTickers];
    for (const t of [...recentTickers, ...POPULAR_TICKERS]) {
      if (t && !seen.has(t)) { seen.add(t); out.push(t); }
    }
    return out.slice(0, favTickers.length + 12);
  }, [recentTickers, favTickers]);
  const [loading, setLoading] = useState(false);
  const [isLocked, setIsLocked] = useState(true);
  // ★11/20 체인 잠금(ValueWall 'flow_chain')이 지금 열려 있나 — 광고 해제 또는 PRO(구독·코드). 맥스페인 줄이 PRO 를 못 보고 흐리게 남던 결함 수리
  const [chainOpen, setChainOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Real-time market / price integrations (similar to cmd/page.tsx)
  const { status: marketStatus } = useMarketStatus();
  const livePrice = useLivePrice(ticker, marketStatus.market);
  const { getPrice: wsGetPrice } = useRealtimeData([ticker]);
  const wsPrice = liveWsTick(wsGetPrice(ticker), livePrice, Date.now()); // [T31c] 정규장 지연 허브 값은 최신 폴링 값을 덮지 않는다

  // Flow State
  const [tickerData, setTickerData] = useState<any>(null);
  // [T37] tickerData 를 받은 정규장 세션(표시 기준) — 화면을 켜 둔 채 세션이 바뀌고 갱신이 실패하면 지난 세션 스퀴즈 점수를 그리지 않게.
  const [tickerDataSession, setTickerDataSession] = useState<string | null>(null);
  // [T37] 구조 스퀴즈 점수가 없을 때의 보충값 — 커맨드 squeeze 카드와 같은 문(/api/live/short-squeeze · shortSqueezeMetrics)의 riskScore·status.
  const [squeezeFallback, setSqueezeFallback] = useState<{ ticker: string; session: string; round: number; score: unknown; risk: unknown } | null>(null);
  // [T37] 보충 요청이 날아가는 회차(없으면 null) — 그동안 AI 요청을 미룬다(첫 회차 뒤 세션·언어가 바뀌어도 보충 전 재료로 글을 만들지 않게, 관문 10310415 ②).
  const [squeezeFallbackPending, setSqueezeFallbackPending] = useState<number | null>(null);
  // ★ [2026-10-07 앱 강화 T5] AI INTEL 재료 완결 표식 — 종목 첫 응답(1단계) 뒤에 고래·IV·내부자·옵션 체인 집계(2단계)가 다 반영된 뒤에만 true.
  //   예전엔 1단계 직후(P/C·고래 미반영: 종합 점수 −13/−18, P/C 0)의 재료로 AI 를 불러 그 글이 14시간 캐시에 앉았다(화면은 +9~+15).
  const [flowPhaseDone, setFlowPhaseDone] = useState(false);
  // 히어로 배경 곡선용 «오늘» 종가열. 실측이 없으면 null → 곡선을 안 그린다.
  // (예전엔 티커 해시 의사난수를 가격 곡선처럼 깔았다 — 2026-09-05)
  const [heroSeries, setHeroSeries] = useState<number[] | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'ai-intel' | 'whale-flow' | 'strike-profile'>('overview');
  
  const [price, setPrice] = useState(0);
  const [change, setChange] = useState(0);
  // ★ [2026-10-20 NB1] OPI(0-100)는 미결제약정 P/C 에서 «파생»한다 — 결측은 null(측정 불가, 화면 «—»).
  //   예전엔 useState(0) 이라 flow.oiPcr 가 null 인 종목(10/19 장중 SPY)은 «0.0 BEARISH» 가 그려지고 종합 점수·확신도까지 하방으로 끌려갔다.
  //   입력 = live/ticker(flow.oiPcr)·/api/app/oi-pcr(같은 정의 35일 안 만기) 중 «가장 최근 갱신 회차»의 측정값(같은 회차면 live/ticker) — lib/app/flowOpi.pickOiPcr.
  //   두 쪽 다 그 회차에 결측이면 직전 측정값(최대 약 10분), 종목 전환 때 비움.
  const [flowOiPcr, setFlowOiPcr] = useState<{ pcr: number; round: number; prev: boolean; oiDate: string | null } | null>(null);
  const [oiRound, setOiRound] = useState(0);
  // C/P 카드의 OI는 35일 이내 전 만기 합계(/api/app/oi-pcr). 없으면 «—».
  const [oiAll, setOiAll] = useState<{ callOI: number; putOI: number; pcr: number | null; round: number; prev: boolean; oiDate: string | null } | null>(null);
  // OPI 입력은 live/ticker 한 곳(서버가 행 → 오늘 체인 → 직전 저장본 → EOD 순서를 oi-pcr 와 같은 규칙으로 정한다 — 관문 10200537 ①)
  const opiPick = pickOiPcrReading(flowOiPcr, null, oiRound);
  const opi: number | null = opiFromOiPcr(opiPick?.pcr);
  // 직전 정상 저장본(어제 창 합산)으로 낸 OPI 면 그 OI 기준일 — OPI 숫자 아래 «M/D(요일) 마감 기준» 표식(운영 결정 10/20)
  const opiPrevOiDate: string | null = opi != null && opiPick?.prev ? (opiPick.oiDate ?? null) : null;
  // 종목·세션·체인은 한 응답에서 읽는다. 다른 종목의 이전 응답과 빈 체인은 결측이다.
  const rawChain: any[] = String(tickerData?.ticker || '').toUpperCase() === ticker.toUpperCase()
    && Array.isArray(tickerData?.flow?.rawChain) ? tickerData.flow.rawChain : [];
  const chainVolumes = useMemo(() => {
    const missing = { call: null, put: null, callPct: null };
    if (rawChain.length === 0) return missing;
    const expiries = Array.from(new Set(rawChain.map(c => c.details?.expiration_date).filter(Boolean))).sort();
    const weeklyExpiry = expiries[0];
    if (!weeklyExpiry) return missing;
    let call = 0, put = 0, observed = false;
    for (const c of rawChain) {
      if (c.details?.expiration_date !== weeklyExpiry) continue;
      const type = c.details?.contract_type;
      if (type !== 'call' && type !== 'put') continue;
      const volume = c.day?.volume;
      if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0) return missing;
      observed = true;
      if (type === 'call') call += volume;
      else put += volume;
    }
    if (!observed) return missing;
    return { call, put, callPct: call + put > 0 ? Math.round(call / (call + put) * 1000) / 10 : null };
  }, [rawChain]);
  const pcCallVol = chainVolumes.call;
  const pcPutVol = chainVolumes.put;
  const callPct = chainVolumes.callPct;
  // ★ [2026-10-07] 풋/콜 비율은 «한 정의» — P/C = 풋÷콜(src/lib/app/flowPcRatio.ts). 예전엔 pcRatio 가 실제로는 콜÷풋(C/P)인데
  //   종합 점수·«P/C 압력» 레일·regimeInsight·AI 페이로드는 P/C 로 읽어 방향이 뒤집혔다(콜 441K·풋 272K 에서 «P/C 압력 1.62» 빨강).
  //   이제 거래량 상태(pcCallVol·pcPutVol)에서 «파생»한다 — 종목이 바뀌어도 낡은 비율이 남지 않는다.
  //   P/C(pcRatio) = 점수·레일·라벨·AI 가 쓰는 값 / C/P(cpRatio) = «C/P RATIO» 카드가 보이는 역수.
  const pcRatio = pcCallVol != null && pcPutVol != null ? putCallRatio(pcPutVol, pcCallVol) ?? 0 : 0;
  const pcKnown = pcCallVol != null && pcCallVol > 0;
  const pcText = pcKnown ? pcRatio.toFixed(2) : '—';   // 화면에 쓰는 P/C 글자 — 모르면 «0.00» 대신 «—»
  // ⚠️ |순 프리미엄|(콜 − 풋의 절대값)이다. 합계가 아니다 — 합계는 totalPremiumOf(tickerData.flow).
  //    예전 변수 이름(totalPrem) 때문에 화면이 이 값을 «총 프리미엄»으로 불렀다(2026-10-04 MISTAKES #62).
  const [absNetPrem, setAbsNetPrem] = useState(0); // USD
  const [maxPainVal, setMaxPainVal] = useState(0);
  const [volRegime, setVolRegime] = useState('STABLE'); // STABLE, LOADED, ERUPTING
  /* transactions state — removed (orphan: never read in JSX) */
  const [whaleFeed, setWhaleFeed] = useState<{ etDay?: string; ticker: string; session: string; items: any[]; meta: any; sessionDate: string | null; basis?: string | null } | null>(null);
  const [darkPoolTrades, setDarkPoolTrades] = useState<any[]>(lastGoodDarkPool ?? []);
  const [darkPoolMeta, setDarkPoolMeta] = useState<any>(null);
  // 내부자 거래 (다크풀 자리 대체) — SEC Form 4
  const [insiderData, setInsiderData] = useState<any>(null);

  // ── 이상 옵션 활동 (미결제약정 증감 기반) ──────────────────────────
  //   지금까지의 UOA 는 `거래량 ÷ 미결제약정 ≥ 2.0` 이었다. 그 비율은
  //   신규 진입인지 청산인지 **구분하지 못한다.** 실측(NVDA 8/28):
  //     C $225 만기당일  거래 414,949  OI −14,067   ← 비율 7.3 로 1위인데 «청산»
  //     C $200 2027-01   거래  22,552  OI +188,333  ← 비율 0.08 로 탈락인데 «대형 신규»
  //   채택 9건 중 5건이 청산이었고, 탈락 3건이 전부 신규(합 42만 계약)였다.
  //   만기일엔 청산이 거래량을 지배하므로 옛 방식은 그날마다 정확히 거꾸로 간다.
  //   → 미결제약정 «증감»으로 판정한다. 전일 마감 기준이라 화면에 그렇게 표시한다.
  // 히어로 배경 곡선 — 실측 «오늘» 종가열을 받는다(종목 화면이라 1콜).
  // 값이 없으면 null 을 유지해 곡선을 그리지 않는다 — 의사난수로 채우지 않는다.
  useEffect(() => {
    if (!ticker) return;
    let alive = true;
    setHeroSeries(null);
    fetch(`/api/chart?symbol=${encodeURIComponent(ticker)}&range=1d`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (!alive || !j || !Array.isArray(j.data)) return;
        const closes = j.data
          .map((d: any) => Number(d?.close))
          .filter((n: number) => Number.isFinite(n) && n > 0);
        if (closes.length >= 2) setHeroSeries(closes);
      })
      .catch(() => { /* 실패하면 곡선 없음 */ });
    return () => { alive = false; };
  }, [ticker]);

  const [optionsEod, setOptionsEod] = useState<any>(null);
  useEffect(() => {
    if (!ticker) return;
    let alive = true;
    setOptionsEod(null);
    fetch(`/api/flow/options-eod?t=${ticker}`)
      .then(r => r.json())
      .then(d => { if (alive) setOptionsEod(d?.ticker === ticker ? d : { ticker, available: false, reason: 'options-eod-not-loaded' }); })
      .catch(() => { if (alive) setOptionsEod({ ticker, available: false, reason: 'options-eod-not-loaded' }); });
    return () => { alive = false; };
  }, [ticker]);

  /** 신규 진입만 추려 «명목가» 순으로 — 대형주·소형주가 공평하게 겨루도록 */
  const openingPositions = useMemo(() => {
    const cs: any[] = optionsEod?.contracts || [];
    // ★ 만기가 지난 계약을 「신규 포지션 감지」로 띄우면 안 된다 — 그 계약은
    //   오늘 존재하지 않는다. EOD 는 전일 마감 기준이라 SPY 처럼 매일 만기가
    //   있는 종목은 상위 미결제약정 증가가 전부 그날 만기(0DTE)였다.
    //   라우트가 `expired` 를 실어 주지만, s-maxage 600 짜리 «예전 응답»에는
    //   그 필드가 없을 수 있으므로 날짜 비교를 폴백으로 같이 둔다.
    //   ★ [2026-10-03] 폴백도 라우트와 «같은 규칙»(공용 달력 optionExpiryJudge — 만기일 정규장 마감 16:00 ET · 조기 폐장 13:00).
    //   예전 폴백은 «만기일 ≥ 오늘»이라 오늘 만기를 자정까지 살렸고, CDN 에 남은 마감 전 응답(expired:false)이 마감 뒤에도 그대로 그려졌다.
    const isExpired = optionExpiryJudge(Date.now());
    const alive = (c: any) => c.expired !== true && !isExpired(c.expiration);
    return cs
      .filter((c) => c.kind === 'OPENING' && (c.oiChange ?? 0) > 0)
      .filter(alive)
      .map((c) => ({ ...c, notional: (c.oiChange || 0) * 100 * (c.strike || 0) }))
      .sort((a, b) => b.notional - a.notional);
  }, [optionsEod]);

  /** 배너를 띄울 만한가 — 평소엔 안 뜨고 «진짜»일 때만 떠야 의미가 있다 */
  const uoaAlert = useMemo(() => {
    const top = openingPositions[0];
    if (!top) return null;
    const NOTIONAL_MIN = 10_000_000;   // 명목가 1천만 달러
    const OI_MIN = 10_000;             // 또는 미결제약정 1만 계약
    if (top.notional < NOTIONAL_MIN && (top.oiChange || 0) < OI_MIN) return null;
    return top;
  }, [openingPositions]);


  // ── 내부자 거래 (다크풀 자리 대체) ────────────────────────────────
  //   실매매(P 매수 / S 매도)만 카드로 보여준다.
  //   무상부여(A)·옵션행사(M)·세금원천(F)·증여(G)는 «시장에서 산 것»이 아니라
  //   보상·행정 절차다. 섞으면 «내부자가 샀다»는 잘못된 인상을 준다.
  const insiderTrades = useMemo(() => {
    const list: any[] = insiderData?.transactions || [];
    return list.filter((t) => t.code === 'P' || t.code === 'S').slice(0, 20);
  }, [insiderData]);

  const insiderStats = useMemo(() => {
    const buy = insiderTrades.filter((t) => t.code === 'P');
    const sell = insiderTrades.filter((t) => t.code === 'S');
    const buySum = buy.reduce((s: number, t: any) => s + (t.value || 0), 0);
    const sellSum = sell.reduce((s: number, t: any) => s + (t.value || 0), 0);
    return {
      count: insiderTrades.length,
      buyCount: buy.length,
      sellCount: sell.length,
      buySum, sellSum,
      net: buySum - sellSum,
      largest: insiderTrades.reduce((m: number, t: any) => Math.max(m, t.value || 0), 0),
      // 실매매가 없을 때 «무엇은 있었는지»는 숨기지 않는다
      breakdown: insiderData?.breakdown || null,
    };
  }, [insiderTrades, insiderData]);
  // 같은 내부자 순액을 표시하는 세 칸은 부호·정밀도·색을 함께 사용한다.
  const insiderNetDisplay = insiderStats.count === 0 ? '—' : `${insiderStats.net >= 0 ? '+' : '-'}${formatCompactMoney(Math.abs(insiderStats.net), 1)}`;
  const insiderNetColor = insiderStats.count === 0 ? 'var(--text-muted)' : (insiderStats.net >= 0 ? '#10b981' : '#f43f5e');

  const [flowTab, setFlowTab] = useState<'whale' | 'darkpool'>('whale');
  const [activePopover, setActivePopover] = useState<string | null>(null);
  // IV30 백분위의 정본은 iv-percentile 응답. 일시 실패 시 같은 종목·표시 세션의 정상본만 유지한다.
  const [ivRankFeed, setIvRankFeed] = useState<{
    ticker: string; sessionDate: string; value: number | null; unavailable: boolean; collecting: boolean;
  } | null>(null);

  // Click outside to close popovers
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (activePopover && !(e.target as HTMLElement).closest('.popover-container') && !(e.target as HTMLElement).closest('.info-btn')) {
        setActivePopover(null);
      }
    };
    document.addEventListener('click', handleOutsideClick);
    return () => document.removeEventListener('click', handleOutsideClick);
  }, [activePopover]);

  // Compute display prices via util
  const effectiveSession = marketStatus.isHoliday || marketStatus.market === 'closed'
    ? 'CLOSED'
    : (tickerData?.session || tickerData?.rawTickerData?.session || 'CLOSED').toUpperCase();
  const whaleFeedCurrent = whaleFeed?.ticker === ticker.toUpperCase()
    && whaleFeed.session === String(tickerData?.session || tickerData?.rawTickerData?.session || 'CLOSED').toUpperCase();
  const whaleTradesFeed = whaleFeedCurrent ? whaleFeed.items : [];
  const whaleMeta = whaleFeedCurrent ? whaleFeed.meta : null;
  const whaleSessionDate = whaleFeedCurrent ? whaleFeed.sessionDate : null;
  // 'eod-volume' = 직전 마감 세션의 계약별 «일일 거래대금»(체결 원천 없음). 개별 체결이 아니므로 «최대 체결»·LIVE 로 쓰지 않는다.
  const whaleBasis = whaleFeedCurrent ? (whaleFeed.basis ?? null) : null;

  const opiCalculated = useMemo(() => {
    return {
      value: opi,
      isFallback: effectiveSession === 'CLOSED'
    };
  }, [opi, effectiveSession]);

  // [2026-10-20 NB3] 프리미엄·거래량이 직전장 EOD(원천 dataFreshness 가 밝힘)인데 «LIVE FLOW» 배지가 붙었다 —
  // 새 요소 없이 그 배지 자리 글자만 원천 기준일(«10/16 마감»)로. 날짜를 밝히지 않으면 기존 배지 그대로.
  const flowBasisBadge = optionFlowBadgeLabel(tickerData?.flow, locale, ['premium', 'volume']);

  const pickPositiveNumber = (...values: unknown[]) => {
    for (const value of values) {
      if (value == null || value === '') continue;
      const n = typeof value === 'string'
        ? Number(value.replace(/[$,%\s,]/g, ''))
        : Number(value);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  };

  const liveGammaFlipRaw = pickPositiveNumber(
    tickerData?.flow?.gammaFlipLevel,
    tickerData?.rawTickerData?.flow?.gammaFlipLevel,
    tickerData?.flow?.gammaFlip,
    tickerData?.rawTickerData?.flow?.gammaFlip,
    tickerData?.premium?.gammaFlipRaw,
    tickerData?.rawTickerData?.premium?.gammaFlipRaw,
    tickerData?.premium?.gammaFlip,
    tickerData?.rawTickerData?.premium?.gammaFlip,
  );
  const liveGammaFlip = liveGammaFlipRaw
    ? `$${formatLevelPrice(liveGammaFlipRaw)}`
    : '—';
  // [2026-10-04] 감마 판정 유형(API flow.gammaFlipType: EXACT·ALL_LONG·ALL_SHORT·NO_DATA) — 유형은 플립 유무만 설명하고 롱/숏은 순 GEX로 가른다
  const gammaSource = tickerData?.flow ?? tickerData?.rawTickerData?.flow;
  const facts = gammaFacts(gammaSource?.netGex, gammaSource?.gammaFlipLevel, gammaSource?.flipDirection);
  const flowGamma = { ...facts, modelVersion: gammaSource?.modelVersion ?? facts.modelVersion };
  const liveGammaFlipType: unknown = tickerData?.flow?.gammaFlipType ?? tickerData?.rawTickerData?.flow?.gammaFlipType ?? null;

  const { displayPrice, displayChangePct, activeExtPrice, activeExtLabel, activeExtPct, activeExtPctKnown, activeExtAsOf, activeExtCarry } = calcPriceDisplay({
    livePrice: wsPrice?.price || livePrice?.price,
    liveChangePct: wsPrice?.changePct ?? livePrice?.changePercent,
    liveExtPrice: livePrice?.extendedPrice,
    liveExtChangePct: livePrice?.extendedChangePercent,
    liveExtLabel: livePrice?.extendedLabel
      ? (effectiveSession === 'CLOSED' ? `${livePrice.extendedLabel} (CLOSED)` : livePrice.extendedLabel)
      : undefined,
    // ★ [2026-10-05] 정규장 개장 직후(프리 종가 확정 09:47 ET 전) PRE CLOSE 는 잠정값 — 기준 시각을 같이 그린다(Command 와 같다)
    liveExtKind: livePrice?.extendedKind,
    liveExtTime: livePrice?.extendedTime,
    apiDisplayPrice: tickerData?.display?.price || tickerData?.rawTickerData?.display?.price || price || 0,
    apiDisplayChangePct: tickerData?.display?.changePctPct ?? tickerData?.rawTickerData?.display?.changePctPct ?? change,
    session: effectiveSession,
    prevRegularClose: tickerData?.prices?.prevRegularClose || tickerData?.rawTickerData?.prices?.prevRegularClose || tickerData?.prevClose || null,
    prevClose: tickerData?.prevClose || tickerData?.rawTickerData?.prevClose || null,
    regularCloseToday: tickerData?.prices?.regularCloseToday || tickerData?.rawTickerData?.prices?.regularCloseToday || undefined,
    prevChangePct: tickerData?.prices?.prevChangePct ?? tickerData?.rawTickerData?.prices?.prevChangePct,
    fallbackChangePct: tickerData?.display?.changePctPct ?? tickerData?.rawTickerData?.display?.changePctPct ?? change,
    lastTrade: tickerData?.prices?.lastTrade || tickerData?.rawTickerData?.prices?.lastTrade || price || 0,
    extended: tickerData?.extended || tickerData?.rawTickerData?.extended || {},
    prices: tickerData?.prices || tickerData?.rawTickerData?.prices || {},
  });

  const liveRsi = pickPositiveNumber(
    tickerData?.display?.rsi14,
    tickerData?.rawTickerData?.display?.rsi14,
  ) ?? 0;
  const liveVwap = selectVwap(
    tickerData?.vwap,
    tickerData?.rawTickerData?.vwap,
    tickerData?.display?.vwap,
    tickerData?.rawTickerData?.display?.vwap,
  );
  const liveHigh = pickPositiveNumber(
    tickerData?.prices?.high,
    tickerData?.rawTickerData?.prices?.high,
    tickerData?.display?.high,
    tickerData?.rawTickerData?.display?.high,
  ) ?? (displayPrice * 1.015);
  const liveLow = pickPositiveNumber(
    tickerData?.prices?.low,
    tickerData?.rawTickerData?.prices?.low,
    tickerData?.display?.low,
    tickerData?.rawTickerData?.display?.low,
  ) ?? (displayPrice * 0.985);

  const [flash, setFlash] = useState<'up' | 'down' | null>(null);
  const [extFlash, setExtFlash] = useState<'up' | 'down' | null>(null);
  const prevPriceRef = useRef(displayPrice);
  const prevExtPriceRef = useRef(activeExtPrice);
  const displayPriceRef = useRef(displayPrice);
  const displayChangePctRef = useRef(displayChangePct);
  const effectiveSessionRef = useRef(effectiveSession);

  // Dynamic Dark Pool / Squeezes
  const dpPct = tickerData?.flow?.darkPoolPct ? (tickerData.flow.darkPoolPct > 1 ? tickerData.flow.darkPoolPct.toFixed(1) : (tickerData.flow.darkPoolPct * 100).toFixed(1)) + '%' : '—';
  
  let dpVolStr = locale === 'ko' ? 'DP — / 전체 —' : locale === 'ja' ? 'DP — / 全体 —' : 'DP — / Total —';
  if (tickerData?.flow?.darkPoolVol && tickerData?.flow?.darkPoolTotalVol) {
    const v1 = (tickerData.flow.darkPoolVol / 1000).toFixed(1);
    const v2 = (tickerData.flow.darkPoolTotalVol / 1000).toFixed(1);
    const totalLabel = locale === 'ko' ? '전체' : locale === 'ja' ? '全体' : 'Total';
    dpVolStr = 'DP ' + v1 + 'K / ' + totalLabel + ' ' + v2 + 'K';
  }
  
  let dpNetBuyStr = locale === 'ko' ? '순매수 —' : locale === 'ja' ? '純買い —' : 'Net Buy —';
  if (tickerData?.flow?.darkPoolNetBuyVal !== undefined && tickerData?.flow?.darkPoolNetBuyVal !== null) {
    const prefix = tickerData.flow.darkPoolNetBuyVal >= 0 ? '+' : '';
    const val = (tickerData.flow.darkPoolNetBuyVal / 1000).toFixed(1);
    const label = locale === 'ko' ? '순매수' : locale === 'ja' ? '純買い' : 'Net Buy';
    dpNetBuyStr = label + ' ' + prefix + val + 'K';
  }

  const shortPressureNum = pctNumber(tickerData?.flow?.shortVolPct);
  const shortPct = shortPressureNum == null ? '—' : `${shortPressureNum.toFixed(1)}%`;
  
  let shortVolStr = locale === 'ko' ? '공매도 — / 전체 —' : locale === 'ja' ? '空売り — / 全体 —' : 'Short Vol — / Total —';
  if (tickerData?.flow?.shortVol && tickerData?.flow?.shortTotalVol) {
    const s1 = (tickerData.flow.shortVol / 1000000).toFixed(1);
    const s2 = (tickerData.flow.shortTotalVol / 1000000).toFixed(1);
    const shortLabel = locale === 'ko' ? '공매도' : locale === 'ja' ? '空売り' : 'Short Vol';
    const totalLabel = locale === 'ko' ? '전체' : locale === 'ja' ? '全体' : 'Total';
    shortVolStr = shortLabel + ' ' + s1 + 'M / ' + totalLabel + ' ' + s2 + 'M';
  }

  const blockCount = tickerData?.flow?.blockTrades ?? darkPoolMeta?.tradeCount ?? 0;

  useEffect(() => {
    displayPriceRef.current = displayPrice;
    displayChangePctRef.current = displayChangePct;
    effectiveSessionRef.current = effectiveSession;
    if (displayPrice !== prevPriceRef.current) {
      const isUp = displayPrice >= prevPriceRef.current;
      setFlash(isUp ? 'up' : 'down');
      prevPriceRef.current = displayPrice;
      const tId = setTimeout(() => setFlash(null), 450);
      return () => clearTimeout(tId);
    }
  }, [displayPrice, displayChangePct, effectiveSession]);

  useEffect(() => {
    if (effectiveSession !== 'PRE' && effectiveSession !== 'POST') {
      prevExtPriceRef.current = activeExtPrice;
      setExtFlash(null);
      return;
    }
    if (!activeExtPrice || activeExtPrice <= 0) {
      prevExtPriceRef.current = activeExtPrice;
      return;
    }
    if (activeExtPrice !== prevExtPriceRef.current) {
      const isUp = activeExtPrice >= prevExtPriceRef.current;
      setExtFlash(isUp ? 'up' : 'down');
      prevExtPriceRef.current = activeExtPrice;
      const tId = setTimeout(() => setExtFlash(null), 950);
      return () => clearTimeout(tId);
    }
  }, [activeExtPrice, effectiveSession]);

  const resolvedPrevClose = tickerData?.prices?.prevRegularClose || tickerData?.rawTickerData?.prices?.prevRegularClose || tickerData?.prevClose || 0;
  const finalChangeAbs = resolvedPrevClose > 0 ? Math.abs(displayPrice - resolvedPrevClose) : Math.abs(tickerData?.display?.changeAbs || 0);
  const up = displayChangePct >= 0;
  // Always color the change by direction (red down / green up), even when the market is
  // closed — matches the Command page so the two screens stay consistent.
  const priceColorClass = up ? s.pos : s.neg;

  // Check localStorage for unlock timestamp
  //   ★11/20 맥스페인 줄은 바로 위 체인 잠금(unlockScope 'flow_chain')과 같이 열린다 — 다른 화면의 광고 한 편으로는 열리지 않는다(lib/app/adUnlockScope)
  useEffect(() => {
    const checkUnlock = () => {
      setIsLocked(!adScopeUnlockedNow('flow_chain')); // ValueWall 과 같은 판정(이번 실행 사본·옛 해제 포함 — 관문 11201525 ②)
    };
    checkUnlock();
    window.addEventListener('storage', checkUnlock);
    window.addEventListener('signum:unlock', checkUnlock as EventListener);
    const timer = setInterval(checkUnlock, 30_000); // ValueWall(useUnlockState)과 같은 30초 만료 확인(관문 11201528)
    return () => {
      window.removeEventListener('storage', checkUnlock);
      window.removeEventListener('signum:unlock', checkUnlock as EventListener);
      clearInterval(timer);
    };
  }, []);

  // Fetch Ticker Option Flow Data
  const initialLoadRef = useRef(true);
  useEffect(() => {
    if (!ticker) return;
    let cancelled = false;
    let inFlight = false;
    initialLoadRef.current = true;
    let quickRetries = 0;
    let retryTimer: number | undefined;
    let oiRoundNow = 0;   // 이 종목 화면의 갱신 회차(OPI 입력의 새것 판정)
    let ivRequestSequence = 0;
    let ivCommittedSequence = 0;

    async function fetchFlow() {
      if (cancelled || inFlight) return;
      inFlight = true;
      const round = ++oiRoundNow;
      if (initialLoadRef.current) {
        setLoading(true);
        setTickerData(null);
        setSqueezeFallback(null);
        setSqueezeFallbackPending(null);
        setFlowPhaseDone(false);
        setIvRankFeed(null);
        setOiAll(null);
        setFlowOiPcr(null);
        setOiRound(0);
        setWhaleFeed(null);
        setPrice(0);
        setChange(0);
      }
      try {
        const optionalFetch = async (url: string, timeoutMs = 4500) => {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), timeoutMs);
          try {
            return await fetch(url, { signal: controller.signal, cache: 'no-store' });
          } catch {
            return null;
          } finally {
            window.clearTimeout(timer);
          }
        };

        // [2026-10-20] 서버 이력 조회 제한(5초)보다 긴 8초. 시세·다른 보조 JSON의 성공 여부와 독립 반영한다.
        const ivRequestId = ++ivRequestSequence;
        const ivSessionDate = shownRegularSessionDate();
        const ivPromise = (async () => {
          try {
            const ivRes = await optionalFetch(`/api/flow/iv-percentile?ticker=${ticker.toUpperCase()}`, 8000);
            if (!ivRes?.ok || cancelled) return;
            const ivData = await ivRes.json();
            if (cancelled || shownRegularSessionDate() !== ivSessionDate) return;
            if (!ivData || (ivData.ticker != null && ivData.ticker !== ticker.toUpperCase())) return;
            const raw = ivData.percentile;
            const value = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 100
              ? Math.round(raw) : null;
            const unavailable = ivHistoryUnavailable(ivData);
            const collecting = ivRankIsCollecting(ivData);
            // 명시적인 원천 결측만 지운다. 오류·불완전 응답은 지난 정상본을 훼손하지 않는다.
            if (value == null && !(raw === null && (unavailable || collecting || ivData._source === 'dynamodb-no-current'))) return;
            // 시세 실패 후 재시도와 겹친 과거 응답(본문 지연 포함)이 최신 반영값·명시적 결측을 덮지 않게 한다.
            // 재시도 자체가 실패했으면 아직 정상인 이전 응답은 사용할 수 있다.
            if (ivRequestId < ivCommittedSequence) return;
            ivCommittedSequence = ivRequestId;
            setIvRankFeed({ ticker: ticker.toUpperCase(), sessionDate: ivSessionDate, value, unavailable, collecting });
          } catch { /* 요청·본문 실패는 같은 종목·표시 세션의 지난 정상본 유지 */ }
        })();

        // ★2026-10-04 첫 바이트까지 시간 상한 — 서버가 답을 못 만들면 스켈레톤이 끝없이 돌았다(GLD 캡처 39분).
        //   넘기면 catch → «데이터 재연결 중» 카드로 끝나고, 아래 빠른 재시도·30초 주기가 다시 부른다.
        // 35일 OI(전 만기 합계)는 시세 요청과 «동시에» 출발시킨다 — 한 행 읽기라 보통 시세보다 먼저 온다. 받으면 칸만 채운다(실패·행 없음 = «—» 그대로).
        optionalFetch(`/api/app/oi-pcr?t=${ticker.toUpperCase()}`, 4500).then(async (r) => {
          try {
            if (!r || !r.ok || cancelled) return;
            const j = await r.json();
            if (cancelled) return;
            if (typeof j?.callOI === 'number' && typeof j?.putOI === 'number') setOiAll((prev) => newerReading(prev, { callOI: j.callOI, putOI: j.putOI, pcr: measuredOiPcr(j.pcr), round, prev: j.basis === OI_PCR_PREV_BASIS, oiDate: typeof j.oiDate === 'string' ? j.oiDate : null }));   // 늦은 이전 회차 응답은 버린다
          } catch { /* 칸은 «—» 로 남는다 */ }
        });
        setOiRound(round);
        const tickerReqSession = shownRegularSessionDate();   // [T37] 요청 시점 세션 — 응답이 세션 경계를 넘겨 도착하면 스퀴즈 칸에 쓰지 않는다
        const res = await fetchWithTtfbLimit(`/api/live/ticker?t=${ticker.toUpperCase()}&chain=full`, FLOW_TICKER_TTFB_MS, { cache: 'no-store' });
        if (!res.ok) throw new Error();
        const data = await res.json();

        if (cancelled) return;

        setTickerData(data);
        setTickerDataSession(tickerReqSession === shownRegularSessionDate() ? tickerReqSession : null);
        // [T37] 구조 점수가 없으면 커맨드와 같은 문으로 보충 — 종목·세션·회차 확인. AI 재료 준비 완료(flowPhaseDone)는 이 응답까지 기다린다(관문 10310411).
        //   멈춘 본문이 갱신을 막지 않게 요청·본문 전체를 6초 상한(fetchSqueezeFallback: abort + 타이머 경쟁)으로 묶는다 — 상한이 지나면 보충 없이 진행.
        let squeezeFallbackPromise: Promise<void> = Promise.resolve();
        // 구조 값은 점수·등급이 «둘 다» 있을 때만 쓴다 — 커맨드(shortSqueezeMetrics)와 같은 조건(관문 10310415 ①). 아니면 보충.
        if (data?.flow?.squeezeScore == null || data?.flow?.squeezeRisk == null) {
          const sqTicker = ticker.toUpperCase();
          const sqSession = tickerReqSession;
          setSqueezeFallbackPending(round);
          squeezeFallbackPromise = fetchSqueezeFallback(sqTicker, { fetch: (...a) => fetch(...a), setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id) }).then((fb) => {
            if (!fb || cancelled || shownRegularSessionDate() !== sqSession) return;   // 실패·시간 초과 — 같은 세션의 이전 보충값 유지, 없으면 «—»
            setSqueezeFallback((prev) => prev && prev.ticker === sqTicker && prev.round > round ? prev : { ticker: sqTicker, session: sqSession, round, score: fb.score, risk: fb.risk });
          }).finally(() => { if (!cancelled) setSqueezeFallbackPending((prev) => (prev === round ? null : prev)); });   // 취소된 효과는 쓰지 않는다 — 새 효과의 첫 회차가 null 로 초기화
        } else { setSqueezeFallback(null); setSqueezeFallbackPending(null); }
        if (data.display?.price) setPrice(data.display.price);
        if (typeof data.display?.changePctPct === 'number' && Number.isFinite(data.display.changePctPct)) setChange(data.display.changePctPct);

        const flow = data.flow;
        if (flow) {
          // OPI 입력 — 측정값(숫자·숫자 문자열)만, 받은 회차와 함께. 빈 문자열·null 은 결측이라 덮지 않는다(0 으로 바꾸지 않는다) —
          //   그 회차에 oi-pcr 대체값이 오면 pickOiPcr 가 더 새 회차인 그쪽을 쓴다.
          // (pcRatio 는 rawChain 거래량에서 따로 파생한다 — 여기서 건드리지 않는다)
          const measuredPcr = measuredOiPcr(flow.oiPcr);
          if (measuredPcr != null) setFlowOiPcr((prev) => newerReading(prev, { pcr: measuredPcr, round, prev: flow.oiPcrBasis === OI_PCR_PREV_BASIS, oiDate: typeof flow.oiPcrDate === 'string' ? flow.oiPcrDate : null }));
          if (flow.netPremium != null) {
            setAbsNetPrem(Math.abs(flow.netPremium));
            // callPct will be set from rawChain real volumes below
          }
          // [2026-09-29] API 가 «없음»(null)이라고 답하면 비운다 — 이전 종목·이전 응답의 맥스페인이 남지 않게
          if ('maxPain' in flow) setMaxPainVal(Number(flow.maxPain) > 0 ? Number(flow.maxPain) : 0);
          if (data.volatilityRegime?.regime) setVolRegime(data.volatilityRegime.regime);
        }

        setLoading(false);
        initialLoadRef.current = false;

        // [2026-08-29] 다크풀 탭 → 내부자 탭.
        //   다크풀은 현재 플랜에 틱이 없어 측정 불가(응답은 unavailable).
        //   자리를 비우는 대신 SEC Form 4 내부자 신고 거래를 넣는다.
        //   다크풀은 익명이지만 내부자는 «누가·언제·얼마에»가 다 나온다.
        const [dpRes, whaleRes, insRes] = await Promise.all([
          optionalFetch(`/api/flow/dark-pool-trades?ticker=${ticker.toUpperCase()}&limit=20`),
          // [2026-10-19 D07] 3.5초 → 8초: SPY 는 체인이 가장 커서 첫 응답이 3.5초를 넘겨 대시와 고래 0 으로 떨어졌다(2회 중 1회).
          optionalFetch(`/api/live/options/trades?t=${ticker.toUpperCase()}`, 8000),
          optionalFetch(`/api/command/insider?ticker=${ticker.toUpperCase()}`, 5000)
        ]);
        if (cancelled) return;

        if (insRes && insRes.ok) {
          try {
            const insData = await insRes.json();
            if (cancelled) return;
            setInsiderData(insData?.insider || null);
          } catch { if (!cancelled) setInsiderData(null); }
        }

        let dpItems: any[] | null = null;
        let dpMetaNext: any = null;
        if (dpRes && dpRes.ok) {
          const dpData = await dpRes.json();
          dpMetaNext = dpData;
          if (dpData && Array.isArray(dpData.items) && dpData.items.length > 0) {
            dpItems = dpData.items;
          }
        }

        let whaleItems: any[] = [];
        let whaleMetaNext: any = null;
        let whaleSessionDateNext: string | null = null;
        let whaleBasisNext: string | null = null;
        let whaleAnswered = false;   // 이번 회차에 고래 응답을 실제로 받았나(시간 초과나 오류면 false, 지난 정상본 유지)
        if (whaleRes && whaleRes.ok) {
          whaleAnswered = true;
          const whaleData = await whaleRes.json();
          const selected = selectWhaleSession(whaleData, String(data.session || data.rawTickerData?.session || 'CLOSED'));
          whaleItems = selected.items;
          whaleMetaNext = selected.meta;
          whaleSessionDateNext = selected.sessionDate;
          whaleBasisNext = selected.basis ?? null;
        }

        if (cancelled) return;

        // Only commit real trades; if this round returned nothing, keep the last
        // real values (behind the gate) instead of clearing or showing demo.
        if (dpItems && dpItems.length > 0) { lastGoodDarkPool = dpItems; setDarkPoolTrades(dpItems); }
        setDarkPoolMeta(dpMetaNext);
        // [2026-10-19 D07] 시간 초과나 요청 오류(응답 자체를 못 받음)로 같은 종목, 같은 세션의 지난 정상본을 덮지 않는다.
        //   예전엔 무조건 덮어 정상이던 화면이 다음 회차 시간 초과로 비었다. 응답을 받았으면(원천이 결측이라고 답해도) 예전처럼 그대로 반영.
        const whaleNext = {
          etDay: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }),
          ticker: ticker.toUpperCase(),
          session: String(data.session || data.rawTickerData?.session || 'CLOSED').toUpperCase(),
          items: whaleItems,
          meta: whaleMetaNext,
          sessionDate: whaleSessionDateNext,
          basis: whaleBasisNext,
        };
        setWhaleFeed((prev) => {
          // 같은 ET 날짜까지 — 금요일 정규장 화면을 띄운 채 월요일 정규장에 돌아와 시간 초과가 나도 금요일 체결을 붙잡지 않는다(관문 1차)
          const keepPrev = !!prev && prev.etDay === whaleNext.etDay && prev.ticker === whaleNext.ticker && prev.session === whaleNext.session && prev.meta != null
            && !whaleAnswered;
          return keepPrev ? prev : whaleNext;
        });
        await Promise.all([ivPromise, squeezeFallbackPromise]);
        if (cancelled) return;
        // 보조 응답·체인 집계·독립 IV 응답·스퀴즈 보충(6초 상한)까지 반영한 뒤 AI 재료 준비 완료를 표시한다.
        setFlowPhaseDone(true);
      } catch {
        // Transient fetch error: keep the last real values (the gated preview
        // stays populated with real data) rather than clearing or showing demo.
        // [2026-10-04] 첫 응답이 실패·시간 초과면 30초 주기를 기다리지 않고 몇 번만 빨리 다시 부른다(그동안 «데이터 재연결 중» 카드).
        if (!cancelled && initialLoadRef.current && quickRetries < FLOW_QUICK_RETRIES) {
          quickRetries++;
          retryTimer = window.setTimeout(() => { if (!cancelled) fetchFlow(); }, FLOW_QUICK_RETRY_MS);
        }
      } finally {
        inFlight = false;
        if (!cancelled) {
          setLoading(false);
          initialLoadRef.current = false;
        }
      }
    }

    fetchFlow();
    const interval = setInterval(() => { if (!cancelled) fetchFlow(); }, 30000);
    return () => { cancelled = true; clearInterval(interval); window.clearTimeout(retryTimer); };
  }, [ticker]);

  // 실제 체결 피드만 사용한다. 일일 체인 집계는 개별 체결이 아니다.
  const whaleSweeps = useMemo(() => {
    const apiList = whaleTradesFeed.map((tx: any, i: number) => {
      const type = (tx.type ?? tx.optionType ?? '').toUpperCase();
      const expiry = tx.expiry
        ? String(tx.expiry).includes('-')
          ? String(tx.expiry).split('-').slice(1).join('/')
          : String(tx.expiry)
        : '';
      return {
        id: tx.id || `whale-${i}`,
        time: tx.timeET ?? tx.time ?? null,
        tradeDate: tx.tradeDate || null,
        strike: typeof tx.strike === 'number' && Number.isFinite(tx.strike) ? tx.strike : null,
        type: type as 'CALL' | 'PUT',
        expiry,
        size: typeof tx.size === 'number' && Number.isFinite(tx.size) ? tx.size : null,
        px: typeof (tx.price ?? tx.px) === 'number' && Number.isFinite(tx.price ?? tx.px) ? (tx.price ?? tx.px) : null,
        premium: Number(tx.premium || 0),
        dir: tx.side ?? null,
        contractTicker: tx.ticker || ''
      };
    });

    return apiList.filter(tx => (tx.type === 'CALL' || tx.type === 'PUT') && Number.isFinite(tx.premium) && tx.premium >= WHALE_PREMIUM_FLOOR)
      .sort((a, b) => b.premium - a.premium);
  }, [whaleTradesFeed]);

  const filteredDarkPoolTrades = useMemo(() => {
    return darkPoolTrades.filter((tx: any) => tx.isBlock !== false && tx.premium >= 200000);
  }, [darkPoolTrades]);

  const whaleSummary = useMemo(() => {
    const count = whaleSweeps.length;
    const total = whaleSweeps.reduce((sum: number, tx: any) => sum + tx.premium, 0);
    const callSum = whaleSweeps.filter((tx: any) => tx.type === 'CALL').reduce((sum: number, tx: any) => sum + tx.premium, 0);
    const putSum = whaleSweeps.filter((tx: any) => tx.type === 'PUT').reduce((sum: number, tx: any) => sum + tx.premium, 0);
    return { count, total, callSum, putSum };
  }, [whaleSweeps]);

  const dpSummary = useMemo(() => {
    const count = filteredDarkPoolTrades.length;
    const total = filteredDarkPoolTrades.reduce((sum: number, tx: any) => sum + tx.premium, 0);
    const buySum = filteredDarkPoolTrades.filter((tx: any) => tx.side === 'BUY').reduce((sum: number, tx: any) => sum + tx.premium, 0);
    const sellSum = filteredDarkPoolTrades.filter((tx: any) => tx.side === 'SELL').reduce((sum: number, tx: any) => sum + tx.premium, 0);
    return { count, total, buySum, sellSum };
  }, [filteredDarkPoolTrades]);

  const whaleCopy = useMemo(() => WHALE_DP_COPY[locale as keyof typeof WHALE_DP_COPY] || WHALE_DP_COPY.en, [locale]);
  const institutionalTotalLabel = locale === 'ko'
    ? '당일 추적 명목총액'
    : locale === 'ja'
    ? '本日追跡名目総額'
    : 'Tracked notional today';
  const totalCompositionLabel = locale === 'ko'
    ? '총량 구성'
    : locale === 'ja'
    ? '総額構成'
    : 'Total mix';
  // ── 「없는 데이터는 0 이 아니라 없음」 ───────────────────────────
  // 다크풀은 현재 플랜에 틱 데이터가 없어 **측정 자체가 불가**하다.
  // 그런데 `?? 0` 으로 떨어뜨리면 화면에 「다크풀 블록 $0 · 비중 0.0%」가
  // **측정된 사실처럼** 나간다(2026-08-29 앱 실화면에서 확인).
  // 같은 화면의 「숏 압력」은 이미 «—» 로 나오는데 다크풀만 0 이었다.
  // 0% 다크풀은 「기관 개입 없음」이라는 틀린 결론을 만든다.
  const dpUnavailable = darkPoolMeta?.unavailable === true
    || (tickerData?.flow?.darkPoolPct == null && darkPoolMeta?.totalDarkPoolValue == null);
  const dpDayValue = dpUnavailable ? null : Number(darkPoolMeta?.totalDarkPoolValue ?? dpSummary.total ?? 0);
  const dpDayCount = dpUnavailable ? null : Number(tickerData?.flow?.blockTrades ?? darkPoolMeta?.tradeCount ?? filteredDarkPoolTrades.length);
  const dpDayPct = dpUnavailable ? null : (pctNumber(dpPct) ?? pctNumber(darkPoolMeta?.darkPoolPercent));
  const dpNetBuyValue = dpUnavailable ? null : tickerData?.flow?.darkPoolNetBuyVal != null
    ? Number(tickerData.flow.darkPoolNetBuyVal)
    : dpSummary.count > 0 ? dpSummary.buySum - dpSummary.sellSum : null;
  const whaleDayTotal = Number(whaleSummary.total || 0);
  const whaleDayCount = whaleSummary.count;
  // ★ [대표 10/19 ② D10] 고래 총량에 내부자를 넣지 않는다 — «내부자는 공시자료이고 고래는 장중자료». 총량·구성 막대 = 고래 옵션만.
  //   내부자 순매매는 기존 칸에 값 그대로(합산하지 않는 별도 정보).
  const institutionalTotal = whaleDayTotal;
  const whaleCallShare = whaleDayTotal > 0 ? (whaleSummary.callSum / whaleDayTotal) * 100 : null;
  const largestWhalePrint = whaleBasis === 'eod-volume' ? null : (whaleSweeps[0]?.premium ?? null);
  const largestDpPrint = Math.max(0, ...filteredDarkPoolTrades.map((tx: any) => Number(tx.premium || 0)));
  // 최대값의 원천은 선택한 탭과 같아야 한다. EOD 고래 집계에 내부자 신고 금액을 섞지 않는다.
  const largestInstitutionalPrint = flowTab === 'whale'
    ? largestWhalePrint : (insiderStats.count === 0 ? null : insiderStats.largest);
  const whaleBiasScore = whaleCallShare == null ? null : Math.max(-100, Math.min(100, Math.round((whaleCallShare - 50) * 2)));
  // 다크풀 미제공이면 편향 점수를 0(중립)으로 «주장»하지 않고 계산에서 제외한다
  const dpBiasScore = (!dpUnavailable && dpDayValue != null && dpDayValue > 0 && dpNetBuyValue != null && Number.isFinite(dpNetBuyValue))
    ? Math.max(-100, Math.min(100, Math.round((dpNetBuyValue / dpDayValue) * 100)))
    : null;
  // 기존 전체 산식의 가중치(고래 .5 / DP .3 / 공매도 .8)는 유지한다.
  // 결측 입력의 가중치를 제외하고 전체 가중치 1.6으로 재정규화한다.
  const pressureScore = useMemo(() => {
    const signals = [
      { value: whaleBiasScore, weight: dpBiasScore == null ? 0.8 : 0.5 },
      { value: dpBiasScore, weight: 0.3 },
      { value: shortPressureNum == null ? null : -(shortPressureNum - 45), weight: 0.8 },
    ].filter((signal): signal is { value: number; weight: number } => signal.value != null && Number.isFinite(signal.value));
    const weight = signals.reduce((sum, signal) => sum + signal.weight, 0);
    if (weight === 0) return null;
    const weighted = signals.reduce((sum, signal) => sum + signal.value * signal.weight, 0);
    return Math.max(-100, Math.min(100, Math.round(weighted * 1.6 / weight)));
  }, [whaleBiasScore, dpBiasScore, shortPressureNum]);
  const psychologyLabel = pressureScore == null ? '—' : pressureScore >= 20
    ? whaleCopy.chase
    : pressureScore <= -20
    ? whaleCopy.hedge
    : whaleCopy.mixed;
  const psychologyAccent = pressureScore == null ? '#94a3b8' : pressureScore >= 20 ? '#10b981' : pressureScore <= -20 ? '#f43f5e' : '#f59e0b';
  // ── 「블록 강도」 자리 → 내부자 거래 강도 ─────────────────────────
  // 다크풀 블록 건수로 만들던 지표다. 그 데이터가 없으므로
  // 내부자 실매매 건수로 대체한다. 없으면 null(«—»).
  const rawBlockCount = insiderStats.count > 0 ? insiderStats.count : null;
  const formattedBlockCount = rawBlockCount == null
    ? '—'
    : rawBlockCount.toLocaleString(locale === 'ja' ? 'ja-JP' : locale === 'ko' ? 'ko-KR' : 'en-US');
  const convictionPct = pressureScore == null ? null : Math.max(35, Math.min(92, Math.round(
    45
    + Math.abs(pressureScore) * 0.35
    + Math.min(whaleDayCount, 25) * 0.4
    + Math.min(dpDayPct ?? 0, 60) * 0.12
  )));
  // 내부자 실매매 20건이면 100% 로 본다 (다크풀 10,000건 기준을 대체)
  const blockIntensityPct = rawBlockCount == null
    ? null
    : Math.max(5, Math.min(100, Math.round((rawBlockCount / 20) * 100)));
  const isSessionClosed = effectiveSession === 'CLOSED';
  const isFlowStale = Boolean(darkPoolMeta?._stale);
  const isFlowCached = Boolean(darkPoolMeta?._cached || whaleMeta?._cached);
  const flowFreshness = isSessionClosed
    ? whaleCopy.closedData
    : whaleBasis === 'eod-volume'
    ? whaleCopy.closedData
    : isFlowStale
    ? whaleCopy.delayedData
    : isFlowCached
    ? whaleCopy.recentData
    : whaleCopy.liveData;
  const flowPreviewStats = [
    { label: whaleCopy.largestPrint, value: largestInstitutionalPrint == null ? '—' : formatCompactMoney(largestInstitutionalPrint), color: largestInstitutionalPrint != null && largestInstitutionalPrint >= 1000000 ? '#f59e0b' : '#38bdf8' },
    { label: whaleCopy.netBias, value: insiderNetDisplay, color: insiderNetColor },
    { label: whaleCopy.sourceFresh, value: flowFreshness, color: flowFreshness === whaleCopy.liveData ? '#22d3ee' : isSessionClosed ? '#94a3b8' : '#f59e0b' },
  ];

  // Compute real UOA
  const uoaList = useMemo(() => {
    if (!rawChain || rawChain.length === 0) return [];
    const uoas = rawChain.map((c: any) => {
      const strike = c.details?.strike_price || 0;
      const type = (c.details?.contract_type || 'call').toUpperCase();
      const expiry = c.details?.expiration_date ? c.details.expiration_date.split('-').slice(1).join('/') : '';
      const volume = c.day?.volume || 0;
      const oi = c.open_interest || c.day?.open_interest || 1;
      const ratio = volume / oi;

      return {
        strike,
        type,
        expiry,
        volume,
        oi,
        ratio
      };
    }).filter(item => item.ratio >= 2.0 && item.volume > 500);

    return uoas.length > 0 ? uoas.sort((a, b) => b.ratio - a.ratio) : [];
  }, [rawChain]);

  // Handle Search submit
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchInput.trim()) {
      setTicker(searchInput.toUpperCase().trim());
      setIsSearchOpen(false);
    }
  };

  // Handle manual unlock (Simulated for now, AdMob callback in Phase 2)
  const handleUnlock = () => {
    const state = { unlockedUntil: Date.now() + 60 * 60 * 1000, tier: 'premium' };
    localStorage.setItem('signum_ad_unlock', JSON.stringify(state));
    window.dispatchEvent(new Event('signum:unlock'));
    setIsLocked(false);
  };

  // Gauge calculations
  // OPI 를 모르면(null) 판정 «—»·회색·바늘 없음 — 0(BEARISH) 으로 그리지 않는다
  const gaugeColor = opi == null ? 'var(--text-muted)' : opi >= 60 ? 'var(--green)' : opi >= 40 ? 'var(--amber)' : 'var(--red)';
  const gaugeStatus = opiGaugeStatus(opi);
  const rotationAngle = opi == null ? 0 : -90 + (opi / 100) * 180; // maps 0-100 to -90 to +90 degrees

  // ── Task 5: Derived dynamic values for Overview & AI Intel tabs ──
  const ivFeedCurrent = ivRankFeed?.ticker === ticker.toUpperCase()
    && ivRankFeed.sessionDate === shownRegularSessionDate();
  const ivRankVal = ivFeedCurrent ? ivRankFeed.value : null;
  const ivUnavailable = ivFeedCurrent && ivRankFeed.unavailable;
  const ivCollecting = ivFeedCurrent && ivRankFeed.collecting;
  const ivNotProvided = ivRankVal == null && ivUnavailable;
  const ivCollectingNow = ivRankVal == null && ivCollecting;
  const ivSkewVal = tickerData?.flow?.ivSkew ?? null;
  const putFloorValApi = tickerData?.flow?.putFloor ?? null;
  const callWallValApi = tickerData?.flow?.callWall ?? null;
  const atmIvVal = tickerData?.flow?.atmIv ?? tickerData?.unified?.volatility?.atmIv ?? null;

  // ★ [2026-09-25] 콜월·풋플로어는 API(구조 한 벌: 주간 만기 미결제약정, 현물 ±20%)의 값을 쓴다.
  //   예전엔 이 화면만 0~7DTE «거래량»(전일 EOD) 최대 행사가를 같은 이름으로 불러 Command·구조 API 와
  //   값이 갈렸다(COST 9/25: Flow 900/900 vs 구조 945/890). 이름이 같으면 값도 같아야 한다.
  // ★ [2026-09-29] API 가 비면 «--» 다 — 거래량 최대 행사가(다른 정의)로 채우지 않는다. API 는 이제 구조 한 벌이 없거나
  //   정의 게이트(현물이 벽을 넘음 등)에 걸리면 null 을 보낸다. 거래량 분포는 STRIKE 탭 막대에 그대로 있다.
  const putFloorVal = putFloorValApi;
  const callWallVal = callWallValApi;
  // 레벨 묶음의 표식 — «범위 밖»/«—» 판정과 (i) 줄(기준 날짜)에 쓴다(공용: LevelValue·levelInfoNoteMany)
  const levelMeta: LevelMeta = tickerData?.flow ?? null;
  // [10/4] 쓰이지 않던 «ATM IV ÷ √252» 예상 변동 두 줄을 지웠다 — 예상 변동 정의는 src/lib/impliedMove.ts 하나(ATM 스트래들)

  // Nearest expiry from rawChain
  const nearestExpiry = useMemo(() => {
    if (!rawChain || rawChain.length === 0) return null;
    const expiries = rawChain.map((c: any) => c?.expiry || c?.expirationDate).filter(Boolean);
    if (expiries.length === 0) return null;
    const sorted = [...expiries].sort();
    return sorted[0];
  }, [rawChain]);
  const nearestExpiryLabel = nearestExpiry
    ? `${nearestExpiry.slice(5, 7)}/${nearestExpiry.slice(8, 10)} ${t.expiry}`
    : '';

  // Regime label (Options Market Regime)
  const regimeLabel = ivRankVal == null ? '—' : ivRankVal < 30 ? t.lowVol : ivRankVal < 70 ? t.neutral : t.highVol;
  const regimeBadgeClass = ivRankVal == null ? s.badgeAmber : ivRankVal < 30 ? s.badgeGreen : ivRankVal < 70 ? s.badgeAmber : `${s.headerBadge}`;

  // AI Verdict derived values
  const aiIvRank = ivRankVal ?? null;
  const whaleNetBetRaw = tickerData?.flow?.darkPoolNetBuyVal ?? null;
  const whaleNetBetStr = whaleNetBetRaw != null
    ? (Math.abs(whaleNetBetRaw) >= 1000000
      ? `${whaleNetBetRaw >= 0 ? '+' : '-'}$${(Math.abs(whaleNetBetRaw) / 1000000).toFixed(1)}M`
      : `${whaleNetBetRaw >= 0 ? '+' : '-'}$${(Math.abs(whaleNetBetRaw) / 1000).toFixed(0)}K`)
    : '—';

  // ── 9-Factor Option Sentiment Scoring Logic ──
  const netWhalePremium = useMemo(() => {
    return whaleNetBetRaw ?? (callPct == null ? null : absNetPrem * (callPct / 100 - 0.5) * 2);
  }, [whaleNetBetRaw, absNetPrem, callPct]);

  // OPI 몫(−25~+25) — OPI 를 모르면 0(종합 점수는 OI 를 뺀 실측 요인만으로)
  const opiScore = useMemo(() => opiScoreOf(opi), [opi]);

  const whaleScore = useMemo(() => {
    if (netWhalePremium == null) return 0;
    if (netWhalePremium > 500000) return 25;
    if (netWhalePremium > 100000) return 15;
    if (netWhalePremium < -500000) return -25;
    if (netWhalePremium < -100000) return -15;
    return 0;
  }, [netWhalePremium]);

  // ★★ [2026-09-04] 여기 «45.2» 와 «50» 은 측정값이 아니라 **소스에 박아 둔 숫자**였다.
  //   공매도 비율(shortPct)은 Intrinio 플랜 밖이라 늘 비어 있고, IV 랭크도 자주 빈다.
  //   그러면 45.2×0.5 + 50×0.5 = **48%** 가 나와 화면엔 「스퀴즈 확률 48%」가
  //   실제 계산인 것처럼 떴다. 두 입력이 다 없는데도 늘 같은 답이 나오던 이유다.
  //   → 잴 수 있는 것이 하나도 없으면 **null** 이다. 화면은 «—» 를 그린다.
  // [2026-10-19] FINRA 적재본으로 채운 공매도 비중(장외 체결의 공매도 몫)은 스퀴즈 확률 입력으로 쓰지 않는다 — 확률이 아닌 비중이 확률 칸에 나간다(관문 2차).
  // [2026-10-31 T37] IV Rank 도 입력이 아니다 — FINRA 를 빼면 IV Rank 98 이 그대로 «확률 98% 높음»이 됐다(같은 시각 API 스퀴즈 위험 36·MEDIUM).
  //   칸은 같은 /api/live/ticker 응답의 flow.squeezeScore·squeezeRisk(커맨드 squeeze.riskScore·status 와 같은 structure:v3 판)만 그린다.
  //   새 요청 없음 — 30초 갱신·종목 전환·실패 시 유지 규칙은 tickerData 와 같다. 없으면 null(칸 유지 «—»).
  //   값은 API 의 0~100 위험 점수다(보정된 확률 아님) — 칸 표기(«N%»)·라벨은 대표 지시 없이 바꾸지 않는다(라벨 정정은 대표 결정 대기). 다른 종목·지난 세션 응답이면 null.
  const squeezeCurrent = String(tickerData?.ticker ?? '').toUpperCase() === ticker.toUpperCase() && tickerDataSession === shownRegularSessionDate();
  const squeezeFallbackCurrent = squeezeFallback?.ticker === ticker.toUpperCase() && squeezeFallback.session === shownRegularSessionDate();
  const squeezeReading = useMemo(() => flowSqueeze(
    squeezeCurrent && tickerData?.flow?.squeezeScore != null && tickerData?.flow?.squeezeRisk != null ? tickerData.flow
      : squeezeFallbackCurrent ? { squeezeScore: squeezeFallback!.score, squeezeRisk: squeezeFallback!.risk } : null,
  ), [tickerData, squeezeCurrent, squeezeFallback, squeezeFallbackCurrent]);
  const squeezeProb = squeezeReading.score;
  const squeezeLevel = squeezeReading.level;

  const squeezeScore = useMemo(() => {
    if (squeezeProb == null) return 0;   // 못 잰 것은 종합점수에 기여하지 않는다
    let score = 0;
    if (squeezeProb >= 70) score = 15;
    else if (squeezeProb >= 45) score = 8;
    return opiSigned(opi, score, 'squeeze');   // 부호는 OPI 방향 — OPI 를 모르면 0
  }, [squeezeProb, opi]);

  const skewScore = useMemo(() => {
    const val = ivSkewVal ?? 0;
    return Math.max(-15, Math.min(15, -val * 1.5));
  }, [ivSkewVal]);

  const smartScore = useMemo(() => {
    const smartMoneyScore = Math.max(10, Math.min(95, (blockCount / 3)));
    let score = 0;
    if (smartMoneyScore >= 60) score = 10;
    else if (smartMoneyScore >= 40) score = 5;
    else if (smartMoneyScore < 20) score = -5;
    return netWhalePremium == null ? 0 : netWhalePremium >= 0 ? score : -score;
  }, [blockCount, netWhalePremium]);

  const dexScore = useMemo(() => {
    const gammaFlipNum = typeof liveGammaFlip === 'number'
      ? liveGammaFlip
      : parseFloat((liveGammaFlip || '').replace(/[^0-9.]/g, '')) || 0;
    const dist = gammaFlipDistancePct(displayPrice, gammaFlipNum) ?? 0;
    if (dist > 5) return -10;
    if (dist > 2) return -5;
    if (dist < -5) return 10;
    if (dist < -2) return 5;
    return 0;
  }, [liveGammaFlip, displayPrice]);

  const uoaScore = useMemo(() => {
    // ★ [2026-08-30] 예전엔 `거래량÷미결제약정 ≥ 2` 를 만족한 계약 «개수»를 셌다.
    //   그 조건은 만기일 청산에서 가장 잘 맞아서, **청산을 신호로 세고 있었다.**
    //   미결제약정 증감을 알 수 있으면 «신규 진입»만 센다.
    //   (아직 그 데이터가 없는 종목은 기존 방식으로 폴백)
    const openingCount = optionsEod?.summary?.openingCount;
    const uoaCount = typeof openingCount === 'number' ? openingCount : uoaList.length;
    let score = 0;
    if (uoaCount >= 4) score = 5;
    else if (uoaCount >= 2) score = 3;
    return opiSigned(opi, score, 'uoa');
  }, [uoaList, opi, optionsEod]);

  // P/C(풋÷콜) ≥ 2.0 → −5 · ≥ 1.3 → −3 · ≤ 0.5 → +5 · ≤ 0.75 → +3. 거래량을 모르면 0(옛 코드는 미로딩 0 을 «≤0.5 → +5» 로 읽었다)
  const pcScore = useMemo(() => pcScoreOf(pcRatio, pcKnown), [pcRatio, pcKnown]);

  const zdteScore = useMemo(() => {
    const pinStrength = volRegime === 'STABLE' ? 75 : volRegime === 'LOADED' ? 45 : 15;
    let score = 0;
    if (pinStrength >= 60) score = 5;
    else if (pinStrength >= 35) score = 3;
    return opiSigned(opi, score, 'zdte');
  }, [volRegime, opi]);

  const compositeScore = useMemo(() => {
    const flowBonus = netWhalePremium != null && Math.abs(netWhalePremium) > 1000000 ? (netWhalePremium > 0 ? 5 : -5) : 0;
    const score = opiScore + whaleScore + squeezeScore + skewScore + smartScore + dexScore + uoaScore + pcScore + zdteScore + flowBonus;
    return Math.max(-100, Math.min(100, Math.round(score)));
  }, [opiScore, whaleScore, squeezeScore, skewScore, smartScore, dexScore, uoaScore, pcScore, zdteScore, netWhalePremium]);

  const gammaFlipNumForOverview = typeof liveGammaFlip === 'number'
    ? liveGammaFlip
    : parseFloat((liveGammaFlip || '').replace(/[^0-9.]/g, '')) || 0;
  const overviewDirection = compositeScore >= 20 ? 'bullish' : compositeScore <= -20 ? 'bearish' : 'neutral';
  // [2026-12-27] «균형»은 콜·풋 거래량을 쟀을 때만 할 수 있는 말이다 — 결측이면 결측이라고 말한다(중립 문구가 기본값이 되지 않게).
  const overviewSignal = overviewDirection === 'neutral' && callPct == null
    ? { ...flowCopy.signals.neutral, title: '—', body: locale === 'ko' ? '콜·풋 거래량을 아직 확인하지 못해 균형 여부를 판단하지 않습니다.'
      : locale === 'ja' ? 'コール・プットの出来高が未確認のため、均衡かどうかは判断しません。'
      : 'Call and put volume is not available yet, so no balance call is made.' }
    : flowCopy.signals[overviewDirection];
  const overviewAccent = overviewDirection === 'bullish'
    ? '#10b981'
    : overviewDirection === 'bearish'
    ? '#f43f5e'
    : '#f59e0b';
  // ⚠️ 이 라벨은 «콜 거래량 비중(callPct)» 기준이다. 히어로의 NET PREMIUM(순 프리미엄) 라벨은
  //    «순프리미엄 금액(netPremiumVal)» 부호 기준이라 서로 다른 것을 잰다.
  //    비싼 풋이 적게 체결되면 «금액=풋 우세 + 계약수=콜 우세»가 동시에 참일 수 있다.
  //    둘 다 'Call/Put dominant' 로 부르던 시절엔 한 화면에 정반대 두 문구가 떠서
  //    «앱이 틀렸다»로 읽혔다(2026-08-26 PLTR 실화면). 그래서 카드 제목을
  //    「Call/put volume」로 바꿔 무엇을 재는지 드러낸다. 라벨 자체는 그대로 둔다.
  const premiumBiasLabel = callPct == null ? '—' : callPct >= 55
    ? flowCopy.callDominant
    : callPct <= 45
    ? flowCopy.putDominant
    : flowCopy.balanced;
  // [2026-10-04] 플립이 없는데 «감마 플립 아래»로 그렸다(GLD·IWM·XLF·ARKK = ±15% 안 전환 없음). 위 칸(LevelValue)과 같은 판정으로 «범위 밖».
  const gammaCellState = levelCellState(liveGammaFlipRaw, levelMeta, 'gammaFlipLevel');
  const gammaPositionLabel = gammaFlipNumForOverview > 0
    ? (displayPrice >= gammaFlipNumForOverview ? flowCopy.aboveGamma : flowCopy.belowGamma)
    : gammaPlaceholder(gammaCellState, locale, '—');
  const riskStateLabel = volRegime === 'ERUPTING'
    ? flowCopy.erupting
    : volRegime === 'LOADED'
    ? flowCopy.loaded
    : flowCopy.stable;
  // ══════════════════════════════════════════════════════════════════════
  // 진짜 AI 분석 — /api/flow/ai-analysis (Bedrock, 11팩터 교차분석, 3개 국어)
  //
  // ★ [2026-09-10] 이 화면의 「AI 상세 시나리오」는 **AI 가 아니었다.**
  //   광고를 봐야 열리는 칸에 하드코딩 문장 3개가 숫자만 갈아 끼워져 나가고 있었다.
  //   그런데 진짜 AI 분석은 이미 만들어져 **웹(FlowRadar)에서 돌고 있었다** —
  //   앱만 그 API 를 한 번도 부르지 않았을 뿐이다.
  //   (같은 종류: 만들어 둔 것을 화면이 안 쓰는 것. 파일이 아니라 «작동»까지 확인할 것.)
  //
  //   서버가 종목별로 캐시하므로(세션별 TTL) 화면 전환마다 새로 태우지 않는다.
  //   실패해도 화면은 비지 않는다 — 아래 lockedScenario 가 그대로 폴백이다.
  // ══════════════════════════════════════════════════════════════════════
  const [aiFlow, setAiFlow] = useState<any | null>(null);
  const [riskExpanded, setRiskExpanded] = useState(false);
  const aiFlowKeyRef = useRef<string>('');
  const aiPayloadRef = useRef<any>(null);

  // (순 프리미엄 — AI 재료 {NET_PREM} 자리표 값이자 화면 «Net Premium» 값. 재료 조립보다 먼저 선언해야 한다)
  const netPremiumOverview = tickerData?.flow?.dataSource === 'NONE' || tickerData?.flow?.error
    ? null : tickerData?.flow?.netPremium !== undefined
      ? tickerData.flow.netPremium
      : (callPct == null ? null : absNetPrem * (callPct - 50) / 50);

  // 매 렌더에서 «최신 수치»만 ref 에 담아 둔다.
  //
  // ★ [2026-09-10] 처음엔 이 값들을 useEffect 의존성에 넣었다가 버그를 만들었다.
  //   시세가 틱마다 바뀌면 compositeScore·pcRatio 가 바뀌고 → 이펙트가 재실행되고
  //   → cleanup 이 «날아가던 응답»을 cancelled 로 버리고 → ref 가드가 재시도를 막아
  //   **AI 가 영영 안 들어왔다.** 실화면 검증에서 잡았다(API 는 200 인데 화면은 폴백).
  //   → 의존성은 «종목·세션·로케일·준비됨» 네 개뿐. 수치는 ref 로 읽는다.
  aiPayloadRef.current = {
    // ★ [2026-10-04] 이 숫자들이 «어느 종목» 것인지 같이 보낸다 — 서버가 티커와 다르면 생성하지 않는다(lib/ai/flowNumbers).
    ticker: String(tickerData?.ticker || '').toUpperCase() || null,
    // ★ [2026-10-07 앱 강화 T5] 신뢰 레이어 — 서버가 «재료 완결 게이트·자리표·낡음 검사» 경로를 쓰는 표식과 완결 여부, 화면의 순 프리미엄(자리표 {NET_PREM} 값)
    trustLayer: 1,
    materialPhase: flowPhaseDone ? 'complete' : 'partial',
    netPremium: Number.isFinite(netPremiumOverview) ? netPremiumOverview : null,
    currentPrice: price,
    compositeScore,
    session: effectiveSession,
    position: {
      putFloor: putFloorVal || 0,
      callWall: callWallVal || 0,
      distToPut: price > 0 && putFloorVal ? `${(((price - putFloorVal) / price) * 100).toFixed(1)}%` : 'N/A',
      distToCall: price > 0 && callWallVal ? `${(((callWallVal - price) / price) * 100).toFixed(1)}%` : 'N/A',
      zone: callWallVal && price > callWallVal ? 'ABOVE_CALL_WALL'
        : putFloorVal && price < putFloorVal ? 'BELOW_PUT_FLOOR' : 'INSIDE_RANGE',
    },
    factors: {
      opi: { value: opi, score: Math.round(opiScore), label: '' },
      whale: { premium: netWhalePremium == null ? 'N/A' : `$${Math.abs(netWhalePremium / 1000).toFixed(0)}K`, premiumUsd: netWhalePremium == null ? null : Math.abs(netWhalePremium), score: Math.round(whaleScore), bias: netWhalePremium == null ? 'N/A' : netWhalePremium > 0 ? 'BULLISH' : netWhalePremium < 0 ? 'BEARISH' : 'NEUTRAL' },
      squeeze: { probability: squeezeProb ?? 'N/A', score: Math.round(squeezeScore), label: '' },
      ivSkew: { value: ivSkewVal ?? 'N/A', score: Math.round(skewScore), label: '' },
      smartMoney: { score: Math.round(smartScore), label: '' },
      dex: { value: 'N/A', score: Math.round(dexScore), label: '' },
      uoa: { score: Math.round(uoaScore), label: '' },
      // ★ [2026-10-07] P/C = 풋÷콜 (definition 선언 → 서버가 «정정된 재료»로 알아보고 옛 글이 섞이지 않는 별도 캐시(v4)를 쓴다)
      pcRatio: { value: pcKnown ? pcRatio : 'N/A', score: Math.round(pcScore), definition: PC_AI_DEFINITION },
      gex: { pinStrength: 'N/A', score: Math.round(zdteScore), regime: flowGamma.gammaRegime },
    },
    regime: {
      ivPercentile: 'N/A',
      impliedMove: 'N/A',
      maxPain: 0,
      maxPainDist: 'N/A',
      ...flowGamma,
      flipPercentage: gammaFlipNumForOverview > 0 && price > 0
        ? `${(gammaFlipDistancePct(price, gammaFlipNumForOverview) ?? 0).toFixed(1)}%`
        : 'N/A',
      gexRegime: flowGamma.gammaRegime,
    },
    ruleVerdict: { status: overviewDirection },
  };

  // ══════════════════════════════════════════════════════════════════════
  // 진짜 AI 분석 — /api/flow/ai-analysis (Bedrock, 11팩터 교차분석, 3개 국어)
  //
  // ★ 이 화면의 「AI 상세 시나리오」는 **AI 가 아니었다.** 광고를 봐야 열리는 칸에
  //   하드코딩 문장 3개가 숫자만 갈아 끼워져 나갔다. 진짜 AI 분석은 이미 만들어져
  //   **웹(FlowRadar)에서 돌고 있었고** 앱만 그 API 를 한 번도 부르지 않았다.
  //   서버가 종목별로 캐시하므로(세션별 TTL) 화면 전환마다 새로 태우지 않는다.
  //   실패해도 화면은 비지 않는다 — 아래 fallbackScenario 가 그대로 폴백이다.
  // ══════════════════════════════════════════════════════════════════════
  // ★ [2026-10-04] «준비됨» = 가격이 있고 + 그 가격이 지금 종목의 것. 종목을 넘긴 첫 렌더엔 price·벽이 아직 이전 종목 값이라
  //   (price state 는 종목이 바뀌어도 초기화되지 않는다) 그대로 부르면 새 티커 이름에 이전 종목 숫자로 글이 생성·캐시됐다
  //   (10/3 운영: AAPL 글에 PLTR 값, MSFT 글에 NVDA 값 등 5종목). tickerData 는 종목 전환 때 null 로 비워지고 새 응답에서 함께 채워진다.
  const tkNorm = (v: unknown) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // ★ [2026-10-07 앱 강화 T5] + flowPhaseDone — 보조 응답까지 반영된 뒤에만(조기 재료로 생성 금지). 이 값이 true 로 바뀌는 렌더에 이펙트가 돈다.
  const aiReady = price > 0 && tkNorm(tickerData?.ticker) === tkNorm(ticker) && flowPhaseDone && squeezeFallbackPending == null;   // [T37] 스퀴즈 보충(6초 상한) 중엔 미룬다
  // OPI 가 결측이면 서버는 재료 미완결(422)로 새 글을 만들지 않는다 → OPI 가 나중에 채워지면 한 번 다시 부른다(관문 10200222 ②).
  //   «OPI 있음/없음»을 요청 키에 넣는다 — 결측 회차 요청이 아직 날아가는 중에 OPI 가 복구돼도 키가 달라 새 요청이 나간다(관문 10200328 ③).
  //   응답은 «지금 키»의 것만 반영·정리한다(늦게 온 옛 요청의 422 가 새 요청의 키를 지우거나 옛 글이 새 글을 덮지 않게).
  const opiKnown = opi != null;
  const [aiRetry, setAiRetry] = useState(0);
  useEffect(() => {
    if (!(aiFlow?.retryAfterMs > 0)) return;
    const timer = setTimeout(() => {
      if (aiFlowKeyRef.current !== aiFlow.requestKey) return;
      aiFlowKeyRef.current = aiFlow.requestKey + ':retry';
      setAiRetry(n => n + 1);
    }, aiFlow.retryAfterMs);
    return () => clearTimeout(timer);
  }, [aiFlow]);
  useEffect(() => {
    if (!ticker || !aiReady) return;
    const baseKey = `${ticker}:${effectiveSession}:${locale}`;
    const key = `${baseKey}:${opiKnown ? 'opi' : 'no-opi'}:${flowGamma.gammaRegime}:${flowGamma.modelVersion}`;
    if (aiFlowKeyRef.current === key) return;
    const sameView = aiFlowKeyRef.current.startsWith(`${baseKey}:`);
    aiFlowKeyRef.current = key;
    if (!sameView) {
      setAiFlow(null);
      setRiskExpanded(false);
    }
    (async () => {
      try {
        const res = await fetch('/api/flow/ai-analysis', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticker, locale, triggerReason: 'FIRST_LOAD', flowData: aiPayloadRef.current }),
        });
        if (aiFlowKeyRef.current !== key) return;   // 더 새 요청이 있다
        if (!res.ok) { aiFlowKeyRef.current = ''; return; }   // 실패는 다음 기회에 다시
        const data = await res.json();
        if (aiFlowKeyRef.current !== key) return;
        if (data && data.structuralThesis) setAiFlow(data.retryAfterMs ? { ...data, requestKey: key } : data);
        else aiFlowKeyRef.current = '';
      } catch { if (aiFlowKeyRef.current === key) aiFlowKeyRef.current = ''; }
    })();
    // ★ 의존성은 «무엇을 볼 것인가»만. 수치는 ref 로 읽으므로 여기 넣지 않는다.
  }, [ticker, effectiveSession, locale, aiReady, opiKnown, flowGamma.gammaRegime, flowGamma.modelVersion, aiRetry]);

  // 거래량(콜·풋 비중)을 모르면 확신도를 매기지 않는다 — OPI 하나로 «HIGH CONVICTION» 이 되던 자리(12/25 휴장일 체인)
  const convictionLabel = callPct == null
    ? '—'
    : Math.abs(compositeScore) >= 45 || opiExtreme(opi)
    ? flowCopy.highConviction
    : Math.abs(compositeScore) >= 20 || (squeezeProb != null && squeezeProb >= 55)
    ? flowCopy.mediumConviction
    : flowCopy.lowConviction;
  const netPremiumText = compactUsd(netPremiumOverview, true);
  const gammaDistancePct = gammaFlipDistancePct(displayPrice, gammaFlipNumForOverview) ?? 0;
  const gammaDistanceText = gammaFlipNumForOverview > 0
    ? `${gammaDistancePct >= 0 ? '+' : ''}${gammaDistancePct.toFixed(1)}%`
    : gammaPlaceholder(gammaCellState, locale, '--');
  const opiFactorRails = [
    {
      label: flowCopy.factorPcr,
      value: pcText,
      color: pcKnown ? pcRailColor(pcRatio) : 'rgba(148,163,184,.9)',
      width: pcKnown ? Math.max(12, Math.min(100, Math.abs(1 - pcRatio) * 80 + 28)) : 12
    },
    {
      label: flowCopy.factorPremium,
      value: callPct == null ? '—' : `${callPct.toFixed(0)}% Call`,
      color: callPct == null ? '#94a3b8' : callPct >= 55 ? '#10b981' : callPct <= 45 ? '#f43f5e' : '#f59e0b',
      width: callPct == null ? 0 : Math.max(12, Math.min(100, Math.abs(callPct - 50) * 2 + 28))
    },
    {
      label: flowCopy.factorGamma,
      value: gammaDistanceText,
      color: gammaFlipNumForOverview > 0 ? (gammaDistancePct >= 0 ? '#10b981' : '#f43f5e') : 'rgba(148,163,184,.9)',
      width: Math.max(12, Math.min(100, Math.abs(gammaDistancePct) * 16 + 24))
    }
  ];
  // «C/P RATIO» 카드 — 숫자는 C/P(콜÷풋·P/C 의 역수), 우위 문구·색은 P/C 문턱 하나(점수·레일과 같은 기준 — 두 숫자가 서로 모순하지 않는다)
  const pcBiasText = (b: PcBias | null) => b === null ? '—'
    : b === 'strongCall' ? (locale === 'ko' ? '강한 콜 우위' : locale === 'ja' ? '強いコール優位' : 'Strong Call')
    : b === 'call' ? (locale === 'ko' ? '콜 우위' : locale === 'ja' ? 'コール優位' : 'Call dominant')
    : b === 'put' ? (locale === 'ko' ? '풋 우위' : locale === 'ja' ? 'プット優位' : 'Put dominant')
    : b === 'strongPut' ? (locale === 'ko' ? '강한 풋 우위' : locale === 'ja' ? '強いプット優位' : 'Strong Put')
    : (locale === 'ko' ? '균형' : locale === 'ja' ? 'バランス' : 'Balanced');
  const pcBiasColor = (b: PcBias | null, neutral: string) => b === null ? 'var(--text-muted)'
    : (b === 'strongCall' || b === 'call') ? '#10b981' : (b === 'put' || b === 'strongPut') ? '#f43f5e' : neutral;
  const cpVol = pcCallVol == null || pcPutVol == null
    ? { text: '—', bias: null }
    : { text: cpText(pcCallVol, pcPutVol), bias: pcBiasOf(pcCallVol, pcPutVol) };
  const cpOi = oiAll ? { text: cpText(oiAll.callOI, oiAll.putOI), bias: pcBiasOf(oiAll.callOI, oiAll.putOI) } : { text: '—', bias: null as PcBias | null };
  // 결측(«—»)을 «…에 가깝습니다» 문장에 끼우지 않는다 — 아는 값만 적는다
  const regimeInsightText = (callPct == null ? 'IV Rank {ivRank}%, P/C {pcRatio}' : flowCopy.regimeInsight)
    .replace('{ivRank}%', ivRankVal != null ? `${ivRankVal}%` : ivNotProvided ? notProvidedText(locale) : ivCollectingNow ? ivRankCollectingText(locale) : '--%')
    .replace('{ivRank}', `${ivRankVal ?? '--'}`)
    .replace('{pcRatio}', pcText)
    .replace('{bias}', premiumBiasLabel);

  const aiVerdictLabel = overviewSignal.title;
  const aiVerdictBadgeStyle = overviewDirection === 'bullish'
    ? { background: 'rgba(16, 185, 129, 0.12)', color: 'var(--green)', border: '1px solid rgba(16, 185, 129, 0.25)' }
    : overviewDirection === 'neutral'
    ? { background: 'rgba(245, 158, 11, 0.12)', color: 'var(--amber)', border: '1px solid rgba(245, 158, 11, 0.25)' }
    : { background: 'rgba(239, 68, 68, 0.12)', color: 'var(--red)', border: '1px solid rgba(239, 68, 68, 0.25)' };
  const aiOpiColor = opi == null ? 'var(--text-muted)' : opi >= 65 ? 'var(--green)' : opi >= 40 ? 'var(--amber)' : 'var(--red)';

  // Info popover helper components
  // Render FUNCTION (not a component) on purpose: a component defined inside
  // render gets a new identity every render, so React unmounts/remounts its
  // <button> — on the constantly-updating Flow page that replaced the node
  // mid-tap and iOS WKWebView dropped the click. Inlining the element instead
  // lets React reconcile (reuse) the same DOM node, so taps always land.
  const renderInfoBtn = (popKey: string) => (
    <button
      className="info-btn"
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setActivePopover(activePopover === popKey ? null : popKey);
      }}
      style={{
        width: 18,
        height: 18,
        borderRadius: '50%',
        flex: '0 0 auto',
        padding: 0,
        marginLeft: '6px',
        color: activePopover === popKey ? '#06121a' : 'var(--cyan)',
        background: activePopover === popKey ? 'var(--cyan)' : 'var(--cyan-dim)',
        border: '1px solid var(--cyan)',
        boxShadow: 'var(--glow-cyan)',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 11,
        fontWeight: 800,
        fontStyle: 'italic',
        lineHeight: 1,
        outline: 'none',
        transition: 'all 0.2s ease',
        verticalAlign: 'middle'
      }}
    >
      i
    </button>
  );

  const renderPopover = (popKey: string, text: string, title: string, note?: string | null) => {
    if (activePopover !== popKey) return null;
    return (
      <div 
        className="popover-container animate-in fade-in zoom-in-95 duration-150"
        style={{
          position: 'absolute',
          top: '42px',
          left: '14px',
          right: '14px',
          background: 'linear-gradient(135deg, rgba(8, 20, 38, 0.88), rgba(13, 30, 52, 0.72))',
          border: '1px solid rgba(6, 182, 212, 0.3)',
          borderRadius: '12px',
          padding: '11px 12px',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04), 0 16px 34px -12px rgba(0, 0, 0, 0.72), 0 8px 18px -12px rgba(6, 182, 212, 0.55)',
          zIndex: 100,
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
          <span style={{ fontSize: '11px', fontWeight: 900, color: 'var(--cyan)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {title}
          </span>
          <button 
            type="button"
            onClick={(e) => { e.stopPropagation(); setActivePopover(null); }}
            aria-label="Close info"
            style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '18px', height: '18px', borderRadius: '50%', fontSize: 0, lineHeight: 0, backgroundImage: 'linear-gradient(45deg, transparent 45%, rgba(148,163,184,0.95) 46%, rgba(148,163,184,0.95) 54%, transparent 55%), linear-gradient(-45deg, transparent 45%, rgba(148,163,184,0.95) 46%, rgba(148,163,184,0.95) 54%, transparent 55%)' }}
          >
            ✕
          </button>
        </div>
        <div style={{ fontSize: '11px', lineHeight: '1.45', color: '#b4c6ef', fontWeight: 600, textAlign: 'left' }}>
          {text}
        </div>
        {note ? (
          <div style={{ marginTop: '8px', paddingTop: '7px', borderTop: '1px solid rgba(148,163,184,0.18)', fontSize: '10.5px', lineHeight: '1.5', color: 'var(--text-muted)', fontWeight: 600, textAlign: 'left', whiteSpace: 'pre-line', fontVariantNumeric: 'tabular-nums' }}>
            {note}
          </div>
        ) : null}
      </div>
    );
  };

  const renderWhaleCard = (tx: any, idx: number) => {
    const isCall = tx.type === 'CALL';
    const dirColor = tx.dir === 'ASK' ? '#10b981' : tx.dir === 'BID' ? '#ef4444' : '#f59e0b';
    const impactLabel = tx.premium > 500000 ? whaleCopy.impactHigh : tx.premium > 100000 ? whaleCopy.impactMid : whaleCopy.impactLow;
    // ⚠️ 아래에서 `${impactColor}33` 처럼 알파를 이어 붙인다. CSS 변수엔 그게
    //    안 되므로(선언이 통째로 무시된다) 마지막 분기도 16진 리터럴이어야 한다.
    const impactColor = tx.premium > 500000 ? '#ef4444' : tx.premium > 100000 ? '#f59e0b' : '#22d3ee';
    const cost = tx.size > 0 ? tx.premium / (tx.size * 100) : tx.px;
    const bep = tx.strike == null || cost == null ? null : isCall ? tx.strike + cost : tx.strike - cost;

    return (
      <div
        key={tx.id || idx}
        style={{
          flex: '0 0 78%',
          scrollSnapAlign: 'start',
          background: isCall
            ? 'linear-gradient(145deg, rgba(8, 47, 73, 0.52), rgba(15, 23, 42, 0.78))'
            : 'linear-gradient(145deg, rgba(76, 5, 25, 0.42), rgba(15, 23, 42, 0.78))',
          border: `1px solid ${isCall ? 'rgba(16,185,129,0.34)' : 'rgba(244,63,94,0.3)'}`,
          borderRadius: '14px',
          padding: '12px 14px',
          position: 'relative',
          boxShadow: isCall
            ? 'inset 0 1px 0 rgba(255,255,255,0.08), 0 12px 26px rgba(16,185,129,0.05)'
            : 'inset 0 1px 0 rgba(255,255,255,0.08), 0 12px 26px rgba(244,63,94,0.05)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '152px',
          overflow: 'hidden'
        }}
      >
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(circle at 18% 0%, rgba(255,255,255,0.12), transparent 32%)' }} />
        {/* Ticker & Type */}
        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 900, color: '#ffffff' }}>{ticker}</span>
            <span style={{
              fontSize: '8px',
              fontWeight: 900,
              padding: '2px 5px',
              borderRadius: '4px',
              background: isCall ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.08)',
              color: isCall ? '#10b981' : '#ef4444',
              border: `1px solid ${isCall ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)'}`
            }}>
              {isCall ? 'CALL' : 'PUT'} | {tx.expiry || '—'}
            </span>
          </div>
          <span style={{ fontSize: '8px', fontWeight: 900, color: impactColor, background: 'rgba(255,255,255,0.04)', padding: '3px 6px', borderRadius: '999px', border: `1px solid ${impactColor}33`, whiteSpace: 'nowrap' }}>
            IMPACT {impactLabel}
          </span>
        </div>

        {/* Premium & Strike */}
        <div style={{ position: 'relative', margin: '10px 0 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <span style={{ fontSize: '8px', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
              {whaleCopy.premium}
            </span>
            <span className="tnum" style={{ fontSize: '17px', fontWeight: 900, color: dirColor }}>
              {compactUsd(tx.premium)}
            </span>
          </div>
          <div style={{ textAlign: 'right' }}>
            <span style={{ fontSize: '8px', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
              {whaleCopy.strike}
            </span>
            <span className="tnum" style={{ fontSize: '15px', fontWeight: 900, color: '#ffffff' }}>
              {tx.strike == null ? '—' : `$${tx.strike}`}
            </span>
          </div>
        </div>

        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px', marginBottom: '8px' }}>
          <div style={{ padding: '7px 8px', borderRadius: '9px', background: 'rgba(2, 6, 23, 0.25)', border: '1px solid transparent' }}>
            <span style={{ display: 'block', fontSize: '8px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{whaleCopy.cost}</span>
            <span className="tnum" style={{ fontSize: '12px', fontWeight: 900, color: '#e2e8f0' }}>{cost == null ? '—' : `$${cost.toFixed(2)}`}</span>
          </div>
          <div style={{ padding: '7px 8px', borderRadius: '9px', background: 'rgba(2, 6, 23, 0.25)', border: '1px solid transparent', textAlign: 'right' }}>
            <span style={{ display: 'block', fontSize: '8px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{whaleCopy.bep}</span>
            <span className="tnum" style={{ fontSize: '12px', fontWeight: 900, color: bep == null ? '#94a3b8' : bep >= displayPrice ? '#10b981' : '#f43f5e' }}>{bep == null ? '—' : `$${bep.toFixed(2)}`}</span>
          </div>
        </div>

        {/* Time & Side */}
        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9px', color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '7px' }}>
          <span>{tx.time ?? (whaleBasis === 'eod-volume' ? whaleSessionDate : tx.tradeDate?.slice(0, 10)) ?? '—'}</span>
          <span style={{ fontWeight: 800, color: '#ffffff' }}>
            {tx.dir ?? '—'}
          </span>
        </div>
      </div>
    );
  };

  const renderInsiderCard = (tx: any, idx: number) => {
    const isBuy = tx.code === 'P';
    const sideColor = isBuy ? '#10b981' : '#ef4444';
    const sideText = isBuy ? 'INSIDER - BUY' : 'INSIDER - SELL';
    return (
      <div
        key={idx}
        style={{
          flex: '0 0 78%',
          scrollSnapAlign: 'start',
          background: isBuy
            ? 'linear-gradient(145deg, rgba(6, 78, 59, 0.42), rgba(15, 23, 42, 0.78))'
            : 'linear-gradient(145deg, rgba(76, 5, 25, 0.4), rgba(15, 23, 42, 0.78))',
          border: `1px solid ${isBuy ? 'rgba(16,185,129,0.34)' : 'rgba(244,63,94,0.3)'}`,
          borderRadius: '14px',
          padding: '12px 14px',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '138px',
          overflow: 'hidden',
        }}
      >
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(circle at 18% 0%, rgba(255,255,255,0.12), transparent 32%)' }} />
        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{
            fontSize: '8px', fontWeight: 900, padding: '2px 5px', borderRadius: '4px',
            background: isBuy ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.08)',
            color: sideColor,
            border: `1px solid ${isBuy ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)'}`,
          }}>{sideText}</span>
          {tx.isDerivative && (
            <span style={{ fontSize: '8px', fontWeight: 800, color: '#f59e0b', background: 'rgba(245,158,11,0.08)', padding: '2px 5px', borderRadius: '4px' }}>
              DERIV
            </span>
          )}
        </div>

        <div style={{ position: 'relative', marginTop: 8 }}>
          <div style={{ fontSize: '11px', fontWeight: 900, color: '#ffffff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {tx.name}
          </div>
          <div style={{ fontSize: '9px', color: 'var(--text-muted)', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {tx.title || (tx.isDirector ? 'Director' : tx.isOfficer ? 'Officer' : '')}
          </div>
        </div>

        <div style={{ position: 'relative', margin: '8px 0 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <span style={{ fontSize: '8px', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase' }}>{whaleCopy.value}</span>
            <span className="tnum" style={{ fontSize: '17px', fontWeight: 900, color: sideColor }}>
              {formatCompactMoney(tx.value || 0, 1)}
            </span>
          </div>
          <div style={{ textAlign: 'right' }}>
            <span style={{ fontSize: '8px', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase' }}>{whaleCopy.price}</span>
            <span className="tnum" style={{ fontSize: '15px', fontWeight: 900, color: '#ffffff' }}>
              {tx.pricePerShare > 0 ? `$${Number(tx.pricePerShare).toFixed(2)}` : '—'}
            </span>
          </div>
        </div>

        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9px', color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '7px' }}>
          <span>{tx.transactionDate || tx.date}</span>
          <span style={{ fontWeight: 800, color: '#ffffff' }}>
            {Number(tx.shares || 0).toLocaleString()} {whaleCopy.shares}
          </span>
        </div>
      </div>
    );
  };

  const renderDarkPoolCard = (tx: any, idx: number) => {
    const isBuy = tx.side === 'BUY';
    const isSell = tx.side === 'SELL';
    const sideColor = isBuy ? '#10b981' : isSell ? '#ef4444' : 'var(--text-muted)';
    const sideText = isBuy ? 'BLOCK - BUY' : isSell ? 'BLOCK - SELL' : 'NEUTRAL';

    return (
      <div
        key={idx}
        style={{
          flex: '0 0 78%',
          scrollSnapAlign: 'start',
          background: isBuy
            ? 'linear-gradient(145deg, rgba(6, 78, 59, 0.42), rgba(15, 23, 42, 0.78))'
            : isSell
            ? 'linear-gradient(145deg, rgba(76, 5, 25, 0.4), rgba(15, 23, 42, 0.78))'
            : 'linear-gradient(145deg, rgba(30, 41, 59, 0.5), rgba(15, 23, 42, 0.78))',
          border: `1px solid ${isBuy ? 'rgba(16,185,129,0.34)' : isSell ? 'rgba(244,63,94,0.3)' : 'rgba(255,255,255,0.1)'}`,
          borderRadius: '14px',
          padding: '12px 14px',
          position: 'relative',
          boxShadow: isBuy
            ? 'inset 0 1px 0 rgba(255,255,255,0.08), 0 12px 26px rgba(16,185,129,0.05)'
            : isSell
            ? 'inset 0 1px 0 rgba(255,255,255,0.08), 0 12px 26px rgba(244,63,94,0.05)'
            : 'inset 0 1px 0 rgba(255,255,255,0.08)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '138px',
          overflow: 'hidden'
        }}
      >
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(circle at 18% 0%, rgba(255,255,255,0.12), transparent 32%)' }} />
        {/* Ticker & Side */}
        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 900, color: '#ffffff' }}>{ticker}</span>
            <span style={{
              fontSize: '8px',
              fontWeight: 900,
              padding: '2px 5px',
              borderRadius: '4px',
              background: isBuy ? 'rgba(16,185,129,0.08)' : isSell ? 'rgba(239,68,68,0.08)' : 'rgba(255,255,255,0.04)',
              color: sideColor,
              border: `1px solid ${isBuy ? 'rgba(16,185,129,0.15)' : isSell ? 'rgba(239,68,68,0.15)' : 'rgba(255,255,255,0.08)'}`
            }}>
              {sideText}
            </span>
          </div>
          <span style={{ fontSize: '8px', fontWeight: 800, color: 'var(--text-muted)', background: 'rgba(255,255,255,0.02)', padding: '2px 5px', borderRadius: '4px' }}>
            {tx.exchangeName}
          </span>
        </div>

        {/* Value & Price */}
        <div style={{ position: 'relative', margin: '10px 0 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <span style={{ fontSize: '8px', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
              {whaleCopy.value}
            </span>
            <span className="tnum" style={{ fontSize: '17px', fontWeight: 900, color: 'var(--cyan)' }}>
              ${(tx.premium / 1000).toFixed(0)}K
            </span>
          </div>
          <div style={{ textAlign: 'right' }}>
            <span style={{ fontSize: '8px', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
              {whaleCopy.price}
            </span>
            <span className="tnum" style={{ fontSize: '15px', fontWeight: 900, color: '#ffffff' }}>
              ${tx.price.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Size & Time */}
        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9px', color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '7px' }}>
          <span>{tx.timeET}</span>
          <span style={{ fontWeight: 800, color: '#ffffff' }}>
            {(tx.size / 1000).toFixed(1)}K {whaleCopy.shares}
          </span>
        </div>
      </div>
    );
  };

  const BRAND_COLORS: Record<string, { color: string, glow: string }> = {
    NVDA: { color: '#76b900', glow: 'rgba(118, 185, 0, 0.4)' },
    TSLA: { color: '#cc0000', glow: 'rgba(204, 0, 0, 0.4)' },
    AAPL: { color: '#a2aaad', glow: 'rgba(162, 170, 173, 0.4)' },
    SPY: { color: '#0ea5e9', glow: 'rgba(14, 165, 233, 0.4)' },
    QQQ: { color: '#22d3ee', glow: 'rgba(34, 211, 238, 0.4)' }
  };

  return (
    <div className={dashStyles.page} style={{ paddingBottom: '160px' }}>
      {/* HEADER */}
      <header className="app-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          {/* Heartbeat/Pulse Icon SVG */}
          <svg className={wlStyles.flowPulse} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--cyan)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ filter: 'drop-shadow(0 0 4px rgba(6, 182, 212, 0.5))' }}>
            <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
          </svg>
          <div className={dashStyles.headerTitle} style={{ font: 'var(--f-h2)', fontWeight: 800 }}>
            {t.title}
          </div>
          {/* ★ AI 배지 — 높이 20px 고정. 후광은 absolute 라 헤더 높이를 밀지 않는다. */}
          <AiBadge locale={locale} />
        </div>
        {/* 간격 12 → 8: 하트 버튼이 들어갈 자리. 375폭 이하는 제목 앞 맥박 아이콘을 접어 제목이 잘리지 않게(flowPulse) */}
        <div className={dashStyles.headerActions} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {/* 내 종목 하트 — 검색 왼쪽. 플로우는 ?t= 를 처음 한 번만 읽고 칩·검색은 상태만 바꾸므로
              URL 이 아니라 «지금 보고 있는 종목(ticker 상태)»을 따른다(기획서 11-4). */}
          {mounted && <StarButton ticker={ticker} src="flow" variant="bare" />}
          {/* Search Toggle Button — 아이콘만 있는 버튼이라 레이블을 단다(3개 언어 · C20) */}
          <button
            type="button"
            aria-label={locale === 'ko' ? '종목 검색' : locale === 'ja' ? '銘柄を検索' : 'Search stocks'}
            aria-expanded={isSearchOpen}
            onClick={() => setIsSearchOpen(!isSearchOpen)}
            style={{
              background: 'none',
              border: 'none',
              padding: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: isSearchOpen ? 'var(--cyan)' : 'rgba(255, 255, 255, 0.7)',
              transition: 'all 0.2s ease',
              outline: 'none',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--cyan)';
            }}
            onMouseLeave={(e) => {
              if (!isSearchOpen) {
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.7)';
              }
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
          {(() => {
            // Reflect the ACTUAL session (was hardcoded LIVE even when closed).
            const b = effectiveSession === 'REG' ? { label: 'LIVE', color: '#10b981' }
              : effectiveSession === 'PRE' ? { label: 'PRE-MKT', color: '#f59e0b' }
              : effectiveSession === 'POST' ? { label: 'POST-MKT', color: '#22d3ee' }
              : { label: 'CLOSED', color: '#94a3b8' };
            const pulse = effectiveSession === 'REG' || effectiveSession === 'PRE' || effectiveSession === 'POST';
            return (
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', font: 'var(--f-micro)', fontWeight: 800, color: b.color, letterSpacing: '0.05em' }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: b.color, boxShadow: pulse ? `0 0 6px ${b.color}` : 'none' }} />
                {b.label}
              </span>
            );
          })()}
        </div>
      </header>

      {/* SEARCH BAR (Toggleable) */}
      {isSearchOpen && (
        <form onSubmit={handleSearch} style={{ padding: '12px 16px 6px', display: 'flex', justifyContent: 'center', width: '100%', boxSizing: 'border-box' }}>
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '7px' }}>
          <div style={{ display: 'flex', gap: '8px', width: '100%', alignItems: 'center', position: 'relative' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              {/* Magnifying Glass Icon on Left */}
              <span style={{ position: 'absolute', left: '15px', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', pointerEvents: 'none', opacity: 0.9, zIndex: 2 }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--cyan)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </span>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={flowCopy.searchPlaceholder}
                style={{
                  width: '100%',
                  height: '44px',
                  background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.72), rgba(30, 41, 59, 0.48))',
                  border: '1px solid rgba(125, 211, 252, 0.22)',
                  borderRadius: '16px',
                  padding: '0 76px 0 40px',
                  font: 'var(--f-small)',
                  fontWeight: 800,
                  color: 'var(--text)',
                  outline: 'none',
                  transition: 'all 0.3s ease',
                  backdropFilter: 'blur(16px) saturate(180%)',
                  WebkitBackdropFilter: 'blur(16px) saturate(180%)',
                  boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 14px 34px rgba(0, 0, 0, 0.34), 0 0 24px rgba(6, 182, 212, 0.08)',
                  boxSizing: 'border-box'
                }}
              />
              <span style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                font: 'var(--f-micro)',
                fontWeight: 900,
                color: 'var(--cyan)',
                letterSpacing: '0.08em',
                background: 'rgba(6, 182, 212, 0.1)',
                border: '1px solid rgba(6, 182, 212, 0.2)',
                borderRadius: '999px',
                padding: '4px 8px',
                pointerEvents: 'none'
              }}>
                {flowCopy.searchCta}
              </span>
            </div>
            {/* Close Search Button */}
            <button
              type="button"
              className="close-search-btn"
              onClick={() => setIsSearchOpen(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '44px',
                height: '44px',
                background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.72), rgba(30, 41, 59, 0.5))',
                border: '1px solid transparent',
                borderRadius: '14px',
                cursor: 'pointer',
                color: 'rgba(255, 255, 255, 0.7)',
                transition: 'all 0.2s ease',
                outline: 'none',
                boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 14px 34px rgba(0, 0, 0, 0.28)',
                backdropFilter: 'blur(16px) saturate(180%)',
                WebkitBackdropFilter: 'blur(16px) saturate(180%)',
                boxSizing: 'border-box'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.2)';
                e.currentTarget.style.color = '#ffffff';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.12)';
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.7)';
              }}
            >
              {/* Close/Cross (X) Icon SVG */}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '0 4px 0 6px' }}>
            <span style={{ font: 'var(--f-micro)', color: 'rgba(180, 198, 239, 0.72)', fontWeight: 700, lineHeight: 1.25 }}>
              {flowCopy.searchHint}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              {[0, 1, 2].map((dot) => (
                <span key={dot} style={{
                  width: 4,
                  height: 4,
                  borderRadius: '50%',
                  background: dot === 1 ? 'var(--cyan)' : 'rgba(34, 211, 238, 0.35)',
                  boxShadow: dot === 1 ? '0 0 8px rgba(34, 211, 238, 0.9)' : 'none'
                }} />
              ))}
            </span>
          </div>
          </div>
        </form>
      )}

      {/* UNDERLYER TICKER TABS — recently-viewed (searched) first, then popular,
          matching the Command page's quick-pick behaviour. */}
      <div style={{ display: 'flex', gap: '10px', padding: '12px 16px', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }} className="no-scrollbar">
        {chipTickers.map((sym, i) => {
          const brand = BRAND_COLORS[sym] || { color: 'var(--cyan)', glow: 'rgba(6, 182, 212, 0.3)' };
          const isActive = ticker === sym;
          const fav = i < favTickers.length;
          return (
            <Fragment key={sym}>
            {i === favTickers.length && favTickers.length > 0 && (
              <i aria-hidden="true" style={{ flex: '0 0 auto', width: 1, height: 20, alignSelf: 'center', background: 'rgba(255,255,255,0.12)' }} />
            )}
            <button
              onClick={() => {
                setTicker(sym);
                setSearchInput(sym);
              }}
              // 칩은 «NVDA, 내 종목»으로 읽힌다(배지 기호를 이름에 넣지 않는다 — 별 시절 «★ NVDA» 대신 · C20) — 하트 버튼과 같은 레이블
              aria-label={fav ? starToggleAria(sym, locale) : undefined}
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                height: '32px',
                minHeight: 0,
                padding: '0 14px',
                boxSizing: 'border-box',
                borderRadius: 'var(--r-pill)',
                border: '1px solid',
                borderColor: isActive ? brand.color : 'rgba(255,255,255,0.06)',
                background: isActive ? 'rgba(30, 41, 59, 0.55)' : 'rgba(255,255,255,0.02)',
                color: isActive ? '#ffffff' : 'var(--text-dim)',
                font: 'var(--f-micro)',
                fontWeight: 700,
                lineHeight: 1,
                cursor: 'pointer',
                transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                boxShadow: isActive ? `0 0 12px ${brand.glow}` : 'none',
                flexShrink: 0,
                outline: 'none'
              }}
            >
              {fav && <StarBadge variant="chip" />}
              <AppTickerLogo symbol={sym} size={18} />
              <span>{sym}</span>
            </button>
            </Fragment>
          );
        })}
      </div>

      {/* ── LOADING SKELETON ── */}
      {loading && (
        <div style={{ padding: '0 16px', display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '16px' }}>
          {/* Price card skeleton */}
          <div className="app-skeleton" style={{ height: '180px', borderRadius: '12px' }} />
          {/* Tab bar skeleton */}
          <div className="app-skeleton" style={{ height: '44px', borderRadius: '10px' }} />
          {/* Content skeleton */}
          <div className="app-skeleton" style={{ height: '200px', borderRadius: '12px' }} />
          <div className="app-skeleton" style={{ height: '150px', borderRadius: '12px' }} />
        </div>
      )}

      {/* ── MAIN CONTENT (hidden during loading) ── */}
      {!loading && !tickerData && (
        <div style={{ padding: '0 16px', marginTop: '16px' }}>
          <SessionErrorMark />
          <div
            className="premium-card"
            style={{
              padding: '18px',
              borderColor: 'rgba(255, 176, 32, 0.35)',
              background: 'linear-gradient(135deg, rgba(255,176,32,0.10), rgba(9,15,28,0.92))'
            }}
          >
            <div className="app-label" style={{ color: '#ffb020', marginBottom: '8px' }}>{locale === 'ko' ? '데이터 재연결 중' : locale === 'ja' ? 'データ再接続中' : 'DATA RECONNECTING'}</div>
            <h2 style={{ margin: 0, fontSize: '18px', color: '#f8fbff' }}>{locale === 'ko' ? '데이터를 준비하고 있습니다' : locale === 'ja' ? 'データを準備しています' : 'Flow data is warming up'}</h2>
            <p style={{ margin: '8px 0 0', color: '#aeb9c9', fontSize: '13px', lineHeight: 1.5 }}>
              {locale === 'ko' ? '실시간 데이터가 아직 응답하지 않았습니다. 페이지를 다시 열거나 잠시 후 재시도하세요.' : locale === 'ja' ? 'リアルタイムデータがまだ応答していません。ページを再度開くか、しばらくしてから再試行してください。' : 'Live ticker data did not respond yet. Reopen this page or try again in a moment.'}
            </p>
          </div>
        </div>
      )}

      {!loading && tickerData && (<>

      {/* ── PRICE CARD v2 (From cmd/page.tsx) ── */}
      {(() => {
        const sessionLabel = effectiveSession === 'REG' ? 'MARKET OPEN'
          : effectiveSession === 'PRE' ? 'PRE-MARKET'
          : effectiveSession === 'POST' ? 'AFTER HOURS'
          : 'MARKET CLOSED';

        const isOpen = effectiveSession === 'REG';
        const isPrePost = effectiveSession === 'PRE' || effectiveSession === 'POST';
        const hasExt = activeExtPrice > 0 && activeExtLabel;
        // ★ [2026-10-05] 애프터 첫 체결 전에 잇는 오늘 PRE CLOSE(activeExtCarry)는 닫힌 칸 모양 — Command 와 같다
        const extIsLive = isPrePost && !activeExtCarry;
        const extCardClassName = [
          s.heroExtCard,
          extIsLive ? s.extLive : s.extClosed,
          extIsLive && extFlash ? s[extFlash === 'up' ? 'extUp' : 'extDown'] : '',
        ].filter(Boolean).join(' ');
        // 잠정값의 기준 시각(ET) — 확정값이면 그리지 않는다
        const extAsOfText = activeExtAsOf
          ? (locale === 'ko' ? `${activeExtAsOf} ET 기준` : locale === 'ja' ? `${activeExtAsOf} ET 時点` : `as of ${activeExtAsOf} ET`)
          : null;

        const companyName = tickerData?.name || tickerData?.company || tickerData?.rawTickerData?.name || (ticker === 'NVDA' ? 'NVIDIA Corp' : ticker === 'TSLA' ? 'Tesla Inc' : ticker === 'AAPL' ? 'Apple Inc' : ticker === 'SPY' ? 'SPDR S&P 500 ETF' : ticker === 'QQQ' ? 'Invesco QQQ Trust' : '');

        return (
          <div
            className={`${s.p2Card} ${s.connectedP2Card} ${s.animateIn} ${s.delay1}`}
            style={{
              margin: '4px 16px 0px',
              borderBottom: 'none',
              borderBottomLeftRadius: '0px',
              borderBottomRightRadius: '0px'
            }}
          >
            {/* Background sparkline decoration */}
            <SparklineBg up={up} seed={ticker} series={heroSeries} />

            {/* ── Row 1: Identity (Logo + Ticker/Company) | Status ── */}
            <div className={s.heroIdentity}>
              <div className={s.heroLeft}>
                <AppTickerLogo symbol={ticker} size={44} />
                <div className={s.heroNameGroup}>
                  <span className={s.heroTicker}>{ticker}</span>
                  <span className={s.heroCompany}>{companyName}</span>
                </div>
                <span className={`${s.p2Tick} ${flash ? s[`show-${flash}`] : ''}`}>
                  {flash === 'down' ? '▼ TICK' : '▲ TICK'}
                </span>
              </div>
              <div className={s.heroRight}>
                <div className={isOpen ? s.heroStatusOpen : isPrePost ? s.heroStatusPrePost : s.heroStatusClosed}>
                  {isOpen ? (
                    <span className={s.marketDotActive} />
                  ) : isPrePost ? (
                    <span className={s.marketDotPulse} />
                  ) : null}
                  {sessionLabel}
                </div>
                <span className={s.heroTime}>
                  {mounted ? (() => {
                    const now = new Date();
                    const etStr = now.toLocaleString('en-US', {
                      timeZone: 'America/New_York',
                      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
                    });
                    return `${etStr} ET`;
                  })() : ''}
                </span>
              </div>
            </div>

            {/* ── Row 2: Big Price | Extended Hours Card ── */}
            <div className={s.heroMainRow}>
              <div className={s.heroPriceBlock}>
                <span className={`${s.p2Price} ${flash ? s[`flash-${flash}`] : ''}`}>
                  ${displayPrice.toFixed(2)}
                </span>
                <span className={`${s.p2Chg} ${priceColorClass}`}>
                  {up ? '▲' : '▼'} {up ? '+' : ''}{displayChangePct.toFixed(2)}%
                </span>
              </div>
              {hasExt && (
                <div className={extCardClassName}>
                  <SparklineBg up={activeExtPct >= 0} seed={`${ticker}-ext`} series={heroSeries} />
                  <span className={s.heroExtLabel}>{activeExtLabel}</span>
                  <span className={s.heroExtPrice}>${activeExtPrice.toFixed(2)}</span>
                  {/* 기준선이 없어 계산 못 한 등락률은 «—» — 커맨드와 같다(«+0.00%» 는 지어낸 값이다) */}
                  <span className={s.heroExtChange} style={{ color: !activeExtPctKnown ? 'var(--text-muted)' : activeExtPct >= 0 ? 'var(--green)' : 'var(--red)' }}>
                    {!activeExtPctKnown ? '—' : `${activeExtPct >= 0 ? '+' : ''}${activeExtPct.toFixed(2)}%`}
                  </span>
                  {extAsOfText && <span className={s.heroExtAsOf}>{extAsOfText}</span>}
                </div>
              )}
            </div>

            {/* ── Row 3: Option Metrics — MAX PAIN / GAMMA FLIP / NET PREMIUM(순 프리미엄 = 콜 − 풋) ── */}
            {(() => {
              // 현재가 기준 (맥스페인 − 현재가) ÷ 현재가 — 커맨드·내 종목과 같은 식(예전엔 분모가 맥스페인이라 같은 종목이 5.06% / 4.8% 로 갈렸다)
              const mpDiff = maxPainVal > 0 && displayPrice > 0 ? ((maxPainVal - displayPrice) / displayPrice) * 100 : 0;
              const gammaFlipNum = typeof liveGammaFlip === 'number'
                ? liveGammaFlip
                : parseFloat((liveGammaFlip || '').replace(/[^0-9.]/g, '')) || 0;
              const gfDiff = gammaFlipDistancePct(displayPrice, gammaFlipNum) ?? 0;
              const netPremiumVal = netPremiumOverview;

              return (
                <div className={s.heroMetrics}>
                  <div className={s.heroMetricCard}>
                    <span className={s.heroMetricLabel}>MAX PAIN</span>
                    <span className={s.heroMetricValue}>
                      <LevelValue value={maxPainVal} meta={levelMeta} field="maxPain" locale={locale} dash="$—" />
                    </span>
                    {maxPainVal > 0 && (
                      <span className={s.heroMetricSub} style={{ color: Math.abs(mpDiff) <= 1.5 ? 'var(--amber)' : mpDiff > 0 ? 'var(--green)' : 'var(--red)' }}>
                        {mpDiff >= 0 ? '+' : ''}{mpDiff.toFixed(2)}% {locale === 'ko' ? '괴리' : locale === 'ja' ? '乖離' : 'gap'}
                      </span>
                    )}
                  </div>
                  <div className={s.heroMetricCard}>
                    <span className={s.heroMetricLabel}>GAMMA FLIP</span>
                    <span className={s.heroMetricValue}>
                      <LevelValue value={liveGammaFlipRaw} meta={levelMeta} field="gammaFlipLevel" locale={locale} />
                    </span>
                    {gammaFlipNum > 0 && (
                      <span className={s.heroMetricSub} style={{ color: gfDiff >= 0 ? 'var(--green)' : 'var(--red)' }}>
                        {gfDiff >= 0
                          ? (locale === 'ko' ? '상회' : locale === 'ja' ? '上回る' : 'above')
                          : (locale === 'ko' ? '하회' : locale === 'ja' ? '下回る' : 'below')
                        } ({gfDiff >= 0 ? '+' : ''}{gfDiff.toFixed(2)}%)
                      </span>
                    )}
                  </div>
                  <div className={s.heroMetricCard}>
                    {/* [2026-10-04] 값은 콜 − 풋 «순» 금액이다. «TOTAL PREMIUM» 이라 불러 합계로 읽혔다(MISTAKES #62). */}
                    <span className={s.heroMetricLabel}>{premiumLabel('net', locale)}</span>
                    <span className={s.heroMetricValue}>
                      {compactUsd(netPremiumVal, true)}
                    </span>
                    <span className={s.heroMetricSub} style={{ color: netPremiumVal == null ? 'var(--text-muted)' : netPremiumVal >= 0 ? 'var(--green)' : 'var(--red)' }}>
                      {netPremiumVal == null ? '—' : netPremiumVal >= 0
                        ? (locale === 'ko' ? '콜 우세' : locale === 'ja' ? 'コール優勢' : 'Call dominant')
                        : (locale === 'ko' ? '풋 우세' : locale === 'ja' ? 'プット優勢' : 'Put dominant')
                      }
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* ── Row 4: Vitals Strip (RSI / VWAP / DAY RANGE) ── */}
            <div className={s.p2Vitals}>
              <div className={s.p2Vital}>
                <div className={s.k}>RSI 14</div>
                <div className={s.v}>{liveRsi.toFixed(1)}</div>
                {(() => {
                  const rsiPct = Math.max(0, Math.min(100, liveRsi || 0));
                  const rsiState = rsiPct >= 70 ? 'Hot' : rsiPct >= 60 ? 'Warm' : rsiPct <= 30 ? 'Oversold' : rsiPct <= 40 ? 'Cool' : 'Neutral';
                  const rsiColor = rsiPct >= 70 ? 'var(--red)' : rsiPct >= 60 ? 'var(--amber)' : rsiPct <= 30 ? 'var(--green)' : 'var(--cyan)';
                  return (
                    <>
                      <div className={s.vitalSub} style={{ color: rsiColor }}>{rsiState}</div>
                      <div className={s.bar}><i style={{ width: `${rsiPct}%`, background: rsiColor }} /></div>
                    </>
                  );
                })()}
              </div>
              <div className={s.p2Vital}>
                <div className={s.k}>VWAP</div>
                <div className={s.v}>{liveVwap !== null ? `$${liveVwap.toFixed(2)}` : '—'}</div>
                {(() => {
                  const vwapDiff = vwapDistancePct(displayPrice, liveVwap);
                  if (vwapDiff === null) return null;
                  const vwapColor = vwapDiff >= 0 ? 'var(--green)' : 'var(--red)';
                  return (
                    <>
                      <div className={s.vitalSub} style={{ color: vwapColor }}>
                        {vwapDiff >= 0
                          ? (locale === 'ko' ? '상회' : locale === 'ja' ? '上回る' : 'above')
                          : (locale === 'ko' ? '하회' : locale === 'ja' ? '下回る' : 'below')} {vwapDiff >= 0 ? '+' : ''}{vwapDiff.toFixed(2)}%
                      </div>
                      <div className={s.bar}><i style={{ width: `${Math.min(100, Math.max(6, 50 + vwapDiff * 8))}%`, background: vwapColor }} /></div>
                    </>
                  );
                })()}
              </div>
              <div className={s.p2Vital}>
                {/* 프리마켓엔 «오늘» 거래가 없다 — 여기 고저는 전일 범위다.
                    라벨이 틀리면 수치가 맞아도 틀린 화면이다. (cmd 와 동일 규칙) */}
                <div className={s.k}>{effectiveSession === 'PRE'
                  ? (locale === 'ko' ? '전일 범위' : locale === 'ja' ? '前日レンジ' : 'PREV RANGE')
                  : 'DAY RANGE'}</div>
                {(() => {
                  const rangePct = Math.max(0, Math.min(100, ((displayPrice - liveLow) / (liveHigh - liveLow || 1)) * 100));
                  const rangeColor = rangePct >= 70 ? 'var(--green)' : rangePct <= 30 ? 'var(--red)' : 'var(--cyan)';
                  return (
                    <div className={s.dayRangeMetric}>
                      <div className={s.rangeRail}>
                        <i style={{ width: `${rangePct}%`, background: `linear-gradient(90deg, rgba(239,68,68,0.65), ${rangeColor})` }} />
                        <span className={s.rangePin} style={{ left: `${rangePct}%`, borderColor: rangeColor, boxShadow: `0 0 12px ${rangeColor}` }} />
                      </div>
                      <div className={s.rangeBottom}>
                        <span>LOW <strong>${liveLow.toFixed(1)}</strong></span>
                        <span>HIGH <strong>${liveHigh.toFixed(1)}</strong></span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── SEGMENTED SUB-TABS (Overview, AI Intel, Options Flow, Strike Profile) ── */}
      <div 
        className={`${s.seg} ${s.seg4} ${s.connectedSeg}`} 
        style={{ 
          marginTop: '0px',
          marginBottom: '0px',
          borderRadius: '0px',
          borderTop: '1px solid rgba(255, 255, 255, 0.055)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.055)',
          marginLeft: '16px',
          marginRight: '16px'
        }}
      >
        <span className={s.segPill} style={{ left: `calc(3px + ${['overview', 'ai-intel', 'whale-flow', 'strike-profile'].indexOf(activeTab)} * (100% - 6px) / 4)` }}></span>
        <button
          className={activeTab === 'overview' ? s.on : ''}
          onClick={() => setActiveTab('overview')}
        >
          OVERVIEW
        </button>
        <button
          className={activeTab === 'ai-intel' ? s.on : ''}
          onClick={() => setActiveTab('ai-intel')}
        >
          <span style={{
            background: 'linear-gradient(90deg, #a855f7, #ec4899, #3b82f6)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            fontWeight: 900,
            opacity: activeTab === 'ai-intel' ? 1 : 0.65
          }}>
            AI INTEL
          </span>
        </button>
        <button
          className={activeTab === 'whale-flow' ? s.on : ''}
          onClick={() => setActiveTab('whale-flow')}
        >
          WHALE
        </button>
        <button
          className={activeTab === 'strike-profile' ? s.on : ''}
          onClick={() => setActiveTab('strike-profile')}
        >
          STRIKE
        </button>
      </div>

      {/* ══ 이상 옵션 활동 — 신규 포지션 감지 ═══════════════════════════
          평소엔 «안 뜬다». 명목가 1천만 달러 또는 미결제약정 1만 계약을
          넘는 신규 포지션이 있을 때만 뜬다 — 상시 표시하면 배너 실명이 온다.
          전일 마감 기준이라 라벨에 명시한다(장중 실시간이 아니다). */}
      {activeTab === 'overview' && optionsEod && !optionsEod.available && (
        <div style={{ padding: '10px 14px 0' }}>
          <OptionsEodNotice title={locale === 'ko' ? '신규 포지션 감지' : locale === 'ja' ? '新規ポジション検知' : 'New position detected'} data={optionsEod} locale={locale} />
        </div>
      )}
      {activeTab === 'overview' && uoaAlert && (() => {
        const L = (ko: string, en: string, ja: string) => ({ ko, en, ja }[locale as 'ko' | 'en' | 'ja'] ?? en);
        const c = uoaAlert;
        const isCall = c.type === 'call';
        const accent = isCall ? '#f59e0b' : '#a855f7';
        const money = c.notional >= 1e9 ? `$${(c.notional / 1e9).toFixed(1)}B` : `$${(c.notional / 1e6).toFixed(0)}M`;
        const expShort = String(c.expiration || '').slice(2).replace(/-/g, '/');
        return (
          <div style={{ padding: '10px 14px 12px' }}>
            <button
              type="button"
              onClick={() => { setActiveTab('whale-flow'); }}
              style={{
                width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer',
                display: 'flex', flexDirection: 'column', gap: 6,
                padding: '12px 14px', borderRadius: 14,
                border: `1px solid ${accent}66`,
                background: `linear-gradient(100deg, ${accent}1f, rgba(22,32,54,.6) 60%)`,
                boxShadow: `0 0 22px ${accent}2e, inset 0 1px 0 rgba(255,255,255,.06)`,
                animation: 'uoaPulse 2.8s ease-in-out infinite',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10.5, fontWeight: 900, letterSpacing: '.1em', color: accent, textTransform: 'uppercase' }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M13 2L3 14h8l-1 8 10-12h-8l1-8z" strokeLinejoin="round" /></svg>
                  {L('신규 포지션 감지', 'New position detected', '新規ポジション検知')}
                </span>
                <span style={{ marginLeft: 'auto', fontSize: 9.5, fontWeight: 700, color: 'var(--app-lbl-anchor)', whiteSpace: 'nowrap' }}>
                  {/* 포지션이 «열린» 세션의 마감 = 레코드 prevDate(아래 «이상 옵션 활동»과 같은 날짜 · 옛 응답은 date — 10/3 b725812cf).
                      예전 «전일 마감 기준»은 토요일·월요일 아침(KST)에 목요일에 열린 포지션을 «전일»이라 불렀다. */}
                  {closeLabelOr(optionsEod?.prevDate || optionsEod?.date, locale === 'ko' || locale === 'ja' ? locale : 'en', L('마감 기준', 'At close', '引け基準'))}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                <span style={{ fontSize: 15, fontWeight: 900, color: '#f8fafc', fontFamily: 'ui-monospace, monospace' }}>
                  {expShort} ${c.strike} {isCall ? 'C' : 'P'}
                </span>
                <span style={{ fontSize: 15, fontWeight: 900, color: accent, fontFamily: 'ui-monospace, monospace', fontVariantNumeric: 'tabular-nums' }}>
                  +{(c.oiChange || 0).toLocaleString()}
                </span>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--app-lbl-signal)' }}>
                  {L('계약', 'contracts', '枚')} · {money}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--app-lbl-anchor)', lineHeight: 1.4 }}>
                {isCall
                  ? L('미결제약정이 늘었다 — 청산이 아니라 새로 걸린 상방 베팅이다', 'Open interest rose — a new upside bet, not a close-out', '建玉が増加 — 手仕舞いではなく新規の強気ベット')
                  : L('미결제약정이 늘었다 — 새로 걸린 하방 보험이다', 'Open interest rose — new downside protection', '建玉が増加 — 新規の下方ヘッジ')}
                {' · '}{L('자세히', 'Details', '詳細')} ▸
              </div>
            </button>
          </div>
        );
      })()}

      <style jsx global>{`
        @keyframes uoaPulse {
          0%, 100% { filter: brightness(1); }
          50% { filter: brightness(1.1); }
        }
        @media (prefers-reduced-motion: reduce) {
          @keyframes uoaPulse { 0%, 100% { filter: none; } }
        }
      `}</style>

      {/* ── STYLE TAG FOR CUSTOM PREMIUM SCROLLBAR & VITAL CARD GLOWS ── */}
      <style jsx global>{`
        .premium-card {
          background: rgba(30, 41, 59, 0.45);
          border: 1px solid rgba(255, 255, 255, 0.05);
          border-radius: 12px;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.055);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
        }
        .animate-glow {
          box-shadow: 0 0 15px rgba(6, 182, 212, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.02);
          transition: box-shadow 0.3s ease;
        }
        .animate-glow:hover {
          box-shadow: 0 0 20px rgba(6, 182, 212, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.02);
        }
        .premium-scroll::-webkit-scrollbar {
          width: 5px;
        }
        .premium-scroll::-webkit-scrollbar-track {
          background: rgba(255, 255, 255, 0.01);
          border-radius: 4px;
        }
        .premium-scroll::-webkit-scrollbar-thumb {
          background: rgba(6, 182, 212, 0.25);
          border-radius: 4px;
          border: 1px solid rgba(6, 182, 212, 0.1);
        }
        .premium-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(6, 182, 212, 0.55);
        }
        .no-scrollbar {
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }
        .no-scrollbar::-webkit-scrollbar {
          display: none !important;
          width: 0 !important;
          height: 0 !important;
        }

        @keyframes vital-pulse-gold {
          0% { border-color: rgba(245, 158, 11, 0.25); box-shadow: 0 0 4px rgba(245, 158, 11, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.03); }
          100% { border-color: rgba(245, 158, 11, 0.65); box-shadow: 0 0 10px rgba(245, 158, 11, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.03); }
        }
        @keyframes vital-pulse-cyan {
          0% { border-color: rgba(34, 211, 238, 0.25); box-shadow: 0 0 4px rgba(34, 211, 238, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.03); }
          100% { border-color: rgba(34, 211, 238, 0.65); box-shadow: 0 0 10px rgba(34, 211, 238, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.03); }
        }
        @keyframes vital-pulse-red {
          0% { border-color: rgba(239, 68, 68, 0.25); box-shadow: 0 0 4px rgba(239, 68, 68, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.03); }
          100% { border-color: rgba(239, 68, 68, 0.65); box-shadow: 0 0 10px rgba(239, 68, 68, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.03); }
        }
        @keyframes ext-live-breathe {
          0%, 100% {
            border-color: rgba(148, 163, 184, 0.13);
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 rgba(6,182,212,0);
          }
          50% {
            border-color: rgba(6, 182, 212, 0.34);
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.06), 0 0 18px rgba(6,182,212,0.13);
          }
        }
        @keyframes ext-flash-up {
          0% {
            border-color: rgba(16, 185, 129, 0.86);
            background-color: rgba(16, 185, 129, 0.13);
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 0 24px rgba(16,185,129,0.32);
          }
          100% {
            border-color: rgba(148, 163, 184, 0.13);
            background-color: rgba(15, 23, 42, 0.32);
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 rgba(16,185,129,0);
          }
        }
        @keyframes ext-flash-down {
          0% {
            border-color: rgba(244, 63, 94, 0.86);
            background-color: rgba(244, 63, 94, 0.13);
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 0 24px rgba(244,63,94,0.32);
          }
          100% {
            border-color: rgba(148, 163, 184, 0.13);
            background-color: rgba(15, 23, 42, 0.32);
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 rgba(244,63,94,0);
          }
        }
        .ext-live {
          position: relative;
          animation: ext-live-breathe 2.6s ease-in-out infinite;
          will-change: border-color, box-shadow, background-color;
        }
        .ext-up {
          animation: ext-flash-up 0.95s ease-out 1, ext-live-breathe 2.6s ease-in-out 0.95s infinite;
        }
        .ext-down {
          animation: ext-flash-down 0.95s ease-out 1, ext-live-breathe 2.6s ease-in-out 0.95s infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .ext-live,
          .ext-up,
          .ext-down {
            animation: none;
          }
        }

        .vital-gold-glow {
          animation: vital-pulse-gold 2s infinite alternate;
          background: rgba(245, 158, 11, 0.04) !important;
          border-color: rgba(245, 158, 11, 0.5) !important;
        }
        .vital-cyan-glow {
          animation: vital-pulse-cyan 2s infinite alternate;
          background: rgba(34, 211, 238, 0.04) !important;
          border-color: rgba(34, 211, 238, 0.5) !important;
        }
        .vital-red-glow {
          animation: vital-pulse-red 2s infinite alternate;
          background: rgba(239, 68, 68, 0.04) !important;
          border-color: rgba(239, 68, 68, 0.5) !important;
        }
      `}</style>

      {/* ── TAB CONTENT ── */}
      <SwipeableTabs
        onSwipeLeft={() => { const TABS = ['overview', 'ai-intel', 'whale-flow', 'strike-profile'] as const; const i = TABS.indexOf(activeTab); if (i < TABS.length - 1) setActiveTab(TABS[i + 1]); }}
        onSwipeRight={() => { const TABS = ['overview', 'ai-intel', 'whale-flow', 'strike-profile'] as const; const i = TABS.indexOf(activeTab); if (i > 0) setActiveTab(TABS[i - 1]); }}
      >
      {activeTab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '0 16px var(--s4)' }} className="animate-in fade-in duration-200">
          {/* Premium Flow Briefing */}
          <div className="premium-card animate-glow" style={{
            padding: '16px',
            margin: 0,
            position: 'relative',
            overflow: 'hidden',
            borderTop: 'none',
            borderTopLeftRadius: '0px',
            borderTopRightRadius: '0px',
            background: `linear-gradient(135deg, ${overviewAccent}18 0%, rgba(15, 23, 42, 0.7) 42%, rgba(30, 41, 59, 0.46) 100%)`,
            borderColor: `${overviewAccent}40`
          }}>
            <div style={{
              position: 'absolute',
              right: '-48px',
              top: '-56px',
              width: '150px',
              height: '150px',
              borderRadius: '50%',
              background: `${overviewAccent}1f`,
              filter: 'blur(28px)'
            }} />
            <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <span style={{ font: 'var(--f-micro)', fontWeight: 900, color: 'rgba(180, 198, 239, 0.82)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                {flowCopy.overviewEyebrow}
              </span>
              <span style={{
                font: 'var(--f-micro)',
                fontWeight: 900,
                color: overviewAccent,
                background: `${overviewAccent}14`,
                border: `1px solid ${overviewAccent}35`,
                borderRadius: '999px',
                padding: '4px 8px',
                whiteSpace: 'nowrap'
              }}>
                {convictionLabel}
              </span>
            </div>

            <div style={{ position: 'relative', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <div style={{
                width: 42,
                height: 42,
                borderRadius: '14px',
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: overviewAccent,
                background: `${overviewAccent}14`,
                border: `1px solid ${overviewAccent}35`,
                boxShadow: `0 0 20px ${overviewAccent}22`
              }}>
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 17l6-6 4 4 8-8" />
                  <path d="M14 7h7v7" />
                </svg>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ font: 'var(--f-h2)', fontWeight: 900, color: '#f8fafc', lineHeight: 1.12, marginBottom: '6px' }}>
                  {overviewSignal.title}
                </div>
                <div style={{ font: 'var(--f-small)', fontWeight: 650, color: '#b4c6ef', lineHeight: 1.5 }}>
                  {overviewSignal.body}
                </div>
              </div>
            </div>

            <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginTop: '14px' }}>
              {[
                { label: flowCopy.premiumFlow, value: premiumBiasLabel, color: callPct == null ? '#94a3b8' : callPct >= 55 ? '#10b981' : callPct <= 45 ? '#f43f5e' : '#f59e0b' },
                { label: flowCopy.gammaMap, value: gammaPositionLabel, color: gammaFlipNumForOverview > 0 && displayPrice >= gammaFlipNumForOverview ? '#10b981' : '#f59e0b' },
                { label: flowCopy.riskState, value: riskStateLabel, color: volRegime === 'ERUPTING' ? '#f43f5e' : volRegime === 'LOADED' ? '#f59e0b' : '#10b981' }
              ].map((item) => (
                <div key={item.label} style={{
                  minWidth: 0,
                  padding: '10px 8px',
                  borderRadius: '10px',
                  background: 'rgba(15, 23, 42, 0.42)',
                  border: '1px solid transparent',
                  backdropFilter: 'blur(12px)',
                  WebkitBackdropFilter: 'blur(12px)'
                }}>
                  <div style={{ font: 'var(--f-micro)', fontWeight: 800, color: 'var(--app-lbl-anchor)', marginBottom: '5px', lineHeight: 1.25 }}>
                    {item.label}
                  </div>
                  <div style={{ font: 'var(--f-micro)', fontWeight: 900, color: item.color, lineHeight: 1.25, minHeight: '22px' }}>
                    {item.value}
                  </div>
                </div>
              ))}
            </div>

            <div style={{
              position: 'relative',
              marginTop: '12px',
              padding: '10px 12px',
              borderRadius: '10px',
              color: '#dbeafe',
              font: 'var(--f-small)',
              fontWeight: 700,
              lineHeight: 1.45,
              background: 'rgba(6, 182, 212, 0.055)',
              border: '1px solid rgba(6, 182, 212, 0.16)'
            }}>
              {overviewSignal.action}
            </div>
          </div>

          {/* OPI Radial Gauge (Module 1) */}
          <div className="premium-card" style={{ padding: '18px 16px', margin: 0, position: 'relative' }}>
            {renderPopover('opi', flowCopy.opiInfo, flowCopy.opiInfoTitle)}
            <div className="app-card-head" style={{ marginBottom: 0 }}>
              <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: '#f8fafc', fontWeight: 800 }}>
                {t.opiGauge}
                {renderInfoBtn("opi")}
                <span style={{ 
                  fontSize: '8px', 
                  fontWeight: 900, 
                  background: opiCalculated.isFallback ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.08)', 
                  color: opiCalculated.isFallback ? '#f43f5e' : '#10b981',
                  border: `1px solid ${opiCalculated.isFallback ? 'rgba(239, 68, 68, 0.2)' : 'rgba(16, 185, 129, 0.2)'}`,
                  padding: '2.5px 7px', 
                  borderRadius: '12px', 
                  marginLeft: '8px',
                  verticalAlign: 'middle',
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em'
                }}>
                  {opiCalculated.isFallback ? flowCopy.closed : flowCopy.intraday}
                </span>
              </span>
              <span style={{ font: 'var(--f-micro)', fontWeight: 900, color: gaugeColor, letterSpacing: '0.05em' }}>{gaugeStatus}</span>
            </div>

            {/* Semi-circular Gauge */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: 10, position: 'relative', height: '108px' }}>
              <svg width="182" height="100" viewBox="0 0 180 100">
                <defs>
                  <linearGradient id="opiGaugeGrad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#f43f5e" />
                    <stop offset="50%" stopColor="#fbbf24" />
                    <stop offset="100%" stopColor="#10b981" />
                  </linearGradient>
                  <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="3" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                  </filter>
                </defs>
                {/* Arc track */}
                <path
                  d={describeArc(90, 90, 80, -90, 90)}
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.04)"
                  strokeWidth="6"
                  strokeLinecap="round"
                />
                {/* Filled arc with gradient */}
                {opi != null && (
                <path
                  d={describeArc(90, 90, 80, -90, -90 + (opi / 100) * 180)}
                  fill="none"
                  stroke="url(#opiGaugeGrad)"
                  strokeWidth="7"
                  strokeLinecap="round"
                  style={{ filter: 'drop-shadow(0 0 6px rgba(16, 185, 129, 0.25))' }}
                />
                )}
                {/* Dial center pin */}
                <circle cx="90" cy="90" r="4.5" fill="#f8fafc" />
                {/* Dial hand — OPI 를 모르면 바늘을 그리지 않는다(어느 쪽도 가리키지 않게) */}
                {opi != null && (
                <line
                  x1="90"
                  y1="90"
                  x2="90"
                  y2="30"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  style={{
                    transform: `rotate(${rotationAngle}deg)`,
                    transformOrigin: '90px 90px',
                    transition: 'transform 1.2s cubic-bezier(0.19, 1, 0.22, 1)',
                    filter: 'drop-shadow(0 0 3px rgba(255, 255, 255, 0.6))'
                  }}
                />
                )}
              </svg>
              {/* Positioned value badge below the hand but inside the arc */}
              <div style={{ position: 'absolute', bottom: '10px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <span className="tnum" style={{ font: 'var(--f-display)', fontSize: '30px', fontWeight: 900, color: '#ffffff', letterSpacing: '-0.03em', textShadow: '0 4px 12px rgba(0,0,0,0.4)' }}>
                  {opi == null ? '—' : opi.toFixed(1)}
                </span>
                <span style={{ font: 'var(--f-micro)', fontWeight: 800, color: 'var(--text-muted)', fontSize: '8.5px', letterSpacing: '0.08em', textTransform: 'uppercase', marginTop: '-4px' }}>
                  OPI SCORE
                </span>
                {opiPrevOiDate && (
                  <span style={{ font: 'var(--f-micro)', fontWeight: 700, color: 'var(--text-muted)', fontSize: '8.5px', marginTop: '1px' }}>
                    {closeLabelOr(opiPrevOiDate, locale === 'ko' || locale === 'ja' ? locale : 'en', '')}
                  </span>
                )}
              </div>
            </div>

            <div style={{ marginTop: '6px', padding: '10px', borderRadius: '12px', background: 'rgba(15, 23, 42, 0.32)', border: '1px solid transparent' }}>
              <div style={{ font: 'var(--f-micro)', fontWeight: 900, color: 'rgba(180, 198, 239, 0.78)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: '10px' }}>
                {flowCopy.opiFactors}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                {opiFactorRails.map((factor) => (
                  <div key={factor.label} style={{ display: 'grid', gridTemplateColumns: '74px 1fr 54px', alignItems: 'center', gap: '8px' }}>
                    <span style={{ font: 'var(--f-micro)', fontWeight: 800, color: 'var(--app-lbl-anchor)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {factor.label}
                    </span>
                    <div style={{ height: '5px', borderRadius: '999px', background: 'rgba(255,255,255,0.06)', overflow: 'hidden', position: 'relative' }}>
                      <div style={{
                        width: `${factor.width}%`,
                        height: '100%',
                        borderRadius: '999px',
                        background: `linear-gradient(90deg, ${factor.color}88, ${factor.color})`,
                        boxShadow: `0 0 10px ${factor.color}55`
                      }} />
                    </div>
                    <span className="tnum" style={{ font: 'var(--f-micro)', fontWeight: 900, color: factor.color, textAlign: 'right' }}>
                      {factor.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* PCR Summary */}
            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid rgba(255, 255, 255, 0.05)', marginTop: 12, paddingTop: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t.pcRatio}</span>
                <span className="tnum" style={{ font: 'var(--f-body)', fontWeight: 800, color: '#ffffff', marginTop: 4 }}>{pcText}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{flowCopy.underlyingOpi}</span>
                <span className="tnum" style={{ font: 'var(--f-body)', fontWeight: 800, color: gaugeColor, marginTop: 4 }}>{opi == null ? '—' : `${opi.toFixed(0)} (${gaugeStatus})`}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t.regime}</span>
                <span style={{ 
                  font: 'var(--f-micro)', 
                  fontWeight: 900, 
                  color: volRegime === 'ERUPTING' ? '#f43f5e' : volRegime === 'LOADED' ? '#fbbf24' : '#10b981',
                  background: volRegime === 'ERUPTING' ? 'rgba(239, 68, 68, 0.08)' : volRegime === 'LOADED' ? 'rgba(245, 158, 11, 0.08)' : 'rgba(16, 185, 129, 0.08)',
                  border: `1px solid ${volRegime === 'ERUPTING' ? 'rgba(239, 68, 68, 0.15)' : volRegime === 'LOADED' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)'}`,
                  padding: '2px 6px',
                  borderRadius: '4px',
                  marginTop: 4,
                  letterSpacing: '0.03em'
                }}>
                  {volRegime}
                </span>
              </div>
            </div>
          </div>

          {/* Pressure Pair (Composite + Squeeze) */}
          {(() => {
            const compStatus = compositeScore >= 20 ? flowCopy.compStrong : compositeScore <= -20 ? flowCopy.compBear : flowCopy.compNeutral;
            const compColor = compositeScore >= 20 ? '#10b981' : compositeScore <= -20 ? '#f43f5e' : '#f59e0b';
            const sqStatus = squeezeLevel === 'high' ? flowCopy.squeezeHigh : squeezeLevel === 'moderate' ? flowCopy.squeezeModerate : squeezeLevel === 'low' ? flowCopy.squeezeLow : '—';  // 못 잰 것은 «낮음»이 아니다 · 등급은 API 의 squeezeRisk
            const sqColor = squeezeLevel === 'high' ? '#f43f5e' : squeezeLevel === 'moderate' ? '#fbbf24' : squeezeLevel === 'low' ? '#10b981' : 'rgba(148,163,184,.9)';
            const compositePos = Math.max(0, Math.min(100, (compositeScore + 100) / 2));

            return (
              <div className="premium-card" style={{ padding: '14px', margin: 0, position: 'relative', overflow: 'hidden' }}>
                {renderPopover('composite', flowCopy.compositeInfo, flowCopy.compositeInfoTitle)}
                {renderPopover('squeeze', flowCopy.squeezeInfo, flowCopy.squeezeInfoTitle)}
                <div className="app-card-head" style={{ marginBottom: '10px', alignItems: 'center' }}>
                  <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', fontWeight: 900, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    {flowCopy.pressurePair}
                    {renderInfoBtn("composite")}
                  </span>
                  <span style={{
                    font: 'var(--f-micro)',
                    fontWeight: 900,
                    color: compColor,
                    background: `${compColor}14`,
                    border: `1px solid ${compColor}30`,
                    borderRadius: '999px',
                    padding: '3px 8px'
                  }}>
                    {compStatus}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 68px 1fr', gap: '8px', alignItems: 'center' }}>
                  <div style={{ padding: '11px 10px', borderRadius: '12px', background: 'rgba(15, 23, 42, 0.38)', border: '1px solid transparent' }}>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800, marginBottom: '7px' }}>{flowCopy.compositeIndex}</div>
                    <div className="tnum" style={{ fontSize: '22px', fontWeight: 950, color: compColor, lineHeight: 1 }}>
                      {compositeScore > 0 ? '+' : ''}{compositeScore}
                    </div>
                    <div style={{ height: '5px', borderRadius: '999px', background: 'rgba(255,255,255,0.06)', marginTop: '10px', overflow: 'hidden' }}>
                      <div style={{ width: `${compositePos}%`, height: '100%', background: `linear-gradient(90deg, rgba(239,68,68,0.75), ${compColor})`, borderRadius: '999px' }} />
                    </div>
                  </div>

                  <div style={{
                    width: 68,
                    height: 68,
                    borderRadius: '50%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: `radial-gradient(circle at 50% 42%, ${overviewAccent}26, rgba(15,23,42,0.52) 68%)`,
                    border: `1px solid ${overviewAccent}35`,
                    boxShadow: `0 0 24px ${overviewAccent}16`
                  }}>
                    <span style={{ font: 'var(--f-micro)', color: 'rgba(180,198,239,0.75)', fontWeight: 800 }}>{flowCopy.pressureConclusion}</span>
                    <span style={{ font: 'var(--f-micro)', color: overviewAccent, fontWeight: 950, marginTop: '4px', textAlign: 'center', lineHeight: 1.1 }}>
                      {overviewSignal.title}
                    </span>
                  </div>

                  <div style={{ padding: '11px 10px', borderRadius: '12px', background: 'rgba(15, 23, 42, 0.38)', border: '1px solid transparent' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800 }}>{flowCopy.squeezeProbability}</span>
                      {renderInfoBtn("squeeze")}
                    </div>
                    <div className="tnum" style={{ fontSize: '22px', fontWeight: 950, color: sqColor, lineHeight: 1, marginTop: '7px' }}>
                      {squeezeProb == null ? '—' : `${squeezeProb}%`}
                    </div>
                    <div style={{ font: 'var(--f-micro)', color: sqColor, fontWeight: 900, marginTop: '6px' }}>
                      {sqStatus}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* C/P RATIO(콜÷풋) — 주간 만기 1개의 거래량 + 35일 이내 전 만기 미결제약정(2026-10-07: 예전 «OI (Monthly)» 는 주간 만기 1개 값이었다). 숫자는 C/P, 우위 판정은 P/C 문턱 하나(위 pcBiasOf) */}
          <div className="premium-card" style={{ padding: '14px', margin: 0 }}>
            <div className="app-card-head" style={{ marginBottom: '10px' }}>
              <span className="app-card-title" style={{ color: 'var(--text-muted)', fontWeight: 900, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                C/P RATIO
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              {/* Volume C/P (Weekly) */}
              <div style={{
                padding: '12px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, rgba(99,102,241,0.08), rgba(15,23,42,0.4))',
                border: '1px solid rgba(99,102,241,0.15)',
                position: 'relative',
                overflow: 'hidden'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: '6px' }}>
                  <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#818cf8', boxShadow: '0 0 6px #818cf8' }} />
                  {/* ★ [2026-10-07 정확성 2차] 이 칸은 «가장 가까운 주간 만기 1개»의 거래량이다 — 이름에 만기 범위를 적는다 */}
                  <span style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800 }}>{locale === 'ko' ? '주간 만기 거래량' : locale === 'ja' ? '週次満期 出来高' : 'WEEKLY VOLUME'}</span>
                </div>
                <div className="tnum" style={{ fontSize: '20px', fontWeight: 950, color: pcBiasColor(cpVol.bias, '#ffffff'), lineHeight: 1, marginBottom: '6px' }}>
                  {cpVol.text}
                </div>
                <div style={{ font: 'var(--f-micro)', color: pcBiasColor(cpVol.bias, '#f59e0b'), fontWeight: 800, marginBottom: '6px' }}>
                  {pcBiasText(cpVol.bias)}
                </div>
                <div className="tnum" style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 600 }}>
                  C {pcCallVol == null ? '—' : pcCallVol >= 1000 ? `${(pcCallVol / 1000).toFixed(0)}K` : pcCallVol} / P {pcPutVol == null ? '—' : pcPutVol >= 1000 ? `${(pcPutVol / 1000).toFixed(0)}K` : pcPutVol}
                </div>
                {/* Mini bar */}
                <div style={{ display: 'flex', height: 4, borderRadius: 2, overflow: 'hidden', marginTop: '8px', background: 'rgba(255,255,255,0.04)' }}>
                  <div style={{ width: `${callPct ?? 0}%`, background: '#10b981', height: '100%' }} />
                  <div style={{ width: `${callPct == null ? 0 : 100 - callPct}%`, background: '#ef4444', height: '100%' }} />
                </div>
              </div>

              {/* OI C/P (Monthly) */}
              <div style={{
                padding: '12px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, rgba(99,102,241,0.08), rgba(15,23,42,0.4))',
                border: '1px solid rgba(99,102,241,0.15)',
                position: 'relative',
                overflow: 'hidden'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: '6px' }}>
                  <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#a78bfa', boxShadow: '0 0 6px #a78bfa' }} />
                  {/* ★ [2026-10-07 정확성 2차] 예전엔 «OI (Monthly)» 라고 불렀지만 값은 live/ticker 의 rawChain = «주간 만기 1개»의 미결제약정이었다(NVDA: 만기 10/9 하나).
                      이제 Intel 의 PCR 과 같은 정의 — 35일 이내 전 만기 합계(수집 Lambda DynamoDB 최신 행) — 를 그린다. 주간 만기 값은 왼쪽 «주간 만기 거래량» 과 레이더가 쓴다. */}
                  <span style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800 }}>{locale === 'ko' ? 'OI · 35일 전 만기' : locale === 'ja' ? 'OI · 35日 全満期' : 'OI · ALL EXP 35D'}</span>
                </div>
                <div className="tnum" style={{ fontSize: '20px', fontWeight: 950, color: pcBiasColor(cpOi.bias, '#ffffff'), lineHeight: 1, marginBottom: '6px' }}>
                  {cpOi.text}
                </div>
                <div style={{ font: 'var(--f-micro)', color: pcBiasColor(cpOi.bias, '#f59e0b'), fontWeight: 800, marginBottom: '6px' }}>
                  {pcBiasText(cpOi.bias)}
                </div>
                <div className="tnum" style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 600 }}>
                  {oiAll
                    ? <>C {oiAll.callOI >= 1000 ? `${(oiAll.callOI / 1000).toFixed(0)}K` : oiAll.callOI} / P {oiAll.putOI >= 1000 ? `${(oiAll.putOI / 1000).toFixed(0)}K` : oiAll.putOI}</>
                    : '—'}
                </div>
                {/* 직전 정상 저장본(어제 창 합산) 수량이면 그 OI 기준일 표식(운영 결정 10/20 · 관문 10200537 ②) */}
                {oiAll?.prev && oiAll.oiDate && (
                  <div className="tnum" style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>
                    {closeLabelOr(oiAll.oiDate, locale === 'ko' || locale === 'ja' ? locale : 'en', '')}
                  </div>
                )}
                {/* Mini bar */}
                <div style={{ display: 'flex', height: 4, borderRadius: 2, overflow: 'hidden', marginTop: '8px', background: 'rgba(255,255,255,0.04)' }}>
                  <div style={{ width: `${oiAll && oiAll.callOI + oiAll.putOI > 0 ? (oiAll.callOI / (oiAll.callOI + oiAll.putOI)) * 100 : 50}%`, background: '#10b981', height: '100%' }} />
                  <div style={{ flex: 1, background: '#ef4444', height: '100%' }} />
                </div>
              </div>
            </div>
          </div>

          {/* Premium Total Option Flows (Module 3)
              [2026-10-04] 제목은 «총 프리미엄»인데 값은 |순 프리미엄|이었다(아래 «순 프리미엄» 칸과 같은 숫자).
              이제 합계(콜 + 풋, API totalPremium)를 그린다 — 순 금액은 아래 칸이 부호와 함께 보여 준다. */}
          <div className="premium-card" style={{ padding: '16px', margin: 0 }}>
            <div className="app-card-head" style={{ marginBottom: '8px' }}>
              <span className="app-card-title" style={{ color: 'var(--text-muted)', fontWeight: 800, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{flowCopy.totalPremium}</span>
              <span className="tnum" style={{ font: 'var(--f-h2)', fontWeight: 900, color: '#ffffff', letterSpacing: '-0.02em' }}>
                {fmtPremiumM(totalPremiumOf(tickerData?.flow))}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', margin: '10px 0 12px' }}>
              {[
                { label: flowCopy.netPremium, value: netPremiumText, color: netPremiumOverview == null ? '#94a3b8' : netPremiumOverview >= 0 ? '#10b981' : '#f43f5e' },
                { label: flowCopy.sourceFreshness, value: flowBasisBadge ?? (opiCalculated.isFallback ? flowCopy.estimatedSource : flowCopy.liveSource), color: opiCalculated.isFallback ? '#f59e0b' : 'var(--cyan)' }
              ].map((item) => (
                <div key={item.label} style={{
                  padding: '8px 10px',
                  borderRadius: '10px',
                  background: 'rgba(15, 23, 42, 0.34)',
                  border: '1px solid transparent'
                }}>
                  <div style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800, marginBottom: '5px' }}>{item.label}</div>
                  <div className="tnum" style={{ font: 'var(--f-small)', color: item.color, fontWeight: 950 }}>{item.value}</div>
                </div>
              ))}
            </div>
            
            <div style={{ background: 'rgba(255,255,255,0.02)', height: '8px', borderRadius: '4px', overflow: 'hidden', display: 'flex', margin: '6px 0 14px', border: '1px solid transparent' }}>
              <div style={{ width: `${callPct ?? 0}%`, background: 'linear-gradient(90deg, #10b981, #34d399)', height: '100%' }} />
              <div style={{ width: `${callPct == null ? 0 : 100 - callPct}%`, background: 'linear-gradient(90deg, #ef4444, #f43f5e)', height: '100%' }} />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981', boxShadow: '0 0 6px #10b981' }} />
                <span style={{ font: 'var(--f-micro)', color: 'var(--text-dim)', fontWeight: 600 }}>{flowCopy.callBias}</span>
                <span className="tnum" style={{ font: 'var(--f-micro)', fontWeight: 800, color: '#10b981' }}>{callPct == null ? '—' : `${callPct.toFixed(1)}%`}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#ef4444', boxShadow: '0 0 6px #ef4444' }} />
                <span style={{ font: 'var(--f-micro)', color: 'var(--text-dim)', fontWeight: 600 }}>{flowCopy.putBias}</span>
                <span className="tnum" style={{ font: 'var(--f-micro)', fontWeight: 800, color: '#ef4444' }}>{callPct == null ? '—' : `${(100 - callPct).toFixed(1)}%`}</span>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '10px' }}>
              <div style={{ padding: '7px 10px', borderRadius: '10px', background: 'rgba(16,185,129,0.06)', border: '1px solid rgba(16,185,129,0.12)' }}>
                <div style={{ font: 'var(--f-micro)', color: 'rgba(180,198,239,0.72)', fontWeight: 800 }}>{flowCopy.callShare}</div>
                <div className="tnum" style={{ font: 'var(--f-small)', fontWeight: 950, color: '#10b981', marginTop: '3px' }}>{callPct == null ? '—' : `${callPct.toFixed(1)}%`}</div>
              </div>
              <div style={{ padding: '7px 10px', borderRadius: '10px', background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.12)' }}>
                <div style={{ font: 'var(--f-micro)', color: 'rgba(180,198,239,0.72)', fontWeight: 800 }}>{flowCopy.putShare}</div>
                <div className="tnum" style={{ font: 'var(--f-small)', fontWeight: 950, color: '#f43f5e', marginTop: '3px' }}>{callPct == null ? '—' : `${(100 - callPct).toFixed(1)}%`}</div>
              </div>
            </div>
          </div>

          {/* Spot Price Positioning Ruler (Module 4) */}
          {(() => {
            // ±5% 는 막대 위치를 잡는 «틀»일 뿐이다 — 값이 없을 때 그 숫자를 PUT FLOOR·CALL WALL 로 적지 않는다(아래 «—»). [2026-09-29]
            const floor = putFloorVal || (displayPrice * 0.95);
            const wall = callWallVal || (displayPrice * 1.05);
            const range = wall - floor || 1;
            const pct = Math.max(2, Math.min(98, ((displayPrice - floor) / range) * 100));
            const gammaPct = gammaFlipNumForOverview > 0
              ? Math.max(2, Math.min(98, ((gammaFlipNumForOverview - floor) / range) * 100))
              : null;

            return (
              <div className="premium-card" style={{ padding: '16px', margin: 0, position: 'relative' }}>
                {renderPopover('ruler', flowCopy.spotInfo, flowCopy.spotInfoTitle, levelInfoNoteMany([['putFloor', putFloorVal], ['callWall', callWallVal]], levelMeta, locale))}
                <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', marginBottom: '14px', color: 'var(--text-muted)', fontWeight: 800, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {flowCopy.spotTitle}
                  {renderInfoBtn("ruler")}
                </span>
                
                {/* Ruler track */}
                <div style={{ 
                  position: 'relative', 
                  height: '8px', 
                  background: 'rgba(255, 255, 255, 0.04)', 
                  borderRadius: '4px', 
                  margin: '24px 8px 16px',
                  border: '1px solid transparent'
                }}>
                  {/* Subtle technical tick marks behind slider */}
                  <div style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05) 1px, transparent 1px, transparent 10px)',
                    borderRadius: '4px'
                  }} />
                  
                  {/* Glowing center indicator bar */}
                  <div style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, background: 'linear-gradient(90deg, rgba(239, 68, 68, 0.12) 0%, rgba(245, 158, 11, 0.06) 50%, rgba(16, 185, 129, 0.12) 100%)', borderRadius: '4px' }} />

                  {gammaPct != null && (
                    <div style={{
                      position: 'absolute',
                      left: `${gammaPct}%`,
                      top: '-9px',
                      bottom: '-9px',
                      width: '1px',
                      background: 'rgba(245, 158, 11, 0.72)',
                      boxShadow: '0 0 10px rgba(245, 158, 11, 0.55)',
                      zIndex: 2
                    }}>
                      <span aria-hidden="true" style={{
                        position: 'absolute',
                        top: '-4px',
                        left: '50%',
                        transform: 'translateX(-50%)',
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        background: '#f59e0b',
                        border: '1px solid rgba(255,255,255,0.55)',
                        boxShadow: '0 0 8px rgba(245, 158, 11, 0.7)'
                      }} />
                    </div>
                  )}
                  
                  {/* Floating Price Pin with Tooltip */}
                  <div
                    style={{
                      position: 'absolute',
                      left: `${pct}%`,
                      top: '50%',
                      transform: 'translate(-50%, -50%)',
                      zIndex: 3,
                    }}
                  >
                    {/* Tooltip box above the pin */}
                    <div style={{
                      position: 'absolute',
                      bottom: '14px',
                      left: '50%',
                      transform: 'translateX(-50%)',
                      background: 'rgba(6, 182, 212, 0.95)',
                      border: '1px solid rgba(34, 211, 238, 0.4)',
                      boxShadow: '0 4px 14px rgba(6, 182, 212, 0.3)',
                      color: '#050a14',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      font: 'var(--f-micro)',
                      fontWeight: 900,
                      fontSize: '10px',
                      whiteSpace: 'nowrap',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      backdropFilter: 'blur(8px)',
                      WebkitBackdropFilter: 'blur(8px)',
                    }}>
                      <span>${displayPrice.toFixed(2)}</span>
                      <span style={{ opacity: 0.8 }}>({pct.toFixed(0)}%)</span>
                    </div>
                    {/* Tooltip arrow */}
                    <div style={{
                      position: 'absolute',
                      bottom: '10px',
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: 0,
                      height: 0,
                      borderLeft: '4px solid transparent',
                      borderRight: '4px solid transparent',
                      borderTop: '4px solid rgba(6, 182, 212, 0.95)',
                      zIndex: 4,
                    }} />
                    {/* Glowing marker dot */}
                    <div style={{
                      width: '12px',
                      height: '12px',
                      borderRadius: '50%',
                      background: 'var(--cyan)',
                      border: '2.5px solid #ffffff',
                      boxShadow: '0 0 10px var(--cyan), 0 0 4px #ffffff',
                    }} />
                  </div>
                </div>

                {/* Left & Right Anchors */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', font: 'var(--f-micro)', fontWeight: 700, padding: '0 4px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ color: '#ef4444', fontSize: '9px', letterSpacing: '0.04em' }}>PUT FLOOR ({flowCopy.support})</span>
                    <span className="tnum" style={{ fontSize: '13px', fontWeight: 900, color: '#f8fafc', marginTop: '3px' }}><LevelValue value={putFloorVal} meta={levelMeta} field="putFloor" locale={locale} /></span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                    <span style={{ color: '#10b981', fontSize: '9px', letterSpacing: '0.04em' }}>CALL WALL ({flowCopy.resistance})</span>
                    <span className="tnum" style={{ fontSize: '13px', fontWeight: 900, color: '#f8fafc', marginTop: '3px' }}><LevelValue value={callWallVal} meta={levelMeta} field="callWall" locale={locale} /></span>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginTop: '14px' }}>
                  {[
                    { label: flowCopy.spot, value: `$${displayPrice.toFixed(2)}`, color: 'var(--cyan)' },
                    // [10/4] 플립이 없으면 판정 유형(gammaFlipType)으로 «범위 밖 / Out of range / 範囲外» — «--»는 «값이 없다»로 읽혔다
                    { label: flowCopy.gammaFlip, value: gammaFlipNumForOverview > 0 ? `$${formatLevelPrice(gammaFlipNumForOverview)}` : gammaPlaceholder(gammaCellState, locale, '--'), color: '#f59e0b' },
                    { label: flowCopy.flipDistance, value: gammaDistanceText, color: gammaDistancePct >= 0 ? '#10b981' : '#f43f5e' }
                  ].map((item) => (
                    <div key={item.label} style={{ padding: '8px 8px', borderRadius: '9px', background: 'rgba(15,23,42,0.34)', border: '1px solid transparent', minWidth: 0 }}>
                      <div style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                      <div className="tnum" style={{ font: 'var(--f-micro)', color: item.color, fontWeight: 950, marginTop: '4px', whiteSpace: 'nowrap' }}>{item.value}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Options Market & GEX Regime Monitor (Module 5) */}
          {(() => {
            const gammaFlipNum = typeof liveGammaFlip === 'number'
              ? liveGammaFlip
              : parseFloat((liveGammaFlip || '').replace(/[^0-9.]/g, '')) || 0;
            // [2026-10-04] 플립이 없으면(0) `현재가 >= 0` 이 늘 참이라 늘 «LONG GAMMA» 였다(전 구간 숏감마 종목이면 정반대) — 판정 유형을 따른다
            const gexKind = gammaRegimeOf(flowGamma.netGex);
            const isLongGamma = gexKind === 'long';
            const gexRegimeColor = gexKind === 'long' ? '#10b981' : gexKind === 'short' ? '#ef4444' : '#94a3b8';
            const gexRegimeLabel = gammaFlipNum > 0
              ? (isLongGamma ? flowCopy.longGamma : gexKind === 'short' ? flowCopy.shortGamma : '—')
              : noFlipRegimeText(gexKind, liveGammaFlipType, locale, '—');
            const gexTint = (a: number) => gexKind === 'long' ? `rgba(16,185,129,${a})` : gexKind === 'short' ? `rgba(239,68,68,${a})` : `rgba(148,163,184,${a})`;

            return (
              <ValueWall
                locale={locale}
                compact
                ticker={ticker}
                unlockScope="flow_gex"
                title={locale === 'ko' ? 'GEX 레짐 잠금해제' : locale === 'ja' ? 'GEXレジーム解除' : 'Unlock GEX Regime'}
                subtitle={
                  locale === 'ko'
                    ? '광고 시청 후 1시간 동안 IV Rank, 감마 플립, 변동성 레짐 상세 해석을 확인합니다.'
                    : locale === 'ja'
                    ? '広告視聴後1時間、IV Rank・Gamma Flip・ボラティリティレジームの詳細解釈を確認できます。'
                    : 'Watch an ad to unlock IV Rank, Gamma Flip, and volatility regime context for 1 hour.'
                }
                teaser={{
                  label: locale === 'ko' ? 'FREE PREVIEW · GEX 레짐' : locale === 'ja' ? 'FREE PREVIEW · GEXレジーム' : 'FREE PREVIEW · GEX REGIME',
                  value: gexRegimeLabel
                }}
                previewChipLabel={whaleCopy.freePreview}
                ctaLabel={whaleCopy.unlockCta}
              >
                <div className="premium-card" style={{ padding: '16px', margin: 0, position: 'relative' }}>
                {renderPopover('gex', flowCopy.regimeInfo, flowCopy.regimeInfoTitle)}
                <div className="app-card-head" style={{ marginBottom: '12px', alignItems: 'center' }}>
                  <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', fontWeight: 800, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {flowCopy.optionsRegime}
                    {renderInfoBtn("gex")}
                  </span>
                  <span style={{
                    fontSize: '8px',
                    fontWeight: 900,
                    padding: '3px 8px',
                    borderRadius: '12px',
                    background: gexTint(0.08),
                    color: gexRegimeColor,
                    border: `1px solid ${gexTint(0.2)}`,
                    textTransform: 'uppercase',
                    letterSpacing: '0.06em'
                  }}>
                    {gexRegimeLabel}
                  </span>
                </div>

                <div style={{
                  marginBottom: '10px',
                  padding: '9px 11px',
                  borderRadius: '10px',
                  background: gexTint(0.055),
                  border: `1px solid ${gexTint(0.14)}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px'
                }}>
                  <div>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800, marginBottom: '3px' }}>{flowCopy.volatilityEffect}</div>
                    <div style={{ font: 'var(--f-small)', color: gexRegimeColor, fontWeight: 950 }}>
                      {gexKind === 'long' ? flowCopy.absorbsVol : gexKind === 'short' ? flowCopy.amplifiesVol : '—'}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 800, marginBottom: '3px' }}>{flowCopy.flipDistance}</div>
                    <div className="tnum" style={{ font: 'var(--f-small)', color: gexRegimeColor, fontWeight: 950 }}>{gammaDistanceText}</div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: '14px' }}>
                  <div style={{ background: 'rgba(30, 41, 59, 0.2)', padding: '11px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 700, fontSize: '9px', textTransform: 'uppercase' }}>IV Rank</div>
                    <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>{ivRankVal != null ? `${ivRankVal}%` : ivNotProvided ? notProvidedText(locale) : ivCollectingNow ? ivRankCollectingText(locale) : '—'}</div>
                  </div>
                  <div style={{ background: 'rgba(30, 41, 59, 0.2)', padding: '11px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 700, fontSize: '9px', textTransform: 'uppercase' }}>IV Skew</div>
                    <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: '#f43f5e', marginTop: '4px' }}>{ivSkewRatioText(ivSkewVal)}</div>
                  </div>
                  <div style={{ background: 'rgba(30, 41, 59, 0.2)', padding: '11px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 700, fontSize: '9px', textTransform: 'uppercase' }}>Volume P/C</div>
                    <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>{pcText}</div>
                  </div>
                  <div style={{ background: 'rgba(30, 41, 59, 0.2)', padding: '11px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                    <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 700, fontSize: '9px', textTransform: 'uppercase' }}>{flowCopy.gammaFlip}</div>
                    <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: '#f59e0b', marginTop: '4px' }}><LevelValue value={liveGammaFlipRaw} meta={levelMeta} field="gammaFlipLevel" locale={locale} /></div>
                  </div>
                </div>

                <div style={{ 
                  font: 'var(--f-micro)', 
                  fontWeight: 600,
                  color: '#b4c6ef', 
                  background: 'rgba(6, 182, 212, 0.04)', 
                  border: '1px solid rgba(6, 182, 212, 0.15)', 
                  borderRadius: '8px', 
                  padding: '10px 12px', 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '10px',
                  lineHeight: 1.4
                }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--cyan)', boxShadow: '0 0 6px var(--cyan)', flexShrink: 0 }} />
                  <span>{regimeInsightText}</span>
                </div>
              </div>
              </ValueWall>
            );
          })()}
        </div>
      )}
      {/* 2. AI INTEL TAB */}
      {activeTab === 'ai-intel' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '0 16px var(--s4)' }} className="animate-in fade-in duration-200">
          {(() => {
            const posPct = Math.max(0, Math.min(100, ((compositeScore + 100) / 200) * 100));
            const scoreColor = overviewDirection === 'bullish' ? '#10b981' : overviewDirection === 'bearish' ? '#ef4444' : '#f59e0b';
            const bullishBias = Math.round((compositeScore + 100) / 2);
            const confidence = Math.round(Math.max(35, Math.min(96, Math.abs(compositeScore) * 0.72 + Math.abs((netPremiumOverview ?? 0) / Math.max(absNetPrem, 1)) * 32 + (convictionLabel === flowCopy.highConviction ? 18 : 8))));
            const conflictRisk = Math.round(Math.max(5, Math.min(92, (opi != null && Math.sign(opiScore) !== Math.sign(compositeScore) ? 24 : 8) + ((squeezeProb ?? 0) >= 60 ? 18 : 6) + (overviewDirection === 'neutral' ? 18 : 0) + (volRegime === 'ERUPTING' ? 22 : volRegime === 'LOADED' ? 14 : 4))));
            const conflictLabel = conflictRisk >= 65
              ? (locale === 'ko' ? '높음' : locale === 'ja' ? '高い' : 'High')
              : conflictRisk >= 38
              ? (locale === 'ko' ? '보통' : locale === 'ja' ? '中程度' : 'Medium')
              : (locale === 'ko' ? '낮음' : locale === 'ja' ? '低い' : 'Low');
            const flowGroupScore = Math.round(opiScore + whaleScore + smartScore + uoaScore);
            const volatilityGroupScore = Math.round(squeezeScore + skewScore + zdteScore);
            const positioningGroupScore = Math.round(dexScore + pcScore + (gammaDistancePct >= 0 ? 6 : -6));
            const rail = (score: number, max = 60) => Math.max(4, Math.min(100, (Math.abs(score) / max) * 100));
            const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;
            const directionText = overviewDirection === 'bullish'
              ? (locale === 'ko' ? '상방 우위' : locale === 'ja' ? '上方向優勢' : 'Bullish bias')
              : overviewDirection === 'bearish'
              ? (locale === 'ko' ? '하방 압력' : locale === 'ja' ? '下方向圧力' : 'Bearish pressure')
              : (locale === 'ko' ? '중립 압축' : locale === 'ja' ? '中立圧縮' : 'Neutral compression');
            const ui = locale === 'ko'
              ? {
                  verdictInfoTitle: 'AI Verdict 설명',
                  verdictInfo: 'AI Verdict는 OPI 하나가 아니라 OPI, 고래 포지션, 스마트머니, UOA, IV 스큐, P/C, 감마 위치, 스퀴즈 확률을 합성한 방향성 점수입니다. 투자 조언이 아니라 현재 옵션 수급 구조를 요약한 참고용 인사이트입니다.',
                  analysisVerdict: '종합 판정',
                  bearishEdge: '하방 -100',
                  neutralEdge: '중립 0',
                  bullishEdge: '상방 +100',
                  bullishBias: 'Bullish Bias',
                  confidence: 'Confidence',
                  conflictRisk: 'Conflict Risk',
                  engineAxes: '엔진 축',
                  flow: 'Flow',
                  volatility: 'Volatility',
                  positioning: 'Positioning',
                  aiCard: 'AI 플로우 인텔리전스',
                  coreConclusion: '핵심 결론',
                  evidence: '근거',
                  priceCondition: '가격 조건',
                  unlockTitle: 'AI 상세 시나리오 잠금해제',
                  unlockSub: '광고 시청 후 1시간 동안 상세 시나리오, 위험 조건, 가격 트리거를 확인합니다.',
                  teaserLabel: 'FREE PREVIEW · AI 맥락',
                  watchCta: '광고 보고 1시간 해제',
                  details: '상세 시나리오',
                  riskLabel: '리스크 조건',
                  noAdvice: '참고용 시장 구조 분석'
                }
              : locale === 'ja'
              ? {
                  verdictInfoTitle: 'AI Verdict説明',
                  verdictInfo: 'AI VerdictはOPI単独ではなく、OPI、ホエール、スマートマネー、UOA、IVスキュー、P/C、ガンマ位置、スクイーズ確率を合成した方向性スコアです。投資助言ではなく、現在のオプション需給構造を要約した参考情報です。',
                  analysisVerdict: '総合判定',
                  bearishEdge: '下方向 -100',
                  neutralEdge: '中立 0',
                  bullishEdge: '上方向 +100',
                  bullishBias: 'Bullish Bias',
                  confidence: 'Confidence',
                  conflictRisk: 'Conflict Risk',
                  engineAxes: 'エンジン軸',
                  flow: 'Flow',
                  volatility: 'Volatility',
                  positioning: 'Positioning',
                  aiCard: 'AIフロー・インテリジェンス',
                  coreConclusion: '核心結論',
                  evidence: '根拠',
                  priceCondition: '価格条件',
                  unlockTitle: 'AI詳細シナリオを解除',
                  unlockSub: '広告視聴後1時間、詳細シナリオ、リスク条件、価格トリガーを確認できます。',
                  teaserLabel: 'FREE PREVIEW · AI文脈',
                  watchCta: '広告で1時間解除',
                  details: '詳細シナリオ',
                  riskLabel: 'リスク条件',
                  noAdvice: '参考用の市場構造分析'
                }
              : {
                  verdictInfoTitle: 'AI Verdict Info',
                  verdictInfo: 'AI Verdict is not OPI alone. It blends OPI, whale positioning, smart money, UOA, IV skew, P/C, gamma position, and squeeze probability into one directional score. It is market-structure context, not investment advice.',
                  analysisVerdict: 'Composite Verdict',
                  bearishEdge: 'Bearish -100',
                  neutralEdge: 'Neutral 0',
                  bullishEdge: 'Bullish +100',
                  bullishBias: 'Bullish Bias',
                  confidence: 'Confidence',
                  conflictRisk: 'Conflict Risk',
                  engineAxes: 'Engine Axes',
                  flow: 'Flow',
                  volatility: 'Volatility',
                  positioning: 'Positioning',
                  aiCard: 'AI Flow Intelligence',
                  coreConclusion: 'Core Read',
                  evidence: 'Evidence',
                  priceCondition: 'Price Condition',
                  unlockTitle: 'Unlock Detailed AI Scenario',
                  unlockSub: 'Watch an ad to unlock detailed scenarios, risk conditions, and price triggers for 1 hour.',
                  teaserLabel: 'FREE PREVIEW · AI CONTEXT',
                  watchCta: 'Watch & Unlock · 1HR',
                  details: 'Detailed Scenario',
                  riskLabel: 'Risk Condition',
                  noAdvice: 'Market-structure context only'
                };
            // ★ [2026-09-10] 여기가 광고를 봐야 열리는 칸이다.
            //   예전엔 **하드코딩 문장 3개**가 숫자만 바뀌어 나갔다 — 종목이 달라도 문장이 같았다.
            //   이제 진짜 AI(11팩터 교차분석)가 만든 factorHighlights 를 쓴다.
            //   AI 가 아직 안 왔거나 실패하면 아래 폴백으로 «빈 화면»만은 만들지 않는다.
            const aiHighlights: string[] = Array.isArray(aiFlow?.factorHighlights)
              ? (aiFlow.factorHighlights as any[])
                  .map((h) => {
                    const txt = h?.insight?.[locale] || h?.insight?.ko || h?.insight?.en || '';
                    const name = String(h?.factor || '').trim();
                    return txt ? (name ? `${name} — ${txt}` : txt) : '';
                  })
                  .filter(Boolean)
              : [];
            const fallbackScenario = [
              `${locale === 'ko' ? '콜 월' : locale === 'ja' ? 'コールウォール' : 'Call Wall'} ${callWallVal ? `$${formatLevelPrice(callWallVal)}` : '--'} ${locale === 'ko' ? '돌파 시 모멘텀 지속 여부를 확인합니다.' : locale === 'ja' ? '突破時にモメンタム継続を確認します。' : 'break confirms whether momentum can persist.'}`,
              // [10/4] 플립 없음(전 구간 롱/숏)이면 «감마 플립 -- 이탈 시…»가 아니라 «감마 플립 범위 밖 — 전 구간 롱 감마» (숫자 없음 → flowNumbers 대조 무관)
              gammaFlipNumForOverview > 0
                ? `${locale === 'ko' ? '감마 플립' : locale === 'ja' ? 'ガンマフリップ' : 'Gamma Flip'} ${gammaFlipNumForOverview > 0 ? `$${formatLevelPrice(gammaFlipNumForOverview)}` : '--'} ${locale === 'ko' ? '이탈 시 속도 둔화 또는 레짐 전환 가능성을 점검합니다.' : locale === 'ja' ? '割れでは減速またはレジーム転換を確認します。' : 'loss flags possible speed loss or regime shift.'}`
                : `${locale === 'ko' ? '감마 플립' : locale === 'ja' ? 'ガンマフリップ' : 'Gamma Flip'} ${gammaPlaceholder(gammaCellState, locale, '--')}${gammaCellState === 'outOfRange' ? ` — ${noFlipRegimeText(gammaRegimeOf(flowGamma.netGex), liveGammaFlipType, locale, '—')}` : ''}`,
              `${locale === 'ko' ? '풋 플로어' : locale === 'ja' ? 'プットフロア' : 'Put Floor'} ${putFloorVal ? `$${formatLevelPrice(putFloorVal)}` : '--'} ${locale === 'ko' ? '하향 이탈은 리스크 재가격 조건입니다.' : locale === 'ja' ? '下抜けはリスク再価格条件です。' : 'breakdown is the downside repricing condition.'}`
            ];
            const lockedScenario = aiHighlights.length > 0 ? aiHighlights : fallbackScenario;
            const aiHighlightsHasAi = aiHighlights.length > 0;
            // AI 가 붙으면 「가격 조건」 줄은 문장을 반복하지 않고 «레벨»만 말한다
            // (같은 이야기를 리스크 조건에서 AI 가 이미 더 정확히 한다).
            const levelSummary = `${locale === 'ko' ? '콜 월' : locale === 'ja' ? 'コールウォール' : 'Call Wall'} ${callWallVal ? `$${formatLevelPrice(callWallVal)}` : '--'} · ${locale === 'ko' ? '풋 플로어' : locale === 'ja' ? 'プットフロア' : 'Put Floor'} ${putFloorVal ? `$${formatLevelPrice(putFloorVal)}` : '--'}`;
            // 리스크 조건도 AI 가 있으면 AI 의 «리프라이싱 조건»을 쓴다
            const riskConditionText: string =
              (aiFlow?.repricingCondition?.[locale] as string) ||
              (aiFlow?.repricingCondition?.ko as string) ||
              overviewSignal.action;
            const factorGroups = [
              {
                label: ui.flow,
                score: flowGroupScore,
                color: flowGroupScore >= 0 ? '#10b981' : '#f43f5e',
                items: [
                  { label: 'OPI', value: opi == null ? '—' : signed(Math.round(opiScore)) },
                  { label: locale === 'ko' ? '고래' : locale === 'ja' ? 'ホエール' : 'Whale', value: signed(Math.round(whaleScore)) },
                  { label: 'UOA', value: signed(Math.round(uoaScore)) }
                ]
              },
              {
                label: ui.volatility,
                score: volatilityGroupScore,
                color: volatilityGroupScore >= 0 ? '#10b981' : '#f59e0b',
                items: [
                  { label: locale === 'ko' ? '스퀴즈' : locale === 'ja' ? 'スクイーズ' : 'Squeeze', value: signed(Math.round(squeezeScore)) },
                  { label: 'IV Skew', value: ivSkewRatioText(ivSkewVal) },
                  { label: locale === 'ko' ? '레짐' : locale === 'ja' ? 'レジーム' : 'Regime', value: riskStateLabel }
                ]
              },
              {
                label: ui.positioning,
                score: positioningGroupScore,
                color: positioningGroupScore >= 0 ? '#10b981' : '#f43f5e',
                items: [
                  { label: 'P/C', value: pcText },
                  { label: flowCopy.gammaFlip, value: gammaFlipNumForOverview > 0 ? `$${formatLevelPrice(gammaFlipNumForOverview)}` : gammaPlaceholder(gammaCellState, locale, '--') },
                  { label: flowCopy.flipDistance, value: gammaDistanceText }
                ]
              }
            ];
            const evidenceRows = [
              // 핵심 결론 본문도 AI 가 있으면 AI 의 «구조적 테시스»를 쓴다.
              // 없으면 기존 문장(방향별 고정)이 그대로 폴백이다.
              { label: ui.coreConclusion, value: overviewSignal.title,
                body: (aiFlow?.structuralThesis?.[locale] as string) || (aiFlow?.structuralThesis?.ko as string) || overviewSignal.body },
              { label: ui.evidence, value: `${premiumBiasLabel} · ${gammaPositionLabel} · ${convictionLabel}`, body: `${locale === 'ko' ? '종합 점수' : locale === 'ja' ? '総合スコア' : 'Composite'} ${signed(compositeScore)}, ${flowCopy.netPremium} ${netPremiumText}, P/C ${pcText}` },
              { label: ui.priceCondition, value: aiHighlightsHasAi ? levelSummary : overviewSignal.action, body: `${flowCopy.spot} $${displayPrice.toFixed(2)} / ${flowCopy.gammaFlip} ${gammaFlipNumForOverview > 0 ? `$${formatLevelPrice(gammaFlipNumForOverview)}` : gammaPlaceholder(gammaCellState, locale, '--')} / ${flowCopy.flipDistance} ${gammaDistanceText}` }
            ];


            return (
              <>
                <div className="premium-card animate-glow" style={{ padding: '18px 16px', margin: 0, position: 'relative', borderTop: 'none', borderTopLeftRadius: '0px', borderTopRightRadius: '0px', background: 'linear-gradient(150deg, rgba(15,23,42,0.88), rgba(13,25,48,0.76) 48%, rgba(6,182,212,0.045))', border: `1px solid ${overviewDirection === 'bullish' ? 'rgba(16,185,129,0.18)' : overviewDirection === 'bearish' ? 'rgba(244,63,94,0.18)' : 'rgba(245,158,11,0.16)'}`, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.045), 0 18px 42px -28px ${scoreColor}` }}>
                  {renderPopover('ai-verdict', ui.verdictInfo, ui.verdictInfoTitle)}
                  <div className="app-card-head" style={{ marginBottom: '13px', alignItems: 'center' }}>
                    <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', fontWeight: 850, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      AI VERDICT
                      {renderInfoBtn("ai-verdict")}
                    </span>
                    <span style={{ fontSize: '9px', fontWeight: 950, padding: '3px 8px', borderRadius: '12px', ...aiVerdictBadgeStyle, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      {aiVerdictLabel}
                    </span>
                  </div>

                  <div style={{ marginBottom: '13px', background: 'linear-gradient(180deg, rgba(30,41,59,0.26), rgba(15,23,42,0.16))', padding: '13px 12px', borderRadius: '12px', border: '1px solid transparent', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.035)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '9px', gap: '12px' }}>
                      <div>
                        <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 850, letterSpacing: '0.04em', textTransform: 'uppercase' }}>{ui.analysisVerdict}</div>
                        <div style={{ fontSize: '15px', color: '#f8fafc', fontWeight: 950, marginTop: '3px', lineHeight: 1.15 }}>{directionText}</div>
                      </div>
                      <span className="tnum" style={{ fontSize: '22px', fontWeight: 950, color: scoreColor, textShadow: `0 0 14px ${scoreColor}55`, lineHeight: 1 }}>
                        {signed(compositeScore)}
                      </span>
                    </div>
                    <div style={{ position: 'relative', height: '7px', borderRadius: '999px', background: 'linear-gradient(90deg, rgba(239,68,68,0.78) 0%, rgba(30,41,59,0.9) 47%, rgba(30,41,59,0.9) 53%, rgba(16,185,129,0.86) 100%)', border: '1px solid transparent', margin: '12px 0 9px', overflow: 'visible' }}>
                      <div style={{ position: 'absolute', left: '50%', top: '-4px', bottom: '-4px', width: '1px', background: 'rgba(255,255,255,0.22)' }} />
                      <div style={{ position: 'absolute', left: `calc(${posPct}% - 5px)`, top: '-6px', width: '10px', height: '19px', borderRadius: '6px', background: '#ffffff', boxShadow: `0 0 12px ${scoreColor}, 0 0 5px #ffffff`, border: `1.5px solid ${scoreColor}`, zIndex: 3, transition: 'left 0.4s cubic-bezier(0.25, 0.8, 0.25, 1)' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '8px', color: 'var(--text-muted)', fontWeight: 750, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      <span>{ui.bearishEdge}</span>
                      <span>{ui.neutralEdge}</span>
                      <span>{ui.bullishEdge}</span>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginBottom: '13px' }}>
                    {[
                      { label: ui.bullishBias, value: `${bullishBias}%`, color: scoreColor },
                      { label: ui.confidence, value: `${confidence}%`, color: confidence >= 70 ? '#10b981' : '#f59e0b' },
                      { label: ui.conflictRisk, value: conflictLabel, color: conflictRisk >= 65 ? '#f43f5e' : conflictRisk >= 38 ? '#f59e0b' : '#10b981' }
                    ].map((item) => (
                      <div key={item.label} style={{ minWidth: 0, padding: '10px 8px', borderRadius: '10px', background: `linear-gradient(160deg, ${item.color}14, rgba(15,23,42,0.28))`, border: `1px solid ${item.color}22`, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.035)` }}>
                        <div style={{ font: 'var(--f-micro)', color: 'rgba(180,198,239,0.72)', fontWeight: 850, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                        <div className="tnum" style={{ color: item.color, fontSize: '15px', fontWeight: 950, marginTop: '5px', whiteSpace: 'nowrap' }}>{item.value}</div>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '9px' }}>
                    <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 850, letterSpacing: '0.05em', textTransform: 'uppercase' }}>{ui.engineAxes}</span>
                    <span style={{ font: 'var(--f-micro)', color: 'rgba(180,198,239,0.72)', fontWeight: 750 }}>{flowCopy.liveSource}</span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {factorGroups.map((group) => (
                      <div key={group.label} style={{ padding: '10px 10px', borderRadius: '11px', background: 'rgba(15,23,42,0.30)', border: '1px solid transparent', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.025)' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '82px 1fr 40px', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '11px', color: '#dbeafe', fontWeight: 900, whiteSpace: 'nowrap' }}>{group.label}</span>
                          <div style={{ position: 'relative', height: '5px', borderRadius: '999px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                            <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: '1px', background: 'rgba(255,255,255,0.22)' }} />
                            <div style={{ position: 'absolute', left: group.score >= 0 ? '50%' : `calc(50% - ${rail(group.score)}%)`, width: `${rail(group.score)}%`, top: 0, bottom: 0, borderRadius: '999px', background: `linear-gradient(90deg, ${group.color}88, ${group.color})`, boxShadow: `0 0 8px ${group.color}66` }} />
                          </div>
                          <span className="tnum" style={{ color: group.color, fontWeight: 950, textAlign: 'right', fontSize: '12px' }}>{signed(group.score)}</span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px', marginTop: '9px' }}>
                          {group.items.map((item) => (
                            <div key={item.label} style={{ minWidth: 0 }}>
                              <div style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-aux)', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                              <div className="tnum" style={{ font: 'var(--f-micro)', color: '#f8fafc', fontWeight: 900, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.value}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="premium-card" style={{ padding: '18px 16px', margin: 0, position: 'relative', background: 'linear-gradient(155deg, rgba(15,23,42,0.88), rgba(12,22,42,0.72) 54%, rgba(245,158,11,0.045))', border: '1px solid transparent', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.045), 0 18px 46px -34px rgba(245,158,11,0.55)' }}>
                  <div className="app-card-head" style={{ marginBottom: '14px', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
                      <span style={{
                        width: 26,
                        height: 26,
                        borderRadius: 10,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flex: '0 0 auto',
                        background: 'linear-gradient(145deg, rgba(6,182,212,0.16), rgba(15,23,42,0.72))',
                        border: '1px solid rgba(6,182,212,0.24)',
                        boxShadow: '0 0 18px rgba(6,182,212,0.14), inset 0 1px 0 rgba(255,255,255,0.08)'
                      }}>
                        <img
                          src="/signum-sg-vectorized.svg"
                          alt=""
                          width={15}
                          height={15}
                          style={{ objectFit: 'contain', filter: 'drop-shadow(0 0 5px rgba(34,211,238,0.45))' }}
                        />
                      </span>
                      <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: '#dff7ff', fontWeight: 950, fontSize: '12.5px', textTransform: 'uppercase', letterSpacing: '0.055em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ui.aiCard}
                      </span>
                    </div>
                    <span style={{ fontSize: '10px', fontWeight: 950, background: 'rgba(6, 182, 212, 0.08)', color: 'var(--cyan)', border: '1px solid rgba(6, 182, 212, 0.2)', padding: '2px 8px', borderRadius: '12px', letterSpacing: '0.06em' }}>
                      Claude
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
                    {evidenceRows.map((row, idx) => (
                      <div key={row.label} style={{ padding: '12px 12px', borderRadius: '11px', background: idx === 0 ? `linear-gradient(135deg, ${scoreColor}16, rgba(15,23,42,0.28))` : 'rgba(15,23,42,0.30)', border: idx === 0 ? `1px solid ${scoreColor}2a` : '1px solid rgba(255,255,255,0.055)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '6px' }}>
                          <span style={{ font: 'var(--f-micro)', color: 'var(--app-lbl-anchor)', fontWeight: 900, letterSpacing: '0.04em', textTransform: 'uppercase' }}>{row.label}</span>
                          {idx === 0 && <span style={{ fontSize: '8px', fontWeight: 950, color: scoreColor, background: `${scoreColor}16`, border: `1px solid ${scoreColor}2a`, padding: '2px 6px', borderRadius: '999px', whiteSpace: 'nowrap' }}>{convictionLabel}</span>}
                        </div>
                        <div style={{ color: idx === 0 ? '#f8fafc' : '#dbeafe', fontWeight: idx === 0 ? 950 : 850, lineHeight: 1.35, fontSize: idx === 0 ? '14px' : '12.5px' }}>{row.value}</div>
                        <div style={{ color: '#b4c6ef', lineHeight: 1.55, fontSize: '12px', marginTop: '7px' }}>{row.body}</div>
                      </div>
                    ))}
                  </div>

                  <div style={{ borderTop: '1px solid rgba(255,255,255,0.055)', paddingTop: '14px', marginTop: '14px', position: 'relative' }}>
                    <ValueWall
                      locale={locale}
                      ticker={ticker}
                      unlockScope="flow_whale"
                      title={ui.unlockTitle}
                      subtitle={ui.unlockSub}
                      teaser={{ label: ui.teaserLabel, value: `${ui.details} · ${directionText}` }}
                      ctaLabel={ui.watchCta}
                      previewChipLabel={whaleCopy.freePreview}
                      lockedPreview={
                        <div style={{ opacity: 0.14, filter: 'blur(3.5px)', pointerEvents: 'none' }}>
                          <div style={{ fontSize: '11px', fontWeight: 850, color: 'var(--text-muted)', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{ui.details}</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', fontSize: '12.5px', lineHeight: '1.55' }}>
                            {lockedScenario.slice(0, 2).map((txt) => (
                              <div key={txt} style={{ color: '#b4c6ef', paddingLeft: '12px', borderLeft: '2px solid rgba(6,182,212,0.35)' }}>{txt}</div>
                            ))}
                          </div>
                        </div>
                      }
                    >
                      <div style={{ fontSize: '11px', fontWeight: 850, color: 'var(--text-muted)', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{ui.details}</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', fontSize: '12.5px', lineHeight: '1.55' }}>
                        {lockedScenario.map((txt) => (
                          <div key={txt} style={{ color: '#b4c6ef', paddingLeft: '12px', borderLeft: `2px solid ${scoreColor}88` }}>{txt}</div>
                        ))}
                      </div>
                    </ValueWall>
                  </div>

                  <div style={{ marginTop: '16px', padding: '12px', background: 'rgba(245, 158, 11, 0.045)', border: '1px solid rgba(245, 158, 11, 0.16)', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                    <div style={{ minWidth: 0 }}>
                      <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', display: 'block', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{ui.riskLabel}</span>
                      {/* ★ 한 줄 강제(nowrap+ellipsis)로 문장 절반이 잘리고 있었다 — 두 줄까지 허용한다.
                          컨테이너를 키우는 게 아니라 «줄 수»만 연다: 3줄 넘어가면 그때 자른다. */}
                      {/* 기본 3줄로 접어 카드가 화면을 잡아먹지 않게 하고, 누르면 전문을 편다.
                          «답답함»은 못 보는 것이지 짧은 것이 아니다 — 볼 길을 열어 둔다. */}
                      <span
                        onClick={() => setRiskExpanded((v) => !v)}
                        style={{ font: 'var(--f-small)', fontWeight: 850, color: '#ffffff', marginTop: '2px', lineHeight: 1.45, cursor: 'pointer',
                          ...(riskExpanded
                            ? { display: 'block' }
                            : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) }}
                      >
                        {riskConditionText}
                      </span>
                    </div>
                    <span style={{ fontSize: '8px', fontWeight: 950, background: 'rgba(6, 182, 212, 0.07)', color: 'var(--cyan)', border: '1px solid rgba(6, 182, 212, 0.18)', padding: '3px 7px', borderRadius: '12px', letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
                      {ui.noAdvice}
                    </span>
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}{/* 3. FLOW (WHALE RADAR) TAB */}
      {activeTab === 'whale-flow' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '0 16px var(--s4)' }} className="animate-in fade-in duration-200">

            {/* ══ 이상 옵션 활동 — 신규 진입 / 청산 구분 ═══════════════════
                정렬 기준이 «거래량»이 아니라 «미결제약정 증감»이다.
                신규는 강조하고 청산은 눌러서 보여준다 — 지금까지와 정반대다.
                (거래량 순위 1~3위가 만기일 청산인 날이 흔하다) */}
            {optionsEod && !(optionsEod.contracts || []).length && (
              <OptionsEodNotice title={locale === 'ko' ? '이상 옵션 활동' : locale === 'ja' ? '異常オプション活動' : 'Unusual options activity'} data={optionsEod} locale={locale} />
            )}
            {optionsEod && (optionsEod.contracts || []).length > 0 && (() => {
              const L = (ko: string, en: string, ja: string) => ({ ko, en, ja }[locale as 'ko' | 'en' | 'ja'] ?? en);
              const cs: any[] = optionsEod.contracts;
              // 이미 만기된 계약은 «신규 진입»이 아니다 — 종합 탭 카드(openingPositions)와 같은 규칙
              const isExpired = optionExpiryJudge(Date.now());
              const live = cs.filter((c) => c.expired !== true && !isExpired(c.expiration));
              const withDelta = live.filter((c) => c.oiChange != null);
              // 증감은 prevDate 세션, 거래량은 레코드 date 세션 — 날짜가 다르면 거래량에 제 날짜를 붙인다
              const volDay = optionsEod.prevDate && optionsEod.date && optionsEod.date !== optionsEod.prevDate
                ? ` ${Number(optionsEod.date.slice(5, 7))}/${Number(optionsEod.date.slice(8, 10))}` : '';
              const rows = (withDelta.length ? withDelta : live)
                .slice()
                .sort((a, b) => Math.abs(b.oiChange ?? 0) - Math.abs(a.oiChange ?? 0))
                .slice(0, 8);
              const nf = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString();
              return (
                <div className="premium-card" style={{ padding: '16px 15px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                      {L('이상 옵션 활동', 'Unusual options activity', '異常オプション活動')}
                    </span>
                    <span style={{ fontSize: 9, fontWeight: 700, padding: '2px 6px', borderRadius: 4, color: 'var(--app-lbl-anchor)', border: '1px solid transparent' }}>
                      {/* 미결제약정 증감이 일어난 세션 = 레코드 prevDate(레코드 D 의 OI 는 D−1 마감 포지션 — 10/3) · 옛 응답은 date */}
                      {optionsEod.prevDate || optionsEod.date} · {L('마감 기준', 'at close', '引け基準')}
                    </span>
                    {optionsEod.summary?.openingCount > 0 && (
                      <span style={{ marginLeft: 'auto', fontSize: 9.5, fontWeight: 800, color: '#fbbf24' }}>
                        {L('신규', 'New', '新規')} {optionsEod.summary.openingCount}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {rows.map((c) => {
                      const opening = c.kind === 'OPENING';
                      const closing = c.kind === 'CLOSING';
                      const isCall = c.type === 'call';
                      const accent = opening ? (isCall ? '#fbbf24' : '#c084fc') : 'rgba(148,163,184,.55)';
                      const kindTxt = opening ? L('신규 진입', 'Opening', '新規')
                        : closing ? L('청산', 'Closing', '手仕舞い')
                          : c.kind === 'INTRADAY' ? L('단타', 'Intraday', 'デイ')
                            : L('판단 불가', 'Unknown', '不明');
                      return (
                        <div key={c.contract} style={{
                          display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 10,
                          border: `1px solid ${opening ? accent + '55' : 'rgba(255,255,255,.05)'}`,
                          background: opening ? `linear-gradient(100deg, ${accent}14, rgba(30,41,59,.4) 65%)` : 'rgba(30,41,59,.32)',
                          boxShadow: opening ? `0 0 12px ${accent}1f` : 'none',
                          opacity: opening ? 1 : 0.62,
                          minWidth: 0,
                        }}>
                          <span style={{
                            fontSize: 8.5, fontWeight: 900, letterSpacing: '.04em', padding: '3px 6px', borderRadius: 4,
                            color: opening ? accent : 'rgba(148,163,184,.9)',
                            border: `1px solid ${opening ? accent + '55' : 'rgba(148,163,184,.25)'}`,
                            background: opening ? `${accent}14` : 'transparent',
                            whiteSpace: 'nowrap', flexShrink: 0,
                          }}>{kindTxt}</span>

                          <span style={{ fontSize: 12, fontWeight: 800, fontFamily: 'ui-monospace, monospace', color: isCall ? '#34d399' : '#f87171', whiteSpace: 'nowrap' }}>
                            {isCall ? 'C' : 'P'} ${c.strike}
                          </span>
                          <span style={{ fontSize: 10, color: 'var(--app-lbl-aux)', fontFamily: 'ui-monospace, monospace', whiteSpace: 'nowrap' }}>
                            {String(c.expiration || '').slice(5)}
                          </span>

                          <span style={{ marginLeft: 'auto', textAlign: 'right', minWidth: 0 }}>
                            <span style={{ display: 'block', fontSize: 12, fontWeight: 900, fontFamily: 'ui-monospace, monospace', fontVariantNumeric: 'tabular-nums', color: opening ? accent : 'rgba(203,213,225,.85)', whiteSpace: 'nowrap' }}>
                              {c.oiChange == null ? '—' : `${c.oiChange > 0 ? '+' : ''}${nf(c.oiChange)}`}
                            </span>
                            <span style={{ display: 'block', fontSize: 9, color: 'var(--app-lbl-aux)', fontFamily: 'ui-monospace, monospace' }}>
                              {/* 자리가 모자라면 «·» 에서만 줄이 바뀐다(좁은 폭·큰 수) */}
                              {`${L('거래', 'vol', '出来')}${volDay} ${nf(c.volume)}`.replace(/ /g, '\u00a0')} · {`OI ${nf(c.openInterest)}`.replace(/ /g, '\u00a0')}
                            </span>
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {!live.length && <div style={{ fontSize: 10, color: 'var(--app-lbl-aux)' }}>
                    {L('만기가 남은 계약 없음', 'No unexpired contracts', '満期前の契約なし')}
                  </div>}
                  {live.length > 0 && !withDelta.length && <div style={{ marginTop: 10, fontSize: 10, color: 'var(--app-lbl-aux)' }}>
                    {L('직전 계약별 OI 미수집 · 증감을 판정할 실제 기준선 없음', 'Previous contract OI not collected · no observed change baseline', '前回の契約別OI未収集・増減判定の実測基準なし')}
                  </div>}
                  <div style={{ marginTop: 10, fontSize: 10, lineHeight: 1.5, color: 'var(--app-lbl-aux)' }}>
                    {L(
                      '미결제약정이 늘면 새 포지션, 줄면 청산입니다. 거래량만 보면 둘을 구분할 수 없습니다.',
                      'Rising open interest means new positions; falling means close-outs. Volume alone cannot tell them apart.',
                      '建玉が増えれば新規、減れば手仕舞いです。出来高だけでは区別できません。'
                    )}
                  </div>
                </div>
              );
            })()}

            {/* TODAY'S WHALE FLOW & SUMMARY WIDGET */}
            {(() => {
              const whaleTotalVol = institutionalTotal;
              // 총량 = 고래 옵션만(D10) → 막대는 옵션 100%. 총량이 없을 때의 기존 빈 막대(50/50 배경)는 그대로.
              const optionMixPct = whaleTotalVol > 0 ? 100 : 50;
              const darkMixPct = 100 - optionMixPct;

              return (
                <div className="premium-card animate-glow" style={{ padding: '18px 16px', margin: 0, borderTop: 'none', borderTopLeftRadius: '0px', borderTopRightRadius: '0px', position: 'relative', background: 'linear-gradient(150deg, rgba(15,23,42,0.9), rgba(11,25,45,0.78) 52%, rgba(6,182,212,0.06))', border: '1px solid rgba(6, 182, 212, 0.14)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05), 0 18px 44px -30px rgba(6,182,212,0.45)' }}>
                  {renderPopover('inst-flow', whaleCopy.sectionInfo, whaleCopy.sectionInfoTitle)}
                  <div className="app-card-head" style={{ marginBottom: '14px', alignItems: 'center' }}>
                    <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', fontWeight: 800, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {whaleCopy.sectionTitle}
                      {renderInfoBtn("inst-flow")}
                    </span>
                    <span style={{
                      fontSize: '8px',
                      fontWeight: 900,
                      padding: '3px 8px',
                      borderRadius: '12px',
                      background: 'rgba(6, 182, 212, 0.08)',
                      color: 'var(--cyan)',
                      border: '1px solid rgba(6, 182, 212, 0.2)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em'
                    }}>
                      {whaleMeta == null ? (locale === 'ko' ? '집계 관측 없음' : locale === 'ja' ? '集計観測なし' : 'No aggregate observation') : whaleSessionDate ? <>{whaleSessionDate} · {locale === 'ko' ? '마감 기준' : locale === 'ja' ? '引け基準' : 'at close'}</> : whaleCopy.liveBadge}
                    </span>
                  </div>

                  <div style={{ marginBottom: '13px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '12px' }}>
                      <div style={{ minWidth: 0 }}>
                        <span style={{ fontSize: '11px', color: '#a8b8d8', display: 'block', fontWeight: 850, letterSpacing: '0.01em' }}>
                          {institutionalTotalLabel}
                        </span>
                        <span className="tnum" style={{ fontSize: '28px', lineHeight: 1.05, fontWeight: 950, color: '#ffffff', letterSpacing: '-0.02em', marginTop: '4px', display: 'block' }}>
                          {whaleMeta == null && institutionalTotal === 0 ? '—' : formatCompactMoney(whaleTotalVol, 2)}
                        </span>
                      </div>
                      <span style={{ fontSize: '9px', color: '#8da3c7', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em', paddingBottom: '3px', whiteSpace: 'nowrap' }}>
                        {totalCompositionLabel}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '12px' }}>
                      <div style={{ minWidth: 0, padding: '9px 10px', borderRadius: '10px', background: 'rgba(16,185,129,0.075)', border: '1px solid rgba(16,185,129,0.15)' }}>
                        <div style={{ fontSize: '9px', color: '#91a6ca', fontWeight: 850, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{whaleCopy.whaleOptions}</div>
                        <div className="tnum" style={{ marginTop: '3px', fontSize: '14px', fontWeight: 950, color: '#10f2b0' }}>{whaleMeta == null ? '—' : formatCompactMoney(whaleDayTotal, 1)}</div>
                      </div>
                      <div style={{ minWidth: 0, padding: '9px 10px', borderRadius: '10px', background: 'rgba(34,211,238,0.075)', border: '1px solid rgba(34,211,238,0.15)' }}>
                        <div style={{ fontSize: '9px', color: '#91a6ca', fontWeight: 850, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{whaleCopy.darkBlocks}</div>
                        <div className="tnum" style={{ marginTop: '3px', fontSize: '14px', fontWeight: 950, color: insiderNetColor }}>{insiderNetDisplay}</div>
                      </div>
                    </div>
                  </div>

                  {/* Total composition bar */}
                  <div style={{ height: '7px', borderRadius: '999px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden', display: 'flex', marginBottom: '16px', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.025)' }}>
                    <div style={{ width: `${optionMixPct}%`, minWidth: whaleDayTotal > 0 ? '4px' : 0, background: 'linear-gradient(90deg, #10b981, #34d399)', transition: 'width 0.4s ease' }} />
                    <div style={{ width: `${darkMixPct}%`, background: 'linear-gradient(90deg, #22d3ee, #0891b2)', transition: 'width 0.4s ease' }} />
                  </div>

                  {/* Three metrics */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', borderTop: '1px solid rgba(255,255,255,0.04)', paddingTop: '14px' }}>
                    <div style={{ background: 'rgba(30, 41, 59, 0.15)', padding: '10px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                      <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 800, fontSize: '9px', textTransform: 'uppercase' }}>{whaleCopy.dpDominance}</div>
                      <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: insiderNetColor, marginTop: '4px' }}>{insiderNetDisplay}</div>
                      <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontSize: '8px', display: 'block', marginTop: '2px', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                        {insiderStats.count === 0 ? '' : `${insiderStats.buyCount}B / ${insiderStats.sellCount}S`}
                      </span>
                    </div>
                    <div style={{ background: 'rgba(30, 41, 59, 0.15)', padding: '10px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                      <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 800, fontSize: '9px', textTransform: 'uppercase' }}>{whaleCopy.shortPressure}</div>
                      <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: '#f43f5e', marginTop: '4px' }}>{shortPct}</div>
                      <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontSize: '8px', display: 'block', marginTop: '2px' }}>
                        {whaleCopy.psychology}
                      </span>
                    </div>
                    <div style={{ background: 'rgba(30, 41, 59, 0.15)', padding: '10px 8px', borderRadius: '8px', textAlign: 'center', border: '1px solid transparent' }}>
                      <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 800, fontSize: '9px', textTransform: 'uppercase' }}>{whaleCopy.blockIntensity}</div>
                      <div className="tnum" style={{ font: 'var(--f-body)', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>{insiderStats.count === 0 ? '—' : insiderStats.count}</div>
                      <span style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontSize: '8px', display: 'block', marginTop: '2px' }}>
                        {blockIntensityPct == null ? '—' : `${blockIntensityPct}%`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="premium-card" style={{ padding: '15px 14px', margin: 0, position: 'relative', background: 'linear-gradient(155deg, rgba(15,23,42,0.88), rgba(12,22,42,0.72) 58%, rgba(245,158,11,0.045))', border: '1px solid transparent', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.045)' }}>
              {renderPopover('flow-psych', whaleCopy.psychologyInfo, whaleCopy.psychologyInfoTitle)}
              <div className="app-card-head" style={{ marginBottom: '12px', alignItems: 'center' }}>
                <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', fontWeight: 900, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {whaleCopy.psychology}
                  {renderInfoBtn("flow-psych")}
                </span>
                <span style={{ fontSize: '8px', fontWeight: 950, padding: '3px 8px', borderRadius: '999px', color: psychologyAccent, background: `${psychologyAccent}16`, border: `1px solid ${psychologyAccent}28`, whiteSpace: 'nowrap' }}>
                  {psychologyLabel}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 86px 1fr', gap: '8px', alignItems: 'stretch' }}>
                <div style={{ padding: '11px 10px', borderRadius: '11px', background: 'rgba(15,23,42,0.34)', border: '1px solid transparent' }}>
                  <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 850 }}>{whaleCopy.conviction}</div>
                  <div className="tnum" style={{ color: psychologyAccent, fontSize: '18px', fontWeight: 950, marginTop: '5px' }}>{convictionPct == null ? '—' : `${convictionPct}%`}</div>
                  <div style={{ height: '4px', borderRadius: '999px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginTop: '7px' }}>
                    <div style={{ width: `${convictionPct ?? 0}%`, height: '100%', background: psychologyAccent, boxShadow: `0 0 10px ${psychologyAccent}99` }} />
                  </div>
                </div>
                <div style={{ display: 'grid', placeItems: 'center', textAlign: 'center', borderRadius: '999px', background: `radial-gradient(circle, ${psychologyAccent}1e, rgba(15,23,42,0.2) 64%)`, border: `1px solid ${psychologyAccent}24`, minHeight: '72px' }}>
                  <div>
                    <div className="tnum" style={{ fontSize: '17px', fontWeight: 950, color: psychologyAccent }}>{pressureScore == null ? '—' : `${pressureScore >= 0 ? '+' : ''}${pressureScore}`}</div>
                    <div style={{ fontSize: '8px', color: 'var(--text-muted)', fontWeight: 850, textTransform: 'uppercase' }}>{whaleCopy.netBias}</div>
                  </div>
                </div>
                <div style={{ padding: '11px 10px', borderRadius: '11px', background: 'rgba(15,23,42,0.34)', border: '1px solid transparent' }}>
                  <div style={{ font: 'var(--f-micro)', color: 'var(--text-muted)', fontWeight: 850 }}>{whaleCopy.blockIntensity}</div>
                  <div className="tnum" style={{ color: '#22d3ee', fontSize: '18px', fontWeight: 950, marginTop: '5px' }}>{formattedBlockCount}</div>
                  <div style={{ height: '4px', borderRadius: '999px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginTop: '7px' }}>
                    <div style={{ width: `${blockIntensityPct ?? 0}%`, height: '100%', background: '#22d3ee', boxShadow: '0 0 10px rgba(34,211,238,0.7)' }} />
                  </div>
                  <div style={{ marginTop: '5px', fontSize: '8px', color: '#91a6ca', fontWeight: 850 }}>{blockIntensityPct == null ? '—' : `${blockIntensityPct}%`}</div>
                </div>
              </div>
            </div>

            {/* VALUE WALL / PREMIUM OPTIONS TABLE */}
            <div style={{ position: 'relative', overflow: 'hidden', background: 'rgba(30, 41, 59, 0.12)', border: '1px solid transparent', borderRadius: '14px', padding: '12px' }}>
              {/* Sub-Tab Selector */}
              <div style={{ display: 'flex', background: 'rgba(0,0,0,0.2)', padding: '3px', borderRadius: '8px', marginBottom: '14px' }}>
                <button
                  onClick={() => setFlowTab('whale')}
                  style={{
                    flex: 1,
                    padding: '8px 0',
                    borderRadius: '6px',
                    border: 'none',
                    background: flowTab === 'whale' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                    color: flowTab === 'whale' ? 'var(--cyan)' : 'var(--text-muted)',
                    fontSize: '10px',
                    fontWeight: 900,
                    cursor: 'pointer',
                    textTransform: 'uppercase',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {whaleCopy.whaleTab} <span className="tnum" style={{ opacity: 0.8 }}>{whaleMeta == null ? '—' : whaleDayCount}</span>
                </button>
                <button
                  onClick={() => setFlowTab('darkpool')}
                  style={{
                    flex: 1,
                    padding: '8px 0',
                    borderRadius: '6px',
                    border: 'none',
                    background: flowTab === 'darkpool' ? 'rgba(6, 182, 212, 0.15)' : 'transparent',
                    color: flowTab === 'darkpool' ? 'var(--cyan)' : 'var(--text-muted)',
                    fontSize: '10px',
                    fontWeight: 900,
                    cursor: 'pointer',
                    textTransform: 'uppercase',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {whaleCopy.darkTab} <span className="tnum" style={{ opacity: 0.8 }}>{insiderStats.count}</span>
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '7px', marginBottom: '12px' }}>
                {flowPreviewStats.map((item) => (
                  <div key={item.label} style={{ minWidth: 0, padding: '10px 9px', borderRadius: '10px', background: `linear-gradient(155deg, ${item.color}12, rgba(15,23,42,0.3))`, border: `1px solid ${item.color}22` }}>
                    <div style={{ fontSize: '9px', color: '#91a6ca', fontWeight: 850, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                    <div className="tnum" style={{ color: item.color, fontSize: '13px', fontWeight: 950, marginTop: '5px', lineHeight: 1.2 }}>{item.value}</div>
                  </div>
                ))}
              </div>

              {/* Horizontal Scroll Deck wrapped in ValueWall.
                  Break out of this card's 12px side/bottom padding so the gate
                  spans the full card width — matches the gates on other tabs,
                  which were ~12px wider on each side. */}
              <div style={{ margin: '0 -12px -12px' }}>
              <ValueWall
                locale={locale}
                title={whaleCopy.chainTitle}
                subtitle={whaleCopy.chainSubtitle}
                teaser={{ label: whaleCopy.freePreview, value: flowTab === 'whale' && whaleMeta == null && openingPositions[0]
                  // 체결 집계가 없으면 같은 화면의 실제 신규 포지션 한 건(위 «이상 옵션 활동»과 같은 값)
                  ? `${openingPositions[0].type === 'call' ? 'C' : 'P'} $${openingPositions[0].strike} +${openingPositions[0].oiChange.toLocaleString()}`
                  : `${flowTab === 'whale' ? (whaleMeta == null ? '—' : whaleDayCount) : insiderStats.count} ${whaleCopy.prints} / ${flowTab === 'whale' ? (whaleMeta == null ? '—' : formatCompactMoney(whaleBasis === 'eod-volume' ? whaleDayTotal : largestWhalePrint ?? 0, 1)) : formatCompactMoney(insiderStats.largest, 1)}` }}
                ctaLabel={whaleCopy.unlockCta}
                previewChipLabel={whaleCopy.freePreview}
                ticker={ticker}
                unlockScope="flow_chain"
                onUnlock={() => setIsLocked(!adScopeUnlockedNow('flow_chain'))}
                onOpenChange={setChainOpen}
                lockedPreview={
                  <div 
                    className="premium-scroll no-scrollbar" 
                    style={{ 
                      display: 'flex',
                      gap: '12px',
                      overflowX: 'hidden',
                      padding: '4px 0 10px',
                      opacity: 0.12,
                      filter: 'blur(3px)',
                      pointerEvents: 'none'
                    }}
                    aria-hidden="true"
                  >
                    {flowTab === 'whale'
                      ? whaleSweeps.slice(0, 2).map((tx, idx) => renderWhaleCard(tx, idx))
                      : insiderTrades.slice(0, 2).map((tx, idx) => renderInsiderCard(tx, idx))
                    }
                  </div>
                }
              >
                <div 
                  className="premium-scroll no-scrollbar" 
                  style={{ 
                    display: 'flex',
                    gap: '12px',
                    overflowX: 'auto',
                    padding: '4px 0 10px',
                    scrollSnapType: 'x mandatory',
                    WebkitOverflowScrolling: 'touch',
                    minHeight: flowTab === 'whale' ? '170px' : '150px'
                  }}
                >
                  {flowTab === 'whale'
                    ? (whaleSweeps.length > 0 ? whaleSweeps.map((tx, idx) => renderWhaleCard(tx, idx)) : <div style={{ color: 'var(--text-muted)', fontWeight: 800, fontSize: '12px', padding: '18px 4px' }}>{whaleCopy.noData}</div>)
                    : (insiderTrades.length > 0
                        ? insiderTrades.map((tx, idx) => renderInsiderCard(tx, idx))
                        : (
                          // 실매매가 없을 때 «없다»로 끝내지 않고 무엇이 있었는지 알려준다
                          <div style={{ color: 'var(--text-muted)', fontWeight: 800, fontSize: '12px', padding: '18px 4px', lineHeight: 1.6 }}>
                            {whaleCopy.noData}
                            {insiderStats.breakdown && (
                              <div style={{ marginTop: 6, fontSize: '10px', fontWeight: 700, opacity: 0.85 }}>
                                {[
                                  insiderStats.breakdown.award ? `${locale === 'ko' ? '무상부여' : locale === 'ja' ? '無償付与' : 'Awards'} ${insiderStats.breakdown.award}` : '',
                                  insiderStats.breakdown.optionExercise ? `${locale === 'ko' ? '옵션행사' : locale === 'ja' ? 'オプション行使' : 'Exercises'} ${insiderStats.breakdown.optionExercise}` : '',
                                  insiderStats.breakdown.gift ? `${locale === 'ko' ? '증여' : locale === 'ja' ? '贈与' : 'Gifts'} ${insiderStats.breakdown.gift}` : '',
                                ].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </div>
                        ))
                  }
                </div>
              </ValueWall>
              </div>
            </div>

            {/* Max Pain Info (also blurred if locked) — PRO(구독·코드)면 체인 잠금과 같이 항상 열린다(chainOpen = ValueWall isUnlocked) */}
            <div style={{ 
              filter: isLocked && !chainOpen ? 'blur(5px)' : 'none',
              opacity: isLocked && !chainOpen ? 0.25 : 1,
              padding: '12px 14px',
              margin: 0,
              background: 'rgba(30, 41, 59, 0.15)',
              border: '1px solid transparent',
              borderRadius: '12px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              transition: 'all 0.3s ease'
            }}>
              <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t.maxPain}</span>
              <span className="tnum" style={{ fontSize: '16px', fontWeight: 900, color: 'var(--amber)' }}>
                {maxPainVal > 0 ? `$${formatLevelPrice(maxPainVal)}` : '—'}
              </span>
            </div>

        </div>
      )}{/* 4. STRIKE PROFILE TAB */}
      {activeTab === 'strike-profile' && (() => {
        const strikeCopy = locale === 'ko'
          ? {
              title: '주간 스트라이크 맵',
              weekly: '주간 만기',
              spotRegime: '현재가 레짐',
              callWall: '콜 월',
              putFloor: '풋 플로어',
              gammaFlip: '감마 플립',
              aboveFlip: '플립 위',
              belowFlip: '플립 아래',
              nearestResistance: '근접 저항',
              nearestSupport: '근접 지지',
              breakout: '돌파 조건',
              breakdown: '이탈 조건',
              compression: '압축 폭',
              currentLane: '현재가 레인',
              callSide: 'CALL 저항',
              putSide: 'PUT 지지',
              callWallNote: '콜 월 돌파 시 상단 감마 저항 재평가',
              putFloorNote: '풋 플로어 이탈 시 하단 헤지 압력 확인',
              liveMove: '장중 현재가 기준으로 레인이 재계산됩니다',
            }
          : locale === 'ja'
          ? {
              title: '週間ストライクマップ',
              weekly: '週間満期',
              spotRegime: '現在値レジーム',
              callWall: 'コールウォール',
              putFloor: 'プットフロア',
              gammaFlip: 'ガンマフリップ',
              aboveFlip: 'フリップ上',
              belowFlip: 'フリップ下',
              nearestResistance: '近接抵抗',
              nearestSupport: '近接支持',
              breakout: '突破条件',
              breakdown: '下抜け条件',
              compression: '圧縮幅',
              currentLane: '現在値レーン',
              callSide: 'CALL抵抗',
              putSide: 'PUT支持',
              callWallNote: 'コールウォール突破時は上値ガンマ抵抗を再評価',
              putFloorNote: 'プットフロア割れでは下方向ヘッジ圧力を確認',
              liveMove: '取引中は現在値を基準にレーンを再計算します',
            }
          : {
              title: 'Weekly Strike Map',
              weekly: 'Weekly Expiry',
              spotRegime: 'Spot Regime',
              callWall: 'Call Wall',
              putFloor: 'Put Floor',
              gammaFlip: 'Gamma Flip',
              aboveFlip: 'Above flip',
              belowFlip: 'Below flip',
              nearestResistance: 'Nearest resistance',
              nearestSupport: 'Nearest support',
              breakout: 'Breakout trigger',
              breakdown: 'Breakdown trigger',
              compression: 'Compression',
              currentLane: 'Current lane',
              callSide: 'CALL resistance',
              putSide: 'PUT support',
              callWallNote: 'Recheck upper gamma resistance on a Call Wall break',
              putFloorNote: 'Watch downside hedge pressure if Put Floor breaks',
              liveMove: 'During market hours, the lane recalculates around live spot',
            };
        const parseStrikePrice = (value: any) => {
          if (typeof value === 'number') return value;
          const parsed = parseFloat(String(value ?? '').replace(/[^0-9.-]/g, ''));
          return Number.isFinite(parsed) ? parsed : null;
        };
        // Group rawChain by strike price
        const strikeMap: Record<number, { strike: number; put: number; call: number; isWall: boolean; isFloor: boolean; isUnderlyer?: boolean }> = {};
        
        const chain = rawChain || [];
        // [MATCH WEB] 0-7 DTE multi-expiry filter (same as FlowRadar VOLUME mode)
        const etNowStrike = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
        const todayStrike = new Date(etNowStrike.getFullYear(), etNowStrike.getMonth(), etNowStrike.getDate());
        const maxDTEStrike = 7;
        const dteFiltered = chain.filter(opt => {
          const expiryStr = opt.details?.expiration_date;
          if (!expiryStr) return false;
          const parts = expiryStr.split('-');
          if (parts.length !== 3) return false;
          const expiryDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
          const dte = Math.ceil((expiryDate.getTime() - todayStrike.getTime()) / (1000 * 60 * 60 * 24));
          return dte >= 0 && dte <= maxDTEStrike;
        });
        const effectiveChain = dteFiltered.length > 0 ? dteFiltered : chain;

        effectiveChain.forEach(opt => {
          const strike = opt.details?.strike_price;
          if (typeof strike !== 'number') return;
          
          const type = opt.details?.contract_type?.toUpperCase(); // "CALL" or "PUT"
          const vol = opt.day?.volume || 0;
          
          if (!strikeMap[strike]) {
            strikeMap[strike] = { strike, put: 0, call: 0, isWall: false, isFloor: false };
          }
          
          if (type === 'CALL') {
            strikeMap[strike].call += vol;
          } else if (type === 'PUT') {
            strikeMap[strike].put += vol;
          }
        });

        // Unique strikes sorted ascending
        const strikes = Object.keys(strikeMap).map(Number).sort((a, b) => a - b);
        
        // If empty or too few strikes, generate synthetic fallback strikes surrounding displayPrice
        if (strikes.length === 0) {
          const base = Math.round(displayPrice);
          const interval = displayPrice > 400 ? 10 : displayPrice > 100 ? 5 : 2.5;
          for (let i = -6; i <= 5; i++) {
            const strike = base + i * interval;
            strikes.push(strike);
            const dist = Math.abs(i);
            // Dummy distribution centered around current price
            strikeMap[strike] = {
              strike,
              put: Math.max(100, Math.round((12000 - dist * 1500) * (dist % 2 === 0 ? 0.8 : 1.2))),
              call: Math.max(100, Math.round((12000 - dist * 1500) * (dist % 2 === 0 ? 1.2 : 0.8))),
              isWall: false,
              isFloor: false
            };
          }
          strikes.sort((a, b) => a - b);
        }

        // Find closest strike index to displayPrice
        let closestIdx = 0;
        let minDiff = Infinity;
        strikes.forEach((stk, idx) => {
          const diff = Math.abs(stk - displayPrice);
          if (diff < minDiff) {
            minDiff = diff;
            closestIdx = idx;
          }
        });

        // Select a window of 12 strikes around the closest strike
        const startIdx = Math.max(0, closestIdx - 5);
        const endIdx = Math.min(strikes.length - 1, closestIdx + 6);
        const selectedStrikes = strikes.slice(startIdx, endIdx + 1);
        
        // Sort descending (highest strike at the top)
        selectedStrikes.sort((a, b) => b - a);

        // Calculate max call and put volume in the selected window for auto-scaling
        let maxVal = Math.max(100, ...selectedStrikes.map(stk => Math.max(strikeMap[stk].call || 0, strikeMap[stk].put || 0)));

        // Find dynamic call wall and put floor in the selected window
        let maxCallVol = 0;
        let maxPutVol = 0;
        let wallStrike = -1;
        let floorStrike = -1;

        selectedStrikes.forEach(stk => {
          const cVol = strikeMap[stk].call || 0;
          const pVol = strikeMap[stk].put || 0;
          if (cVol > maxCallVol) {
            maxCallVol = cVol;
            wallStrike = stk;
          }
          if (pVol > maxPutVol) {
            maxPutVol = pVol;
            floorStrike = stk;
          }
        });

        const flowCallWall = parseStrikePrice(callWallVal);
        const flowPutFloor = parseStrikePrice(putFloorVal);
        const flowGammaFlip = parseStrikePrice(liveGammaFlip);
        [flowCallWall, flowPutFloor, flowGammaFlip].forEach((level) => {
          if (level != null && !selectedStrikes.includes(level)) {
            selectedStrikes.push(level);
            if (!strikeMap[level]) strikeMap[level] = { strike: level, put: 0, call: 0, isWall: false, isFloor: false };
          }
        });
        selectedStrikes.sort((a, b) => b - a);
        maxVal = Math.max(100, ...selectedStrikes.map(stk => Math.max(strikeMap[stk].call || 0, strikeMap[stk].put || 0)));
        // ★ [2026-09-25] 콜월·풋플로어 표시는 위 callWallVal·putFloorVal(= API 구조 한 벌)을 따른다.
        // ★ [2026-09-29] API 가 비면 «--» 다 — 이 창 안의 거래량 최대 행사가를 CALL WALL·PUT FLOOR 로 부르지 않는다
        //   (막대 길이로 거래량 분포는 그대로 보인다). -1 = 없음.
        wallStrike = flowCallWall != null && flowCallWall > 0 ? flowCallWall : -1;
        floorStrike = flowPutFloor != null && flowPutFloor > 0 ? flowPutFloor : -1;

        const closestStrike = selectedStrikes.reduce((prev, curr) => 
          Math.abs(curr - displayPrice) < Math.abs(prev - displayPrice) ? curr : prev
        , selectedStrikes[0]);

        const expirations = Array.from(new Set(effectiveChain.map(opt => opt.details?.expiration_date).filter(Boolean))).sort() as string[];
        const chartExpiry = expirations[0] || '';
        const weeklyExpiryLabel = chartExpiry ? `${chartExpiry.slice(5)} ${strikeCopy.weekly}` : strikeCopy.weekly;
        const nearestResistance = selectedStrikes.filter(stk => stk > displayPrice).sort((a, b) => a - b)[0] ?? wallStrike;
        const nearestSupport = selectedStrikes.filter(stk => stk < displayPrice).sort((a, b) => b - a)[0] ?? floorStrike;
        const wallDistancePct = wallStrike > 0 ? ((wallStrike - displayPrice) / displayPrice) * 100 : 0;
        const floorDistancePct = floorStrike > 0 ? ((displayPrice - floorStrike) / displayPrice) * 100 : 0;
        const compressionPct = wallStrike > 0 && floorStrike > 0 ? ((wallStrike - floorStrike) / displayPrice) * 100 : 0;
        // [2026-10-04] 플립이 없으면 늘 «플립 위»(true)였다 — 판정 유형을 따른다(모르면 위 칸과 같은 «범위 밖»/—)
        const strikeGexKind = gammaRegimeOf(flowGamma.netGex);
        const isAboveGamma = flowGammaFlip != null && displayPrice >= flowGammaFlip;
        const laneLabel = wallStrike > 0 && floorStrike > 0 && displayPrice > floorStrike && displayPrice < wallStrike
          ? `${strikeCopy.putFloor} $${floorStrike} - ${strikeCopy.callWall} $${wallStrike}`
          : wallStrike > 0 && displayPrice >= wallStrike
          ? `${strikeCopy.callWall} $${wallStrike} ${strikeCopy.breakout}`
          : floorStrike > 0 && displayPrice <= floorStrike
          ? `${strikeCopy.putFloor} $${floorStrike} ${strikeCopy.breakdown}`
          : `${strikeCopy.putFloor} ${floorStrike > 0 ? `$${floorStrike}` : '--'} · ${strikeCopy.callWall} ${wallStrike > 0 ? `$${wallStrike}` : '--'}`;
        const formatDistance = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
        const rangeSpan = Math.max(0.01, wallStrike - floorStrike);
        const clampPct = (value: number) => Math.max(0, Math.min(100, value));
        const hasLane = wallStrike > 0 && floorStrike > 0 && wallStrike > floorStrike;
        const spotRangePct = hasLane ? clampPct(((displayPrice - floorStrike) / rangeSpan) * 100) : 50;
        const gammaRangePct = flowGammaFlip != null && hasLane ? clampPct(((flowGammaFlip - floorStrike) / rangeSpan) * 100) : null;

        // Format nearest expiry date
        const expiryLabel = nearestExpiry 
          ? nearestExpiry.split('-').slice(1).join('/') + ' ' + (locale === 'ko' ? '만기' : locale === 'ja' ? '満期' : 'Expiry')
          : (locale === 'ko' ? '실시간 만기' : locale === 'ja' ? 'リアルタイム満期' : 'Live Expiry');

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '0 16px var(--s4)' }} className="animate-in fade-in duration-200">
            <div className="premium-card" style={{ padding: '16px 16px', margin: 0, borderTop: 'none', borderTopLeftRadius: '0px', borderTopRightRadius: '0px', background: 'linear-gradient(155deg, rgba(15,23,42,0.92), rgba(8,20,38,0.78) 58%, rgba(6,182,212,0.045))', border: '1px solid rgba(6,182,212,0.14)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05), 0 18px 38px -32px rgba(6,182,212,0.5)' }}>
              <div className="app-card-head" style={{ display: 'none', marginBottom: '14px', alignItems: 'center' }}>
                <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', fontWeight: 800, fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {locale === 'ko' ? '장중 행사가 프로파일' : locale === 'ja' ? 'イントラデイ行使価格プロファイル' : 'INTRADAY STRIKE PROFILE'}
                </span>
                <span style={{ fontSize: '9px', fontWeight: 900, background: 'rgba(255,255,255,0.03)', border: '1px solid transparent', color: 'var(--text-muted)', padding: '2px 8px', borderRadius: '12px', letterSpacing: '0.04em' }}>
                  {expiryLabel}
                </span>
              </div>

              <div className="app-card-head" style={{ marginBottom: '14px', alignItems: 'center' }}>
                <span className="app-card-title" style={{ display: 'inline-flex', alignItems: 'center', color: '#9fb5d9', fontWeight: 900, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {strikeCopy.title}
                </span>
                <span style={{ fontSize: '9px', fontWeight: 950, background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.18)', color: 'var(--cyan)', padding: '3px 8px', borderRadius: '12px', letterSpacing: '0.04em' }}>
                  {weeklyExpiryLabel}
                </span>
              </div>

              <div style={{ padding: '12px', borderRadius: '13px', background: 'linear-gradient(135deg, rgba(6,182,212,0.08), rgba(15,23,42,0.38))', border: '1px solid rgba(6,182,212,0.16)', marginBottom: '13px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '11px' }}>
                  <div>
                    <div style={{ fontSize: '9px', color: '#91a6ca', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{strikeCopy.spotRegime}</div>
                    <div className="tnum" style={{ marginTop: '3px', fontSize: '24px', lineHeight: 1, fontWeight: 950, color: '#ffffff' }}>${displayPrice.toFixed(2)}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '9px', color: '#91a6ca', fontWeight: 900, textTransform: 'uppercase' }}>{strikeCopy.gammaFlip}</div>
                    <div style={{ marginTop: '4px', fontSize: '11px', fontWeight: 950, color: strikeGexKind === 'long' ? '#10f2b0' : strikeGexKind === 'short' ? '#fb7185' : '#94a3b8' }}>{flowGammaFlip != null ? (isAboveGamma ? strikeCopy.aboveFlip : strikeCopy.belowFlip) : noFlipRegimeText(strikeGexKind, liveGammaFlipType, locale, gammaPlaceholder(gammaCellState, locale, '—'), 'position')}</div>
                    <div className="tnum" style={{ marginTop: '2px', fontSize: '11px', color: '#cbd5e1', fontWeight: 850 }}>{flowGammaFlip != null ? `$${formatLevelPrice(flowGammaFlip)}` : gammaPlaceholder(gammaCellState, locale, '--')}</div>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '7px' }}>
                  {[
                    { label: strikeCopy.putFloor, value: floorStrike > 0 ? `$${floorStrike}` : '--', sub: floorStrike > 0 ? `-${floorDistancePct.toFixed(1)}%` : '--', color: '#fb7185' },
                    { label: strikeCopy.compression, value: compressionPct > 0 ? `${compressionPct.toFixed(1)}%` : '--', sub: strikeCopy.currentLane, color: '#f59e0b' },
                    { label: strikeCopy.callWall, value: wallStrike > 0 ? `$${wallStrike}` : '--', sub: wallStrike > 0 ? formatDistance(wallDistancePct) : '--', color: '#10f2b0' },
                  ].map((item) => (
                    <div key={item.label} style={{ minWidth: 0, padding: '9px 8px', borderRadius: '10px', background: `${item.color}0e`, border: `1px solid ${item.color}24` }}>
                      <div style={{ fontSize: '8px', color: '#91a6ca', fontWeight: 850, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                      <div className="tnum" style={{ marginTop: '4px', fontSize: '14px', fontWeight: 950, color: item.color, whiteSpace: 'nowrap' }}>{item.value}</div>
                      <div style={{ marginTop: '3px', fontSize: '8px', color: '#c6d3ea', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.sub}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: '13px', padding: '12px 8px 8px', borderRadius: '11px', background: 'rgba(2,8,23,0.22)', border: '1px solid transparent' }}>
                  <div style={{ position: 'relative', height: '26px' }}>
                    <div style={{ position: 'absolute', left: 0, right: 0, top: '11px', height: '6px', borderRadius: '999px', background: 'linear-gradient(90deg, rgba(251,113,133,0.62), rgba(245,158,11,0.5), rgba(16,242,176,0.66))', boxShadow: '0 0 16px rgba(6,182,212,0.12)' }} />
                    {gammaRangePct != null && (
                      <div style={{ position: 'absolute', left: `${gammaRangePct}%`, top: '3px', transform: 'translateX(-50%)', width: '2px', height: '22px', borderRadius: '2px', background: '#f59e0b', boxShadow: '0 0 9px rgba(245,158,11,0.7)' }} />
                    )}
                    <div style={{ position: 'absolute', left: `${spotRangePct}%`, top: '14px', transform: 'translate(-50%, -50%)', display: 'grid', placeItems: 'center', zIndex: 4 }}>
                      <div style={{ width: '18px', height: '18px', borderRadius: '50%', background: '#22d3ee', border: '2px solid rgba(7,18,32,0.95)', boxShadow: '0 0 16px rgba(34,211,238,0.85)' }} />
                      <div className="tnum" style={{ position: 'absolute', top: '18px', left: '50%', transform: 'translateX(-50%)', fontSize: '8px', fontWeight: 950, color: '#aeefff', whiteSpace: 'nowrap' }}>${displayPrice.toFixed(1)}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '6px', fontSize: '8px', fontWeight: 900, color: '#91a6ca' }}>
                    <span style={{ color: '#fb7185' }}>{floorStrike > 0 ? `$${floorStrike}` : '--'}</span>
                    <span style={{ color: '#f59e0b' }}>{flowGammaFlip != null ? `$${formatLevelPrice(flowGammaFlip)}` : strikeCopy.gammaFlip}</span>
                    <span style={{ color: '#10f2b0' }}>{wallStrike > 0 ? `$${wallStrike}` : '--'}</span>
                  </div>
                </div>
                <div style={{ marginTop: '10px', padding: '8px 9px', borderRadius: '9px', background: 'rgba(2,8,23,0.28)', border: '1px solid transparent', color: '#c7d7f4', fontSize: '10px', lineHeight: 1.45, fontWeight: 800 }}>
                  {laneLabel}
                </div>
              </div>

              {/* Label header */}
              <div style={{ display: 'none', justifyContent: 'space-between', font: 'var(--f-micro)', color: 'var(--text-muted)', paddingBottom: '8px', borderBottom: '1px solid rgba(255,255,255,0.05)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                <span style={{ color: '#ef4444' }}>{locale === 'ko' ? 'PUT 지지' : 'PUT SUPPORT'}</span>
                <span style={{ width: '60px', textAlign: 'center' }}>STRIKE</span>
                <span style={{ color: '#10b981' }}>{locale === 'ko' ? 'CALL 저항' : 'CALL RESIST'}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted)', paddingBottom: '9px', borderBottom: '1px solid rgba(255,255,255,0.07)', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <span style={{ color: '#fb7185', fontSize: '10px' }}>{strikeCopy.putSide}</span>
                <span style={{ width: '66px', textAlign: 'center', fontSize: '10px', color: '#dbeafe' }}>STRIKE</span>
                <span style={{ color: '#10f2b0', fontSize: '10px' }}>{strikeCopy.callSide}</span>
              </div>

              {/* Bar List */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', marginTop: '14px', position: 'relative' }}>
                
                {/* Dynamic Underlyer Line */}
                {(() => {
                  if (selectedStrikes.length < 2) return null;
                  
                  let yPos = -999;
                  const rowHeight = 27;
                  const rowGap = 9;
                  const rowPitch = rowHeight + rowGap;
                  const rowCenter = rowHeight / 2;
                  const topStrike = selectedStrikes[0];
                  const bottomStrike = selectedStrikes[selectedStrikes.length - 1];
                  
                  if (displayPrice >= topStrike) {
                    yPos = rowCenter;
                  } else if (displayPrice <= bottomStrike) {
                    yPos = (selectedStrikes.length - 1) * rowPitch + rowCenter;
                  } else {
                    for (let i = 0; i < selectedStrikes.length - 1; i++) {
                      const upper = selectedStrikes[i];
                      const lower = selectedStrikes[i + 1];
                      if (displayPrice <= upper && displayPrice > lower) {
                        const ratio = (upper - displayPrice) / (upper - lower);
                        yPos = i * rowPitch + rowCenter + ratio * rowPitch;
                        break;
                      }
                    }
                  }
                  
                  if (yPos === -999) return null;
                  
                  return (
                    <div style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      top: `${yPos}px`,
                      display: 'flex',
                      alignItems: 'center',
                      transform: 'translateY(-50%)',
                      zIndex: 5,
                      pointerEvents: 'none'
                    }}>
                      <div style={{
                        flex: 1,
                        borderTop: '1.5px dashed var(--cyan)',
                        opacity: 0.85,
                        boxShadow: '0 0 6px rgba(6, 182, 212, 0.4)'
                      }} />
                      <div style={{
                        background: 'linear-gradient(135deg, rgba(34,211,238,0.98), rgba(14,165,233,0.95))',
                        color: '#04111f',
                        font: '950 10px var(--f-mono)',
                        padding: '4px 9px',
                        borderRadius: '12px',
                        boxShadow: '0 0 10px rgba(6, 182, 212, 0.5)',
                        marginLeft: '8px',
                        marginRight: '8px',
                        border: '1px solid var(--cyan)',
                        whiteSpace: 'nowrap',
                        letterSpacing: '0.02em'
                      }}>
                        ${displayPrice.toFixed(2)}
                      </div>
                      <div style={{
                        flex: 1,
                        borderTop: '1.5px dashed var(--cyan)',
                        opacity: 0.85,
                        boxShadow: '0 0 6px rgba(6, 182, 212, 0.4)'
                      }} />
                    </div>
                  );
                })()}

                {/* Rows */}
                {selectedStrikes.map((strike, idx) => {
                  const data = strikeMap[strike];
                  const putPct = Math.min(90, Math.max(2, (data.put / maxVal) * 100));
                  const callPct = Math.min(90, Math.max(2, (data.call / maxVal) * 100));
                  const isClosest = strike === closestStrike;
                  const isWall = strike === wallStrike;
                  const isFloor = strike === floorStrike;
                  const isGamma = flowGammaFlip != null && Math.abs(strike - flowGammaFlip) < 0.01;

                  return (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', height: '27px', position: 'relative', borderRadius: '9px', background: isClosest ? 'rgba(6,182,212,0.045)' : isWall ? 'rgba(16,185,129,0.035)' : isFloor ? 'rgba(239,68,68,0.035)' : 'transparent' }}>
                      {/* Put bar (grows left) */}
                      <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end', paddingRight: '12px' }}>
                        <div style={{
                          width: `${putPct}%`,
                          height: isFloor ? '10px' : '8px',
                          background: isFloor 
                            ? 'linear-gradient(270deg, rgba(239, 68, 68, 0.22) 0%, #fb7185 100%)'
                            : 'linear-gradient(270deg, rgba(239, 68, 68, 0.06) 0%, rgba(239, 68, 68, 0.65) 100%)',
                          borderRadius: '999px',
                          boxShadow: isFloor ? '0 0 12px rgba(239, 68, 68, 0.55)' : 'none',
                          transition: 'width 0.4s ease'
                        }} />
                      </div>

                      {/* Strike Label */}
                      <div className="tnum" style={{
                        width: '66px',
                        textAlign: 'center',
                        fontSize: isClosest ? '12px' : '11px',
                        fontWeight: 950,
                        color: isClosest ? '#22d3ee' : isGamma ? '#f59e0b' : '#ffffff',
                        background: isClosest ? 'rgba(6, 182, 212, 0.14)' : isGamma ? 'rgba(245,158,11,0.10)' : 'rgba(15,23,42,0.18)',
                        border: isClosest ? '1px solid rgba(6, 182, 212, 0.34)' : isGamma ? '1px solid rgba(245,158,11,0.22)' : '1px solid rgba(255,255,255,0.035)',
                        borderRadius: '8px',
                        padding: isClosest ? '2px 0' : 0,
                        zIndex: 2,
                        textShadow: isClosest ? '0 0 8px rgba(6, 182, 212, 0.3)' : 'none'
                      }}>
                        ${strike}
                      </div>

                      {/* Call bar (grows right) */}
                      <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-start', paddingLeft: '12px' }}>
                        <div style={{
                          width: `${callPct}%`,
                          height: isWall ? '10px' : '8px',
                          background: isWall 
                            ? 'linear-gradient(90deg, rgba(16, 185, 129, 0.22) 0%, #10f2b0 100%)'
                            : 'linear-gradient(90deg, rgba(16, 185, 129, 0.06) 0%, rgba(16, 185, 129, 0.65) 100%)',
                          borderRadius: '999px',
                          boxShadow: isWall ? '0 0 12px rgba(16, 185, 129, 0.55)' : 'none',
                          transition: 'width 0.4s ease'
                        }} />
                      </div>

                      {/* Floating Barrier Badges */}
                      {isWall && (
                        <span style={{
                          position: 'absolute',
                          right: '2px',
                          fontSize: '9px',
                          fontFamily: 'var(--f-mono)',
                          fontWeight: 950,
                          background: 'rgba(16, 185, 129, 0.16)',
                          color: '#10f2b0',
                          padding: '3px 7px',
                          borderRadius: '999px',
                          border: '1px solid rgba(16, 185, 129, 0.3)',
                          letterSpacing: '0.04em'
                        }}>
                          CALL WALL
                        </span>
                      )}
                      {isFloor && (
                        <span style={{
                          position: 'absolute',
                          left: '2px',
                          fontSize: '9px',
                          fontFamily: 'var(--f-mono)',
                          fontWeight: 950,
                          background: 'rgba(239, 68, 68, 0.16)',
                          color: '#fb7185',
                          padding: '3px 7px',
                          borderRadius: '999px',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          letterSpacing: '0.04em'
                        }}>
                          PUT FLOOR
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="premium-card" style={{ padding: '14px', margin: 0, background: 'linear-gradient(150deg, rgba(15,23,42,0.86), rgba(8,18,34,0.72))', border: '1px solid transparent' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                {[
                  { label: strikeCopy.nearestSupport, value: nearestSupport > 0 ? `$${nearestSupport}` : '--', sub: strikeCopy.putFloorNote, color: '#fb7185' },
                  { label: strikeCopy.nearestResistance, value: nearestResistance > 0 ? `$${nearestResistance}` : '--', sub: strikeCopy.callWallNote, color: '#10f2b0' },
                  { label: strikeCopy.breakdown, value: floorStrike > 0 ? `$${floorStrike}` : '--', sub: strikeCopy.putFloor, color: '#f43f5e' },
                  { label: strikeCopy.breakout, value: wallStrike > 0 ? `$${wallStrike}` : '--', sub: strikeCopy.callWall, color: '#22d3ee' },
                ].map((item) => (
                  <div key={item.label} style={{ minWidth: 0, padding: '11px 10px', borderRadius: '11px', background: `${item.color}0d`, border: `1px solid ${item.color}20` }}>
                    <div style={{ fontSize: '9px', color: '#91a6ca', fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</div>
                    <div className="tnum" style={{ marginTop: '4px', color: item.color, fontSize: '17px', fontWeight: 950 }}>{item.value}</div>
                    <div style={{ marginTop: '5px', fontSize: '8.5px', color: '#c1ccea', lineHeight: 1.35, fontWeight: 760, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{item.sub}</div>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: '10px', padding: '9px 10px', borderRadius: '10px', background: 'rgba(6,182,212,0.07)', border: '1px solid rgba(6,182,212,0.14)', color: '#aeefff', fontSize: '10px', fontWeight: 850 }}>
                {strikeCopy.liveMove}
              </div>
            </div>
          </div>
        );
      })()}</SwipeableTabs>
      </>)}

      {/* AD BANNER */}
      <AdBanner />
      <MobileAppFooter />
    </div>
  );
}
