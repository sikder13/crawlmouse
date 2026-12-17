import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES } from '../../fixtures';
import { resultView } from '../result';
import { nojsView } from './nojs';
import { asFirstSeen, edited } from './test-helpers';

const view = (name: (typeof FIXTURE_NAMES)[number], edit?: Parameters<typeof edited>[1]) => {
  const { d, id } = edited(name, edit);
  return nojsView(d, id, { asFirstSeen: asFirstSeen(name) });
};

describe('nojsView: the headline', () => {
  it('names the thin template and the range its measured pages keep', () => {
    const v = view('bad-site');
    expect(v.headline.title).toBe(
      'Your product template keeps 11–12% of its text without JavaScript.',
    );
    expect(v.headline.pill).toEqual({ state: 'warn', label: '31% site-wide' });
    expect(v.headline.body).toBe(
      'OAI-SearchBot, ChatGPT-User, Claude-SearchBot and ClaudeBot read the HTML your server sends and do not run scripts; PerplexityBot and GPTBot would too, once they get in. On the two product pages measured, that HTML holds 134 and 121 words; a browser renders 1,120 and 1,084. All 158 product pages share the template. The homepage, collections and blog are fine, so this is one template, not a site-wide problem. Measured 25 Oct 2026 at 02:33 UTC.',
    );
  });

  // Q1 r4 #4: with forty page groups the headline named every fine one.
  it('names three fine templates and counts the rest on a site with many page groups', () => {
    const v = view('bad-site', (c) => {
      const t = c.coverage!.templates;
      const fine = t.find((x) => x.template_key !== 'product') ?? t[0]!;
      for (let i = 0; i < 30; i++) {
        t.push({ ...fine, template_key: `gift-${i}`, label: `/collections/gift-${i}` });
        // Read by every crawler as the template it copies, so every template is still read.
        for (const cr of c.crawlers) {
          const seen = cr.by_template.find((x) => x.template_key === fine.template_key);
          if (seen) cr.by_template.push({ ...seen, template_key: `gift-${i}` });
        }
      }
    });
    expect(v.headline.body).not.toContain('gift-3');
    expect(v.headline.body).toContain(
      'The homepage, collections, blog and 30 other templates are fine, so this is one template',
    );
  });

  it('reads the range from the rows, not the copy', () => {
    const v = view('bad-site', (_, d) => {
      d.page_results.find((p) => p.url.endsWith('/alpine-stove'))!.without_js!.text_share = 0.05;
    });
    expect(v.headline.title).toBe(
      'Your product template keeps 5–12% of its text without JavaScript.',
    );
  });

  it('says every template ships its text when none is thin', () => {
    const v = view('clean-site');
    expect(v.headline.title).toBe('Every template ships its text without JavaScript.');
    expect(v.headline.pill).toEqual({ state: 'ok', label: '98% site-wide' });
  });

  it('says the share was measured with a browser where the edge blocks all automation', () => {
    const v = view('challenged-site');
    expect(v.headline.title).toBe('71% of the text is in the HTML before JavaScript runs.');
    expect(v.headline.body).toMatch(
      /^The site’s edge blocks all automation from our published IPs/,
    );
  });
});

