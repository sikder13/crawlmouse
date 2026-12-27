# S-586: the stopped page of a check its Pro reader cancelled

Four screenshots of the preview screen `/v2-preview/screens/crawl/failed?cancelled=1`, at 1280 and
390 px, light and dark. The data is the preview's own fixture, not a real account's check. They are
taken by:

    pnpm --filter @crawlmouse/web exec playwright test s586-stopped-reason.spec.ts --project=chromium
