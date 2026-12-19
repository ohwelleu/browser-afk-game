import { describe, expect, it } from 'vitest';
import { newGear, type Item } from './game/items';
import { createState, newProgress } from './game/state';
import {
  backupKey,
  clearSave,
  decodeSave,
  encodeSave,
  fnv1a,
  loadSave,
  migrateSave,
  readSavePreview,
  SAVE_VERSION,
  toSaveData,
  validateSaveData,
  writeSave,
  type AudioSettings,
} from './save';

const storage = (value: string | null) => ({ getItem: () => value });

/** In-memory localStorage stand-in. */
function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const audio = { muted: true, track: 'synthwave', musicVolume: 0.2, sfxVolume: 0.9 };
const dataAt = (world: number, stage: number, coins = 0) =>
  toSaveData(createState({ ...newProgress(), world, stage, best: 99, coins }), audio, '0.2.0');

/** Changes the last checksum digit. */
const tamper = (s: string) => s.slice(0, -1) + (s.endsWith('0') ? '1' : '0');

describe('encodeSave / decodeSave', () => {
  it('round-trips', () => {
    const data = dataAt(3, 4, 500);
    const text = encodeSave(data);
    expect(text).toMatch(/^AFK1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
    const r = decodeSave(text);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data).toEqual(data);
      expect(r.progress).toMatchObject({ world: 3, stage: 4, coins: 500 });
      expect(r.audio).toEqual(audio);
    }
  });

  it('round-trips non-ASCII text', () => {
    const data = { ...dataAt(1, 1), gameVersion: 'ünï ✓' };
    const r = decodeSave(encodeSave(data));
    expect(r.ok && r.data.gameVersion).toBe('ünï ✓');
  });

  it('rejects a wrong checksum and an edited payload', () => {
    const text = encodeSave(dataAt(1, 2));
    expect(decodeSave(tamper(text)).ok).toBe(false);
    const [prefix, payload, sum] = text.split('.');
    const swapped = payload[10] === 'A' ? 'B' : 'A';
    const edited = `${prefix}.${payload.slice(0, 10)}${swapped}${payload.slice(11)}.${sum}`;
    expect(decodeSave(edited).ok).toBe(false);
  });

  it('rejects garbage without throwing', () => {
    const signed = (json: string) => {
      const payload = btoa(json).replace(/=+$/, '');
      return `AFK1.${payload}.${fnv1a(payload)}`;
    };
    const garbage = [
      '',
      'AFK1',
      'AFK1..',
      'AFK1.x',
      'AFK2.abc.00000000',
      'AFK1.a.b.c',
      `AFK1.!!!!.${fnv1a('!!!!')}`,
      `AFK1.A.${fnv1a('A')}`, // impossible base64 length
      signed('not json'),
      signed('[1,2]'),
      signed('null'),
      signed('{"world":1}'), // fails the schema
      '{"world":1}',
      '\u0000￿',
    ];
    for (const g of garbage) {
      const r = decodeSave(g);
      expect(r.ok, g).toBe(false);
      if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
    }
  });

  it('checks the track only when a track list is given', () => {
    const text = encodeSave({ ...dataAt(1, 1), audio: { ...audio, track: 'gone' } });
    expect(decodeSave(text).ok).toBe(true);
    expect(decodeSave(text, ['medieval']).ok).toBe(false);
  });
});