describe('nojsView: tiles, rows and the measured set', () => {
  it('reads the tiles from the check and the rows', () => {
    expect(view('bad-site').tiles).toEqual([
      { label: 'Text without JavaScript, site', value: '31%', note: null },
      { label: 'Product pages sharing the template', value: '158', note: null },
      { label: 'Words on /products/ridge-2p', value: '134 raw · 1,120 rendered', note: null },
      { label: 'Pages measured', value: '50 of 214', note: null },
    ]);
  });

  it('lists the sampled pages with a measurement, in template order', () => {
    const v = view('bad-site');
    expect(
      v.rows.map((r) => [r.path, r.section, r.raw, r.rendered, r.share, r.status.label]),
    ).toEqual([
      ['/', 'Homepage', '612', '651', '94%', 'readable'],
      ['/collections/tents', 'Collections · 42', '488', '554', '88%', 'readable'],
      ['/products/ridge-2p', 'Products · 158', '134', '1,120', '12%', 'empty shell'],
      ['/products/alpine-stove', 'Products · 158', '121', '1,084', '11%', 'empty shell'],
      ['/blog/winter-camping', 'Blog · 13', '1,902', '1,960', '97%', 'readable'],
    ]);
    expect(v.rows[2]!.status.state).toBe('bad');
  });

  it('says the measured set in FACTS’ words, and how much of it the record holds', () => {
    const v = view('bad-site');
    expect(v.measuredSet).toBe(
      '50 pages (at most 50), chosen across every template, measured without JavaScript; every page, up to 500 pages a run, with Pro (10 full renders a month; Agency 30).',
    );
    expect(v.recordLine).toBe('5 of the 50 measured pages are in this record.');
    expect(view('clean-site').measuredSet).toBe('Every page was measured without JavaScript.');
    expect(view('challenged-site').recordLine).toBe(
      '0 of the 12 measured pages are in this record.',
    );
  });

  it('opens on the thin template’s first page, with the server’s HTML beside the rendered page', () => {
    const v = view('bad-site');
    expect(v.initial).toBe('https://example-outfitter.com/products/ridge-2p');
    const e = v.rows[2]!.evidence!;
    expect(e.title).toBe('Evidence · /products/ridge-2p · 02:33:41 UTC');
    expect(e.raw).toBe('<title>Ridge 2P Tent – Example Outfitter</title>\n\n134 words.');
    expect(e.rendered).toBe(
      'Ridge 2P Tent · $329 Two-person, three-season backpacking tent.\n\n1,120 words.',
    );
    expect(v.rows[0]!.evidence).toBeNull();
    expect(v.missing).toBe(
      'This record holds 8 of the 408 responses the audit kept, and this page’s are not among them.',
    );
  });
});

describe('nojsView: pages read at the render cap (CTO notes 040.2 and 044.4)', () => {
  const capped = (cap: { pages: number; of: number; cap_ms: number }) =>
    view('bad-site', (c) => {
      c.without_js!.reached_render_cap = cap;
    });

  it('says how many of the rendered pages behind the share reached the cap', () => {
    expect(capped({ pages: 2, of: 8, cap_ms: 5000 }).capLine).toBe(
      'Could not confirm 2 of the 8 rendered pages behind this share: they reached the 5 s render limit and were read as they stood, possibly still loading.',
    );
  });

  it('reports a timeout as uncertainty with the pages it affects (S-08)', () => {
    const line = capped({ pages: 22, of: 25, cap_ms: 5000 }).capLine!;
    expect(line).toMatch(/^Could not confirm 22 of the 25 rendered pages/);
    expect(line).not.toMatch(/missing|rebuild/i);
  });

  it('renders each number from the record', () => {
    expect(capped({ pages: 1234, of: 2000, cap_ms: 7500 }).capLine).toBe(
      'Could not confirm 1,234 of the 2,000 rendered pages behind this share: they reached the 7.5 s render limit and were read as they stood, possibly still loading.',
    );
    expect(capped({ pages: 1, of: 1, cap_ms: 15000 }).capLine).toBe(
      'Could not confirm 1 of the 1 rendered page behind this share: it reached the 15 s render limit and was read as it stood, possibly still loading.',
    );
  });

  it('is absent when no page reached it, and when the check holds no count', () => {
    expect(capped({ pages: 0, of: 8, cap_ms: 5000 }).capLine).toBeNull();
    const plain = view('bad-site');
    expect(plain.capLine).toBeNull();
    expect(view('built-site').capLine).toBeNull();
  });

  it('is absent when the check has no share', () => {
    const v = view('bad-site', (c) => {
      c.without_js = null;
    });
    expect(v.headline.title).toBe('Text without JavaScript was not measured in this audit.');
    expect(v.capLine).toBeNull();
  });

  it('changes nothing else on the page', () => {
    const { capLine: a, ...plain } = view('bad-site');
    const { capLine: b, ...flagged } = capped({ pages: 2, of: 8, cap_ms: 5000 });
    expect(a).toBeNull();
    expect(b).not.toBeNull();
    expect(flagged).toEqual(plain);
  });
});

