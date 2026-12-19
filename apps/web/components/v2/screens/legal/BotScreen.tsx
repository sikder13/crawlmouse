import { FROM_ADDRESS, FROM_HEADER } from '@/lib/v2/help/pinned';
import { BOT_REQUESTS } from '@/lib/v2/help/bot-requests';
import { LongformScreen } from './LongformScreen';

/**
 * `/bot` on the long-form template, each section in its box. The words are v1's page's
 * (`app/bot/page.tsx`), in its order, and the requests are the one list both pages read
 * (`lib/v2/help/bot-requests.ts`), held to the worker's identities by `app/bot/page.test.tsx`.
 */
export function BotScreen() {
  return (
    <LongformScreen
      title="CrawlmouseBot"
      lead={
        <>
          Hi &mdash; if you&rsquo;re reading this, you probably saw <code>Crawlmouse/2.0</code> or{' '}
          <code>CrawlmouseBot</code> in your access logs.
        </>
      }
      sections={[
        {
          heading: 'What is it?',
          boxed: true,
          body: (
            <p>
              Crawlmouse is a free internal-linking grading service. When someone enters a URL on{' '}
              <a href="/">crawlmouse.com</a>, our bot crawls a small portion of that site (up to 500
              pages on the free tier) to build a map of internal links.
            </p>
          ),
        },
        {
          heading: 'How we crawl',
          boxed: true,
          body: (
            <>
              <ul>
                <li>
                  We obey <code>robots.txt</code> for page requests, site-file checks and crawler
                  tests. The list below says which requests do not depend on it.
                </li>
                <li>
                  Max 8 concurrent requests per host &mdash; we stay polite with bounded
                  concurrency, not aggressive bursts.
                </li>
                <li>We back off immediately on 429 (rate-limited) or 503 responses.</li>
                <li>HTTP only, no headless browser, no cookie persistence.</li>
              </ul>
              <h3>The requests we send</h3>
              <ul>
                {BOT_REQUESTS.map((r) => (
                  <li key={r.what}>
                    <div>{r.what}</div>
                    <div>
                      User-Agent: {r.agent}
                      {r.agent && r.code ? ' ' : null}
                      {r.code ? <code>{r.code}</code> : null}
                    </div>
                    <div>
                      {r.from ? (
                        <code>
                          {FROM_HEADER}: {FROM_ADDRESS}
                        </code>
                      ) : (
                        `No ${FROM_HEADER} header.`
                      )}
                    </div>
                    <div>
                      {r.obeysRobots ? 'Obeys robots.txt.' : 'Does not depend on robots.txt.'}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ),
        },
        {
          heading: 'Block us?',
          boxed: true,
          body: (
            <>
              <p>
                Add this to your <code>robots.txt</code>:
              </p>
              <pre>{`User-agent: CrawlmouseBot
Disallow: /`}</pre>
            </>
          ),
        },
        {
          heading: 'Takedown a report about your site',
          boxed: true,
          body: (
            <p>
              We don&rsquo;t generate public reports without explicit domain-ownership verification.
              If you found one anyway, send the public URL plus a quick description to{' '}
              <code>takedown@crawlmouse.com</code>.
            </p>
          ),
        },
      ]}
    />
  );
}
