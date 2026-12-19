import { describe, expect, it } from 'vitest';
import {
  ASCEND_COST,
  ASCEND_GATE_LEVEL,
  WEAPONS,
  type ItemSlot,
  type ItemTier,
} from '../../game/balance';
import type { Item } from '../../game/items';
import { createState, newProgress, update, type GameState, type Progress } from '../../game/state';
import { TICK_RATE } from '../../loop';
import { purchaseOptions } from '../options';
import { effectiveDps, score, stageOf, winRatio } from '../power';
import type { BotCtx } from '../types';
import { BOT_SPECS, makeBot } from './index';
import { bestWeaponScore, cheapestPlan, greedyPlan, planLevel, preview } from './buy';
import { equipBestWeapon, equipItems, type EquipPolicy } from './equip';
import { closeWait, logPurchase, noteWait } from './log';
import {
  advance,
  ascendIfReady,
  newAdvanceMemory,
  newAscendMemory,
  takePick,
  wantsAscend,
} from './progress';

const ctxAt = (tick = 0): BotCtx => ({
  tick,
  rng: { state: 1 },
  purchases: [],
  waits: [],
  actions: [],
});

const state = (over: Partial<Progress> = {}): GameState =>
  createState({ ...newProgress(3), ...over });

let nextId = 100;
const item = (slot: ItemSlot, tier: ItemTier, stats: Item['stats']): Item => ({
  id: nextId++,
  slot,
  tier,
  world: 2,
  stage: 1,
  stats,
});

describe('greedy buy', () => {
  it('picks the best gain per coin: a cheap stick level beats everything early on', () => {
    const s = state({ coins: 1000 });
    const plan = greedyPlan(s, true)!;
    expect(plan.option.key).toBe('weapon:0');
    // Brute force: no other single option has a better gain per coin.
    const level = planLevel(s);
    const base = bestWeaponScore(s, level, true);
    for (const o of purchaseOptions(s)) {
      if (o.tier !== undefined) continue;
      const ratio = (bestWeaponScore(preview(s, o), level, true) - base) / o.cost;
      expect(ratio).toBeLessThanOrEqual(plan.ratio);
    }
  });

  it('waits for a new weapon when its bundle is worth more than more stick levels', () => {
    // Stick at 40 (expensive levels), wooden sword shown: buying it plus a few levels wins.
    const s = state({
      coins: 0,
      weaponLevels: [40, 0, 0, 0, 0],
      revealedWeapons: [true, true, false, false, false],
    });
    expect(greedyPlan(s, true)!.option.key).toBe('buyWeapon:1');
  });

  it('only values HP and defence with `survival`', () => {
    // World 4 with a decent weapon but 100 HP: the next stage would kill the hero.
    const s = state({ world: 4, stage: 1, best: 19, weaponLevels: [1, 1, 12, 0, 0], equipped: 2 });
    expect(winRatio(s, planLevel(s))).toBeLessThan(3);
    const hp = purchaseOptions(s).find((o) => o.key === 'hp')!;
    expect(score(preview(s, hp), planLevel(s), true)).toBeGreaterThan(score(s, planLevel(s), true));
    expect(score(preview(s, hp), planLevel(s), false)).toBe(score(s, planLevel(s), false));
    expect(['hp', 'defence']).not.toContain(greedyPlan(s, false)?.option.key);
  });

  it('never chooses something that adds nothing (mana with no skills)', () => {
    const s = state({ coins: 1e9 });
    expect(greedyPlan(s, true)!.option.key).not.toBe('mana');
  });
});

describe('cheap-first buy', () => {
  it('picks the cheapest thing in the shop', () => {
    const s = state({ best: 8, weaponLevels: [30, 1, 0, 0, 0], companions: { crow: 1, wolf: 0 } });
    const plan = cheapestPlan(s)!;
    const min = Math.min(...purchaseOptions(s).map((o) => o.cost));
    expect(plan.option.cost).toBe(min);
  });
});

