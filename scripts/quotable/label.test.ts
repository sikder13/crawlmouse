/** quotable/label-lib.ts, label.ts and unseal-lib.ts, with a stubbed client and a fake key. */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import sheetJson from '../../packages/engine/fixtures/v2/content/quotable/sheet.json' with { type: 'json' };
import { main } from './label.js';
import {
  MODEL,
  costOf,
  loadLabeller,
  outcomeOf,
  requestOf,
  readKey,
  run,
  worstCostOf,
  type MessagesClient,
  type Sheet,
} from './label-lib.js';
import { auditSample, combined, committedLabels, sealedVerdicts, table } from './unseal-lib.js';

const sheet = sheetJson as Sheet;
const KEYS = sheet.questions.map((q) => q.key);
const FAKE_KEY = 'fake-labeller-key-0123456789abcdefXYZ';
const tmp = () => mkdtempSync(join(tmpdir(), 'labeller-'));

function keyFile(content: string, mode: number): string {
  const p = join(tmp(), 'key.env');
  writeFileSync(p, content);
  chmodSync(p, mode);
  return p;
}

function work(n = 3): string {
  const dir = tmp();
  const lab = join(dir, 'labeller');
  mkdirSync(join(lab, 'text'), { recursive: true });
  writeFileSync(join(lab, 'sheet.json'), JSON.stringify(sheet));
  const lines = Array.from({ length: n }, (_, i) => {
    const id = `p${String(i + 1).padStart(3, '0')}`;
    writeFileSync(
      join(lab, 'text', `${id}.txt`),
      `TITLE: Tea ${i}\n\n[h1] Tea ${i}\nGreen tea has caffeine.\n`,
    );
    return JSON.stringify({
      id,
      url: `https://t${i}.test/`,
      captured: '2026-10-05',
      html: `html/${id}.html`,
      text: `text/${id}.txt`,
      jsonld_plain: 'no JSON-LD',
      headings: [['h1', `Tea ${i}`]],
    });
  });
  writeFileSync(join(lab, 'pages.jsonl'), `${lines.join('\n')}\n`);
  return dir;
}

