import { readAmount } from '@/lib/seo/averagePrice';

// One request per selection. Blur and Enter may follow the datalist input event.
export function createQuoteLookup() {
  let selected = '';
  let active: AbortController | undefined;
  function clear() {
    active?.abort();
    selected = '';
  }
  async function load(symbol: string, apply: (price: number, fetched: Date) => void) {
    if (symbol === selected) return;
    clear();
    selected = symbol;
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(`/api/live/quotes?symbols=${encodeURIComponent(symbol)}`, {
        signal: controller.signal, cache: 'no-store', credentials: 'omit',
      });
      if (!response.ok) return;
      const { data, timestamp } = await response.json();
      const row = data?.[symbol];
      if (controller.signal.aborted || row?.error || typeof row?.price !== 'number' || !readAmount(row.price)) return;
      const fetched = new Date(timestamp);
      if (typeof timestamp === 'number' && Number.isFinite(fetched.getTime())) apply(row.price, fetched);
    } catch {
      // Leave manual entry available without a retry.
    } finally {
      clearTimeout(timer);
    }
  }
  return { clear, load };
}
