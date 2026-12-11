'use client';

import { useEffect, type ReactNode } from 'react';

// 같은 영수증이 좁은 화면에서는 카드, 넓은 화면에서는 표로 렌더된다.
// 기존 카드 제목 앵커가 가리키는 발표를 현재 보이는 레이아웃에서 찾는다.
export default function EarningsReceiptTemplate({ children }: { children: ReactNode }) {
  useEffect(() => {
    const event = /^#receipt-([A-Z0-9.-]+)-(\d{4}-\d{2}-\d{2})$/.exec(location.hash);
    if (!event) return;
    const scrollToReceipt = () => {
      const heading = document.getElementById(event[0].slice(1));
      if (!heading) return !!document.querySelector('main.er');
      if (heading.getClientRects().length) {
        heading.scrollIntoView({ block: 'start' });
        return true;
      }
      for (const row of document.querySelectorAll<HTMLTableRowElement>('.er-scroll tbody tr')) {
        const cell = row.cells[0];
        if (cell?.querySelector('strong a')?.textContent === event[1] && cell.querySelector('span')?.textContent === event[2]) {
          row.scrollIntoView({ block: 'start' });
          return true;
        }
      }
      return false;
    };
    if (scrollToReceipt()) return;
    const observer = new MutationObserver(() => { if (scrollToReceipt()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [children]);
  return children;
}
