/**
 * The per-client routing fixture (issue #647): twelve clients, nine with a channel of their own and
 * three on the agency's default, as the board counts them. The board's cells were not quoted in the
 * issue, so the channel names, webhook hosts and contacts are stand-ins.
 */
import type { ClientRoute } from '../../v2/view/client-routing';

const route = (
  host: string,
  slack: string | null,
  webhook: string | null = null,
  contact: string | null = null,
): ClientRoute => ({ id: host, host, slack, webhook, contact });

export const CLIENT_ROUTES: readonly ClientRoute[] = [
  route('example-outfitter.com', '#outfitter-alerts', null, 'ops@example-outfitter.com'),
  route('example-dental.com', '#dental'),
  route('example-roofing.com', null),
  route('example-bakery.com', '#bakery-site', null, 'dana@example-bakery.com'),
  route('example-clinic.com', '#clinic', 'hooks.example-clinic.com'),
  route('example-florist.com', '#florist'),
  route('example-garage.com', null),
  route('example-gym.com', '#gym-website', null, 'front.desk@example-gym.com'),
  route('example-hotel.com', '#hotel', 'alerts.example-hotel.com', 'web@example-hotel.com'),
  route('example-law.com', '#law-site'),
  route('example-school.com', null),
  route('example-studio.com', '#studio'),
];
