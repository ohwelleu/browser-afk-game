import {
  ASCEND_COST,
  capCritChance,
  COMPANION_IDS,
  companionDamage,
  companionPercent,
  COMPANIONS,
  CRIT,
  CRIT_BUY_MAX_PERCENT,
  CRIT_MAX_LEVEL,
  critFromLevel,
  defenceFromLevel,
  defenceReduction,
  hpFromLevel,
  manaFromLevel,
  ITEM_SLOTS,
  STAGES_PER_WORLD,
  weaponDamage,
  WEAPONS,
  type BuyAmount,
  type CompanionDef,
  type CompanionId,
} from '../game/balance';
import { trackCredits } from '../audio';
import { ascendUnlocked } from '../game/ascend';
import { formatNumber } from '../game/format';
import { equipItem, newItemIndicator, sellItem, unequipItem } from '../game/items';
import {
  buyCompanion,
  buyUpgrades,
  critChance,
  heroDamage,
  heroDefence,
  heroMaxHp,
  heroMaxMana,
  buyWeapon,
  canBuyCompanion,
  canBuyWeapon,
  companionStatus,
  equip,
  nextWeapon,
  type GameState,
  upgradeMaxed,
  upgradeQuote,
  type UpgradeTarget,
} from '../game/state';
import { hiddenWeaponCount } from '../game/reveal';
import { coinSpin, companionSprites, weapons as weaponSprites, type SpriteDef } from '../sprites';
import { createShow, html, setClass, setFlag } from './dom';
import { musicCreditsHtml } from './credits';
import { createGearView, GEAR_HTML } from './gear';
import { showWeaponCompare, WEAPON_COMPARE_HTML } from './weapon-compare';
import {
  AMOUNT_BUTTON,
  AMOUNT_POPOVER,
  AMOUNT_STYLES,
  amountLabel,
  createAmountPopover,
  parseAmount,
} from './amount-popover';
import { dialogHtml } from './modal';
import { createPassivesView, PASSIVES_HTML } from './passives';
import { createSavePanel, type SavePanelDeps } from './save-panel';
import type { MotionSetting } from '../motion';
import { ascendBlockedReason, ascendBonusText, ascendGateText, ASCEND_PANEL } from './ascend';

// Sizes are in em so a future pixel font can change the metrics in one place.
export const MENU_STYLES = `
.menu [hidden] { display: none !important; }
.menu .panel {
  display: flex;
  flex-direction: column;
  width: min(600px, 100%);
  height: min(470px, 100%);
  padding: 0;
  overflow: hidden;
  font-size: 1.15em;
}
.menu-head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 50px;
  padding: 6px 56px 6px 14px;
  border-bottom: 3px solid var(--_fg);
}
.menu-head h2 { margin: 0; font-size: 1.2em; }
.menu .close { top: 6px; right: 6px; width: 38px; height: 38px; }
.wallet { margin-left: auto; }
/* Help: a pixel (i) toggle next to [X], same size as [X], 44 px on phones. */
.help-btn { flex: none; display: grid; place-items: center; width: 38px; height: 38px; padding: 0; }
.help-btn svg { width: 16px; height: 16px; shape-rendering: crispEdges; }
.help-btn[aria-pressed='true'] { color: var(--_bg); background: var(--_fg); }
.help-btn:focus-visible { outline: 3px solid var(--_yellow); outline-offset: 2px; }
.price { display: inline-flex; align-items: center; gap: 0.35em; color: var(--_yellow); font-weight: bold; white-space: nowrap; }
.price img { width: 16px; height: 16px; flex: none; }
.tabs { display: grid; grid-auto-columns: 1fr; grid-auto-flow: column; border-bottom: 3px solid var(--_fg); }
.tab {
  border: 0;
  border-right: 3px solid var(--_fg);
  padding: 8px 4px;
  min-height: 42px;
  white-space: nowrap;
}
.tab:last-child { border-right: 0; }
.tab[aria-selected='true'] { color: var(--_bg); background: var(--_fg); font-weight: bold; }
.tab:focus-visible { outline: 3px solid var(--_yellow); outline-offset: -6px; }
/* Sub tabs: a row of smaller framed buttons at the top of a panel. */
.subtabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }
.subtabs .subtab { flex: 1 1 0; min-width: max-content; padding: 4px 8px; min-height: 38px; white-space: nowrap; }
.subtab[aria-selected='true'] { color: var(--_bg); background: var(--_fg); font-weight: bold; }
.subtab:focus-visible { outline: 3px solid var(--_yellow); outline-offset: 2px; }
.tab-panels { flex: 1; overflow: auto; padding: 12px 14px; }
.tab-panels [role='tabpanel']:focus-visible { outline: 3px solid var(--_yellow); outline-offset: 2px; }
.tab-panels p { margin: 0 0 0.6em; }
.tab-panels h3 { margin: 0.4em 0 0.4em; font-size: 1em; }
.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.item {
  display: flex;
  align-items: center;
  gap: 12px;
  border: 3px solid var(--_fg);
  padding: 6px 10px;
  min-height: 64px;
}
.item.locked { opacity: 0.5; }
.icon { flex: none; width: 56px; height: 56px; display: grid; place-items: center; }
.item-body { flex: 1; min-width: 0; display: grid; gap: 2px; }
.item-name { font-weight: bold; }
.item-stats { display: flex; flex-wrap: wrap; gap: 0 14px; }
.item .action { flex: none; display: flex; align-items: center; gap: 8px; }
.item button, .buy-row button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 6px 12px;
  min-height: 42px;
  white-space: nowrap;
}
/* Status labels are plain text so they never look like buttons. */
.tag { padding: 0 4px; font-weight: bold; white-space: nowrap; }
.tag.on { color: var(--_green); }
.dmg-next { color: var(--_green); font-weight: bold; }
.buy-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
${AMOUNT_STYLES}.menu button:hover:not(:disabled) .price,
.menu button:focus-visible .price { color: inherit; }
.note { opacity: 0.75; }
#afk-panel-help a { color: inherit; }
.list + .note { margin-top: 10px; }

/* Narrow boxes (phones): the menu fills the game box, touch-sized controls. */
@container afk-box (max-width: 767px) {
  .menu { padding: 0; }
  .menu .panel { width: 100%; height: 100%; border: 0; }
  .menu .close { width: 44px; height: 44px; top: 4px; right: 4px; }
  .help-btn { width: 44px; height: 44px; }
  .menu-head { min-height: 52px; padding-right: 60px; }
  .tab, .subtab, .item button, .buy-row button { min-height: 44px; min-width: 44px; }
  .tab-panels { padding: 10px; }
}
@container afk-box (max-width: 480px) {
  .item { flex-wrap: wrap; }
  .item:has(.action > button:not([hidden])) .action { width: 100%; }
  .item .action > button { flex: 1; }
  .buy-row button { flex: 1; }
}
`;

