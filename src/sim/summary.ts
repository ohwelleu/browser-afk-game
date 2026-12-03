/**
 * `summary.md` for a batch of runs (the overnight batch): one row per run,
 * then the median per bot. Pure: the CLI writes the string.
 */
import { formatTime, longestWait, stageName } from './index';
import type { RunResult } from './types';

/** A run that threw instead of finishing. */
export type RunError = { bot: string; seed: number; error: string };

/** Extra numbers the batch knows about a run (not part of the result). */
export type RunNote = { wallSeconds?: number };

const median = (xs: number[]): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const time = (t: number): string => (Number.isFinite(t) ? formatTime(t) : '–');
const row = (cells: (string | number)[]): string => `| ${cells.join(' | ')} |`;

/** Facts about one run that the summary and the report header share. */
export function runFacts(r: RunResult) {
  const best = Math.max(...r.samples.map((s) => s.best), ...r.ascends.map((a) => a.best));
  return {
    finished: r.end.reason === 'finished',
    finishT: r.end.reason === 'finished' ? r.end.t : Infinity,
    /** Best stage of the last (unfinished) segment, or of the whole run when finished. */
    stageAtEnd: r.end.reason === 'finished' ? best : r.samples[r.samples.length - 1].best,
    best,
    purchases: r.purchases.length,
    longestWait: longestWait(r),
    drops: r.drops.length,
    equips: r.actions.filter((a) => a.kind === 'equip' && a.item).length,
    sTier: r.drops.filter((d) => d.item.tier === 'S' || d.item.tier === 'SS').length,
    segments: r.ascends.map((a) => a.segmentT),
  };
}

/** The whole `summary.md`. `title` and `settings` go on top. */
export function summaryMarkdown(
  title: string,
  settings: string[],
  results: RunResult[],
  errors: RunError[] = [],
  notes: Map<RunResult, RunNote> = new Map(),
): string {
  const until = Math.max(0, ...results.map((r) => r.meta.untilAscends));
  const segHead = Array.from({ length: until }, (_, i) => (i === 0 ? 'start→1' : `${i}→${i + 1}`));
  const out = [`# ${title}`, '', ...settings.map((s) => `- ${s}`), ''];

  out.push('## Per run', '');
  out.push(
    row([
      'Bot',
      'Seed',
      'Time to finish',
      ...segHead,
      'Stage at end',
      'Purchases',
      'Longest wait',
      'Drops',
      'Item equips',
      'S tier drops (incl. reward)',
      'Wall clock',
    ]),
    row(Array.from({ length: 10 + until }, (_, i) => (i < 2 ? '---' : '---:'))),
  );
  for (const r of results) {
    const f = runFacts(r);
    const wall = notes.get(r)?.wallSeconds;
    out.push(
      row([
        r.meta.bot,
        r.meta.seed,
        f.finished ? formatTime(f.finishT) : `not finished (${r.ascends.length}/${until})`,
        ...segHead.map((_, i) => time(f.segments[i] ?? NaN)),
        stageName(f.stageAtEnd),
        f.purchases,
        time(f.longestWait),
        f.drops,
        f.equips,
        f.sTier,
        wall === undefined ? '–' : `${wall.toFixed(1)} s`,
      ]),
    );
  }
  for (const e of errors) {
    out.push(
      row([
        e.bot,
        e.seed,
        `**error**: ${e.error.replace(/\|/g, '\\|').split('\n')[0]}`,
        ...segHead.map(() => ''),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ]),
    );
  }

  out.push('', '## Median per bot', '');
  out.push(
    row(['Bot', 'Runs', 'Finished', 'Time to finish', ...segHead, 'Purchases', 'Longest wait']),
    row(Array.from({ length: 6 + until }, (_, i) => (i < 1 ? '---' : '---:'))),
  );
  const bots = [...new Set(results.map((r) => r.meta.bot))];
  for (const bot of bots) {
    const fs = results.filter((r) => r.meta.bot === bot).map(runFacts);
    const done = fs.filter((f) => f.finished);
    // A median time to finish only when more than half the runs finished.
    const finishMedian = done.length * 2 > fs.length ? median(fs.map((f) => f.finishT)) : NaN;
    out.push(
      row([
        bot,
        fs.length,
        `${done.length}/${fs.length}`,
        Number.isFinite(finishMedian) ? formatTime(finishMedian) : 'not finished',
        ...segHead.map((_, i) =>
          time(median(fs.map((f) => f.segments[i]).filter((x) => x !== undefined))),
        ),
        Math.round(median(fs.map((f) => f.purchases))),
        time(median(fs.map((f) => f.longestWait))),
      ]),
    );
  }
  if (errors.length) out.push('', `${errors.length} run(s) failed; see progress.log.`);
  return out.join('\n') + '\n';
}

/**
 * The item scenarios' section of `summary.md`: per run, the owner's columns
 * (policy, seed, time to finish, drops, equips, S tier items), then the median
 * per variant with its time to finish against `baseline` (the reference player).
 */
export function itemSummaryMarkdown(
  results: RunResult[],
  about: Record<string, string>,
  baseline: string,
): string {
  const out = ['## Item scenarios', ''];
  const variants = [...new Set(results.map((r) => r.meta.bot))];
  for (const v of variants) out.push(`- \`${v}\`: ${about[v] ?? ''}`);
  out.push(
    '',
    row([
      'Policy',
      'Seed',
      'Time to finish',
      'Drops',
      'Item equips',
      'S tier items',
      'DPS gain per equip (median)',
    ]),
    row(['---', '---', '---:', '---:', '---:', '---:', '---:']),
  );
  const gains = (r: RunResult) =>
    r.actions
      .filter((a) => a.kind === 'equip' && a.item && a.dpsBefore)
      .map((a) => a.dpsAfter! / a.dpsBefore! - 1);
  const pct = (x: number) =>
    Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%` : '–';
  for (const r of results) {
    const f = runFacts(r);
    out.push(
      row([
        r.meta.bot,
        r.meta.seed,
        f.finished
          ? formatTime(f.finishT)
          : `not finished (${r.ascends.length}/${r.meta.untilAscends})`,
        f.drops,
        f.equips,
        f.sTier,
        pct(median(gains(r))),
      ]),
    );
  }
  out.push(
    '',
    '### Median per item scenario',
    '',
    row([
      'Policy',
      'Runs',
      'Finished',
      'Time to finish',
      `vs \`${baseline}\``,
      'Drops',
      'Item equips',
      'S tier items',
    ]),
    row(['---', '---:', '---:', '---:', '---:', '---:', '---:', '---:']),
  );
  const finishOf = (v: string) => {
    const fs = results.filter((r) => r.meta.bot === v).map(runFacts);
    return fs.filter((f) => f.finished).length * 2 > fs.length
      ? median(fs.map((f) => f.finishT))
      : NaN;
  };
  const base = finishOf(baseline);
  for (const v of variants) {
    const fs = results.filter((r) => r.meta.bot === v).map(runFacts);
    const t = finishOf(v);
    out.push(
      row([
        v,
        fs.length,
        `${fs.filter((f) => f.finished).length}/${fs.length}`,
        Number.isFinite(t) ? formatTime(t) : 'not finished',
        Number.isFinite(t) && Number.isFinite(base) ? `×${(t / base).toFixed(2)}` : '–',
        Math.round(median(fs.map((f) => f.drops))),
        Math.round(median(fs.map((f) => f.equips))),
        Math.round(median(fs.map((f) => f.sTier))),
      ]),
    );
  }
  return out.join('\n') + '\n';
}
