// Quiz registry: metadata from quizzes.meta.ts plus a lazy loader per quiz. Each data module is
// its own chunk, found by convention at src/data/{place}-{list}.ts.
import { DEFAULT_QUIZ, QUIZZES as META, quizId, type QuizMeta } from './quizzes.meta';
import type { Quiz, QuizId } from './types';

export interface QuizEntry extends QuizMeta {
  id: QuizId;
  /** Loads the quiz data (a separate chunk). Rejects when the chunk cannot be fetched. */
  load(): Promise<Quiz>;
}

const modules = import.meta.glob<{ default: Quiz }>('./data/*.ts');

export const QUIZZES: readonly QuizEntry[] = META.map((meta) => {
  const file = `./data/${meta.place}-${meta.list}.ts`;
  const load = modules[file];
  if (!load) throw new Error(`quiz ${quizId(meta)}: missing src/data/${meta.place}-${meta.list}.ts`);
  return { ...meta, id: quizId(meta), load: () => load().then((m) => m.default) };
});

export const findQuiz = (id: unknown): QuizEntry | undefined => QUIZZES.find((q) => q.id === id);

export const defaultQuiz: QuizEntry = findQuiz(DEFAULT_QUIZ) ?? QUIZZES[0];

/** Distinct places, in registry order. */
export const places = (): string[] => [...new Set(QUIZZES.map((q) => q.place))];

/** Quizzes of one place, in registry order. */
export const listsOf = (place: string): QuizEntry[] => QUIZZES.filter((q) => q.place === place);
