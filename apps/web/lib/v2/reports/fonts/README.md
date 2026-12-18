# Client-report PDF fonts

`lib/v2/reports/pdf.ts` embeds these three TrueType files as subsets (`FONT_FILES`):

| face       | file                                | from (in `lib/font-files/`)         |
| ---------- | ----------------------------------- | ----------------------------------- |
| `regular`  | `IBMPlexSans-Regular.ttf`           | `ibm-plex-sans.woff2` (default 400) |
| `semibold` | `IBMPlexSansCondensed-SemiBold.ttf` | `ibm-plex-sans-condensed-600.woff2` |
| `mono`     | `IBMPlexMono-Regular.ttf`           | `ibm-plex-mono-400.woff2`           |

pdf-lib's fontkit cannot subset a WOFF2 font, so each file is the latin WOFF2 file the web pages
load, converted back to TrueType by `scripts/woff2-to-ttf.mjs`:

```bash
node apps/web/scripts/woff2-to-ttf.mjs apps/web/lib/font-files/ibm-plex-sans.woff2 apps/web/lib/v2/reports/fonts/IBMPlexSans-Regular.ttf
```

`scripts/woff2-to-ttf.test.ts` compares each converted glyph's outline and advance with fontkit's
reading of the WOFF2 file, and the committed files with the converter's output. The files cover the
latin range Google Fonts serves; a character outside it is drawn as the missing-glyph box.

IBM Plex is licensed under the SIL Open Font License 1.1: `OFL-IBM-Plex.txt`.

The Geist files (`Geist-Regular.ttf`, `Geist-SemiBold.ttf`, `GeistMono-Regular.ttf`, with Geist's
`OFL.txt`) are no longer referenced and are left here for a later cleanup (issue #426).
