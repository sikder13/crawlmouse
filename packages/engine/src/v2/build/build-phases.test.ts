/**
 * buildCheckWithStatus tells its caller as each phase ends, so the build step can time them (note 086
 * item 6). The callback is told and changes nothing: the rows are the same bytes with or without it.
 */
import { describe, expect, it } from 'vitest';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import { BUILD_PHASES, buildCheckWithStatus, serialiseBuilt } from './build.js';

describe('buildCheckWithStatus: the phases it ends', () => {
  it('ends each phase once, in order, and builds the same rows as without the callback', () => {
    const ended: string[] = [];
    const told = buildCheckWithStatus(recordedBuild(), (p) => ended.push(p));
    expect(ended).toEqual([...BUILD_PHASES]);
    expect(serialiseBuilt(told.built)).toBe(
      serialiseBuilt(buildCheckWithStatus(recordedBuild()).built),
    );
  });
});
