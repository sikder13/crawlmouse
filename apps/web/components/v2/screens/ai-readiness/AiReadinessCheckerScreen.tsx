import '../../../../styles/v2/tokens.css';
import Link from 'next/link';
import type { Route } from 'next';
import { TrackView } from '@/components/analytics/TrackView';
import { ReferralCapture } from '@/components/analytics/ReferralCapture';
import {
  AI_READINESS_DESCRIPTION,
  AI_READINESS_FAQ,
  AI_READINESS_TITLE,
} from '@/lib/seo/ai-readiness-checker';
import { JsonLd, faqLd, webPageLd } from '@/lib/seo/jsonld';
import { Button } from '../../Button';
import { PageShell } from '../../PageShell';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import { AuditForm } from '../home/AuditForm';
import styles from './AiReadinessCheckerScreen.module.css';

/**
 * `/ai-readiness-checker` on the v2 design (D2's v2-tools.html), drawn as the /check pages are: the
 * title, its line and v2's audit form, which starts a v2 check (`POST /api/checks`), then the
 * page's sections and its questions. The words, the links, the page-view event and the structured
 * data are v1's page's (`app/ai-readiness-checker/AiReadinessChecker.tsx`); the title, description
 * and questions are the one copy both read (`lib/seo/ai-readiness-checker.ts`).
 */
