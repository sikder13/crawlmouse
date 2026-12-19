# Client-report PDF and share-card fonts

`lib/v2/reports/pdf.ts` embeds these three TrueType files as subsets (`FONT_FILES`), and
`lib/v2/share-fonts.ts` hands the same three to the generated share cards:

| face       | file                                | path in the `@ibm/plex` 5.1.3 package         |
| ---------- | ----------------------------------- | --------------------------------------------- |
| `regular`  | `IBMPlexSans-Regular.ttf`           | `IBM-Plex-Sans/fonts/complete/ttf/`           |
| `semibold` | `IBMPlexSansCondensed-SemiBold.ttf` | `IBM-Plex-Sans-Condensed/fonts/complete/ttf/` |
| `mono`     | `IBMPlexMono-Regular.ttf`           | `IBM-Plex-Mono/fonts/complete/ttf/`           |

Each file is IBM's own, copied unmodified from IBM's npm release `@ibm/plex@5.1.3`
(`https://registry.npmjs.org/@ibm/plex/-/plex-5.1.3.tgz`, integrity
`sha512-Wgful5xAKIzUFngMyEnZ6nc7IKMyKMRVk4qCIAgjRCI76w1uCGGgImWSEunay+j5mPrEWQKwz1ht8Xk6rcumEw==`).
Releases 5.2.0, 5.2.1 and 6.4.1 of that package, and `@ibm/plex-sans` 2.0.0, were checked as well
and ship WOFF and WOFF2 only, which pdf-lib's fontkit cannot subset and satori cannot read. `OFL-IBM-Plex.txt` is the package's
`LICENSE.txt`, also unmodified: IBM Plex is licensed under the SIL Open Font License 1.1.

`pdf.test.ts` pins each file's sha256 to the one in that package, and compares each file's
characters with the latin WOFF2 subset in `lib/font-files/` that the web pages load. The test lists
the few characters of that subset the IBM file does not have.

The Geist files (`Geist-Regular.ttf`, `Geist-SemiBold.ttf`, `GeistMono-Regular.ttf`, with Geist's
`OFL.txt`) are no longer referenced and are left here for a later cleanup (issue #426).
