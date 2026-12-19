/**
 * The global error page's styles (app/global-error.tsx). The page renders when the root layout
 * itself failed, so no stylesheet and no web font loads: the v2 tokens' values are inlined here by
 * their names in styles/v2/tokens.css, light then dark, as the gone page does (`GONE_PAGE_TOKENS`,
 * lib/v2/cutover.ts). `__tests__/v2/global-error-style.test.tsx` reads both values of each from that
 * file. The faces are the fallback stack the v2 body token declares after IBM Plex, which loads only
 * through the root layout.
 */
export const GLOBAL_ERROR_TOKENS = {
  'v2-bg': ['#f2f5fa', '#0b1322'],
  'v2-fg': ['#0e1a2f', '#f4efe6'],
  'v2-fg2': ['#2c3a52', '#cfc8bb'],
  'v2-acc': ['#f0602a', '#ff7849'],
  'v2-on-acc': ['#1a1008', '#1a1008'],
  'v2-sec': ['#1757b8', '#7cc8ff'],
  'v2-focus': ['#1757b8', '#7cc8ff'],
} as const;

/** The body token's stack after its IBM Plex variable (styles/v2/tokens.css, `--v2-font-body`). */
export const GLOBAL_ERROR_FONT = 'ui-sans-serif, system-ui, sans-serif';

const tokenCss = (scheme: 0 | 1): string =>
  Object.entries(GLOBAL_ERROR_TOKENS)
    .map(([name, values]) => `--${name}:${values[scheme]}`)
    .join(';');

/**
 * D2's v2-404.html, screen 7 (`.gerr`), on the v2 tokens: dark first, as the design draws it, light
 * when the device asks for it; weights 600 at most; the primary button in `acc` with `on-acc` text;
 * 8px radius; a visible focus ring in the focus token.
 */
export const GLOBAL_ERROR_CSS = `
:root{color-scheme:dark light;${tokenCss(1)}}
@media (prefers-color-scheme: light){:root{${tokenCss(0)}}}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:2rem;
background:var(--v2-bg);color:var(--v2-fg);font-family:${GLOBAL_ERROR_FONT}}
.gerr{max-width:30rem;text-align:center;display:flex;flex-direction:column;gap:12px}
.gerr .gw{font-weight:600;font-size:18px;margin:0}
.gerr h1{font-weight:600;font-size:26px;line-height:1.25;letter-spacing:-0.02em;margin:0}
.gerr p{margin:0;line-height:1.55;font-size:16px;color:var(--v2-fg2)}
.gerr .gw,.gerr h1{color:var(--v2-fg)}
.gerr .ga{display:flex;gap:16px;justify-content:center;align-items:center;flex-wrap:wrap;margin-top:8px}
.gerr button{min-height:44px;padding:0 20px;border:0;border-radius:8px;background:var(--v2-acc);color:var(--v2-on-acc);font:600 16px ${GLOBAL_ERROR_FONT};cursor:pointer}
.gerr a{color:var(--v2-sec);text-decoration:underline;text-underline-offset:2px;min-height:44px;display:inline-flex;align-items:center;border-radius:8px}
.gerr button:focus-visible,.gerr a:focus-visible{outline:2px solid var(--v2-focus);outline-offset:2px}
`;
