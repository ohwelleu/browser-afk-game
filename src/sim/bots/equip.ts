/**
 * Equip and sell policies. Items move only through the game's own actions
 * (`equipItem`, `sellItem`); weapons through `equip`.
 *
 * Item policies (a bot parameter):
 * - `never`: never equips an item (the "drops don't exist" baseline).
 * - `game`: what the game does by itself. On staging the game never equips
 *   an item for the player (only a bought weapon is auto-equipped), so for
 *   items this is the same as `never`. Kept as its own name so it follows
 *   the game if auto-equip is ever added.
 * - `power`: the item that raises the bot's score most (`power.ts`).
 * - `tier`: a higher tier always wins; same tier keeps the worn item.
 * - `first`: the first item that drops for each slot, then never changes.
 *
 * `power` and `tier` sell what they wouldn't wear, so the bag has room for
 * new drops (a full bag makes the game sell every new drop at once).
 */
import { ITEM_SLOTS, ITEM_TIERS, WEAPONS, type ItemSlot } from '../../game/balance';
import { equipItem, sellItem, type Item } from '../../game/items';
import { equip, type GameState } from '../../game/state';
import { itemRef } from '../metrics';
import { effectiveDps, score } from '../power';
import type { BotCtx } from '../types';
import { planLevel } from './buy';
import { logAction } from './log';

export type EquipPolicy = 'never' | 'game' | 'power' | 'tier' | 'first';
export const EQUIP_POLICIES: readonly EquipPolicy[] = ['never', 'game', 'power', 'tier', 'first'];

const tierRank = (it: Item): number => ITEM_TIERS.indexOf(it.tier);

/** Equips bag item `it` and logs it (with the item it replaced and the DPS change). */
function wear(s: GameState, ctx: BotCtx, it: Item): GameState {
  const next = equipItem(s, it.id);
  if (next === s) return s;
  const old = s.items[it.slot];
  logAction(ctx, s, {
    kind: 'equip',
    target: `${it.slot} ${it.tier}`,
    item: itemRef(it),
    replaced: old ? itemRef(old) : null,
    dpsBefore: effectiveDps(s),
    dpsAfter: effectiveDps(next),
  });
  return next;
}

/** Sells bag item `it` and logs the coins. */
function sell(s: GameState, ctx: BotCtx, it: Item): GameState {
  const next = sellItem(s, it.id);
  if (next === s) return s;
  logAction(ctx, s, {
    kind: 'sell',
    target: `${it.slot} ${it.tier}`,
    coins: next.coins - s.coins,
    item: itemRef(it),
  });
  return next;
}

/** `power`: equips the best-scoring bag item, again and again, until nothing helps. */
function equipByPower(s: GameState, ctx: BotCtx, survival: boolean): GameState {
  const level = planLevel(s);
  for (let round = 0; round < ITEM_SLOTS.length * 2; round++) {
    const now = score(s, level, survival);
    let pick: Item | null = null;
    let best = now;
    for (const it of s.items.bag) {
      const v = score(equipItem(s, it.id), level, survival);
      // An empty slot takes any item: item find and the like don't show in the score.
      if (v > best + 1e-9 || (!s.items[it.slot] && !pick && v >= now - 1e-9)) {
        best = v;
        pick = it;
      }
    }
    if (!pick) break;
    s = wear(s, ctx, pick);
  }
  return s;
}

/** `tier`: per slot, the highest tier in the bag (oldest first) if it beats the worn one. */
function equipByTier(s: GameState, ctx: BotCtx): GameState {
  for (const slot of ITEM_SLOTS) {
    const worn = s.items[slot];
    let pick: Item | null = null;
    for (const it of s.items.bag) {
      if (it.slot === slot && (!pick || tierRank(it) > tierRank(pick))) pick = it;
    }
    if (pick && (!worn || tierRank(pick) > tierRank(worn))) s = wear(s, ctx, pick);
  }
  return s;
}

/** `first`: an empty slot that never had an item takes the oldest bag item for it. */
function equipFirst(s: GameState, ctx: BotCtx, filled: Set<ItemSlot>): GameState {
  for (const slot of ITEM_SLOTS) {
    if (filled.has(slot) || s.items[slot]) {
      filled.add(slot);
      continue;
    }
    const it = s.items.bag.find((x) => x.slot === slot);
    if (it) {
      s = wear(s, ctx, it);
      filled.add(slot);
    }
  }
  return s;
}

/** Sells what the policy wouldn't wear: `power` everything left in the bag, `tier` no better tier. */
function sellJunk(s: GameState, ctx: BotCtx, policy: EquipPolicy): GameState {
  for (const it of [...s.items.bag]) {
    const worn = s.items[it.slot];
    const junk =
      policy === 'power' || (policy === 'tier' && !!worn && tierRank(it) <= tierRank(worn));
    if (junk) s = sell(s, ctx, it);
  }
  return s;
}

/** Runs item policy `policy`. `filled` is the `first` policy's memory (slots already taken). */
export function equipItems(
  s: GameState,
  ctx: BotCtx,
  policy: EquipPolicy,
  survival: boolean,
  filled: Set<ItemSlot>,
): GameState {
  if (s.items.bag.length === 0) return s;
  switch (policy) {
    case 'never':
    case 'game':
      return s;
    case 'first':
      return equipFirst(s, ctx, filled);
    case 'tier':
      return sellJunk(equipByTier(s, ctx), ctx, policy);
    case 'power':
      return sellJunk(equipByPower(s, ctx, survival), ctx, policy);
  }
}

/** Holds the owned weapon that scores best (a player switches to a stronger weapon). */
export function equipBestWeapon(s: GameState, ctx: BotCtx, survival: boolean): GameState {
  const level = planLevel(s);
  let tier = s.equipped;
  let best = score(s, level, survival);
  s.weaponLevels.forEach((lv, t) => {
    if (lv < 1 || t === s.equipped) return;
    const v = score({ ...s, equipped: t }, level, survival);
    if (v > best + 1e-9) {
      best = v;
      tier = t;
    }
  });
  if (tier === s.equipped) return s;
  const next = equip(s, tier);
  logAction(ctx, s, {
    kind: 'equip',
    target: WEAPONS[tier].name,
    dpsBefore: effectiveDps(s),
    dpsAfter: effectiveDps(next),
  });
  return next;
}
