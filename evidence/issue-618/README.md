# Issue #618: the running screen of a large audit, 1,050 pages in

Four screenshots of the preview screen `/v2-preview/screens/crawl?live=large`, at 1280 and 390 px,
light and dark, on `next dev`. The data is a fixture, not a real audit, and no site was crawled.

The row holds 1,050 pages at the crawl step. The stream is a stand-in for the start of a new
connection to a large audit: stored pages sent again, with no step and no count yet. That is the
moment the screen used to say "Starting", and "Pages read 0" beside a page just read.

On a phone the step strip under the map is not drawn; the step is the line above the heading.
