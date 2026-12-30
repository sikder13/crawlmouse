import { LongformScreen } from './LongformScreen';

/**
 * `/about` on the long-form template: who makes Crawlmouse, what it does, and where to write. It
 * names the company and no person. What it does is Home's wording (`lib/v2/copy/home.ts`), its first
 * sentence reworded to stand without Home's headline; `app/about/page.test.tsx` holds the rest to it.
 */
export function AboutScreen() {
  return (
    <LongformScreen
      title="About Crawlmouse"
      intro={
        <>
          <p>
            Crawlmouse is made by <a href="https://nahltech.com">Nahl Technologies Inc.</a>, located
            in Indiana, USA.
          </p>
          <p>
            Crawlmouse crawls your site, shows you what each crawler got back, and keeps checking.
            We compare what a browser renders with what the crawler receives, page by page, and
            grade it. Mark the fix done and the site is re-checked.
          </p>
          <p>
            <a href="/contact">Contact</a>
          </p>
        </>
      }
    />
  );
}
