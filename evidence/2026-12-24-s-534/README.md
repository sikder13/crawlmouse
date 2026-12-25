# Issue #534: phone polish for Alerts and long addresses

Pictures for the owner's approval, written by the "pictures" tests of
`tests/visual/mobile-polish.spec.ts` at 1280 and 390 px, light and dark, in Chromium and Firefox:

```bash
pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/visual/two-browsers.config.ts
```

Each file is `<part>-<width>-<scheme>-<browser>.png`:

- `alerts`: the rules on the Alerts page. The switches look as before; on a phone the area that
  answers a tap is 44px square.
- `site-link`: the site page's settings, with the public link's address.
- `reports-link`: the public links on Reports, drawn with a 64-character slug.
- `share-link`: a share link just made on Reports, with a made-up token.
