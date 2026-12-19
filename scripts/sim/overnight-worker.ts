/**
 * Worker thread for `pool.ts`: imports the sim bundle, runs one job, writes
 * the result JSON to its file (results can be megabytes, so they don't go
 * through the message channel) and posts a one-line summary.
 */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import type { RunResult, SimOptions } from '../../src/sim/index.ts';
import type { Job, JobDone } from './pool.ts';

type SimModule = {
  simulate(opts: SimOptions): RunResult;
  formatTime(seconds: number): string;
};

const job = workerData as Job;
const sim = (await import(pathToFileURL(job.bundle).href)) as SimModule;
const t0 = performance.now();
const result = sim.simulate(job.opts);
const wall = (performance.now() - t0) / 1000;
writeFileSync(job.file, JSON.stringify(result) + '\n');
const end =
  result.end.reason === 'finished'
    ? `finished in ${sim.formatTime(result.end.t)}`
    : `cap reached with ${result.ascends.length} ascend(s)`;
const done: JobDone = { ok: true, wall, line: `${end} · ${result.purchases.length} purchases` };
parentPort!.postMessage(done);
