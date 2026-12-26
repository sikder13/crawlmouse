/** What a pasted list or a CSV of client sites is read as (issue #542). */
import { describe, expect, it } from 'vitest';
import { IMPORT_MAX, planImport } from './import-list';

const hosts = (text: string) => {
  const plan = planImport(text);
  if (!plan.ok) throw new Error(`refused: ${plan.code}`);
  return plan.entries.map((e) => e.host);
};
const many = (n: number) => Array.from({ length: n }, (_, i) => `client-${i + 1}.example`);

describe('planImport', () => {
  it.each([
    ['one a line', 'a.example\nb.example\nc.example'],
    ['Windows line ends and blank lines', 'a.example\r\n\r\nb.example\r\nc.example\r\n'],
    ['one line, commas', 'a.example, b.example, c.example'],
    ['one line, semicolons', 'a.example; b.example; c.example'],
    ['full addresses', 'https://A.example/shop\nhttp://b.example\nc.example/'],
    ['a one-column CSV', 'Domain\na.example\nb.example\nc.example'],
    ['a byte order mark and quotes', '\uFEFF"Website"\n"a.example"\n"b.example"\n"c.example"'],
    [
      'the address column of a CSV',
      'Client,Website,Notes\n"Acme, Inc.",a.example,x.example\nBeta,b.example,"two\nlines"\n"Say ""C""",c.example,',
    ],
    ['a semicolon CSV', 'Client;URL\nAcme, Inc.;a.example\nBeta;b.example\nGamma;c.example'],
    ['a tab-separated copy', 'Client\tSite\nAcme\ta.example\nBeta\tb.example\nGamma\tc.example'],
  ])('reads %s', (_name, text) => {
    expect(hosts(text)).toEqual(['a.example', 'b.example', 'c.example']);
  });

  it('keeps what is not an address as an entry, in its place, beside the ones that are', () => {
    expect(planImport('a.example\nnot a site\n10.0.0.1\nb.example')).toEqual({
      ok: true,
      entries: [
        { input: 'a.example', host: 'a.example', repeat: false },
        { input: 'not a site', host: null, repeat: false },
        { input: '10.0.0.1', host: null, repeat: false },
        { input: 'b.example', host: 'b.example', repeat: false },
      ],
    });
  });

  it('keeps a CSV line whose address cell is empty or missing, named by its other cells', () => {
    expect(planImport('Client,Domain\nAcme,\nBeta\nGamma,c.example')).toMatchObject({
      entries: [
        { input: 'Acme', host: null },
        { input: 'Beta', host: null },
        { input: 'c.example', host: 'c.example' },
      ],
    });
  });

  it('marks an address listed again, however it is written', () => {
    const plan = planImport('a.example\nhttps://A.example/\nb.example');
    expect(plan).toMatchObject({
      entries: [{ repeat: false }, { repeat: true }, { repeat: false }],
    });
  });

  it('takes 25 different entries, refuses 26 and names the 26th', () => {
    expect(IMPORT_MAX).toBe(25);
    expect(hosts(many(25).join('\n'))).toHaveLength(25);
    // A repeat is not another domain.
    expect(hosts([...many(25), 'client-1.example'].join('\n'))).toHaveLength(26);
    expect(planImport(many(26).join('\n'))).toEqual({
      ok: false,
      code: 'too_many_domains',
      count: 26,
      over: 'client-26.example',
    });
  });

  it('refuses a list with nothing in it', () => {
    for (const text of ['', ' \n\n', ',,\n,', 'Domain\n']) {
      expect(planImport(text), JSON.stringify(text)).toEqual({ ok: false, code: 'empty_list' });
    }
  });
});
