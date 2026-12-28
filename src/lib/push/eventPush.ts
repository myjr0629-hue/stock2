// 날짜가 정해진 시장 소식을 그날 한 번만 보내는 알림. 새 소식은 EVENTS 에 한 줄 더한다.
import { devKey } from '@/lib/signals/plan';
import type { Loc } from '@/lib/signals/types';

export const EVENT_SWITCH = 'event-push:on';
/** day = 미국 동부 날짜. 이 날이 아니면 보내지 않는다. t = 누르면 여는 종목 */
export type EventPush = { id: string; day: string; t: string; copy: Record<Loc, { title: string; body: string }> };
export const EVENTS: EventPush[] = [{
  id: 'antlock0105', day: '2027-01-05', t: 'ANT',
  copy: {
    ko: { title: '오늘 앤트로픽 락업 해제, 최대 3억 300만 주', body: '상장 전 주주 일부가 오늘부터 팔 수 있습니다. 개장 전 ANT 가격과 뉴스를 확인하세요.' },
    en: { title: 'Anthropic lockup: up to 303M shares today', body: 'Some pre-IPO holders can sell from today. Check the ANT price and news before the open.' },
    ja: { title: '本日アンソロピックのロックアップ解除', body: '最大3億300万株が売却可能になります。取引開始前にANTの株価とニュースを確認できます。' },
  },
}];
export const eventOn = (day: string) => EVENTS.find(e => e.day === day) ?? null;
export const eventMark = (id: string) => (token: string) => `push:sent:event:${id}:${devKey(token)}`;
