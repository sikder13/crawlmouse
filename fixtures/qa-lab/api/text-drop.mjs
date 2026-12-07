/**
 * The text-drop lab site: a small library of guides whose guide template serves its text in the HTML
 * in one UTC hour and fills it in with JavaScript in the next, so a check in an even hour and a re-check
 * in the following odd hour show the alert rule "Text without JavaScript drops more than 10 points"
 * firing on a real site (CTO notes 106, 107). `vercel.json` rewrites `text-drop.lab.crawlmouse.com` here.
 *
 *   an even UTC hour (hours since 1970-01-01): every page is plain HTML, the six guides included, so
 *     the text without JavaScript is the whole page.
 *   an odd UTC hour: each guide keeps its heading, its own one-paragraph introduction and its links in
 *     the HTML, and its four body paragraphs move into an inline script that writes them into an empty
 *     element when the page runs. The introduction keeps each guide a graded page of its own (above the
 *     thin floor, and unlike its siblings), so the guides' low share without JavaScript counts in the
 *     site's share, and the render step reads the guide template as an empty shell.
 *
 * Everything else is the same in both hours: the home page, the guides index, the about page, every
 * link, every title, the sitemap and robots.txt. The body paragraphs the script writes are the even
 * hour's, word for word. scripts/qa/text-drop-lab.test.ts reads both hours through the engine's own
 * extractor, classifier, render reader, Readable point and rendered-template detector.
 * Pages are built from fixed tables; this module imports no file-system API.
 */
export const HOSTS = { textDrop: 'text-drop.lab.crawlmouse.com' };
const HOST = HOSTS.textDrop;
const HOUR_MS = 60 * 60 * 1000;

/** Whether the guide template fills its body with JavaScript at `ms`: in an odd UTC hour. */
export const shellAt = (ms) => Math.floor(ms / HOUR_MS) % 2 === 1;

/** The id of the element the odd hour's script fills. */
export const BODY_ID = 'guide-body';

const NAME = 'Fernhollow Tool Library';
const FOOTER = `${NAME} · A fictional library: a Crawlmouse QA test site. Nothing here is real.`;

const GUIDES = [
  {
    slug: 'sharpening-a-chisel',
    title: 'Sharpening a chisel',
    intro:
      'Borrowed chisels come back dull more often than anything else on the shelf, so this guide walks through getting a working edge back with the stones the library lends.',
    words: ['flat back', 'bevel', 'honing guide', 'burr', 'strop', 'secondary bevel'],
  },
  {
    slug: 'choosing-a-hand-saw',
    title: 'Choosing a hand saw',
    intro:
      'The library keeps rip saws, crosscut saws and a pair of fine dovetail saws, and members ask every week which one suits the job they have planned for the weekend.',
    words: ['tooth count', 'set', 'kerf', 'rip cut', 'crosscut', 'saw bench'],
  },
  {
    slug: 'caring-for-a-cordless-drill',
    title: 'Caring for a cordless drill',
    intro:
      'Cordless drills are the most borrowed tool we lend, and most of the repairs we pay for start with a battery left flat in a hot car or a chuck tightened with pliers.',
    words: ['battery', 'chuck', 'clutch', 'torque setting', 'charger', 'drill bit'],
  },
  {
    slug: 'using-a-wood-plane',
    title: 'Using a wood plane',
    intro:
      'A bench plane rewards a little setup before the first stroke, and this guide covers what the volunteers check on every plane before it goes back out on loan.',
    words: ['iron', 'chip breaker', 'mouth', 'sole', 'shaving', 'grain direction'],
  },
  {
    slug: 'measuring-and-marking',
    title: 'Measuring and marking',
    intro:
      'Most cuts that go wrong were marked wrong first, so before borrowing a saw it is worth ten minutes with a square, a marking gauge and a sharp pencil or knife.',
    words: [
      'try square',
      'marking gauge',
      'knife line',
      'reference face',
      'tape measure',
      'story stick',
    ],
  },
  {
    slug: 'returning-tools-clean',
    title: 'Returning tools clean',
    intro:
      'Every tool goes out clean and is checked on its way back in, and a few habits at home make that check quick for the volunteer and free for the member.',
    words: ['sawdust', 'rust', 'light oil', 'blade guard', 'cord', 'carry case'],
  },
];

/** A guide's four body paragraphs: the same words in both hours, in the HTML or written by the script. */
const body = (g) => [
  `Start with the ${g.words[0]}. It is the part members skip most often, and the one the volunteers find first when a tool comes back to the desk with a note saying it no longer works as it should.`,
  `Then look at the ${g.words[1]} and the ${g.words[2]}. Take them one at a time, check each against the photographs pinned beside the lending desk, and stop to ask if anything looks different from them.`,
  `The ${g.words[3]} and the ${g.words[4]} come next. Neither needs special tools, only patience and good light, and both are much easier to get right on a bench than on the floor of a garage.`,
  `Finish with the ${g.words[5]}. When it is done, write the date on the loan card, so the next member knows the tool was looked after and the volunteers know when it should be checked again.`,
];

