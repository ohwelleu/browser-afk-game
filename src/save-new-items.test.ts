import { describe, expect, it } from 'vitest';
import { newGear, type Item } from './game/items';
import { createState, newProgress } from './game/state';
import {
  decodeSave,
  encodeSave,
  loadSave,
  migrateSave,
  SAVE_VERSION,
  toSaveData,
  validateSaveData,
  writeSave,
} from './save';
import { loadGear } from './save-items';

const audio = { muted: false, track: 'synthwave', musicVolume: 0.5, sfxVolume: 0.5 };
const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
};
const mk = (id: number): Item => ({
  id,
  slot: 'ring',
  tier: 'C',
  world: 1,
  stage: 1,
  stats: { damage: 1 },
});

describe('unseen items in the save', () => {
  it('is save version 13', () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(13);
  });

  it('migration 12 → 13 adds an empty list to the items and keeps the rest', () => {
    const items = { ring: null, pendant: null, bag: [mk(1)], rng: 5, nextId: 2 };
    const v13 = migrateSave({ version: 12, coins: 4, items });
    expect(v13.version).toBe(SAVE_VERSION);
    expect(v13.coins).toBe(4);
    expect(v13.items).toEqual({ ...items, unseen: [] });
    // No items at all (very old saves): left for loadGear to repair.
    expect(migrateSave({ version: 12 }).items).toBeUndefined();
  });

  it('an old save loads with nothing marked new', () => {
    const base = toSaveData(
      createState({ ...newProgress(), items: { ...newGear(3), bag: [mk(1), mk(2)], nextId: 3 } }),
      audio,
      '0.5.0',
    );
    const { unseen: _u, ...oldItems } = base.items;
    const r = validateSaveData({ ...base, version: 12, items: oldItems });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.progress.items.bag).toHaveLength(2);
      expect(r.progress.items.unseen).toEqual([]);
    }
    // Plain-JSON v1 saves too.
    const store = memory();
    store.setItem('k', JSON.stringify({ items: { ...oldItems } }));
    expect(loadSave(store, 'k').saved!.progress.items.unseen).toEqual([]);
  });

  it('round-trips through a save string and storage', () => {
    const items = { ...newGear(3), bag: [mk(1), mk(2), mk(3)], unseen: [1, 3], nextId: 4 };
    const data = toSaveData(createState({ ...newProgress(), items }), audio, '0.5.0');
    const decoded = decodeSave(encodeSave(data));
    expect(decoded.ok && decoded.progress.items.unseen).toEqual([1, 3]);
    const store = memory();
    writeSave(store, 'k', data);
    expect(loadSave(store, 'k').saved!.progress.items.unseen).toEqual([1, 3]);
  });

  it('a lenient load drops ids that are not in the bag, repeats and junk', () => {
    const g = loadGear({
      bag: [mk(1), mk(2)],
      unseen: [2, 2, 5, 'x', -1, 1.5, 1],
      rng: 1,
      nextId: 3,
    });
    expect(g.unseen).toEqual([2, 1]);
  });

  it('the strict check rejects a bad list', () => {
    const base = toSaveData(
      createState({ ...newProgress(), items: { ...newGear(3), bag: [mk(1)], nextId: 2 } }),
      audio,
      '0.5.0',
    );
    for (const unseen of [[7], [1, 1], 'no', [0.5]]) {
      const r = validateSaveData({ ...base, items: { ...base.items, unseen } });
      expect(r.ok).toBe(false);
    }
    expect(validateSaveData({ ...base, items: { ...base.items, unseen: [1] } }).ok).toBe(true);
  });
});
