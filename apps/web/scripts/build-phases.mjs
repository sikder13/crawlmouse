import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-phases-'));
const phaseFile = path.join(dir, 'compile');
fs.writeFileSync(phaseFile, 'startup');
let phase = 'startup';
const peaks = {};
let monitorMb = 0;
let overall = { mb: 0, phase };

function record() {
  let current = phase;
  if (phase === 'compile') {
    try {
      current = fs.readFileSync(phaseFile, 'utf8').trim() || 'compile';
    } catch {}
    if (current === 'startup') current = 'compile';
  }
  let kb = 0;
  const details = [];
  const group = fs.readFileSync('/proc/self/stat', 'utf8').split(') ').pop().split(' ')[2];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^[0-9]+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync('/proc/' + name + '/stat', 'utf8');
      const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
      if (fields[2] !== group) continue;
      const status = fs.readFileSync('/proc/' + name + '/status', 'utf8');
      const match = status.match(/^VmRSS:\s+(\d+)/m);
      const rss = match ? Number(match[1]) : 0;
      if (Number(name) === process.pid) {
        monitorMb = Math.max(monitorMb, Math.round(rss / 1024));
        continue;
      }
      kb += rss;
      if (rss > 50 * 1024) {
        const cmd = fs
          .readFileSync('/proc/' + name + '/cmdline', 'utf8')
          .replaceAll('\0', ' ')
          .trim();
        details.push({ mb: Math.round(rss / 1024), cmd: cmd.slice(0, 180) });
      }
    } catch {}
  }
  const mb = Math.floor(kb / 1024);
  if (!peaks[current] || mb > peaks[current].mb) {
    peaks[current] = { mb, processes: details.sort((a, b) => b.mb - a.mb).slice(0, 4) };
  }
  if (mb > overall.mb) overall = { mb, phase: current };
}

function line(text) {
  const clean = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
  if (clean.includes('Compiled successfully')) phase = 'types and lint';
  else if (clean.includes('Linting and checking validity of types')) phase = 'types and lint';
  else if (clean.includes('Collecting page data')) phase = 'collecting page data';
  else if (clean.includes('Generating static pages')) phase = 'static generation';
  else if (clean.includes('Finalizing page optimization')) phase = 'finalizing';
}

const require = createRequire(path.join(process.cwd(), 'package.json'));
const next = require.resolve('next/dist/bin/next');
phase = 'compile';
const child = spawn(process.execPath, [next, 'build'], {
  stdio: ['inherit', 'pipe', 'pipe'],
  env: { ...process.env, BUILD_PHASE_FILE: phaseFile },
});
for (const [input, output] of [
  [child.stdout, process.stdout],
  [child.stderr, process.stderr],
]) {
  let pending = '';
  input.on('data', (chunk) => {
    output.write(chunk);
    pending += chunk.toString();
    const parts = pending.split(/[\r\n]/);
    pending = parts.pop();
    for (const p of parts) line(p);
  });
  input.on('end', () => line(pending));
}
const timer = setInterval(record, 1000);
child.on('close', (code, signal) => {
  clearInterval(timer);
  record();
  const mem = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemTotal:\s+(\d+)/m);
  console.log(
    'build-phases: ' +
      JSON.stringify({
        overall,
        peaks,
        monitorMb,
        cpus: os.cpus().length,
        memTotalKB: mem && Number(mem[1]),
      }),
  );
  fs.rmSync(dir, { recursive: true, force: true });
  process.exitCode = code ?? (signal ? 1 : 0);
});
