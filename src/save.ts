import {
  COMPANION_IDS,
  HERO_MAX_MANA,
  STAGES_PER_WORLD,
  stageLevel,
  WEAPONS,
  worldRewardFor,
} from './game/balance';
import type { Item } from './game/items';
import {
  heroMaxMana,
  newProgress,
  perCompanion,
  type Character,
  type CompanionLevels,
  type GameState,
  type Progress,
} from './game/state';
import { revealedWeapons } from './game/reveal';
import { loadGear, loadItem, saveGear, validateGear, validateItem } from './save-items';
import {
  loadPassives,
  loadPick,
  savePassives,
  savePick,
  validatePassives,
  validatePick,
} from './save-passives';
import { isMotionSetting, MOTION_DEFAULT, MOTION_SETTINGS, type MotionSetting } from './motion';

export const DEFAULT_SAVE_KEY = 'afk-game';
/**
 * Version of the data inside the save (the `AFK1` prefix is the string
 * format, not this). History:
 * 1. first demo save
 * 2. + `items` (ring, pendant, bag, drop RNG); old saves load with empty gear
 * 3. + `companion` (the crow); old saves load with an empty slot
 * 4. + `character: { defenceLevel }` (coin upgrades); old saves start at 0
 * 5. + `revealedWeapons` (weapons shown in Shop → Weapons); old saves reveal
 *    owned weapons and any the current coins reach 90% of
 * 6. + `character.critLevel` (crit chance upgrade); old saves start at 0. Items
 *    may also have a `crit` stat (no migration: old items just lack it)
 * 7. + `character.hpLevel` (max HP upgrade); old saves start at 0
 * 8. `companion` (one slot, damage / auto / speed) becomes `companions`, a
 *    level per companion (0 = not bought): the crow keeps its damage level,
 *    its auto and speed upgrades are gone, the wolf starts at 0
 * 9. + `ascends`, `bestStage`, `bestItem` (ascend count and all-time records);
 *    old saves start at 0, their highest stage and null (the game then fills
 *    `bestItem` from the items owned)
 * 10. + `passives` (picked passive skills) and `pick` (the offer waiting for
 *    the player, or null); old saves start with none
 * 11. + `mana` (current mana) and `character.manaLevel` (max mana upgrade); old
 *    saves start with full mana at level 0
 * 12. + `worldReward` (highest world whose boss reward was given this run);
 *    old saves get the rewarded world when the run is already past it (no
 *    surprise item), else 0
 * 13. + `items.unseen` (ids of bag items the player has not looked at yet, the
 *    "new" mark); old saves start with none
 */
export const SAVE_VERSION = 13;
export const SAVE_PREFIX = 'AFK1';
export const backupKey = (key: string) => `${key}.bak`;

/**
 * `MIGRATIONS[v]` turns a version `v` save into version `v + 1`. Items need
 * no step here: `loadGear` repairs a missing `items` to empty gear.
 */
const MIGRATIONS: Record<number, (d: Record<string, unknown>) => void> = {
  2: (d) => {
    d.companion = null;
  },
  3: (d) => {
    d.character = { defenceLevel: 0 };
  },
  4: (d) => {
    const levels = Array.isArray(d.weaponLevels) ? d.weaponLevels : [];
    d.revealedWeapons = revealedWeapons(levels, isInt(d.coins, 0) ? d.coins : 0);
  },
  5: (d) => {
    const ch = d.character;
    d.character = ch && typeof ch === 'object' && !Array.isArray(ch) ? { ...ch, critLevel: 0 } : ch;
  },
  6: (d) => {
    const ch = d.character;
    d.character = ch && typeof ch === 'object' && !Array.isArray(ch) ? { ...ch, hpLevel: 0 } : ch;
  },
  7: (d) => {
    const c = d.companion as Record<string, unknown> | null | undefined;
    const crow = !!c && typeof c === 'object' && c.id === 'crow' && isInt(c.dmgLevel, 1);
    d.companions = { crow: crow ? c.dmgLevel : 0, wolf: 0 };
    delete d.companion;
  },
  8: (d) => {
    d.ascends = 0;
    d.bestStage = isInt(d.best, 1) ? d.best : 1;
    d.bestItem = null;
  },
  9: (d) => {
    d.passives = [];
    d.pick = null;
  },
  10: (d) => {
    const ch = d.character;
    d.character = ch && typeof ch === 'object' && !Array.isArray(ch) ? { ...ch, manaLevel: 0 } : ch;
    d.mana = HERO_MAX_MANA;
  },
  11: (d) => {
    d.worldReward = worldRewardFor(isInt(d.best, 1) ? d.best : 1);
  },
  12: (d) => {
    const it = d.items;
    if (it && typeof it === 'object' && !Array.isArray(it)) d.items = { ...it, unseen: [] };
  },
};

