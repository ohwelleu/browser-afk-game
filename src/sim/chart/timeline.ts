/**
 * Timeline of one run: when the player buys, upgrades and waits.
 *
 * - top panel: the best stage reached (step line, neutral ink), with waiting
 *   periods as a light wash behind it and every reset (ascend) as a dashed
 *   vertical line through the whole chart;
 * - under it, one lane per kind of event (at most three: the all-pairs
 *   validated colour slots), a 2px tick per event. Events closer than 2px are
 *   one mark, and its tooltip counts them.
 *
 * Hover is the nearest-point layer (marks and wide waits), like the dot chart.
 */
import { esc, fmtDuration, fmtStage } from './format.ts';
import { MAX_SCATTER_GROUPS, type SeriesStyle } from './palette.ts';
import {
  axisTitles,
  buildAxis,
  emptyChart,
  r2,
  svgOpen,
  xAxis,
  yAxis,
  type AxisSpec,
  type ChartOut,
  type Margin,
  type PointHover,
  type Size,
} from './svg.ts';

export interface TimelineEvent {
  x: number;
  /** Tooltip lines (no header: the time is added). */
  tip: string[];
}

export interface TimelineLane extends SeriesStyle {
  label: string;
  events: TimelineEvent[];
}

export interface TimelineSpec {
  title: string;
  width?: number;
  /** Time axis (play seconds). Linear only: a wait's width is its length. */
  x: AxisSpec;
  /** Best stage over time, as step points. */
  stage: { x: number; y: number }[];
  lanes: TimelineLane[];
  waits: { from: number; to: number; tip: string[] }[];
  resets: { x: number; label: string }[];
  emptyText?: string;
}

const PLOT_H = 190;
const LANE_H = 18;
/** Waits at least this wide (px) get a hover point; thinner ones are only drawn. */
const WAIT_TIP_PX = 6;
/** Tooltip lines kept per merged mark. */
const TIP_EVENTS = 3;

