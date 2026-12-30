/**
 * robots-flip.lab.crawlmouse.com: robots.txt blocks OAI-SearchBot in odd UTC hours and allows it in
 * even ones. Every other crawler is allowed throughout. vercel.json rewrites the host here.
 */
export const HOST = 'robots-flip.lab.crawlmouse.com';
const HTML = 'text/html; charset=utf-8';
const PAGES = {
  '/': [
    'Willowmere Reading Room',
    'The Willowmere Reading Room is a quiet hall where neighbours gather to read, exchange books and discuss the stories they have finished. Our shelves hold travel diaries, gardening notes, poetry and histories of small towns. Visitors are welcome every weekday afternoon.',
  ],
  '/about/': [
    'About the reading room',
    'Volunteers opened the reading room in a former bakery on the corner of the market square. They repaired the wooden tables, built bookcases along the brick walls and still open the doors each week. Anyone may bring a book to share or take one home to read.',
  ],
  '/visit/': [
    'Visiting us',
    'The front entrance sits beside the old clock tower, a short walk from the bus station. Bicycles can be left in the courtyard, and the ground floor has a ramp for wheelchairs. Tea is served by the window, and the Saturday evening gathering has room for new readers.',
  ],
};

/** What the site answers for a path on a host at `now` (milliseconds since the epoch). */
export function answer({ host, path, now }) {
  if (host === HOST) {
    if (path === '/robots.txt') {
      const rule = new Date(now).getUTCHours() % 2 === 1 ? 'Disallow: /' : 'Allow: /';
      const body = [
        'User-agent: *',
        'Allow: /',
        '',
        'User-agent: OAI-SearchBot',
        rule,
        '',
        'Sitemap: https://' + HOST + '/sitemap.xml',
        '',
      ].join('\n');
      return { status: 200, type: 'text/plain; charset=utf-8', body };
    }
    if (path === '/sitemap.xml') {
      const urls = Object.keys(PAGES).map((p) => '<url><loc>https://' + HOST + p + '</loc></url>');
      const body =
        '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        urls.join('') +
        '</urlset>';
      return { status: 200, type: 'application/xml; charset=utf-8', body };
    }
    if (typeof path === 'string' && Object.hasOwn(PAGES, path)) {
      const [title, text] = PAGES[path];
      const links = Object.entries(PAGES)
        .filter(([p]) => p !== path)
        .map(([p, v]) => '<a href="' + p + '">' + (p === '/' ? 'Home' : v[0]) + '</a>')
        .join(' ');
      const body = [
        '<!doctype html><html lang="en"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
          title +
          '</title>',
        '<meta name="description" content="' + text.split('. ')[0] + '.">',
        '<link rel="canonical" href="https://' +
          HOST +
          path +
          '"></head><body><main><h1>' +
          title +
          '</h1>',
        '<p>' + text + '</p><nav>' + links + '</nav></main>',
        '<footer>Willowmere Reading Room is a fictional Crawlmouse QA test site. Nothing here is real.</footer>',
        '</body></html>',
      ].join('');
      return { status: 200, type: HTML, body };
    }
  }
  return {
    status: 404,
    type: HTML,
    body: '<!doctype html><html lang="en"><head><title>Not found</title></head><body><h1>Page not found</h1></body></html>',
  };
}

export default function handler(req, res) {
  const clean = (h) =>
    String(h ?? '')
      .toLowerCase()
      .split(':')[0];
  const own = clean(req.headers.host);
  const host = own === HOST ? own : clean(req.headers['x-forwarded-host']);
  const path = new URL(req.url, 'https://' + HOST).searchParams.get('path');
  const out = answer({ host, path, now: Date.now() });
  res.statusCode = out.status;
  res.setHeader('content-type', out.type);
  res.setHeader('cache-control', 'no-store');
  res.end(out.body);
}