describe('event log', () => {
  it('merges levels bought in one look and closes the open wait', () => {
    const ctx = ctxAt(600);
    const s = state({ coins: 100 });
    noteWait(ctx, s, 'Stick', 5);
    noteWait(ctx, s, 'Stick', 5); // already open: no second wait
    expect(ctx.waits).toHaveLength(1);
    const o = purchaseOptions(s).find((x) => x.key === 'weapon:0')!;
    const a = o.apply(s);
    logPurchase(ctx, s, a, o);
    const o2 = purchaseOptions(a).find((x) => x.key === 'weapon:0')!;
    const b = o2.apply(a);
    logPurchase(ctx, a, b, o2);
    expect(ctx.purchases).toEqual([
      expect.objectContaining({
        tick: 600,
        t: 10,
        kind: 'weaponUpgrade',
        target: 'Stick',
        levelFrom: 1,
        levelTo: 3,
        cost: s.coins - b.coins,
        coinsBefore: 100,
        coinsAfter: b.coins,
        level: 1,
      }),
    ]);
    expect(ctx.waits[0]).toMatchObject({ tick: 600, endTick: 600, target: 'Stick', cost: 5 });
    closeWait(ctx); // nothing open: no change
    expect(ctx.waits).toHaveLength(1);
  });
});

describe('equip policies', () => {
  const ring = (tier: ItemTier, damage: number) => item('ring', tier, { damage });
  const withBag = (bag: Item[], worn: Partial<Record<ItemSlot, Item>> = {}) => {
    const p = newProgress(3);
    return state({ items: { ...p.items, ...worn, bag } });
  };
  const run = (s: GameState, policy: EquipPolicy, filled = new Set<ItemSlot>()) => {
    const ctx = ctxAt();
    return { s: equipItems(s, ctx, policy, true, filled), ctx };
  };

  it('never and game leave the bag alone (the game has no item auto-equip)', () => {
    const s = withBag([ring('S', 50)]);
    for (const p of ['never', 'game'] as const) {
      const r = run(s, p);
      expect(r.s).toBe(s);
      expect(r.ctx.actions).toEqual([]);
    }
  });

  it('power wears the item that adds the most damage, logs it and sells the rest', () => {
    const weak = ring('S', 1);
    const strong = ring('C', 40);
    const { s, ctx } = run(withBag([weak, strong]), 'power');
    expect(s.items.ring?.id).toBe(strong.id);
    expect(s.items.bag).toEqual([]);
    const eq = ctx.actions.filter((a) => a.kind === 'equip');
    const last = eq[eq.length - 1];
    expect(last).toMatchObject({ item: { id: strong.id, tier: 'C', slot: 'ring' } });
    expect(last.dpsAfter!).toBeGreaterThan(last.dpsBefore!);
    expect(ctx.actions.filter((a) => a.kind === 'sell')).toHaveLength(1);
  });

  it('tier: a higher tier wins even when it hits softer; same tier keeps the worn one', () => {
    const worn = ring('B', 40);
    const higher = ring('A', 1);
    const same = ring('B', 99);
    const { s, ctx } = run(withBag([same, higher], { ring: worn }), 'tier');
    expect(s.items.ring?.id).toBe(higher.id);
    expect(ctx.actions.find((a) => a.kind === 'equip')).toMatchObject({
      item: { id: higher.id },
      replaced: { id: worn.id, tier: 'B' },
    });
  });

  it('first keeps the first item per slot for good', () => {
    const filled = new Set<ItemSlot>();
    const first = ring('C', 1);
    let { s } = run(withBag([first]), 'first', filled);
    expect(s.items.ring?.id).toBe(first.id);
    const better = ring('S', 500);
    s = { ...s, items: { ...s.items, bag: [better] } };
    expect(run(s, 'first', filled).s.items.ring?.id).toBe(first.id);
  });

  it('holds the strongest owned weapon', () => {
    const s = state({ weaponLevels: [1, 5, 0, 0, 0], equipped: 0 });
    const ctx = ctxAt();
    const next = equipBestWeapon(s, ctx, true);
    expect(next.equipped).toBe(1);
    expect(ctx.actions[0]).toMatchObject({ kind: 'equip', target: WEAPONS[1].name });
  });
});

