/** Issue #647, the proof report and the reports list, worked out from the record they are given. */
import { describe, expect, it } from 'vitest';
import { decemberProof, exampleProof, LISTED_REPORTS } from '../../fixtures/v2/proof';
import type { ShellView } from './account-shell';
import { proofFromRecord, type ProofRecord } from './proof-from-record';
import { proofListView, proofReportView } from './proof-reports';

const shell = {} as ShellView;
const INDIANA = 'America/Indiana/Indianapolis';
const DECEMBER_PROOF = decemberProof(INDIANA);
const from = (over: Partial<ProofRecord>) => proofFromRecord({ ...DECEMBER_PROOF, ...over });

describe('the December report, from its fixture', () => {
  const p = proofFromRecord(DECEMBER_PROOF);

  it('says the board’s headline and where the site stands', () => {
    expect(p.title).toBe(
      'In December, example-outfitter.com went from B- to A- for AI readability, and 3 fixes were proven.',
    );
    expect(p.stands.rows).toEqual([
      { label: 'Technical SEO', value: 'A- 88.1', note: 'was B 74.0 on Mon 30 Nov' },
      { label: 'AI readability', value: 'A- 87.2', note: 'was B- 70.2 on Mon 30 Nov' },
      { label: 'Watched', value: '27 of 28 days', note: null },
    ]);
  });

  it('says its period, and each time on the account’s own clock with its zone', () => {
    expect(p.lead).toMatch(/^It covers Tue 1 Dec to Mon 28 Dec\. /);
    expect(JSON.stringify(p)).not.toContain('UTC');
    const la = proofFromRecord(decemberProof('America/Los_Angeles'));
    expect(la.lead).toMatch(/^It covers Tue 1 Dec to Mon 28 Dec\. /);
    expect(la.incidents.map((i) => i.started)).toEqual([
      'Wed 9 Dec, 03:00 PST',
      'Sun 27 Dec, 18:40 PST',
    ]);
  });

  it('says what it did not measure, from the pages, the audits and the missed look', () => {
    expect(p.notMeasured.join(' ')).toBe(
      'The real crawlers’ own visits were not measured; access is from your robots.txt and from our test carrying each crawler’s name. 25 of 214 pages were watched daily; all 214 were read in the six full audits. Fri 25 Dec was not checked.',
    );
  });

  it('lists fixes in the order they were proven, and draws each audit', () => {
    expect(p.fixes.map((f) => f.proven)).toEqual(['Mon 14 Dec', 'Thu 17 Dec', 'Mon 21 Dec']);
    expect(p.chart!.seo).toEqual([74, 76.4, 80.9, 82.3, 86.7, 88.1]);
    expect(p.chart!.ai).toHaveLength(6);
  });

  it('pairs an incident with its recovery, and leaves one with none open', () => {
    expect(p.incidents.map((i) => [i.started, i.lasted, i.state.label])).toEqual([
      ['Wed 9 Dec, 06:00 EST', '2 days', 'Recovered'],
      ['Sun 27 Dec, 21:40 EST', '10 hours so far', 'Still open'],
    ]);
  });
});

describe('the lead names an incident still open', () => {
  const recovery = {
    kind: 'recovery',
    incident: 'incident-2',
    at: '2026-12-28T06:00:00-05:00',
  } as const;

  it('says nothing of incidents when each one recovered', () => {
    const p = from({ events: [...DECEMBER_PROOF.events, recovery] });
    expect(p.incidents).toHaveLength(2);
    expect(p.lead).toBe('It covers Tue 1 Dec to Mon 28 Dec.');
    expect(p.leadVerdicts).toEqual([]);
  });

  it('names the one that is open, and the day it began', () => {
    const p = proofFromRecord(DECEMBER_PROOF);
    expect(p.lead).toBe(
      'It covers Tue 1 Dec to Mon 28 Dec. One incident is still open: OAI-SearchBot and ChatGPT-User blocked since Sun 27 Dec.',
    );
    expect(p.leadVerdicts).toEqual(['disallowed_by_robots']);
  });

  it('counts two, and names the one that began first', () => {
    const events = DECEMBER_PROOF.events.filter((e) => e.kind === 'incident');
    expect(from({ events }).lead).toBe(
      'It covers Tue 1 Dec to Mon 28 Dec. Two incidents are still open; the first is: PerplexityBot blocked since Wed 9 Dec.',
    );
  });

  it('counts one that recovered after the period as open at its end', () => {
    const late = { ...recovery, at: '2026-12-30T06:00:00-05:00' };
    expect(from({ events: [...DECEMBER_PROOF.events, late] }).lead).toContain(
      'One incident is still open: ',
    );
  });
});

