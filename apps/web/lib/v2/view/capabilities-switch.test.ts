import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { shownFeatures } from '../../feature-switch';
import { ALL_SHOWN } from '../features';
import { taggedWith } from './agencies';
import { CAPABILITIES, type CapabilityKey } from './capabilities';

/**
 * Note 033: whether a Free or Pro capability the Goal 1 switch can mark reads "coming" is the
 * switch's (`V2_HIDE_FEATURES`) alone, not a literal in the capability table. Taking the entry out
 * of the variable and redeploying makes it live everywhere at once: Pricing, /agencies and the
 * dashboard's set-up card. A row written `status: 'coming'` fails here.
 */

/** The capabilities whose label the owner's go-live removes with the variable (go-live-labels). */
const SWITCHED: readonly [CapabilityKey, string][] = [
  ['slack_alerts', 'slack'],
  ['staging', 'staging_deploys'],
];

describe.each(SWITCHED)('%s reads coming from the switch alone', (key, risk) => {
  const tag = (value: string) =>
    taggedWith(value === '' ? ALL_SHOWN : shownFeatures({ V2_HIDE_FEATURES: value }))({
      text: 'x',
      capabilities: [key],
    });

  it('is built in the table, and the switch is what names it', () => {
    expect(CAPABILITIES[key].status).toBe('built');
    expect(CAPABILITIES[key].risk).toBe(risk);
  });

  it('nothing marked: not coming', () => {
    expect(tag('')).toMatchObject({ coming: false, soon: false, hidden: false });
  });

  it(`${risk}:coming marks it coming soon`, () => {
    expect(tag(`${risk}:coming`)).toMatchObject({ coming: true, soon: true, hidden: false });
  });

  it(`${risk} alone hides it`, () => {
    expect(tag(risk)).toMatchObject({ hidden: true });
  });
});