/**
 * Brings an older save up to `SAVE_VERSION` (a save without `version` is v1).
 * Returns a new object; saves from a newer game are left as they are.
 */
export function migrateSave(data: Record<string, unknown>): Record<string, unknown> {
  const d = { ...data };
  let v = isInt(d.version, 1) ? d.version : 1;
  for (; v < SAVE_VERSION; v++) MIGRATIONS[v]?.(d);
  d.version = Math.max(v, isInt(d.version, 1) ? d.version : 1);
  return d;
}

export type AudioSettings = {
  muted: boolean;
  track: string;
  musicVolume: number;
  sfxVolume: number;
};

/** Game settings other than sound. Optional in a save: a missing one gets the default. */
export type GameSettings = { motion: MotionSetting };
export const SETTINGS_DEFAULTS: GameSettings = { motion: MOTION_DEFAULT };

/**
 * What the game saves. In localStorage it is stored as a save string (see
 * `encodeSave`); the previous good save is kept under `<key>.bak`.
 */
export type SaveData = Progress & {
  version: number;
  gameVersion: string;
  audio: AudioSettings;
  /** Missing in saves written before the Animations setting (they load the defaults). */
  settings?: GameSettings;
};

export type Loaded = {
  progress: Progress;
  audio: Partial<AudioSettings>;
  settings: Partial<GameSettings>;
};

/** Lenient settings read: anything missing or unknown is left out (the game uses its default). */
function loadSettings(v: unknown): Partial<GameSettings> {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return isMotionSetting(o.motion) ? { motion: o.motion } : {};
}

/**
 * `ok`: the main save loaded. `backup`: the main save was broken, the backup
 * loaded. `reset`: both were broken, this is a new game. `none`: no save yet.
 */
export type LoadStatus = 'none' | 'ok' | 'backup' | 'reset';
export type LoadResult = { saved: Loaded | null; status: LoadStatus };

type StorageLike = Pick<Storage, 'getItem'>;

