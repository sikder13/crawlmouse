/**
 * The fix page reads no link edge (pipeline/load.ts EdgeRead 'none', e1 note 030): what it shows of
 * every fix of every fixture, on either plan, is the same with the check's link graph and without it.
 */
import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES, fixture } from '../../lib/v2/fixtures';
import { fixView } from '../../lib/v2/view/fix';

describe('the fix page without the link graph', () => {
  const cases = FIXTURE_NAMES.flatMap((name) => {
    const d = fixture(name);
    return d.checks.flatMap((c) =>
      d.fixes
        .filter((f) => f.site_id === c.site_id)
        .flatMap((f) =>
          (['free', 'pro'] as const).map((plan) => [name, c.id, f.id, plan] as const),
        ),
    );
  });

  it('has fixes to try, and fixtures whose checks hold links', () => {
    expect(cases.length).toBeGreaterThan(10);
    // Most of them are views, not refusals that would read the same either way.
    const shown = cases.filter(([name, checkId, fixId, plan]) => {
      try {
        fixView(fixture(name), checkId, fixId, { plan });
        return true;
      } catch {
        return false;
      }
    });
    expect(shown.length).toBeGreaterThan(cases.length / 2);
    expect(FIXTURE_NAMES.filter((n) => fixture(n).link_edges.length > 0).length).toBeGreaterThan(1);
  });

  it.each(cases)(
    '%s check %s fix %s on %s: the same view with no edge',
    (name, checkId, fixId, plan) => {
      const d = fixture(name);
      const show = (edges: typeof d.link_edges) => {
        try {
          return fixView({ ...d, link_edges: edges }, checkId, fixId, { plan });
        } catch (e) {
          return { threw: (e as Error).message };
        }
      };
      expect(show([])).toEqual(show(d.link_edges));
    },
  );
});
