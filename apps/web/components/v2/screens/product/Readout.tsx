import { DotLetter } from '../../DotLetter';
import s from './ProductScreen.module.css';

/** The approved page's grade readout (`DotLetter`), in the product page's styles. */
export function Readout({ text, className }: { text: string; className?: string }) {
  return (
    <DotLetter
      text={text}
      className={[s.mx, className].filter(Boolean).join(' ')}
      onClassName={s.on}
    />
  );
}
