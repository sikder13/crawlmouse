/**
 * The three `/check` pages as data (CC-29 D8): the copy of `lib/v2/copy/check-pages.ts`, with the
 * sentences that state what the sample audit measured built from the bad-site fixture's first audit,
 * the one the home replays. The crawlers the grade counts come from that check's crawler rows, what
 * each OpenAI crawler does from the engine's crawler list (`AI_BOT_REGISTRY`), and the crawlers the
 * JavaScript guide names from `JS_GUIDE_CRAWLERS`, so none is typed here.
 */
import { AI_BOT_REGISTRY } from '@crawlmouse/engine';
import { GATES } from '../../entitlement-v2';
import {
  CHECK_COPY,
  CHECK_DATA_COPY,
  FUNNEL,
  JS_GUIDE_CRAWLERS,
  checkPath,
  type CheckQuestion,
  type Paragraph,
} from '../copy/check-pages';
import { ALL_SHOWN, isSoon, soonSuffix, type Features } from '../features';
import { findCheck, fixture } from '../fixtures';
import { listOf } from '../format';
import { stateAt } from '../progress';
import { CHECKS, recording } from '../recordings';
import { capitalise, count } from '../words';
import { homeView } from './home';
import { mapDrawing } from './map';

export type CheckPageBlock =
  | ({ kind: 'paragraph' } & Paragraph)
  | {
      kind: 'table';
      label: string;
      columns: string[];
      rows: { key: string; cells: string[] }[];
      sources: readonly string[];
    };

export interface CheckPageView {
  question: CheckQuestion;
  canonical: string;
  h1: string;
  sub: string;
  heroNote: string;
  heading: string;
  blocks: CheckPageBlock[];
  closing: string;
  formLabel: string;
}

/** The OpenAI crawlers the audit tests, in the order the gptbot page discusses them. */
const OPENAI = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User'] as const;

const SOON_SENTENCES = {
  nojs: 'Per-page figures without JavaScript are coming soon.',
  ai_letter: 'The AI readability grade is coming soon.',
} as const;

/** " …coming soon." while the switch marks the feature so. */
const soonSentence = (features: Features, f: keyof typeof SOON_SENTENCES) =>
  isSoon(features, f) ? ` ${SOON_SENTENCES[f]}` : '';

const paragraph = (p: Paragraph): CheckPageBlock => ({ kind: 'paragraph', ...p });

function exampleCheck() {
  const d = fixture('bad-site');
  return { d, check: findCheck(d, CHECKS.badFirstAudit) };
}

function gptbotBlocks(features: Features): CheckPageBlock[] {
  const { check } = exampleCheck();
  const [p1, ...rest] = CHECK_COPY.gptbot.paragraphs;
  const t = CHECK_DATA_COPY.openAiTable;
  // Without the AI readability letter (Goal 1 switch), no sentence or column names the grade.
  const grade = features.ai_letter;
  const rows = OPENAI.map((ua) => {
    const crawler = check.crawlers.find((c) => c.ua === ua);
    const bot = AI_BOT_REGISTRY.find((b) => b.token === ua);
    if (!crawler || !bot) throw new Error(`The check pages need ${ua} in the check and the list`);
    return {
      key: ua,
      cells: grade ? [ua, bot.note, crawler.scored ? t.counted : t.notCounted] : [ua, bot.note],
    };
  });
  const scored = check.crawlers.filter((c) => c.scored).map((c) => c.ua);
  return [
    paragraph(p1!),
    {
      kind: 'table',
      label: t.label,
      columns: grade
        ? [t.crawler, t.does, `${t.grade}${soonSuffix(isSoon(features, 'ai_letter'))}`]
        : [t.crawler, t.does],
      rows,
      sources: CHECK_DATA_COPY.openAiSources,
    },
    ...(grade
      ? [
          paragraph({
            text: `${CHECK_DATA_COPY.scored(listOf(scored))}${soonSentence(features, 'ai_letter')}`,
            sources: CHECK_DATA_COPY.scoredSources,
          }),
        ]
      : []),
    ...rest.map(paragraph),
  ];
}

function javascriptBlocks(features: Features): CheckPageBlock[] {
  const { d } = exampleCheck();
  const { withoutJs: w } = homeView(d, CHECKS.badFirstAudit, {
    map: mapDrawing('bad-site'),
    end: stateAt(recording('bad-site').events, Infinity),
  });
  const [p1, p2, p3] = CHECK_COPY.javascript.paragraphs;
  return [
    paragraph({
      text: CHECK_DATA_COPY.noJs(listOf(JS_GUIDE_CRAWLERS)),
      sources: CHECK_DATA_COPY.noJsSources,
    }),
    paragraph(p1!),
    paragraph(p2!),
    // The sample's per-page figure is the without-JavaScript measurement (Goal 1 row 4).
    ...(features.nojs
      ? [
          paragraph({
            text: `${CHECK_DATA_COPY.example({
              path: w.path,
              browser: count(w.browserWords),
              bot: w.bot,
              botWords: count(w.botWords),
              share: w.share,
              pages: capitalise(count(w.templatePages)),
              noun: w.templateNoun,
            })}${soonSentence(features, 'nojs')}`,
            sources: CHECK_DATA_COPY.exampleSources,
          }),
        ]
      : []),
    paragraph(p3!),
  ];
}

const BLOCKS: Record<CheckQuestion, (features: Features) => CheckPageBlock[]> = {
  gptbot: gptbotBlocks,
  javascript: javascriptBlocks,
  'robots-ai': () => CHECK_COPY['robots-ai'].paragraphs.map(paragraph),
};

/** `features`: what the Goal 1 switch hides, read by the page (`shownFeatures()`); nothing by default. */
export function checkPageView(
  question: CheckQuestion,
  features: Features = ALL_SHOWN,
): CheckPageView {
  const copy = CHECK_COPY[question];
  return {
    question,
    canonical: checkPath(question),
    h1: copy.h1,
    sub:
      question === 'javascript' && !features.nojs
        ? CHECK_DATA_COPY.subWithoutNojs
        : `${copy.sub}${question === 'javascript' ? soonSentence(features, 'nojs') : ''}`,
    heroNote: FUNNEL.heroNote(count(GATES.free.pagesPerCheck)),
    heading: copy.heading,
    blocks: BLOCKS[question](features),
    closing: FUNNEL.closing,
    formLabel: FUNNEL.formLabel,
  };
}

/**
 * A page's meta description, also its social text and its `/llms.txt` line: `/check/javascript`'s
 * promises the per-page figure, so with `nojs` hidden it is `descriptionWithoutNojs`. The title is
 * the same either way.
 */
export function checkDescription(question: CheckQuestion, features: Features = ALL_SHOWN): string {
  if (question !== 'javascript') return CHECK_COPY[question].description;
  // Marked coming: the opening without the per-page figure, which it says is coming.
  if (isSoon(features, 'nojs'))
    return `${CHECK_DATA_COPY.descriptionWithoutNojs} ${SOON_SENTENCES.nojs}`;
  return features.nojs ? CHECK_COPY[question].description : CHECK_DATA_COPY.descriptionWithoutNojs;
}