const isInt = (v: unknown, min: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
const isVolume = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Loads the save under `key`, falling back to `<key>.bak`, then to a new
 * game. Never throws. A save string must pass `decodeSave` (format, checksum
 * and the strict schema). A plain-JSON v1 save (written before save strings)
 * is still accepted and repaired leniently; the next write turns it into a
 * save string.
 */
export function loadSave(storage: StorageLike | undefined, key: string): LoadResult {
  const main = readRaw(storage, key);
  if (main === null) return { saved: null, status: 'none' };
  const fromMain = parseStored(main);
  if (fromMain) return { saved: fromMain, status: 'ok' };
  const bak = readRaw(storage, backupKey(key));
  const fromBak = bak === null ? null : parseStored(bak);
  return fromBak ? { saved: fromBak, status: 'backup' } : { saved: null, status: 'reset' };
}

function parseStored(raw: string): Loaded | null {
  if (raw.startsWith(`${SAVE_PREFIX}.`)) {
    const r = decodeSave(raw);
    return r.ok ? { progress: r.progress, audio: r.audio, settings: r.settings } : null;
  }
  const data = parseJsonObject(raw);
  return data ? repairV1(data) : null;
}

/** v1 (plain JSON) saves: anything missing or out of range gets a new game's value. */
function repairV1(data: Record<string, unknown>): Loaded {
  const fresh = newProgress();
  const levels = Array.isArray(data.weaponLevels) ? data.weaponLevels : [];
  const weaponLevels = WEAPONS.map((_, i) => {
    const v: unknown = levels[i];
    return isInt(v, 0) ? v : fresh.weaponLevels[i];
  });
  weaponLevels[0] = Math.max(1, weaponLevels[0]);
  const coins = isInt(data.coins, 0) ? data.coins : fresh.coins;
  const equipped =
    isInt(data.equipped, 0) && (weaponLevels[data.equipped] ?? 0) >= 1 ? data.equipped : 0;
  const stageOk = isInt(data.stage, 1) && data.stage <= STAGES_PER_WORLD && isInt(data.world, 1);
  const audio = (data.audio && typeof data.audio === 'object' ? data.audio : {}) as Record<
    string,
    unknown
  >;
  const character = loadCharacter(data.character);
  const world = stageOk ? (data.world as number) : fresh.world;
  const stage = stageOk ? (data.stage as number) : fresh.stage;
  return {
    progress: {
      world,
      stage,
      best: Math.max(isInt(data.best, 1) ? data.best : 1, stageLevel(world, stage)),
      autoAdvance: typeof data.autoAdvance === 'boolean' ? data.autoAdvance : fresh.autoAdvance,
      coins,
      weaponLevels,
      // No list (v1–v4) or a broken one: owned weapons plus the 90% rule.
      revealedWeapons: revealedWeapons(
        weaponLevels,
        coins,
        Array.isArray(data.revealedWeapons) ? data.revealedWeapons : [],
      ),
      equipped,
      kills: isInt(data.kills, 0) ? data.kills : 0,
      deaths: isInt(data.deaths, 0) ? data.deaths : 0,
      maxDps: isInt(data.maxDps, 0) ? data.maxDps : 0,
      ascends: isInt(data.ascends, 0) ? data.ascends : 0,
      bestStage: Math.max(
        isInt(data.bestStage, 1) ? data.bestStage : 1,
        isInt(data.best, 1) ? data.best : 1,
        stageLevel(world, stage),
      ),
      bestItem: loadItem(data.bestItem),
      worldReward: isInt(data.worldReward, 0)
        ? data.worldReward
        : worldRewardFor(isInt(data.best, 1) ? data.best : 1),
      // Migration v1 → v2: no `items` yet, so loadGear starts empty with a new seed.
      items: loadGear(data.items),
      companions: loadCompanions(data.companions),
      character,
      mana: isInt(data.mana, 0)
        ? Math.min(data.mana, heroMaxMana({ character }))
        : heroMaxMana({ character }),
      passives: loadPassives(data.passives),
      pick: loadPick(data.pick),
    },
    audio: {
      ...(typeof audio.muted === 'boolean' ? { muted: audio.muted } : {}),
      ...(typeof audio.track === 'string' ? { track: audio.track } : {}),
      ...(isVolume(audio.musicVolume) ? { musicVolume: audio.musicVolume } : {}),
      ...(isVolume(audio.sfxVolume) ? { sfxVolume: audio.sfxVolume } : {}),
    },
    settings: loadSettings(data.settings),
  };
}

/** Lenient companions read: a missing or bad level means not bought (0). */
function loadCompanions(v: unknown): CompanionLevels {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return perCompanion((id) => (isInt(c[id], 0) ? c[id] : 0));
}

/** Lenient character read: a missing or bad level falls back to 0. */
function loadCharacter(v: unknown): Character {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    defenceLevel: isInt(c.defenceLevel, 0) ? c.defenceLevel : 0,
    critLevel: isInt(c.critLevel, 0) ? c.critLevel : 0,
    hpLevel: isInt(c.hpLevel, 0) ? c.hpLevel : 0,
    manaLevel: isInt(c.manaLevel, 0) ? c.manaLevel : 0,
  };
}

export type Validated =
  | { ok: true; progress: Progress; audio: AudioSettings; settings: GameSettings }
  | { ok: false; errors: string[] };

/**
 * Strict schema check (save strings, debugger): nothing is repaired. Every
 * problem is listed and the data is only accepted when there are none.
 * Without `tracks`, any track name is accepted (the game falls back to its
 * default track when it doesn't know one).
 */
