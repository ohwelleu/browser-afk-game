/**
 * Buy policies (docs/design/simulator.md → 3, "Buy policies").
 *
 * - `greedy`: the best score gain per coin (`power.ts`). It waits for its
 *   choice when it can't pay yet, instead of spending on something worse.
 *   Weapons are judged as "buy or upgrade, plus a few more levels", because a
 *   new weapon at level 1 often hits softer than a well upgraded old one.
 * - `cheap-first`: the cheapest thing in the shop, whatever it does (a player
 *   who clicks every button as soon as it lights up).
 */
import { upgradeCost, WEAPONS } from '../../game/balance';
import type { GameState } from '../../game/state';
import { purchaseOptions, type PurchaseOption } from '../options';
import { score, type PowerState } from '../power';

export type BuyPolicy = 'none' | 'greedy' | 'cheap-first';

export type Plan = { option: PurchaseOption; ratio: number };

/** Bundle sizes the greedy look-ahead tries for a weapon (levels bought in a row). */
const BUNDLE = [1, 2, 3, 5, 8, 13, 21, 34, 55];

/** The stage a bot plans for: the one after the best reached. */
export const planLevel = (s: Pick<GameState, 'best'>): number => s.best + 1;

/**
 * What the state would be after `o`, for scoring only: the game's own action
 * on a throwaway copy that can pay. The real state is never touched.
 */
export const preview = (s: GameState, o: PurchaseOption): GameState =>
  o.apply({ ...s, coins: Number.MAX_SAFE_INTEGER });

/** Score with the hero holding whichever owned weapon scores best (a player would switch). */
export function bestWeaponScore(s: PowerState, level: number, survival: boolean): number {
  let best = -Infinity;
  s.weaponLevels.forEach((lv, tier) => {
    if (lv >= 1) best = Math.max(best, score({ ...s, equipped: tier }, level, survival));
  });
  return best;
}

/** Best gain per coin of buying `n` levels of weapon `o.tier` (n from `BUNDLE`). */
function weaponRatio(s: GameState, o: PurchaseOption, base: number, survival: boolean): number {
  const tier = o.tier!;
  const level = planLevel(s);
  const from = s.weaponLevels[tier] ?? 0;
  let cost = from === 0 ? WEAPONS[tier].price : 0;
  let lv = from === 0 ? 1 : from;
  let best = -Infinity;
  for (let n = 1; n <= BUNDLE[BUNDLE.length - 1]; n++) {
    // Level `lv` → `lv + 1`, except the first step of a new weapon (the price itself).
    if (!(from === 0 && n === 1)) {
      cost += upgradeCost(tier, lv);
      lv++;
    }
    if (!(cost < Number.MAX_SAFE_INTEGER)) break;
    if (!BUNDLE.includes(n)) continue;
    const levels = [...s.weaponLevels];
    levels[tier] = lv;
    const gain = bestWeaponScore({ ...s, weaponLevels: levels }, level, survival) - base;
    best = Math.max(best, gain / cost);
  }
  return best;
}

/** The greedy choice now, or null when nothing helps. */
export function greedyPlan(s: GameState, survival: boolean): Plan | null {
  const level = planLevel(s);
  const base = bestWeaponScore(s, level, survival);
  let plan: Plan | null = null;
  for (const o of purchaseOptions(s)) {
    if (!(o.cost > 0)) continue;
    const ratio =
      o.tier !== undefined
        ? weaponRatio(s, o, base, survival)
        : (bestWeaponScore(preview(s, o), level, survival) - base) / o.cost;
    if (ratio > 1e-12 && (!plan || ratio > plan.ratio)) plan = { option: o, ratio };
  }
  return plan;
}

/** The cheapest thing in the shop (shop order breaks ties), or null when there is nothing. */
export function cheapestPlan(s: GameState): Plan | null {
  let plan: Plan | null = null;
  for (const o of purchaseOptions(s)) {
    if (!plan || o.cost < plan.option.cost) plan = { option: o, ratio: 0 };
  }
  return plan;
}
