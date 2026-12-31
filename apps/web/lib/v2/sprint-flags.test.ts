import { describe, expect, it } from 'vitest';
import {
  accountFrameFn,
  directBuyFor,
  directBuyPublic,
  incidentAlerts,
  incidentSwitches,
  monitoringEngine,
  onForUser,
  proToAgencyUpgradeFor,
  renewalEmailFor,
  renewalEmailRegistered,
  runningFirstResultsFor,
  sprintPreviewUsers,
  sprintPublic,
  webhooksAndDeployHooks,
} from './sprint-flags';
import { NO_SPRINT } from './sprint-public';

const BILLING_LAB = '0e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';
const OTHER = '1e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b';
const USERS = {
  V2_SPRINT_PREVIEW_USERS: ` ${BILLING_LAB} , 2e6b8f2a-3c1d-4f5e-9a7b-2c8d1e0f3a4b\n`,
};

describe('V2_PRO_TO_AGENCY_UPGRADE', () => {
  const on = (value: string | undefined) =>
    [null, BILLING_LAB, OTHER].map((u) =>
      proToAgencyUpgradeFor(u, { ...USERS, V2_PRO_TO_AGENCY_UPGRADE: value }),
    );
  it('is off unless `1` (everyone) or `preview` (the listed users)', () => {
    for (const off of [undefined, '', '0', 'true']) expect(on(off)).toEqual([false, false, false]);
    expect(on('1')).toEqual([true, true, true]);
    expect(on('preview')).toEqual([false, true, false]);
  });
});

describe('the sprint switches', () => {
  it.each([undefined, '', '0', 'true', 'on', 'PREVIEW'])('%j is off for everyone', (value) => {
    const env = { ...USERS, V2_DIRECT_BUY: value, V2_YEARLY_RENEWAL_EMAIL: value };
    expect(directBuyPublic(env)).toBe(false);
    expect(renewalEmailRegistered(env)).toBe(false);
    for (const user of [null, BILLING_LAB, OTHER]) {
      expect(directBuyFor(user, env)).toBe(false);
      expect(renewalEmailFor(user, env)).toBe(false);
    }
  });

  it.each(['1', ' 1\n'])('%j is on for everyone', (value) => {
    const env = { V2_DIRECT_BUY: value, V2_YEARLY_RENEWAL_EMAIL: value };
    expect(directBuyPublic(env)).toBe(true);
    expect(renewalEmailRegistered(env)).toBe(true);
    for (const user of [null, BILLING_LAB, OTHER]) {
      expect(directBuyFor(user, env)).toBe(true);
      expect(renewalEmailFor(user, env)).toBe(true);
    }
  });

  it('`preview` is on for the listed users alone, and never public', () => {
    const env = { ...USERS, V2_DIRECT_BUY: 'preview', V2_YEARLY_RENEWAL_EMAIL: 'preview' };
    expect(directBuyPublic(env)).toBe(false);
    expect(renewalEmailRegistered(env)).toBe(true);
    for (const read of [directBuyFor, renewalEmailFor]) {
      expect([null, BILLING_LAB, OTHER].map((u) => read(u, env))).toEqual([false, true, false]);
    }
  });

  it('`preview` with no list is on for nobody', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(directBuyFor(BILLING_LAB, { V2_DIRECT_BUY: 'preview' })).toBe(false);
    expect(directBuyFor('', { V2_DIRECT_BUY: 'preview', V2_SPRINT_PREVIEW_USERS: ', ,' })).toBe(
      false,
    );
  });

  it('each switch reads its own name', () => {
    expect(renewalEmailRegistered({ V2_DIRECT_BUY: '1' })).toBe(false);
    expect(directBuyPublic({ V2_YEARLY_RENEWAL_EMAIL: '1' })).toBe(false);
  });
});

