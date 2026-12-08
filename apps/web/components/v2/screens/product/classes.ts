import s from './ProductScreen.module.css';

/**
 * The page's class names, written as the approved design writes them ("pill thin", "btn sm acc"):
 * each name is looked up in the stylesheet module. A name the stylesheet does not style is dropped,
 * as in the design, where such a class only marked an element for its script.
 */
export const c = (names: string): string =>
  names
    .split(' ')
    .filter((n) => n !== '' && Object.hasOwn(s, n))
    .map((n) => s[n])
    .join(' ');
