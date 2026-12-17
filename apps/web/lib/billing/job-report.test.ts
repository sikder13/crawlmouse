import { beforeEach, describe, expect, it, vi } from 'vitest';

const { DSN_CLIENT, NO_DSN_CLIENT } = vi.hoisted(() => ({
  DSN_CLIENT: { getDsn: () => ({ host: 'o0.ingest.example.test', projectId: '1' }) },
  NO_DSN_CLIENT: { getDsn: () => undefined },
}));
const sentry = vi.hoisted(() => ({
  captureMessage: vi.fn(),
  getClient: vi.fn((): unknown => DSN_CLIENT),
  flush: vi.fn(async () => true),
}));
vi.mock('@sentry/nextjs', () => sentry);

import type { BillingJobAlert } from '../../../../inngest/billing-job-report';
import { reportBillingJobAlert } from './job-report';

const A = '11111111-1111-4111-8111-111111111111';
const FAILED: BillingJobAlert = {
  job: 'crawlmouse.billing.past-due-sweep',
  kind: 'failed',
  at: '2099-03-01T10:00:00.000Z',
  failedAccountIds: [A],
  stage: null,
  expectedAt: null,
  lastRunAt: null,
};

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.clearAllMocks();
  sentry.getClient.mockReturnValue(DSN_CLIENT);
  sentry.flush.mockResolvedValue(true);
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('reportBillingJobAlert (S-04)', () => {
  it('raises billing-job-failed at level error, tagged with the job and the kind, with the failed ids', async () => {
    await reportBillingJobAlert(FAILED);
    expect(sentry.captureMessage.mock.calls).toEqual([
      [
        'billing job failed: crawlmouse.billing.past-due-sweep',
        {
          level: 'error',
          tags: {
            signal: 'billing-job-failed',
            'billing.job': 'crawlmouse.billing.past-due-sweep',
            'billing.alert': 'failed',
          },
          fingerprint: ['billing-job-failed', 'crawlmouse.billing.past-due-sweep', 'failed'],
          extra: {
            at: FAILED.at,
            failedAccountIds: [A],
            stage: null,
            expectedAt: null,
            lastRunAt: null,
          },
        },
      ],
    ]);
    expect(sentry.flush).toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(JSON.stringify({ event: 'billing.job.alert', ...FAILED }));
  });

  it('raises a missed run with its slot and last run', async () => {
    await reportBillingJobAlert({
      ...FAILED,
      kind: 'missed',
      failedAccountIds: [],
      expectedAt: '2099-03-01T10:00:00.000Z',
      lastRunAt: null,
    });
    expect(sentry.captureMessage.mock.calls[0]![1]).toMatchObject({
      tags: { signal: 'billing-job-failed', 'billing.alert': 'missed' },
      extra: { expectedAt: '2099-03-01T10:00:00.000Z', lastRunAt: null },
    });
  });

  it('throws when the event is not flushed, so the alert step is retried', async () => {
    sentry.flush.mockResolvedValue(false);
    await expect(reportBillingJobAlert(FAILED)).rejects.toThrow(/not flushed/);
  });

  it('logs the alert and does not flush when Sentry has no DSN', async () => {
    sentry.getClient.mockReturnValue(NO_DSN_CLIENT);
    await reportBillingJobAlert(FAILED);
    expect(sentry.flush).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
