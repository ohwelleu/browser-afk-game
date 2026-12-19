/**
 * The bots' event log: purchases, waits and other choices, written to the
 * `BotCtx` lists the runner copies into the result. Times come from
 * `ctx.tick`, the run's play clock (`state.ticks` restarts on an ascend).
 */
import { stageLevel } from '../../game/balance';
import type { GameState } from '../../game/state';
import { TICK_RATE } from '../../loop';
import type { PurchaseOption } from '../options';
import type { BotAction, BotCtx } from '../types';

const levelOf = (s: GameState): number => stageLevel(s.world, s.stage);

/**
 * Logs a purchase that turned `before` into `after`. A purchase closes the
 * open wait. More levels of the same thing in the same look extend the last
 * entry instead of adding one per level.
 */
export function logPurchase(
  ctx: BotCtx,
  before: GameState,
  after: GameState,
  o: PurchaseOption,
): void {
  closeWait(ctx);
  const cost = before.coins - after.coins;
  const last = ctx.purchases[ctx.purchases.length - 1];
  if (last && last.tick === ctx.tick && last.kind === o.kind && last.target === o.target) {
    last.levelTo += 1;
    last.cost += cost;
    last.coinsAfter = after.coins;
    return;
  }
  ctx.purchases.push({
    tick: ctx.tick,
    t: ctx.tick / TICK_RATE,
    kind: o.kind,
    target: o.target,
    levelFrom: o.level,
    levelTo: o.level + 1,
    cost,
    coinsBefore: before.coins,
    coinsAfter: after.coins,
    level: levelOf(before),
    best: before.best,
  });
}

/** The bot wants `target` for `cost` but can't pay yet: opens a wait unless one is open. */
export function noteWait(ctx: BotCtx, s: GameState, target: string, cost: number): void {
  const open = ctx.waits[ctx.waits.length - 1];
  if (open && open.endTick < 0) return;
  ctx.waits.push({
    tick: ctx.tick,
    t: ctx.tick / TICK_RATE,
    endTick: -1,
    endT: -1,
    target,
    cost,
    coins: s.coins,
    level: levelOf(s),
  });
}

/** Ends the open wait (if any) now. */
export function closeWait(ctx: BotCtx): void {
  const open = ctx.waits[ctx.waits.length - 1];
  if (!open || open.endTick >= 0) return;
  open.endTick = ctx.tick;
  open.endT = ctx.tick / TICK_RATE;
}

/** Logs a choice that isn't a purchase. */
export function logAction(
  ctx: BotCtx,
  s: GameState,
  a: Omit<BotAction, 'tick' | 't' | 'level' | 'coins'> & { coins?: number },
): void {
  ctx.actions.push({ tick: ctx.tick, t: ctx.tick / TICK_RATE, level: levelOf(s), coins: 0, ...a });
}
