import { cardItems } from './cardPick';
import type { PicksView, PickView } from './view';

export const FREE_PICK_COUNT = 2;
export function canReadWhy(index: number, isPro: boolean, id: string, legacyIds: readonly string[] | undefined) {
    return isPro || index < FREE_PICK_COUNT || !legacyIds || legacyIds.includes(id);
}

export function appPickList(view: PicksView, watchlist: readonly string[], now: number): PicksView {
    const items = view.items.filter(p => p.expiresAt == null || now < p.expiresAt);
    if (!view.legacyIds) return { ...view, items, hasFinra: items.some(p => p.kind === 'darkpool') };
    const matches = (p: PickView) => ['mover', 'darkpool', 'whale'].includes(p.kind) && watchlist.includes(p.ticker);
    const personal = items.find(matches) ?? view.alternates?.find(matches);
    const preview = cardItems(items, FREE_PICK_COUNT, view.sel === 'broad1');
    const chosen = new Set(preview);
    // Preserve each available category when a watchlist observation replaces the fifth row.
    for (const pick of [items.find(p => p.kind === 'earnings'), items.find(p => p.kind === 'econ'),
        personal, items.find(p => ['mover', 'darkpool', 'whale'].includes(p.kind)), ...items]) {
        if (pick && chosen.size < 5) chosen.add(pick);
    }
    for (const extra of view.alternates ?? []) {
        if (chosen.size >= 5) break;
        chosen.add(extra);
    }
    const rows = [...chosen].map(p => matches(p) ? { ...p, watched: true } : p);
    return { ...view, items: rows, hasFinra: rows.some(p => p.kind === 'darkpool') };
}
