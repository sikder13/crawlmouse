/**
 * The packet for a template whose rendered pages hold far fewer words without JavaScript.
 *
 * Rendered from the record: the template key, how many of its graded pages the render step measured,
 * and each measured page's words in the HTML response against its words once rendered. The record
 * holds word counts and not what adds the words, so the packet states the counts and names no
 * mechanism. The finding is for the template by that sample, and the context says its size.
 *
 * Verify. The record holds no phrase of the page, so the command counts words: it requests the first
 * rendered page of the record at the address the crawl read it at (served-at.ts `readAt`) and counts the words of
 * the HTML response outside the elements in SKIPPED. It exits 0 when the count reaches `wordsNeeded`:
 * the count at which the page's share of its measured rendered words is READABLE_FROM
 * (render/state.ts). Text inside a script, an inline JSON state included, is not counted. curl is
 * given `-f`, so a response with an error status gives the count no input, and `--compressed`, so a
 * server that compresses whatever the request accepts is still read.
 *
 * What the count is not: the audit's count. The audit also drops `header` elements, link-dense menus
 * and elements by ARIA role (main-content.ts), which this command does not: a `header` inside an
 * article holds the page's own text, and one line of awk cannot tell it from the site's. A page whose
 * text outside SKIPPED already reaches `wordsNeeded` passes unfixed; `expect` says so, and gives the
 * audit's two counts so the printed number can be read against them. The audit closes the fix earlier
 * than the command passes (render/state.ts EMPTY_SHELL_LEAVES_ABOVE); `expect` says that too.
 *
 * The readable command above it strips the tags of the same response and counts what is left. It
 * keeps the text of scripts, styles and menus, so its number is not the audit's: `today` and `after`
 * give the audit's two counts and say which way the rough count differs.
 */
import {
  JS_CONFIDENCE_LABEL,
  jsContentVerdict,
  type JsContentVerdict,
} from '../../../analysis/js-content-verdict.js';
import type { RenderedDetection, RenderedPage } from '../../detectors/rendered.js';
import { EMPTY_ROOT_MAX_RENDERS } from '../../render/empty-root.js';
import { EMPTY_SHELL_LEAVES_ABOVE, READABLE_FROM } from '../../render/state.js';
import { userAgentOf, verifyCrawler } from '../crawler.js';
import { readAt, servedAt } from '../served-at.js';
import { int, sh, url, word } from '../shell.js';
import { code, count, line, list, ours, type Line, type Safe } from '../text.js';
import type { Change, DocSource, PacketEntry, PacketFacts } from '../types.js';

/** The rendered pages a context shows, one line each, before it counts the rest. */
export const PAGES_SHOWN = 3;

const READ = '2026-11-12';

/** The words the verify command asks for: READABLE_FROM of the page's measured rendered words. */
export const wordsNeeded = (page: Pick<RenderedPage, 'rendered_words'>): number =>
  Math.ceil(READABLE_FROM * page.rendered_words);

/**
 * Elements whose text the verify command leaves out: the element names of the audit's structural
 * strip (AI_STRUCTURAL_STRIP, which main-content.ts reads) less `header`, and `title`. The head is
 * not skipped as a whole: its closing tag may be omitted, and `title` is its one element with text
 * that is not in this list already.
 */
export const SKIPPED = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'title',
  'nav',
  'footer',
  'aside',
] as const;

/**
 * The awk program of the verify command. Its input has one line per `<` of the response, so a line
 * starts with a tag's name. From an opening tag of SKIPPED (not self-closed) to that element's
 * closing tag, lines are dropped; of every other line the tag is removed and the words are counted.
 * It prints the count and exits 0 when the count is `need` or more. A closing tag ends its element
 * with or without a space before its `>`. A comment's lines are dropped up to its `-->` (`com`), and
 * the text after that is counted.
 */
const COUNT_WORDS = [
  '{ t = tolower($0) }',
  'com { i = index($0, "-->"); if (!i) next; com = 0; n += split(substr($0, i + 3), w); next }',
  'skip == "" && index(t, "!--") == 1 { i = index($0, "-->"); if (i) n += split(substr($0, i + 3), w); else com = 1; next }',
  `skip == "" && t !~ "^[^>]*/>" && match(t, "^(${SKIPPED.join('|')})[ \\t>]") { skip = substr(t, 1, RLENGTH - 1) }`,
  'skip != "" { if (t !~ ("^/" skip "[ \\t/>]")) next; skip = "" }',
  '{ sub(/^[^>]*>/, ""); n += split($0, w) }',
  'END { print n + 0; exit !(n >= need + 0) }',
].join(' ');

