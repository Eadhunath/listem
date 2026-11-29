import { describe, expect, it } from 'vitest';
import {
  acceptedTypos,
  fmtClock,
  fmtGap,
  fmtTime,
  gapStats,
  nameWidth,
  paceGraph,
  shareText,
  shareUrl,
  stepPath,
} from './results';
import type { RunResult } from './types';

const run: RunResult = {
  quizId: 'india/states',
  quizTitle: 'india states',
  mode: 'hard',
  scope: 'all',
  total: 4,
  elapsedMs: 102_400,
  gaveUp: true,
  named: [
    { id: 'goa', t: 2_000 },
    { id: 'kerala', t: 2_500 },
    { id: 'mizoram', t: 43_500 },
  ],
  missed: ['delhi'],
};

describe('formatting', () => {
  it('formats m:ss.t, truncating', () => {
    expect(fmtTime(0)).toBe('0:00.0');
    expect(fmtTime(102_499)).toBe('1:42.4');
    expect(fmtTime(3_599_999)).toBe('59:59.9');
  });
  it('formats m:ss', () => {
    expect(fmtClock(59_999)).toBe('0:59');
    expect(fmtClock(102_400)).toBe('1:42');
  });
  it('formats gaps', () => {
    expect(fmtGap(800)).toBe('0.8s');
    expect(fmtGap(41_200)).toBe('41s');
    expect(fmtGap(125_000)).toBe('2:05');
  });
  it('never rolls a gap over into the next unit', () => {
    expect(fmtGap(9_950)).toBe('9.9s');
    expect(fmtGap(10_000)).toBe('10s');
    expect(fmtGap(59_600)).toBe('59s');
    expect(fmtGap(60_000)).toBe('1:00');
  });
  it('builds share text', () => {
    expect(shareText(run, 'https://x.dev/india/states#hard/all')).toBe(
      'listem · india states · hard · 3/4 · 1:42\nhttps://x.dev/india/states#hard/all',
    );
  });
  it('builds an explicit share url', () => {
    expect(shareUrl('https://x.dev', run, true)).toBe('https://x.dev/india/states#hard/all');
    expect(shareUrl('https://x.dev', { ...run, mode: 'easy', scope: 'states' }, true)).toBe('https://x.dev/india/states#easy');
    expect(shareUrl('https://x.dev', run, false)).toBe('https://x.dev/india/states#hard');
  });
});

describe('gapStats', () => {
  it('is null when nothing was named', () => {
    expect(gapStats([])).toBeNull();
  });
  it('measures the first gap from the start', () => {
    expect(gapStats(run.named)).toEqual({ fastest: 500, longest: 41_000, longestBefore: 'mizoram', avg: 14_500 });
    expect(gapStats([{ id: 'goa', t: 3_000 }])).toEqual({ fastest: 3_000, longest: 3_000, longestBefore: 'goa', avg: 3_000 });
  });
});

describe('acceptedTypos', () => {
  it('lists only typo-accepted names, in order, trimmed', () => {
    expect(acceptedTypos(run.named)).toEqual([]);
    expect(
      acceptedTypos([
        { id: 'goa', t: 1 },
        { id: 'mizoram', t: 2, typed: 'mizorm ' },
        { id: 'kerala', t: 3, typed: '' },
        { id: 'assam', t: 4, typed: 'asam' },
      ]),
    ).toEqual([
      { id: 'mizoram', typed: 'mizorm' },
      { id: 'assam', typed: 'asam' },
    ]);
  });
  it('is not part of the share text', () => {
    const typo = { ...run, named: [...run.named, { id: 'assam', t: 50_000, typed: 'asam' }] };
    expect(shareText(typo, 'u')).not.toContain('asam');
  });
});

describe('nameWidth', () => {
  it('sizes to the longest label within 10..27ch', () => {
    expect(nameWidth([])).toBe(10);
    expect(nameWidth(['Goa'])).toBe(10);
    expect(nameWidth(['Goa', 'Himachal Pradesh'])).toBe(16);
    expect(nameWidth(['Northern Mariana Islands'])).toBe(24);
    expect(nameWidth(['Dadra and Nagar Haveli and Daman and Diu'])).toBe(27);
  });
});

describe('paceGraph', () => {
  it('scales to elapsed time and total', () => {
    const g = paceGraph(run.named, 100_000, 4);
    expect(g.span).toBe(100_000);
    expect(g.points[0]).toEqual({ x: 2, y: 75 });
    expect(g.points[2]).toEqual({ x: 43.5, y: 25 });
  });
  it('survives zero elapsed and nothing named', () => {
    expect(paceGraph([], 0, 36)).toEqual({ span: 1, top: 36, points: [] });
    expect(paceGraph([{ id: 'goa', t: 0 }], 0, 1).points).toEqual([{ x: 0, y: 0 }]);
    expect(stepPath([])).toBe('M0 100H100');
  });
  it('draws steps', () => {
    expect(stepPath([{ x: 10, y: 50 }])).toBe('M0 100H10.00V50.00H100');
  });
});
