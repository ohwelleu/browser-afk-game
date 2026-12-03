/**
 * Bots: a bundle of small policies (docs/design/simulator.md → 3). A bot is
 * plain data (`BotSpec`); `makeBot` turns it into a `Bot` with its own memory,
 * so every run gets a fresh one.
 *
 * One look (`act`, every `stepTicks`): take a pending boss pick, ascend if it
 * wants to and can, equip and sell items, buy (or save up), hold the best
 * weapon, turn auto-advance back on.
 */
import type { ItemSlot } from '../../game/balance';
import type { GameState } from '../../game/state';
import { TICK_RATE } from '../../loop';
import type { Bot, BotCtx } from '../types';
import { cheapestPlan, greedyPlan, type BuyPolicy, type Plan } from './buy';
import { equipBestWeapon, equipItems, type EquipPolicy } from './equip';
import { logPurchase, noteWait } from './log';
import {
  advance,
  ascendIfReady,
  ascendPrice,
  newAdvanceMemory,
  newAscendMemory,
  takePick,
  wantsAscend,
  type AdvancePolicy,
  type AscendPolicy,
  type PickPolicy,
} from './progress';

export type BotSpec = {
  id: string;
  /** Plain-words summary for reports. */
  about: string;
  /** Seconds between looks. */
  every: number;
  buy: BuyPolicy;
  /** The greedy score also values HP and defence (up to a safe win ratio), not only damage. */
  survival: boolean;
  equip: EquipPolicy;
  pick: PickPolicy;
  advance: AdvancePolicy;
  ascend: AscendPolicy;
};

/** Most purchases one look may make (a backstop; prices grow, so it ends long before). */
const MAX_BUYS_PER_LOOK = 2_000;

const ADVANCE: AdvancePolicy = { margin: 1.5, retry: 300 };
/** "Progress stalls": no new best stage for 20 minutes of play. */
export const STALLED_AFTER = 20 * 60;

/** The reference player (design §9 Q1): buys things, never clicks. */
export const REFERENCE_BOT = 'idle-greedy';

const base: Omit<BotSpec, 'id' | 'about'> = {
  every: 1,
  buy: 'greedy',
  survival: true,
  equip: 'power',
  pick: 'best',
  advance: ADVANCE,
  ascend: { stalled: STALLED_AFTER },
};

/** The named bots, in report order. */
export const BOT_SPECS: Record<string, BotSpec> = {
  idle: {
    ...base,
    id: 'idle',
    about: 'Opens the page and walks away: picks the first boss pick, nothing else. Lower bound.',
    buy: 'none',
    equip: 'never',
    pick: 'first',
    advance: 'never',
    ascend: 'never',
  },
  'idle-greedy': {
    ...base,
    id: 'idle-greedy',
    about:
      'Reference player: buys the best value for coins (damage, and HP/defence when the next stage would kill it), equips the best items, never clicks, ascends when progress stalls for 20 min.',
  },
  'idle-greedy-asap': {
    ...base,
    id: 'idle-greedy-asap',
    about: 'The reference player, but ascends as soon as the gate stage is reached.',
    ascend: 'asap',
  },
  greedy: {
    ...base,
    id: 'greedy',
    about:
      'Damage per coin only (ignores HP and defence), equips the best items, ascends when stalled.',
    survival: false,
  },
  'cheap-first': {
    ...base,
    id: 'cheap-first',
    about:
      'Buys the cheapest thing in the shop every time, equips the best items, ascends when stalled.',
    buy: 'cheap-first',
  },
};

/** Builds a bot from a spec. Each call has its own memory: one bot per run. */
export function makeBot(spec: BotSpec): Bot {
  let plan: Plan | null = null;
  let planKey = '';
  const filled = new Set<ItemSlot>();
  const advanceMem = newAdvanceMemory();
  const ascendMem = newAscendMemory();

  /** Things that change the best choice without the bot buying anything. */
  const keyOf = (s: GameState) =>
    `${s.best}|${s.ascends}|${s.revealedWeapons.filter(Boolean).length}|${s.passives.length}|` +
    `${s.items.ring?.id}|${s.items.pendant?.id}|${s.items.earring?.id}|${s.items.belt?.id}|${s.equipped}`;

  const choose = (s: GameState): Plan | null =>
    spec.buy === 'greedy'
      ? greedyPlan(s, spec.survival)
      : spec.buy === 'cheap-first'
        ? cheapestPlan(s)
        : null;

  function buy(s: GameState, ctx: BotCtx): GameState {
    for (let i = 0; i < MAX_BUYS_PER_LOOK; i++) {
      const key = keyOf(s);
      if (key !== planKey || !plan) {
        plan = choose(s);
        planKey = key;
      }
      if (!plan) return s;
      if (s.coins < plan.option.cost) {
        noteWait(ctx, s, plan.option.target, plan.option.cost);
        return s;
      }
      const { option } = plan;
      const next = option.apply(s);
      // A purchase changes the state: choose again next round.
      plan = null;
      if (next === s) return s;
      logPurchase(ctx, s, next, option);
      s = next;
    }
    return s;
  }

  function act(s: GameState, ctx: BotCtx): GameState {
    s = takePick(s, ctx, spec.pick, spec.survival);
    if (wantsAscend(s, ctx, spec.ascend, ascendMem)) {
      const next = ascendIfReady(s, ctx);
      if (next !== s) {
        plan = null;
        return next;
      }
      // Saving for the ascend: nothing else is bought meanwhile.
      noteWait(ctx, s, 'ascend', ascendPrice());
      s = equipItems(s, ctx, spec.equip, spec.survival, filled);
      return advance(s, ctx, spec.advance, advanceMem);
    }
    s = equipItems(s, ctx, spec.equip, spec.survival, filled);
    if (spec.buy !== 'none') {
      s = buy(s, ctx);
      s = equipBestWeapon(s, ctx, spec.survival);
    }
    return advance(s, ctx, spec.advance, advanceMem);
  }

  return { id: spec.id, stepTicks: Math.max(1, Math.round(spec.every * TICK_RATE)), act };
}
