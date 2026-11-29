// Shared contracts. Every module codes against these; do not change without updating all users.

export type Group = 'state' | 'territory';
export type Mode = 'easy' | 'medium' | 'hard';
export type Scope = 'states' | 'all'; // 'all' = states + territories
/** A quiz is addressed as `{place}/{list}`, which is also its URL path: "india/states". */
export type QuizId = string;

/**
 * A pre-laid-out map label. The layout (scripts/lib/labels.mjs) assumes a monospace font with
 * glyph advance 0.6em, line height 1.15em and font-size `Quiz.labelSize`; the renderer must match.
 */
export interface RegionLabel {
  /** Centre of the whole text block, viewBox units. Every line is centred on x. */
  x: number;
  y: number;
  /** The proper-case name split into 1-3 lines, e.g. ["Himachal", "Pradesh"]. */
  lines: string[];
  /**
   * Present only for call-out labels placed away from their region (tiny or crowded regions):
   * a leader line [x1, y1, x2, y2] from the edge of the text block to a point on the region
   * (its marker dot when it has one).
   */
  leader?: [number, number, number, number];
}

export interface Region {
  /** Stable lowercase id, e.g. "tamil-nadu", "new-york". */
  id: string;
  /** Display name, e.g. "Tamil Nadu". */
  name: string;
  /** Alternate accepted spellings / old names / abbreviations (un-normalised). */
  aliases: string[];
  group: Group;
  /** Where and how the region's name is drawn on the map. Laid out at build time. */
  label: RegionLabel;
  /** SVG path data in the quiz's viewBox coordinate space. */
  d: string;
  /**
   * Present only for regions too small to see when filled (Delhi, Goa, DC, island UTs...).
   * [x, y] in viewBox units; the UI draws a dot here in addition to the path.
   */
  marker?: [number, number];
}

export interface Quiz {
  /** `{place}/{list}`, e.g. "india/states". */
  id: QuizId;
  /** URL segment and lowercase display name of the place, e.g. "india". */
  place: string;
  /** URL segment and lowercase display name of what is being listed, e.g. "states". */
  list: string;
  /** Display name of the place, proper case, e.g. "India", "USA". */
  title: string;
  /** e.g. "0 0 1000 1100". */
  viewBox: string;
  /** Font-size for map labels, in viewBox units. */
  labelSize: number;
  /** Country silhouette (union of all regions, no internal borders) for medium mode. */
  outline: string;
  regions: Region[];
  /**
   * Land in the frame that is deliberately not part of the quiz (Turkey on the Europe map), drawn
   * hatched with its name always shown, so nobody wonders whether it counts. Never an answer.
   */
  context?: ContextLand[];
}

export interface ContextLand {
  name: string;
  /** SVG path data, same coordinate space as the regions. */
  d: string;
  /** Centre of the one-line name, viewBox units. Absent when the land is too small to name. */
  label?: [number, number];
}

export interface Matcher {
  /**
   * Called on every keystroke. Returns a region id only when the normalised input exactly
   * equals a name/alias AND is not a proper prefix of a name/alias of a different region.
   */
  auto(input: string): string | null;
  /**
   * Called on Enter. Exact match first (no prefix restriction), then
   * typo-tolerant match. Returns null when nothing matches or the match is ambiguous.
   */
  submit(input: string): string | null;
  /**
   * True when the input exactly equals a name/alias but auto() is holding back because it could
   * still grow into a longer one ("washington" vs "washington dc"). The UI shows an "enter" hint.
   */
  pending(input: string): boolean;
}

export interface RunResult {
  quizId: QuizId;
  quizTitle: string;
  mode: Mode;
  scope: Scope;
  total: number;
  elapsedMs: number;
  gaveUp: boolean;
  /**
   * In the order named; t = ms since the run started.
   * `typed` is the raw text the player entered, present ONLY when it was accepted through typo
   * tolerance (i.e. it is not an exact name or alias of the region).
   */
  named: { id: string; t: number; typed?: string }[];
  /** Region ids not named. */
  missed: string[];
}
