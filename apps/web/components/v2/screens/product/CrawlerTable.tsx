'use client';

import { useId, useState } from 'react';
import { PRODUCT_COPY as COPY } from '../../../../lib/v2/copy/product';
import type { CrawlerRow } from '../../../../lib/v2/view/product';
import { c } from './classes';

const L = COPY.crawlers.labels;

/** How much of a user agent string is printed before "Show" at phone widths: about two lines. */
const UA_SHORT = 56;

/**
 * The user agent's first whole words that fit in `UA_SHORT` characters, with an ellipsis. Built from
 * words, not a character index, so no character is split. A first word longer than that is
 * printed whole.
 */
export const shortUa = (ua: string): string => {
  if (ua.length <= UA_SHORT) return ua;
  const kept: string[] = [];
  let used = 0;
  for (const word of ua.split(' ')) {
    const next = kept.length ? used + 1 + word.length : word.length;
    if (next > UA_SHORT) break;
    kept.push(word);
    used = next;
  }
  return kept.length ? `${kept.join(' ')}…` : ua;
};

/** The response the audit kept for the chosen crawler, or what it says when it kept none. */
function Evidence({ row }: { row: CrawlerRow }) {
  const [open, setOpen] = useState(false);
  const sentId = useId();
  const e = row.evidence;
  return (
    <>
      <div className={c('t')}>
        <h3 className={c('h4')}>{row.ua}</h3>
        <span className={c(`pill ${row.tone}`)}>{row.verdict}</span>
      </div>
      {e ? (
        <>
          <div className={c('kv')}>
            <span>{L.page}</span>
            <span>{e.page}</span>
            <span>{L.status}</span>
            <span className={c('tn')}>{e.status}</span>
            <span>{L.text}</span>
            <span className={c('tn')}>{e.text}</span>
            <span>{L.headers}</span>
            <span>
              {e.headers.map((h, i) => (
                <span key={h}>
                  {i ? <br /> : null}
                  {h}
                </span>
              ))}
            </span>
            <span>{L.sentAs}</span>
            <span>
              <span id={sentId}>
                {open ? (
                  e.sentAs
                ) : (
                  <>
                    {/* At phone widths the string is shortened in text, with an ellipsis, rather
                        than cut off by a clamp; "Show" prints it whole. */}
                    <span className={c('ua-short')}>{shortUa(e.sentAs)}</span>
                    <span className={c('ua-full')}>{e.sentAs}</span>
                  </>
                )}
              </span>
              <button
                type="button"
                className={c('showmore')}
                aria-expanded={open}
                aria-controls={sentId}
                onClick={() => setOpen(!open)}
              >
                {open ? L.hide : L.show}
              </button>
            </span>
            <span>{L.tested}</span>
            <span className={c('tn')}>{e.tested}</span>
          </div>
          <div className={c('body')}>{e.body}</div>
          {e.limit ? <p className={c('limit')}>{e.limit}</p> : null}
        </>
      ) : (
        <>
          <div className={c('kv')}>
            <span>{L.verdict}</span>
            <span>{row.verdict}</span>
            <span>{L.cause}</span>
            <span>{row.cause}</span>
          </div>
          <p className={c('limit')}>{COPY.crawlers.noEvidence(row.ua)}</p>
        </>
      )}
    </>
  );
}

/**
 * Chapter 01's table: every crawler the example audit tested, with its verdict. Choosing a row (a
 * click, a key, or moving onto it) shows the response the audit kept for that crawler. It opens on
 * the first crawler that was blocked, the row the chapter is about.
 */
export function CrawlerTable({ rows }: { rows: readonly CrawlerRow[] }) {
  const first = Math.max(
    0,
    rows.findIndex((r) => r.tone === 'bad'),
  );
  const [chosen, setChosen] = useState(first);
  const panel = useId();
  return (
    <div className={c('xtab')}>
      <div className={c('xrows')}>
        {rows.map((r, i) => (
          <button
            key={r.ua}
            type="button"
            className={c(`xrow${i === chosen ? ' on' : ''}`)}
            aria-pressed={i === chosen}
            aria-controls={panel}
            onClick={() => setChosen(i)}
            onFocus={() => setChosen(i)}
            onMouseEnter={() => setChosen(i)}
          >
            <span>
              {r.ua}
              <span className={c('grp')}>{r.group}</span>
            </span>
            <span className={c(`pill ${r.tone}`)}>{r.verdict}</span>
            <span className={c('chev')} aria-hidden="true">
              ›
            </span>
          </button>
        ))}
      </div>
      <div className={c('xev')} id={panel} aria-live="polite">
        <Evidence key={chosen} row={rows[chosen]!} />
      </div>
    </div>
  );
}