/** The pages: home, the guides index, the six guides and an about page. */
function pageOf(path) {
  if (path === '/') {
    return {
      title: NAME,
      paragraphs: [
        `${NAME} lends hand tools and power tools to its members, and writes short guides on using them well and bringing them back in good order.`,
        'Each guide covers one tool or one habit, written by the volunteers who check the tools in and out.',
      ],
      links: [
        { href: '/guides/', text: 'All guides' },
        { href: '/about/', text: 'About the library' },
        ...GUIDES.slice(0, 3).map((g) => ({ href: `/guides/${g.slug}/`, text: g.title })),
      ],
    };
  }
  if (path === '/guides/') {
    return {
      title: 'Guides',
      paragraphs: [
        'Every guide the volunteers have written, in the order they were written. Each one is short enough to read at the lending desk.',
      ],
      links: [
        { href: '/', text: 'Library home' },
        ...GUIDES.map((g) => ({ href: `/guides/${g.slug}/`, text: g.title })),
      ],
    };
  }
  if (path === '/about/') {
    return {
      title: 'About the library',
      paragraphs: [
        'A members’ tool library run by volunteers from a workshop behind the community hall, open three evenings a week and on Saturday mornings.',
        'Membership is by yearly subscription, and every tool is checked on its way out and on its way back in.',
      ],
      links: [
        { href: '/', text: 'Library home' },
        { href: '/guides/', text: 'Read the guides' },
      ],
    };
  }
  const i = GUIDES.findIndex((g) => path === `/guides/${g.slug}/`);
  if (i === -1) return null;
  const g = GUIDES[i];
  const next = GUIDES[(i + 1) % GUIDES.length];
  return {
    title: g.title,
    guide: g,
    paragraphs: [g.intro],
    body: body(g),
    links: [
      { href: '/guides/', text: 'More guides' },
      { href: `/guides/${next.slug}/`, text: next.title },
    ],
  };
}

/** Every page's path, the home page first. */
export const paths = () => ['/', '/guides/', ...GUIDES.map((g) => `/guides/${g.slug}/`), '/about/'];

const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The body paragraphs as HTML, as the even hour serves them and the odd hour's script writes them. */
export const bodyHtml = (paragraphs) => paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n');

/**
 * The odd hour's script: it writes the body into the empty element. `<` is escaped in the JSON so no
 * paragraph can close the script element.
 */
export const fillScript = (html) =>
  `document.getElementById(${JSON.stringify(BODY_ID)}).innerHTML = ${JSON.stringify(html).replace(/</g, '\\u003c')};`;

function render(path, now) {
  const page = pageOf(path);
  const links = page.links.map((l) => `<li><a href="${l.href}">${esc(l.text)}</a></li>`).join('');
  const shell = page.body !== undefined && shellAt(now);
  const bodyPart =
    page.body === undefined
      ? ''
      : shell
        ? `<div id="${BODY_ID}"></div>\n<script>${fillScript(bodyHtml(page.body))}</script>\n`
        : `<div id="${BODY_ID}">\n${bodyHtml(page.body)}\n</div>\n`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)} | ${esc(NAME)}</title>
<meta name="description" content="${esc(page.paragraphs[0])}">
<link rel="canonical" href="https://${HOST}${path}">
</head>
<body>
<header><a href="/">${esc(NAME)}</a></header>
<main>
<h1>${esc(page.title)}</h1>
${page.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}
${bodyPart}<nav aria-label="More from the library"><ul>${links}</ul></nav>
</main>
<footer>${esc(FOOTER)}</footer>
</body>
</html>
`;
}

const HTML = 'text/html; charset=utf-8';
const NOT_FOUND =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head>' +
  '<body><h1>Page not found</h1><p>There is no page at this address.</p></body></html>\n';

/** What the site answers for a path on a host at `now`. Anything but the text-drop host is a 404. */
export function answer({ host, path, now }) {
  if (host !== HOST || typeof path !== 'string')
    return { status: 404, type: HTML, body: NOT_FOUND };
  if (path === '/robots.txt') {
    return {
      status: 200,
      type: 'text/plain; charset=utf-8',
      body: `User-agent: *\nAllow: /\n\nSitemap: https://${HOST}/sitemap.xml\n`,
    };
  }
  if (path === '/sitemap.xml') {
    const urls = paths().map((p) => `  <url><loc>https://${HOST}${p}</loc></url>`);
    return {
      status: 200,
      type: 'application/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
    };
  }
  if (!paths().includes(path)) return { status: 404, type: HTML, body: NOT_FOUND };
  return { status: 200, type: HTML, body: render(path, now) };
}

/** The host the request was made to: `host` when it is this site's, else `x-forwarded-host`. */
export function hostOf(headers) {
  const clean = (h) =>
    String(h ?? '')
      .toLowerCase()
      .split(':')[0];
  const host = clean(headers?.host);
  return host === HOST ? host : clean(headers?.['x-forwarded-host']);
}

export default function handler(req, res) {
  const path = new URL(req.url, `https://${HOST}`).searchParams.get('path');
  const out = answer({ host: hostOf(req.headers), path, now: Date.now() });
  res.statusCode = out.status;
  res.setHeader('content-type', out.type);
  // The guides change with the UTC hour, so no cache may hold a page across one.
  res.setHeader('cache-control', 'no-store');
  res.end(out.body);
}
