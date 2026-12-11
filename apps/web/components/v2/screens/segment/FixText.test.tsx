import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FixText } from './FixText';

const html = (text: string) => renderToStaticMarkup(<FixText text={text} />);

describe('FixText (note 183.2: code spans, not raw backticks)', () => {
  it('draws each paired span as code and drops its backticks', () => {
    const out = html('Add `Allow: /` to `robots.txt` today');
    expect(out).toMatch(
      /^Add <code[^>]*>Allow: \/<\/code> to <code[^>]*>robots\.txt<\/code> today$/,
    );
    expect(out).not.toContain('`');
  });

  it('leaves text without backticks as it is', () => {
    expect(html('Link the 7 orphan pages')).toBe('Link the 7 orphan pages');
  });

  it('keeps an unpaired backtick as written, after the paired spans', () => {
    const out = html('a `b` c ` d');
    expect(out).toMatch(/^a <code[^>]*>b<\/code> c ` d$/);
  });

  it('keeps a lone backtick', () => {
    expect(html('it`s')).toBe('it`s');
  });
});