const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const pagesOf = (n: number) => ours(n === 1 ? 'page' : 'pages');
const wordsOf = (n: number) => ours(n === 1 ? 'word' : 'words');

const byUrl = (a: RenderedPage, b: RenderedPage) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0);

/** The record's rendered pages, sorted: the order the context lists them in and verify takes the first of. */
const renderedPages = (record: RenderedDetection): RenderedPage[] =>
  [...record.evidence.pages].sort(byUrl);

/**
 * How many of the pages the verdict reads were rendered, as a sentence: the template's graded pages
 * when it has any, its pages too thin to grade otherwise (detectors/rendered.ts).
 */
function sample({ pages, graded, rendered }: RenderedDetection['extent']): Safe {
  if (graded > 0) {
    if (graded === 1) return ours('The audit rendered its 1 graded page in a browser.');
    return ours(
      rendered === graded
        ? `The audit rendered each of its ${graded} graded pages in a browser.`
        : `The audit rendered ${rendered} of its ${graded} graded pages in a browser.`,
    );
  }
  if (pages === 1) {
    return ours(
      'The audit rendered its 1 page in a browser; its HTML response held too little text to be graded.',
    );
  }
  return ours(
    `${rendered === pages ? `The audit rendered each of its ${pages} pages` : `The audit rendered ${rendered} of its ${pages} pages`} in a browser; their HTML responses held too little text to be graded.`,
  );
}

/**
 * S-08: what the record supports (analysis/js-content-verdict.ts). The record holds word counts and no
 * field comparison. A template with no graded page is decided by its empty-root pages, whose HTML
 * response the empty-root rule (render/empty-root.ts) found empty: a confirmed absence. A template
 * decided by its graded pages rests on word counts alone, which do not confirm missing content.
 */
export function recordVerdict(record: RenderedDetection): JsContentVerdict {
  const page = renderedPages(record)[0];
  return jsContentVerdict({
    rawWords: page?.raw_words ?? 0,
    renderedWords: page?.rendered_words ?? 0,
    confirmedAbsence: record.extent.graded === 0 && record.extent.rendered > 0,
  });
}

function context(record: RenderedDetection, facts: PacketFacts): Line[] {
  const { pages, graded, rendered } = record.extent;
  // the pages the verdict reads: the graded ones, or, with none, those too thin to grade
  const read = graded > 0 ? graded : pages;
  const kind = graded > 0 ? 'graded ' : '';
  const all = renderedPages(record);
  const shown = all.slice(0, PAGES_SHOWN);
  const rest = all.length - shown.length;
  const unrendered = read - rendered;
  const verdict = recordVerdict(record);
  const lines: Line[] = [
    verdict.recommend
      ? line`The HTML response of the template ${code(record.template_key)} holds far fewer words than its pages show once rendered in a browser, and the HTML response holds no content of its own: ${ours(JS_CONFIDENCE_LABEL.confirmed)}. ${sample(record.extent)}`
      : line`The HTML response of the template ${code(record.template_key)} holds far fewer words than its pages show once rendered in a browser. ${ours(capitalised(JS_CONFIDENCE_LABEL.could_not_confirm))} that content is missing without JavaScript: the audit compared word counts only, not the title, H1, main text or JSON-LD. ${sample(record.extent)}`,
    ...shown.map(
      (p) =>
        line`${code(servedAt(facts, p.url))}: ${count(p.raw_words)} ${wordsOf(p.raw_words)} in the HTML response, ${count(p.rendered_words)} once rendered in a browser.`,
    ),
  ];
  if (rest > 0) {
    lines.push(
      line`${count(rest)} more rendered ${pagesOf(rest)} ${ours(rest === 1 ? 'is' : 'are')} not shown.`,
    );
  }
  if (record.measured !== null) {
    lines.push(
      line`Across the rendered pages, a median of ${count(Math.round(record.measured * 100))}% of the rendered words is in the HTML response. A crawler that does not run JavaScript reads the smaller number.`,
    );
  }
  lines.push(
    unrendered > 0
      ? line`Measured by rendering ${count(rendered)} ${pagesOf(rendered)}. The other ${count(unrendered)} ${ours(kind)}${pagesOf(unrendered)} of the template ${ours(unrendered === 1 ? 'was' : 'were')} not rendered: the finding is for the template by this sample.`
      : line`Measured by rendering ${count(rendered)} ${pagesOf(rendered)}: every ${ours(kind)}page of the template.`,
    SCOPE,
  );
  if (verifyCrawler(facts) === null) {
    lines.push(
      line`No tested AI crawler is served by the site today, so the check below requests the page with no crawler’s user agent.`,
    );
  }
  return lines;
}

