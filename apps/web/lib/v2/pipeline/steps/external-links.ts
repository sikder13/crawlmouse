/**
 * F-11's external links check, the step bodies (inngest/external-links.ts orchestrates them).
 *
 * `plan` is the plan gate: it reads nothing of the check, and stores nothing, unless the account that
 * keeps the check is on Pro or Agency when it finishes. Then it joins what the crawl batches recorded
 * (engine external-links/collect.ts: at most 500 URLs, most linked first) and stores them with no
 * outcome. `probe` asks the ones with no outcome through `deps.discover.fetch`, which production wires
 * to the engine's `safeFetch` (the SSRF guard, §5), and stores what each answered, so a retried step
 * asks again only what the failed one had not stored.
 */
import { NOT_REACHED, planExternalLinks, probeExternalLinks } from '@crawlmouse/engine/v2/pipeline';
import type { CheckFinished } from '../../../../../../inngest/check-events';
import type { ExternalLinkSteps } from '../../../../../../inngest/external-links';
import { effectiveTier } from '../../../entitlement-v2';
import { getJson, putJson } from '../evidence';
import {
  ExternalLinksCheckSchema,
  storedExternalLinks,
  type ExternalLinksCheck,
} from '../external-links';
import type { StepDeps } from './deps';
import { loadExternalLinks, ownerOf, pathOf } from './stored';

const left = (c: ExternalLinksCheck): number => c.links.filter((l) => l.outcome === null).length;

export function externalLinkSteps(deps: StepDeps): ExternalLinkSteps {
  const write = (check: CheckFinished, value: ExternalLinksCheck) =>
    putJson(deps.evidence, pathOf(check, 'external-links'), value);
  return {
    async plan(check) {
      const nothing = { links: 0, at: deps.now() };
      if (check.accountId === null) return nothing;
      const clock = await deps.store.accountClock(check.accountId);
      if (effectiveTier(clock, new Date(deps.now())) === 'free') return nothing;
      const plan = planExternalLinks(await loadExternalLinks(deps, check));
      // Null: the worker that crawled this check recorded no external links, so there is no result.
      if (plan === null) return nothing;
      await write(check, {
        version: 1,
        state: plan.links.length > 0 ? 'running' : 'done',
        found: plan.found,
        not_kept: plan.not_kept,
        links: plan.links.map((l) => ({ ...l, outcome: null })),
      });
      return { links: plan.links.length, at: deps.now() };
    },

    async probe(check, stepMs) {
      const stored = ExternalLinksCheckSchema.parse(
        await getJson(deps.evidence, pathOf(check, 'external-links')),
      );
      const { fetch, userAgent } = deps.discover;
      const asked = await probeExternalLinks(
        stored.links.filter((l) => l.outcome === null).map((l) => l.url),
        { fetch, userAgent, now: deps.now },
        deps.now() + stepMs,
      );
      const links = stored.links.map((l) => ({ ...l, outcome: asked.get(l.url) ?? l.outcome }));
      const remaining = left({ ...stored, links });
      await write(check, { ...stored, links, state: remaining === 0 ? 'done' : 'running' });
      return { left: remaining, at: deps.now() };
    },

    async finish(check) {
      const stored = await storedExternalLinks(deps.evidence, ownerOf(check));
      // Nothing was planned, or nothing can be read: there is no record to end.
      if (stored === null) return { not_reached: 0 };
      const links = stored.links.map((l) => ({ ...l, outcome: l.outcome ?? NOT_REACHED }));
      await write(check, { ...stored, links, state: 'done' });
      return { not_reached: left(stored) };
    },
  };
}