export function validateSaveData(data: unknown, tracks?: readonly string[]): Validated {
  const errors: string[] = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, errors: ['Save must be a JSON object.'] };
  }
  const d = migrateSave(data as Record<string, unknown>);
  const int = (key: string, v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) => {
    if (!isInt(v, min) || v > max) {
      errors.push(`${key} must be a whole number from ${min} to ${max}.`);
      return false;
    }
    return true;
  };
  const bool = (key: string, v: unknown) => {
    if (typeof v !== 'boolean') errors.push(`${key} must be true or false.`);
  };

  const worldOk = int('world', d.world, 1);
  const stageOk = int('stage', d.stage, 1, STAGES_PER_WORLD);
  if (int('best', d.best, 1) && worldOk && stageOk) {
    const level = stageLevel(d.world as number, d.stage as number);
    if ((d.best as number) < level) {
      errors.push(`best must be at least the current stage level (${level}).`);
    }
  }
  int('coins', d.coins, 0);
  int('kills', d.kills, 0);
  int('deaths', d.deaths, 0);
  int('maxDps', d.maxDps, 0);
  int('ascends', d.ascends, 0);
  int('worldReward', d.worldReward, 0);
  int('bestStage', d.bestStage, 1); // createState raises it to `best` if it is lower
  const bestItem = validateItem(d.bestItem, 'bestItem', errors);
  bool('autoAdvance', d.autoAdvance);
  const items = validateGear(d.items, errors);
  const passives = validatePassives(d.passives, errors);
  const pick = validatePick(d.pick, errors);

  const levels = d.weaponLevels;
  if (!Array.isArray(levels) || levels.length !== WEAPONS.length) {
    errors.push(`weaponLevels must be a list of ${WEAPONS.length} numbers.`);
  } else {
    levels.forEach((v, i) => int(`weaponLevels[${i}] (${WEAPONS[i].name})`, v, i === 0 ? 1 : 0));
    if (
      int('equipped', d.equipped, 0, WEAPONS.length - 1) &&
      !((levels[d.equipped as number] as number) >= 1)
    ) {
      errors.push('equipped must be a weapon you own (level 1 or more).');
    }
  }

  const revealed = d.revealedWeapons;
  if (
    !Array.isArray(revealed) ||
    revealed.length !== WEAPONS.length ||
    !revealed.every((v) => typeof v === 'boolean')
  ) {
    errors.push(`revealedWeapons must be a list of ${WEAPONS.length} true/false values.`);
  }

  const c = d.companions;
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    errors.push('companions must be an object.');
  } else {
    for (const id of COMPANION_IDS) {
      int(`companions.${id}`, (c as Record<string, unknown>)[id], 0);
    }
  }

  const ch = d.character;
  if (!ch || typeof ch !== 'object' || Array.isArray(ch)) {
    errors.push('character must be an object.');
  } else {
    const co = ch as Record<string, unknown>;
    int('character.defenceLevel', co.defenceLevel, 0);
    int('character.critLevel', co.critLevel, 0);
    int('character.hpLevel', co.hpLevel, 0);
    int('character.manaLevel', co.manaLevel, 0);
  }
  int('mana', d.mana, 0);

  const a = d.audio;
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    errors.push('audio must be an object.');
  } else {
    const au = a as Record<string, unknown>;
    bool('audio.muted', au.muted);
    if (typeof au.track !== 'string') {
      errors.push('audio.track must be text.');
    } else if (tracks && !tracks.includes(au.track)) {
      errors.push(
        `audio.track must be one of: ${tracks.map((t) => JSON.stringify(t)).join(', ')}.`,
      );
    }
    for (const key of ['musicVolume', 'sfxVolume']) {
      if (!isVolume(au[key])) errors.push(`audio.${key} must be a number from 0 to 1.`);
    }
  }

  // Optional: saves from before the Animations setting have no `settings`.
  const st = d.settings;
  if (st !== undefined) {
    if (!st || typeof st !== 'object' || Array.isArray(st)) {
      errors.push('settings must be an object.');
    } else if (!isMotionSetting((st as Record<string, unknown>).motion)) {
      errors.push(
        `settings.motion must be one of: ${MOTION_SETTINGS.map((m) => JSON.stringify(m)).join(', ')}.`,
      );
    }
  }

  if (errors.length) return { ok: false, errors };
  const au = a as AudioSettings;
  return {
    ok: true,
    progress: {
      world: d.world as number,
      stage: d.stage as number,
      best: d.best as number,
      autoAdvance: d.autoAdvance as boolean,
      coins: d.coins as number,
      weaponLevels: [...(levels as number[])],
      // Owned or affordable weapons count as revealed even if the list says otherwise.
      revealedWeapons: revealedWeapons(
        levels as number[],
        d.coins as number,
        revealed as boolean[],
      ),
      equipped: d.equipped as number,
      kills: d.kills as number,
      deaths: d.deaths as number,
      maxDps: d.maxDps as number,
      ascends: d.ascends as number,
      bestStage: d.bestStage as number,
      bestItem,
      worldReward: d.worldReward as number,
      items: items!,
      companions: pickCompanions(c as CompanionLevels),
      character: pickCharacter(ch as Character),
      mana: d.mana as number,
      passives: passives!,
      pick,
    },
    audio: {
      muted: au.muted,
      track: au.track,
      musicVolume: au.musicVolume,
      sfxVolume: au.sfxVolume,
    },
    settings: { motion: st === undefined ? MOTION_DEFAULT : (st as GameSettings).motion },
  };
}

const saveBestItem = (it: Item): Item => ({ ...it, stats: { ...it.stats } });

const pickCharacter = (c: Character): Character => ({
  defenceLevel: c.defenceLevel,
  critLevel: c.critLevel,
  hpLevel: c.hpLevel,
  manaLevel: c.manaLevel,
});

const pickCompanions = (c: CompanionLevels): CompanionLevels => perCompanion((id) => c[id]);

