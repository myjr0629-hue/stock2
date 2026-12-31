import EarningsAppBar from '@/components/seo/EarningsAppBar';
import { EP_COPY } from '@/lib/seo/earningsPage';

/** 스토어 첫 이미지와 같은 뜻(375폭 한 줄에 들어가는 길이) — 띠를 누른 사람이 스토어에서 같은 약속을 본다 */
export const WHY_BAR_LINE = { en: 'Why your stock moved', ko: '내 종목, 오늘 왜 움직였나?', ja: '保有株が動いた理由' } as const;

/** 다우의 개(배당 순위) 화면 — 같은 약속을 배당주를 찾아온 사람의 말로 */
export const DOGS_BAR_LINE = { en: 'Why your Dogs moved', ko: '배당주, 오늘 왜 움직였나?', ja: '配当株が動いた理由' } as const;

/** 자료 화면(다우의 개·분할) 폰 전용 하단 «앱 받기» 띠 — 실적 화면 띠와 같은 부품·닫기 규칙 */
export function WhyAppBar({ l, from, line = WHY_BAR_LINE }: { l: 'en' | 'ko' | 'ja'; from: string; line?: Record<'en' | 'ko' | 'ja', string> }) {
  const c = EP_COPY[l];
  return <EarningsAppBar href={`/app?from=${from}_sticky&l=${l}`} line={line[l]} sub={c.stickySub} button={c.stickyBtn} closeLabel={c.stickyClose} />;
}