/** Tabs in display order; `subs` are the sub tabs inside that tab. */
const TABS = [
  {
    id: 'shop',
    label: 'Shop',
    subs: [
      { id: 'character', label: 'Character' },
      { id: 'weapons', label: 'Weapons' },
      { id: 'companions', label: 'Companions' },
      { id: 'ascend', label: 'Ascend' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    subs: [
      { id: 'weapons', label: 'Weapons' },
      { id: 'accessories', label: 'Accessories' },
      { id: 'companions', label: 'Companions' },
      { id: 'passives', label: 'Passives' },
    ],
  },
] as const;
export const MENU_TABS: readonly string[] = TABS.map((t) => t.id);
/** Sub tab ids per tab, in display order. */
export const MENU_SUBS: Record<string, readonly string[]> = Object.fromEntries(
  TABS.map((t) => [t.id, t.subs.map((s) => s.id)]),
);

/** Weapon tiers for Inventory → Weapons: the equipped one first, the rest in tier order. */
export function inventoryWeaponOrder(count: number, equipped: number): number[] {
  const tiers = Array.from({ length: count }, (_, i) => i);
  return tiers.filter((i) => i === equipped).concat(tiers.filter((i) => i !== equipped));
}
/** A tab, or the Help view (opened with the (i) button, not a tab). */
export type MenuTab = (typeof TABS)[number]['id'] | 'help';
type TabId = (typeof TABS)[number]['id'];

/** The Help icon: a pixel circle with an "i", 11×11, one string per row. */
export const HELP_ICON = [
  '...#####...',
  '.##.....##.',
  '.#...#...#.',
  '#.........#',
  '#...##....#',
  '#....#....#',
  '#....#....#',
  '#...###...#',
  '.#.......#.',
  '.##.....##.',
  '...#####...',
];

/** An SVG of 1×1 squares for each '#', drawn in the text colour. */
export function pixelSvg(rows: readonly string[]): string {
  const rects = rows.flatMap((row, y) =>
    [...row].flatMap((c, x) => (c === '#' ? [`M${x} ${y}h1v1h-1z`] : [])),
  );
  const w = Math.max(...rows.map((r) => r.length));
  return `<svg viewBox="0 0 ${w} ${rows.length}" aria-hidden="true" focusable="false"><path fill="currentColor" d="${rects.join('')}"/></svg>`;
}

/** A bulk buy button: label (`.buy-label`), level count (`.buy-n`) and total price (`.buy-cost`). */
const bulkButton = (label: string, attrs: string) =>
  `<button type="button" ${attrs}><span class="buy-label" data-label="${label}">${label}</span> <span class="buy-n"></span> ${price('buy-cost')}</button>`;

/** "1.1" for stage level 1, "2.1" for level 7. */
export function stageName(level: number): string {
  const l = Math.max(1, Math.floor(level));
  return `${Math.floor((l - 1) / STAGES_PER_WORLD) + 1}.${((l - 1) % STAGES_PER_WORLD) + 1}`;
}

/** Lock text for a companion: `unlockLevel` is reached by clearing the level before it. */
export const companionUnlockText = (def: Pick<CompanionDef, 'unlockLevel'>) =>
  `Unlocks after clearing ${stageName(def.unlockLevel - 1)}`;

export type MenuDeps = {
  /** Applies a pure game action (purchases go through the state guards). */
  act(fn: (s: GameState) => GameState): void;
  /** Data URL of a sprite's first frame in the current palette. */
  iconUrl(def: SpriteDef): string;
  /** Save export/import in Help. */
  save: SavePanelDeps;
  /** Opens the "Ascend?" confirm dialog (it replaces the menu until answered). */
  confirmAscend(): void;
  /** The Animations setting in Help: read it, and switch On ↔ Reduced (the game saves it). */
  motion: { get(): MotionSetting; toggle(): void };
};

export type Menu = {
  el: HTMLElement;
  /** What to focus when the menu opens: the selected tab. */
  readonly focusTarget: HTMLElement;
  refresh(state: GameState): void;
  /** Ids of the accessories shown since the last call: the game marks them seen when the menu closes. */
  takeShownItems(): number[];
  /** Re-renders the pixel icons (theme change). */
  refreshIcons(): void;
  select(tab: MenuTab, focus?: boolean): void;
  /** Selects a sub tab, e.g. `selectSub('shop', 'companions')`. */
  selectSub(tab: string, sub: string, focus?: boolean): void;
  /** Shows the current settings (Animations) in Help. */
  refreshSettings(): void;
};

/** Icons are drawn at a whole-number scale only (pixel art). */
const ICON_SCALE = 3;
/** Icon box size in CSS px (`.icon`). Sprites are scaled by whole numbers to fit it. */
const ICON_BOX = 56;

/** Largest whole-number scale (≤ ICON_SCALE, ≥ 1) at which the sprite fits the icon box. */
export const iconScale = (def: Pick<SpriteDef, 'width' | 'height'>): number =>
  Math.max(1, Math.min(ICON_SCALE, Math.floor(ICON_BOX / Math.max(def.width, def.height))));

const price = (cls: string) =>
  `<span class="price"><img alt="" data-icon="coin" /><span class="${cls}"></span></span>`;

function weaponRows(cls: string, stats: string, action: (tier: number) => string): string {
  return `<ul class="list ${cls}">${WEAPONS.map(
    (w, i) => `
      <li class="item" data-tier="${i}">
        <span class="icon"><img alt="" data-icon="weapon" data-tier="${i}" /></span>
        <div class="item-body">
          <span class="item-name">${w.name}</span>
          <span class="item-stats">${stats}</span>
        </div>
        <div class="action">${action(i)}</div>
      </li>`,
  ).join('')}</ul>`;
}

const subId = (tab: string, sub: string) => `afk-sub-${tab}-${sub}`;
const subPanelId = (tab: string, sub: string) => `afk-subpanel-${tab}-${sub}`;

/** A tab panel with its sub tab row; `content` maps sub id → panel markup. */
function panelWithSubs(tab: (typeof TABS)[number], content: Record<string, string>): string {
  const subs = tab.subs.map(
    (s) =>
      `<button class="subtab" type="button" role="tab" id="${subId(tab.id, s.id)}" aria-controls="${subPanelId(tab.id, s.id)}" data-sub="${s.id}">${s.label}</button>`,
  );
  const panels = tab.subs.map(
    (s) =>
      `<div role="tabpanel" id="${subPanelId(tab.id, s.id)}" aria-labelledby="${subId(tab.id, s.id)}" data-sub-panel="${s.id}" hidden>${content[s.id]}</div>`,
  );
  return `
    <section role="tabpanel" id="afk-panel-${tab.id}" aria-labelledby="afk-tab-${tab.id}" hidden>
      <div class="subtabs" role="tablist" aria-label="${tab.label} sections" data-subtabs="${tab.id}">${subs.join('')}</div>
      ${panels.join('')}
    </section>`;
}

/**
 * Shop → Character rows: one coin upgrade each. HP and speed become new
 * entries here (markup and refresh are generic).
 */
type CharacterRow = {
  id: string;
  name: string;
  level(s: GameState): number;
  /** Stat now → after one more level, and the effect line. */
  stat(s: GameState): { now: string; next: string; effect: string };
  target: UpgradeTarget;
};

const pct = (v: number) => `${Math.round(v * 100)}%`;
/** Crit chances can be fractions of a percent (items): one decimal at most. */
const critPct = (v: number) => `${+(v * 100).toFixed(1)}%`;

const CHARACTER_ROWS: readonly CharacterRow[] = [
  {
    id: 'hp',
    name: 'Max HP',
    level: (s) => s.character.hpLevel,
    stat: (s) => {
      const now = heroMaxHp(s);
      const next = now + hpFromLevel(s.character.hpLevel + 1) - hpFromLevel(s.character.hpLevel);
      return {
        now: formatNumber(now),
        next: formatNumber(next),
        effect: `+${formatNumber(next - now)} HP per level`,
      };
    },
    target: { type: 'hp' },
  },
  {
    id: 'mana',
    name: 'Max mana',
    level: (s) => s.character.manaLevel,
    stat: (s) => {
      const now = heroMaxMana(s);
      const next =
        now + manaFromLevel(s.character.manaLevel + 1) - manaFromLevel(s.character.manaLevel);
      return {
        now: formatNumber(now),
        next: formatNumber(next),
        effect: `+${formatNumber(next - now)} mana per level`,
      };
    },
    target: { type: 'mana' },
  },
  {
    id: 'defence',
    name: 'Defence',
    level: (s) => s.character.defenceLevel,
    stat: (s) => {
      const now = heroDefence(s);
      const next =
        now +
        defenceFromLevel(s.character.defenceLevel + 1) -
        defenceFromLevel(s.character.defenceLevel);
      return {
        now: formatNumber(now),
        next: formatNumber(next),
        effect: `Mob hits −${pct(defenceReduction(now))} → −${pct(defenceReduction(next))}`,
      };
    },
    target: { type: 'defence' },
  },
  {
    id: 'crit',
    name: 'Crit chance',
    level: (s) => s.character.critLevel,
    stat: (s) => {
      const now = critChance(s);
      const next = capCritChance(
        now + critFromLevel(s.character.critLevel + 1) - critFromLevel(s.character.critLevel),
      );
      return {
        now: critPct(now),
        next: critPct(next),
        effect:
          s.character.critLevel >= CRIT_MAX_LEVEL
            ? `Shop max reached (items add on top)`
            : `Crits hit for ×${CRIT.damageMult} damage`,
      };
    },
    target: { type: 'crit' },
  },
];

/** One companion's icon (the sprite is set in `refreshIcons`). */
const companionIcon = (id: string) =>
  `<span class="icon"><img alt="" data-icon="companion" data-comp="${id}" /></span>`;

/** A companion's numbers: its share of the hero's hit, and the damage that makes (→ next level, in the Shop). */
const companionStats = (next: boolean) =>
  `<span><span class="comp-pct"></span> of your hit</span><span>Damage <span class="comp-dmg"></span>${next ? ' → <span class="dmg-next comp-next"></span>' : ''}</span>`;

/** Companion rows. The Shop buys and upgrades; the Inventory only lists what is owned. */
const companionRows = (
  cls: string,
  body: (id: CompanionId) => string,
  action: (id: CompanionId) => string,
) =>
  `<ul class="list ${cls}">${COMPANION_IDS.map(
    (id) => `
      <li class="item" data-comp="${id}">
        ${companionIcon(id)}
        <div class="item-body">
          <span class="item-name">${COMPANIONS[id].name}<span class="comp-lv"> · Lv <span class="comp-level"></span></span></span>
          ${body(id)}
        </div>
        <div class="action">${action(id)}</div>
      </li>`,
  ).join('')}</ul>`;

export const SHOP = {
  character: `
    <ul class="list">${CHARACTER_ROWS.map(
      (r) => `
      <li class="item" data-char="${r.id}">
        <div class="item-body">
          <span class="item-name">${r.name} · Lv <span class="char-level"></span></span>
          <span class="item-stats">
            <span>${r.name} <span class="char-now"></span> → <span class="dmg-next char-next"></span></span>
            <span class="char-effect"></span>
          </span>
        </div>
        <div class="action">
          ${AMOUNT_BUTTON}${bulkButton('Buy', `data-act="buy-char" data-char="${r.id}"`)}
        </div>
      </li>`,
    ).join('')}</ul>
    <p class="note">Defence and crit chance from rings, pendants, earrings and belts count too. A hit always does at least 1. The Shop upgrade gives up to ${CRIT_BUY_MAX_PERCENT}% crit chance; with items it tops out at ${critPct(CRIT.maxChance)}.</p>`,
  weapons: `${weaponRows(
    'shop-list',
    `<span class="shop-dmg"></span><span class="shop-price-text"></span>` +
      `<span class="shop-lv">Lv <span class="shop-level"></span></span>` +
      `<span class="shop-up-dmg">Damage <span class="shop-cur"></span> → <span class="dmg-next shop-next"></span></span>` +
      WEAPON_COMPARE_HTML,
    (i) =>
      `<span class="tag on shop-equipped">Equipped</span>` +
      `<button type="button" data-act="buy" data-tier="${i}" class="shop-buy">Buy ${price('shop-price')}</button>` +
      AMOUNT_BUTTON +
      bulkButton('Upgrade', `data-act="upgrade" data-tier="${i}" class="shop-upgrade"`) +
      `<span class="tag shop-locked">Locked</span>`,
  )}
    <p class="note">Upgrades raise a weapon's damage, equipped or not. Switch weapons in Inventory → Weapons.</p>
    <p class="note shop-more" hidden>More weapons appear as you earn coins.</p>`,
  companions: `${companionRows(
    'comp-shop',
    (id) => `
          <span class="item-stats comp-pitch"><span>${COMPANIONS[id].pitch}</span></span>
          <span class="item-stats comp-stats" hidden>${companionStats(true)}</span>
          <span class="note comp-unlock"></span>`,
    (id) =>
      `<button type="button" data-act="buy-companion" data-comp="${id}" class="comp-buy">Buy ${price('comp-price')}</button>` +
      AMOUNT_BUTTON +
      bulkButton('Upgrade', `data-act="comp-up" data-comp="${id}" class="comp-upgrade"`) +
      `<span class="tag comp-locked">Locked</span>`,
  )}
    <p class="note">Companions fight on their own. Each has one upgrade: every level raises the share of your hit it adds. Click or tap the game to make the crow peck extra.</p>`,
  ascend: ASCEND_PANEL,
};

export const INVENTORY = {
  weapons: `${weaponRows(
    'inv-list',
    `<span>Lv <span class="inv-level"></span></span><span>Damage <span class="inv-dmg"></span></span>`,
    (i) =>
      `<span class="tag on inv-equipped">Equipped</span>` +
      `<button type="button" data-act="equip" data-tier="${i}" class="inv-equip">Equip</button>`,
  )}
    <p class="note">Upgrade weapons in Shop → Weapons.</p>
    <p class="note inv-hint">Buy more weapons in Shop → Weapons.</p>`,
  accessories: GEAR_HTML,
  companions: `
    <p class="inv-comp-empty">No companions yet. Companions are sold in Shop → Companions.</p>
    ${companionRows(
      'inv-comp',
      () => `<span class="item-stats">${companionStats(false)}</span>`,
      () => '',
    )}
    <p class="note inv-comp-note">Upgrade companions in Shop → Companions.</p>`,
  passives: PASSIVES_HTML,
};

const HELP = `
    <section role="region" id="afk-panel-help" aria-label="Help" tabindex="0" hidden>
      <h3>How to play</h3>
      <p>Your hunter fights one monster per stage on his own. Wins pay coins. Every 6th stage is a boss.</p>
      <p>Buy new weapons in the <b>Shop</b>. A new weapon is equipped if it hits harder. In <b>Inventory</b> you switch weapons and upgrade the equipped one for more damage.</p>
      <p>Monsters sometimes drop a <b>ring</b>, <b>pendant</b>, <b>earring</b> or <b>belt</b> (C, B, A, S or the very rare S+). Equip them in <b>Inventory → Accessories</b> for extra damage, defence, speed, item find or crit chance.</p>
      <p>Every time you beat a boss for the first time in a run with AUTO on, the game waits while you choose <b>one of two passive skills</b> (C, B, A, S or S+). They stack for the run: see <b>Inventory → Passives</b> and the chances in the hero stats.</p>
      <p>Clear stage ${stageName(COMPANIONS.crow.unlockLevel - 1)} to unlock the <b>crow</b> in <b>Shop → Companions</b>. It pecks the monster by itself, and extra when you click or tap anywhere on the game. The <b>wolf</b> unlocks later and bites on its own. Each companion adds a share of your hit and has one upgrade.</p>
      <p>If the hunter falls, he steps back one stage and auto-advance turns off. Upgrade, then turn <b>AUTO</b> back on.</p>
      <h3>Settings</h3>
      <div class="row"><span>Animations</span><button type="button" class="motion-toggle" data-act="motion" aria-label="Animations"></button></div>
      <p class="note">On plays the rainbow, item rain and sparkles even if your system asks for less motion. Reduced keeps them still.</p>
      <div class="save-slot"></div>
      <h3>Credits</h3>
      <p>Sound effects: ZzFX by Frank Force (MIT licence).<br />${musicCreditsHtml(trackCredits())}<br />Sprites: original pixel art, drawn in code.</p>
      <p class="note">browser-afk-game v${__VERSION__}</p>
    </section>`;

const BODY = `
  <div class="menu-head">
    <h2 id="afk-menu-title">Menu</h2>
    <span class="wallet" title="Coins">${price('wallet-coins')}</span>
    <button class="help-btn" type="button" data-act="help" aria-label="Help" aria-controls="afk-panel-help" aria-pressed="false">${pixelSvg(HELP_ICON)}</button>
  </div>
  <div class="tabs" role="tablist" aria-label="Menu sections">${TABS.map(
    (t) =>
      `<button class="tab" type="button" role="tab" id="afk-tab-${t.id}" aria-controls="afk-panel-${t.id}" data-tab="${t.id}">${t.label}</button>`,
  ).join('')}</div>
  <div class="tab-panels">
    ${panelWithSubs(TABS[0], SHOP)}
    ${panelWithSubs(TABS[1], INVENTORY)}
    ${HELP}
  </div>
  ${AMOUNT_POPOVER}`;

/** Roving-tabindex steps for a tab row: ←/→ (and ↑/↓), Home/End. */
const KEY_STEP: Record<string, (i: number, n: number) => number> = {
  ArrowRight: (i, n) => (i + 1) % n,
  ArrowDown: (i, n) => (i + 1) % n,
  ArrowLeft: (i, n) => (i - 1 + n) % n,
  ArrowUp: (i, n) => (i - 1 + n) % n,
  Home: () => 0,
  End: (_, n) => n - 1,
};

/** The ☰ menu modal: shop (with upgrades), inventory; the (i) button shows help & credits. */
export function createMenu(deps: MenuDeps): Menu {
  const el = html(
    dialogHtml({ kind: 'modal', id: 'afk-menu', title: '', closeLabel: 'Close menu', body: '' }),
  );
  el.classList.add('menu');
  const panel = el.querySelector<HTMLElement>('.panel')!;
  // The menu has its own header (title + coins) instead of the shell's title.
  panel.querySelector('h2')!.remove();
  panel.insertAdjacentHTML('beforeend', BODY);

  const $ = <T extends Element = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
  const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = el) => [
    ...root.querySelectorAll<T>(sel),
  ];
  const show = createShow();
  const tabs = $$<HTMLButtonElement>('.tabs [role="tab"]');
  const helpBtn = $<HTMLButtonElement>('.help-btn');
  const helpPanel = $('#afk-panel-help');
  let current: MenuTab = 'shop';
  /** The last selected tab; it keeps the roving tabindex while Help is shown. */
  let lastTab: TabId = 'shop';
  const selectedTab = () => tabs.find((t) => t.dataset.tab === lastTab)!;
  /** Selected sub tab per tab (kept while switching tabs). */
  const currentSub: Record<string, string> = Object.fromEntries(
    TABS.flatMap((t) => (t.subs.length ? [[t.id, t.subs[0]!.id]] : [])),
  );
  let last: GameState | null = null;
  /** Chosen buy amount (UI state only, back to ×1 on reload). */
  let amount: BuyAmount = 1;
  const gear = createGearView($(`#${subPanelId('inventory', 'accessories')}`), {
    iconUrl: deps.iconUrl,
    coinUrl: () => deps.iconUrl(coinSpin),
  });

  const passives = createPassivesView($(`#${subPanelId('inventory', 'passives')}`));

  const amountPop = createAmountPopover({ menu: el, panel, pop: $('.amount-pop') });

  const savePanel = createSavePanel(deps.save);
  $('.save-slot').replaceWith(savePanel.el);

  const subTabsOf = (tab: string) => $$<HTMLButtonElement>(`[data-subtabs="${tab}"] [role="tab"]`);

  function selectSub(tab: string, sub: string, focus = false): void {
    amountPop.close(false);
    currentSub[tab] = sub;
    for (const t of subTabsOf(tab)) {
      const on = t.dataset.sub === sub;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      setFlag($(`#${t.getAttribute('aria-controls')}`), 'hidden', !on);
      if (on && focus) t.focus({ preventScroll: true });
    }
    if (last) refresh(last);
  }

  function select(view: MenuTab, focus = false): void {
    amountPop.close(false);
    current = view;
    const help = view === 'help';
    if (!help) lastTab = view;
    for (const t of tabs) {
      const on = t.dataset.tab === view;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = t.dataset.tab === lastTab ? 0 : -1;
      setFlag($(`#${t.getAttribute('aria-controls')}`), 'hidden', !on);
    }
    setFlag(helpPanel, 'hidden', !help);
    helpBtn.setAttribute('aria-pressed', String(help));
    if (focus) selectedTab().focus({ preventScroll: true });
    if (help) savePanel.refresh();
    if (last) refresh(last);
  }

  // Tabs and sub tabs: click, ←/→ (and ↑/↓), Home/End. Roving tabindex, so
  // Tab goes from the selected tab to the selected sub tab, then into the panel.
  el.addEventListener('keydown', (e) => {
    const step = KEY_STEP[e.key];
    const target = e.target as HTMLButtonElement;
    if (!step || target.getAttribute('role') !== 'tab') return;
    const i = tabs.indexOf(target);
    if (i >= 0) {
      e.preventDefault();
      select(tabs[step(i, tabs.length)].dataset.tab as MenuTab, true);
      return;
    }
    const row = target.closest<HTMLElement>('[data-subtabs]');
    if (!row) return;
    const subs = subTabsOf(row.dataset.subtabs!);
    const j = subs.indexOf(target);
    e.preventDefault();
    selectSub(row.dataset.subtabs!, subs[step(j, subs.length)].dataset.sub!, true);
  });

  /** Where focus goes when a clicked button disappears: the selected sub tab, else the tab. */
  function focusFallback(): void {
    const sub = subTabsOf(current).find((t) => t.dataset.sub === currentSub[current]);
    (sub ?? selectedTab()).focus({ preventScroll: true });
  }

  el.addEventListener('click', (e) => {
    const target = (e.target as Element).closest<HTMLButtonElement>(
      '[data-tab], [data-sub], [data-act]',
    );
    if (!target) return;
    if (target.dataset.tab) {
      select(target.dataset.tab as MenuTab);
      return;
    }
    if (target.dataset.sub) {
      const row = target.closest<HTMLElement>('[data-subtabs]')!;
      selectSub(row.dataset.subtabs!, target.dataset.sub);
      return;
    }
    switch (target.dataset.act) {
      case 'motion':
        deps.motion.toggle();
        savePanel.refresh(); // the save string in Help now holds the new setting
        break;
      case 'help':
        // Toggles: a second press goes back to the last tab.
        select(current === 'help' ? lastTab : 'help');
        return;
      case 'amount-menu':
        amountPop.toggle(target);
        return;
      case 'amount':
        // Picking closes the popover (focus goes back to the button) and updates every row.
        amount = parseAmount(target.dataset.amount);
        amountPop.close();
        if (last) refresh(last);
        return;
      case 'upgrade': {
        const a = amount;
        deps.act((s) => buyUpgrades(s, { type: 'weapon', tier: Number(target.dataset.tier) }, a));
        break;
      }
      case 'buy':
        // Only the next weapon's button is shown; buyWeapon re-checks anyway.
        deps.act(buyWeapon);
        break;
      case 'equip':
        deps.act((s) => equip(s, Number(target.dataset.tier)));
        break;
      case 'item-equip':
        deps.act((s) => equipItem(s, Number(target.dataset.id)));
        break;
      case 'item-sell':
        deps.act((s) => sellItem(s, Number(target.dataset.id)));
        break;
      case 'item-unequip':
        deps.act((s) =>
          unequipItem(s, ITEM_SLOTS.find((slot) => slot === target.dataset.slot) ?? 'ring'),
        );
        break;
      case 'buy-char': {
        const row = CHARACTER_ROWS.find((r) => r.id === target.dataset.char);
        const a = amount;
        if (row) deps.act((s) => buyUpgrades(s, row.target, a));
        break;
      }
      case 'buy-companion': {
        const id = target.dataset.comp as CompanionId;
        deps.act((s) => buyCompanion(s, id));
        break;
      }
      case 'ascend':
        deps.confirmAscend();
        return;
      case 'comp-up': {
        const id = target.dataset.comp as CompanionId;
        const a = amount;
        deps.act((s) => buyUpgrades(s, { type: 'companion', id }, a));
        break;
      }
      default:
        return;
    }
    // A button that just became disabled or hidden drops focus; keep it in the menu.
    if (!target.isConnected || target.disabled || target.closest('[hidden]')) focusFallback();
  });

  function setWeaponIcon(img: HTMLImageElement, tier: number): void {
    const def = weaponSprites.find((w) => w.tier === tier)?.poses.upFwd.sprite;
    if (!def) return;
    img.src = deps.iconUrl(def);
    const scale = iconScale(def);
    img.width = def.width * scale;
    img.height = def.height * scale;
  }

  function refreshIcons(): void {
    const coin = deps.iconUrl(coinSpin);
    for (const img of $$<HTMLImageElement>('img[data-icon="coin"]')) img.src = coin;
    for (const img of $$<HTMLImageElement>('img[data-icon="weapon"][data-tier]')) {
      setWeaponIcon(img, Number(img.dataset.tier));
    }
    for (const img of $$<HTMLImageElement>('img[data-icon="companion"]')) {
      const icon = companionSprites[img.dataset.comp as CompanionId].icon;
      img.src = deps.iconUrl(icon);
      img.width = icon.width * iconScale(icon);
      img.height = icon.height * iconScale(icon);
    }
    gear.refreshIcons();
  }

  /**
   * Fills a bulk buy button for the chosen amount. MAX with nothing affordable
   * shows the next level's price; a capped upgrade shows no price.
   */
  function setBulkButton(btn: HTMLButtonElement, state: GameState, t: UpgradeTarget): void {
    const q = upgradeQuote(state, t, amount);
    const shown = q.levels > 0 ? q : upgradeQuote(state, t, 1);
    const ok = q.levels > 0 && state.coins >= q.cost;
    show(
      btn.querySelector('.buy-n')!,
      q.levels > 0 ? `×${formatNumber(q.levels)}` : amountLabel(amount),
    );
    // Bought up to its cap: the label says MAX and there is no price.
    const maxed = shown.levels === 0 && upgradeMaxed(state, t);
    const label = btn.querySelector<HTMLElement>('.buy-label')!;
    show(label, maxed ? 'MAX' : (label.dataset.label ?? ''));
    show(btn.querySelector('.buy-cost')!, formatNumber(shown.cost));
    setFlag(btn.querySelector('.price')!, 'hidden', shown.levels === 0);
    setFlag(btn.querySelector('.buy-n')!, 'hidden', shown.levels === 0);
    setFlag(btn, 'disabled', !ok);
    show(btn, ok || shown.levels === 0 ? '' : 'Not enough coins', 'title');
  }

  function refresh(state: GameState): void {
    last = state;
    show($('.wallet-coins'), formatNumber(state.coins));
    // New items: an orange square on the Inventory tab and the Accessories sub tab.
    const fresh = newItemIndicator(state.items).count > 0;
    for (const t of [...tabs, ...subTabsOf('inventory')]) {
      if (t.dataset.tab === 'inventory' || t.dataset.sub === 'accessories') {
        if (t.hasAttribute('data-new') !== fresh) t.toggleAttribute('data-new', fresh);
      }
    }
    const sub = currentSub[current];
    if (current === 'shop') {
      if (sub === 'character') refreshShopCharacter(state);
      else if (sub === 'weapons') refreshShopWeapons(state);
      else if (sub === 'companions') refreshShopCompanions(state);
      else if (sub === 'ascend') refreshShopAscend(state);
    } else if (current === 'inventory') {
      if (sub === 'weapons') refreshInventoryWeapons(state);
      else if (sub === 'companions') refreshInventoryCompanion(state);
      else if (sub === 'accessories') gear.refresh(state);
      else if (sub === 'passives') passives.refresh(state);
    }
    syncAmountButtons();
    amountPop.sync(amount);
  }

  /** An amount button shows only while the bulk button next to it does. */
  function syncAmountButtons(): void {
    for (const b of $$('.amount-btn')) {
      const gone = !!((b.nextElementSibling as HTMLElement | null)?.hidden ?? true);
      setFlag(b, 'hidden', gone);
      if (b.parentElement?.classList.contains('bulk')) setFlag(b.parentElement, 'hidden', gone);
    }
  }

  function refreshShopCharacter(state: GameState): void {
    for (const r of CHARACTER_ROWS) {
      const li = $(`li[data-char="${r.id}"]`);
      const st = r.stat(state);
      show(li.querySelector('.char-level')!, formatNumber(r.level(state)));
      show(li.querySelector('.char-now')!, st.now);
      show(li.querySelector('.char-next')!, st.next);
      show(li.querySelector('.char-effect')!, st.effect);
      setBulkButton(li.querySelector<HTMLButtonElement>('[data-act="buy-char"]')!, state, r.target);
    }
  }

  function refreshShopAscend(state: GameState): void {
    show($('.asc-n'), formatNumber(state.ascends));
    show($('.asc-bonus'), ascendBonusText(state.ascends));
    const gate = $('.asc-gate');
    show(gate, ascendGateText(state, stageName(state.best)));
    setClass(gate, 'open', ascendUnlocked(state));
    show($('.asc-price'), formatNumber(ASCEND_COST));
    const btn = $<HTMLButtonElement>('.asc-btn');
    const why = ascendBlockedReason(state);
    setFlag(btn, 'disabled', why !== '');
    show(btn, why, 'title');
  }

  function refreshShopWeapons(state: GameState): void {
    const next = nextWeapon(state);
    const affordable = canBuyWeapon(state);
    for (const li of $$('.shop-list .item')) {
      const i = Number(li.dataset.tier);
      const w = WEAPONS[i];
      const owned = state.weaponLevels[i] >= 1;
      const isNext = i === next;
      const locked = !owned && !isNext;
      // Weapons only show up near their price (game/reveal.ts); hidden ones say nothing.
      setFlag(li, 'hidden', state.revealedWeapons[i] !== true);
      setClass(li, 'locked', locked);
      // Owned weapons show level and damage → next next to their Upgrade
      // button; the others show base damage and price.
      const dmg = li.querySelector('.shop-dmg')!;
      show(dmg, `${formatNumber(w.baseDmg)} base dmg`);
      setFlag(dmg, 'hidden', owned);
      // The next weapon shows its price on the Buy button, the others as text.
      const priceText = li.querySelector('.shop-price-text')!;
      show(priceText, w.price ? `${formatNumber(w.price)} coins` : 'Starter');
      setFlag(priceText, 'hidden', isNext || owned);
      show(li.querySelector('.shop-price')!, formatNumber(w.price));
      setFlag(li.querySelector('.shop-lv')!, 'hidden', !owned);
      setFlag(li.querySelector('.shop-up-dmg')!, 'hidden', !owned);
      const upgrade = li.querySelector<HTMLButtonElement>('.shop-upgrade')!;
      setFlag(upgrade, 'hidden', !owned);
      if (owned) {
        const lvl = state.weaponLevels[i];
        show(li.querySelector('.shop-level')!, formatNumber(lvl));
        show(li.querySelector('.shop-cur')!, formatNumber(weaponDamage(i, lvl)));
        show(li.querySelector('.shop-next')!, formatNumber(weaponDamage(i, lvl + 1)));
        setBulkButton(upgrade, state, { type: 'weapon', tier: i });
      }
      const equipped = i === state.equipped;
      setFlag(li.querySelector('.shop-equipped')!, 'hidden', !(owned && equipped));
      const lockTag = li.querySelector('.shop-locked')!;
      setFlag(lockTag, 'hidden', !locked);
      show(lockTag, locked ? `Buy ${WEAPONS[i - 1].name} first` : '', 'title');
      const buy = li.querySelector<HTMLButtonElement>('.shop-buy')!;
      setFlag(buy, 'hidden', !isNext);
      setFlag(li.querySelector('.shop-compare')!, 'hidden', !isNext);
      if (isNext) showWeaponCompare(li, state, i, show);
      setFlag(buy, 'disabled', isNext && !affordable);
      show(buy, isNext && !affordable ? 'Not enough coins' : '', 'title');
    }
    setFlag($('.shop-more'), 'hidden', hiddenWeaponCount(state) === 0);
  }

  function refreshShopCompanions(state: GameState): void {
    for (const li of $$('.comp-shop .item')) {
      const id = li.dataset.comp as CompanionId;
      const def = COMPANIONS[id];
      const status = companionStatus(state, id);
      const owned = status === 'owned';
      setClass(li, 'locked', status === 'locked');
      setFlag(li.querySelector('.comp-lv')!, 'hidden', !owned);
      setFlag(li.querySelector('.comp-pitch')!, 'hidden', owned);
      setFlag(li.querySelector('.comp-stats')!, 'hidden', !owned);
      const unlock = li.querySelector('.comp-unlock')!;
      show(unlock, companionUnlockText(def));
      setFlag(unlock, 'hidden', status !== 'locked');
      setFlag(li.querySelector('.comp-locked')!, 'hidden', status !== 'locked');
      const buy = li.querySelector<HTMLButtonElement>('.comp-buy')!;
      setFlag(buy, 'hidden', status !== 'offer');
      show(li.querySelector('.comp-price')!, formatNumber(def.price));
      const can = canBuyCompanion(state, id);
      setFlag(buy, 'disabled', !can);
      show(buy, status === 'offer' && !can ? 'Not enough coins' : '', 'title');
      const upgrade = li.querySelector<HTMLButtonElement>('.comp-upgrade')!;
      setFlag(upgrade, 'hidden', !owned);
      if (owned) {
        fillCompanionStats(li, state, id);
        setBulkButton(upgrade, state, { type: 'companion', id });
      }
    }
  }

  /** Equipped weapon the Inventory list is currently ordered for. */
  let invOrderedFor: number | null = null;

  function refreshInventoryWeapons(state: GameState): void {
    // Re-order only when the equipped weapon changes: moves just the rows that must move,
    // so the other rows keep their focus and animations.
    if (state.equipped !== invOrderedFor) {
      invOrderedFor = state.equipped;
      const list = $('.inv-list');
      const rows = new Map($$('.inv-list .item').map((li) => [Number(li.dataset.tier), li]));
      inventoryWeaponOrder(rows.size, state.equipped).forEach((tier, pos) => {
        const li = rows.get(tier)!;
        if (list.children[pos] !== li) list.insertBefore(li, list.children[pos] ?? null);
      });
    }
    let owned = 0;
    for (const li of $$('.inv-list .item')) {
      const i = Number(li.dataset.tier);
      const lvl = state.weaponLevels[i];
      const has = lvl >= 1;
      setFlag(li, 'hidden', !has);
      if (!has) continue;
      owned++;
      const equipped = i === state.equipped;
      show(li.querySelector('.inv-level')!, formatNumber(lvl));
      show(li.querySelector('.inv-dmg')!, formatNumber(weaponDamage(i, lvl)));
      setFlag(li.querySelector('.inv-equipped')!, 'hidden', !equipped);
      setFlag(li.querySelector('.inv-equip')!, 'hidden', equipped);
    }
    setFlag($('.inv-hint'), 'hidden', owned >= WEAPONS.length);
  }

  /** Level, share of the hero's hit and damage (→ next level, if shown) inside `root`. */
  function fillCompanionStats(root: HTMLElement, state: GameState, id: CompanionId): void {
    const def = COMPANIONS[id];
    const level = state.companions[id];
    const q = (sel: string) => root.querySelector<HTMLElement>(sel);
    show(q('.comp-level')!, formatNumber(level));
    show(q('.comp-pct')!, `${+companionPercent(def, level).toFixed(2)}%`);
    const hit = heroDamage(state);
    show(q('.comp-dmg')!, formatNumber(companionDamage(def, level, hit)));
    const next = q('.comp-next');
    if (next) show(next, formatNumber(companionDamage(def, level + 1, hit)));
  }

  function refreshInventoryCompanion(state: GameState): void {
    let owned = 0;
    for (const li of $$('.inv-comp .item')) {
      const id = li.dataset.comp as CompanionId;
      const has = state.companions[id] >= 1;
      setFlag(li, 'hidden', !has);
      if (!has) continue;
      owned++;
      fillCompanionStats(li, state, id);
    }
    setFlag($('.inv-comp-empty'), 'hidden', owned > 0);
    setFlag($('.inv-comp-note'), 'hidden', owned === 0);
  }

  const motionToggle = $<HTMLButtonElement>('.motion-toggle');
  /** The Animations button: "On" (pressed) or "Reduced". */
  function refreshSettings(): void {
    const on = deps.motion.get() === 'on';
    motionToggle.setAttribute('aria-pressed', String(on));
    show(motionToggle, on ? 'On' : 'Reduced');
  }

  for (const t of TABS) if (t.subs.length) selectSub(t.id, currentSub[t.id]);
  select(current);
  refreshSettings();
  return {
    el,
    get focusTarget() {
      return current === 'help' ? helpBtn : selectedTab();
    },
    refresh,
    takeShownItems: gear.takeShown,
    refreshIcons,
    select,
    selectSub,
    refreshSettings,
  };
}
