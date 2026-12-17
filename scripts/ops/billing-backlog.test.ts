import { describe, expect, it } from 'vitest';
import { inngestSinks, parseCommand } from './billing-backlog';

describe('billing-backlog command line', () => {
  it('report and reconcile are read-only; only reconcile --write writes', () => {
    expect(parseCommand(['report'])).toEqual({ kind: 'report' });
    expect(parseCommand(['reconcile'])).toEqual({ kind: 'reconcile', write: false });
    expect(parseCommand(['reconcile', '--write'])).toEqual({ kind: 'reconcile', write: true });
  });

  it.each([
    [[]],
    [['report', '--write']],
    [['reconcile', '--yes']],
    [['reconcile', '--write', '--write']],
    [['reconcile', 'write']],
    [['apply']],
  ])('refuses %j', (args) => {
    expect(() => parseCommand(args)).toThrow(/usage/);
  });

  it('the sinks send events and refuse a cancellation or an alert', async () => {
    const sent: unknown[] = [];
    const sinks = inngestSinks(async (events) => void sent.push(...events));
    await sinks.send([{ id: 'x', name: 'trial.converted', data: { accountId: 'a' } }]);
    expect(sent).toHaveLength(1);
    await expect(
      sinks.cancel({ kind: 'cancel', subscriptionId: 'sub_1', reason: 'orphaned', source: 's' }),
    ).rejects.toThrow();
    await expect(
      sinks.alert({
        kind: 'alert',
        reason: 'dispute',
        accountId: null,
        subscriptionId: null,
        source: 's',
      }),
    ).rejects.toThrow();
  });
});
