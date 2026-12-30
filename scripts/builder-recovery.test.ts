import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

type Step = {
  name?: string;
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  'timeout-minutes'?: number;
  'continue-on-error'?: boolean;
  env?: Record<string, string>;
  with?: Record<string, string | number>;
};

type Workflow = {
  concurrency: { group: string; 'cancel-in-progress': boolean };
  jobs: { build: { 'timeout-minutes': number; steps: Step[] } };
};

const workflow = parse(
  readFileSync(join(root, '.github/workflows/builder.yml'), 'utf8'),
) as Workflow;
const steps = workflow.jobs.build.steps;
const find = (name: string): Step => {
  const step = steps.find((s) => s.name === name);
  if (!step) throw new Error('Missing workflow step: ' + name);
  return step;
};

describe('build workflow progress and recovery', () => {
  it('passes recovery, privacy and progress integration tests', () => {
    const output = execFileSync('python3', ['-B', 'scripts/builder-recovery-tests.py'], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 180000,
    });
    expect(output).toBe('');
  }, 180000);

  it('leaves time after implementation for recovery', () => {
    const implement = find('Implement');
    expect(workflow.jobs.build['timeout-minutes']).toBe(300);
    expect(implement['timeout-minutes']).toBe(285);
    expect(implement.env?.BASH_MAX_TIMEOUT_MS).toBe('7200000');
    expect(implement.env?.BASH_DEFAULT_TIMEOUT_MS).toBeUndefined();

    const args = String(implement.with?.claude_args ?? '');
    const line = args.split('\n').find((l) => l.startsWith("--settings '"));
    expect(line).toBeDefined();
    const settings = JSON.parse(line!.slice("--settings '".length, -1));
    expect(settings.includeCoAuthoredBy).toBe(false);
    expect(settings.attribution).toEqual({ commit: '', pr: '', sessionUrl: false });
    expect(settings.hooks.PreToolUse[0].matcher).toBe('Bash');
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain(
      'builder-helpers/builder-progress.py',
    );
    expect(args).toContain('--max-turns 200');
  });

  it('always prepares recovery and uploads only the encrypted archive', () => {
    const prepare = find('Prepare progress and recovery');
    const recovery = find('Prepare recovery data');
    const upload = find('Save recovery artifact');
    expect(steps.indexOf(prepare)).toBeLessThan(steps.indexOf(find('Implement')));
    expect(steps.indexOf(recovery)).toBe(steps.indexOf(find('Implement')) + 1);
    expect(steps.indexOf(upload)).toBe(steps.indexOf(recovery) + 1);
    expect(steps.indexOf(upload)).toBeLessThan(steps.indexOf(find('Show the result summary')));
    expect(recovery.if).toBe('always()');
    expect(upload.if).toBe(
      "always() && steps.recovery.outcome == 'success' && steps.recovery.outputs.saved == 'true'",
    );
    expect(recovery['timeout-minutes']).toBe(5);
    expect(upload['timeout-minutes']).toBe(5);
    expect(upload.uses).toBe('actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a');
    expect(upload.with?.['retention-days']).toBe(3);
    expect(upload.with?.path).toBe(
      '$' + '{{ runner.temp }}' + '/builder-recovery/recovery.tar.age',
    );
    expect(String(recovery.run)).toContain('builder-helpers/builder-recovery.py');
    expect(String(recovery.run)).not.toMatch(/git\s+push|cancel/);

    const source = readFileSync(
      join(root, '.github/workflows/scripts/builder-recovery.py'),
      'utf8',
    );
    expect(source).toContain('[age, "-r", key]');
    expect(source).toContain('age-encryption.org/v1');
  });

  it('keeps existing concurrency and hidden session output', () => {
    expect(workflow.concurrency['cancel-in-progress']).toBe(false);
    expect(workflow.concurrency.group).toContain('builder-');
    const implement = find('Implement');
    expect(implement.with?.show_full_output).toBeUndefined();
  });

  it('generates a working command wrapper', () => {
    const dir = mkdtempSync(join(tmpdir(), 'builder-wrapper-'));
    try {
      const home = join(dir, 'home');
      mkdirSync(join(home, '.local/bin'), { recursive: true });
      const cli = join(home, '.local/bin/claude');
      writeFileSync(cli, '#!/bin/sh\nprintf "%s\\n" "$@"\n');
      chmodSync(cli, 0o755);
      const script = find('Prepare the CLI wrapper').run!;
      const withoutInstall = script
        .split('\n')
        .filter((l) => !l.startsWith('curl '))
        .join('\n');
      const env = { ...process.env, HOME: home, RUNNER_TEMP: dir };
      execFileSync('bash', ['-c', withoutInstall], { env });
      const output = execFileSync(join(dir, 'claude'), ['one argument', 'two'], {
        env,
        encoding: 'utf8',
      });
      expect(output).toBe('one argument\ntwo\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
