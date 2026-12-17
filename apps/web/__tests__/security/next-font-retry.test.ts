/**
 * `.github/workflows/scripts/next-font-retry.sh` (CTO notes 104, 108): CI runs a step again only when
 * next/font could not fetch from Google Fonts. Each case runs the real script around a small
 * command that prints what next printed in CI and exits as it did, so every rule is shown able to fail.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const SCRIPT = resolve(__dirname, '../../../../.github/workflows/scripts/next-font-retry.sh');

// What next 15.5.29 printed in CI. The build lines are from run 48140807770 (visual-shard (1,1), its
// production build). The dev line is as Playwright relayed the server's stderr in run 48127771780
// (visual-shard (2,1)), with the "[WebServer]" prefix and the colour codes around the mark.
const BUILD_FAILURE = [
  'Failed to compile.',
  '',
  'lib/marketing-fonts.ts',
  'An error occurred in `next/font`.',
  '',
  "TypeError: Cannot read properties of null (reading '1')",
  '> Build failed because of webpack errors',
].join('\n');
const DEV_FALLBACK =
  '[WebServer]  \u001b[31m\u001b[1m⨯\u001b[22m\u001b[39m Failed to download `IBM Plex Sans` from Google Fonts. Using fallback font instead.';
const OTHER_FAILURE = [
  'Failed to compile.',
  '',
  './app/page.tsx',
  "Type error: Property 'x' does not exist on type 'Y'.",
].join('\n');

/**
 * A command that prints `outputs[n]` on its nth run and exits with `codes[n]`, counting its runs in
 * a file. `hang` keeps a run alive after it prints, as next dev does.
 */
function scripted(outputs: string[], codes: number[], hang = false) {
  const dir = mkdtempSync(join(tmpdir(), 'nfr-'));
  const count = join(dir, 'count');
  writeFileSync(count, '0');
  writeFileSync(join(dir, 'outputs.json'), JSON.stringify({ outputs, codes, hang }));
  const program = `
    const fs = require('fs');
    const { outputs, codes, hang } = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'outputs.json'))}, 'utf8'));
    const n = Number(fs.readFileSync(${JSON.stringify(count)}, 'utf8'));
    fs.writeFileSync(${JSON.stringify(count)}, String(n + 1));
    const i = Math.min(n, outputs.length - 1);
    process.stderr.write(outputs[i] + '\\n');
    if (hang && outputs[i].includes('Failed to download')) setTimeout(() => {}, 600000);
    else process.exitCode = codes[Math.min(n, codes.length - 1)];
  `;
  return {
    cmd: [process.execPath, '-e', program],
    runs: () => Number(readFileSync(count, 'utf8')),
  };
}

const run = (cmd: string[], env: Record<string, string> = {}) =>
  spawnSync(SCRIPT, cmd, {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, NEXT_FONT_PAUSE_S: '0', NEXT_FONT_GRACE_S: '1', ...env },
  });

describe('next-font-retry.sh', () => {
  it('runs a clean command once and keeps its output and status', () => {
    const c = scripted(['   ✓ Compiled successfully'], [0]);
    const r = run(c.cmd);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Compiled successfully');
    expect(c.runs()).toBe(1);
  });

  it('fails at once, with the command’s own status, on a failure that is not next/font', () => {
    const c = scripted([OTHER_FAILURE], [3]);
    const r = run(c.cmd);
    expect(r.status).toBe(3);
    expect(c.runs()).toBe(1);
  });

  it('runs a build again after "An error occurred in `next/font`", and passes when the retry does', () => {
    const c = scripted([BUILD_FAILURE, BUILD_FAILURE, '   ✓ Compiled successfully'], [1, 1, 0]);
    const r = run(c.cmd);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(c.runs()).toBe(3);
    expect(r.stderr).toContain('attempt 2 of 4');
    expect(r.stderr).toContain('attempt 3 of 4');
  }, 30_000);

  it('stops a dev server that fell back to the fallback face, and runs it again', () => {
    const c = scripted([DEV_FALLBACK, 'Running 463 tests'], [0], true);
    const t = Date.now();
    const r = run(c.cmd);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(c.runs()).toBe(2);
    expect(r.stderr).toContain('stopping this attempt');
    // Stopped within its grace, not left to run for the ten minutes it would have.
    expect(Date.now() - t).toBeLessThan(30_000);
  }, 60_000);

  it('does not pass a run whose server drew in the fallback face, even when the run exits 0', () => {
    const c = scripted([DEV_FALLBACK], [0]);
    const r = run(c.cmd, { NEXT_FONT_ATTEMPTS: '2' });
    expect(r.status).toBe(1);
    expect(c.runs()).toBe(2);
  }, 30_000);

  it('gives up after four attempts in all, with an error annotation', () => {
    const c = scripted([BUILD_FAILURE], [1]);
    const r = run(c.cmd);
    expect(r.status).toBe(1);
    expect(c.runs()).toBe(4);
    expect(r.stdout).toMatch(
      /^::error::next\/font could not fetch from Google Fonts in 4 attempts$/m,
    );
  }, 30_000);
});

