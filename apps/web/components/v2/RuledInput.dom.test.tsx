// @vitest-environment jsdom
/** A field that breaks its rule keeps its form from posting, says its own sentence, and keeps the text. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NAME_TOO_LONG, SLACK_ADDRESS_REFUSED } from '../../lib/v2/copy/settings-notices';
import { integrationsView } from '../../lib/v2/view/integrations';
import { settingsView } from '../../lib/v2/view/settings';
import { fixture } from '../../lib/v2/fixtures';
import { breaksRule } from './RuledInput';
import { IntegrationsScreen } from './screens/integrations/IntegrationsScreen';
import { LiveActions } from './screens/account/LiveActions';
import { SettingsScreen } from './screens/settings/SettingsScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bad = fixture('bad-site');
const viewer = { accountId: 'a0000000-0000-4000-8000-000000000001', now: bad.as_of };
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const type = (el: HTMLInputElement, value: string) =>
  act(() => {
    // The native setter, so React sees the change as typing.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const posts = (el: HTMLInputElement) => el.form!.checkValidity();

describe('a field with a rule', () => {
  it('the name in Settings: 80 characters, markup or not', () => {
    act(() =>
      root.render(
        <LiveActions>
          <SettingsScreen data={settingsView(bad, viewer)} />
        </LiveActions>,
      ),
    );
    const name = host.querySelector<HTMLInputElement>('input[name="name"]')!;
    const long = '<b>Studio</b>'.repeat(7);
    type(name, long);
    expect(posts(name)).toBe(false);
    expect(name.validationMessage).toBe(NAME_TOO_LONG);
    expect(name.value).toBe(long);
    type(name, `  ${'a'.repeat(80)}  `);
    expect(posts(name)).toBe(true);
    type(name, '<b>Studio</b>');
    expect(posts(name)).toBe(true);
  });

  it('the Slack address: Slack’s own alone, and what was typed stays', () => {
    act(() =>
      root.render(
        <LiveActions>
          <IntegrationsScreen data={integrationsView(bad, viewer, null, 'owner')} />
        </LiveActions>,
      ),
    );
    const url = host.querySelector<HTMLInputElement>('input[name="slackWebhookUrl"]')!;
    type(url, 'https://example.com/hook');
    expect(posts(url)).toBe(false);
    expect(url.validationMessage).toBe(SLACK_ADDRESS_REFUSED);
    expect(url.value).toBe('https://example.com/hook');
    type(url, 'https://hooks.slack.com/services/T000/B000/abc');
    expect(posts(url)).toBe(true);
  });

  it('an empty value is the browser’s to refuse, where the field is required', () => {
    expect(breaksRule('', { max: 3, pattern: '^a+$', says: 'x' })).toBe(false);
  });
});
