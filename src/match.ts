import type { Matcher, Region } from './types';

/** Lowercase, strip accents, "&" -> "and", drop a leading "the ", keep only a-z0-9. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/^\W*the\s+/, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Optimal-string-alignment Damerau-Levenshtein (adjacent transposition = 1). */
function distance(a: string, b: string): number {
  const m = a.length, n = b.length;
  let pp: number[] = [], p: number[] = [], c: number[] = [];
  for (let j = 0; j <= n; j++) p[j] = j;
  for (let i = 1; i <= m; i++) {
    c = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
      c[j] = v;
    }
    pp = p;
    p = c;
  }
  return p[n];
}

const AMBIG = '\0';

export function createMatcher(regions: Pick<Region, 'id' | 'name' | 'aliases'>[]): Matcher {
  /** normalised key -> id (AMBIG if two regions share the key). */
  const exact = new Map<string, string>();
  /** proper prefix -> id of the region owning longer keys (AMBIG if several). */
  const prefix = new Map<string, string>();
  const put = (m: Map<string, string>, k: string, id: string) => {
    const cur = m.get(k);
    m.set(k, cur === undefined || cur === id ? id : AMBIG);
  };

  for (const r of regions) {
    for (const raw of [r.name, ...r.aliases]) {
      const k = normalize(raw);
      if (!k) continue;
      put(exact, k, r.id);
      for (let i = 1; i < k.length; i++) put(prefix, k.slice(0, i), r.id);
    }
  }
  // Fuzzy targets: keys of length >= 5 only (never short abbreviations).
  const fuzzy = [...exact].filter(([k, id]) => k.length >= 5 && id !== AMBIG);
  // Enter-only initial forms: "W Virginia", "N Carolina". Kept out of `prefix` so postal codes
  // ("wv", "nc") still auto-accept, and out of `fuzzy` ("wvirginia" is one edit from "virginia").
  const initials = new Map<string, string>();
  for (const r of regions) {
    const [first, ...rest] = r.name.split(' ');
    const k = normalize(`${first[0]} ${rest.join(' ')}`);
    if (rest.length && !exact.has(k)) put(initials, k, r.id);
  }

  const lookup = (n: string) => {
    const id = exact.get(n);
    return id === undefined || id === AMBIG ? null : id;
  };

  return {
    auto(input) {
      const n = normalize(input);
      const id = lookup(n);
      if (!id) return null;
      // Wait while the text could still grow into a longer key, even one of the same region:
      // firing on "andhra" would leave "pradesh" typed into the cleared box.
      return prefix.has(n) ? null : id;
    },
    pending(input) {
      const n = normalize(input);
      return lookup(n) !== null && prefix.has(n);
    },
    submit(input) {
      const n = normalize(input);
      if (!n) return null;
      if (exact.has(n)) return lookup(n);
      const short = initials.get(n);
      if (short) return short === AMBIG ? null : short;
      if (n.length < 4) return null;
      let best = Infinity, bestId: string | null = null;
      for (const [k, id] of fuzzy) {
        const max = k.length <= 7 ? 1 : 2;
        if (Math.abs(k.length - n.length) > max) continue;
        const d = distance(n, k);
        if (d > max || d > best) continue;
        if (d < best) { best = d; bestId = id; }
        else if (bestId !== id) bestId = AMBIG;
      }
      return bestId === AMBIG ? null : bestId;
    },
  };
}
