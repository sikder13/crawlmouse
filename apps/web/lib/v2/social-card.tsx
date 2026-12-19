/**
 * The social card of a v2 public page that has no card of its own (CC-29 review r2, SEO R2-N6): the
 * page's title on the v2 tokens, laid out as the v2 report's card is (a line of text at the top, the
 * words, a ruled foot). Each page names its card in its `openGraph.images` (`socialCardPath`), which
 * Next prefers to the root's file card (`app/opengraph-image.tsx`, v1's "internal linking" card):
 * a segment's file card applies only where that segment's own metadata names no image.
 *
 * Served at `/og/<key>` (app/og/[card]/route.ts): not under a rewrite target (`/v2-*` answers 404 by
 * its own address) and not under v1's `/pricing` or `/developers`, whose output stays v1's while
 * their flags are off. A card answers 404 while its page's flag is off, and for any key not in
 * `SOCIAL_CARDS`; nothing from the request is drawn.
 */
import { ImageResponse } from 'next/og';
import { checksPublicEnabled, v2PublicPagesEnabled } from '../auth/flags';
import { AGENCIES_COPY } from './copy/agencies';
import { CHECK_COPY, CHECK_QUESTIONS } from './copy/check-pages';
import { DEVELOPERS_COPY } from './copy/developers';
import { HELP_COPY } from './help/copy';
import { HELP_QUESTIONS, HELP_SLUGS, helpPath } from './help/questions';
import { PRICING_COPY } from './copy/pricing';
import { PRODUCT_COPY } from './copy/product';
import { SHARE_FAMILY, shareFonts } from './share-fonts';

export { SHARE_FAMILY, shareFonts };

export const SOCIAL_CARD_SIZE = { width: 1200, height: 630 } as const;

/**
 * A served card's `CDN-Cache-Control`, so Vercel's CDN keeps it for a day rather than rendering it per
 * request. Next's ImageResponse sets the browser's `Cache-Control` itself and copies this header beside
 * it (`next/dist/server/og/image-response.js`). The 404s below set no `CDN-Cache-Control`. A card
 * fetched while its page's flag was on can be served from the CDN for up to a day after the flag goes
 * off.
 */
export const SOCIAL_CARD_CDN_CACHE = 'public, max-age=86400';

/**
 * The v2 light tokens the card draws with, as plain values: satori reads no CSS. `social-card.test.tsx`
 * holds each to its declaration in styles/v2/tokens.css.
 */
export const CARD_TOKENS = {
  '--v2-bg': '#f2f5fa',
  '--v2-line': '#cfd8e5',
  '--v2-fg': '#0e1a2f',
  '--v2-mut': '#4d5b72',
} as const;

/**
 * The other v2 light tokens the generated images draw with (issue #426): the mark, the root and blog
 * cards' second lines, and the report card's grades. `__tests__/v2/share-images.test.tsx` holds each
 * to styles/v2/tokens.css. The mark takes `--v2-acc`, not `--v2-brand`: the brand token is v1's peach.
 */
export const SHARE_TOKENS = {
  ...CARD_TOKENS,
  '--v2-fg2': '#2c3a52',
  '--v2-acc': '#f0602a',
  '--v2-ok': '#0c6a43',
  '--v2-bad': '#ad1f30',
} as const;

/**
 * The Crawlmouse mouse mark (components/icons/CrawlmouseMark.tsx's drawing) in v2 tokens, for satori:
 * the ink lines in `--v2-fg`, the head and ears in `--v2-acc`, the eyes in the canvas `--v2-bg`.
 */
export function ShareMark({ size }: { size: number }) {
  const t = SHARE_TOKENS;
  const ink = t['--v2-fg'];
  const body = t['--v2-acc'];
  return (
    <svg
      width={size}
      height={Math.round(size * (44 / 48))}
      viewBox="0 0 48 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <line x1="12" y1="10" x2="24" y2="26" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
      <line x1="36" y1="10" x2="24" y2="26" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M 32 31 Q 42 33, 45 42"
        stroke={ink}
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="12" cy="10" r="5" fill={body} />
      <circle cx="36" cy="10" r="5" fill={body} />
      <circle cx="24" cy="26" r="9" fill={body} />
      <circle cx="20.5" cy="24" r="1.3" fill={t['--v2-bg']} />
      <circle cx="27.5" cy="24" r="1.3" fill={t['--v2-bg']} />
    </svg>
  );
}

/** A favicon or apple icon: the mark on the v2 canvas, filling `size` less a margin. */
export function ShareIcon({ size }: { size: number }) {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: SHARE_TOKENS['--v2-bg'],
      }}
    >
      <ShareMark size={Math.round(size * 0.86)} />
    </div>
  );
}

/** A heading's face: IBM Plex Sans Condensed SemiBold, display tracking (rule 5). */
const HEADING = { fontFamily: SHARE_FAMILY.heading, fontWeight: 600 } as const;