describe('writeSave / loadSave', () => {
  it('writes a save string and keeps the previous save as the backup', () => {
    const s = memory();
    expect(writeSave(s, 'k', dataAt(1, 2))).toBe(true);
    const first = s.getItem('k');
    expect(first).toMatch(/^AFK1\./);
    expect(s.getItem(backupKey('k'))).toBeNull();
    writeSave(s, 'k', dataAt(1, 3));
    expect(s.getItem(backupKey('k'))).toBe(first);
    expect(loadSave(s, 'k')).toMatchObject({ status: 'ok', saved: { progress: { stage: 3 } } });
  });

  it('round-trips progress and audio settings', () => {
    let st = createState({ ...newProgress(), world: 2, stage: 4, coins: 123 });
    st = {
      ...st,
      weaponLevels: [7, 2, 0, 0, 0],
      equipped: 1,
      autoAdvance: false,
      best: 12,
      maxDps: 42,
    };
    const s = memory();
    writeSave(s, 'k', toSaveData(st, audio, '0.2.0'));
    const { saved, status } = loadSave(s, 'k');
    expect(status).toBe('ok');
    expect(saved!.progress).toEqual({
      world: 2,
      stage: 4,
      best: 12,
      autoAdvance: false,
      coins: 123,
      weaponLevels: [7, 2, 0, 0, 0],
      revealedWeapons: [true, true, false, false, false],
      equipped: 1,
      kills: 0,
      deaths: 0,
      maxDps: 42,
      ascends: 0,
      bestStage: 10, // the stage reached at save time (the test raised `best` by hand)
      bestItem: null,
      items: st.items,
      companions: { crow: 0, wolf: 0 },
      character: { defenceLevel: 0, critLevel: 0, hpLevel: 0, manaLevel: 0 },
      mana: 100,
      passives: [],
      pick: null,
      worldReward: 0,
    });
    expect(saved!.audio).toEqual(audio);
  });

  it('no save: status none', () => {
    expect(loadSave(memory(), 'k')).toEqual({ saved: null, status: 'none' });
    expect(loadSave(undefined, 'k')).toEqual({ saved: null, status: 'none' });
  });

  it('a tampered checksum falls back to the backup', () => {
    const s = memory();
    writeSave(s, 'k', dataAt(1, 2));
    writeSave(s, 'k', dataAt(1, 3));
    s.setItem('k', tamper(s.getItem('k')!));
    const r = loadSave(s, 'k');
    expect(r.status).toBe('backup');
    expect(r.saved!.progress.stage).toBe(2);
    expect(readSavePreview(s, 'k')).toEqual({ stage: '1.2' });
  });

  it('a broken save never overwrites a good backup', () => {
    const s = memory();
    writeSave(s, 'k', dataAt(1, 2));
    writeSave(s, 'k', dataAt(1, 3));
    const bak = s.getItem(backupKey('k'));
    s.setItem('k', 'garbage');
    writeSave(s, 'k', dataAt(1, 4));
    expect(s.getItem(backupKey('k'))).toBe(bak);
  });

  it('both broken: new game, reported', () => {
    const s = memory({ k: 'AFK1.zzz.00000000', [backupKey('k')]: '{oops' });
    expect(loadSave(s, 'k')).toEqual({ saved: null, status: 'reset' });
    expect(readSavePreview(s, 'k')).toBeNull();
    expect(loadSave(memory({ k: 'garbage' }), 'k').status).toBe('reset');
  });

  it('a save string that fails the schema counts as broken', () => {
    const bad = encodeSave({ ...dataAt(1, 1), coins: -5 });
    expect(loadSave(memory({ k: bad }), 'k').status).toBe('reset');
  });

  it('write failures are reported, not thrown', () => {
    const full = {
      getItem: () => null,
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    expect(writeSave(full, 'k', dataAt(1, 1))).toBe(false);
    expect(writeSave(undefined, 'k', dataAt(1, 1))).toBe(false);
  });

  it('clearSave removes the save and the backup', () => {
    const s = memory();
    writeSave(s, 'k', dataAt(1, 2));
    writeSave(s, 'k', dataAt(1, 3));
    clearSave(s, 'k');
    expect(s.m.size).toBe(0);
  });
});

describe('v1 migration (plain JSON saves)', () => {
  const v1 = JSON.stringify({
    version: 1,
    gameVersion: '0.1.0',
    world: 2,
    stage: 5,
    best: 15,
    autoAdvance: true,
    coins: 4200,
    weaponLevels: [3, 1, 0, 0, 0],
    equipped: 1,
    kills: 40,
    deaths: 2,
    audio: { muted: false, track: 'medieval', musicVolume: 0.5, sfxVolume: 0.6 },
  });

  it('loads a v1 save and rewrites it as a save string on the next save', () => {
    const s = memory({ k: v1 });
    const { saved, status } = loadSave(s, 'k');
    expect(status).toBe('ok');
    expect(saved!.progress).toMatchObject({ world: 2, stage: 5, coins: 4200, kills: 40 });
    expect(readSavePreview(s, 'k')).toEqual({ stage: '2.5' });

    const st = createState(saved!.progress);
    writeSave(s, 'k', toSaveData(st, saved!.audio as AudioSettings, '0.3.0'));
    expect(s.getItem('k')).toMatch(/^AFK1\./);
    expect(s.getItem(backupKey('k'))).toBe(v1); // the old save is kept as the backup
    const again = loadSave(s, 'k');
    expect(again.status).toBe('ok');
    // A v1 save has no maxDps; createState raises it to the current DPS.
    expect(again.saved!.progress).toEqual({
      ...saved!.progress,
      maxDps: st.maxDps,
      bestStage: st.bestStage,
    });
  });

  it('repairs bad v1 values instead of crashing', () => {
    const bad = JSON.stringify({
      world: -1,
      stage: 9,
      coins: 'lots',
      weaponLevels: [0, 1.5, null],
      equipped: 3,
      autoAdvance: 'yes',
      audio: { muted: 1, musicVolume: 2 },
    });
    const { saved } = loadSave(storage(bad), 'k');
    expect(saved!.progress).toEqual({
      ...newProgress(),
      weaponLevels: [1, 0, 0, 0, 0],
      items: { ...newGear(), rng: expect.any(Number) },
      companions: { crow: 0, wolf: 0 },
    });
    expect(saved!.audio).toEqual({});
  });
});

describe('readSavePreview', () => {
  it('returns null without a usable save', () => {
    expect(readSavePreview(storage(null), 'k')).toBeNull();
    expect(readSavePreview(undefined, 'k')).toBeNull();
    expect(readSavePreview(storage('{oops'), 'k')).toBeNull();
  });

  it('reads world.stage from both formats', () => {
    expect(readSavePreview(storage(JSON.stringify({ world: 2, stage: 3 })), 'k')).toEqual({
      stage: '2.3',
    });
    expect(readSavePreview(storage(encodeSave(dataAt(4, 6))), 'k')).toEqual({ stage: '4.6' });
  });

  it('survives storage that throws', () => {
    const blocked = {
      getItem(): string | null {
        throw new Error('SecurityError');
      },
    };
    expect(readSavePreview(blocked, 'k')).toBeNull();
  });
});

describe('items in the save (v2)', () => {
  const load = (raw: string) => loadSave(memory({ k: raw }), 'k').saved!;

  it('round-trips gear', () => {
    const ring: Item = {
      id: 3,
      slot: 'ring',
      tier: 'B',
      world: 2,
      stage: 1,
      stats: { damage: 4, speed: 0.025 },
    };
    const bagItem: Item = {
      id: 5,
      slot: 'pendant',
      tier: 'C',
      world: 1,
      stage: 6,
      stats: { defence: 1 },
    };
    const earring: Item = {
      id: 4,
      slot: 'earring',
      tier: 'A',
      world: 2,
      stage: 3,
      stats: { crit: 0.03, itemFind: 0.08, damage: 2 },
    };
    const belt: Item = {
      id: 2,
      slot: 'belt',
      tier: 'S',
      world: 3,
      stage: 2,
      stats: { defence: 5, damage: 9, speed: 0.04, crit: 0.04 },
    };
    const items = {
      ring,
      pendant: null,
      earring,
      belt,
      bag: [bagItem],
      unseen: [bagItem.id],
      rng: 42,
      nextId: 6,
    };
    const st = { ...createState(), items };
    const s = memory();
    writeSave(s, 'k', toSaveData(st, audio, '0.2.0'));
    expect(loadSave(s, 'k').saved!.progress.items).toEqual(items);
  });

  it('round-trips an S+ item (internal tier id SS)', () => {
    const ss: Item = {
      id: 1,
      slot: 'pendant',
      tier: 'SS',
      world: 4,
      stage: 3,
      stats: { damage: 40, defence: 6, speed: 0.08, crit: 0.08 },
    };
    const items = {
      ring: null,
      pendant: ss,
      earring: { ...ss, id: 3, slot: 'earring' as const },
      belt: { ...ss, id: 4, slot: 'belt' as const },
      bag: [{ ...ss, id: 2, slot: 'ring' as const }],
      unseen: [],
      rng: 9,
      nextId: 5,
    };
    const s = memory();
    writeSave(s, 'k', toSaveData({ ...createState(), items }, audio, '0.2.0'));
    expect(loadSave(s, 'k').saved!.progress.items).toEqual(items);
  });

  it('loads an older save that has ring and pendant but no earring or belt', () => {
    const item = { id: 1, slot: 'ring', tier: 'C', world: 1, stage: 1, stats: { damage: 1 } };
    const raw = JSON.stringify({
      items: { ring: item, pendant: null, bag: [], rng: 5, nextId: 2 },
    });
    const { items } = load(raw).progress;
    expect(items.ring?.id).toBe(1);
    expect(items.earring).toBeNull();
    expect(items.belt).toBeNull();
    expect(items.nextId).toBe(2);
  });

  it('keeps an earring and belt only in their own slot', () => {
    const e = { id: 1, slot: 'earring', tier: 'C', world: 1, stage: 1, stats: { crit: 0.02 } };
    const b = { id: 2, slot: 'belt', tier: 'C', world: 1, stage: 1, stats: { defence: 1 } };
    const raw = JSON.stringify({
      items: { ring: null, pendant: null, earring: b, belt: e, bag: [], rng: 5, nextId: 3 },
    });
    const { items } = load(raw).progress;
    expect(items.earring).toBeNull();
    expect(items.belt).toBeNull();
  });

  it('migrates a v1 save (no items) to empty gear and keeps the rest', () => {
    const v1 = JSON.stringify({ version: 1, world: 2, stage: 3, coins: 50, weaponLevels: [4, 1] });
    const { progress } = load(v1);
    expect([progress.world, progress.stage, progress.coins]).toEqual([2, 3, 50]);
    expect(progress.items).toEqual({ ...newGear(), rng: expect.any(Number) });
    expect(Number.isSafeInteger(progress.items.rng)).toBe(true);
  });

  it('drops broken or duplicate items and repairs nextId', () => {
    const good = { id: 2, slot: 'ring', tier: 'C', world: 1, stage: 1, stats: { damage: 1 } };
    const raw = JSON.stringify({
      items: {
        ring: { ...good, slot: 'pendant' }, // wrong slot
        pendant: { ...good, id: 9, slot: 'pendant' },
        bag: [good, good, { ...good, id: 4, tier: 'S' }, { ...good, id: 5, stats: { luck: 1 } }],
        rng: -3,
        nextId: 1,
      },
    });
    const { items } = load(raw).progress;
    expect(items.ring).toBeNull();
    expect(items.pendant?.id).toBe(9);
    expect(items.bag.map((i) => i.id)).toEqual([2]);
    expect(items.nextId).toBe(10);
    expect(items.rng).toBeGreaterThanOrEqual(0);
  });
});

describe('companions in the save (v8)', () => {
  const load = (raw: string) => loadSave(memory({ k: raw }), 'k').saved!;

  it('keeps both companion levels across a save round trip', () => {
    const companions = { crow: 4, wolf: 12 };
    const st = createState({ ...newProgress(), stage: 2, companions });
    const data = toSaveData(st, audio, '0.3.0');
    expect(data.version).toBe(SAVE_VERSION);
    expect(data.companions).toEqual(companions);
    expect('companion' in data).toBe(false);
    const s = memory();
    writeSave(s, 'k', data);
    expect(loadSave(s, 'k').saved!.progress.companions).toEqual(companions);
  });

  it('repairs broken companion levels in a plain JSON save', () => {
    const comp = (companions: unknown) =>
      load(JSON.stringify({ version: 8, companions })).progress.companions;
    expect(comp(undefined)).toEqual({ crow: 0, wolf: 0 });
    expect(comp('crow')).toEqual({ crow: 0, wolf: 0 });
    expect(comp({ crow: 3 })).toEqual({ crow: 3, wolf: 0 }); // the wolf is missing: not bought
    expect(comp({ crow: -2, wolf: 'x', dragon: 9 })).toEqual({ crow: 0, wolf: 0 });
    expect(comp({ crow: 1.5, wolf: 7 })).toEqual({ crow: 0, wolf: 7 });
  });
});

describe('save migration v7 → v8 (companion slot becomes companion levels)', () => {
  const v7 = (companion: unknown) => ({ version: 7, coins: 9, companion });

  it('the crow keeps its damage level; auto and speed upgrades are dropped; the wolf is not bought', () => {
    const crow = { id: 'crow', dmgLevel: 12, autoUnlocked: true, speedLevel: 9 };
    expect(migrateSave(v7(crow))).toEqual({
      version: SAVE_VERSION,
      coins: 9,
      companions: { crow: 12, wolf: 0 },
      ascends: 0,
      bestStage: 1,
      bestItem: null,
      mana: 100,
      passives: [],
      pick: null,
      worldReward: 0,
    });
  });

  it('no companion, or a broken one, becomes not bought', () => {
    for (const c of [null, undefined, 'crow', { id: 'dragon', dmgLevel: 3 }, { id: 'crow' }]) {
      expect(migrateSave(v7(c)).companions).toEqual({ crow: 0, wolf: 0 });
    }
    expect(migrateSave(v7({ id: 'crow', dmgLevel: 0 })).companions).toEqual({ crow: 0, wolf: 0 });
  });

  it('an old save string with the crow loads with the wolf missing, and saves as v8', () => {
    const old = {
      ...toSaveData(createState(), audio, '0.5.0'),
      version: 7,
      companion: { id: 'crow', dmgLevel: 6, autoUnlocked: false, speedLevel: 1 },
    } as Record<string, unknown>;
    delete old.companions;
    const r = decodeSave(encodeSave(old as never));
    expect(r.ok && r.progress.companions).toEqual({ crow: 6, wolf: 0 });
  });
});

describe('save migration', () => {
  it('v1/v2 saves (and saves without a version) start without companions', () => {
    const want = {
      version: SAVE_VERSION,
      coins: 5,
      companions: { crow: 0, wolf: 0 },
      character: { defenceLevel: 0, critLevel: 0, hpLevel: 0, manaLevel: 0 },
      revealedWeapons: [true, false, false, false, false],
      passives: [],
      pick: null,
      worldReward: 0,
      ascends: 0,
      bestStage: 1,
      bestItem: null,
      mana: 100,
    };
    expect(migrateSave({ version: 1, coins: 5 })).toEqual(want);
    expect(migrateSave({ version: 2, coins: 5 })).toEqual(want);
    expect(migrateSave({ coins: 5 })).toEqual(want);
  });

  it('does not touch current or newer saves, nor its input', () => {
    const current = { version: SAVE_VERSION, companions: { crow: 2, wolf: 0 } };
    expect(migrateSave(current)).toEqual(current);
    const v1 = { version: 1 };
    migrateSave(v1);
    expect(v1).toEqual({ version: 1 });
    expect(migrateSave({ version: 99 })).toEqual({ version: 99 });
  });

  it('loads a real plain-JSON v1 save from 0.2.0 (the live site today)', () => {
    const v1 = {
      version: 1,
      gameVersion: '0.2.0',
      world: 1,
      stage: 3,
      best: 3,
      autoAdvance: true,
      coins: 40,
      weaponLevels: [3, 0, 0, 0, 0],
      equipped: 0,
      kills: 12,
      deaths: 0,
      audio: { muted: false, track: 'medieval', musicVolume: 0.5, sfxVolume: 0.6 },
    };
    const { saved, status } = loadSave(memory({ k: JSON.stringify(v1) }), 'k');
    expect(status).toBe('ok');
    expect(saved!.progress).toEqual({
      ...newProgress(),
      stage: 3,
      best: 3,
      bestStage: 3,
      coins: 40,
      weaponLevels: [3, 0, 0, 0, 0],
      kills: 12,
      items: { ...newGear(), rng: expect.any(Number) },
      companions: { crow: 0, wolf: 0 },
    });
  });
});

describe('character upgrades in the save (v4)', () => {
  it('keeps the defence level across a save round trip', () => {
    const st = createState({
      ...newProgress(),
      character: { defenceLevel: 7, critLevel: 3, hpLevel: 4, manaLevel: 0 },
    });
    const data = toSaveData(st, audio, '0.4.0');
    expect(data.version).toBe(SAVE_VERSION);
    expect(data.character).toEqual({ defenceLevel: 7, critLevel: 3, hpLevel: 4, manaLevel: 0 });
    const s = memory();
    writeSave(s, 'k', data);
    expect(loadSave(s, 'k').saved!.progress.character).toEqual({
      defenceLevel: 7,
      critLevel: 3,
      hpLevel: 4,
      manaLevel: 0,
    });
  });

  it('v3 → v4 adds character with defence level 0', () => {
    const v3 = { version: 3, coins: 5, companion: null };
    expect(migrateSave(v3)).toMatchObject({
      coins: 5,
      version: SAVE_VERSION,
      character: { defenceLevel: 0, critLevel: 0, hpLevel: 0, manaLevel: 0 },
    });
  });

  it('repairs a missing or broken character in a plain JSON save', () => {
    const char = (character: unknown) =>
      loadSave(memory({ k: JSON.stringify({ version: 3, character }) }), 'k').saved!.progress
        .character;
    expect(char(undefined)).toEqual({ defenceLevel: 0, critLevel: 0, hpLevel: 0, manaLevel: 0 });
    expect(char({ defenceLevel: -2 })).toEqual({
      defenceLevel: 0,
      critLevel: 0,
      hpLevel: 0,
      manaLevel: 0,
    });
    expect(char({ defenceLevel: 3 })).toEqual({
      defenceLevel: 3,
      critLevel: 0,
      hpLevel: 0,
      manaLevel: 0,
    });
    expect(char({ defenceLevel: 3, critLevel: 5, hpLevel: 2, manaLevel: 0 })).toEqual({
      defenceLevel: 3,
      critLevel: 5,
      hpLevel: 2,
      manaLevel: 0,
    });
    expect(char({ critLevel: 1.5 })).toEqual({
      defenceLevel: 0,
      critLevel: 0,
      hpLevel: 0,
      manaLevel: 0,
    });
    expect(char({ hpLevel: 1.5, manaLevel: 0 })).toEqual({
      defenceLevel: 0,
      critLevel: 0,
      hpLevel: 0,
      manaLevel: 0,
    });
  });
});

describe('revealed weapons in the save (v5)', () => {
  const v4 = (coins: number, weaponLevels = [3, 1, 0, 0, 0]) => ({
    version: 4,
    coins,
    weaponLevels,
    companion: null,
    character: { defenceLevel: 0 },
  });

  it('v4 → v5 reveals owned weapons plus what the coins reach 90% of', () => {
    const { companion: _, ...rest } = v4(0);
    expect(migrateSave(v4(0))).toEqual({
      ...rest,
      companions: { crow: 0, wolf: 0 },
      character: { defenceLevel: 0, critLevel: 0, hpLevel: 0, manaLevel: 0 },
      version: SAVE_VERSION,
      revealedWeapons: [true, true, false, false, false],
      passives: [],
      pick: null,
      worldReward: 0,
      ascends: 0,
      bestStage: 1,
      bestItem: null,
      mana: 100,
    });
    // 2,700 is 90% of the stone sword (3,000); not yet the iron sword.
    expect(migrateSave(v4(2_700)).revealedWeapons).toEqual([true, true, true, false, false]);
    // A long AFK: several at once.
    expect(migrateSave(v4(2_430_000)).revealedWeapons).toEqual([true, true, true, true, true]);
    // Owned is always revealed, even when broke.
    expect(migrateSave(v4(0, [1, 1, 1, 1, 0])).revealedWeapons).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it('a v4 save string loads with the migrated list', () => {
    const st = createState({ ...newProgress(), coins: 2_800 });
    const { revealedWeapons: _, ...old } = toSaveData(st, audio, '0.4.0');
    const r = decodeSave(encodeSave({ ...old, version: 4 } as never));
    expect(r.ok && r.progress.revealedWeapons).toEqual([true, true, true, false, false]);
  });

  it('keeps revealed weapons across a save round trip, even after spending', () => {
    const st = createState({ ...newProgress(), coins: 2_800 });
    expect(st.revealedWeapons).toEqual([true, true, true, false, false]);
    const s = memory();
    writeSave(s, 'k', toSaveData({ ...st, coins: 0 }, audio, '0.5.0'));
    const loaded = loadSave(s, 'k').saved!.progress;
    expect(loaded.coins).toBe(0);
    expect(loaded.revealedWeapons).toEqual([true, true, true, false, false]);
    expect(createState(loaded).revealedWeapons).toEqual([true, true, true, false, false]);
  });

  it('repairs a missing or broken list in a plain JSON save', () => {
    const rev = (revealedWeapons: unknown) =>
      loadSave(
        memory({
          k: JSON.stringify({
            version: 5,
            coins: 95,
            weaponLevels: [1, 0, 0, 0, 0],
            revealedWeapons,
          }),
        }),
        'k',
      ).saved!.progress.revealedWeapons;
    expect(rev(undefined)).toEqual([true, true, false, false, false]);
    expect(rev('x')).toEqual([true, true, false, false, false]);
    expect(rev([false, false, false, true])).toEqual([true, true, false, true, false]);
  });
});

describe('max HP upgrade in the save (v7)', () => {
  it('v6 → v7 adds hpLevel 0 and keeps the other levels', () => {
    const v6 = { version: 6, coins: 9, character: { defenceLevel: 3, critLevel: 2 } };
    expect(migrateSave(v6)).toEqual({
      ...v6,
      version: SAVE_VERSION,
      companions: { crow: 0, wolf: 0 },
      character: { defenceLevel: 3, critLevel: 2, hpLevel: 0, manaLevel: 0 },
      passives: [],
      pick: null,
      worldReward: 0,
      ascends: 0,
      bestStage: 1,
      bestItem: null,
      mana: 100,
    });
  });
});

describe('ascend records in the save (v9)', () => {
  const item: Item = {
    id: 4,
    slot: 'ring',
    tier: 'B',
    world: 2,
    stage: 3,
    stats: { damage: 9, crit: 0.03 },
  };

  it('v8 → v9 adds ascends 0, bestStage from best and no best item', () => {
    const v8 = { version: 8, best: 15, coins: 9 };
    expect(migrateSave(v8)).toEqual({
      ...v8,
      version: SAVE_VERSION,
      ascends: 0,
      bestStage: 15,
      bestItem: null,
      mana: 100,
      passives: [],
      pick: null,
      worldReward: 0,
    });
  });

  it('old saves load with safe defaults, and the best item comes from the items owned', () => {
    const old = JSON.parse(JSON.stringify(toSaveData(createState(), audio, '0.5.0')));
    old.version = 7;
    old.items.bag = [item];
    old.items.nextId = item.id + 1;
    delete old.ascends;
    delete old.bestStage;
    delete old.bestItem;
    const r = validateSaveData(old);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.progress).toMatchObject({ ascends: 0, bestStage: 1, bestItem: null });
    expect(createState(r.progress).bestItem).toEqual(item);
  });

  it('round-trips ascends, bestStage and bestItem', () => {
    const st = { ...createState(), ascends: 3, bestStage: 40, bestItem: item };
    const s = memory();
    writeSave(s, 'k', toSaveData(st, audio, '0.6.0'));
    const { saved, status } = loadSave(s, 'k');
    expect(status).toBe('ok');
    expect(saved!.progress).toMatchObject({ ascends: 3, bestStage: 40, bestItem: item });
  });

  it('rejects a bad ascends count or best item, and repairs them in a v1 save', () => {
    const base = JSON.parse(JSON.stringify(toSaveData(createState(), audio, '0.6.0')));
    expect(validateSaveData({ ...base, ascends: -1 }).ok).toBe(false);
    expect(validateSaveData({ ...base, bestStage: 0 }).ok).toBe(false);
    expect(validateSaveData({ ...base, bestItem: { tier: 'Z' } }).ok).toBe(false);
    const v1 = JSON.stringify({ coins: 5, ascends: 'many', bestStage: 2.5, bestItem: 7 });
    expect(loadSave(memory({ k: v1 }), 'k').saved!.progress).toMatchObject({
      ascends: 0,
      bestStage: 1,
      bestItem: null,
      mana: 100,
    });
  });
});

describe('Animations setting in the save', () => {
  it('round-trips "reduced" through a save string and localStorage', () => {
    const data = toSaveData(createState(), audio, '0.6.0', { motion: 'reduced' });
    expect(data.settings).toEqual({ motion: 'reduced' });
    const r = decodeSave(encodeSave(data));
    expect(r.ok && r.settings).toEqual({ motion: 'reduced' });
    const s = memory();
    writeSave(s, 'k', data);
    expect(loadSave(s, 'k').saved!.settings).toEqual({ motion: 'reduced' });
  });

  it('defaults to "on" (animations play) when the save has no settings', () => {
    const data = toSaveData(createState(), audio, '0.6.0');
    expect(data.settings).toEqual({ motion: 'on' });
    const old = JSON.parse(JSON.stringify(data));
    delete old.settings;
    const r = validateSaveData(old);
    expect(r.ok && r.settings).toEqual({ motion: 'on' });
  });

  it('rejects an unknown value in a save string', () => {
    const bad = { ...toSaveData(createState(), audio, '0.6.0'), settings: { motion: 'fast' } };
    const r = validateSaveData(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain('settings.motion');
    expect(validateSaveData({ ...bad, settings: 'on' }).ok).toBe(false);
  });

  it('a v1 plain-JSON save keeps a valid setting and drops a bad one', () => {
    const v1 = (settings: unknown) =>
      loadSave(storage(JSON.stringify({ world: 1, stage: 2, settings })), 'k').saved!.settings;
    expect(v1({ motion: 'reduced' })).toEqual({ motion: 'reduced' });
    expect(v1({ motion: 'nope' })).toEqual({});
    expect(v1(undefined)).toEqual({});
  });
});

describe('mana in the save (v11)', () => {
  it('v10 → v11 adds manaLevel 0 and full mana, keeping the other levels', () => {
    const v10 = {
      version: 10,
      coins: 9,
      character: { defenceLevel: 3, critLevel: 2, hpLevel: 1, manaLevel: 0 },
    };
    expect(migrateSave(v10)).toMatchObject({
      version: SAVE_VERSION,
      character: { defenceLevel: 3, critLevel: 2, hpLevel: 1, manaLevel: 0 },
      mana: 100,
    });
  });

  it('round-trips mana and the max mana level', () => {
    const st = createState({
      ...newProgress(),
      character: { defenceLevel: 0, critLevel: 0, hpLevel: 0, manaLevel: 4 },
      mana: 61,
    });
    const s = memory();
    writeSave(s, 'k', toSaveData(st, audio, '0.6.0'));
    const { saved, status } = loadSave(s, 'k');
    expect(status).toBe('ok');
    expect(saved!.progress).toMatchObject({ mana: 61 });
    expect(saved!.progress.character.manaLevel).toBe(4);
    expect(createState(saved!.progress).mana).toBe(61);
  });

  it('an old save without mana loads with full mana at level 0', () => {
    const old = JSON.parse(JSON.stringify(toSaveData(createState(), audio, '0.5.0')));
    old.version = 9;
    delete old.mana;
    delete old.character.manaLevel;
    const r = validateSaveData(old);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.progress.character.manaLevel).toBe(0);
    expect(createState(r.progress).mana).toBe(100);
  });
});