export function timeline(spec: TimelineSpec): ChartOut {
  if (spec.lanes.length > MAX_SCATTER_GROUPS)
    throw new Error(`timeline: at most ${MAX_SCATTER_GROUPS} lanes`);
  const m: Margin = { top: 28, right: 16, bottom: 34, left: 76 };
  const lanesTop = m.top + PLOT_H + 10;
  const size: Size = {
    width: spec.width ?? 720,
    height: lanesTop + spec.lanes.length * LANE_H + 4 + m.bottom,
  };
  const plotBottom = m.top + PLOT_H;
  const xs = [
    ...spec.stage.map((p) => p.x),
    ...spec.lanes.flatMap((l) => l.events.map((e) => e.x)),
    ...spec.waits.flatMap((w) => [w.from, w.to]),
    ...spec.resets.map((r) => r.x),
  ].filter(Number.isFinite);
  if (spec.stage.length === 0 || xs.length === 0)
    return emptyChart(spec.title, size, m, spec.emptyText);

  const X = buildAxis(
    { ...spec.x, type: 'linear', zero: true },
    xs,
    [m.left, size.width - m.right],
    6,
  );
  const Y = buildAxis(
    { type: 'linear', kind: 'stage', label: 'Best stage', zero: false },
    spec.stage.map((p) => p.y),
    [plotBottom, m.top],
    4,
  );
  const [x0, x1] = X.scale.domain;
  const sx = (v: number) => X.scale(Math.min(x1, Math.max(x0, v)));
  const hover: PointHover = { pts: [], tips: [] };
  const chartBottom = lanesTop + spec.lanes.length * LANE_H;

  let body = yAxis(Y.scale, Y.ticks, 'stage', m, size);
  body += xAxis(X.scale, X.ticks, 'time', m, size);
  body += axisTitles(m, size, spec.x.label, 'Best stage');

  // Waits: merged when they touch (under 1px apart), drawn behind everything.
  const waits = [...spec.waits].sort((a, b) => a.from - b.from);
  const merged: { a: number; b: number; tips: string[][]; total: number }[] = [];
  for (const w of waits) {
    const a = sx(w.from);
    const b = sx(w.to);
    const last = merged[merged.length - 1];
    if (last && a - last.b < 1) {
      last.b = Math.max(last.b, b);
      last.tips.push(w.tip);
      last.total += w.to - w.from;
    } else merged.push({ a, b, tips: [w.tip], total: w.to - w.from });
  }
  for (const g of merged) {
    const w = Math.max(0.5, g.b - g.a);
    body += `<rect class="wait" x="${r2(g.a)}" y="${m.top}" width="${r2(w)}" height="${PLOT_H}"/>`;
    if (w >= WAIT_TIP_PX) {
      hover.pts.push(r2(g.a + w / 2), r2(m.top + 10));
      hover.tips.push(
        g.tips.length === 1
          ? g.tips[0]
          : [
              `${g.tips.length} waits in a row`,
              `${fmtDuration(g.total)}  waiting in all`,
              ...g.tips[0].slice(1),
            ],
      );
    }
  }

  // Resets: a dashed line through the plot and the lanes, labelled on top.
  for (const r of spec.resets) {
    const x = r2(sx(r.x));
    body += `<line class="reset" x1="${x}" x2="${x}" y1="${m.top}" y2="${chartBottom}"/>`;
    body += `<text class="label" x="${x}" y="${m.top - 2}" text-anchor="middle">${esc(r.label)}</text>`;
  }

  // Best stage: neutral step line (the lanes carry the colours).
  const pts = [...spec.stage].sort((a, b) => a.x - b.x);
  let d = '';
  pts.forEach((p, i) => {
    const X0 = r2(sx(p.x));
    const Y0 = r2(Y.scale(p.y));
    d += i === 0 ? `M${X0} ${Y0}` : `H${X0}V${Y0}`;
  });
  d += `H${r2(sx(x1))}`;
  body += `<path class="line stage-line" d="${d}"/>`;

  // Lanes: label on the left, one 2px tick per event (merged per 2px column).
  spec.lanes.forEach((lane, i) => {
    const cy = lanesTop + i * LANE_H + LANE_H / 2;
    body += `<line class="grid" x1="${m.left}" x2="${size.width - m.right}" y1="${r2(cy)}" y2="${r2(cy)}"/>`;
    body += `<text class="tick" x="${m.left - 6}" y="${r2(cy)}" text-anchor="end" dominant-baseline="middle">${esc(lane.label)}</text>`;
    const cols = new Map<number, TimelineEvent[]>();
    for (const e of [...lane.events].sort((a, b) => a.x - b.x)) {
      if (!Number.isFinite(e.x)) continue;
      const col = Math.round(sx(e.x) / 2);
      cols.set(col, [...(cols.get(col) ?? []), e]);
    }
    for (const [col, evs] of cols) {
      const x = r2(col * 2);
      body += `<line class="mark" x1="${x}" x2="${x}" y1="${r2(cy - LANE_H / 2 + 3)}" y2="${r2(cy + LANE_H / 2 - 3)}" style="stroke:${lane.color}"/>`;
      hover.pts.push(x, r2(cy));
      const head =
        evs.length === 1
          ? fmtDuration(evs[0].x)
          : `${fmtDuration(evs[0].x)} – ${fmtDuration(evs[evs.length - 1].x)} · ${evs.length} ${lane.label.toLowerCase()}`;
      hover.tips.push([
        head,
        ...evs.slice(0, TIP_EVENTS).flatMap((e) => e.tip),
        ...(evs.length > TIP_EVENTS ? [`…and ${evs.length - TIP_EVENTS} more`] : []),
      ]);
    }
  });

  body += `<circle class="pt-focus" r="7" visibility="hidden"/>`;
  return { svg: `${svgOpen(size, spec.title, 'has-phover')}${body}</svg>`, hover };
}

/** Stage label for tooltips. */
export const stageTip = (level: number | undefined): string =>
  level === undefined ? '' : `stage ${fmtStage(level)}`;