export function AiReadinessCheckerScreen() {
  return (
    <div className={styles.frame} data-v2-checker-frame="">
      <PageShell
        nav={MARKETING_NAV}
        actions={
          <Button variant="quiet" href={LOG_IN.href}>
            {LOG_IN.label}
          </Button>
        }
      >
        <div className={styles.checker} data-v2-checker="" data-v2-native="">
          {/* WebPage + FAQPage only. SoftwareApplication is emitted once, on the homepage. */}
          <JsonLd
            data={[
              webPageLd({
                name: AI_READINESS_TITLE,
                description: AI_READINESS_DESCRIPTION,
                path: '/ai-readiness-checker',
              }),
              faqLd(AI_READINESS_FAQ),
            ]}
          />
          <main className={styles.main}>
            <TrackView event="landing-view" />
            <ReferralCapture />

            <section className={styles.top}>
              <h1 className={styles.title}>AI Readiness Checker</h1>
              <p className={styles.lead}>
                Test whether AI can actually see your website. Paste your URL and Crawlmouse crawls
                your whole site the way AI crawlers do &mdash; no JavaScript, no mercy &mdash; then
                returns a 0&ndash;100 AI-Readiness score with the exact reasons behind it and what
                to fix. Free, no signup, and the same site gets the same score every time.
              </p>
              <div className={styles.formBox}>
                <AuditForm
                  fieldId="url"
                  label="Start an audit"
                  primary
                  start
                  className={styles.form}
                />
              </div>
            </section>

            <section className={styles.section}>
              <h2 className={styles.heading}>How it works</h2>
              <ol className={styles.steps}>
                <li>
                  <strong>Enter your URL.</strong> No account, no email. The check starts
                  immediately.
                </li>
                <li>
                  <strong>We crawl your whole site &mdash; not one page.</strong> The crawler reads
                  your site the way the bots behind ChatGPT, Claude, and Perplexity do: raw pages,
                  no JavaScript, following your internal links to see what&rsquo;s actually
                  reachable.
                </li>
                <li>
                  <strong>You get a score with reasons, not just a number.</strong> The 0&ndash;100
                  AI readiness score, what&rsquo;s holding it down, page by page, and a complete fix
                  in plain language.
                </li>
              </ol>
              <p>
                Most AI readiness tests scan a single URL against a checklist. A single page can
                pass every check while half the site sits unreachable or unreadable behind it
                &mdash; whole-site is the difference between a spot check and an answer.
              </p>
            </section>

            <section className={styles.section}>
              <h2 className={styles.heading}>What the check measures</h2>
              <p>
                Your score is built from four measured components, each weighted by how much it
                actually affects whether AI systems can use your site:
              </p>
              <p>
                <strong>Can AI read your content without JavaScript? (40% of the score.)</strong>{' '}
                The crawlers behind ChatGPT, Claude, and Perplexity don&rsquo;t run JavaScript
                &mdash; a Vercel/MERJ study of more than 500 million crawler visits found zero cases
                of it. If your pages only fill in after the browser does its work, AI sees a blank
                shell. This is the single biggest reason sites that rank fine on Google are{' '}
                <Link href={'/blog/can-ai-crawlers-see-javascript' as Route}>invisible to AI</Link>,
                and it&rsquo;s why it carries the most weight.
              </p>
              <p>
                <strong>Are AI crawlers allowed in? (25%.)</strong> We read your served robots.txt
                and build a per-crawler access matrix across the AI bots that matter &mdash; GPTBot,
                ClaudeBot, PerplexityBot, Google-Extended, Applebot-Extended, Meta&rsquo;s,
                Amazon&rsquo;s, and Common Crawl&rsquo;s &mdash; separating the crawlers that fetch
                pages to answer live questions from the ones that collect training data. We also
                tell you when an edge or CDN layer is detected that could override whatever
                robots.txt says: across the sites audited on Crawlmouse, roughly one in three has
                one. That layer became a lot more important when{' '}
                <Link href={'/blog/cloudflare-ai-crawler-defaults-september-15' as Route}>
                  Cloudflare changed its default AI-crawler settings on September 15
                </Link>
                .
              </p>
              <p>
                <strong>Is your content structured for machines? (20%.)</strong> Titles, headings,
                metadata, structured data &mdash; whether a machine reading the raw page can tell
                what it&rsquo;s about.
              </p>
              <p>
                <strong>Can readable pages actually be reached? (15%.)</strong> A readable page that
                nothing links to might as well not exist. The checker follows your internal links
                the way a crawler does and scores whether your content is reachable, not just
                present.
              </p>
              <p>
                On top of the score, the report checks whether you serve an llms.txt file and shows
                you <strong>What AI Sees</strong> &mdash; your page stripped to the raw text an AI
                crawler actually gets. That view tends to end arguments quickly.
              </p>
            </section>

            <section className={styles.section}>
              <h2 className={styles.heading}>What makes this checker different</h2>
              <p>
                Every other AI readiness test we&rsquo;ve found scans one page at a time, or asks
                chatbots &ldquo;was this brand mentioned?&rdquo; over and over. Page checkers are
                fast but can&rsquo;t see your site&rsquo;s structure &mdash; and structure is where
                content goes missing. Mention trackers measure the outcome, give a different answer
                every run, and can&rsquo;t tell you <em>why</em> you&rsquo;re not being read.
              </p>
              <p>
                Crawlmouse checks the whole site, returns the same score for the same site every
                time, and tells you the specific reason a page can&rsquo;t be found or read &mdash;
                then points at the fix. It measures discoverability honestly: no tool can promise
                you AI &ldquo;rankings,&rdquo; and this one doesn&rsquo;t pretend to.
              </p>
            </section>

            <section className={styles.section}>
              <h2 className={styles.heading}>What you get, free</h2>
              <p>
                The full crawl, the AI-Readiness score with all four components, the per-crawler
                access matrix, What AI Sees for your homepage, and one complete fix written in plain
                language. <Link href={'/pricing' as Route}>Pro</Link> adds every fix, the whole-site
                What AI Sees simulator, copy-paste fix packets, the llms.txt generator, CSV export,
                and reports you can put your own brand on &mdash; most useful if you&rsquo;re
                checking client sites.
              </p>
            </section>

            <section className={styles.section}>
              <h2 className={styles.heading}>Frequently asked questions</h2>
              <dl className={styles.faq}>
                {AI_READINESS_FAQ.map((f) => (
                  <div key={f.question}>
                    <dt>{f.question}</dt>
                    <dd>{f.answer}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </main>
        </div>
      </PageShell>
    </div>
  );
}