/** The root share card (app/opengraph-image.tsx): its words, whichever the flag gives it. */
export function RootShareCard({
  headline,
  sub,
  footer,
}: {
  headline: string;
  sub: string;
  footer: string;
}) {
  const t = SHARE_TOKENS;
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: t['--v2-bg'],
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 64,
        fontFamily: SHARE_FAMILY.text,
        color: t['--v2-fg'],
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <ShareMark size={64} />
        <div style={{ display: 'flex', ...HEADING, fontSize: 40, letterSpacing: -0.8 }}>
          Crawlmouse
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div
          style={{
            display: 'flex',
            ...HEADING,
            fontSize: 72,
            lineHeight: 1.1,
            letterSpacing: -1.5,
          }}
        >
          {headline}
        </div>
        <div style={{ display: 'flex', fontSize: 33, color: t['--v2-fg2'] }}>{sub}</div>
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingTop: 28,
          borderTop: `1px solid ${t['--v2-line']}`,
          fontSize: 27,
          color: t['--v2-mut'],
        }}
      >
        <div style={{ display: 'flex' }}>crawlmouse.com</div>
        <div style={{ display: 'flex' }}>{footer}</div>
      </div>
    </div>
  );
}

/** A blog post's share card (app/blog/[slug]/opengraph-image.tsx): the post's title. */
export function BlogShareCard({ title }: { title: string }) {
  const t = SHARE_TOKENS;
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: t['--v2-bg'],
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 64,
        fontFamily: SHARE_FAMILY.text,
        color: t['--v2-fg'],
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <ShareMark size={48} />
        <div style={{ display: 'flex', ...HEADING, fontSize: 28, color: t['--v2-fg2'] }}>
          The Crawlmouse blog
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          ...HEADING,
          fontSize: 60,
          lineHeight: 1.12,
          letterSpacing: -1.2,
        }}
      >
        {title}
      </div>
      <div
        style={{
          display: 'flex',
          paddingTop: 28,
          borderTop: `1px solid ${t['--v2-line']}`,
          fontSize: 26,
          color: t['--v2-mut'],
        }}
      >
        crawlmouse.com · internal linking, graded
      </div>
    </div>
  );
}

export interface SocialCard {
  /** The page's address, shown in the card's foot. */
  path: string;
  /** The page's title, as its metadata gives it. */
  title: string;
  /** Whether the page is served: the flag its route answers 404 behind. */
  served: () => boolean;
}

export const SOCIAL_CARDS: Readonly<Record<string, SocialCard>> = {
  pricing: {
    path: '/pricing',
    title: PRICING_COPY.pageTitle,
    served: () => v2PublicPagesEnabled(),
  },
  developers: {
    path: '/developers',
    title: DEVELOPERS_COPY.title,
    served: () => v2PublicPagesEnabled(),
  },
  agencies: { path: '/agencies', title: AGENCIES_COPY.title, served: () => v2PublicPagesEnabled() },
  product: { path: '/product', title: PRODUCT_COPY.title, served: () => v2PublicPagesEnabled() },
  ...Object.fromEntries(
    CHECK_QUESTIONS.map((q) => [
      `check-${q}`,
      { path: `/check/${q}`, title: CHECK_COPY[q].title, served: () => checksPublicEnabled() },
    ]),
  ),
  // CC-33 D4: the help centre, under the flag its pages answer 404 behind.
  help: { path: '/help', title: HELP_COPY.title, served: () => checksPublicEnabled() },
  ...Object.fromEntries(
    HELP_SLUGS.map((slug) => [
      `help-${slug}`,
      { path: helpPath(slug), title: HELP_QUESTIONS[slug], served: () => checksPublicEnabled() },
    ]),
  ),
};

/** The address of a page's card. */
export function socialCardPath(key: string): string {
  if (!Object.hasOwn(SOCIAL_CARDS, key)) throw new Error(`no social card ${key}`);
  return `/og/${key}`;
}

function Card({ card }: { card: SocialCard }) {
  const t = CARD_TOKENS;
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: t['--v2-bg'],
        display: 'flex',
        flexDirection: 'column',
        padding: 64,
        fontFamily: SHARE_FAMILY.text,
        color: t['--v2-fg'],
      }}
    >
      <div style={{ display: 'flex', ...HEADING, fontSize: 40, letterSpacing: -0.8 }}>
        Crawlmouse
      </div>
      <div
        style={{
          display: 'flex',
          marginTop: 56,
          ...HEADING,
          fontSize: 72,
          lineHeight: 1.1,
          letterSpacing: -1.5,
        }}
      >
        {card.title}
      </div>
      <div
        style={{
          display: 'flex',
          marginTop: 'auto',
          paddingTop: 28,
          borderTop: `1px solid ${t['--v2-line']}`,
          fontSize: 28,
          color: t['--v2-mut'],
        }}
      >
        {`crawlmouse.com${card.path}`}
      </div>
    </div>
  );
}

/** The card for `key`, or a 404 when there is no such card or its page is not served. */
export function socialCardResponse(key: string): Response {
  if (!Object.hasOwn(SOCIAL_CARDS, key)) return new Response(null, { status: 404 });
  const card = SOCIAL_CARDS[key]!;
  if (!card.served()) return new Response(null, { status: 404 });
  return new ImageResponse(<Card card={card} />, {
    ...SOCIAL_CARD_SIZE,
    fonts: shareFonts(),
    headers: { 'CDN-Cache-Control': SOCIAL_CARD_CDN_CACHE },
  });
}
