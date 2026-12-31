import { describe, expect, it } from 'vitest';
import { onForUser, webhooksAndDeployHooks } from './sprint-flags';
import { agencyTodayOn, monitoringUiOn, monitoringUiPerUser, webhooksOn } from './sprint-switch';

const LAB = 'b0000000-0000-4000-8000-000000000001';
const LAB_2 = 'b0000000-0000-4000-8000-000000000002';
const CUSTOMER = 'b0000000-0000-4000-8000-000000000003';

describe.each([
  ['V2_MONITORING_UI', monitoringUiOn, 'V2_AGENCY_TODAY'],
  ['V2_AGENCY_TODAY', agencyTodayOn, 'V2_MONITORING_UI'],
  ['V2_WEBHOOKS_AND_DEPLOY_HOOKS', webhooksOn, 'V2_INCIDENT_ALERTS'],
] as const)('%s', (name, isOn, other) => {
  const on = (value: string | undefined, userId: string | null, users?: string) =>
    isOn(userId, { [name]: value, V2_SPRINT_PREVIEW_USERS: users });

  it('is off unless set, whoever is listed for previews', () => {
    for (const value of [undefined, '', '0', 'true', 'on', 'Preview']) {
      expect(on(value, LAB, LAB), String(value)).toBe(false);
    }
  });

  it('is on for every reader at 1', () => {
    for (const user of [LAB, CUSTOMER, null]) expect(on(' 1 ', user)).toBe(true);
  });

  it('is on at preview for the listed users only', () => {
    const users = ` ${LAB} ,${LAB_2},`;
    expect(on('preview', LAB, users)).toBe(true);
    expect(on(' preview ', LAB_2, users)).toBe(true);
    expect(on('preview', CUSTOMER, users)).toBe(false);
    expect(on('preview', null, users)).toBe(false);
    // An empty id is not matched by the empty entry a trailing comma leaves.
    expect(on('preview', '', users)).toBe(false);
    expect(on('preview', LAB)).toBe(false);
  });

  it('does not follow the other switch', () => {
    expect(isOn(LAB, { [other]: '1' })).toBe(false);
  });
});

describe('whether V2_MONITORING_UI depends on who asks', () => {
  it.each([undefined, '', '0', 'true', '1', ' 1 ', 'preview', ' preview '])('%j', (value) => {
    const env = { V2_MONITORING_UI: value, V2_SPRINT_PREVIEW_USERS: LAB };
    const answers = new Set([LAB, CUSTOMER, null].map((user) => monitoringUiOn(user, env)));
    expect(monitoringUiPerUser(env)).toBe(answers.size > 1);
    expect(monitoringUiPerUser(env)).toBe(value?.trim() === 'preview');
  });
});

describe('webhooksOn answers as the webhook routes do', () => {
  it.each([undefined, '', '0', 'true', '1', ' 1 ', 'preview', ' preview '])('%j', (value) => {
    const env = { V2_WEBHOOKS_AND_DEPLOY_HOOKS: value, V2_SPRINT_PREVIEW_USERS: LAB };
    for (const user of [LAB, CUSTOMER])
      expect(webhooksOn(user, env)).toBe(onForUser(webhooksAndDeployHooks(env), user, env));
  });
});
