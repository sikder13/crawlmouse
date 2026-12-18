# Local web fonts

These latin-subset `.woff2` binaries are loaded via `next/font/local` from
`apps/web/lib/marketing-fonts.ts` and `apps/web/lib/fonts.ts` so `next build`, `next dev`,
and CI never make outbound network requests to Google Fonts (S-06, issue #400).

Each file is the exact latin `.woff2` binary served by Google Fonts for the matching family and
weight range, licensed under the SIL Open Font License 1.1 (OFL-1.1):

- `ibm-plex-sans-condensed-500.woff2`, `ibm-plex-sans-condensed-600.woff2` — IBM Plex Sans Condensed (weights 500, 600)
- `ibm-plex-sans.woff2` — IBM Plex Sans variable (weights 400–600, `font-stretch: 100%`)
- `ibm-plex-mono-400.woff2`, `ibm-plex-mono-500.woff2`, `ibm-plex-mono-600.woff2` — IBM Plex Mono (weights 400, 500, 600)
- `fraunces-variable.woff2` — Fraunces variable (`opsz`, `wght`, `SOFT`, `WONK`)
- `geist-variable.woff2` — Geist variable (weights 100–900)
- `geist-mono-variable.woff2` — Geist Mono variable (weights 100–900)
