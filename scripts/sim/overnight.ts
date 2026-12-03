/**
 * `npm run sim:overnight -- [--seeds 5] [--seed 1] [--cap 7d] [--until-ascends 5]
 *   [--set all|bots|items] [--bots a,b] [--workers n] [--sample 60s] [--out sim-out]`
 *
 * Every variant × seeds: the named bots, and the item scenarios (the reference
 * player with each equip policy, and with unlucky / lucky drops). Each run goes
 * until its 5th ascend (the end of the game) or the play-time cap. Runs go to worker threads (`pool.ts`), one fresh worker
 * per run. A run that throws or crashes is logged and skipped; the batch goes
 * on, and the exit code is 1 at the end. Writes `<out>/overnight-<stamp>/`:
 *
 *   runs/<variant>-seed<n>.json  one run result each (full event log)
 *   progress.log                 one line per finished or failed run, with times
 *   summary.md                   tables per run and medians, bots then item scenarios
 *   report.html                  the bots' charts, including the run timeline
 *   report-items.html            the same for the item scenarios
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { ReportInput } from '../../src/sim/chart/data.ts';
import type { BotSpec, RunResult, SimOptions, Variant } from '../../src/sim/index.ts';
import type { RunError, RunNote } from '../../src/sim/summary.ts';
import { bundleSim } from './bundle.ts';
import { runInWorker, runPool, type Job } from './pool.ts';
import { writeReport } from './report.ts';

type SimModule = {
  BOT_SPECS: Record<string, BotSpec>;
  END_ASCENDS: number;
  REFERENCE_BOT: string;
  botVariants(): Variant[];
  itemVariants(): Variant[];
  itemSummaryMarkdown(
    results: RunResult[],
    about: Record<string, string>,
    baseline: string,
  ): string;
  simulate(opts: SimOptions): RunResult;
  parseDuration(text: string): number;
  summaryText(r: RunResult): string;
  formatTime(seconds: number): string;
  toReportInput(
    results: RunResult[],
    scenario: Record<string, unknown>,
    labels?: Record<string, string>,
  ): ReportInput;
  summaryMarkdown(
    title: string,
    settings: string[],
    results: RunResult[],
    errors?: RunError[],
    notes?: Map<RunResult, RunNote>,
  ): string;
};

const HELP = `Usage: npm run sim:overnight -- [options]

  --seeds <n>           seeds per bot (default 5)
  --seed <n>            first seed (default 1): seeds n, n+1, ...
  --cap <time>          play-time cap per run (default 7d)
  --until-ascends <n>   ascends that finish a run (default 5; 0 = always run to the cap)
  --set <all|bots|items>  which variants (default all: the bots and the item scenarios)
  --bots <a,b,...>      only these bots from the bots set (npm run sim -- --list)
  --workers <n>         parallel runs (default: CPU cores - 1)
  --sample <time>       sample spacing (default 60s, widened to at most 1500 samples)
  --out <dir>           output folder (default sim-out)
  -h, --help            this text`;

const stamp = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

// ── Main ───────────────────────────────────────────────────────────────────────

async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      seeds: { type: 'string', default: '5' },
      seed: { type: 'string', default: '1' },
      cap: { type: 'string', default: '7d' },
      'until-ascends': { type: 'string' },
      set: { type: 'string', default: 'all' },
      bots: { type: 'string' },
      workers: { type: 'string' },
      sample: { type: 'string', default: '60s' },
      out: { type: 'string', default: 'sim-out' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const int = (name: string, v: string, min: number): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min)
      throw new Error(`--${name} must be a whole number ≥ ${min}`);
    return n;
  };

  const bundle = await bundleSim();
  const sim = (await import(pathToFileURL(bundle).href)) as SimModule;
  const seeds = int('seeds', values.seeds, 1);
  const first = int('seed', values.seed, 0);
  const until =
    values['until-ascends'] === undefined
      ? sim.END_ASCENDS
      : int('until-ascends', values['until-ascends'], 0);
  if (!['all', 'bots', 'items'].includes(values.set)) {
    throw new Error(`--set must be all, bots or items, not "${values.set}"`);
  }
  const bots = values.bots
    ? values.bots.split(',').map((b) => b.trim())
    : Object.keys(sim.BOT_SPECS);
  for (const b of bots) {
    if (!sim.BOT_SPECS[b])
      throw new Error(`Unknown bot "${b}". Bots: ${Object.keys(sim.BOT_SPECS).join(', ')}`);
  }
  const variants: Variant[] = [
    ...(values.set === 'items' ? [] : sim.botVariants().filter((v) => bots.includes(v.id))),
    ...(values.set === 'bots' ? [] : sim.itemVariants()),
  ];
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  // Check the durations here, so a typo fails before any worker starts.
  sim.parseDuration(values.cap);
  sim.parseDuration(values.sample);

  const dir = join(values.out, `overnight-${stamp(new Date())}`);
  mkdirSync(join(dir, 'runs'), { recursive: true });
  const logFile = join(dir, 'progress.log');
  const log = (msg: string) => {
    const line = `[${new Date().toISOString()}] ${msg}`;
    appendFileSync(logFile, line + '\n');
    console.log(line);
  };

  const jobs: (Job & { bot: string; seed: number })[] = [];
  for (const v of variants) {
    for (let seed = first; seed < first + seeds; seed++) {
      jobs.push({
        bot: v.id,
        seed,
        bundle,
        file: join(dir, 'runs', `${v.id}-seed${seed}.json`),
        opts: {
          bot: v.bot,
          id: v.id,
          over: v.over,
          tuning: v.tuning,
          seed,
          duration: values.cap,
          sample: values.sample,
          untilAscends: until,
          version: pkg.version,
        },
      });
    }
  }
  const workers = Math.min(
    jobs.length,
    values.workers ? int('workers', values.workers, 1) : Math.max(1, availableParallelism() - 1),
  );
  const settings = [
    `game v${pkg.version}`,
    `variants: ${variants.map((v) => v.id).join(', ')}`,
    `seeds ${first}–${first + seeds - 1}`,
    `finished at ${until} ascends${until ? '' : ' (off)'}, cap ${values.cap} of play`,
    `${workers} worker(s)`,
  ];
  log(`start · ${jobs.length} runs · ${settings.join(' · ')} · writing ${dir}`);

  const started = performance.now();
  const errors: RunError[] = [];
  const walls = new Map<string, number>();
  await runPool(
    jobs,
    workers,
    (job) => runInWorker({ bundle: job.bundle, file: job.file, opts: job.opts }),
    (job, r, n) => {
      const tag = `${n}/${jobs.length} ${job.bot} seed ${job.seed}`;
      if (r.ok) {
        walls.set(job.file, r.wall);
        log(`${tag}: ${r.line} · ${r.wall.toFixed(1)} s`);
      } else {
        errors.push({ bot: job.bot, seed: job.seed, error: r.error });
        log(`${tag}: FAILED after ${r.wall.toFixed(1)} s: ${r.error}`);
      }
    },
  );

  // Read the runs back in job order, so the summary doesn't depend on which worker was fastest.
  const results: RunResult[] = [];
  const notes = new Map<RunResult, RunNote>();
  for (const job of jobs) {
    if (!walls.has(job.file)) continue;
    const r = JSON.parse(readFileSync(job.file, 'utf8')) as RunResult;
    results.push(r);
    notes.set(r, { wallSeconds: walls.get(job.file) });
  }
  const title = `Overnight sim ${stamp(new Date(Date.now() - (performance.now() - started)))}`;
  const groupOf = new Map(variants.map((v) => [v.id, v.group]));
  const about = Object.fromEntries(variants.map((v) => [v.id, v.about]));
  const ofGroup = (g: string) => results.filter((r) => groupOf.get(r.meta.bot) === g);
  let md = sim.summaryMarkdown(title, settings, ofGroup('bots'), errors, notes);
  if (ofGroup('items').length) {
    md += '\n' + sim.itemSummaryMarkdown(ofGroup('items'), about, `items-power`);
  }
  writeFileSync(join(dir, 'summary.md'), md);
  for (const [group, file, name] of [
    ['bots', 'report.html', title],
    ['items', 'report-items.html', `${title}: item scenarios`],
  ] as const) {
    const rs = ofGroup(group);
    if (!rs.length) continue;
    try {
      // Item variants are labelled by policy alone (`power · lucky`), so chart labels fit.
      const labels = Object.fromEntries(
        variants.map((v) => [
          v.id,
          v.id.replace(/^items-/, '').replace(/-(un)?lucky$/, ' · $1lucky'),
        ]),
      );
      const input = sim.toReportInput(rs, {
        name,
        seed: first,
        duration: values.cap,
        bots: Object.fromEntries(
          variants
            .filter((v) => v.group === group)
            .map((v) => [
              v.id,
              { about: v.about, ...v.over, ...(v.tuning ? { tuning: v.tuning } : {}) },
            ]),
        ),
      });
      writeReport(input, join(dir, file));
    } catch (e) {
      log(`${file} FAILED: ${(e as Error).stack ?? e}`);
    }
  }
  log(
    `done · ${results.length} ok, ${errors.length} failed · ${((performance.now() - started) / 1000).toFixed(1)} s · ${join(dir, 'summary.md')}`,
  );
  if (errors.length) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
