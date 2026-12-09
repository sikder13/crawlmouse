/**
 * The running page's parts that note 031 names and the words that come from a rule, not from the file:
 * the email ask's form (fix 3) and how long an audit without an email can be read.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ANONYMOUS_EXPIRY_HOURS } from '../../../../lib/v2/pipeline/anonymous-expiry';
import { INITIAL_STATE } from '../../../../lib/v2/progress';
import { LEAVE_WORDS, LiveCrawlScreen, type LiveControls } from './CrawlScreen';

const css = readFileSync(join(__dirname, 'CrawlScreen.module.css'), 'utf8');
/** The declarations of the first rule whose selector is exactly `selector`. */
const rule = (selector: string): Record<string, string> => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d && !d.startsWith('/*'))
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
};

const live: LiveControls = {
  onCancel: () => undefined,
  cancelling: false,
  sendEmail: async () => 'stored',
  emailDoes: 'Said under the field.',
  notices: [],
};

describe('the email ask (note 031, fix 3)', () => {
  it('wraps: the field takes the card’s width and the button goes under it, 10px apart', () => {
    expect(rule('.askForm')).toMatchObject({ display: 'flex', 'flex-wrap': 'wrap', gap: '10px' });
    expect(rule('.askField')).toMatchObject({ flex: '1 1 180px' });
    // The form has no rule under a media query that undoes the wrap.
    const queries = css.split('@media').slice(1);
    for (const q of queries) expect(q.slice(0, q.indexOf('\n}'))).not.toMatch(/\.askForm\s*{/);
  });

  it('is drawn with the field before the button, inside one form', () => {
    const html = renderToStaticMarkup(
      <LiveCrawlScreen
        source={{ subscribe: () => () => undefined, getState: () => INITIAL_STATE }}
        context={{ domain: 'shop.example', crawlers: [] }}
        resultHref="/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        live={live}
      />,
    );
    const form = /<form[^>]*>[\s\S]*?<\/form>/.exec(html)![0];
    expect(form.indexOf('type="email"')).toBeGreaterThan(-1);
    expect(form.indexOf('type="email"')).toBeLessThan(form.lastIndexOf('>Email me the result<'));
  });
});

describe('if you leave this page', () => {
  it('says how long the result can be read from the product’s own rule, counted from the request', () => {
    expect(LEAVE_WORDS).toContain(
      `for ${ANONYMOUS_EXPIRY_HOURS} hours after the audit was requested`,
    );
    // The file's "after it finishes" is not the rule: the clock starts at the request.
    expect(LEAVE_WORDS).not.toContain('after it finishes');
  });
});
