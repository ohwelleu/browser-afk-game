/**
 * Purchase catalogue (docs/design/simulator.md → 2.2, Seam 3): everything the
 * shop shows right now, with its price and the game action that buys ONE
 * level of it. Bots only ever buy through `apply`, so the rules stay in
 * `src/game/`.
 *
 * Rule: a feature that adds something to buy adds its entry here in the same
 * PR, or the bots silently play without it (design §2.2).
 */
import {
  CHARACTER,
  COMPANION_IDS,
  COMPANIONS,
  WEAPONS,
  type CharacterUpgradeId,
} from '../game/balance';
import {
  buyCompanion,
  buyUpgrades,
  buyWeapon,
  companionStatus,
  nextWeapon,
  upgradeQuote,
  type GameState,
  type UpgradeTarget,
} from '../game/state';
import type { PurchaseKind } from './types';

export type PurchaseOption = {
  /** Unique per option: `weapon:2`, `buyWeapon:3`, `defence`, `companion:crow`, `buyCompanion:wolf`. */
  key: string;
  kind: PurchaseKind;
  /** Readable name for the log: `Iron sword`, `defence`, `crow`. */
  target: string;
  /** Price of the next level (or of the weapon or companion itself). */
  cost: number;
  /** Level now (0 = not owned yet). */
  level: number;
  /** Buys it with the game's own action. Same state back when not allowed. */
  apply: (s: GameState) => GameState;
  /** The weapon tier it buys or upgrades. */
  tier?: number;
};

const CHARACTER_IDS = Object.keys(CHARACTER) as CharacterUpgradeId[];

const levelOf = (s: GameState, id: CharacterUpgradeId): number =>
  ({
    defence: s.character.defenceLevel,
    crit: s.character.critLevel,
    hp: s.character.hpLevel,
    mana: s.character.manaLevel,
  })[id];

/** One level of an upgrade, or nothing when it is capped. */
function upgrade(
  s: GameState,
  t: UpgradeTarget,
  key: string,
  kind: PurchaseKind,
  target: string,
  level: number,
  tier?: number,
): PurchaseOption[] {
  const q = upgradeQuote(s, t, 1);
  if (q.levels < 1) return [];
  return [{ key, kind, target, cost: q.cost, level, apply: (n) => buyUpgrades(n, t, 1), tier }];
}

/**
 * What a player could buy now, coins permitting: upgrades of every owned
 * weapon (the shop shows them, equipped or not), the next weapon once the shop
 * shows it, the character upgrades, and companions (buy when offered, then
 * upgrade). Shop order.
 */
export function purchaseOptions(s: GameState): PurchaseOption[] {
  const out: PurchaseOption[] = [];
  s.weaponLevels.forEach((level, tier) => {
    if (level >= 1) {
      out.push(
        ...upgrade(
          s,
          { type: 'weapon', tier },
          `weapon:${tier}`,
          'weaponUpgrade',
          WEAPONS[tier].name,
          level,
          tier,
        ),
      );
    }
  });
  const next = nextWeapon(s);
  if (next !== null && s.revealedWeapons[next]) {
    out.push({
      key: `buyWeapon:${next}`,
      kind: 'weaponBuy',
      target: WEAPONS[next].name,
      cost: WEAPONS[next].price,
      level: 0,
      apply: buyWeapon,
      tier: next,
    });
  }
  for (const id of CHARACTER_IDS) {
    out.push(...upgrade(s, { type: id }, id, 'character', id, levelOf(s, id)));
  }
  for (const id of COMPANION_IDS) {
    const status = companionStatus(s, id);
    if (status === 'offer') {
      out.push({
        key: `buyCompanion:${id}`,
        kind: 'companion',
        target: id,
        cost: COMPANIONS[id].price,
        level: 0,
        apply: (n) => buyCompanion(n, id),
      });
    } else if (status === 'owned') {
      out.push(
        ...upgrade(
          s,
          { type: 'companion', id },
          `companion:${id}`,
          'companion',
          id,
          s.companions[id],
        ),
      );
    }
  }
  return out;
}
