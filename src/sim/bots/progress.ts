/**
 * Policies that move the run along: the boss pick, turning auto-advance back
 * on after a death, and when to ascend. Only the game's own actions.
 */
import { ascend, ascendUnlocked, canAscend } from '../../game/ascend';
import { ASCEND_COST, stageLevel } from '../../game/balance';
import { choosePick, setAutoAdvance, type GameState } from '../../game/state';
import { TICK_RATE } from '../../loop';
import { effectiveDps, score, winRatio } from '../power';
import type { BotCtx } from '../types';
import { planLevel } from './buy';
import { closeWait, logAction } from './log';

export type PickPolicy = 'first' | 'best';

/**
 * A boss pick freezes the fight until the player chooses, so every bot picks.
 * `first` takes option 1; `best` the option that scores best.
 */
export function takePick(
  s: GameState,
  ctx: BotCtx,
  policy: PickPolicy,
  survival: boolean,
): GameState {
  if (!s.pick) return s;
  let index = 0;
  if (policy === 'best') {
    const level = planLevel(s);
    let best = -Infinity;
    s.pick.forEach((_, i) => {
      const v = score(choosePick(s, i), level, survival);
      if (v > best + 1e-9) {
        best = v;
        index = i;
      }
    });
  }
  const option = s.pick[index];
  const next = choosePick(s, index);
  if (next !== s) {
    logAction(ctx, s, {
      kind: 'pick',
      target: `${option.id} ${option.tier}`,
      dpsBefore: effectiveDps(s),
      dpsAfter: effectiveDps(next),
    });
  }
  return next;
}

/**
 * Auto-advance after a death (the game turns it off).
 * - `never`: leaves it off (the AFK worst case: farms the same stage forever).
 * - `margin`: back on once the predicted time to die at the next stage is at
 *   least `margin` × the time to kill. After a failed try it waits until the
 *   ratio has grown 5 % (something was bought) or `retry` seconds have passed,
 *   so it doesn't throw the hero at the same wall every second.
 */
export type AdvancePolicy = 'never' | { margin: number; retry: number };

export type AdvanceMemory = { offSince: number; triedAt: number };
export const newAdvanceMemory = (): AdvanceMemory => ({ offSince: -1, triedAt: 0 });

export function advance(
  s: GameState,
  ctx: BotCtx,
  policy: AdvancePolicy,
  mem: AdvanceMemory,
): GameState {
  if (policy === 'never') return s;
  if (s.autoAdvance) {
    mem.offSince = -1;
    return s;
  }
  if (mem.offSince < 0) mem.offSince = ctx.tick;
  const ratio = winRatio(s, stageLevel(s.world, s.stage) + 1);
  const ready = ratio >= policy.margin && ratio > mem.triedAt * 1.05;
  const waited = ctx.tick - mem.offSince >= policy.retry * TICK_RATE;
  if (!ready && !waited) return s;
  const next = setAutoAdvance(s, true);
  if (next !== s) {
    mem.triedAt = ratio;
    mem.offSince = -1;
    logAction(ctx, s, { kind: 'advance', target: waited && !ready ? 'on (retry)' : 'on' });
  }
  return next;
}

/**
 * When to ascend (reset). Once the bot wants to, it stops buying and saves for
 * the price (`wantsAscend`).
 * - `never`.
 * - `asap`: as soon as the gate stage is reached.
 * - `stalled`: past the gate, once `best` hasn't moved for `after` seconds of play.
 */
export type AscendPolicy = 'never' | 'asap' | { stalled: number };

export type AscendMemory = { best: number; since: number };
export const newAscendMemory = (): AscendMemory => ({ best: 0, since: 0 });

/** Tracks progress and says whether the bot wants to ascend now. */
export function wantsAscend(
  s: GameState,
  ctx: BotCtx,
  policy: AscendPolicy,
  mem: AscendMemory,
): boolean {
  if (s.best !== mem.best) {
    mem.best = s.best;
    mem.since = ctx.tick;
  }
  if (policy === 'never' || !ascendUnlocked(s)) return false;
  if (policy === 'asap') return true;
  return ctx.tick - mem.since >= policy.stalled * TICK_RATE;
}

/** Ascends if the bot wants to and can; logs it. Same state back otherwise. */
export function ascendIfReady(s: GameState, ctx: BotCtx): GameState {
  if (!canAscend(s)) return s;
  const next = ascend(s);
  if (next === s) return s;
  closeWait(ctx);
  logAction(ctx, s, { kind: 'ascend', target: `#${next.ascends}`, coins: s.coins });
  return next;
}

/** Price of an ascend now (a live binding: tuning can change it). */
export const ascendPrice = (): number => ASCEND_COST;
