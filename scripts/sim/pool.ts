/**
 * A tiny worker pool for simulator batches: one fresh worker thread per run
 * (so module state, e.g. tuning overrides, never leaks between runs), at most
 * `workers` at a time. A run that throws, or a worker that dies, comes back
 * as an error; the other runs go on.
 */
import { Worker } from 'node:worker_threads';
import type { SimOptions } from '../../src/sim/index.ts';

/** One run for `overnight-worker.ts`: it writes the result to `file`. */
export type Job = { bundle: string; file: string; opts: SimOptions };

export type JobDone =
  { ok: true; wall: number; line: string } | { ok: false; error: string; wall: number };

const WORKER = new URL('./overnight-worker.ts', import.meta.url);

/** Runs one job in a fresh worker. Never rejects. */
export function runInWorker(job: Job): Promise<JobDone> {
  const t0 = performance.now();
  const wall = () => (performance.now() - t0) / 1000;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (d: JobDone) => {
      if (settled) return;
      settled = true;
      resolve(d);
    };
    let w: Worker;
    try {
      w = new Worker(WORKER, { workerData: job });
    } catch (e) {
      finish({ ok: false, error: (e as Error).stack ?? String(e), wall: wall() });
      return;
    }
    w.on('message', (m: JobDone) => finish(m));
    w.on('error', (e) => finish({ ok: false, error: e.stack ?? String(e), wall: wall() }));
    w.on('exit', (code) =>
      finish({ ok: false, error: `worker exited with code ${code}`, wall: wall() }),
    );
  });
}

/**
 * Runs every item with `run`, `workers` at a time, and calls `done` as each
 * one ends (in finishing order). Resolves when all have ended.
 */
export async function runPool<T, R>(
  items: T[],
  workers: number,
  run: (item: T) => Promise<R>,
  done: (item: T, result: R, index: number) => void,
): Promise<void> {
  let next = 0;
  let finished = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++];
      const result = await run(item);
      done(item, result, ++finished);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, items.length)) }, lane));
}
