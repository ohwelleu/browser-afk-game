import { describe, expect, it } from 'vitest';
import { mobDamage, mobHp } from '../game/balance';
import { createState, newProgress, update, type GameState } from '../game/state';
import { TICK_RATE } from '../loop';
import { effectiveDps, stageOf, timeToDie, timeToKill, winRatio } from './power';

/** A hero on stage `level` with weapon `tier` at `wl`, crow at `crow`, auto-advance off. */
function hero(level: number, tier: number, wl: number, crow = 0, hpLevel = 0): GameState {
  const { world, stage } = stageOf(level);
  const p = newProgress(7);
  const weaponLevels = p.weaponLevels.map((_, i) => (i === tier ? wl : i === 0 ? 1 : 0));
  return createState({
    ...p,
    world,
    stage,
    best: level,
    autoAdvance: false,
    weaponLevels,
    equipped: tier,
    companions: { crow, wolf: 0 },
    character: { ...p.character, hpLevel },
  });
}

/** Seconds of fighting until the duel ends (win or loss), measured on the real tick. */
function measure(s: GameState): { seconds: number; outcome: string | null } {
  let fight = 0;
  for (let i = 0; i < 100_000 && !s.duel.outcome; i++) {
    s = update(s, 1 / TICK_RATE);
    if (s.duel.phase === 'fighting' || s.duel.outcome) fight++;
  }
  return { seconds: fight / TICK_RATE, outcome: s.duel.outcome };
}

describe('power', () => {
  it('maps stage levels like the game', () => {
    expect(stageOf(1)).toEqual({ world: 1, stage: 1 });
    expect(stageOf(12)).toEqual({ world: 2, stage: 6 });
  });

  it('time to kill is within a few % of a real duel (many hits, crits and crow included)', () => {
    for (const [level, tier, wl, crow] of [
      [20, 2, 3, 0],
      [26, 3, 2, 5],
      [31, 3, 8, 12],
    ]) {
      const s = hero(level, tier, wl, crow, 500);
      const real = measure(s);
      expect(real.outcome).toBe('win');
      const predicted = timeToKill(s, level);
      expect(predicted / real.seconds).toBeGreaterThan(0.9);
      expect(predicted / real.seconds).toBeLessThan(1.1);
    }
  });

  it('time to die matches a real loss', () => {
    // A stick against a world 5 mob: the hero can't win, so the duel measures how long it lasts.
    const s = hero(28, 0, 1);
    const real = measure(s);
    expect(real.outcome).toBe('loss');
    const predicted = timeToDie(s, 28);
    expect(Math.abs(predicted - real.seconds) / real.seconds).toBeLessThan(0.15);
    expect(winRatio(s, 28)).toBeLessThan(1);
  });

  it('effective DPS grows with the weapon level and counts the crow', () => {
    const base = effectiveDps(hero(10, 1, 5));
    expect(effectiveDps(hero(10, 1, 6))).toBeGreaterThan(base);
    expect(effectiveDps(hero(10, 1, 5, 3))).toBeGreaterThan(base);
    expect(mobHp(2, 1)).toBeGreaterThan(0);
    expect(mobDamage(2, 1)).toBeGreaterThan(0);
  });
});
