/**
 * Headless runner: the game's own `update()` in a loop, with a bot instead of
 * a player. Pure TypeScript (no fs, process or DOM), so Node and the browser
 * can both import it.
 */
import { TICK_RATE } from '../loop';
import { createState, newProgress, update, type GameState } from '../game/state';
import { MAX_SAMPLES, newTracker, observe, sample, totals, trackBest } from './metrics';
import type { AscendEvent, BotCtx, ResolvedRun, RunResult } from './types';

/** The bot's RNG seed: the run seed, scrambled so it never matches a game stream. */
const botSeed = (seed: number): number => (seed ^ 0x27d4eb2f) >>> 0;

/** Sample spacing actually used: the requested one, widened to stay within `MAX_SAMPLES`. */
export const sampleSpacing = (run: Pick<ResolvedRun, 'durationTicks' | 'sampleTicks'>): number =>
  Math.max(1, Math.round(run.sampleTicks), Math.ceil(run.durationTicks / MAX_SAMPLES));

/** Default number of ascends that finishes a run: the owner's end of the game (5 resets). */
export const END_ASCENDS = 5;

/**
 * Runs `run` and returns the result together with the final state (tests
 * compare states). The run stops at the time cap, or once the bot has done
 * `untilAscends` ascends (finished).
 */
export function runWithState(run: ResolvedRun): { state: GameState; result: RunResult } {
  const { bot } = run;
  const end = Math.max(0, Math.round(run.durationTicks));
  const every = sampleSpacing(run);
  const step = Math.max(1, Math.round(bot.stepTicks));
  const until = Math.max(0, Math.round(run.untilAscends ?? 0));

  let state = createState(run.start ?? newProgress(run.seed));
  const startAscends = state.ascends;
  const tr = newTracker(state);
  const ctx: BotCtx = {
    tick: 0,
    rng: { state: botSeed(run.seed) },
    purchases: [],
    waits: [],
    actions: [],
  };
  const ascends: AscendEvent[] = [];
  sample(tr, state, 0);

  // The play clock. `state.ticks` can't be used: an ascend starts it over at 0.
  let now = 0;
  let nextAct = 0;
  let nextSample = every;
  let finished = false;
  while (now < end) {
    if (now >= nextAct) {
      ctx.tick = now;
      const before = ctx.purchases.length;
      const prev = state;
      state = bot.act(state, ctx);
      for (const p of ctx.purchases.slice(before)) tr.spent += p.cost;
      if (state.ascends > prev.ascends) {
        const last = ascends[ascends.length - 1];
        ascends.push({
          n: state.ascends - startAscends,
          tick: now,
          t: now / TICK_RATE,
          segmentT: (now - (last?.tick ?? 0)) / TICK_RATE,
          best: prev.best,
          coins: prev.coins,
        });
        trackBest(tr, state, now);
        if (until > 0 && state.ascends - startAscends >= until) {
          // The last sample is the run as it ended, not the fresh start after the reset
          // (`bestLog` and `ascends` still show the reset itself).
          if (tr.samples[tr.samples.length - 1].tick !== now) sample(tr, prev, now);
          finished = true;
          break;
        }
      }
      nextAct = now + step;
    }
    // Never past the bot's next look, the next sample or the end: batching changes no outcome.
    const n = Math.min(nextAct, nextSample, end) - now;
    state = update(state, n / TICK_RATE);
    now += n;
    observe(tr, state, now);
    if (now >= nextSample) {
      sample(tr, state, now);
      nextSample += every;
    }
  }
  // The last sample is always the end state, and a wait still open ends with the run.
  if (tr.samples[tr.samples.length - 1].tick !== now) sample(tr, state, now);
  for (const w of ctx.waits) {
    if (w.endTick < 0) {
      w.endTick = now;
      w.endT = now / TICK_RATE;
    }
  }

  return {
    state,
    result: {
      meta: {
        bot: bot.id,
        seed: run.seed,
        durationTicks: end,
        sampleTicks: every,
        stepTicks: step,
        start: run.start ? 'progress' : 'new',
        version: run.version ?? 'dev',
        untilAscends: until,
      },
      end: { reason: finished ? 'finished' : 'cap', t: now / TICK_RATE },
      ascends,
      samples: tr.samples,
      milestones: tr.milestones,
      purchases: ctx.purchases,
      waits: ctx.waits,
      actions: ctx.actions,
      drops: tr.dropLog,
      bestLog: tr.bestLog,
      totals: totals(tr, state, now),
    },
  };
}

/** Runs one scenario run: same input (seed included), same result, byte for byte. */
export const runScenario = (run: ResolvedRun): RunResult => runWithState(run).result;

/**
 * Play time to ticks: `90` or `90s`, `10m`, `8h`, `1d`, or a sum like `1h30m`.
 * Throws on anything else, so a typo never runs a default.
 */
export function parseDuration(text: string): number {
  const units: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };
  const src = text.trim();
  if (/^\d+(\.\d+)?$/.test(src)) return Math.round(Number(src) * TICK_RATE);
  const parts = [...src.matchAll(/(\d+(?:\.\d+)?)([smhd])/g)];
  if (!parts.length || parts.map((p) => p[0]).join('') !== src) {
    throw new Error(`Bad duration "${text}": use e.g. 90s, 10m, 8h, 1d or 1h30m`);
  }
  return Math.round(parts.reduce((sum, p) => sum + Number(p[1]) * units[p[2]], 0) * TICK_RATE);
}
