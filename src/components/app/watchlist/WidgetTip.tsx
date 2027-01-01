'use client';

// 대시보드 «내 종목» 카드 맨 아래 한 줄 — 홈 화면 위젯을 추가하는 방법(lib/app/widgetTip.ts 가 언제 보일지 정한다)
import { useEffect, useState } from 'react';
import type { WlLocale } from '@/lib/app/watchlistInsights';
import { wlUI } from '@/lib/app/watchlistUI';
import { endWidgetTip, widgetShell, widgetTipDue } from '@/lib/app/widgetTip';
import { WlIcon } from './icons';
import ws from './watchlist.module.css';
import s from './WidgetTip.module.css';

const T = {
  ko: {
    line: '홈 화면에서도 내 종목을 볼 수 있습니다', how: '위젯 추가 방법', close: '위젯 안내 닫기', done: '완료', title: '홈 화면 위젯 추가',
    lead: '♡ 로 담은 종목의 가격과 옵션 레벨을 앱을 열지 않고 볼 수 있습니다.',
    ios: ['홈 화면의 빈 곳을 길게 누릅니다', '왼쪽 위 «편집» 또는 «+»를 누르고 «위젯 추가»를 고릅니다', 'SIGNUM HQ를 검색해 크기를 고르고 추가합니다'],
    android: ['홈 화면의 빈 곳을 길게 누릅니다', '«위젯»을 누르고 SIGNUM HQ를 찾습니다', '«내 종목» 위젯을 길게 눌러 홈 화면에 놓습니다'],
  },
  en: {
    line: 'See your stocks on your Home Screen', how: 'Add the widget', close: 'Dismiss widget tip', done: 'Done', title: 'Add the Home Screen widget',
    lead: 'Prices and option levels for the stocks you ♡, without opening the app.',
    ios: ['Touch and hold an empty spot on your Home Screen', 'Tap “Edit” or “+” at the top left, then “Add Widget”', 'Search for SIGNUM HQ, pick a size, and add it'],
    android: ['Touch and hold an empty spot on your Home screen', 'Tap “Widgets” and find SIGNUM HQ', 'Touch and hold “My Watchlist”, then drop it on your Home screen'],
  },
  ja: {
    line: 'ホーム画面でもマイ銘柄を確認できます', how: 'ウィジェットの追加方法', close: 'ウィジェットの案内を閉じる', done: '完了', title: 'ホーム画面ウィジェットの追加',
    lead: '♡で追加した銘柄の株価とオプションレベルを、アプリを開かずに確認できます。',
    ios: ['ホーム画面の何もない部分を長押しします', '左上の「編集」または「+」をタップし、「ウィジェットを追加」を選びます', 'SIGNUM HQを検索し、サイズを選びます'],
    android: ['ホーム画面の何もない部分を長押しします', '「ウィジェット」をタップし、SIGNUM HQを探します', '「マイ銘柄」を長押しして、ホーム画面に置きます'],
  },
} as const;

const track = (stage: 'widget_tip_show' | 'widget_tip_open') => {
  void import('@/lib/app/funnelBeacon').then((m) => m.trackFunnel(stage, { src: 'app' })).catch(() => {});
};
let shown = false;   // 앱 실행당 한 번만 센다

export function WidgetTip({ loc }: { loc: WlLocale }) {
  const t = T[loc];
  const [shell] = useState(() => { const p = widgetShell(); return p && widgetTipDue() ? p : null; });
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!shell || shown) return;
    shown = true;
    track('widget_tip_show');
  }, [shell]);
  if (!shell || closed) return null;

  const open = (trigger: HTMLElement) => {
    endWidgetTip();   // 방법을 봤으면 다음 실행부터는 나오지 않는다(이번 화면에는 남아 다시 볼 수 있다)
    track('widget_tip_open');
    wlUI.openSheet({
      kind: 'widgetGuide',
      render: (titleId, close) => <>
        <div className={ws.shHd}>
          <div className={ws.tt}><b id={titleId} tabIndex={-1}>{t.title}</b></div>
          <button type="button" className={ws.done} onClick={close}>{t.done}</button>
        </div>
        <p className={s.lead}>{t.lead}</p>
        <ol className={s.steps}>{t[shell].map((x, i) => <li key={x}><i aria-hidden="true">{i + 1}</i><span>{x}</span></li>)}</ol>
      </>,
    }, trigger);
  };

  return (
    <div className={s.row}>
      <button type="button" className={s.go} aria-haspopup="dialog" onClick={(e) => open(e.currentTarget)}>
        <span>{t.line}</span><b>{t.how} &#8250;</b>
      </button>
      <button type="button" className={s.x} aria-label={t.close} onClick={() => { endWidgetTip(); setClosed(true); }}>
        <WlIcon name="x" size={12} />
      </button>
    </div>
  );
}
