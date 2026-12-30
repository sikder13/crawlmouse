import * as engine from '@crawlmouse/engine';
import * as ssrfGuard from '@crawlmouse/engine/ssrf-guard';
import * as stableIdEntry from '@crawlmouse/engine/stable-id';
import * as pipelineSurface from '@crawlmouse/engine/v2/pipeline';
import { describe, expect, it, vi } from 'vitest';
import * as check from '../../../inngest/check';
import * as bounds from '../../../inngest/full-render-time';
import * as deployBucket from '../lib/v2/pipeline/deploy-bucket';
import { checkIdOfKey } from '../lib/v2/pipeline/ids';
import * as limits from '../lib/v2/pipeline/limits';

/**
 * Issue #739: the small modules the dashboard's path reads in place of the engine's root, its pipeline
 * entry and the check's background job. Each old entry point must give the same function or value, and
 * what the function answers must not have moved.
 */
describe('the narrow entry points are the old ones', () => {
  it('validateUrlOrThrow is one function, from the root and from ./ssrf-guard', () => {
    expect(ssrfGuard.validateUrlOrThrow).toBeTypeOf('function');
    expect(ssrfGuard.validateUrlOrThrow).toBe(engine.validateUrlOrThrow);
  });

  it('stableId is one function, from ./v2/pipeline and from ./stable-id', () => {
    expect(stableIdEntry.stableId).toBeTypeOf('function');
    expect(stableIdEntry.stableId).toBe(pipelineSurface.stableId);
  });

  it('the check limits are the same values from the narrow module, the job and the app', () => {
    expect(bounds.PACE).toBeDefined();
    expect(check.PACE).toBe(bounds.PACE);
    expect(limits.PACE).toBe(bounds.PACE);
    for (const name of ['FIRST_ACCEPT_BY_S', 'LARGE_CHECK_ABOVE', 'QUEUE_WAIT_MAX_S'] as const) {
      expect(bounds[name], name).toBeTypeOf('number');
      expect(check[name], name).toBe(bounds[name]);
      expect(limits[name], name).toBe(bounds[name]);
    }
    expect(limits.cadenceFor).toBe(check.cadenceFor);
    expect(limits.STEP_OUTPUT_BYTES).toBe(check.STEP_OUTPUT_BYTES);
  });

  it('the buckets are the same values from the narrow module and from limits.ts', () => {
    expect(limits.MANUAL_BUCKET_S).toBe(deployBucket.MANUAL_BUCKET_S);
    expect(limits.DEPLOY_BUCKET_S).toBe(deployBucket.DEPLOY_BUCKET_S);
  });
});

describe('the moved limits keep their values', () => {
  it('as they were in inngest/check.ts and limits.ts before the move', () => {
    expect(bounds.PACE).toEqual({
      pollStartS: 5,
      pollMaxS: 30,
      signalWaitS: 60,
      pollGraceS: 60,
      busyWaitS: 30,
      claimWaitS: 60,
      claimWaits: 5,
      discoverS: 60,
      finishS: 7420,
      maxCrawlBatches: 44,
    });
    expect(bounds.QUEUE_WAIT_MAX_S).toBe(900);
    expect(bounds.LARGE_CHECK_ABOVE).toBe(500);
    // 5 claim waits of 60 s, 60 s of discovery and the 900 s wait budget.
    expect(bounds.FIRST_ACCEPT_BY_S).toBe(1260);
    expect(deployBucket.MANUAL_BUCKET_S).toBe(120);
    expect(deployBucket.DEPLOY_BUCKET_S).toBe(600);
  });
});

describe('validateUrlOrThrow through ./ssrf-guard', () => {
  const resolvingTo = (...addresses: string[]) => ({ resolver: vi.fn(async () => addresses) });

  it.each(['93.184.215.14', '8.8.8.8', '2606:4700:4700::1111'])(
    'accepts a host at the public address %s',
    async (address) => {
      const opts = resolvingTo(address);
      const url = await ssrfGuard.validateUrlOrThrow('https://example.com/a', opts);
      expect(url.href).toBe('https://example.com/a');
      expect(opts.resolver).toHaveBeenCalledWith('example.com');
    },
  );

  it.each([
    ['private', '10.0.0.7'],
    ['private', '172.16.0.1'],
    ['private', '192.168.1.1'],
    ['loopback', '127.0.0.1'],
    ['link local, the cloud metadata address', '169.254.169.254'],
    ['shared address space', '100.64.0.1'],
    ['unspecified', '0.0.0.0'],
    ['multicast', '224.0.0.1'],
    ['reserved', '240.0.0.1'],
    ['documentation', '192.0.2.1'],
    ['IPv6 loopback', '::1'],
    ['IPv6 unique local', 'fd00::1'],
    ['IPv6 link local', 'fe80::1'],
    ['IPv4-mapped private', '::ffff:10.0.0.7'],
  ])('refuses a host at a %s address, %s', async (_kind, address) => {
    await expect(
      ssrfGuard.validateUrlOrThrow('https://example.com/', resolvingTo(address)),
    ).rejects.toThrow(/private or reserved IP/);
  });

  it('refuses a host with one private address among public ones', async () => {
    await expect(
      ssrfGuard.validateUrlOrThrow('https://example.com/', resolvingTo('8.8.8.8', '10.0.0.7')),
    ).rejects.toThrow(/private or reserved IP \(10\.0\.0\.7\)/);
  });

  it('refuses a host that does not resolve, another scheme, and credentials', async () => {
    await expect(
      ssrfGuard.validateUrlOrThrow('https://example.com/', resolvingTo()),
    ).rejects.toThrow(/DNS resolution failed/);
    const open = resolvingTo('8.8.8.8');
    await expect(ssrfGuard.validateUrlOrThrow('ftp://example.com/', open)).rejects.toThrow(
      /scheme/,
    );
    await expect(ssrfGuard.validateUrlOrThrow('https://a:b@example.com/', open)).rejects.toThrow(
      /Credentials/,
    );
    expect(open.resolver).not.toHaveBeenCalled();
  });
});

describe('stableId through ./stable-id', () => {
  // Computed outside this codebase: SHA-256 of each part as `{length}:{part};`, its first 16 bytes
  // with the version 8 and RFC 9562 variant bits set.
  it.each([
    [['check_request', 'check:site-1:manual:1'], '7e16c4fe-dfe6-81c9-b7f8-83c72f7bdf90'],
    [['a', 'bc'], '22820a03-ed72-8535-8ea9-d789a4f9ccc0'],
    [['ab', 'c'], 'edff684d-af2c-827c-92e3-aed18740d3b1'],
  ])('gives %j the id it gave before', (parts, id) => {
    expect(stableIdEntry.stableId(...parts)).toBe(id);
  });

  it('is the id a check request key names', () => {
    expect(checkIdOfKey('check:site-1:manual:1')).toBe('7e16c4fe-dfe6-81c9-b7f8-83c72f7bdf90');
  });
});
