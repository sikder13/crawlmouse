import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./AccountScreen.module.css', () => ({
  default: { inlineForm: 'inlineForm', actionCheckbox: 'actionCheckbox' },
}));

import { sitePreview } from '../../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { ActionControl } from './ActionControl';
import { LiveActions } from './LiveActions';

describe('ActionControl checkbox keyboard focus', () => {
  it('gives the removal confirmation the same focus ring as standard inputs', () => {
    const remove = sitePreview('home').settings.rows.find(
      (r) => r.label === 'Remove this site',
    )!.action!;
    const html = renderToStaticMarkup(
      <LiveActions>
        <ActionControl action={remove} />
      </LiveActions>,
    );
    const checkbox = html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0];
    expect(checkbox).toBeDefined();
    expect(checkbox).toContain('class="actionCheckbox"');

    const css = readFileSync(new URL('./AccountScreen.module.css', import.meta.url), 'utf8');
    const field = readFileSync(new URL('../../Field.module.css', import.meta.url), 'utf8');
    const focus = css.match(/\.actionCheckbox:focus-visible\s*\{([^}]*)\}/)?.[1];
    const standard = field.match(/\.input:focus-visible\s*\{([^}]*)\}/)?.[1];
    expect(standard).toBeDefined();
    expect(focus?.trim()).toBe(standard?.trim());
  });
});
