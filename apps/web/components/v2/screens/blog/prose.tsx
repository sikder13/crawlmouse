import Link from 'next/link';
import { createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';
import styles from './Blog.module.css';

/**
 * A post's body on v2. The body modules (`lib/blog/content/*.tsx`) are JSX written for v1, with
 * v1's utility classes on their elements. This walks the tree a body renders and gives it back with
 * every element's tag, words, links, ids, data attributes and structured data as they were, and its
 * classes replaced: an element takes no class (the article styles elements by tag) unless it is one
 * of the few parts whose look is its meaning, which take this module's class:
 *
 * - a box at the top of the body: the surface box; the quick answer's first line its label, and a
 *   box's first line otherwise its title; a link directly in a box, the neutral button;
 * - a table at the top of the body, or the box holding one: the table's scroll box (a bare table is
 *   put in one, so a wide table scrolls inside it and never widens the page);
 * - a small-print paragraph at the top of the body: the note.
 *
 * A component the body draws (structured data, a citation, a footnote) is left as it is: it brings
 * no v1 class of its own. `blog-prose.test.tsx` renders every post and holds this.
 */

type Props = { children?: ReactNode; className?: unknown; [key: string]: unknown };

/** The words an element tree renders, in order. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<Props>(node)) return textOf(node.props.children);
  return '';
}

const classesOf = (props: Props): string[] =>
  typeof props.className === 'string' ? props.className.split(/\s+/).filter(Boolean) : [];

/** The element's own key, when it has one: a null key passed on becomes the string "null". */
const keyOf = (node: ReactElement): { key?: string } =>
  node.key === null ? {} : { key: node.key };

const isElement = (node: ReactNode): node is ReactElement<Props> => isValidElement<Props>(node);

/** An element's children as a flat list of what renders, with Fragments opened. */
function partsOf(children: ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  const add = (n: ReactNode) => {
    if (Array.isArray(n)) n.forEach(add);
    else if (isElement(n) && n.type === Fragment) add(n.props.children);
    else if (n !== null && n !== undefined && n !== false && n !== true && n !== '') out.push(n);
  };
  add(children);
  return out;
}

const elementChildren = (node: ReactElement<Props>): ReactElement<Props>[] =>
  partsOf(node.props.children).filter(isElement);

/** What the walk is inside of, for the parts whose class depends on their place. */
type Place = 'top' | 'box' | 'inner';

/**
 * An element with its children walked. An array of children is spread back as arguments, as JSX
 * passes them, so React reads them as fixed children and not as a list that needs keys.
 */
function host(
  type: unknown,
  props: Record<string, unknown>,
  children: ReactNode,
  place: Place,
): ReactElement {
  const t = type as Parameters<typeof createElement>[0];
  if (children === undefined) return createElement(t, props);
  return Array.isArray(children)
    ? createElement(t, props, ...(children.map((c: ReactNode) => walk(c, place)) as ReactNode[]))
    : createElement(t, props, walk(children, place));
}

/** Props without the v1 class, with `className` set when a v2 one is given. */
function propsOf(node: ReactElement<Props>, className?: string): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...node.props };
  delete rest.children;
  delete rest.className;
  return { ...rest, ...keyOf(node), ...(className ? { className } : {}) };
}

function walk(node: ReactNode, place: Place): ReactNode {
  if (Array.isArray(node)) return node.map((n: ReactNode) => walk(n, place));
  if (!isElement(node)) return node;
  const { children } = node.props;
  if (node.type === Fragment) return host(Fragment, keyOf(node), children, place);
  const isLink = node.type === Link || node.type === 'a';
  if (node.type === Link) {
    const cls = place === 'box' ? styles.action : undefined;
    return host(Link, propsOf(node, cls), children, 'inner');
  }
  if (typeof node.type !== 'string') return node;
  if (isLink && place === 'box') return host('a', propsOf(node, styles.action), children, 'inner');
  return host(node.type, propsOf(node), children, 'inner');
}

/** A box at the top of the body, its first line marked as the quick answer's label or its title. */
function box(node: ReactElement<Props>): ReactElement {
  const [first] = elementChildren(node);
  const quick = first?.type === 'div' && textOf(first) === 'Quick answer';
  const titled = !quick && first?.type === 'div';
  const parts = partsOf(node.props.children).map((child) => {
    if (child !== first || !isElement(child)) return walk(child, 'box');
    const cls = quick ? styles.answerLabel : titled ? styles.boxTitle : undefined;
    if (!cls) return walk(child, 'box');
    return host('div', propsOf(child, cls), child.props.children, 'inner');
  });
  const cls = quick ? `${styles.box} ${styles.answer}` : styles.box;
  return createElement(
    'div',
    { ...propsOf(node, cls), ...(quick ? { 'data-v2-answer': '' } : {}) },
    ...parts,
  );
}

function top(node: ReactNode): ReactNode {
  if (!isElement(node) || typeof node.type !== 'string') return walk(node, 'top');
  const classes = classesOf(node.props);
  if (node.type === 'table') {
    return createElement(
      'div',
      { className: styles.tableWrap, 'data-v2-table': '', ...keyOf(node) },
      walk(node, 'inner'),
    );
  }
  if (node.type === 'div') {
    const holdsTable = elementChildren(node).some((c) => c.type === 'table');
    if (holdsTable || classes.includes('overflow-x-auto')) {
      return host(
        'div',
        { ...propsOf(node, styles.tableWrap), 'data-v2-table': '' },
        node.props.children,
        'inner',
      );
    }
    return box(node);
  }
  if (node.type === 'p' && classes.includes('text-sm')) {
    return host('p', propsOf(node, styles.note), node.props.children, 'inner');
  }
  return walk(node, 'top');
}

/** A body's rendered tree, on v2: see the module comment. */
export function proseOf(body: ReactNode): ReactNode {
  return createElement(Fragment, null, ...partsOf(body).map(top));
}