describe('what counts, and what does not', () => {
  it('a fix whose latest re-check found it again is not proven', () => {
    const back = { fix: 'fix-1', at: '2026-12-28T06:00:00-05:00', resolved: false, measured: '40' };
    const p = from({ rechecks: [...DECEMBER_PROOF.rechecks, back] });
    expect(p.fixes.map((f) => f.key)).toEqual(['fix-2', 'fix-3']);
    expect(p.title).toContain('2 fixes were proven');
  });

  it('a re-check outside the period proves nothing in it', () => {
    const rechecks = DECEMBER_PROOF.rechecks.map((c) => ({
      ...c,
      at: '2027-01-04T06:00:00-05:00',
    }));
    expect(from({ rechecks }).fixes).toEqual([]);
    expect(from({ rechecks }).title).toMatch(/and no fix was proven\.$/);
  });

  it('an incident over before the period, or opened after it, is not in it', () => {
    const events: ProofRecord['events'] = [
      {
        kind: 'incident',
        incident: 'a',
        at: '2026-11-10T06:00:00-05:00',
        what: 'a',
        short: 'a',
        verdicts: [],
      },
      { kind: 'recovery', incident: 'a', at: '2026-11-12T06:00:00-05:00' },
      {
        kind: 'incident',
        incident: 'b',
        at: '2026-11-28T06:00:00-05:00',
        what: 'b',
        short: 'b',
        verdicts: [],
      },
      { kind: 'recovery', incident: 'b', at: '2026-12-02T06:00:00-05:00' },
      {
        kind: 'incident',
        incident: 'c',
        at: '2027-01-02T06:00:00-05:00',
        what: 'c',
        short: 'c',
        verdicts: [],
      },
    ];
    expect(from({ events }).incidents.map((i) => i.key)).toEqual(['b']);
  });

  it('compares with the last audit before the period and no earlier one', () => {
    const old = { ...DECEMBER_PROOF.audits[0]!, at: '2026-11-02T06:00:00-05:00' };
    const p = from({ audits: [old, ...DECEMBER_PROOF.audits] });
    expect(p.chart!.labels).toHaveLength(6);
    expect(p.notMeasured[1]).toContain('six full audits');
  });

  it('with one audit there is no change to draw or to claim', () => {
    const p = from({ audits: DECEMBER_PROOF.audits.slice(-1) });
    expect(p.chart).toBeNull();
    expect(p.title).toMatch(
      /^In December, example-outfitter\.com was graded A- for AI readability/,
    );
    expect(p.lead).toContain('The site’s history holds no earlier full audit to compare with.');
    expect(p.stands.rows[0]!.note).toBeNull();
  });

  it('a withheld grade is said to be missing, not carried as zero', () => {
    const audits = DECEMBER_PROOF.audits.map((a) => ({ ...a, aiReadability: null }));
    const p = from({ audits });
    expect(p.stands.rows[1]!.value).toBe('not graded');
    expect(p.title).toContain('was not graded for AI readability');
    expect(p.chart!.ai.every((v) => v === null)).toBe(true);
  });

  it('a period over two months is named by its days', () => {
    const p = from({
      period: { from: '2026-12-10T00:00:00-05:00', to: '2027-01-09T08:00:00-05:00' },
    });
    expect(p.title).toMatch(/^From 10 Dec to 9 Jan, /);
  });
});

describe('every proof report listed has its record', () => {
  it.each(LISTED_REPORTS.filter((r) => r.kind === 'proof'))('$id', (r) => {
    const p = proofFromRecord(exampleProof(r.id, INDIANA)!);
    expect(p.host).toBe(r.host);
    expect(r).toMatchObject({ kind: 'proof', open: `/reports/${p.id}` });
  });

  it('a first month’s report says one audit was run and that nothing was proven', () => {
    const p = proofFromRecord(exampleProof('example-outfitter-november', INDIANA)!);
    expect(p.title).toBe(
      'In November, example-outfitter.com was graded B- for AI readability, and no fix was proven.',
    );
    expect(p.lead).toBe(
      'It covers Sun 1 Nov to Mon 30 Nov. The site’s history holds no earlier full audit to compare with.',
    );
    expect(p.chart).toBeNull();
    expect(exampleProof('example-bakery-audit', INDIANA)).toBeNull();
  });
});

describe('the reports list', () => {
  const v = proofListView(LISTED_REPORTS, DECEMBER_PROOF, shell, INDIANA);

  it('says the board’s headline and lead, and its two buttons', () => {
    expect(v.headline.title).toBe('The December proof report for example-outfitter.com is ready.');
    expect(v.headline.lead).toBe(
      'It covers Tue 1 Dec to Mon 28 Dec: 2 grades, 3 fixes proven, 2 incidents and what was watched.',
    );
    expect(v.headline.actions.map((a) => [a.label, a.primary])).toEqual([
      ['Open the December report', true],
      ['Make a report now', false],
    ]);
  });

  it('gives each proof report its site, period and day made, newest first, and lists one audit', () => {
    expect(v.rows[0]).toMatchObject({
      report: 'Proof report',
      host: 'example-outfitter.com',
      period: 'Tue 1 Dec to Mon 28 Dec',
      made: 'Mon 28 Dec',
    });
    const proofs = v.rows.filter((r) => r.kind === 'proof');
    expect(proofs.length).toBeGreaterThan(1);
    for (const r of proofs) {
      expect(r.host).not.toBe('');
      expect(r.period).toMatch(/^\w{3} \d+ \w{3} to \w{3} \d+ \w{3}$/);
      expect(r.made).toMatch(/^\w{3} \d+ \w{3}$/);
    }
    expect(v.rows.filter((r) => r.kind === 'audit')).toHaveLength(1);
  });

  it('before the first report, it says when one appears and offers no button to make it', () => {
    const none = proofListView([], null, shell, INDIANA);
    expect(none.headline.title).toBe('No proof report has been made yet.');
    expect(none.headline.actions).toEqual([]);
    expect(none.headline.lead).toMatch(
      / Your first proof report appears here after the site’s first full audit\.$/,
    );
    expect(none.every).toEqual({ label: 'Files and exports', href: '/reports?view=files' });
  });

  it('the report’s page stands its headline beside where the site stands', () => {
    const page = proofReportView(DECEMBER_PROOF, shell);
    expect(page.headline.evidence!.title).toBe('Where it stands');
  });
});
