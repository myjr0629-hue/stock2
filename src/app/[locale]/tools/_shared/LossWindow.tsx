import type { lossWindow } from '@/lib/seo/washSale';

export function LossWindow({ dates, labels }: {
  dates: NonNullable<ReturnType<typeof lossWindow>>;
  labels: { window: string; day: string; earliest: string };
}) {
  return <>
    <h2>{labels.window}</h2>
    <div className="wash-strip">
      <div>−30<time dateTime={dates.start}>{dates.start}</time></div>
      <div>{labels.day}<time dateTime={dates.saleDate}>{dates.saleDate}</time></div>
      <div>+30<time dateTime={dates.end}>{dates.end}</time></div>
    </div>
    <h2>{labels.earliest}</h2>
    <strong><time dateTime={dates.earliest}>{dates.earliest}</time></strong>
  </>;
}
