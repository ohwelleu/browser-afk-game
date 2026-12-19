import { describe, expect, it } from 'vitest';
import { WORLD_REWARD } from './balance';
import {
  equipItem,
  forceNextDrop,
  markSeen,
  newGear,
  newItemIndicator,
  onKill,
  sellItem,
  unequipItem,
  type Gear,
  type Item,
} from './items';
import { createState, newProgress, type GameState } from './state';
import { createSeenTracker } from '../ui/gear';

const item = (p: Partial<Item> = {}): Item => ({
  id: 1,
  slot: 'ring',
  tier: 'C',
  world: 1,
  stage: 1,
  stats: { damage: 1 },
  ...p,
});

const withGear = (g: Partial<Gear>): GameState =>
  createState({ ...newProgress(), items: { ...newGear(0), nextId: 99, ...g } });

describe('marking new items', () => {
  it('a normal drop is marked unseen', () => {
    forceNextDrop();
    const s = { ...createState({ ...newProgress(), items: newGear(5) }), events: [] };
    onKill(s, 1, 1);
    expect(s.items.bag).toHaveLength(1);
    expect(s.items.unseen).toEqual([s.items.bag[0].id]);
  });

  it('the world reward is marked unseen too', () => {
    const s = {
      ...createState({ ...newProgress(), world: WORLD_REWARD.world, stage: 6, items: newGear(5) }),
      events: [],
    };
    onKill(s, WORLD_REWARD.world, 6);
    const reward = s.items.bag.find((it) => it.tier === WORLD_REWARD.tier)!;
    expect(reward).toBeDefined();
    expect(s.items.unseen).toContain(reward.id);
  });

  it('a drop sold because the bag is full is not marked', () => {
    forceNextDrop();
    const s = { ...createState({ ...newProgress(), items: newGear(5) }), events: [] };
    s.items.bag = Array.from({ length: 20 }, (_, i) => item({ id: i + 1 }));
    s.items.nextId = 50;
    onKill(s, 1, 1);
    expect(s.items.unseen).toEqual([]);
  });
});

describe('clearing the mark', () => {
  const a = item({ id: 1 });
  const b = item({ id: 2, slot: 'belt' });
  const base = () => withGear({ bag: [a, b], unseen: [1, 2] });

  it('markSeen clears the listed items (and nothing changes when none has a mark)', () => {
    const s = markSeen(base(), [1]);
    expect(s.items.unseen).toEqual([2]);
    expect(s.events).toEqual([{ type: 'save' }]);
    expect(markSeen(s, [1])).toBe(s);
    expect(markSeen(s, [77])).toBe(s);
    expect(markSeen(s, [])).toBe(s);
    expect(markSeen(base(), [2, 1, 77]).items.unseen).toEqual([]);
  });

  it('equipping clears the mark; the item it replaces does not become new', () => {
    const worn = item({ id: 3 });
    const s = equipItem(withGear({ ring: worn, bag: [a, b], unseen: [1, 2] }), 1);
    expect(s.items.unseen).toEqual([2]);
    expect(s.items.bag.map((it) => it.id)).toEqual([3, 2]);
  });

  it('selling clears the mark', () => {
    expect(sellItem(base(), 2).items.unseen).toEqual([1]);
  });

  it('unequipping does not mark the item', () => {
    const s = unequipItem(withGear({ ring: a, bag: [] }), 'ring');
    expect(s.items.unseen).toEqual([]);
  });
});

describe('newItemIndicator (the badge)', () => {
  const g = (bag: Item[], unseen: number[], over: Partial<Gear> = {}): Gear => ({
    ...newGear(0),
    bag,
    unseen,
    ...over,
  });

  it('shows nothing without unseen items', () => {
    expect(newItemIndicator(g([item()], []))).toEqual({ count: 0, strong: false });
  });

  it('counts unseen items only', () => {
    const bag = [item({ id: 1 }), item({ id: 2 }), item({ id: 3 })];
    expect(newItemIndicator(g(bag, [1, 3])).count).toBe(2);
  });

  it('an item that is not better than what is worn is a plain dot', () => {
    const worn = item({ id: 9, tier: 'B' });
    const weaker = item({ id: 1, tier: 'C', stats: { damage: 99 } });
    expect(newItemIndicator(g([weaker], [1], { ring: worn }))).toEqual({
      count: 1,
      strong: false,
    });
  });

  it('is strong when the item beats the worn one (higher tier, or same tier with more stats)', () => {
    const worn = item({ id: 9, tier: 'B', stats: { damage: 5 } });
    const higher = item({ id: 1, tier: 'A' });
    const stronger = item({ id: 2, tier: 'B', stats: { damage: 6 } });
    expect(newItemIndicator(g([higher], [1], { ring: worn })).strong).toBe(true);
    expect(newItemIndicator(g([stronger], [2], { ring: worn })).strong).toBe(true);
  });

  it('is strong for an empty slot, and for S and S+ items whatever is worn', () => {
    expect(newItemIndicator(g([item({ id: 1 })], [1])).strong).toBe(true);
    const bestWorn = item({ id: 9, tier: 'SS', stats: { damage: 999 } });
    for (const tier of ['S', 'SS'] as const) {
      const it = item({ id: 1, tier, stats: { damage: 1 } });
      expect(newItemIndicator(g([it], [1], { ring: bestWorn })).strong).toBe(true);
    }
  });

  it('a seen strong item no longer counts', () => {
    const s = markSeen(withGear({ bag: [item({ id: 1, tier: 'S' })], unseen: [1] }), [1]);
    expect(newItemIndicator(s.items)).toEqual({ count: 0, strong: false });
  });
});

describe('seen when the inventory closes', () => {
  /** The game's flow: the menu shows the bag while open; closing marks what it showed. */
  const open = (s: GameState, t: ReturnType<typeof createSeenTracker>) =>
    t.show(s.items.bag.map((i) => i.id));

  it('marks stay while open; closing marks the shown items seen', () => {
    const t = createSeenTracker();
    let s = withGear({ bag: [item({ id: 1 }), item({ id: 2 })], unseen: [1, 2] });
    open(s, t);
    expect(newItemIndicator(s.items).count).toBe(2);
    s = markSeen(s, t.take());
    expect(newItemIndicator(s.items).count).toBe(0);
    expect(t.take()).toEqual([]);
  });

  it('an item that drops while open stays marked until that close', () => {
    const t = createSeenTracker();
    let s = withGear({ bag: [item({ id: 1 })], unseen: [1] });
    open(s, t);
    forceNextDrop();
    s = { ...s, events: [] };
    onKill(s, 1, 1);
    expect(s.items.unseen).toHaveLength(2); // still marked while the menu is open
    open(s, t); // the next refresh renders it
    s = markSeen(s, t.take());
    expect(s.items.unseen).toEqual([]);
  });

  it('items never shown (menu closed on another tab) stay new', () => {
    const t = createSeenTracker();
    let s = withGear({ bag: [item({ id: 1 })], unseen: [1] });
    s = markSeen(s, t.take()); // nothing was rendered
    expect(newItemIndicator(s.items).count).toBe(1);
  });

  it('an item dropped after the menu closed is new again', () => {
    const t = createSeenTracker();
    let s = withGear({ bag: [item({ id: 1 })], unseen: [1] });
    open(s, t);
    s = markSeen(s, t.take());
    forceNextDrop();
    s = { ...s, events: [] };
    onKill(s, 1, 1);
    expect(newItemIndicator(s.items).count).toBe(1);
  });
});
