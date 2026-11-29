import { describe, expect, it } from 'vitest';
import { RUN_TTL_MS, keepKnown, parseRun, serializeRun, type SavedRun } from './persist';

const now = 1_700_000_000_000;
const isQuiz = (id: string) => id === 'india/states' || id === 'usa/states';
const run: SavedRun = {
  quizId: 'india/states',
  mode: 'medium',
  scope: 'all',
  named: [
    { id: 'kerala', t: 1200.5 },
    { id: 'goa', t: 4000, typed: 'gao' },
  ],
  elapsedMs: 9000,
  savedAt: now - 1000,
};

describe('parseRun', () => {
  it('round-trips', () => {
    expect(parseRun(serializeRun(run), isQuiz, now)).toEqual(run);
  });

  it('expires after the TTL', () => {
    const raw = serializeRun({ ...run, savedAt: now - RUN_TTL_MS - 1 });
    expect(parseRun(raw, isQuiz, now)).toBeNull();
    expect(parseRun(serializeRun({ ...run, savedAt: now - RUN_TTL_MS }), isQuiz, now)).not.toBeNull();
  });

  it('rejects malformed data', () => {
    for (const raw of [null, '', '{', 'null', '[]', '42', '{"named":[]}']) {
      expect(parseRun(raw, isQuiz, now)).toBeNull();
    }
    const bad: unknown[] = [
      { ...run, mode: 'insane' },
      { ...run, scope: 'some' },
      { ...run, elapsedMs: -1 },
      { ...run, elapsedMs: '9000' },
      { ...run, savedAt: undefined },
      { ...run, named: 'kerala' },
      { ...run, named: [{ id: 'kerala' }] },
      { ...run, named: [null] },
      { ...run, named: [{ id: 'kerala', t: 1, typed: 3 }] },
    ];
    for (const v of bad) expect(parseRun(JSON.stringify(v), isQuiz, now)).toBeNull();
  });

  it('rejects an unknown quiz', () => {
    expect(parseRun(serializeRun({ ...run, quizId: 'mars/craters' }), isQuiz, now)).toBeNull();
  });

  it('rejects an empty named list', () => {
    expect(parseRun(serializeRun({ ...run, named: [] }), isQuiz, now)).toBeNull();
  });

  it('never resumes the clock before the last answer', () => {
    expect(parseRun(serializeRun({ ...run, elapsedMs: 10 }), isQuiz, now)?.elapsedMs).toBe(4000);
  });
});

describe('keepKnown', () => {
  it('drops unknown ids and repeats, keeping order and typed text', () => {
    const named = [
      { id: 'kerala', t: 1 },
      { id: 'atlantis', t: 2 },
      { id: 'goa', t: 3, typed: 'gao' },
      { id: 'kerala', t: 4 },
    ];
    const known = new Set(['kerala', 'goa']);
    expect(keepKnown(named, (id) => known.has(id))).toEqual([
      { id: 'kerala', t: 1 },
      { id: 'goa', t: 3, typed: 'gao' },
    ]);
  });
});
