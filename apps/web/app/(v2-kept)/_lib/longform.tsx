import { createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { TakedownForm } from '@/app/takedown/TakedownForm';
import { TakedownFormV2 } from './TakedownFormV2';
import styles from '@/components/v2/longform/longform.module.css';

/** A section of a long-form page, as the contents rail lists it. */
export type TocEntry = { id: string; text: string };

type Props = { children?: ReactNode; className?: string; [key: string]: unknown };

/** The words an element tree renders, in order: what a reader sees of it, and nothing else. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<Props>(node)) return textOf(node.props.children);
  return '';
}

/**
 * A heading's id, made from its words: lower case, letters and digits, a hyphen between runs.
 * Apostrophes join the word they sit in ("Don’t" is "dont"), so a pasted `#section` reads as the
 * heading does.
 */
export function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The two v1 classes that carry meaning rather than looks: production's pair, the table at 768px
 * and wider and the cards below it (`/subprocessors`). Each becomes the template's own class.
 */
function layoutClass(className: string | undefined): string | undefined {
  const names = (className ?? '').split(/\s+/);
  if (names.includes('hidden') && names.includes('md:block')) return styles.wide;
  if (names.includes('md:hidden')) return styles.narrow;
  return undefined;
}

type Walk = { toc: TocEntry[]; ids: Set<string> };

function uniqueId(base: string, walk: Walk): string {
  let id = base || 'section';
  for (let n = 2; walk.ids.has(id); n += 1) id = `${base}-${n}`;
  walk.ids.add(id);
  return id;
}

/**
 * v1's markup on the template: every host element keeps its tag, its words, its links and its
 * other attributes, and loses v1's utility classes; the template styles elements, not classes.
 * Each `h2` gets an id from its words and is listed for the rail. v1's `Card` becomes the
 * template's box, and the takedown form draws its v2 look. Any other component is left as it is.
 */
/** The element's own key, when it has one: a null key passed on becomes the string "null". */
const keyOf = (node: ReactElement): { key?: string } =>
  node.key === null ? {} : { key: node.key };

function restyle(node: ReactNode, walk: Walk): ReactNode {
  if (Array.isArray(node)) return node.map((n: ReactNode) => restyle(n, walk));
  if (!isValidElement<Props>(node)) return node;
  const { children, className, ...rest } = node.props;
  if (node.type === Card) {
    return createHost('div', { ...keyOf(node), className: styles.box }, children, walk);
  }
  if (node.type === TakedownForm) return <TakedownFormV2 {...keyOf(node)} />;
  if (node.type === Fragment) return createHost(Fragment, keyOf(node), children, walk);
  if (typeof node.type !== 'string') return node;
  const props: Record<string, unknown> = { ...rest, ...keyOf(node) };
  const kept = layoutClass(className);
  if (kept) props.className = kept;
  if (node.type === 'h2') {
    const text = textOf(children);
    const id = uniqueId(slug(text), walk);
    walk.toc.push({ id, text });
    props.id = id;
  }
  return createHost(node.type, props, children, walk);
}

/**
 * An element with its children walked. An array of children is spread back as arguments, as JSX
 * passes them, so React reads them as fixed children and not as a list that needs keys.
 */
function createHost(
  type: string | typeof Fragment,
  props: Record<string, unknown>,
  children: ReactNode,
  walk: Walk,
): ReactElement {
  if (children === undefined) return createElement(type, props);
  return Array.isArray(children)
    ? createElement(type, props, ...(restyle(children, walk) as ReactNode[]))
    : createElement(type, props, restyle(children, walk));
}

/** The first host `main` in a tree, or null: a page whose main sits inside a component has none. */
function findMain(node: ReactNode): ReactElement<Props> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = findMain(n);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Props>(node)) return null;
  if (node.type === 'main') return node;
  if (node.type === Fragment || typeof node.type === 'string') return findMain(node.props.children);
  return null;
}

/** An element's children walked, as one node: v1's fixed children stay fixed, keys not needed. */
const inline = (children: ReactNode, walk: Walk): ReactNode =>
  Array.isArray(children) ? createHost(Fragment, {}, children, walk) : restyle(children, walk);

const elementsOf = (children: ReactNode): ReactNode[] =>
  (Array.isArray(children) ? children.flat(Infinity) : [children]).filter(
    (c) => c !== null && c !== undefined && c !== false && c !== '',
  );

const isHost = (node: ReactNode, tag: string): node is ReactElement<Props> =>
  isValidElement(node) && node.type === tag;

/** The page's parts, read from v1's main: the title, the line under it, and the body. */
export type Longform = {
  title: ReactNode;
  /** "Last updated: …", as production prints it; null on a page without one. */
  updated: ReactNode;
  /** The paragraph under the title on a page without a date line (`/bot`); null otherwise. */
  lead: ReactNode;
  body: ReactNode;
  toc: TocEntry[];
};

/**
 * Reads a v1 page whose chrome is already gone (`withoutV1Chrome`) into the long-form template's
 * parts, or null when its `main` is drawn by a component (the takedown form draws its own).
 *
 * v1's `LegalPage` draws `main > h1 + div`, the div holding the date line and then the sections;
 * `/bot` draws `main > h1 + p + …`, the paragraph being its lead. Nothing is reordered: the title,
 * the line under it and the body come out in the order v1 drew them.
 */
export function readLongform(page: ReactNode): Longform | null {
  const main = findMain(page);
  if (!main) return null;
  const walk: Walk = { toc: [], ids: new Set() };
  const [first, ...after] = elementsOf(main.props.children);
  if (!isHost(first, 'h1')) throw new Error('readLongform: v1 main does not open with its h1');
  const wrapped =
    after.length === 1 && isHost(after[0], 'div') && !after[0].props.className?.includes('md:');
  const rest = wrapped ? elementsOf((after[0] as ReactElement<Props>).props.children) : after;
  const [line, ...body] = rest;
  const lineIsP = isHost(line, 'p');
  const isDate = lineIsP && textOf(line).startsWith('Last updated');
  const isLead = lineIsP && !isDate && !wrapped;
  const title = inline(first.props.children, walk);
  const under = isDate || isLead ? inline(line.props.children, walk) : null;
  return {
    title,
    updated: isDate ? under : null,
    lead: isLead ? under : null,
    body: restyle(isDate || isLead ? body : rest, walk),
    toc: walk.toc,
  };
}

/** A tree with no `main` of its own (the takedown page), restyled in place. */
export function restyleAll(page: ReactNode): ReactNode {
  return restyle(page, { toc: [], ids: new Set() });
}
