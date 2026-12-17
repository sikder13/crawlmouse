import { describe, expect, it } from 'vitest';
import {
  ctaProps,
  destinationOf,
  findingOfDoor,
  SECTION_SURFACE,
  upgradeClickProps,
} from './funnel-props';

const UUID = '3f2b9c1e-8d4a-4b6f-9a1c-2e7d5f0b8c3a';

describe('destinationOf (A-2)', () => {
  it('keeps an in-page anchor and a plain path as they are', () => {
    expect(destinationOf('#keep')).toBe('#keep');
    expect(destinationOf('/pricing')).toBe('/pricing');
  });

  it('writes an id in a path as ~, drops a token or fragment, and keeps utm_* and ref', () => {
    expect(destinationOf(`/audit/${UUID}/overview?token=t#x`)).toBe('/audit/~/overview');
    expect(destinationOf('/signup?plan=pro&utm_source=hero&ref=a1')).toBe(
      '/signup?utm_source=hero&ref=a1',
    );
    expect(destinationOf(`https://crawlmouse.com/sites/${UUID}?code=c`)).toBe(
      'https://crawlmouse.com/sites/~',
    );
  });

  it('never sends a mail address', () => {
    expect(destinationOf('mailto:sales@example.com')).toBe('mailto');
    expect(destinationOf('MAILTO:a@b.example')).toBe('mailto');
  });

  it('does not take an anchor that could hold an id for a static one', () => {
    expect(destinationOf('#agency-plus')).toBe('#agency-plus');
    for (const id of [UUID, `a${UUID.slice(1)}`, 'fix-12']) {
      expect(destinationOf(`#${id}`), id).toBe('~');
    }
  });
});

describe('ctaProps and upgradeClickProps (A-2)', () => {
  it('names the call to action, where it is and where it goes', () => {
    expect(ctaProps('plan_pro', 'pricing', '/signup?plan=pro')).toEqual({
      cta_id: 'plan_pro',
      location: 'pricing',
      destination: '/signup',
    });
  });

  it('sends return_to without the check id', () => {
    const p = upgradeClickProps('locked_fix', 'fix_wall', `/audit/${UUID}/fix/abc`);
    expect(p).toEqual({
      trigger: 'locked_fix',
      surface: 'fix_wall',
      return_to: '/audit/~/fix/abc',
    });
    expect(JSON.stringify(p)).not.toContain(UUID);
  });
});

describe('findingOfDoor (A-2)', () => {
  it('reads the section from the door’s link and maps it to its grade', () => {
    expect(findingOfDoor(`/audit/${UUID}/access`, 'bad')).toEqual({
      type: 'access',
      severity: 'bad',
      surface: 'ai',
    });
    expect(findingOfDoor(`/audit/${UUID}/structure?x=1`, 'warn')).toEqual({
      type: 'structure',
      severity: 'warn',
      surface: 'seo',
    });
  });

  it('gives each section one of the two grades', () => {
    for (const [key, surface] of Object.entries(SECTION_SURFACE)) {
      expect(['seo', 'ai'], key).toContain(surface);
      expect(findingOfDoor(`/audit/x/${key}`, 'ok')?.surface).toBe(surface);
    }
  });

  it('has none for a preview’s door, the Changes door, or a prototype key', () => {
    expect(findingOfDoor('#', 'ok')).toBeNull();
    expect(findingOfDoor('/audit/x/changes', 'ok')).toBeNull();
    expect(findingOfDoor('/audit/x/__proto__', 'ok')).toBeNull();
    expect(findingOfDoor('/audit/x/toString', 'ok')).toBeNull();
  });
});
