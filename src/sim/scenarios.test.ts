import { describe, expect, it } from 'vitest';
import { ITEMS } from '../game/balance';
import {
  DROP_KEYS,
  itemSummaryMarkdown,
  itemVariants,
  REFERENCE_BOT,
  simulate,
  toReportInput,
} from './index';
import { buildReport } from './report-html';

describe('item scenarios', () => {
  it('are the reference player with each equip policy, plus unlucky and lucky drops', () => {
    const vs = itemVariants();
    expect(vs.map((v) => v.id)).toEqual([
      'items-never',
      'items-game',
      'items-power',
      'items-tier',
      'items-first',
      'items-power-unlucky',
      'items-power-lucky',
    ]);
    expect(vs.every((v) => v.bot === REFERENCE_BOT && v.group === 'items')).toBe(true);
    const lucky = vs.find((v) => v.id === 'items-power-lucky')!;
    expect(Object.keys(lucky.tuning!)).toEqual(DROP_KEYS);
    expect(lucky.tuning!['items.dropChance.mob']).toBe(ITEMS.dropChance.mob * 2);
    expect(vs.find((v) => v.id === 'items-power-unlucky')!.tuning!['items.dropChance.boss']).toBe(
      ITEMS.dropChance.boss / 2,
    );
  });

  it('simulate applies the tuning for one run only and records it', () => {
    const before = ITEMS.dropChance.mob;
    const lucky = itemVariants().find((v) => v.id === 'items-power-lucky')!;
    const r = simulate({
      bot: lucky.bot,
      id: lucky.id,
      over: lucky.over,
      tuning: lucky.tuning,
      duration: '20m',
    });
    expect(ITEMS.dropChance.mob).toBe(before);
    expect(r.meta.bot).toBe('items-power-lucky');
    expect(r.meta.tuning).toEqual(lucky.tuning);
    expect(r.meta.spec?.equip).toBe('power');
    // Double the drop chance, same seed: more drops than the normal run.
    const normal = simulate({
      bot: lucky.bot,
      id: 'items-power',
      over: lucky.over,
      duration: '20m',
    });
    expect(r.drops.length).toBeGreaterThan(normal.drops.length);
    expect(() => simulate({ tuning: { 'items.dropChanse.mob': 1 } })).toThrow(/Unknown tuning key/);
    expect(ITEMS.dropChance.mob).toBe(before);
  });

  it('item tables and the finish card', () => {
    const runs = itemVariants()
      .slice(0, 3)
      .map((v) =>
        simulate({ bot: v.bot, id: v.id, over: v.over, tuning: v.tuning, duration: '15m' }),
      );
    const md = itemSummaryMarkdown(runs, { 'items-never': 'never equips' }, 'items-power');
    expect(md).toContain('- `items-never`: never equips');
    expect(md).toContain('| Policy | Seed | Time to finish | Drops | Item equips | S tier items |');
    expect(md).toMatch(/\| items-never \| 1 \| not finished \(0\/5\) \| \d+ \| 0 \|/);
    expect(md).toContain('vs `items-power`');
    const html = buildReport(toReportInput(runs, { name: 'items' }));
    expect(html).toContain('id="finish"');
    expect(html).toContain('Time to finish the game');
    expect(html).toContain('Power over play time');
  });
});
