/**
 * The one adapter from run results (`types.ts`) to the report's input
 * (`chart/data.ts`). Runs are grouped into variants by `meta.bot`, in the
 * order they first appear.
 */
import type { ReportInput, ReportRun, ReportScenario, SpendKind } from './chart/data';
import type { RunResult } from './types';

const SPEND_OF: Record<string, SpendKind> = {
  weaponUpgrade: 'weaponUpgrade',
  weaponBuy: 'weaponBuy',
  character: 'character',
  companion: 'companion',
};

/** One run, as the charts read it. */
export function toReportRun(r: RunResult): ReportRun {
  // Cumulative spend per kind at each sample, from the purchase log.
  const spent: Partial<Record<SpendKind, number>> = {};
  let p = 0;
  const samples = r.samples.map((s) => {
    for (; p < r.purchases.length && r.purchases[p].tick <= s.tick; p++) {
      const k = SPEND_OF[r.purchases[p].kind];
      if (k) spent[k] = (spent[k] ?? 0) + r.purchases[p].cost;
    }
    return {
      t: s.t,
      level: s.level,
      best: s.best,
      coins: s.coins,
      incomePerMin: s.incomePerMin,
      spentTotal: s.spent,
      spent: { ...spent },
      dpsEff: s.dpsEff,
      mobHp: s.mobHp,
      ttk: s.ttk,
      ttd: s.ttd,
      kills: s.kills,
      deaths: s.deaths,
      ascends: s.ascends,
      drops: { ...s.drops },
    };
  });
  return {
    seed: r.meta.seed,
    samples,
    milestones: r.milestones.map((m) => ({ level: m.level, t: m.t })),
    purchases: r.purchases.map((x) => ({
      t: x.t,
      kind: x.kind,
      target: x.target,
      levelFrom: x.levelFrom,
      levelTo: x.levelTo,
      cost: x.cost,
      coinsBefore: x.coinsBefore,
      coinsAfter: x.coinsAfter,
      level: x.level,
    })),
    ascends: r.ascends.map((a) => ({ t: a.t, level: a.best })),
    waits: r.waits.map((w) => ({ t: w.t, end: w.endT, target: w.target, cost: w.cost })),
    actions: r.actions
      .filter((a) => (a.kind === 'equip' && a.item) || a.kind === 'pick')
      .map((a) => ({ t: a.t, kind: a.kind, target: a.target })),
    bestLog: r.bestLog.map((b) => ({ t: b.t, best: b.best })),
    end: { ...r.end },
  };
}

/**
 * Report input for a set of runs. `labels` names variants (default: the bot
 * id); `bots` and `tuning` go into the header tables.
 */
export function toReportInput(
  results: RunResult[],
  scenario: Omit<ReportScenario, 'duration'> & { duration?: ReportScenario['duration'] },
  labels: Record<string, string> = {},
): ReportInput {
  const byBot = new Map<string, RunResult[]>();
  for (const r of results) byBot.set(r.meta.bot, [...(byBot.get(r.meta.bot) ?? []), r]);
  const duration =
    scenario.duration ?? Math.max(0, ...results.map((r) => r.meta.durationTicks / 60));
  return {
    scenario: {
      gameVersion: results[0]?.meta.version,
      runs: Math.max(0, ...[...byBot.values()].map((rs) => rs.length)),
      ...scenario,
      duration,
    },
    variants: [...byBot].map(([id, runs]) => ({
      id,
      label: labels[id] ?? id,
      bot: id,
      runs: runs.map(toReportRun),
    })),
  };
}