describe('nojsView: fixes and the keep bar', () => {
  it('says there is no Pro fix here and names the other free fixes from the data', () => {
    const v = view('bad-site');
    expect(v.fixes.summary).toBe('1 open');
    expect(v.fixesNote).toBe(
      'No Pro-only fixes in this section. The three free fixes of this audit are this one, let GPTBot and PerplexityBot through Cloudflare in Crawler access, and link the 7 orphan pages from their collections in Structure.',
    );
  });

  it('asks to keep the audit in the thin template’s words', () => {
    expect(view('bad-site').keep).toEqual({
      title:
        'Keep this audit: an email when the product template starts shipping its text, and every fix for 14 days.',
      sub: 'One email creates a free account that re-checks monthly, with 14 days of Pro to start, including CSV and PDF export. Otherwise this page expires 26 Oct, 02:34 UTC.',
    });
    expect(view('challenged-site').keep).toBeNull();
  });

  it('draws the door’s coverage line from the sample', () => {
    expect(view('bad-site').coverage).toEqual({ tested: 50, total: 214, groups: 4 });
  });
});

describe('nojsView: which templates arrive empty, by the one shared rule', () => {
  const blockAll = (c: import('@crawlmouse/types/v2').Check) => {
    for (const x of c.crawlers.filter((k) => k.group !== 'search_engine')) {
      x.verdict = 'blocked_by_ua_rule';
      x.by_template = x.by_template.map((t) => ({ ...t, verdict: 'blocked_by_ua_rule' }));
    }
  };

  it('does not say every template ships its text when no AI crawler got in', () => {
    const { d, id } = edited('bad-site', blockAll);
    const v = nojsView(d, id, { asFirstSeen: true });
    // The measured product pages are empty shells, so the template is named without a verdict.
    expect(v.headline.title).toBe(
      'Your product template keeps 11–12% of its text without JavaScript.',
    );
    expect(v.headline.body).toContain('Not every template was read by an AI crawler');
    expect(JSON.stringify(v)).not.toContain('Every template ships');
    const door = resultView(d, id, { map: { nodes: [], positions: {} }, asFirstSeen: true })
      .doors[1]!;
    expect(door.body).toBe(
      'Your product template keeps 11–12% of its text without JavaScript. Homepage, collections and blog are fine.',
    );
  });

  it('says the share, measured with a browser, when no AI crawler got in and no page names a template', () => {
    const { d, id } = edited('bad-site', (c, data) => {
      blockAll(c);
      for (const p of data.page_results.filter((r) => r.check_id === c.id && r.without_js)) {
        p.without_js!.state = 'readable';
      }
    });
    const v = nojsView(d, id, { asFirstSeen: true });
    expect(v.headline.title).toBe('31% of the text is in the HTML before JavaScript runs.');
    expect(JSON.stringify(v)).not.toContain('Every template ships');
    const door = resultView(d, id, { map: { nodes: [], positions: {} }, asFirstSeen: true })
      .doors[1]!;
    expect(door.body).toMatch(/^Measured with a rendering browser/);
  });

  it('names the same thin templates as the Result door when a kept-out crawler reads one', () => {
    // GPTBot is kept out overall but read product pages in full, so the verdicts name no template;
    // the measured product pages are empty shells at a 31% site share, so both screens name it
    // (CTO note 062: before, both said every template ships its text).
    const { d, id } = edited('bad-site', (c) => {
      c.crawlers
        .find((x) => x.ua === 'GPTBot')!
        .by_template.find((t) => t.template_key === '/products/{slug}')!.verdict = 'allowed';
    });
    const v = nojsView(d, id, { asFirstSeen: true });
    const door = resultView(d, id, { map: { nodes: [], positions: {} }, asFirstSeen: true })
      .doors[1]!;
    expect(v.headline.title).toBe(
      'Your product template keeps 11–12% of its text without JavaScript.',
    );
    expect(door.body).toBe(
      'Your product template keeps 11–12% of its text without JavaScript. Homepage, collections and blog are fine.',
    );
  });
});

describe('nojsView: a template no AI crawler read', () => {
  it('claims no template ships its text when one of them went unread', () => {
    const { d, id } = edited('bad-site', (c) => {
      for (const x of c.crawlers.filter((k) => k.group !== 'search_engine')) {
        x.by_template = x.by_template.map((t) =>
          t.template_key === '/products/{slug}'
            ? { ...t, verdict: 'disallowed_by_robots' }
            : { ...t, verdict: 'allowed' },
        );
      }
    });
    const v = nojsView(d, id, { asFirstSeen: true });
    // The unread template's measured pages are empty shells, so it is named from them.
    expect(v.headline.title).toBe(
      'Your product template keeps 11–12% of its text without JavaScript.',
    );
    expect(v.headline.body).toContain('Not every template was read by an AI crawler');
    expect(JSON.stringify(v)).not.toContain('Every template ships');
  });
});