describe('webhooksAndDeployHooks (issue #754)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['true', 'off'],
    ['preview', 'preview'],
    [' 1 ', 'on'],
  ])('reads %j as %s, from its own variable', (value, is) => {
    expect(webhooksAndDeployHooks({ V2_WEBHOOKS_AND_DEPLOY_HOOKS: value })).toBe(is);
    expect(webhooksAndDeployHooks({ V2_INCIDENT_ALERTS: value })).toBe('off');
  });
});

describe('monitoringEngine (issue #641) and incidentAlerts (issue #662)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['0', 'off'],
    ['true', 'off'],
    ['PREVIEW', 'off'],
    ['preview', 'preview'],
    [' preview ', 'preview'],
    ['1', 'on'],
    [' 1\n', 'on'],
  ])('read %j as %s, each from its own variable', (value, is) => {
    expect(monitoringEngine({ V2_MONITORING_ENGINE: value })).toBe(is);
    expect(incidentAlerts({ V2_INCIDENT_ALERTS: value })).toBe(is);
    expect(monitoringEngine({ V2_INCIDENT_ALERTS: value })).toBe('off');
    expect(incidentAlerts({ V2_MONITORING_ENGINE: value })).toBe('off');
  });
});

describe('incidentSwitches (issue #662)', () => {
  it.each([
    ['1', '1', 'on'],
    ['1', 'preview', 'preview'],
    ['preview', '1', 'preview'],
    ['preview', 'preview', 'preview'],
    ...[undefined, '0', 'yes'].flatMap((off) => [
      [off, '1', 'off'],
      ['1', off, 'off'],
      [off, 'preview', 'off'],
      ['preview', off, 'off'],
      [off, off, 'off'],
    ]),
  ])('reads the engine at %j and the alerts at %j as %s', (engine, alerts, is) => {
    expect(incidentSwitches({ V2_MONITORING_ENGINE: engine, V2_INCIDENT_ALERTS: alerts })).toBe(is);
  });
});

describe('webhooksAndDeployHooks (issue #659)', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['0', 'off'],
    ['on', 'off'],
    ['preview', 'preview'],
    ['1', 'on'],
  ])('reads %j as %s', (value, is) => {
    expect(webhooksAndDeployHooks({ V2_WEBHOOKS_AND_DEPLOY_HOOKS: value })).toBe(is);
  });

  it('is on in preview for a listed user id alone', () => {
    const env = { V2_SPRINT_PREVIEW_USERS: 'user-1, user-2' };
    expect(onForUser('preview', 'user-2', env)).toBe(true);
    expect(onForUser('preview', 'user-3', env)).toBe(false);
    expect(onForUser('preview', 'user-1', {})).toBe(false);
    expect(onForUser('on', 'user-3', {})).toBe(true);
    expect(onForUser('off', 'user-1', env)).toBe(false);
  });
});

describe('incidentSwitches', () => {
  it.each([
    ['1', '1', 'on'],
    ['1', 'preview', 'preview'],
    ['preview', '1', 'preview'],
    ['', '1', 'off'],
    ['1', '', 'off'],
  ])('the engine at %j and incidents at %j are %s together', (engine, incidents, is) => {
    expect(incidentSwitches({ V2_MONITORING_ENGINE: engine, V2_INCIDENT_ALERTS: incidents })).toBe(
      is,
    );
  });
});

describe('sprintPreviewUsers', () => {
  it('names the listed users, and nobody when unset', () => {
    expect(sprintPreviewUsers({})).toEqual([]);
    expect(sprintPreviewUsers({ V2_SPRINT_PREVIEW_USERS: ' a, b,,' })).toEqual(['a', 'b']);
  });
});

const LAB = 'f2b0a6de-3a57-4f0e-9c55-0a1b2c3d4e5f';
const users = { V2_SPRINT_PREVIEW_USERS: `other, ${LAB} ,` };