/**
 * The finding's scope, from how the audit works (render/sample.ts, render/empty-root.ts,
 * detectors/rendered.ts): it is the same for every record, and says what no record of this type can
 * hold.
 */
const SCOPE = line`The audit renders pages it grades, and at most ${count(EMPTY_ROOT_MAX_RENDERS)} pages whose HTML response holds too little text to be graded and reads as a page the browser fills in. Any other page with too little text to be graded is not rendered, so another template of the site can have the same fault unmeasured.`;

const KEEP: Line[] = [
  line`Keep every URL of the template as it is.`,
  line`Keep the content: the same headings and text a browser shows today.`,
  line`Keep the page interactive: the browser can still hydrate the server-rendered markup and update it.`,
  line`Serve crawlers and visitors the same HTML.`,
];

const DEPLOY = line`Deploy, then run the check below.`;

/**
 * S-08: on word counts alone the packet recommends no rebuild. It asks for the field comparison the
 * audit did not make, and names the server-side render only for a field that comparison finds.
 */
function compareFirst(record: RenderedDetection): Change {
  const template = code(record.template_key);
  return {
    change: [
      line`Open a page of ${template} twice: its HTML response (view source, or the check below) and the page in a browser. Compare four fields: the title, the H1, the main text block and the JSON-LD.`,
      line`If each field is in the HTML response, there is nothing to change: the extra words come from parts of the page that are not its content.`,
      line`If a field shows only once rendered, render that field on the server, or at build time, so the HTML response of each page of the template holds it.`,
    ],
    keep: KEEP,
  };
}

/** The stack's change when the record confirms the absence; the comparison first otherwise. */
const gated =
  (write: (record: RenderedDetection) => Change) =>
  (record: RenderedDetection): Change =>
    recordVerdict(record).recommend ? write(record) : compareFirst(record);

function generic(record: RenderedDetection): Change {
  const template = code(record.template_key);
  return {
    change: [
      line`Find what adds the content of the pages of ${template} in the browser. The audit measured the words, not what adds them.`,
      line`Render that content on the server, or at build time, so the HTML response of each page of the template holds its headings and body text.`,
      DEPLOY,
    ],
    keep: KEEP,
  };
}

const NEXTJS_SOURCES: readonly DocSource[] = [
  {
    title: 'Server and Client Components',
    url: 'https://nextjs.org/docs/app/getting-started/server-and-client-components',
    read: READ,
    supports:
      'App Router: pages are Server Components by default, fetch data on the server and pass it to Client Components as props; Client Components are for browser-only APIs such as window',
  },
  {
    title: 'Fetching Data',
    url: 'https://nextjs.org/docs/app/getting-started/fetching-data',
    read: READ,
    supports:
      'App Router: an async Server Component awaits its data; Client Components fetch with the use API or a library such as SWR or React Query',
  },
  {
    title: 'generateStaticParams',
    url: 'https://nextjs.org/docs/app/api-reference/functions/generate-static-params',
    read: READ,
    supports: 'App Router: statically generate the routes of a dynamic segment at build time',
  },
  {
    title: 'getStaticProps',
    url: 'https://nextjs.org/docs/pages/building-your-application/data-fetching/get-static-props',
    read: READ,
    supports: 'Pages Router: prerender the page at build time from the props it returns',
  },
  {
    title: 'getServerSideProps',
    url: 'https://nextjs.org/docs/pages/building-your-application/data-fetching/get-server-side-props',
    read: READ,
    supports: 'Pages Router: fetch data at request time and render the initial HTML from it',
  },
  {
    title: 'How to lazy load Client Components and libraries',
    url: 'https://nextjs.org/docs/app/guides/lazy-loading',
    read: READ,
    supports:
      'next/dynamic with ssr: false disables prerendering for a Client Component; the option works in Client Components only',
  },
];

function nextjs(record: RenderedDetection): Change {
  const template = code(record.template_key);
  return {
    change: [
      line`Find what adds the content of the pages of ${template} in the browser. The audit measured the words, not what adds them. One place to look: a Client Component that fetches its data in the browser, with a library such as SWR or React Query.`,
      line`App Router (the route is under app/): fetch the data in the page's Server Component, an async function that awaits it, and render the content there. Pass it as props to any Client Component that needs it.`,
      line`Pages Router (the route is under pages/): export getStaticProps from the page to prerender it at build time, or getServerSideProps to render it at request time, and render the content from the props.`,
      line`If the component that renders the content is imported with next/dynamic and ssr: false, that option disables prerendering for it. Remove the option if the component can render on the server. If it cannot, because it uses a browser-only API such as window, leave it as it is and render the content's text in a Server Component placed beside it, not inside it.`,
      line`App Router, optional: export generateStaticParams from the page to generate the template's pages at build time.`,
      DEPLOY,
    ],
    keep: [
      ...KEEP,
      line`Leave the interactive parts as Client Components. Only the data fetch and the first render move to the server.`,
    ],
  };
}