/**
 * The production checks read on 5 Dec 2026 held the untagged control's responses and no
 * `browser_rendering` row (finding f-nojs-kept-no-response).
 * The page's rendered count comes from the render step, on `page_results[].without_js`.
 */
describe('nojsView: a page whose server response was kept and whose browser text was not', () => {
  const RIDGE = 'https://example-outfitter.com/products/ridge-2p';
  const asProduction = (keepControl: boolean) =>
    view('bad-site', (c, d) => {
      d.access_tests = d.access_tests.filter(
        (t) =>
          t.check_id !== c.id ||
          (t.source_ip_class !== 'browser_rendering' &&
            (keepControl || t.identity_role !== 'control')),
      );
      d.withheld = d.withheld.filter((w) => w.check_id !== c.id);
      const control = d.access_tests.find(
        (t) => t.check_id === c.id && t.page_url === RIDGE && t.identity_role === 'control',
      );
      if (control) control.tested_at = '2026-10-25T02:33:07Z';
    });

  it('shows what the server sent, and in place of the browser side a sentence with its count', () => {
    const v = asProduction(true);
    const row = v.rows.find((r) => r.id === RIDGE)!;
    expect(row.evidence).toEqual({
      title: 'Evidence · /products/ridge-2p · 02:33:07 UTC',
      caption: 'left, what the server sent · right, what the audit kept of what a browser shows',
      raw: '<title>Ridge 2P Tent – Example Outfitter</title>\n\n134 words.',
      rendered: null,
      browserNote:
        'A browser showed 1,120 words; the audit counted them but does not keep a browser’s text.',
    });
    expect(v.initial).toBe(RIDGE);
  });

  it('reads the browser’s count from the page’s rendered words, not from copy', () => {
    const noteFor = (words: number) =>
      view('bad-site', (c, d) => {
        d.access_tests = d.access_tests.filter((t) => t.source_ip_class !== 'browser_rendering');
        d.page_results.find(
          (p) => p.check_id === c.id && p.url === RIDGE,
        )!.without_js!.rendered_words = words;
      }).rows.find((r) => r.id === RIDGE)!.evidence!.browserNote;
    expect(noteFor(1)).toBe(
      'A browser showed 1 word; the audit counted it but does not keep a browser’s text.',
    );
    expect(noteFor(2077)).toBe(
      'A browser showed 2,077 words; the audit counted them but does not keep a browser’s text.',
    );
    expect(noteFor(0)).toBe('A browser showed no words; the audit does not keep a browser’s text.');
  });

  it('keeps one sentence, true for that case, when neither response was kept', () => {
    const v = asProduction(false);
    expect(v.rows.find((r) => r.id === RIDGE)!.evidence).toBeNull();
    expect(v.missing).toBe('The audit kept no response for this page.');
  });

  it('does not take the tagged canary’s response for the server’s untagged one', () => {
    // The canary is also stored with no crawler `ua` and sent from Fly; only its role tells it apart.
    const v = view('bad-site', (c, d) => {
      const control = d.access_tests.find(
        (t) => t.check_id === c.id && t.page_url === RIDGE && t.identity_role === 'control',
      )!;
      d.access_tests.push({
        ...control,
        id: 'canary-on-home',
        page_url: 'https://example-outfitter.com/',
        identity_role: 'canary',
        tagged: true,
      });
    });
    expect(v.rows.find((r) => r.path === '/')!.evidence).toBeNull();
  });

  it('still shows both sides where the record holds the browser’s response', () => {
    const e = view('bad-site').rows.find((r) => r.id === RIDGE)!.evidence!;
    expect(e.caption).toBe(
      'left, what the server sent · right, what a browser shows after scripts run',
    );
    expect(e.rendered).toBe(
      'Ridge 2P Tent · $329 Two-person, three-season backpacking tent.\n\n1,120 words.',
    );
    expect(e.browserNote).toBeNull();
  });
});