describe('V2_RUNNING_FIRST_RESULTS', () => {
  it.each([undefined, '', '0', 'true', 'on', 'PREVIEW'])('is off for %j', (value) => {
    const env = { ...users, V2_RUNNING_FIRST_RESULTS: value };
    expect(runningFirstResultsFor(LAB, env)).toBe(false);
    expect(runningFirstResultsFor(null, env)).toBe(false);
  });

  it('is on for everyone at 1', () => {
    expect(runningFirstResultsFor(null, { V2_RUNNING_FIRST_RESULTS: ' 1 ' })).toBe(true);
  });

  it('at preview, is on for a listed account alone', () => {
    const env = { ...users, V2_RUNNING_FIRST_RESULTS: 'preview' };
    expect(runningFirstResultsFor(LAB, env)).toBe(true);
    expect(runningFirstResultsFor('someone-else', env)).toBe(false);
    expect(runningFirstResultsFor('', env)).toBe(false);
    expect(runningFirstResultsFor(null, env)).toBe(false);
    expect(runningFirstResultsFor(LAB, { V2_RUNNING_FIRST_RESULTS: 'preview' })).toBe(false);
  });
});

it('V2_ACCOUNT_FRAME_FN is on at `1` alone, with no preview', () => {
  const on = (value?: string) => accountFrameFn({ ...USERS, V2_ACCOUNT_FRAME_FN: value });
  expect([undefined, '', '0', 'true', 'on', 'preview'].map(on)).toEqual(Array(6).fill(false));
  expect(['1', ' 1\n'].map(on)).toEqual([true, true]);
});

describe('sprintPublic, what the public pages may name', () => {
  const NAMES = [
    'V2_MONITORING_ENGINE',
    'V2_MONITORING_UI',
    'V2_INCIDENT_ALERTS',
    'V2_WEBHOOKS_AND_DEPLOY_HOOKS',
    'V2_AGENCY_TODAY',
    'V2_PROOF_REPORTS_V1',
    'V2_DIRECT_BUY',
    'V2_YEARLY_RENEWAL_EMAIL',
  ];
  const at = (value: string | undefined, names = NAMES) => ({
    V2_SPRINT_PREVIEW_USERS: LAB,
    ...Object.fromEntries(names.map((n) => [n, value])),
  });
  const on = (...names: string[]) =>
    Object.entries(sprintPublic(at('1', names)))
      .filter(([, v]) => v)
      .map(([k]) => k);

  it.each([undefined, '', '0', 'true', 'on', 'preview'])('names nothing at %j', (value) => {
    expect(sprintPublic(at(value))).toEqual(NO_SPRINT);
  });

  it('names everything with every switch at 1', () => {
    expect(on(...NAMES)).toEqual(Object.keys(NO_SPRINT));
  });

  it.each([
    [['V2_MONITORING_ENGINE'], []],
    [['V2_MONITORING_UI'], ['timeline']],
    [
      ['V2_MONITORING_ENGINE', 'V2_MONITORING_UI'],
      ['dailyWatch', 'watchedPages', 'timeline'],
    ],
    [['V2_INCIDENT_ALERTS'], []],
    [['V2_INCIDENT_ALERTS', 'V2_MONITORING_ENGINE'], ['incidents']],
    [['V2_WEBHOOKS_AND_DEPLOY_HOOKS'], ['webhooks']],
    [['V2_AGENCY_TODAY'], ['today']],
    [['V2_AGENCY_TODAY', 'V2_INCIDENT_ALERTS'], ['today']],
    [
      ['V2_AGENCY_TODAY', 'V2_INCIDENT_ALERTS', 'V2_MONITORING_ENGINE'],
      ['incidents', 'today', 'clientRouting'],
    ],
    [['V2_PROOF_REPORTS_V1'], ['proofReports']],
    [['V2_DIRECT_BUY'], ['directBuy']],
    [['V2_YEARLY_RENEWAL_EMAIL'], ['renewalEmail']],
  ])('%j alone name %j', (names, features) => {
    expect(on(...names)).toEqual(features);
  });

  it('one switch at preview keeps what needs it unnamed', () => {
    const env = { ...at('1'), V2_MONITORING_ENGINE: 'preview' };
    expect(sprintPublic(env)).toMatchObject({
      dailyWatch: false,
      watchedPages: false,
      timeline: true,
      incidents: false,
      clientRouting: false,
    });
  });
});
