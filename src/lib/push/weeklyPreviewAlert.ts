import type { Redis } from '@upstash/redis';
import { alertsEnabled, snsOpsAlert } from '@/lib/ai/creditAlert';
import type { PushLocale } from './aiLine';

type Counts = { locale: PushLocale | '전체'; targets: number; eligible: number };

export function weeklySkipSummary(rows: Counts[], insufficientStocks: boolean) {
  const total: Counts = {
    locale: '전체',
    targets: rows.reduce((sum, r) => sum + r.targets, 0),
    eligible: rows.reduce((sum, r) => sum + r.eligible, 0),
  };
  return [total, ...rows].map(({ locale, targets, eligible }) => {
    // 7일 제한으로 빠진 기기는 종목 부족에 다시 세지 않는다.
    const reasons = {
      'earn-7d': targets - eligible,
      'insufficient-stocks': insufficientStocks ? eligible : 0,
    };
    return { locale, targets, skipped: reasons['earn-7d'] + reasons['insufficient-stocks'], reasons };
  });
}

export async function alertWeeklySkips(redis: Redis, week: string, summary: ReturnType<typeof weeklySkipSummary>) {
  if (!summary.some(r => r.skipped * 2 > r.targets)) return 'ok';
  if (!alertsEnabled()) return 'disabled';

  const lines = summary.map(({ locale, targets, skipped, reasons }) => {
    const top = Object.entries(reasons).filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${reason} ${n}`);
    return `${locale} 대상 ${targets} · 건너뜀 ${skipped} · 사유 ${top.join(', ') || '없음'}`;
  });
  const subject = `[SIGNUM] 주간 미리보기 사전 점검 · ${week} 주 건너뜀 50% 초과`;
  const key = `push:alert:weekly-skip:${week}`;
  // 동시 점검도 한 건만 예약하고, 발송 실패 시 같은 주 재점검을 허용한다.
  if (await redis.set(key, '1', { nx: true, ex: 14 * 86400 }) !== 'OK') return 'duplicate';
  if (await snsOpsAlert(subject, [subject, ...lines].join('\n')).catch(() => false)) return 'sent';
  await redis.del(key);
  return 'failed';
}
