// One «News ≠ Money» verdict per story, shared by ko/en/ja.
// Each language's AI call returns its own divergence/moneyMood for the same story and the same numbers, and they disagreed:
// a language could lose the whole divergence section while its own sentences said the two point opposite ways.
//   · Money direction is arithmetic on the same numbers → decided here, not by the model (as leanOf already does for prose).
//   · Divergence needs the news tone, which only the AI reads. The three calls already happen, so their answers are pooled:
//     a story one language flagged is flagged in all of them — the rule the scoreboard already used (first flag per ticker).
//   · No clear money direction (signals point both ways) = nothing for the news to contradict, as the prompt states.
//   · Regenerating the prose (every price tick changes the input) used to flip the answer for the same story within the hour:
//     each language's first answer stands until the story or the money direction changes.
// No AI call, no new store: the siblings' cached feeds are the source.
import { leanOf, volumePutCall, type MoneyData } from './shared';

export type MoneyMood = 'bullish' | 'cautious' | 'neutral';

export function moneyMoodOf(m: Partial<MoneyData> | null | undefined): MoneyMood {
  // standing put/call of exactly 0 = calls only (same reading as factSentence)
  const leans = [m?.oiPcr === 0 ? 'call-heavy' : leanOf(m?.oiPcr), leanOf(volumePutCall(m?.volumePcr))];
  const up = leans.includes('call-heavy') || m?.newOiSide === 'call';
  const down = leans.includes('put-heavy') || m?.newOiSide === 'put';
  return up === down ? 'neutral' : up ? 'bullish' : 'cautious';
}

type Card = {
  ticker: string; url?: string | null; publishedAt?: string | null; hasMoneyData?: boolean;
  money?: Partial<MoneyData> | null; moneyMood?: string; divergence?: boolean;
};
const storyKey = (c: Card) => `${c.ticker}|${c.publishedAt ?? ''}|${c.url ?? ''}`;

/** This language's earlier answer for the same story and the same money direction, else the new one. */
export function firstVerdict(card: Card, previous: Card[] | null | undefined): boolean {
  const before = Array.isArray(previous) ? previous.find((c) => c && storyKey(c) === storyKey(card)) : undefined;
  return typeof before?.divergence === 'boolean' && moneyMoodOf(before.money) === moneyMoodOf(card.money)
    ? before.divergence : card.divergence === true;
}

/** Sets moneyMood and divergence in place. `siblings` = the other languages' cards as their own AI call judged them. */
export function shareVerdicts(cards: Card[], siblings: (Card[] | null | undefined)[]): void {
  const flagged = new Set([cards, ...siblings].flatMap((list) => (Array.isArray(list) ? list : []))
    .filter((c) => c?.divergence === true).map(storyKey));
  for (const c of cards) {
    if (!c?.hasMoneyData) continue;
    c.moneyMood = moneyMoodOf(c.money);
    c.divergence = c.moneyMood !== 'neutral' && flagged.has(storyKey(c));
  }
}

export function pulseOf(cards: Card[]) {
  const count = (mood: MoneyMood) => cards.filter((c) => c.moneyMood === mood).length;
  return {
    bullish: count('bullish'), cautious: count('cautious'), neutral: count('neutral'),
    divergences: cards.filter((c) => c.divergence).length,
  };
}
