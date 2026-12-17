import type { ReactNode } from 'react';
import {
  authorPage,
  blogIndexPage,
  guidesPage,
  postPage,
  researchPage,
} from '@/app/(v2-kept)/_lib/BlogPages';
import { legalPage } from '@/app/(v2-kept)/_lib/LegalShell';
import { statusPage } from '@/app/(v2-kept)/_lib/StatusShell';
import { KeptAiReadinessChecker } from '@/app/(v2-kept)/_lib/KeptAiReadinessChecker';

/**
 * Each page of `KEPT_PREVIEW_INDEX` drawn as its target draws it (app/(v2-kept)/v2-kept), without
 * the target's flag check, which a preview does not need. Each v1 page is imported when its preview
 * is opened, so a preview compiles only its own page.
 */
export const KEPT_RENDERS: Record<string, () => Promise<ReactNode>> = {
  'ai-readiness-checker': async () => <KeptAiReadinessChecker />,
  author: async () => authorPage('udaay-sikder'),
  blog: async () => blogIndexPage(),
  'blog-research': async () => researchPage(),
  'blog-post': async () => postPage('orphan-pages'),
  bot: async () => legalPage((await import('@/app/bot/page')).default()),
  guides: async () => guidesPage(),
  status: async () => statusPage((await import('@/app/status/page')).default()),
  takedown: async () => legalPage((await import('@/app/takedown/page')).default()),
  privacy: async () => legalPage((await import('@/app/privacy/page')).default()),
  terms: async () => legalPage((await import('@/app/terms/page')).default()),
  aup: async () => legalPage((await import('@/app/aup/page')).default()),
  subprocessors: async () => legalPage((await import('@/app/subprocessors/page')).default()),
};
