import type { FaqItem } from './faq';

/*
 * `/ai-readiness-checker`'s title, description and questions: one copy, read by v1's page and by
 * its v2 page, so the two cannot print or declare different words.
 */

export const AI_READINESS_TITLE = 'Free AI Readiness Checker — Whole-Site Test';
export const AI_READINESS_DESCRIPTION =
  'Check whether ChatGPT, Claude, and Perplexity can find and read your website. A free, whole-site ' +
  'AI readiness score with the exact reasons and fixes.';

// Rendered BOTH as visible content and as the FAQPage JSON-LD, from this one source — Google
// requires the structured data to match what is on the page.
export const AI_READINESS_FAQ: readonly FaqItem[] = [
  {
    question: 'What is an AI readiness check?',
    answer:
      'It’s a test of whether AI systems — ChatGPT, Claude, Perplexity, and the crawlers behind them — can find, access, and read your website’s content. It covers crawler permissions, whether your content exists without JavaScript, machine-readable structure, and whether readable pages are linked so they can be reached.',
  },
  {
    question: 'What does my AI readiness score mean?',
    answer:
      'The 0–100 score measures discoverability: how much of your site AI crawlers are allowed to reach, can read without JavaScript, can parse for meaning, and can arrive at through links. The four components are weighted by impact, with content-without-JavaScript the heaviest at 40% — because a page AI can’t read fails regardless of everything else.',
  },
  {
    question: 'Does a good score mean AI will recommend my business?',
    answer:
      'No, and be wary of any tool that says otherwise. A good score means AI systems can read your site — which is the necessary first step. What they do with readable content depends on factors no auditor controls. A bad score, though, reliably means you’re invisible.',
  },
  {
    question: 'Which AI crawlers does it check?',
    answer:
      'The access matrix covers the major AI crawler tokens, including OpenAI’s, Anthropic’s, Perplexity’s, Google-Extended, Applebot-Extended, Meta’s, Amazon’s, and Common Crawl’s — and distinguishes retrieval crawlers (fetching pages to answer a live question) from training crawlers.',
  },
  {
    question: 'Is it really free?',
    answer:
      'Yes — the whole-site check, the score, and one complete fix, free forever, no signup. Paid plans exist for people who want every fix and client-ready reports; the check itself isn’t a teaser.',
  },
];
