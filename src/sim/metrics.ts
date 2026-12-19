/**
 * Sampler and milestones. Reads the state and the events of each `update`
 * call; never changes the state.
 */
import { ITEM_TIERS, stageLevel } from '../game/balance';
import { TICK_RATE } from '../loop';
import {
  critChance,
  heroDamage,
  heroDefence,
  heroDps,
  heroMaxHp,
  type GameState,
} from '../game/state';
import { effectiveDps, timeToDie, timeToKill } from './power';
import type { Item } from '../game/items';
import type { DropEvent, ItemRef, Milestone, RunTotals, Sample, TierCounts } from './types';

/** A run never has more samples than this; the spacing grows to fit. */
export const MAX_SAMPLES = 1500;

/** The parts of an item the logs keep. */
export const itemRef = (it: Item): ItemRef => ({
  id: it.id,
  slot: it.slot,
  tier: it.tier,
  world: it.world,
  stage: it.stage,
});

const seconds = (ticks: number): number => ticks / TICK_RATE;

const noDrops = (): TierCounts => Object.fromEntries(ITEM_TIERS.map((t) => [t, 0])) as TierCounts;

export type Tracker = {
  earned: number;
  spent: number;
  autoSold: number;
  drops: TierCounts;
  /** Highest stage level recorded as a milestone (never goes down, even after an ascend). */
  top: number;
  samples: Sample[];
  milestones: Milestone[];
  dropLog: DropEvent[];
  bestLog: { tick: number; t: number; best: number }[];
};

/*
 * `now` everywhere below is the run's play clock in ticks. It is not
 * `s.ticks`, which restarts at 0 on every ascend.
 */

/** Starts tracking at `s` (play tick 0): the starting stage is the first milestone. */
export function newTracker(s: GameState): Tracker {
  return {
    earned: 0,
    spent: 0,
    autoSold: 0,
    drops: noDrops(),
    top: s.best,
    samples: [],
    milestones: [{ level: s.best, tick: 0, t: 0 }],
    dropLog: [],
    bestLog: [{ tick: 0, t: 0, best: s.best }],
  };
}

/** Reads one `update` call's events and records any new stage level reached. */
export function observe(tr: Tracker, s: GameState, now: number): void {
  for (const e of s.events) {
    if (e.type === 'coins') tr.earned += e.amount;
    else if (e.type === 'item') {
      tr.drops[e.item.tier]++;
      tr.dropLog.push({
        tick: now,
        t: seconds(now),
        item: itemRef(e.item),
        soldFor: e.soldFor,
        reward: e.reward !== undefined,
      });
      if (e.soldFor > 0) {
        tr.earned += e.soldFor;
        tr.autoSold++;
      }
    }
  }
  trackBest(tr, s, now);
  // `best` drops back on an ascend; milestones keep the first time each level was reached.
  for (let level = tr.top + 1; level <= s.best; level++) {
    tr.milestones.push({ level, tick: now, t: seconds(now) });
  }
  tr.top = Math.max(tr.top, s.best);
}

/** Logs `best` at `now` when it changed (the runner also calls it right after an ascend). */
export function trackBest(tr: Tracker, s: GameState, now: number): void {
  if (tr.bestLog[tr.bestLog.length - 1].best !== s.best) {
    tr.bestLog.push({ tick: now, t: seconds(now), best: s.best });
  }
}

/** Adds a sample of `s` at play tick `now`. */
export function sample(tr: Tracker, s: GameState, now: number): void {
  const prev = tr.samples[tr.samples.length - 1];
  const dt = prev ? now - prev.tick : 0;
  const level = stageLevel(s.world, s.stage);
  tr.samples.push({
    tick: now,
    t: seconds(now),
    world: s.world,
    stage: s.stage,
    level,
    best: s.best,
    autoAdvance: s.autoAdvance,
    coins: s.coins,
    earned: tr.earned,
    spent: tr.spent,
    incomePerMin: prev && dt > 0 ? ((tr.earned - prev.earned) * 60) / seconds(dt) : 0,
    kills: s.kills,
    deaths: s.deaths,
    ascends: s.ascends,
    heroHit: heroDamage(s),
    heroDps: heroDps(s),
    heroMaxHp: heroMaxHp(s),
    defence: heroDefence(s),
    crit: critChance(s),
    dpsEff: effectiveDps(s),
    ttk: timeToKill(s, level),
    ttd: timeToDie(s, level),
    mobHp: s.duel.mob.maxHp,
    mobDamage: s.duel.mob.damage,
    drops: { ...tr.drops },
    bagSize: s.items.bag.length,
  });
}

export function totals(tr: Tracker, s: GameState, now: number): RunTotals {
  return {
    ticks: now,
    t: seconds(now),
    best: s.best,
    kills: s.kills,
    deaths: s.deaths,
    ascends: s.ascends,
    coins: s.coins,
    earned: tr.earned,
    spent: tr.spent,
    drops: { ...tr.drops },
    autoSold: tr.autoSold,
  };
}
