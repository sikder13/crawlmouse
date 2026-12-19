import type { ReactNode } from 'react';
import {
  authorPage,
  blogIndexPage,
  guidesPage,
  postPage,
  researchPage,
} from '@/app/(v2-kept)/_lib/BlogPages';
import { TakedownFormV2 } from '@/app/(v2-kept)/_lib/TakedownFormV2';
import { AiReadinessCheckerScreen } from '@/components/v2/screens/ai-readiness/AiReadinessCheckerScreen';
import { AupScreen } from '@/components/v2/screens/legal/AupScreen';
import { BotScreen } from '@/components/v2/screens/legal/BotScreen';
import { LongformFrame } from '@/components/v2/screens/legal/LongformScreen';
import { PrivacyScreen } from '@/components/v2/screens/legal/PrivacyScreen';
import { SubprocessorsScreen } from '@/components/v2/screens/legal/SubprocessorsScreen';
import { TermsScreen } from '@/components/v2/screens/legal/TermsScreen';
import { StatusScreen } from '@/components/v2/screens/status/StatusScreen';
import { healthReport } from '@/lib/v2/ops/health';

/**
 * Each page of `KEPT_PREVIEW_INDEX` drawn as its target draws it (app/(v2-kept)/v2-kept), without
 * the target's flag check, which a preview does not need.
 */
export const KEPT_RENDERS: Record<string, () => Promise<ReactNode>> = {
  'ai-readiness-checker': async () => <AiReadinessCheckerScreen />,
  author: async () => authorPage('udaay-sikder'),
  blog: async () => blogIndexPage(),
  'blog-research': async () => researchPage(),
  'blog-post': async () => postPage('orphan-pages'),
  bot: async () => <BotScreen />,
  guides: async () => guidesPage(),
  status: async () => <StatusScreen report={healthReport()} />,
  takedown: async () => (
    <LongformFrame>
      <TakedownFormV2 />
    </LongformFrame>
  ),
  privacy: async () => <PrivacyScreen />,
  terms: async () => <TermsScreen />,
  aup: async () => <AupScreen />,
  subprocessors: async () => <SubprocessorsScreen />,
};
