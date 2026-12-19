import { describe, expect, it } from 'vitest';
import { newGear, type Gear, type Item } from '../game/items';
import { badgeText, GEAR_STYLES, refreshNewItemFlag } from './gear';

describe('GEAR_STYLES', () => {
  it('has no glow on S or S+ frames', () => {
    expect(GEAR_STYLES).not.toMatch(/box-shadow: 0 0 \d+px/);
    expect(GEAR_STYLES).toContain(
      '.tier.tc-S, .tier.tc-SS { border-color: transparent; box-shadow: none; }',
    );
  });

  it('keeps the sparkles, still on Reduced', () => {
    expect(GEAR_STYLES).toContain(".tier.tc-S::after { content: '✦'");
    expect(GEAR_STYLES).toMatch(/\.motion-reduced \.tier\.tc-S::after[^{]*\{ animation: none; \}/);
  });
});

describe('new item indicator on the inventory button', () => {
  const gear = (bag: Item[], unseen: number[]): Gear => ({ ...newGear(0), bag, unseen });
  const mk = (id: number, tier: Item['tier']): Item => ({
    id,
    slot: 'ring',
    tier,
    world: 1,
    stage: 1,
    stats: { damage: 1 },
  });
  /** The little of an element that `refreshNewItemFlag` touches. */
  const fake = () => {
    const attrs = new Map<string, string>();
    return {
      hidden: true,
      className: 'new-flag',
      textContent: '',
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => void attrs.set(k, v),
    };
  };
  const run = (g: Gear) => {
    const button = fake();
    const flag = fake();
    refreshNewItemFlag(button as never, flag as never, g);
    return { button, flag };
  };

  it('shows nothing when no item is new', () => {
    const { button, flag } = run(gear([mk(1, 'C')], []));
    expect(flag.hidden).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Menu');
  });

  it('shows a dot for a new item that is not an upgrade', () => {
    const g = { ...gear([mk(1, 'C')], [1]), ring: { ...mk(9, 'B') } };
    const { button, flag } = run(g);
    expect(flag.hidden).toBe(false);
    expect(flag.className).toBe('new-flag dot');
    expect(flag.textContent).toBe('');
    expect(button.getAttribute('aria-label')).toBe('Menu, 1 new item');
  });

  it('shows the count badge for S tier or an upgrade, capped at 9+', () => {
    const one = run(gear([mk(1, 'S')], [1]));
    expect(one.flag.className).toBe('new-flag badge');
    expect(one.flag.textContent).toBe('1');
    const bag = Array.from({ length: 12 }, (_, i) => mk(i + 1, 'C'));
    const many = run(
      gear(
        bag,
        bag.map((b) => b.id),
      ),
    );
    expect(many.flag.textContent).toBe('9+');
    expect(many.button.getAttribute('aria-label')).toBe('Menu, 12 new items');
    expect(badgeText(3)).toBe('3');
  });

  it('is still when animations are reduced, and has no glow', () => {
    expect(GEAR_STYLES).toMatch(
      /\.motion-reduced \.new-flag[^{]*\.new-mark[^{]*\{ animation: none; \}/,
    );
    expect(GEAR_STYLES).not.toMatch(/\.new-(flag|mark)[^}]*(box-shadow|text-shadow|drop-shadow)/);
  });
});
