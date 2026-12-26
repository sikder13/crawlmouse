'use client';

import { createContext, useContext } from 'react';
import { IN_LINE_COPY } from '../../../../lib/v2/copy/in-line';
import type { InLineCheck } from '../../../../lib/v2/view/in-line';

/** The latest places in line, by check id, as the status address answered; empty before it has. */
const Places = createContext<Readonly<Record<string, number>>>({});

export const PlacesProvider = Places.Provider;

const usePlace = (c: InLineCheck) => useContext(Places)[c.checkId] ?? c.place;

/** A site row's place in line. */
export function InLineRow({ check, className }: { check: InLineCheck; className?: string }) {
  const place = usePlace(check);
  return (
    <span className={className} data-v2-in-line="row">
      {IN_LINE_COPY.row(place)}
    </span>
  );
}

/** One part of the dashboard's top message, or both as one sentence after the other. */
export function InLineMessage({
  check,
  part = 'both',
}: {
  check: InLineCheck;
  part?: 'title' | 'lead' | 'both';
}) {
  const { title, lead } = IN_LINE_COPY.message(check.host, check.recheck, usePlace(check));
  return part === 'both' ? `${title} ${lead}` : part === 'title' ? title : lead;
}
