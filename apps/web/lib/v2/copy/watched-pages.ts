/** The words of the watched pages section and of its route's answers (issue #696). */
import { count, plural } from '../words';

export const WATCHED_PAGES_COPY = {
  link: 'Watched pages',
  back: 'Back to the timeline',
  title: 'Which pages must AI crawlers always reach?',
  lead: 'Each page here is read every day, and when you press Check now, as a browser and as each AI crawler. A change goes on the timeline.',
  free: 'The Free plan does not watch pages. Pro and Agency do.',
  readOnly: 'Only the account’s owner can add or remove pages.',

  tableTitle: 'Pages being watched',
  used: (n: number, max: number) => `${count(n)} of ${max} ${plural(max, 'page', 'pages')}`,
  columns: {
    page: 'Page',
    state: 'Latest state',
    checked: 'Last checked',
    changed: 'Last changed',
  },
  removeColumn: 'Remove',
  notChecked: 'Not checked',
  noChange: 'No change seen',
  answered: (status: number) => `Answered ${status}`,
  noAnswerCode: 'Read',
  /** Beside a page whose address has never worked for us. */
  checkAddress: (status: number) =>
    `This page answered ${status} when we tried it. Check the address.`,
  crawlers: (allowed: number, of: number) =>
    `${count(allowed)} of ${count(of)} ${plural(of, 'crawler', 'crawlers')} let in`,
  empty: 'No page is being watched on this site yet.',
  emptyOwner: 'Add the first one above: a page that earns you money is a good start.',

  form: {
    title: 'Add a page',
    url: 'Page address or path',
    urlHint: '/pricing',
    label: 'Name (optional)',
    submit: 'Add page',
    busy: 'Adding…',
    full: (max: number) => `This site has its ${max} watched pages. Remove one to add another.`,
  },
  remove: 'Remove',
  removing: 'Removing…',

  said: {
    added: (path: string) => `${path} is now watched.`,
    /** After `added`, where the address stored is the page's other spelling. */
    servedAt: (address: string) => `We read it at ${address}, the address the site answered at.`,
    /** After `added`, where the page answered 404 or 410 as it was added. */
    gone: (status: number) => `It answered ${status} when we tried it.`,
    removed: (path: string) => `${path} is no longer watched.`,
    signedOut: 'You are signed out, so nothing was changed. Sign in and try again.',
    notFound: 'This site could not be found in your account, so nothing was changed.',
    noAnswer:
      'We got no clear answer, so the change may not have been saved. Reload this page before you try again.',
  },

  /** What the route answers, each shown to the reader as it is. */
  answers: {
    exists: 'This page is already watched, so nothing was added.',
    full: (max: number) =>
      `A site can have at most ${max} watched pages, and this one has them. Remove one to add another.`,
    upgrade_required: 'The Free plan does not watch pages. Pro and Agency do.',
    not_owner: 'Only the account’s owner can add or remove watched pages.',
    empty: 'Enter the page’s address, or its path on the site.',
    too_long: (max: number) =>
      `That page’s path is too long. A path, with what follows its question mark, can have at most ${max} characters.`,
    not_an_address: 'Enter a full http or https address, or a path that starts with a slash.',
    other_host: (host: string) => `Only pages on ${host} can be watched here.`,
    label_too_long: (max: number) => `A name can have at most ${max} characters.`,
    invalid: 'That request could not be read, so nothing was changed.',
    too_large: 'That request is too large, so nothing was changed.',
    page_not_found: 'That page is not watched on this site, so nothing was removed.',
    error: 'Something went wrong on our side, so we cannot say it was saved. Reload and try again.',
  },
};
