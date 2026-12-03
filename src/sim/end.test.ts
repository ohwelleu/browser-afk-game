import { describe, expect, it } from 'vitest';
import { ASCEND_COST, ASCEND_GATE_LEVEL } from '../game/balance';
import { newProgress } from '../game/state';
import {
  BOT_SPECS,
  END_ASCENDS,
  makeBot,
  parseDuration,
  runScenario,
  simulate,
  summaryMarkdown,
  toReportInput,
  type ResolvedRun,
} from './index';
import { stageOf } from './power';
import { buildReport } from './report-html';

const atGate = () => {
  const { world, stage } = stageOf(ASCEND_GATE_LEVEL);
  return { ...newProgress(5), world, stage, best: ASCEND_GATE_LEVEL, coins: ASCEND_COST };
};

const asapRun = (over: Partial<ResolvedRun> = {}): ResolvedRun => ({
  bot: makeBot(BOT_SPECS['idle-greedy-asap']),
  seed: 5,
  durationTicks: parseDuration('6h'),
  sampleTicks: parseDuration('60s'),
  start: atGate(),
  ...over,
});

describe('end of the game: the last ascend', () => {
  it('finishes the run at the ascend that reaches `untilAscends`', () => {
    const r = runScenario(asapRun({ untilAscends: 1 }));
    expect(r.end).toEqual({ reason: 'finished', t: 0 });
    expect(r.ascends).toEqual([
      { n: 1, tick: 0, t: 0, segmentT: 0, best: ASCEND_GATE_LEVEL, coins: ASCEND_COST },
    ]);
    expect(r.actions.filter((a) => a.kind === 'ascend')).toHaveLength(1);
  });

  it('keeps one play clock across ascends (the state restarts its own ticks)', () => {
    const r = runScenario(asapRun({ untilAscends: 2 }));
    expect(r.end.reason).toBe('finished');
    expect(r.ascends.map((a) => a.n)).toEqual([1, 2]);
    expect(r.ascends[1].segmentT).toBeGreaterThan(60);
    expect(r.ascends[1].t).toBeCloseTo(r.ascends[0].t + r.ascends[1].segmentT);
    expect(r.end.t).toBe(r.ascends[1].t);
    // The last sample is the run as it ended (before the last reset), not a fresh stick.
    const last = r.samples[r.samples.length - 1];
    expect(last.tick).toBe(r.ascends[1].tick);
    expect(last.best).toBe(r.ascends[1].best);
    expect(last.ascends).toBe(1);
    expect(r.totals.ticks).toBe(r.ascends[1].tick);
    for (let i = 1; i < r.samples.length; i++) {
      expect(r.samples[i].tick).toBeGreaterThan(r.samples[i - 1].tick);
    }
    // The best-stage log drops to 1.1 exactly at each ascend, then only climbs within a segment.
    for (const a of r.ascends) {
      expect(r.bestLog).toContainEqual({ tick: a.tick, t: a.t, best: 1 });
    }
    // The second segment starts over at 1.1, so `best` drops back once.
    expect(r.samples.some((s, i) => i > 0 && s.best < r.samples[i - 1].best)).toBe(true);
  });

  it('stops at the time cap when the bot never gets there, and 0 means "cap only"', () => {
    const idle = simulate({ bot: 'idle', duration: '10m' });
    expect(idle.meta.untilAscends).toBe(END_ASCENDS);
    expect(idle.end).toEqual({ reason: 'cap', t: 600 });
    const off = runScenario(asapRun({ untilAscends: 0, durationTicks: parseDuration('1m') }));
    expect(off.end.reason).toBe('cap');
    expect(off.ascends.length).toBe(1);
  });
});

describe('a short simulation per bot', () => {
  const runs = Object.keys(BOT_SPECS).map((bot) => simulate({ bot, seed: 2, duration: '20m' }));

  it('is deterministic: same seed, same JSON', () => {
    for (const r of runs) {
      expect(JSON.stringify(simulate({ bot: r.meta.bot, seed: 2, duration: '20m' }))).toBe(
        JSON.stringify(r),
      );
    }
  });

  it('logs purchases, waits and drops consistently', () => {
    for (const r of runs) {
      expect(r.totals.spent).toBe(r.purchases.reduce((n, p) => n + p.cost, 0));
      for (const w of r.waits) {
        expect(w.endTick).toBeGreaterThanOrEqual(w.tick);
        // Nothing is bought while waiting.
        expect(r.purchases.some((p) => p.tick > w.tick && p.tick < w.endTick)).toBe(false);
      }
      for (let i = 1; i < r.waits.length; i++)
        expect(r.waits[i].tick).toBeGreaterThanOrEqual(r.waits[i - 1].endTick);
      expect(r.drops.length).toBe(Object.values(r.totals.drops).reduce((a, b) => a + b, 0));
      if (BOT_SPECS[r.meta.bot].buy !== 'none') {
        expect(r.purchases.length).toBeGreaterThan(20);
        expect(r.waits.length).toBeGreaterThan(0);
      }
    }
  });

  it('feeds summary.md and the report timeline', () => {
    const md = summaryMarkdown('Test', ['a setting'], runs, [
      { bot: 'x', seed: 9, error: 'boom | bang' },
    ]);
    const lines = md.split('\n').filter((l) => l.startsWith('|'));
    // Every table row has as many cells as its header.
    const cells = (l: string) => l.split(/(?<!\\)\|/).length;
    const header = lines[0];
    expect(lines.slice(1, runs.length + 3).every((l) => cells(l) === cells(header))).toBe(true);
    expect(md).toContain('**error**: boom \\| bang');
    expect(md).toContain('| idle-greedy | 2 |');

    const html = buildReport(toReportInput(runs, { name: 'Test' }));
    expect(html).toContain('id="timeline"');
    expect(html).toContain('Run timeline, idle-greedy, seed 2');
    expect(html).toContain('class="wait"');
    expect(html).toContain('class="mark"');
  });
});
