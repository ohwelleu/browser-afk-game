/**
 * The overnight batch's variants: the named bots, and the item scenarios
 * (the reference player with each equip policy, and with unlucky and lucky
 * drops). Every variant runs over the same seeds, so they compare run for run.
 */
import { BOT_SPECS, REFERENCE_BOT, type BotSpec } from './bots';
import { EQUIP_POLICIES, type EquipPolicy } from './bots/equip';
import { getTuning } from './tuning';

export type VariantGroup = 'bots' | 'items';

export type Variant = {
  /** Result id (`meta.bot`), e.g. `idle-greedy` or `items-tier`. */
  id: string;
  group: VariantGroup;
  /** Named bot it starts from, and the policies it changes. */
  bot: string;
  over?: Partial<Omit<BotSpec, 'id'>>;
  /** Tuning overrides (dotted keys of `TUNING`). */
  tuning?: Record<string, number>;
  /** One line for tables. */
  about: string;
};

/** The drop-chance keys a "luck" variant scales: every chance that something drops. */
export const DROP_KEYS = ['items.dropChance.mob', 'items.dropChance.boss', 'items.earlyDrop.mob'];

/** Luck variants: drop chances × this. */
export const LUCK = { unlucky: 0.5, lucky: 2 } as const;

/** Drop chances × `mult`, from the game's current numbers. */
export const dropTuning = (mult: number): Record<string, number> =>
  Object.fromEntries(DROP_KEYS.map((k) => [k, getTuning(k) * mult]));

const EQUIP_ABOUT: Record<EquipPolicy, string> = {
  never: 'never equips an item',
  game: "what the game does by itself (no item auto-equip on staging, so like 'never')",
  power: 'equips the item that adds the most power',
  tier: 'equips by tier only (a higher tier wins)',
  first: 'keeps the first item of each slot',
};

/** Every named bot as a variant. */
export const botVariants = (): Variant[] =>
  Object.values(BOT_SPECS).map((s) => ({ id: s.id, group: 'bots', bot: s.id, about: s.about }));

/**
 * Item scenarios: the reference player with each equip policy (normal drops),
 * then the `power` policy with unlucky and lucky drops. Seven variants, so
 * each keeps its own colour in the report (8 validated slots).
 */
export function itemVariants(): Variant[] {
  const out: Variant[] = EQUIP_POLICIES.map((equip) => ({
    id: `items-${equip}`,
    group: 'items',
    bot: REFERENCE_BOT,
    over: { equip },
    about: `Reference player, ${EQUIP_ABOUT[equip]}`,
  }));
  for (const equip of ['power'] as const) {
    for (const [luck, mult] of Object.entries(LUCK)) {
      out.push({
        id: `items-${equip}-${luck}`,
        group: 'items',
        bot: REFERENCE_BOT,
        over: { equip },
        tuning: dropTuning(mult),
        about: `Reference player, ${EQUIP_ABOUT[equip]}, ${luck} drops (drop chances × ${mult})`,
      });
    }
  }
  return out;
}
