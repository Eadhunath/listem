import { describe, expect, it } from 'vitest';
import { createMatcher, normalize } from './match';

const us = [
  { id: 'alabama', name: 'Alabama', aliases: ['AL'] },
  { id: 'alaska', name: 'Alaska', aliases: ['AK'] },
  { id: 'arizona', name: 'Arizona', aliases: ['AZ'] },
  { id: 'arkansas', name: 'Arkansas', aliases: ['AR'] },
  { id: 'kansas', name: 'Kansas', aliases: ['KS'] },
  { id: 'maine', name: 'Maine', aliases: ['ME'] },
  { id: 'maryland', name: 'Maryland', aliases: ['MD'] },
  { id: 'massachusetts', name: 'Massachusetts', aliases: ['MA'] },
  { id: 'mississippi', name: 'Mississippi', aliases: ['MS'] },
  { id: 'iowa', name: 'Iowa', aliases: ['IA'] },
  { id: 'ohio', name: 'Ohio', aliases: ['OH'] },
  { id: 'indiana', name: 'Indiana', aliases: ['IN'] },
  { id: 'virginia', name: 'Virginia', aliases: ['VA'] },
  { id: 'west-virginia', name: 'West Virginia', aliases: ['WV'] },
  { id: 'north-carolina', name: 'North Carolina', aliases: ['NC'] },
  { id: 'south-carolina', name: 'South Carolina', aliases: ['SC'] },
  { id: 'north-dakota', name: 'North Dakota', aliases: ['ND'] },
  { id: 'south-dakota', name: 'South Dakota', aliases: ['SD'] },
  { id: 'new-york', name: 'New York', aliases: ['NY'] },
  { id: 'dc', name: 'District of Columbia', aliases: ['DC', 'Washington DC'] },
];

const india = [
  { id: 'odisha', name: 'Odisha', aliases: ['Orissa'] },
  { id: 'uttar-pradesh', name: 'Uttar Pradesh', aliases: ['UP'] },
  { id: 'uttarakhand', name: 'Uttarakhand', aliases: ['Uttaranchal', 'UK'] },
  { id: 'jammu-and-kashmir', name: 'Jammu and Kashmir', aliases: ['J&K', 'JK'] },
  { id: 'puducherry', name: 'Puducherry', aliases: ['Pondicherry'] },
  { id: 'chhattisgarh', name: 'Chhattisgarh', aliases: ['CG'] },
  { id: 'goa', name: 'Goa', aliases: [] },
  { id: 'kerala', name: 'Kerala', aliases: ['KL'] },
  { id: 'tamil-nadu', name: 'Tamil Nadu', aliases: ['TN'] },
  { id: 'andaman', name: 'Andaman and Nicobar Islands', aliases: ['Andaman & Nicobar', 'The Andamans'] },
];

/** Feed the input one character at a time, returning the first prefix that auto-accepts. */
function typeOut(m: ReturnType<typeof createMatcher>, text: string) {
  for (let i = 1; i <= text.length; i++) {
    const id = m.auto(text.slice(0, i));
    if (id) return { at: text.slice(0, i), id };
  }
  return null;
}

describe('normalize', () => {
  it('lowercases and strips punctuation/spaces', () => {
    expect(normalize('  New York!  ')).toBe('newyork');
    expect(normalize("Hawai'i")).toBe('hawaii');
  });
  it('strips accents', () => {
    expect(normalize('Québec')).toBe('quebec');
    expect(normalize('Nāgāland')).toBe('nagaland');
  });
  it('treats & as and', () => {
    const k = 'jammuandkashmir';
    expect(normalize('Jammu & Kashmir')).toBe(k);
    expect(normalize('jammu and kashmir')).toBe(k);
    expect(normalize('jammuandkashmir')).toBe(k);
    expect(normalize('Jammu&Kashmir')).toBe(k);
  });
  it('drops a leading "the" word only', () => {
    expect(normalize('The Andamans')).toBe('andamans');
    expect(normalize('Theni')).toBe('theni');
    expect(normalize('the')).toBe('the');
  });
  it('keeps digits', () => {
    expect(normalize('Area 51')).toBe('area51');
  });
});

