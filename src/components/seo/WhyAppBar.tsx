import EarningsAppBar from '@/components/seo/EarningsAppBar';
import { EP_COPY } from '@/lib/seo/earningsPage';

/** 스토어 첫 이미지와 같은 뜻(375폭 한 줄에 들어가는 길이) — 띠를 누른 사람이 스토어에서 같은 약속을 본다 */
export const WHY_BAR_LINE = { en: 'Why your stock moved', ko: '내 종목, 오늘 왜 움직였나?', ja: '保有株が動いた理由' } as const;

/** 다우의 개 화면 — 스몰 도그가 5종목이고 앱의 무료 내 종목도 5개(FREE_LIMIT)다. «왜 움직였나» 문구로는 폰 방문 60번에 누름 0(12/27~1/1) */
export const DOGS_BAR_LINE = { en: 'Follow the 5 Small Dogs', ko: '스몰 도그 5종목 담아 두기', ja: 'スモール・ドッグ5銘柄を登録' } as const;
export const DOGS_BAR_SUB = { en: 'Up to 5 stocks are free in the app', ko: '앱에서 내 종목 5개까지 무료', ja: 'アプリのマイ銘柄は5銘柄まで無料' } as const;

/** 자료 화면(다우의 개·분할) 폰 전용 하단 «앱 받기» 띠 — 실적 화면 띠와 같은 부품·닫기 규칙 */
export function WhyAppBar({ l, from, line = WHY_BAR_LINE, sub }: { l: 'en' | 'ko' | 'ja'; from: string; line?: Record<'en' | 'ko' | 'ja', string>; sub?: Record<'en' | 'ko' | 'ja', string> }) {
  const c = EP_COPY[l];
  return <EarningsAppBar href={`/app?from=${from}_sticky&l=${l}`} line={line[l]} sub={sub?.[l] ?? c.stickySub} button={c.stickyBtn} closeLabel={c.stickyClose} />;
}