const HYDROGEN_SOURCES: readonly DocSource[] = [
  {
    title: 'Fetch Shopify API data in Hydrogen',
    url: 'https://shopify.dev/docs/storefronts/headless/hydrogen/data-fetching',
    read: READ,
    supports:
      'a route loader queries the Storefront API (context.storefront.query) on the server; the component reads it with useLoaderData',
  },
];

function hydrogen(record: RenderedDetection): Change {
  const template = code(record.template_key);
  return {
    change: [
      line`Find what adds the content of the pages of ${template} in the browser. The audit measured the words, not what adds them.`,
      line`Query the Storefront API for that content in the route's loader function (context.storefront.query) and return it.`,
      line`Render the content in the route's component from useLoaderData.`,
      DEPLOY,
    ],
    keep: KEEP,
  };
}

export const clientRenderedTemplate: PacketEntry<'client_rendered_template'> = {
  kind: 'builder',
  context,
  generic: gated(generic),
  stacks: {
    nextjs: { write: gated(nextjs), sources: NEXTJS_SOURCES },
    shopify_hydrogen: { write: gated(hydrogen), sources: HYDROGEN_SOURCES },
  },
  verify: (record, facts) => {
    const page = renderedPages(record)[0];
    if (page === undefined) {
      throw new Error('packets: a client-rendered fix holds no rendered page');
    }
    const need = wordsNeeded(page);
    const entry = verifyCrawler(facts);
    const address = url(readAt(facts, page.url));
    const skipped = list(
      SKIPPED.map((tag) => ours(`\`${tag}\``)),
      SKIPPED.length,
      'element',
    );
    const percent = (share: number) => count(Math.round(share * 100));
    // the page on one line, then one tag to a line; the script and style lines dropped; then what
    // follows each tag
    const strip = word('s/^[^>]*>//');
    const gained = page.rendered_words - page.raw_words;
    return {
      see: {
        command:
          entry === null
            ? sh`curl -sS --compressed ${address} | tr ${word('\\n')} ${word(' ')} | tr ${word('<')} ${word('\\n')} | grep -viE ${word('^(script|style)')} | sed ${strip} | wc -w`
            : sh`curl -sS --compressed -A ${word(userAgentOf(entry))} ${address} | tr ${word('\\n')} ${word(' ')} | tr ${word('<')} ${word('\\n')} | grep -viE ${word('^(script|style)')} | sed ${strip} | wc -w`,
        today: line`The audit counted ${count(page.raw_words)} ${wordsOf(page.raw_words)} in this page’s HTML response. This rough count leaves most script and style text out and keeps menus, headers and footers, which the audit leaves out, so it is somewhat higher; the exact check prints a closer count.`,
        after: line`A number higher by about the words the page gains: the audit counted ${count(page.rendered_words)} once rendered in a browser, ${count(gained)} more.`,
      },
      command:
        entry === null
          ? sh`curl -sSf --compressed ${address} | tr ${word('\\r\\n')} ${word('  ')} | tr ${word('<')} ${word('\\n')} | awk -v need=${int(need)} ${word(COUNT_WORDS)}`
          : sh`curl -sSf --compressed -A ${word(userAgentOf(entry))} ${address} | tr ${word('\\r\\n')} ${word('  ')} | tr ${word('<')} ${word('\\n')} | awk -v need=${int(need)} ${word(COUNT_WORDS)}`,
      expect: line`Prints its count of the words in the HTML response and exits 0 at ${count(need)} or more: ${percent(READABLE_FROM)}% of the ${count(page.rendered_words)} the audit counted once rendered (it counted ${count(page.raw_words)} without JavaScript). An error status does not pass. The command counts all text outside ${skipped} elements: its count differs a little from the audit’s, and a page with that much text outside its main content passes unfixed. The audit’s next check closes the fix sooner: once every rendered page of the template has more than ${percent(EMPTY_SHELL_LEAVES_ABOVE)}% of its rendered words in the HTML response.`,
      ua: entry?.token ?? null,
    };
  },
};
