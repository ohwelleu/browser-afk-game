import {
  ITEM_SLOTS,
  ITEM_STATS,
  ITEM_TIER_LABEL,
  ITEMS,
  type ItemSlot,
  type ItemStat,
} from '../game/balance';
import { formatNumber } from '../game/format';
import {
  newItemIndicator,
  sellPrice,
  type Gear,
  type Item,
  type NewItemIndicator,
} from '../game/items';
import type { GameState } from '../game/state';
import { itemIcons } from '../sprites/gear';
import type { SpriteDef } from '../sprites';
import { reducedCss } from '../motion';
import { createShow, setFlag } from './dom';
import { RAINBOW_PERIOD_MS } from './rainbow';

/**
 * Accessories UI (ring, pendant, earring, belt): the slots and the bag (menu → Inventory → Accessories) and
 * the drop toast. Tier frames use existing accents until the palette step
 * picks the C/B/A/S colours.
 */
export const GEAR_STYLES = `
.tier { --_tier: var(--_fg); flex: none; display: grid; place-items: center; width: 40px; height: 40px; border: 3px solid var(--_tier); position: relative; }
.tier img { width: 24px; height: 24px; }
.tc-B { --_tier: var(--_blue); }
.tc-A { --_tier: var(--_green); }
.tc-S { --_tier: var(--_yellow); }
.tier.tc-S::after { content: '✦'; position: absolute; top: -10px; right: -8px; color: var(--_yellow); font-size: 12px; animation: afk-sparkle 0.9s steps(2) infinite; }
/* S and S+: the flowing frame (rainbow.ts) draws the border, so the plain one goes. No glow. */
.tier.tc-S, .tier.tc-SS { border-color: transparent; box-shadow: none; }
.tier .sparkle { position: absolute; top: -13px; right: -10px; font-size: 18px; line-height: 1; animation: afk-sparkle 0.9s steps(2) infinite; pointer-events: none; }
.tier .sparkle + .sparkle { top: auto; right: auto; bottom: -11px; left: -9px; font-size: 14px; animation-delay: -0.45s; }
/* S+ sparkles blink and flow: the blink alone would replace the rainbow's flow animation. */
.tier .sparkle.rainbow { animation: afk-sparkle 0.9s steps(2) infinite, afk-rainbow-flow var(--afk-rainbow-period, ${RAINBOW_PERIOD_MS / 1000}s) ease-in-out infinite; }
.tier .sparkle.rainbow + .sparkle.rainbow { animation-delay: -0.45s, 0s; }
.tier-name.rainbow { color: transparent; }
@keyframes afk-sparkle { 50% { opacity: 0.2; transform: scale(0.6); } }
/* New item indicator. Inventory button: a small orange square (a dot), or, when an unseen item is S tier
   or better than what is worn, a framed yellow count badge. Rows: a small "NEW" tag on the frame.
   Square corners, palette colours, no glow; they blink gently (steps, like the sparkles). */
.icon-btn, .tab, .subtab { position: relative; }
.new-flag { position: absolute; top: -5px; right: -5px; z-index: 1; pointer-events: none; animation: afk-new-blink 1.4s steps(2) infinite; }
.new-flag[hidden] { display: none; }
.new-flag.dot { width: 12px; height: 12px; background: var(--_orange); border: 2px solid var(--_bg); }
.new-flag.badge { min-width: 18px; height: 18px; padding: 0 2px; display: grid; place-items: center; font-size: var(--afk-fs-small, 12px); line-height: 1; font-weight: bold; color: var(--_fg); background: var(--_bg); border: 3px solid var(--_yellow); }
.item .new-mark { position: absolute; top: -7px; left: -7px; z-index: 1; padding: 2px 3px; font-size: 8px; line-height: 1; color: var(--_fg); background: var(--_bg); border: 2px solid var(--_orange); pointer-events: none; animation: afk-new-blink 1.4s steps(2) infinite; }
.item .new-mark[hidden] { display: none; }
/* Menu tab and sub tab: the same orange square in the corner (no layout change). */
.tab[data-new]::after, .subtab[data-new]::after { content: ''; position: absolute; top: 3px; right: 3px; width: 8px; height: 8px; background: var(--_orange); }
@keyframes afk-new-blink { 50% { opacity: 0.5; } }
.tier-name { font-weight: bold; color: var(--_tier, inherit); }
.gear-head { display: flex; align-items: baseline; gap: 8px; margin-top: 1em !important; }
.gear-list .item { min-height: 56px; }
.gear-empty { opacity: 0.6; }
.toast {
  position: absolute;
  left: 50%;
  bottom: 56px;
  transform: translateX(-50%);
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100% - 24px);
  padding: 6px 12px 6px 6px;
  border: 3px solid var(--_fg);
  background: var(--_bg);
  pointer-events: none;
  transition: opacity 0.3s;
}
.toast[hidden] { display: flex; opacity: 0; }
.toast .toast-text { display: grid; }
.toast .toast-reward { color: var(--_yellow); font-weight: bold; }
${reducedCss('.tier.tc-S::after, .tier .sparkle, .tier .sparkle.rainbow, .new-flag, .item .new-mark')} { animation: none; }
${reducedCss('.toast')} { transition: none; }
`;

