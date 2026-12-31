/**
 * A page's elements once everything it streams has arrived (issue #773): each async component in the
 * tree is replaced by what it renders, and each `Suspense` by its content. A test that looks for a
 * string anywhere in a page, or renders it with `renderToStaticMarkup`, which waits for nothing, sees
 * the lower sections with this, and only their placeholder without it.
 */
import {
  Fragment,
  Suspense,
  cloneElement,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';

type Render = (props: unknown) => Promise<unknown>;
const isAsync = (type: unknown): type is Render =>
  typeof type === 'function' && type.constructor.name === 'AsyncFunction';

export async function settled(node: unknown): Promise<unknown> {
  if (Array.isArray(node)) return Promise.all(node.map(settled));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<Record<string, unknown>>;
  if (isAsync(el.type)) return settled(await el.type(el.props));
  if (el.type === Suspense)
    return createElement(Fragment, null, (await settled(el.props.children)) as ReactNode);
  // Every prop that holds an element, `children` among them: a section may be handed over in a slot.
  const slots = Object.entries(el.props).filter(([, v]) => isValidElement(v) || Array.isArray(v));
  if (slots.length === 0) return el;
  return cloneElement(
    el,
    Object.fromEntries(await Promise.all(slots.map(async ([k, v]) => [k, await settled(v)]))),
  );
}
