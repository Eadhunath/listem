// Quiz registry metadata: everything the shell (and the build-time page generator in
// vite.config.ts) needs before a quiz's data chunk loads. Plain data, no browser APIs, no imports.
//
// Adding a quiz: generate `src/data/{place}-{list}.ts` (a default-exported `Quiz` whose id is
// "{place}/{list}") and add one entry below. Routes, pre-rendered pages, the place/list pickers,
// footer credits, the sitemap and the alias tests all follow from this list.

export interface QuizMeta {
  /** URL segment and lowercase display name of the place, e.g. "india". */
  place: string;
  /** URL segment and lowercase display name of the list, e.g. "states". */
  list: string;
  /** Page <title>. */
  title: string;
  /** Meta / Open Graph description. */
  description: string;
  /** Singular noun for the input placeholder ("type a state…"). */
  noun: string;
  /**
   * Noun when territories are included. Present only for quizzes with the
   * states / +territories toggle; quizzes without it always use every region.
   */
  nounAll?: string;
  /** Map attribution for the footer, lowercase HTML. Always shown; identical credits appear once. */
  credit?: string;
}

export const SITE = {
  name: 'listem',
  title: 'listem · name them all',
  description: 'A minimalist typing game: name every state, county, prefecture or country on the map against the clock.',
};

export const QUIZZES: readonly QuizMeta[] = [
  {
    place: 'india',
    list: 'states',
    title: 'listem · name the states of india',
    description: 'A minimalist typing game: name all 28 states and 8 union territories of India against the clock.',
    noun: 'state',
    nounAll: 'state or territory',
    credit: 'india map: <a href="https://github.com/datameet/maps" rel="noopener">datameet</a>, cc by 4.0',
  },
  {
    place: 'usa',
    list: 'states',
    title: 'listem · name the states of the usa',
    description: 'A minimalist typing game: name all 50 US states, plus DC, against the clock.',
    noun: 'state',
    nounAll: 'state or territory',
    credit: 'usa map: us census',
  },
  {
    place: 'ireland',
    list: 'counties',
    title: 'listem · name the counties of ireland',
    description: 'A minimalist typing game: name all 26 counties of Ireland against the clock.',
    noun: 'county',
    credit: 'ireland map: <a href="https://data-osi.opendata.arcgis.com/" rel="noopener">tailte éireann</a>, cc by 4.0',
  },
  {
    place: 'japan',
    list: 'prefectures',
    title: 'listem · name the prefectures of japan',
    description: 'A minimalist typing game: name all 47 prefectures of Japan against the clock.',
    noun: 'prefecture',
    credit: 'japan map: <a href="https://www.naturalearthdata.com/" rel="noopener">natural earth</a>',
  },
  {
    place: 'europe',
    list: 'countries',
    title: 'listem · name the countries of europe',
    description: 'A minimalist typing game: name all 46 countries of Europe against the clock.',
    noun: 'country',
    credit: 'europe map: <a href="https://www.naturalearthdata.com/" rel="noopener">natural earth</a>',
  },
];

/** Shown at `/` on a first visit, and for unknown paths. */
export const DEFAULT_QUIZ = 'india/states';

export const quizId = (q: Pick<QuizMeta, 'place' | 'list'>) => `${q.place}/${q.list}`;

/** Data module of a quiz, relative to the project root. */
export const dataFile = (q: Pick<QuizMeta, 'place' | 'list'>) => `src/data/${q.place}-${q.list}.ts`;
