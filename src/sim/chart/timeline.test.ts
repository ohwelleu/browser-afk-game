import { describe, expect, it } from 'vitest';
import { categorical } from './palette.ts';
import type { PointHover } from './svg.ts';
import { timeline, type TimelineSpec } from './timeline.ts';

const spec = (over: Partial<TimelineSpec> = {}): TimelineSpec => ({
  title: 'Run timeline',
  x: { type: 'linear', kind: 'time', label: 'play time', domain: [0, 1000] },
  stage: [
    { x: 0, y: 1 },
    { x: 400, y: 9 },
    { x: 600, y: 1 },
    { x: 900, y: 5 },
  ],
  lanes: [
    { ...categorical(0), label: 'Buys', events: [{ x: 100, tip: ['Wooden sword'] }] },
    {
      ...categorical(1),
      label: 'Upgrades',
      // Two events 1 s apart land in the same 2px column: one mark, counted in the tooltip.
      events: [
        { x: 200, tip: ['Stick 1→2'] },
        { x: 201, tip: ['Stick 2→3'] },
        { x: 700, tip: ['hp 0→1'] },
      ],
    },
  ],
  waits: [
    { from: 300, to: 500, tip: ['wait a'] },
    { from: 501, to: 540, tip: ['wait b'] },
    { from: 800, to: 820, tip: ['short'] },
  ],
  resets: [{ x: 600, label: '#1' }],
  ...over,
});

describe('timeline chart', () => {
  it('draws the stage line, waits, resets and one tick per 2px column', () => {
    const out = timeline(spec());
    expect(out.svg.match(/class="mark"/g)).toHaveLength(3);
    expect(out.svg.match(/class="reset"/g)).toHaveLength(1);
    expect(out.svg).toContain('>#1</text>');
    // Waits under 30 s aren't drawn.
    expect(out.svg.match(/class="wait"/g)).toHaveLength(2);
    expect(out.svg).toContain('class="line stage-line"');
    expect(out.svg).toContain('>Buys</text>');
    const hover = out.hover as PointHover;
    expect(hover.pts.length / 2).toBe(hover.tips.length);
    expect(hover.tips.some((t) => t[0].includes('2 upgrades') && t.includes('Stick 2→3'))).toBe(
      true,
    );
    expect(hover.tips.some((t) => t[0] === 'wait a')).toBe(true);
    expect(hover.tips.some((t) => t[0] === 'wait b')).toBe(true);
    expect(hover.tips.some((t) => t[0] === 'short')).toBe(false);
    // Lane colours come from the validated categorical slots.
    expect(out.svg).toContain('stroke:var(--s1)');
    expect(out.svg).toContain('stroke:var(--s2)');
  });

  it('escapes labels, refuses a fourth lane, and has an empty state', () => {
    const out = timeline(spec({ resets: [{ x: 10, label: '<b>' }] }));
    expect(out.svg).toContain('&lt;b&gt;');
    const lane = spec().lanes[0];
    expect(() => timeline(spec({ lanes: [lane, lane, lane, lane] }))).toThrow(/at most 3/);
    expect(timeline(spec({ stage: [] })).svg).toContain('No data');
  });
});
