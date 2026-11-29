// The in-progress run, saved so a reload (pull-to-refresh, a discarded background tab, a dev
// server reconnect) carries on where it left off. Pure functions; main.ts does the storage I/O.
import type { Mode, RunResult, Scope } from './types';

export const RUN_KEY = 'listem:run:v1';
/** Older saved runs are dropped. */
export const RUN_TTL_MS = 12 * 60 * 60 * 1000;

export interface SavedRun {
  quizId: string;
  mode: Mode;
  /** The scope the run was played with (quizzes without the toggle: 'all'). */
  scope: Scope;
  named: RunResult['named'];
  /** Run time when saved; time while the page was gone does not count. */
  elapsedMs: number;
  /** Date.now() when saved. */
  savedAt: number;
}

export const serializeRun = (run: SavedRun): string => JSON.stringify(run);

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * The saved run, or null when it is missing, malformed, older than RUN_TTL_MS, for a quiz that
 * no longer exists, or has nothing named. Region ids are checked later, against the loaded quiz
 * (keepKnown).
 */
export function parseRun(raw: string | null, isQuiz: (id: string) => boolean, now: number): SavedRun | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || !Array.isArray(v.named) || !v.named.length) return null;
  const { quizId, mode, scope, elapsedMs, savedAt } = v;
  if (
    typeof quizId !== 'string' ||
    !isQuiz(quizId) ||
    (mode !== 'easy' && mode !== 'medium' && mode !== 'hard') ||
    (scope !== 'states' && scope !== 'all') ||
    !isTime(elapsedMs) ||
    !isTime(savedAt) ||
    !(now - savedAt <= RUN_TTL_MS)
  ) {
    return null;
  }
  const named: SavedRun['named'] = [];
  for (const n of v.named as unknown[]) {
    const { id, t, typed } = (n ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !isTime(t) || (typed !== undefined && typeof typed !== 'string')) return null;
    named.push(typed ? { id, t, typed } : { id, t });
  }
  const last = named[named.length - 1].t;
  return { quizId, mode, scope, named, elapsedMs: Math.max(elapsedMs, last), savedAt };
}

/** Drops ids the quiz does not have (or no longer has) and repeats, keeping the order named. */
export function keepKnown(named: SavedRun['named'], has: (id: string) => boolean): SavedRun['named'] {
  const seen = new Set<string>();
  return named.filter((n) => has(n.id) && !seen.has(n.id) && !!seen.add(n.id));
}
