import { describe, expect, it } from 'vitest';
import { createRenewalReminderFn, type RenewalReminderPorts } from './renewal-reminder';

type Handler = (ctx: {
  step: { run: (id: string, fn: () => unknown) => Promise<unknown> };
}) => Promise<unknown>;

const AT = Date.parse('2026-12-29T14:50:00.000Z');

async function run(over: Partial<RenewalReminderPorts>) {
  const steps: string[] = [];
  const fn = createRenewalReminderFn(() => ({
    now: () => AT,
    due: async () => ['sub_1', 'sub_2'],
    send: async () => 'sent',
    ...over,
  })) as unknown as { fn: Handler };
  const result = await fn
    .fn({
      step: {
        run: async (id, body) => {
          steps.push(id);
          return body();
        },
      },
    })
    .catch((e: Error) => e);
  return { steps, result };
}

describe('crawlmouse.billing.renewal-reminder', () => {
  it('sends each due subscription in a step of its own, at the time read once', async () => {
    const at: number[] = [];
    const { steps, result } = await run({
      send: async (id, when) => {
        at.push(when.getTime());
        return id === 'sub_1' ? 'sent' : 'done';
      },
    });
    expect(steps).toEqual(['now', 'due', 'send-sub_1', 'send-sub_2']);
    expect(at).toEqual([AT, AT]);
    expect(result).toEqual({ due: 2, outcomes: { sent: 1, done: 1 } });
  });

  it('a send that fails does not hold up the next, and the run ends failed naming it', async () => {
    const { steps, result } = await run({
      send: async (id) => {
        if (id === 'sub_1') throw new Error('provider down');
        return 'sent';
      },
    });
    expect(steps).toContain('send-sub_2');
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe('renewal reminder: 1 of 2 failed: sub_1');
  });
});
