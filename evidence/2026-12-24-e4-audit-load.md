# Audit load test: 24 at once

Run 2026-12-24T13:16:10.174Z at commit `a64d3760e65c85a4f3026b77e106c4add6d01171`, on 4 CPUs (linux, Node 22.23.5). 24 audits requested together, each of its own local test site: 10 pages, 150 ms an answer. Slots: 16 steps, 16 worker batches.

## Result

| Started | Finished | Of them partial | Failed | Run length | Audits per day at this rate |
| --- | --- | --- | --- | --- | --- |
| 24 | 24 | 0 | 0 | 62.8 s | 33,007 |

|  | Median | p90 | Longest |
| --- | --- | --- | --- |
| Queue wait | 0.1 s | 31.2 s | 32.1 s |
| Time to first result | 2.2 s | 34.2 s | 34.5 s |
| Completion | 32.5 s | 62.0 s | 62.8 s |

## What limited it

The worker's batch slots: at most 16 of 16 were in use at once. Added over the audits, they waited 244.4 s for a worker slot and 4.5 s for a step slot. An audit refused a slot asks again after 30.0 s, not when a slot frees, and the slots in use averaged 8.8.

The worker ran 8.8 batches on average and 16 at most; 16 steps ran at once at most; the test process's event loop was busy 13% of the run.

## Failures

None.

## Each audit

| Site | Status | Pages | Requests | Queue wait | First result | Completion |
| --- | --- | --- | --- | --- | --- | --- |
| load-1.test | finished | 10 | 48 | 0.0 s | 2.2 s | 30.9 s |
| load-2.test | finished | 10 | 48 | 0.0 s | 2.1 s | 31.1 s |
| load-3.test | finished | 10 | 48 | 0.1 s | 2.1 s | 31.2 s |
| load-4.test | finished | 10 | 48 | 0.1 s | 2.1 s | 31.4 s |
| load-5.test | finished | 10 | 48 | 0.1 s | 2.1 s | 31.5 s |
| load-6.test | finished | 10 | 48 | 0.1 s | 2.2 s | 31.7 s |
| load-7.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.1 s |
| load-8.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.3 s |
| load-9.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.9 s |
| load-10.test | finished | 10 | 48 | 0.1 s | 2.2 s | 33.0 s |
| load-11.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.4 s |
| load-12.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.5 s |
| load-13.test | finished | 10 | 48 | 0.1 s | 2.2 s | 31.9 s |
| load-14.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.2 s |
| load-15.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.7 s |
| load-16.test | finished | 10 | 48 | 0.1 s | 2.2 s | 32.8 s |
| load-17.test | finished | 10 | 48 | 30.4 s | 33.2 s | 61.2 s |
| load-18.test | finished | 10 | 48 | 30.4 s | 33.2 s | 61.3 s |
| load-19.test | finished | 10 | 48 | 30.4 s | 33.2 s | 61.5 s |
| load-20.test | finished | 10 | 48 | 30.4 s | 33.2 s | 61.6 s |
| load-21.test | finished | 10 | 48 | 31.2 s | 33.2 s | 61.9 s |
| load-22.test | finished | 10 | 48 | 31.2 s | 34.5 s | 62.0 s |
| load-23.test | finished | 10 | 48 | 31.2 s | 34.2 s | 62.2 s |
| load-24.test | finished | 10 | 48 | 32.1 s | 34.3 s | 62.8 s |

## How to read it

- **Queue wait** is time spent waiting for a free step slot or worker slot, until the worker took the first crawl batch.
- **First result** is the first crawled page the progress screen could show, not the grade. **Completion** is the persisted, graded check.
- **Audits per day** carries the rate of one burst over a day, its start and tail included. It is not a measured day.
- The orchestration, step bodies, worker service, signing and politeness limits are the product code. The database is PGlite, the evidence store is in memory, and both slot limits are kept in this process. Not measured: Vercel, Inngest and Supabase latency, the Fly machine, step retries, and browser rendering, which is off here.

