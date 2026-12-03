/**
 * Simulator entry (docs/design/simulator.md). The CLI bundles this file for
 * Node; the game bundle never imports it.
 */
import { ITEM_TIERS, STAGES_PER_WORLD } from '../game/balance';
import { formatNumber } from '../game/format';
import { TICK_RATE } from '../loop';
import { applyTunings, resetTuning } from './tuning';
import { BOT_SPECS, makeBot, type BotSpec } from './bots';
import { END_ASCENDS, parseDuration, runScenario } from './run';
import type { Bot, RunResult } from './types';

export { MAX_SAMPLES } from './metrics';
export { END_ASCENDS, parseDuration, runScenario, runWithState, sampleSpacing } from './run';
export { BOT_SPECS, makeBot, REFERENCE_BOT, STALLED_AFTER, type BotSpec } from './bots';
export { EQUIP_POLICIES, type EquipPolicy } from './bots/equip';
export { applyTunings, getTuning, resetTuning, tuningKeys } from './tuning';
export { toReportInput } from './report-input';
export {
  botVariants,
  DROP_KEYS,
  dropTuning,
  itemVariants,
  LUCK,
  type Variant,
  type VariantGroup,
} from './scenarios';
export {
  itemSummaryMarkdown,
  runFacts,
  summaryMarkdown,
  type RunError,
  type RunNote,
} from './summary';
export type * from './types';

/**
 * `idle`: opens the page and walks away. Buys nothing, equips nothing, never
 * clicks, never turns auto-advance back on after a death (the lower bound).
 * It only clicks through the boss pick (the fight waits for it), once a second.
 */
export const idleBot = (stepTicks = TICK_RATE): Bot =>
  makeBot({ ...BOT_SPECS.idle, every: stepTicks / TICK_RATE });

/** Named bots (design §3). `BOT_SPECS` has what each one does. */
export const BOTS: Record<string, () => Bot> = Object.fromEntries(
  Object.entries(BOT_SPECS).map(([id, spec]) => [id, () => makeBot(spec)]),
);

/** A named bot's spec with some policies changed, e.g. `{ equip: 'tier' }`. Unknown names throw. */
export function botSpec(
  name: string,
  over: Partial<Omit<BotSpec, 'id'>> = {},
  id?: string,
): BotSpec {
  const spec = Object.prototype.hasOwnProperty.call(BOT_SPECS, name) ? BOT_SPECS[name] : undefined;
  if (!spec) throw new Error(`Unknown bot "${name}". Bots: ${Object.keys(BOT_SPECS).join(', ')}`);
  return { ...spec, ...over, id: id ?? spec.id };
}

export type SimOptions = {
  bot?: string;
  seed?: number;
  /** Play time, e.g. `10m`, `8h`. */
  duration?: string;
  /** Sample spacing, e.g. `60s`. */
  sample?: string;
  version?: string;
  /** Ascends that finish the run (default `END_ASCENDS`, 0 = time cap only). */
  untilAscends?: number;
  /** Policy changes on top of the named bot. */
  over?: Partial<Omit<BotSpec, 'id'>>;
  /** Id for the result (default: the bot's name). */
  id?: string;
  /** Tuning overrides for this run (`npm run sim -- --list` has the keys), reset afterwards. */
  tuning?: Record<string, number>;
};

export const DEFAULTS = { bot: 'idle', seed: 1, duration: '1h', sample: '60s' } as const;

/** One run from plain options (the CLI's flags). Unknown bots and bad durations throw. */
export function simulate(opts: SimOptions = {}): RunResult {
  const spec = botSpec(opts.bot ?? DEFAULTS.bot, opts.over, opts.id);
  const seed = opts.seed ?? DEFAULTS.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error(`Bad seed ${seed}: use a whole number from 0 to 4294967295`);
  }
  const durationTicks = parseDuration(opts.duration ?? DEFAULTS.duration);
  const sampleTicks = parseDuration(opts.sample ?? DEFAULTS.sample);
  const tuning = opts.tuning ?? {};
  // Overrides change module state: applied for this run only (a typo throws before anything runs).
  applyTunings(tuning);
  try {
    const r = runScenario({
      bot: makeBot(spec),
      seed,
      durationTicks,
      sampleTicks,
      version: opts.version,
      untilAscends: opts.untilAscends ?? END_ASCENDS,
    });
    r.meta.spec = spec;
    r.meta.tuning = { ...tuning };
    return r;
  } finally {
    if (Object.keys(tuning).length) resetTuning();
  }
}

/** Stage level as the game shows it: 1 → `1.1`, 7 → `2.1`. */
export const stageName = (level: number): string =>
  `${Math.floor((level - 1) / STAGES_PER_WORLD) + 1}.${((level - 1) % STAGES_PER_WORLD) + 1}`;

/** Play time, short: `45s`, `12m 30s`, `8h 05m`. */
export function formatTime(seconds: number): string {
  const s = Math.floor(seconds);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  if (s < 86_400)
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  return `${Math.floor(s / 86_400)}d ${String(Math.floor((s % 86_400) / 3600)).padStart(2, '0')}h`;
}

/** Longest wait of a run, in seconds (0 when it never waited). */
export const longestWait = (r: RunResult): number =>
  r.waits.reduce((m, w) => Math.max(m, w.endT - w.t), 0);

/** A few lines for the terminal: where the run got to and when. */
export function summaryText(r: RunResult): string {
  const t = r.totals;
  const drops = ITEM_TIERS.map((tier) => `${tier === 'SS' ? 'S+' : tier} ${t.drops[tier]}`);
  const reached = r.milestones
    .filter((m) => m.tick > 0)
    .map((m) => `${stageName(m.level)} ${formatTime(m.t)}`);
  const finish =
    r.end.reason === 'finished'
      ? `finished (${r.meta.untilAscends} ascends) in ${formatTime(r.end.t)}`
      : `not finished: ${r.ascends.length} of ${r.meta.untilAscends || '∞'} ascends at the cap`;
  const segments = r.ascends.map(
    (a) => `#${a.n} ${formatTime(a.segmentT)} (best ${stageName(a.best)})`,
  );
  return [
    `bot ${r.meta.bot} · seed ${r.meta.seed} · ${formatTime(t.t)} of play · game v${r.meta.version}`,
    `${finish}${segments.length ? ` · segments ${segments.join(', ')}` : ''}`,
    `${r.purchases.length} purchases · ${r.waits.length} waits (longest ${formatTime(longestWait(r))}) · ${r.drops.length} drops · ${r.actions.filter((a) => a.kind === 'equip').length} equips`,
    `best ${stageName(t.best)} · kills ${t.kills} · deaths ${t.deaths} · ascends ${t.ascends}`,
    `coins ${formatNumber(t.coins)} (earned ${formatNumber(t.earned)}, spent ${formatNumber(t.spent)})`,
    `drops ${drops.join(', ')} (${t.autoSold} sold, bag full)`,
    `reached ${reached.join(' · ') || 'nothing new'}`,
  ].join('\n');
}