describe('auto', () => {
  const m = createMatcher(us);
  const mi = createMatcher(india);

  it('returns null for empty or non-matching input', () => {
    expect(m.auto('')).toBeNull();
    expect(m.auto('   ')).toBeNull();
    expect(m.auto('xyz')).toBeNull();
    expect(m.auto('alab')).toBeNull();
  });

  it('accepts full names, case/space-insensitively', () => {
    expect(m.auto('Alabama')).toBe('alabama');
    expect(m.auto('new york')).toBe('new-york');
    expect(m.auto('NEWYORK')).toBe('new-york');
  });

  it('does not fire Alabama at "al" while typing alaska', () => {
    expect(m.auto('al')).toBeNull();
    expect(typeOut(m, 'alaska')).toEqual({ at: 'alaska', id: 'alaska' });
    expect(typeOut(m, 'alabama')).toEqual({ at: 'alabama', id: 'alabama' });
  });

  it('accepts postal codes that are not prefixes of another region', () => {
    expect(m.auto('ak')).toBe('alaska');
    expect(m.auto('ny')).toBe('new-york');
    expect(m.auto('wv')).toBe('west-virginia');
  });

  it('blocks codes that prefix any longer key, including their own region', () => {
    expect(m.auto('ma')).toBeNull();
    expect(m.auto('me')).toBe('maine');
    // "in" and "oh" could still grow into "indiana" / "ohio": wait for Enter.
    expect(m.auto('in')).toBeNull();
    expect(m.auto('oh')).toBeNull();
    expect(m.submit('in')).toBe('indiana');
    // "ia" prefixes nothing.
    expect(m.auto('ia')).toBe('iowa');
  });

  it('pending flags exact matches that are waiting for Enter', () => {
    expect(m.pending('in')).toBe(true);
    expect(m.pending('ma')).toBe(true);
    expect(m.pending('ia')).toBe(false);
    expect(m.pending('alab')).toBe(false);
    expect(m.pending('')).toBe(false);
  });

  it('kansas and arkansas both work', () => {
    expect(typeOut(m, 'kansas')).toEqual({ at: 'kansas', id: 'kansas' });
    expect(typeOut(m, 'arkansas')).toEqual({ at: 'arkansas', id: 'arkansas' });
  });

  it('virginia auto-accepts despite west virginia; west virginia also works', () => {
    expect(m.auto('virginia')).toBe('virginia');
    expect(typeOut(m, 'west virginia')).toEqual({ at: 'west virginia', id: 'west-virginia' });
  });

  it('distinguishes north/south variants', () => {
    expect(m.auto('north dakota')).toBe('north-dakota');
    expect(m.auto('south dakota')).toBe('south-dakota');
    expect(m.auto('north carolina')).toBe('north-carolina');
  });

  it('multi-word aliases', () => {
    expect(m.auto('dc')).toBe('dc');
    expect(m.auto('washington dc')).toBe('dc');
  });

  it('handles Indian aliases', () => {
    expect(mi.auto('orissa')).toBe('odisha');
    expect(mi.auto('odisha')).toBe('odisha');
    expect(mi.auto('pondicherry')).toBe('puducherry');
    expect(mi.auto('J&K')).toBe('jammu-and-kashmir');
    expect(mi.auto('jk')).toBe('jammu-and-kashmir');
    expect(mi.auto('jammu & kashmir')).toBe('jammu-and-kashmir');
    // A shorter alias of a longer name waits for Enter instead of firing mid-phrase.
    expect(mi.auto('andaman & nicobar')).toBeNull();
    expect(mi.submit('andaman & nicobar')).toBe('andaman');
    expect(mi.auto('goa')).toBe('goa');
  });

  it('UP/UK do not fire while typing uttar pradesh / uttarakhand', () => {
    expect(mi.auto('up')).toBe('uttar-pradesh');
    expect(mi.auto('u')).toBeNull();
    expect(typeOut(mi, 'uttar pradesh')).toEqual({ at: 'uttar pradesh', id: 'uttar-pradesh' });
    expect(typeOut(mi, 'uttarakhand')).toEqual({ at: 'uttarakhand', id: 'uttarakhand' });
    expect(typeOut(mi, 'uttaranchal')).toEqual({ at: 'uttaranchal', id: 'uttarakhand' });
  });
});