/**
 * Playwright's webServer, as in CI: the command starts a server in a process group of its own
 * (detached), which listens on a port; on its first run it then prints the fallback line. `leave`
 * makes the command exit right after, so the server leaves the attempt's process tree. A later run
 * needs the port, as attempt 2's webServer does, and fails as Playwright did when it is held
 * (QA FAIL on #332: run 48212718011, visual-shard (4,1)).
 */
function serverHolding(port: number, leave: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'nfr-port-'));
  const count = join(dir, 'count');
  const pids = join(dir, 'pids');
  writeFileSync(count, '0');
  writeFileSync(pids, '');
  const server = `require('net').createServer().listen(${port}, '127.0.0.1'); setInterval(() => {}, 1e9);`;
  const program = `
    const fs = require('fs');
    const net = require('net');
    const { spawn } = require('child_process');
    const n = Number(fs.readFileSync(${JSON.stringify(count)}, 'utf8'));
    fs.writeFileSync(${JSON.stringify(count)}, String(n + 1));
    if (n === 0) {
      const child = spawn(process.execPath, ['-e', ${JSON.stringify(server)}], { detached: true, stdio: 'ignore' });
      fs.appendFileSync(${JSON.stringify(pids)}, child.pid + '\\n');
      if (${leave}) child.unref();
      const wait = () => {
        const probe = net.connect(${port}, '127.0.0.1');
        probe.on('connect', () => {
          probe.destroy();
          process.stderr.write(${JSON.stringify(DEV_FALLBACK)} + '\\n');
          if (!${leave}) setInterval(() => {}, 1e9);
        });
        probe.on('error', () => setTimeout(wait, 50));
      };
      wait();
    } else {
      const s = net.createServer();
      s.on('error', () => { process.stderr.write('http://localhost:${port}/v2-preview is already used\\n'); process.exitCode = 1; });
      s.listen(${port}, '127.0.0.1', () => { process.stderr.write('Running 463 tests\\n'); s.close(); });
    }
  `;
  return {
    cmd: [process.execPath, '-e', program],
    runs: () => Number(readFileSync(count, 'utf8')),
    // Whatever the script did, the server does not outlive the test.
    cleanup: () =>
      readFileSync(pids, 'utf8')
        .split('\n')
        .filter(Boolean)
        .forEach((p) => {
          try {
            process.kill(Number(p), 'SIGKILL');
          } catch {
            // already gone
          }
        }),
  };
}

describe('next-font-retry.sh frees the port a stopped attempt held', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => cleanups.splice(0).forEach((f) => f()));

  it('stops a server the command started in a group of its own, so the next attempt can listen', () => {
    const port = 31_000 + Math.floor(Math.random() * 1000);
    const c = serverHolding(port, false);
    cleanups.push(c.cleanup);
    const r = run(c.cmd, { NEXT_FONT_PORTS: String(port) });
    expect(r.stderr).not.toContain('already used');
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(c.runs()).toBe(2);
  }, 60_000);

  it('frees the port of a server that has left the attempt’s process tree', () => {
    const port = 32_000 + Math.floor(Math.random() * 1000);
    const c = serverHolding(port, true);
    cleanups.push(c.cleanup);
    const r = run(c.cmd, { NEXT_FONT_PORTS: String(port) });
    expect(r.stderr).not.toContain('already used');
    expect(r.stderr).toContain(`port ${port} is still held`);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(c.runs()).toBe(2);
  }, 60_000);
});

describe('ci.yml runs each next/font compile through next-font-retry.sh', () => {
  type Step = { name?: string; run?: string };
  const ci = parse(
    readFileSync(resolve(__dirname, '../../../../.github/workflows/ci.yml'), 'utf8'),
  ) as { jobs: Record<string, { steps?: Step[] }> };
  const runOf = (job: string, name: string) =>
    String(ci.jobs[job]?.steps?.find((s) => s.name === name)?.run ?? '');

  it.each([
    ['build', 'next build (apps/web)', 'build-peak.sh pnpm build'],
    ['visual-production-build', 'Production build for the budgets', 'pnpm exec next build'],
    [
      'visual-shard',
      'Visual, layout and accessibility checks',
      'pnpm exec playwright test -c ../../tests/visual/playwright.config.ts --shard=',
    ],
  ])('%s › %s', (job, name, command) => {
    const line = runOf(job, name)
      .split('\n')
      .find((l) => l.includes(command));
    expect(line, `${name} still runs ${command}`).toBeDefined();
    expect(line).toMatch(
      /^\s*(NEXT_FONT_PORTS="[^"]+" )?\.\.\/\.\.\/\.github\/workflows\/scripts\/next-font-retry\.sh /,
    );
  });

  it('frees the visual webServer’s port between attempts', () => {
    const line = runOf('visual-shard', 'Visual, layout and accessibility checks')
      .split('\n')
      .find((l) => l.includes('scripts/next-font-retry.sh'));
    expect(line).toContain('NEXT_FONT_PORTS="${VISUAL_PORT:-3130}" ');
    const config = readFileSync(
      resolve(__dirname, '../../../../tests/visual/playwright.config.ts'),
      'utf8',
    );
    expect(config).toContain('process.env.VISUAL_PORT ?? 3130');
  });
});
