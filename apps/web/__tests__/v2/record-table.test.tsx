import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RecordTable } from '../../components/v2/RecordTable';

const columns = [{ header: 'Signal' }, { header: 'Status' }, { header: 'Where', mono: true }];

describe('RecordTable', () => {
  const html = renderToStaticMarkup(
    <RecordTable
      label="Signals"
      columns={columns}
      rows={[
        { key: 'a', cells: ['llms.txt', 'absent', '/llms.txt'] },
        { key: 'b', cells: ['schema', 'present', 'JSON-LD'] },
      ]}
    />,
  );

  it('names each row by its first cell, as a row header', () => {
    expect(html.match(/<th scope="row" role="rowheader"[^>]*>llms\.txt</)).not.toBeNull();
    expect(html.match(/role="rowheader"/g)).toHaveLength(2);
  });

  it('gives every other cell its column’s name, hidden from a screen reader, for the phone card', () => {
    const labels = [...html.matchAll(/<span[^>]*aria-hidden="true">([^<]*)<\/span>/g)].map(
      (m) => m[1],
    );
    expect(labels).toEqual(['Status', 'Where', 'Status', 'Where']);
  });

  it('keeps the table’s roles explicit, so a phone’s block layout does not drop them', () => {
    for (const r of ['table', 'rowgroup', 'row', 'columnheader', 'rowheader', 'cell'])
      expect(html).toContain(`role="${r}"`);
  });

  it('refuses a row with the wrong number of cells', () => {
    expect(() =>
      renderToStaticMarkup(
        <RecordTable label="x" columns={columns} rows={[{ key: 'z', cells: ['only one'] }]} />,
      ),
    ).toThrow(/row z has 1 cells for 3 columns/);
  });
});
