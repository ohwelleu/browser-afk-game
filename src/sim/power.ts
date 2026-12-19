/**
 * Effective DPS, time to kill and time to die (docs/design/simulator.md → 2.2).
 * Approximations for bots' DECISIONS only: outcomes always come from the
 * real tick. Built from the game's own stat functions, so a balance change
 * reaches the bots without touching this file.
 */
import {
  CRIT,
  MOB_KINDS,
  STAGES_PER_WORLD,
  companionDps,
  mobDamage,
  mobHp,
  mobKind,
} from '../game/balance';
import { weaponAttack } from '../game/attacks';
import { mobHitDamage } from '../game/items';
import { EXTRA_HIT_MULT } from '../game/passives';
import {
  critChance,
  extraHitChance,
  heroDamage,
  heroDefence,
  heroMaxHp,
  heroSpeed,
  ownedCompanions,
  type GameState,
} from '../game/state';

/** Stage level → world and stage (7 → 2.1). */
export const stageOf = (level: number): { world: number; stage: number } => ({
  world: Math.floor((level - 1) / STAGES_PER_WORLD) + 1,
  stage: ((level - 1) % STAGES_PER_WORLD) + 1,
});

export type PowerState = Pick<
  GameState,
  'equipped' | 'weaponLevels' | 'items' | 'ascends' | 'passives' | 'character' | 'companions'
>;

/**
 * Average damage per second while fighting: hero hits × speed × the crit and
 * "second strike" averages, plus every companion's auto attacks.
 */
export function effectiveDps(s: PowerState): number {
  const hit = heroDamage(s);
  const perHit =
    (1 + critChance(s) * (CRIT.damageMult - 1)) * (1 + extraHitChance(s) * EXTRA_HIT_MULT);
  let dps = (hit * perHit * (1 + heroSpeed(s))) / weaponAttack(s.equipped).interval;
  for (const def of ownedCompanions(s)) dps += companionDps(def, s.companions[def.id], hit);
  return dps;
}

/** Seconds of fighting to kill the mob of stage `level`. */
export function timeToKill(s: PowerState, level: number): number {
  const { world, stage } = stageOf(level);
  const dps = effectiveDps(s);
  return dps > 0 ? mobHp(world, stage) / dps : Infinity;
}

/** Seconds until the mob of stage `level` kills the hero (full HP, defence applied). */
export function timeToDie(s: PowerState, level: number): number {
  const { world, stage } = stageOf(level);
  const taken = mobHitDamage(mobDamage(world, stage), heroDefence(s));
  return (heroMaxHp(s) / taken) * MOB_KINDS[mobKind(stage)].interval;
}

/** Time to die ÷ time to kill: above 1 the hero should win. */
export const winRatio = (s: PowerState, level: number): number =>
  timeToDie(s, level) / timeToKill(s, level);

/**
 * How a bot scores a state, in log units so a gain is "×1.1 better" no matter
 * the size of the numbers. Damage always counts (it speeds up kills and
 * income). With `survival`, the win ratio at `level` counts too, but only up
 * to `ratioCap`: past it more HP or defence is worth nothing.
 */
export function score(s: PowerState, level: number, survival: boolean, ratioCap = 3): number {
  const dps = effectiveDps(s);
  if (!(dps > 0)) return -Infinity;
  const base = Math.log(dps);
  return survival ? base + Math.log(Math.min(winRatio(s, level), ratioCap)) : base;
}
