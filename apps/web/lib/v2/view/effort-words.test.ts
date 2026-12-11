import { describe, expect, it } from 'vitest';
import { effortWords } from './result';

describe('effortWords: a fix’s stored effort, in the overview’s Effort column', () => {
  it('says minutes in words', () => {
    expect(effortWords({ effort: { kind: 'minutes', minutes: 10 } })).toBe('about ten minutes');
    expect(effortWords({ effort: { kind: 'minutes', minutes: 1 } })).toBe('about one minute');
  });

  it('says templates and deploys, each with its own number', () => {
    expect(effortWords({ effort: { kind: 'templates', templates: 1, deploys: 1 } })).toBe(
      'one template, one deploy',
    );
    expect(effortWords({ effort: { kind: 'templates', templates: 2, deploys: 3 } })).toBe(
      'two templates, three deploys',
    );
  });

  it('says nothing for a fix with no stored effort', () => {
    expect(effortWords({ effort: null })).toBeNull();
  });
});
