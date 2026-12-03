import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runInWorker, runPool } from './pool.ts';

const out = mkdtempSync(join(tmpdir(), 'afk-overnight-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('worker pool', () => {
  it('a failed run comes back as an error and the others still run', async () => {
    const seen: [number, boolean][] = [];
    await runPool(
      [1, 2, 3, 4],
      2,
      async (n) => {
        if (n === 2) return { ok: false };
        return { ok: true };
      },
      (n, r) => seen.push([n, r.ok]),
    );
    expect(seen.sort()).toEqual([
      [1, true],
      [2, false],
      [3, true],
      [4, true],
    ]);
  });

  it('a worker that crashes (bad bundle) is reported, not thrown', async () => {
    const r = await runInWorker({
      bundle: join(out, 'missing.mjs'),
      file: join(out, 'x.json'),
      opts: {},
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/missing\.mjs|Cannot find/);
  });
});

describe('npm run sim:overnight', () => {
  it(
    'runs every bot × seed and writes runs, progress.log, summary.md and report.html',
    { timeout: 120_000 },
    () => {
      const res = spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          '--no-warnings=ExperimentalWarning',
          'scripts/sim/overnight.ts',
          '--set',
          'bots',
          '--bots',
          'idle,idle-greedy-asap',
          '--seeds',
          '2',
          '--cap',
          '20m',
          '--workers',
          '2',
          '--out',
          out,
        ],
        { encoding: 'utf8' },
      );
      expect(res.stderr).toBe('');
      expect(res.status).toBe(0);
      const [dir] = readdirSync(out).filter((d) => d.startsWith('overnight-'));
      const base = join(out, dir);
      expect(readdirSync(join(base, 'runs')).sort()).toEqual([
        'idle-greedy-asap-seed1.json',
        'idle-greedy-asap-seed2.json',
        'idle-seed1.json',
        'idle-seed2.json',
      ]);
      const log = readFileSync(join(base, 'progress.log'), 'utf8');
      expect(log).toMatch(/start · 4 runs/);
      expect(log).toMatch(/done · 4 ok, 0 failed/);
      const md = readFileSync(join(base, 'summary.md'), 'utf8');
      expect(md).toContain('| idle | 1 | not finished (0/5)');
      expect(existsSync(join(base, 'report.html'))).toBe(true);
      const run = JSON.parse(readFileSync(join(base, 'runs', 'idle-seed1.json'), 'utf8'));
      expect(run.meta).toMatchObject({ bot: 'idle', seed: 1, untilAscends: 5 });
    },
  );

  it(
    'runs the item scenarios over the same seeds, with their own tables and report',
    { timeout: 120_000 },
    () => {
      const dir = join(out, 'items');
      const res = spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          '--no-warnings=ExperimentalWarning',
          'scripts/sim/overnight.ts',
          '--set',
          'items',
          '--seeds',
          '1',
          '--seed',
          '4',
          '--cap',
          '15m',
          '--out',
          dir,
        ],
        { encoding: 'utf8' },
      );
      expect(res.stderr).toBe('');
      expect(res.status).toBe(0);
      const [stampDir] = readdirSync(dir);
      const base = join(dir, stampDir);
      expect(readdirSync(join(base, 'runs')).sort()).toEqual(
        ['first', 'game', 'never', 'power', 'power-lucky', 'power-unlucky', 'tier']
          .map((p) => `items-${p}-seed4.json`)
          .sort(),
      );
      const md = readFileSync(join(base, 'summary.md'), 'utf8');
      expect(md).toContain('## Item scenarios');
      expect(md).toContain('| items-tier | 4 |');
      expect(existsSync(join(base, 'report-items.html'))).toBe(true);
      expect(existsSync(join(base, 'report.html'))).toBe(false);
      const lucky = JSON.parse(
        readFileSync(join(base, 'runs', 'items-power-lucky-seed4.json'), 'utf8'),
      );
      expect(lucky.meta.spec.equip).toBe('power');
      expect(lucky.meta.tuning['items.dropChance.mob']).toBe(0.01);
    },
  );

  it('refuses an unknown bot before running anything', { timeout: 60_000 }, () => {
    const res = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings=ExperimentalWarning',
        'scripts/sim/overnight.ts',
        '--bots',
        'nope',
        '--out',
        out,
      ],
      { encoding: 'utf8' },
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Unknown bot "nope"');
  });
});
