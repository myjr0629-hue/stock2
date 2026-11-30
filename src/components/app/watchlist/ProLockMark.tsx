import { WlIcon } from './icons';
import s from './watchlist.module.css';

export function ProLockMark({ label }: { label?: string }) {
  return <>
    <WlIcon name="lock" className={s.ci} />
    {label && <span className={s.chipT} aria-hidden="true">{label}</span>}
    <span className={s.chipPro} aria-hidden="true">PRO</span>
  </>;
}