describe('submit', () => {
  const m = createMatcher(us);
  const mi = createMatcher(india);

  it('exact match ignores the prefix restriction', () => {
    expect(m.submit('al')).toBe('alabama');
    expect(m.submit('ma')).toBe('massachusetts');
    expect(mi.submit('up')).toBe('uttar-pradesh');
  });

  it('returns null for empty input', () => {
    expect(m.submit('')).toBeNull();
    expect(m.submit(' - ')).toBeNull();
  });

  it('tolerates typos in long names (distance 2)', () => {
    expect(m.submit('missisipi')).toBe('mississippi');
    expect(m.submit('masachusets')).toBe('massachusetts');
    expect(mi.submit('chattisgarh')).toBe('chhattisgarh');
    expect(mi.submit('pondichery')).toBe('puducherry');
    expect(mi.submit('uttarpardesh')).toBe('uttar-pradesh'); // transposition
  });

  it('tolerates one typo in short names (<= 7 chars)', () => {
    expect(m.submit('alaksa')).toBe('alaska'); // transposition counts as 1
    expect(m.submit('kansa')).toBe('kansas');
    expect(mi.submit('kerela')).toBe('kerala');
    expect(mi.submit('orisa')).toBe('odisha');
  });

  it('rejects two typos in short names', () => {
    expect(m.submit('alsaak')).toBeNull();
    expect(mi.submit('kirela')).toBeNull();
  });

  it('never fuzzy-matches inputs shorter than 4 chars', () => {
    expect(mi.submit('gao')).toBeNull(); // goa transposed, but too short
    expect(m.submit('ohi')).toBeNull();
  });

  it('never fuzzy-matches short targets / abbreviations', () => {
    expect(m.submit('ohoi')).toBeNull(); // ohio is 4 chars, not a fuzzy target
    expect(m.submit('nyy')).toBeNull();
    expect(m.submit('akk')).toBeNull();
  });

  it('north carolin -> north carolina, never south', () => {
    expect(m.submit('north carolin')).toBe('north-carolina');
    expect(m.submit('south carolin')).toBe('south-carolina');
    expect(m.submit('north dakot')).toBe('north-dakota');
  });

  it('accepts an initial for the first word on Enter, without blocking postal codes', () => {
    expect(m.submit('w virginia')).toBe('west-virginia'); // not virginia, one edit away
    expect(m.submit('W. Virginia')).toBe('west-virginia');
    expect(m.submit('n carolina')).toBe('north-carolina');
    expect(m.submit('s dakota')).toBe('south-dakota');
    expect(m.auto('wv')).toBe('west-virginia');
    expect(m.auto('nc')).toBe('north-carolina');
    expect(m.auto('w virginia')).toBeNull(); // Enter only
  });

  it('north/south dakota stay distinct and ambiguous typos return null', () => {
    expect(m.submit('north dakota')).toBe('north-dakota');
    expect(m.submit('south dakota')).toBe('south-dakota');
    // "nouthdakota" is one edit from both north and south dakota -> ambiguous.
    expect(m.submit('nouth dakota')).toBeNull();
  });

  it('returns null when nothing is close', () => {
    expect(m.submit('texas')).toBeNull();
    expect(m.submit('californa')).toBeNull();
  });

  it('typo-tolerant match works on accented / & forms', () => {
    expect(mi.submit('Jammu & Kashmr')).toBe('jammu-and-kashmir');
    expect(mi.submit('Púdúcherry')).toBe('puducherry');
  });
});
