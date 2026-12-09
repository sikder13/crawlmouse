import type { ReactNode } from 'react';
import { CLOSING_COPY } from '../../../../lib/v2/copy/closing';

/** One of the example's grades, as the page's grade chapter shows it. */
export interface ClosingGrade {
  label: string;
  letter: string;
  score: number;
}

/**
 * The example's grades in the closing block, the reader's empty letters beside them (notes 101,
 * 110): Home's and Product's, drawn by this one component. Each page passes its own class names
 * (`c`), because the block takes each page's copy of the design file's rules, and its own readout,
 * because Home's is animated by its page script and Product's is drawn still. The block is
 * `aria-hidden`: it repeats what the page says above it.
 */
export function ClosingGrades({
  c,
  host,
  yours,
  grades,
  readout,
}: {
  c: (names: string) => string;
  host: string;
  /** The reader's card label: "Yours · yourdomain.com". */
  yours: ReactNode;
  grades: readonly ClosingGrade[];
  readout: (text: string) => ReactNode;
}) {
  return (
    <div className={c(grades.length > 1 ? 'echo two' : 'echo')} aria-hidden="true">
      <div className={c('ec')}>
        <div className={c('k2')}>
          {CLOSING_COPY.example} · {host}
        </div>
        <div className={c('egs')}>
          {grades.map((g) => (
            <div key={g.label} className={c('eg')}>
              <div className={c('eL')}>{readout(g.letter)}</div>
              <div className={c('meter2')}>
                <i style={{ width: `${g.score}%` }} />
              </div>
              <div className={c('sc79 tn')}>
                <span className={c('egl')}>{g.label}</span> {g.score} / 100
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className={c('ec you')}>
        <div className={c('k2')}>{yours}</div>
        <div className={c('egs')}>
          {grades.map((g) => (
            <div key={g.label} className={c('eg')}>
              <div className={c('eL')}>{readout('withheld')}</div>
              <div className={c('meter2')}>
                <i />
              </div>
            </div>
          ))}
        </div>
        <div className={c('sc79 prose')}>{CLOSING_COPY.away(grades.length)}</div>
      </div>
    </div>
  );
}
