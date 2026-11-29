// Data safety for every quiz in the registry: names auto-accept while typing, aliases resolve to
// their own region, no two regions share a key, and labels spell the name.
import { describe, expect, it } from 'vitest';
import { createMatcher, normalize } from './match';
import { QUIZZES } from './quizzes';
import type { Scope } from './types';

/**
 * Official names that are allowed to need Enter, per `{quiz id} {scope}`. Keep this exact: the
 * test fails if a listed name starts auto-accepting too.
 */
const NEEDS_ENTER: Record<string, string[]> = {
  // "Washington" is a prefix of DC's "Washington DC" alias; it waits for Enter on purpose.
  'usa/states all': ['Washington'],
};

const loaded = await Promise.all(QUIZZES.map(async (entry) => ({ entry, quiz: await entry.load() })));

describe.each(loaded.map((x) => [x.entry.id, x] as const))('%s', (_, { entry, quiz }) => {
  it('matches its registry entry', () => {
    expect(quiz.id).toBe(entry.id);
    expect(quiz.place).toBe(entry.place);
    expect(quiz.list).toBe(entry.list);
    expect(quiz.regions.length).toBeGreaterThan(0);
  });

  it('has a toggle exactly when it has territories', () => {
    expect(entry.nounAll !== undefined).toBe(quiz.regions.some((r) => r.group === 'territory'));
  });

  it('has unique ids and normalised names/aliases', () => {
    const owner = new Map<string, string>();
    const clashes: string[] = [];
    expect(new Set(quiz.regions.map((r) => r.id)).size).toBe(quiz.regions.length);
    for (const r of quiz.regions) {
      for (const key of new Set([r.name, ...r.aliases].map(normalize))) {
        expect(key, `empty key in ${r.id}`).not.toBe('');
        const other = owner.get(key);
        if (other && other !== r.id) clashes.push(`${key}: ${other} / ${r.id}`);
        owner.set(key, r.id);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('labels spell the name', () => {
    const bad = quiz.regions.filter((r) => r.label.lines.join(' ') !== r.name).map((r) => r.id);
    expect(bad).toEqual([]);
  });

  const scopes: Scope[] = entry.nounAll ? ['states', 'all'] : ['all'];
  describe.each(scopes)('scope %s', (scope) => {
    const regions = scope === 'all' ? quiz.regions : quiz.regions.filter((r) => r.group === 'state');
    const matcher = createMatcher(regions);

    it('auto-accepts every official name (except the allowlist)', () => {
      const waiting = regions.filter((r) => matcher.auto(r.name) !== r.id).map((r) => r.name);
      expect(waiting.sort()).toEqual([...(NEEDS_ENTER[`${entry.id} ${scope}`] ?? [])].sort());
      // Whatever waits must be pending (so the UI shows the Enter hint) and accept on Enter.
      for (const name of waiting) {
        expect(matcher.pending(name), name).toBe(true);
        expect(matcher.submit(name), name).toBe(regions.find((r) => r.name === name)!.id);
      }
    });

    it('resolves an initial-abbreviated name to that region, never a near neighbour', () => {
      const wrong = regions.flatMap((r) => {
        const [first, ...rest] = r.name.split(' ');
        if (!rest.length) return [];
        const id = matcher.submit(`${first[0]} ${rest.join(' ')}`);
        return id && id !== r.id ? [`${r.name} -> ${id}`] : [];
      });
      expect(wrong).toEqual([]);
      if (entry.id === 'usa/states') expect(matcher.submit('w virginia')).toBe('west-virginia');
    });

    it('resolves every alias to its own region on Enter', () => {
      const wrong = regions.flatMap((r) =>
        r.aliases.filter((a) => matcher.submit(a) !== r.id).map((a) => `${a} -> ${matcher.submit(a)} (want ${r.id})`),
      );
      expect(wrong).toEqual([]);
    });
  });
});