describe('pick, advance and ascend', () => {
  it('best pick takes the option that scores higher; first takes option 1', () => {
    const s = state({
      pick: [
        { id: 'click', tier: 'C' },
        { id: 'speed', tier: 'A' },
      ],
    });
    const ctx = ctxAt();
    const best = takePick(s, ctx, 'best', true);
    expect(best.pick).toBeNull();
    expect(best.passives).toEqual([{ id: 'speed', tier: 'A', level: 1 }]);
    expect(ctx.actions[0]).toMatchObject({ kind: 'pick', target: 'speed A' });
    expect(takePick(s, ctxAt(), 'first', true).passives[0].id).toBe('click');
  });

  it('advance turns back on only above the margin, or after the retry time', () => {
    const policy = { margin: 1.5, retry: 300 };
    // A stick on 5.1 with auto-advance off: hopeless.
    const weak = state({ world: 5, stage: 1, best: 26, autoAdvance: false });
    expect(winRatio(weak, 26)).toBeLessThan(1.5);
    const mem = newAdvanceMemory();
    expect(advance(weak, ctxAt(0), policy, mem).autoAdvance).toBe(false);
    expect(advance(weak, ctxAt(299 * TICK_RATE), policy, mem).autoAdvance).toBe(false);
    const retried = ctxAt(300 * TICK_RATE);
    expect(advance(weak, retried, policy, mem).autoAdvance).toBe(true);
    expect(retried.actions[0]).toMatchObject({ kind: 'advance', target: 'on (retry)' });
    // Strong enough: on at once.
    const strong = state({
      world: 1,
      stage: 3,
      best: 4,
      autoAdvance: false,
      weaponLevels: [1, 20, 0, 0, 0],
      equipped: 1,
    });
    expect(winRatio(strong, 4)).toBeGreaterThan(1.5);
    expect(advance(strong, ctxAt(), policy, newAdvanceMemory()).autoAdvance).toBe(true);
    expect(advance(weak, ctxAt(), 'never', newAdvanceMemory()).autoAdvance).toBe(false);
  });

  it('asap wants to ascend from the gate on; stalled only after the stall time', () => {
    const { world, stage } = stageOf(ASCEND_GATE_LEVEL);
    const atGate = state({ world, stage, best: ASCEND_GATE_LEVEL });
    const below = state({ world: world - 1, stage: 6, best: ASCEND_GATE_LEVEL - 1 });
    expect(wantsAscend(below, ctxAt(), 'asap', newAscendMemory())).toBe(false);
    expect(wantsAscend(atGate, ctxAt(), 'asap', newAscendMemory())).toBe(true);
    const mem = newAscendMemory();
    expect(wantsAscend(atGate, ctxAt(0), { stalled: 60 }, mem)).toBe(false);
    expect(wantsAscend(atGate, ctxAt(59 * TICK_RATE), { stalled: 60 }, mem)).toBe(false);
    expect(wantsAscend(atGate, ctxAt(60 * TICK_RATE), { stalled: 60 }, mem)).toBe(true);
    expect(wantsAscend(atGate, ctxAt(), 'never', newAscendMemory())).toBe(false);
  });

  it('ascends exactly when the game allows it, and logs it', () => {
    const { world, stage } = stageOf(ASCEND_GATE_LEVEL);
    const poor = state({ world, stage, best: ASCEND_GATE_LEVEL, coins: ASCEND_COST - 1 });
    expect(ascendIfReady(poor, ctxAt())).toBe(poor);
    const rich = { ...poor, coins: ASCEND_COST };
    const ctx = ctxAt();
    const after = ascendIfReady(rich, ctx);
    expect(after.ascends).toBe(1);
    expect(after.best).toBe(1);
    expect(ctx.actions[0]).toMatchObject({ kind: 'ascend', target: '#1', coins: ASCEND_COST });
  });
});

describe('named bots', () => {
  it('every named bot plays 30 minutes without a disallowed action or negative coins', () => {
    for (const spec of Object.values(BOT_SPECS)) {
      const bot = makeBot(spec);
      let s = state();
      const ctx = ctxAt();
      for (let tick = 0; tick < 30 * 60 * TICK_RATE; tick += bot.stepTicks) {
        ctx.tick = tick;
        const before = s;
        s = bot.act(s, ctx);
        expect(s.coins).toBeGreaterThanOrEqual(0);
        // An action never runs the clock: same ticks, or 0 after an ascend (a new run).
        expect(s.ticks).toBe(s.ascends === before.ascends ? before.ticks : 0);
        s = update(s, bot.stepTicks / TICK_RATE);
      }
      for (const p of ctx.purchases) {
        expect(p.coinsAfter).toBe(p.coinsBefore - p.cost);
        expect(p.coinsAfter).toBeGreaterThanOrEqual(0);
        expect(p.levelTo).toBeGreaterThan(p.levelFrom);
      }
      if (spec.buy === 'none') expect(ctx.purchases).toEqual([]);
      else expect(ctx.purchases.length).toBeGreaterThan(10);
      expect(effectiveDps(s)).toBeGreaterThan(0);
    }
    // About 2 s alone; every bot weighs each drop for equipping, so leave room
    // for a loaded machine (the full suite runs files in parallel).
  }, 20_000);
});
