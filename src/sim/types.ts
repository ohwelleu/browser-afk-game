/**
 * Simulator types (docs/design/simulator.md). Pure data: everything here is
 * plain JSON, so a run result can be written to a file and read back as is.
 */
import type { ItemSlot, ItemTier } from '../game/balance';
import type { Rng } from '../game/rng';
import type { BotSpec } from './bots';
import type { GameState, Progress } from '../game/state';

/** What a bot sees besides the state: the clock, its own RNG and the event log it writes to. */
export type BotCtx = {
  /**
   * Play ticks since the run started. Not `state.ticks`: that one restarts at
   * 0 on every ascend.
   */
  tick: number;
  /** The bot's own seeded RNG (separate from the game's drop, crit and pick streams). */
  rng: Rng;
  /** Bots that buy something push it here (`bots/log.ts`); the runner copies it into the result. */
  purchases: Purchase[];
  /** Periods where the bot wanted something it couldn't afford yet (`bots/log.ts`). */
  waits: Wait[];
  /** Other choices: equip, sell, pick, auto-advance back on (`bots/log.ts`). */
  actions: BotAction[];
};

/** One small decision: calls pure game actions only, never edits state fields itself. */
export type Policy = (s: GameState, ctx: BotCtx) => GameState;

export type Bot = {
  id: string;
  /** How often the runner calls `act`, in ticks. The runner never runs more ticks in one go. */
  stepTicks: number;
  act: Policy;
};

/** What a purchase was, by shop row. Matches the report's spend kinds. */
export type PurchaseKind = 'weaponBuy' | 'weaponUpgrade' | 'character' | 'companion';

/**
 * A purchase or upgrade made by a bot (the idle bot makes none). Levels bought
 * of the same thing in one look are one entry (`levelFrom` → `levelTo`).
 */
export type Purchase = {
  tick: number;
  /** Play time in seconds. */
  t: number;
  kind: PurchaseKind;
  /** e.g. `Iron sword`, `defence`, `crow`. */
  target: string;
  /** Level before and after (a new weapon or companion: 0 → 1). */
  levelFrom: number;
  levelTo: number;
  cost: number;
  coinsBefore: number;
  coinsAfter: number;
  /** Stage level the hero was on, and the best reached so far. */
  level: number;
  best: number;
};

/**
 * A wait: from the first look where the bot's next choice was too expensive
 * until it bought something (or the run ended). Nothing else was bought in between.
 */
export type Wait = {
  tick: number;
  t: number;
  endTick: number;
  endT: number;
  /** What the bot was saving for, and its price. */
  target: string;
  cost: number;
  /** Coins when the wait began. */
  coins: number;
  level: number;
};

/** One ascend. The state's own `ticks` restart at 0 on an ascend; these times don't. */
export type AscendEvent = {
  /** 1 for the first ascend of the run. */
  n: number;
  tick: number;
  t: number;
  /** Play time since the previous ascend (or the start): the run segment's length. */
  segmentT: number;
  /** Best stage reached in the segment that ended here. */
  best: number;
  coins: number;
};

/** An item as the log shows it. */
export type ItemRef = { id: number; slot: ItemSlot; tier: ItemTier; world: number; stage: number };

/** A choice that isn't a purchase. */
export type BotAction = {
  tick: number;
  t: number;
  kind: 'equip' | 'sell' | 'pick' | 'advance' | 'ascend';
  /** e.g. `ring S`, `Iron sword`, `speed A`, `on`. */
  target: string;
  /** Coins received (sell), else 0. */
  coins: number;
  level: number;
  /** Equip and sell: the item, and (equip) the one it replaced. */
  item?: ItemRef;
  replaced?: ItemRef | null;
  /** Equip and pick: effective DPS before and after (`power.ts`), the power delta. */
  dpsBefore?: number;
  dpsAfter?: number;
};