export function toSaveData(
  s: GameState,
  audio: AudioSettings,
  gameVersion: string,
  settings: GameSettings = SETTINGS_DEFAULTS,
): SaveData {
  return {
    version: SAVE_VERSION,
    gameVersion,
    world: s.world,
    stage: s.stage,
    best: s.best,
    autoAdvance: s.autoAdvance,
    coins: s.coins,
    weaponLevels: [...s.weaponLevels],
    revealedWeapons: [...s.revealedWeapons],
    equipped: s.equipped,
    kills: s.kills,
    deaths: s.deaths,
    maxDps: s.maxDps,
    ascends: s.ascends,
    bestStage: s.bestStage,
    bestItem: s.bestItem && saveBestItem(s.bestItem),
    worldReward: s.worldReward,
    items: saveGear(s.items),
    companions: pickCompanions(s.companions),
    character: pickCharacter(s.character),
    mana: s.mana,
    passives: savePassives(s.passives),
    pick: savePick(s.pick),
    audio,
    settings: { motion: settings.motion },
  };
}

// ── Save string ──────────────────────────────────────────────────────────────
//
// `AFK1.<base64url(JSON)>.<checksum>`, checksum = FNV-1a 32-bit of the base64
// payload as 8 hex digits. The checksum catches corruption and casual edits.
// It is NOT anti-cheat: anyone can decode and re-sign a save with the public JS.

/** Save data → save string. Pure; meant for reuse by export/import and share links. */
export function encodeSave(data: SaveData): string {
  const payload = toBase64Url(JSON.stringify(data));
  return `${SAVE_PREFIX}.${payload}.${fnv1a(payload)}`;
}

export type Decoded =
  | {
      ok: true;
      data: Record<string, unknown>;
      progress: Progress;
      audio: AudioSettings;
      settings: GameSettings;
    }
  | { ok: false; errors: string[] };

/** Checks the format, checksum and schema of a save string. Pure, never throws. */
export function decodeSave(text: string, tracks?: readonly string[]): Decoded {
  const parts = String(text).trim().split('.');
  if (parts.length !== 3 || parts[0] !== SAVE_PREFIX) {
    return { ok: false, errors: [`Not a save string (expected ${SAVE_PREFIX}.…).`] };
  }
  const [, payload, sum] = parts;
  if (fnv1a(payload) !== sum.toLowerCase()) {
    return { ok: false, errors: ['Checksum does not match: the save is damaged or edited.'] };
  }
  let json: string;
  try {
    json = fromBase64Url(payload);
  } catch {
    return { ok: false, errors: ['Save data is not valid base64url text.'] };
  }
  const data = parseJsonObject(json);
  if (!data) return { ok: false, errors: ['Save data is not a JSON object.'] };
  const r = validateSaveData(data, tracks);
  return r.ok ? { ok: true, data, progress: r.progress, audio: r.audio, settings: r.settings } : r;
}

/** FNV-1a 32-bit over char codes (the payload is ASCII), as 8 hex digits. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function toBase64Url(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(b64)) throw new Error('bad base64url');
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// ── Storage ──────────────────────────────────────────────────────────────────

/**
 * Writes the save string. The value it replaces is first copied to
 * `<key>.bak`, but only if it still loads, so a broken save never overwrites
 * a good backup. Returns false instead of throwing when storage fails.
 */
export function writeSave(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  key: string,
  data: SaveData,
): boolean {
  if (!storage) return false;
  try {
    const next = encodeSave(data);
    const prev = readRaw(storage, key);
    if (prev !== null && prev !== next && parseStored(prev)) {
      storage.setItem(backupKey(key), prev);
    }
    storage.setItem(key, next);
    return true;
  } catch {
    return false; // quota full or storage blocked: keep playing, just don't save
  }
}

/** Removes the save and its backup. */
export function clearSave(storage: Pick<Storage, 'removeItem'> | undefined, key: string): void {
  try {
    storage?.removeItem(key);
    storage?.removeItem(backupKey(key));
  } catch {
    // storage blocked: nothing to clear
  }
}

export type SavePreview = { stage: string };

/**
 * Peek at an existing save to label the Start button with the stage
 * `loadSave` would continue from. Null when there is no usable save.
 */
export function readSavePreview(storage: StorageLike | undefined, key: string): SavePreview | null {
  const { saved } = loadSave(storage, key);
  return saved ? { stage: `${saved.progress.world}.${saved.progress.stage}` } : null;
}

function readRaw(storage: StorageLike | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) || null;
  } catch {
    return null; // storage blocked (privacy mode, sandboxed iframe)
  }
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
