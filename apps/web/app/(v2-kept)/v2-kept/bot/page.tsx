import { notFound } from 'next/navigation';
import { BotScreen } from '@/components/v2/screens/legal/BotScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/bot/page';

/**
 * `/bot` on the long-form template, drawn natively (issue #425), while V2_CHECKS_PUBLIC is on (CC-36
 * D3, `V2_REWRITES`); a 404 with it off.
 */
export default function KeptBotPage() {
  if (!checksPublicEnabled()) return notFound();
  return <BotScreen />;
}