const STAT_LABEL: Record<ItemStat, (v: number) => string> = {
  damage: (v) => `+${formatNumber(v)} dmg`,
  defence: (v) => `+${formatNumber(v)} def`,
  speed: (v) => `+${pct(v)} speed`,
  itemFind: (v) => `+${pct(v)} item find`,
  crit: (v) => `+${pct(v)} crit`,
};
const pct = (v: number) => `${+(v * 100).toFixed(1)}%`;
const SLOT_NAME: Record<ItemSlot, string> = {
  ring: 'Ring',
  pendant: 'Pendant',
  earring: 'Earring',
  belt: 'Belt',
};

export const itemName = (it: Item) => `${SLOT_NAME[it.slot]} · ${ITEM_TIER_LABEL[it.tier]}`;
/** Class of the name text: S+ is rainbow, S gold (orange ↔ yellow), the other tiers use their `tc-X` colour. */
const nameClass = (it: Item) =>
  it.tier === 'SS' ? 'tier-name rainbow' : it.tier === 'S' ? 'tier-name rainbow gold' : 'tier-name';
export const itemStatsText = (it: Item) =>
  ITEM_STATS.filter((s) => it.stats[s] !== undefined)
    .map((s) => STAT_LABEL[s](it.stats[s]!))
    .join(', ');

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export type GearDeps = { iconUrl(def: SpriteDef): string };

/** Frame + icon for one item (or an empty slot). */
function frame(deps: GearDeps, slot: ItemSlot, it: Item | null, mark = ''): string {
  // S (gold) and S+ (rainbow): flowing frames on ::before. S keeps its ::after sparkle;
  // S+ has two real sparkle elements.
  const cls = !it
    ? 'tier gear-empty'
    : it.tier === 'SS'
      ? 'tier tc-SS rainbow-frame'
      : it.tier === 'S'
        ? 'tier tc-S rainbow-frame gold'
        : `tier tc-${it.tier}`;
  const sparkles =
    it?.tier === 'SS'
      ? '<span class="sparkle rainbow" aria-hidden="true">✦</span><span class="sparkle rainbow" aria-hidden="true">✦</span>'
      : '';
  return `<span class="${cls}"><img alt="" src="${deps.iconUrl(itemIcons[slot])}" />${sparkles}${mark}</span>`;
}

const coinPrice = (coin: string, n: number) =>
  `<span class="price"><img alt="" src="${coin}" /><span>${formatNumber(n)}</span></span>`;

/** Inventory → Accessories markup; `createGearView` fills it. */
export const GEAR_HTML = `
  <h3 class="gear-head">Accessories</h3>
  <ul class="list gear-list gear-slots"></ul>
  <h3 class="gear-head">Bag <span class="note gear-count"></span></h3>
  <ul class="list gear-list gear-bag"></ul>
  <p class="note gear-hint">Rings, pendants, earrings and belts drop from monsters now and then (bosses more often). When the bag is full, new drops are sold.</p>`;

/** Count text of the inventory button badge: one digit, then `9+`. */
export const badgeText = (count: number): string => (count > 9 ? '9+' : String(count));

/** Aria label of the inventory (menu) button, with the number of new items when there are any. */
export const menuButtonLabel = (n: NewItemIndicator): string =>
  n.count ? `Menu, ${n.count} new ${n.count === 1 ? 'item' : 'items'}` : 'Menu';

/**
 * Shows the indicator on the inventory button: nothing, a dot, or (an unseen S tier item or one
 * better than what is worn) a count badge.
 */
export function refreshNewItemFlag(button: HTMLElement, flag: HTMLElement, g: Gear): void {
  const n = newItemIndicator(g);
  const kind = n.count === 0 ? '' : n.strong ? 'badge' : 'dot';
  setFlag(flag, 'hidden', !kind);
  const cls = `new-flag ${kind}`.trim();
  if (flag.className !== cls) flag.className = cls;
  showFlag(flag, kind === 'badge' ? badgeText(n.count) : '');
  const label = menuButtonLabel(n);
  if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
}
const showFlag = createShow();

/**
 * What counts as seen: every bag item that was rendered in Inventory → Accessories while the
 * menu was open (the whole bag list is rendered, scrolled into view or not). The menu takes the
 * list when it closes. An item that drops while the menu is open is rendered too, so it is marked
 * seen at that same close, not before.
 */
