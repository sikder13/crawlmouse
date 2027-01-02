'use client';

import { useEffect, useRef, type ComponentProps } from 'react';

/** What a field's value has to be, checked before its form posts, and the sentence when it is not. */
export interface FieldRule {
  /** The most characters it can have, without the spaces around it. */
  max?: number;
  /** A regular expression the whole value has to match. */
  pattern?: string;
  says: string;
}

export const breaksRule = (value: string, { max, pattern }: FieldRule): boolean =>
  (max !== undefined && value.trim().length > max) ||
  (pattern !== undefined && value !== '' && !new RegExp(pattern).test(value));

/**
 * An input whose form does not post while its value breaks `rule`: the browser says the rule's
 * sentence at the field, and what was typed stays in it. A form that posts is answered with a page
 * load, which cannot give the text back. The route behind the form checks the same again.
 */
export function RuledInput({ rule, ...input }: ComponentProps<'input'> & { rule: FieldRule }) {
  const ref = useRef<HTMLInputElement>(null);
  const check = (el: HTMLInputElement) =>
    el.setCustomValidity(breaksRule(el.value, rule) ? rule.says : '');
  // A value the browser put back (Back, a reload) is checked as a typed one is.
  useEffect(() => {
    if (ref.current) check(ref.current);
  });
  return <input {...input} ref={ref} onInput={(e) => check(e.currentTarget)} />;
}