type Reply = Partial<Anthropic.Message> & { throws?: Error };
/** A client that answers every question `answer` unless `reply` says otherwise, and records each request. */
function stub(
  reply: (req: Anthropic.MessageCreateParamsNonStreaming, n: number) => Reply | undefined = () =>
    undefined,
  answer = 'yes',
) {
  const seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client: MessagesClient = {
    messages: {
      async create(req) {
        seen.push(req);
        const r = reply(req, seen.length) ?? {};
        if (r.throws) throw r.throws;
        const schema = req.output_config!.format!.schema as { required: string[] };
        const body = Object.fromEntries(
          schema.required.map((q) => [q, { answer, evidence: `quote ${q}` }]),
        );
        return {
          id: 'msg',
          type: 'message',
          role: 'assistant',
          model: MODEL,
          stop_reason: 'end_turn',
          stop_details: null,
          content: [{ type: 'text', text: JSON.stringify(body), citations: null }],
          usage: {
            input_tokens: 1000,
            output_tokens: 500,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
          ...r,
        } as Anthropic.Message;
      },
    },
  };
  return { client, seen };
}

const quiet = () => {};
const opts = (dir: string, client: MessagesClient, cap = 40) => ({
  client,
  dir,
  cap,
  concurrency: 2,
  effort: 'medium' as const,
  log: quiet,
  now: () => '2026-12-02T12:00:00Z',
});

describe('the key file', () => {
  it('reads the key from one line, mode 600', () => {
    expect(readKey(keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, 0o600))).toBe(FAKE_KEY);
    expect(readKey(keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}`, 0o400))).toBe(FAKE_KEY);
  });

  it.each([0o644, 0o640, 0o604, 0o660, 0o606])(
    'refuses mode %s, and never says the key',
    (mode) => {
      const p = keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, mode);
      expect(() => readKey(p)).toThrow(/readable by group or others/);
      try {
        readKey(p);
      } catch (e) {
        expect(String((e as Error).message)).not.toContain(FAKE_KEY);
      }
    },
  );

  it.each([
    ['two lines', `ANTHROPIC_API_KEY=${FAKE_KEY}\nOTHER=1\n`],
    ['another name', `OPENAI_KEY=${FAKE_KEY}\n`],
    ['spaces in the value', `ANTHROPIC_API_KEY=${FAKE_KEY} x\n`],
    ['empty', ''],
  ])('refuses %s, and never says the key', (_, content) => {
    const p = keyFile(content, 0o600);
    expect(() => readKey(p)).toThrow(/exactly one line/);
    try {
      readKey(p);
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(FAKE_KEY);
    }
  });

  it('refuses a symlink and a missing file', () => {
    const target = keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, 0o600);
    const link = join(tmp(), 'link.env');
    symlinkSync(target, link);
    expect(() => readKey(link)).toThrow(/not a plain file/);
    expect(() => readKey(join(tmp(), 'none.env'))).toThrow(/no key file/);
  });
});

describe('what the runner may read', () => {
  it.each([['sealed'], ['manifest.json'], ['verdicts.jsonl'], ['.hidden']])(
    'refuses a work folder that also holds %s',
    (extra) => {
      const dir = work(1);
      mkdirSync(join(dir, extra));
      expect(() => loadLabeller(dir)).toThrow(
        new RegExp(`must hold only labeller/.*${extra.replace('.', '\\.')}`),
      );
    },
  );

  it('takes a folder holding labeller/ and run/', () => {
    const dir = work(2);
    mkdirSync(join(dir, 'run'));
    expect(loadLabeller(dir).pages.map((p) => p.id)).toEqual(['p001', 'p002']);
  });

  it('imports nothing but Node built-ins, the SDK and itself: no rule code, freeze or verdict', () => {
    for (const f of ['label-lib.ts', 'label.ts']) {
      const src = readFileSync(join(__dirname, f), 'utf8');
      const specs = [...src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
      expect(specs.length, f).toBeGreaterThan(0);
      for (const s of specs)
        expect(s, `${f}: ${s}`).toMatch(/^(node:|@anthropic-ai\/sdk$|\.\/label-lib\.js$)/);
    }
  });
});

describe('one request', () => {
  const page = loadLabeller(work(1)).pages[0]!;

  it('sends the sheet and the page, and no check name, rule word or verdict', () => {
    for (const pass of [1, 2] as const) {
      const text = JSON.stringify(requestOf(sheet, page, pass, 'medium'));
      for (const k of KEYS) expect(text, k).not.toContain(k);
      for (const w of ['verdict', 'HOOK', 'candidate', 'regex', 'sealed'])
        expect(text, w).not.toContain(w);
      for (const q of sheet.questions) expect(text).toContain(q.question);
      expect(text).toContain('Green tea has caffeine.');
    }
  });

  it('asks the questions in reverse order on the second pass, with the same names', () => {
    const order = (pass: 1 | 2) =>
      Object.keys(
        (
          requestOf(sheet, page, pass, 'low').output_config!.format!.schema as {
            properties: object;
          }
        ).properties,
      );
    expect(order(1)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5']);
    expect(order(2)).toEqual(['q5', 'q4', 'q3', 'q2', 'q1']);
    const user = (pass: 1 | 2) =>
      requestOf(sheet, page, pass, 'low').messages[0]!.content as string;
    expect(user(2).indexOf('q5.')).toBeLessThan(user(2).indexOf('q1.'));
    expect(user(1).indexOf('q1.')).toBeLessThan(user(1).indexOf('q5.'));
  });

  it('uses the stated model, the effort asked for, and caches the instructions', () => {
    const req = requestOf(sheet, page, 1, 'low');
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.output_config!.effort).toBe('low');
    expect((req.system as Anthropic.TextBlockParam[])[0]!.cache_control).toEqual({
      type: 'ephemeral',
    });
  });

  it('maps q1–q5 back to the sheet keys; a refusal, a cut reply or a malformed one is not an answer', () => {
    const msg = (text: string, extra: Partial<Anthropic.Message> = {}) =>
      ({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text }],
        ...extra,
      }) as Anthropic.Message;
    const body = Object.fromEntries(
      KEYS.map((_, i) => [`q${i + 1}`, { answer: i === 2 ? 'no' : 'na', evidence: `e${i}` }]),
    );
    const out = outcomeOf(sheet, msg(JSON.stringify(body)));
    expect(out).toEqual({
      status: 'ok',
      answers: Object.fromEntries(KEYS.map((k, i) => [k, [i === 2 ? 'no' : 'na', `e${i}`]])),
    });
    expect(
      outcomeOf(
        sheet,
        msg('', {
          stop_reason: 'refusal',
          stop_details: { type: 'refusal', category: 'cyber', explanation: null },
        } as never),
      ),
    ).toEqual({ status: 'refused', why: 'cyber' });
    expect(outcomeOf(sheet, msg('{"q1"', { stop_reason: 'max_tokens' })).status).toBe('cut');
    expect(outcomeOf(sheet, msg('not json')).status).toBe('unreadable');
    expect(
      outcomeOf(sheet, msg(JSON.stringify({ ...body, q4: { answer: 'maybe', evidence: '' } })))
        .status,
    ).toBe('unreadable');
  });

  it('prices a call from its usage: $4 in, $20 out a million tokens, cache write 1.25×, read 0.1×', () => {
    expect(costOf({ input_tokens: 1_000_000, output_tokens: 0 })).toBe(4);
    expect(costOf({ input_tokens: 0, output_tokens: 1_000_000 })).toBe(20);
    expect(
      costOf({
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 1_000_000,
        cache_read_input_tokens: 1_000_000,
      }),
    ).toBeCloseTo(5.4);
  });
});

describe('the run', () => {
  it('labels every page twice, writes labels in the template shape, and never writes or logs the key', async () => {
    const dir = work(3);
    const keyPath = keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, 0o600);
    const { client, seen } = stub();
    const logs: string[] = [];
    let keyGiven = '';
    const code = await main(['--dir', dir, '--key-file', keyPath, '--cap', '40'], {
      makeClient: (k) => ((keyGiven = k), client),
      log: (l) => logs.push(l),
    });
    expect(code).toBe(0);
    expect(keyGiven).toBe(FAKE_KEY);
    expect(seen).toHaveLength(6);
    const out = join(dir, 'run');
    const labels = readFileSync(join(out, 'labels.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(labels).toHaveLength(6);
    expect(labels[0]).toEqual({
      id: 'p001',
      labeller: `${MODEL} pass 1`,
      answers: Object.fromEntries(KEYS.map((k, i) => [k, ['yes', `quote q${i + 1}`]])),
    });
    for (const f of readdirSync(out))
      expect(readFileSync(join(out, f), 'utf8'), f).not.toContain(FAKE_KEY);
    expect(logs.join('\n')).not.toContain(FAKE_KEY);
    expect(logs[0]).toBe(`model ${MODEL}, effort medium, spend cap $40 for this run`);
    const cost = JSON.parse(readFileSync(join(out, 'cost.json'), 'utf8'));
    expect(cost).toMatchObject({
      calls_done: 6,
      calls_left: 0,
      complete: true,
      tokens: { input: 6000, output: 3000 },
    });
    expect(cost.spent_usd).toBeCloseTo(6 * 0.014, 6);
  });

  it('the dry run names the model and the cap before anything is spent, and reads no key', async () => {
    const logs: string[] = [];
    const code = await main(
      ['--dir', work(2), '--dry-run', '--cap', '25', '--key-file', '/nonexistent'],
      {
        makeClient: () => {
          throw new Error('no client in a dry run');
        },
        log: (l) => logs.push(l),
      },
    );
    expect(code).toBe(0);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(
      /^model claude-opus-5-5, effort medium, spend cap [$]25 for this run: 4 calls, /,
    );
  });

  it('lists each question the two passes answer differently', async () => {
    const dir = work(2);
    const { client } = stub();
    const { client: no } = stub(undefined, 'no');
    let n = 0;
    const mixed: MessagesClient = {
      messages: { create: (req) => (++n === 4 ? no : client).messages.create(req) },
    };
    const s = await run({ ...opts(dir, mixed), concurrency: 1 });
    expect(s.disagreements).toBe(KEYS.length);
    const d = readFileSync(join(dir, 'run', 'disagreements.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(d.map((x) => x.id)).toEqual(KEYS.map(() => 'p002'));
    expect(d[0]).toMatchObject({
      pass_1: ['yes', expect.any(String)],
      pass_2: ['no', expect.any(String)],
    });
  });

  it('stops before the cap, counting a worst case for each call in flight, and resumes without repeating a call', async () => {
    const dir = work(5);
    const page = loadLabeller(dir).pages[0]!;
    const worst = worstCostOf(requestOf(sheet, page, 1, 'medium'));
    const { client, seen } = stub(() => ({
      usage: { input_tokens: 2000, output_tokens: 15_000 } as Anthropic.Usage,
    }));
    // room for three worst cases: with two in flight, the third starts only once both have finished
    const s = await run(opts(dir, client, worst * 3.5));
    expect(s.stopped_by_cap).toBe(true);
    expect(s.spent_usd).toBeLessThanOrEqual(worst * 3.5);
    const first = seen.length;
    expect(first).toBeGreaterThanOrEqual(3);
    expect(first).toBeLessThan(10);
    const again = await run(opts(dir, client, 40));
    expect(again.complete).toBe(true);
    expect(seen).toHaveLength(10);
    const keys = seen.map(
      (r) =>
        `${(r.messages[0]!.content as string).slice(5, 9)}:${Object.keys((r.output_config!.format!.schema as { properties: object }).properties)[0]}`,
    );
    expect(new Set(keys).size).toBe(10);
  });

  it('tries a failed or cut call again on the next run, and keeps a refused one', async () => {
    const dir = work(2);
    const { client, seen } = stub((_, n) =>
      n === 1
        ? { throws: new Error('overloaded') }
        : n === 2
          ? { stop_reason: 'max_tokens' }
          : n === 3
            ? { stop_reason: 'refusal' }
            : undefined,
    );
    const first = await run({ ...opts(dir, client), concurrency: 1 });
    expect(first.calls_done).toBe(2);
    expect(first.refused).toBe(1);
    const second = await run({ ...opts(dir, client), concurrency: 1 });
    expect(second.calls_done).toBe(4);
    expect(seen).toHaveLength(6);
    expect(second.complete).toBe(true);
  });
});

describe('unsealing', () => {
  const ids = Array.from({ length: 32 }, (_, i) => `p${String(i + 1).padStart(3, '0')}`);

  it('counts each side against the bar, both passes agreeing, from verdicts and labels built by hand', () => {
    // q: pages 1–30 fail, 31–32 pass. Labels: 27 say no on both passes, 1 yes, 1 na, 1 split; both passing pages yes.
    const verdicts = new Map(ids.map((id, i) => [`${id}:q`, i < 30 ? 'fail' : 'pass'] as const));
    const answer = (i: number): [string, string] =>
      i < 27
        ? ['no', 'no']
        : i === 27
          ? ['yes', 'yes']
          : i === 28
            ? ['na', 'na']
            : i === 29
              ? ['no', 'yes']
              : ['yes', 'yes'];
    const lines = ids.flatMap((id, i) =>
      [0, 1].map((p) => ({
        id,
        labeller: `m pass ${p + 1}`,
        answers: { q: [answer(i)[p]!, ''] as [string, string] },
      })),
    );
    const rows = table(['q'], ids, verdicts, combined(lines));
    expect(rows[0]).toEqual({
      check: 'q',
      side: 'fail',
      n: 30,
      agree: 27,
      opposite: 1,
      na: 1,
      unsure: 0,
      split: 1,
      missing: 0,
      needed: 28,
      met: false,
    });
    expect(rows[1]).toMatchObject({ side: 'pass', n: 2, agree: 2, met: false });
    lines[29 * 2 + 1]!.answers.q[0] = 'no';
    expect(table(['q'], ids, verdicts, combined(lines))[0]).toMatchObject({
      agree: 28,
      split: 0,
      met: true,
    });
  });

  it('a page with one pass only is missing, not agreed', () => {
    const c = combined([{ id: 'p001', labeller: 'm pass 1', answers: { q: ['yes', ''] } }]);
    expect(c.get('p001:q')).toBe('missing');
  });

  it('refuses verdicts whose sha256 is not the manifest’s', () => {
    const jsonl = '{"id":"p001","check":"q","verdict":"pass"}\n';
    expect(() => sealedVerdicts(jsonl, 'f'.repeat(64))).toThrow(/do not match/);
  });

  it('refuses labels that are not committed as they stand', () => {
    const repo = tmp();
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@t.test');
    git('config', 'user.name', 't');
    const p = join(repo, 'labels.jsonl');
    writeFileSync(p, '{"id":"p001"}\n');
    expect(() => committedLabels(p)).toThrow(/not committed/);
    git('add', 'labels.jsonl');
    git('commit', '-q', '-m', 'labels');
    expect(committedLabels(p).commit).toMatch(/^[0-9a-f]{40}$/);
    writeFileSync(p, '{"id":"p002"}\n');
    expect(() => committedLabels(p)).toThrow(/not committed/);
  });

  it('draws 60 distinct pages, the same for the same seed and different for another', () => {
    const many = Array.from({ length: 291 }, (_, i) => `p${String(i + 1).padStart(3, '0')}`);
    const a = auditSample(many, 'a'.repeat(64));
    expect(a).toHaveLength(60);
    expect(new Set(a).size).toBe(60);
    expect(auditSample(many, 'a'.repeat(64))).toEqual(a);
    expect(auditSample(many, 'b'.repeat(64))).not.toEqual(a);
  });
});

describe('the key never leaves in a message (Q1 gate, #254)', () => {
  const planted = (dir: string) => {
    const out: string[] = [];
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else out.push(readFileSync(join(d, e.name), 'utf8'));
      }
    };
    walk(dir);
    return out.join('\n');
  };

  it('a client error that repeats the key is stored and logged without it, wherever the key falls in the message', async () => {
    const dir = work(3);
    const keyPath = keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, 0o600);
    const messages = [
      `401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key: ${FAKE_KEY}"}}`,
      `${'x'.repeat(290)}${FAKE_KEY}`,
      `${FAKE_KEY}${FAKE_KEY}`,
    ];
    let n = 0;
    const { client } = stub(() => ({ throws: new Error(messages[n++ % messages.length]) }));
    const logs: string[] = [];
    const code = await main(['--dir', dir, '--key-file', keyPath], {
      makeClient: () => client,
      log: (l) => logs.push(l),
    });
    expect(code).toBe(1);
    const stored = planted(join(dir, 'run'));
    expect(stored).toContain('[key removed]');
    for (const part of [FAKE_KEY, FAKE_KEY.slice(0, 12), FAKE_KEY.slice(-12)])
      expect(stored, part).not.toContain(part);
    expect(logs.join('\n')).not.toContain(FAKE_KEY);
  });

  it('a key the API echoes in a reply, a refusal’s details for one, is not stored either', async () => {
    const dir = work(1);
    const keyPath = keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, 0o600);
    const { client } = stub(
      () =>
        ({
          stop_reason: 'refusal',
          stop_details: { type: 'refusal', category: `echo ${FAKE_KEY}`, explanation: null },
        }) as never,
    );
    await main(['--dir', dir, '--key-file', keyPath], { makeClient: () => client, log: () => {} });
    const stored = planted(join(dir, 'run'));
    expect(stored).toContain('[key removed]');
    expect(stored).not.toContain(FAKE_KEY);
  });

  it('an error thrown on the way, by the client’s construction for one, leaves main without the key', async () => {
    const keyPath = keyFile(`ANTHROPIC_API_KEY=${FAKE_KEY}\n`, 0o600);
    const err = await main(['--dir', work(1), '--key-file', keyPath], {
      makeClient: (k) => {
        throw new Error(`could not use key ${k}`);
      },
      log: () => {},
    }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('could not use key [key removed]');
  });

  it('refuses a directory where the key file should be', () => {
    const d = tmp();
    chmodSync(d, 0o700);
    expect(() => readKey(d)).toThrow(/not a plain file/);
  });
});