export function createSeenTracker() {
  const shown = new Set<number>();
  return {
    show(ids: readonly number[]): void {
      for (const id of ids) shown.add(id);
    },
    /** The ids shown since the last call (then forgotten). */
    take(): number[] {
      const ids = [...shown];
      shown.clear();
      return ids;
    },
  };
}

export type GearView = {
  refresh(state: GameState): void;
  refreshIcons(): void;
  /** Bag item ids rendered since the last call (see `createSeenTracker`). */
  takeShown(): number[];
};

/**
 * Re-renders the slots/bag only when the items change (the menu refreshes
 * every frame while open). Buttons carry `data-act` = item-equip / item-sell /
 * item-unequip and `data-id` / `data-slot` for the menu's click handler.
 */
export function createGearView(
  root: HTMLElement,
  deps: GearDeps & {
    coinUrl(): string;
  },
): GearView {
  const slots = root.querySelector<HTMLElement>('.gear-slots')!;
  const bag = root.querySelector<HTMLElement>('.gear-bag')!;
  const show = createShow();
  const tracker = createSeenTracker();
  let key = '';

  const row = (it: Item | null, slot: ItemSlot, action: string, bagRow = false) => `
    <li class="item"${bagRow && it ? ` data-id="${it.id}"` : ''}>
      ${frame(deps, slot, it, bagRow ? '<span class="new-mark" aria-label="New" hidden>NEW</span>' : '')}
      <div class="item-body">
        <span class="item-name ${it ? `tc-${it.tier}` : ''}"><span class="${it ? nameClass(it) : 'tier-name'}">${it ? esc(itemName(it)) : `${SLOT_NAME[slot]} · empty`}</span></span>
        <span class="item-stats">${it ? `<span>${esc(itemStatsText(it))}</span><span class="note">from ${it.world}.${it.stage}</span>` : ''}</span>
      </div>
      <div class="action">${action}</div>
    </li>`;

  function refresh(s: GameState): void {
    const g = s.items;
    tracker.show(g.bag.map((it) => it.id));
    const bagFull = g.bag.length >= ITEMS.inventorySize;
    const next = JSON.stringify([
      ITEM_SLOTS.map((slot) => g[slot]?.id),
      g.bag.map((i) => i.id),
      bagFull,
    ]);
    show(root.querySelector('.gear-count')!, `${g.bag.length}/${ITEMS.inventorySize}`);
    setFlag(
      root.querySelector('.gear-hint')!,
      'hidden',
      g.bag.length > 0 || ITEM_SLOTS.some((slot) => !!g[slot]),
    );
    if (next === key) {
      syncMarks(g);
      return;
    }
    key = next;
    const coin = deps.coinUrl();
    slots.innerHTML = ITEM_SLOTS.map((slot) => {
      const it = g[slot];
      const btn = it
        ? `<button type="button" data-act="item-unequip" data-slot="${slot}" ${bagFull ? 'disabled title="Bag is full"' : ''}>Unequip</button>`
        : '';
      return row(it, slot, btn);
    }).join('');
    bag.innerHTML = g.bag
      .map((it) =>
        row(
          it,
          it.slot,
          `<button type="button" data-act="item-equip" data-id="${it.id}">Equip</button>` +
            `<button type="button" data-act="item-sell" data-id="${it.id}">Sell ${coinPrice(coin, sellPrice(it))}</button>`,
          true,
        ),
      )
      .join('');
    syncMarks(g);
  }

  /** The "new" tag shows on the bag rows whose item is unseen; toggled in place (no rebuild, so focus stays). */
  function syncMarks(g: Gear): void {
    for (const li of bag.querySelectorAll<HTMLElement>('li[data-id]')) {
      const mark = li.querySelector<HTMLElement>('.new-mark');
      if (mark) setFlag(mark, 'hidden', !g.unseen.includes(Number(li.dataset.id)));
    }
  }

  return {
    refresh,
    takeShown: tracker.take,
    refreshIcons() {
      key = ''; // icons are baked into the markup: rebuild on the next refresh
    },
  };
}

/** Drop toast: item icon in its tier frame, name and stats; S flows gold, S+ rainbow. */
export function createToast(box: HTMLElement, deps: GearDeps, ms = 3000) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.hidden = true;
  box.append(el);
  let timer = 0;
  return {
    show(it: Item, soldFor: number, reward?: number) {
      const line = soldFor
        ? `Bag full: sold for ${formatNumber(soldFor)} coins`
        : esc(itemStatsText(it));
      const head = reward ? `<span class="toast-reward">World ${reward} reward!</span>` : '';
      el.innerHTML = `${frame(deps, it.slot, it)}<span class="toast-text">${head}<span class="tc-${it.tier}"><b class="${nameClass(it)}">${esc(itemName(it))}</b></span><span>${line}</span></span>`;
      el.hidden = false;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (el.hidden = true), ms);
    },
    destroy() {
      window.clearTimeout(timer);
      el.remove();
    },
  };
}
