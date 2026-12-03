import { afterEach, describe, expect, it, vi } from 'vitest';
import { synthTrack } from './sequencer';
import { FADE, fadeOut, QUICK_FADE } from './track';

/** A just-enough AudioContext: records the output gain's automation and disconnects. */
function fakeCtx() {
  const ramps: { value: number; time: number }[] = [];
  const param = {
    value: 1,
    setValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: (value: number, time: number) => ramps.push({ value, time }),
  };
  const gain = { gain: param, connect: vi.fn(), disconnect: vi.fn() };
  const ctx = { currentTime: 10, createGain: () => gain } as unknown as AudioContext;
  return { ctx, gain, ramps };
}

afterEach(() => vi.useRealTimers());

describe('fadeOut', () => {
  it('fades over the crossfade time by default', () => {
    const { ctx, gain, ramps } = fakeCtx();
    expect(fadeOut(ctx, gain as unknown as GainNode)).toBe(10 + FADE);
    expect(ramps[ramps.length - 1]).toEqual({ value: 0, time: 10 + FADE });
  });

  it('can fade almost at once, and disconnects after the tail', () => {
    vi.useFakeTimers();
    const { ctx, gain, ramps } = fakeCtx();
    expect(fadeOut(ctx, gain as unknown as GainNode, 3, QUICK_FADE)).toBe(10 + QUICK_FADE);
    expect(ramps[ramps.length - 1]).toEqual({ value: 0, time: 10 + QUICK_FADE });
    vi.advanceTimersByTime(2999);
    expect(gain.disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(gain.disconnect).toHaveBeenCalledOnce();
  });
});

describe('stopping a synth track', () => {
  it('silences notes scheduled ahead within the requested fade, and stops scheduling', () => {
    vi.useFakeTimers();
    const { ctx, ramps } = fakeCtx();
    const step = vi.fn();
    const stop = vi.fn();
    const handle = synthTrack('t', {
      bpm: 120,
      stepsPerBeat: 4,
      steps: 16,
      setup: () => ({ step, stop }),
    }).play(ctx, {} as AudioNode);
    handle.stop(QUICK_FADE);
    expect(ramps[ramps.length - 1]).toEqual({ value: 0, time: 10 + QUICK_FADE });
    expect(stop).toHaveBeenCalledWith(10 + QUICK_FADE);
    const calls = step.mock.calls.length;
    vi.advanceTimersByTime(500);
    expect(step.mock.calls.length).toBe(calls);
  });

  it('keeps the crossfade when no fade is given', () => {
    const { ctx, ramps } = fakeCtx();
    const handle = synthTrack('t', {
      bpm: 120,
      stepsPerBeat: 4,
      steps: 16,
      setup: () => ({ step: vi.fn() }),
    }).play(ctx, {} as AudioNode);
    handle.stop();
    expect(ramps[ramps.length - 1]).toEqual({ value: 0, time: 10 + FADE });
  });
});
