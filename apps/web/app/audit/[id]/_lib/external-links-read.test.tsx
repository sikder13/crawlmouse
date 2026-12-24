/**
 * F-11: the Links page's external links card is read for a kept audit on Pro or Agency only. A Free
 * account gets no result even when one is stored, as after a move from Pro to Free: nothing is read
 * from storage, and the page draws no word of the check. `plan` is `pro` for Pro and Agency alike
 * (`loadCheckFor`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { externalSample } from '../../../(v2-preview)/v2-preview/_preview/segments';
import { fixture } from '../../../../lib/v2/fixtures';
import { putJson } from '../../../../lib/v2/pipeline/evidence';
import { memoryEvidenceStore } from '../../../../lib/v2/pipeline/test-support/memory-evidence';
import { evidencePath } from '../../../../lib/v2/pipeline/types';
import type { ReadyCheck } from './page-data';

vi.mock('server-only', () => ({}));
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const evidence = memoryEvidenceStore();
const get = vi.spyOn(evidence, 'get');
vi.mock('../../../../lib/v2/pipeline/public-deps', () => ({
  requestAccess: async () => ({ deps: { evidence }, viewer: {} }),
}));

const { SegmentBody, externalLinks } = await import('./ReadyPage');

const dataset = structuredClone(fixture('built-site'));
const check = dataset.checks[0]!;
const site = dataset.sites.find((s) => s.id === check.site_id)!;
site.account_id = ACCOUNT;

const readOf = (over: Partial<{ kept: boolean; plan: 'free' | 'pro' }> = {}): ReadyCheck =>
  ({
    state: 'ready',
    dataset,
    checkId: check.id,
    kept: true,
    plan: 'pro',
    competitors: 0,
    map: null,
    ...over,
  }) as unknown as ReadyCheck;

const page = async (read: ReadyCheck) =>
  renderToStaticMarkup(
    <SegmentBody read={read} segment="links" external={await externalLinks(read)} />,
  );

describe('who sees the stored external links check', () => {
  beforeEach(async () => {
    await putJson(
      evidence,
      evidencePath({ accountId: ACCOUNT, siteId: site.id, checkId: check.id }, 'external-links'),
      externalSample(`https://${site.host}`),
    );
    get.mockClear();
  });

  it('a paid account: the stored result is on the page', async () => {
    const markup = await page(readOf());
    expect(markup).toContain('External links');
    expect(markup).toContain('https://partner.example/spring-offer');
  });

  it.each([
    ['a Free account', { plan: 'free' as const }],
    ['an audit no account keeps', { kept: false }],
  ])('%s: storage is not asked and the page says nothing of the check', async (_who, over) => {
    const read = readOf(over);
    expect(await externalLinks(read)).toBeNull();
    expect(get).not.toHaveBeenCalled();
    const markup = await page(read);
    expect(markup).not.toContain('External links');
    expect(markup).not.toContain('partner.example');
  });
});