/** An item drop, read from the game's own `item` events. */
export type DropEvent = {
  tick: number;
  t: number;
  item: ItemRef;
  /** > 0 when the bag was full and the game sold it at once. */
  soldFor: number;
  /** True for the world boss reward (the S tier item of world 3). */
  reward: boolean;
};

/** Everything one run needs, with all defaults already filled in. */
export type ResolvedRun = {
  bot: Bot;
  /** Seeds the game (drops, crits, picks) and the bot's RNG. */
  seed: number;
  /** Simulated play time, in ticks (60 per second). */
  durationTicks: number;
  /** Ticks between samples. Raised if needed so a run has at most `MAX_SAMPLES` samples. */
  sampleTicks: number;
  /** Starting point; left out = a new game from `seed`. */
  start?: Progress;
  /** Game version, copied into the result (the sim can't read package.json). */
  version?: string;
  /**
   * The run is finished after this many ascends (the owner's end of the game:
   * 5 resets). 0 or left out = no end, run the whole `durationTicks` (the time cap).
   */
  untilAscends?: number;
};

/** Item drops so far, per tier. */
export type TierCounts = Record<ItemTier, number>;

/** A snapshot of the run, every `sampleTicks`. */
export type Sample = {
  /** Play time in ticks and in seconds. */
  tick: number;
  t: number;
  world: number;
  stage: number;
  /** Current stage as a level (1.1 → 1). */
  level: number;
  /** Highest stage level reached this run. */
  best: number;
  autoAdvance: boolean;
  coins: number;
  /** Coins from kills and auto-sold drops since the start. */
  earned: number;
  /** Coins spent by the bot since the start. */
  spent: number;
  /** Coins earned per minute since the previous sample. */
  incomePerMin: number;
  kills: number;
  deaths: number;
  ascends: number;
  /** Hero hit, DPS (no crits or companions), max HP, defence and crit chance right now. */
  heroHit: number;
  heroDps: number;
  heroMaxHp: number;
  defence: number;
  crit: number;
  /** Effective damage per second: crits, extra strikes and companions included (`power.ts`). */
  dpsEff: number;
  /** Predicted seconds to kill the current mob and for it to kill the hero (`power.ts`). */
  ttk: number;
  ttd: number;
  /** Max HP and damage of the mob in the current duel. */
  mobHp: number;
  mobDamage: number;
  drops: TierCounts;
  bagSize: number;
};

/** First time `best` reached a stage level. Exact to the batch the bot ran. */
export type Milestone = { level: number; tick: number; t: number };

export type RunTotals = {
  ticks: number;
  t: number;
  best: number;
  kills: number;
  deaths: number;
  ascends: number;
  coins: number;
  earned: number;
  spent: number;
  drops: TierCounts;
  /** Drops that went straight to coins because the bag was full. */
  autoSold: number;
};

export type RunResult = {
  meta: {
    bot: string;
    seed: number;
    durationTicks: number;
    sampleTicks: number;
    stepTicks: number;
    start: 'new' | 'progress';
    version: string;
    /** Ascends that finish the run (0 = time cap only). */
    untilAscends: number;
    /** The bot's policies, when the run came from `simulate`. */
    spec?: BotSpec;
    /** Tuning overrides the run used (`{}` = the game's own numbers), when from `simulate`. */
    tuning?: Record<string, number>;
  };
  /**
   * Why the run stopped: `finished` (did its last ascend) or `cap` (time ran
   * out). `t` is the play time then: the time to finish when finished.
   */
  end: { reason: 'finished' | 'cap'; t: number };
  /** Every ascend (reset) in this run; `segmentT` is the play time since the previous one. */
  ascends: AscendEvent[];
  samples: Sample[];
  milestones: Milestone[];
  purchases: Purchase[];
  waits: Wait[];
  actions: BotAction[];
  drops: DropEvent[];
  /** Every change of `best`, exact to the batch: up a stage, or back to 1.1 on an ascend. */
  bestLog: { tick: number; t: number; best: number }[];
  totals: RunTotals;
};
