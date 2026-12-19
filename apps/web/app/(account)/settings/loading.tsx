import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** A settings page (Settings, Plan, Integrations, Delete) while it loads (U-1). */
export default function SettingsLoading() {
  return <RouteSkeleton shape="settings" label="settings" />;
}
