import { createGame, type Game, type State } from './game';
import { RUN_KEY, parseRun, serializeRun, type SavedRun } from './persist';
import { defaultQuiz, findQuiz, listsOf, places, type QuizEntry } from './quizzes';
import type { Mode, Scope } from './types';

// URL scheme: the path picks the quiz (/india/states), the hash carries mode and scope
// (#easy, #hard/all; medium + states = no hash). Labels and theme live in localStorage only.

const MODES: readonly Mode[] = ['easy', 'medium', 'hard'];
/** Mode of a URL with no mode token, and of a first visit. */
const DEFAULT_MODE: Mode = 'medium';
const SCOPES: readonly Scope[] = ['states', 'all'];
const BASE = import.meta.env.BASE_URL; // '/'
const STORE_KEY = 'listem:v1';
const LEGACY_KEYS = { settings: 'listem:settings', theme: 'listem:theme' };

type Theme = 'dark' | 'light';
interface Stored {
  quiz?: string;
  mode?: Mode;
  scope?: Scope;
  labels?: boolean;
  /** Absent: follow the system. */
  theme?: Theme;
}

const storage = {
  get(key: string) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage unavailable (private mode, quota): settings just won't persist */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);
const isScope = (v: unknown): v is Scope => SCOPES.includes(v as Scope);

function parseObject(raw: string | null): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw ?? 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null; // corrupt value
  }
}

/** Reads the versioned settings, migrating the prototype's keys ({ quiz: 'india' } + theme) once. */
function readStored(): Stored {
  let raw = parseObject(storage.get(STORE_KEY));
  const migrate = !raw;
  if (!raw) {
    const old = parseObject(storage.get(LEGACY_KEYS.settings)) ?? {};
    raw = {
      ...old,
      quiz: typeof old.quiz === 'string' && !old.quiz.includes('/') ? `${old.quiz}/states` : old.quiz,
      theme: storage.get(LEGACY_KEYS.theme),
    };
  }
  const out: Stored = {
    quiz: findQuiz(raw.quiz)?.id,
    mode: isMode(raw.mode) ? raw.mode : undefined,
    scope: isScope(raw.scope) ? raw.scope : undefined,
    labels: raw.labels !== false, // on unless the player turned them off
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : undefined,
  };
  if (migrate) {
    storage.set(STORE_KEY, JSON.stringify(out));
    storage.remove(LEGACY_KEYS.settings);
    storage.remove(LEGACY_KEYS.theme);
  }
  return out;
}

const stored = readStored();
const save = () => storage.set(STORE_KEY, JSON.stringify(stored));

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const html = document.documentElement;
const body = document.body;
const input = $<HTMLInputElement>('input');
const els = {
  stage: $('stage'),
  input,
  enter: $('enter'),
  note: $('note'),
  timer: $('timer'),
  count: $('count'),
  peek: $('peek'),
  live: $('live'),
  results: $('results'),
};
const finePointer = matchMedia('(pointer: fine)');
const canHover = matchMedia('(hover: hover)');
/**
 * Phones and tablets: the only devices with an on-screen keyboard that shrinks the viewport.
 * Primary pointer only, not hover: some Android phones claim to hover.
 */
const touchOnly = matchMedia('(pointer: coarse)');
const settingsNav = document.querySelector<HTMLElement>('.settings')!;
const placesGroup = $('places');
const scopeGroup = $('scope');
const labelsButton = $<HTMLButtonElement>('labels');
const descriptionMeta = document.querySelector('meta[name="description"]');

// ---- current selection

let quiz: QuizEntry = defaultQuiz;
let mode: Mode = stored.mode ?? DEFAULT_MODE;
/** The player's scope preference; quizzes without the toggle ignore it (see runScope). */
let scope: Scope = stored.scope ?? 'states';
let applied = '';

const hasScope = (q: QuizEntry) => q.nounAll !== undefined;
const runScope = (): Scope => (hasScope(quiz) ? scope : 'all');

function hashFor(): string {
  const parts = [mode !== DEFAULT_MODE && mode, hasScope(quiz) && scope !== 'states' && scope].filter(Boolean);
  return parts.length ? `#${parts.join('/')}` : '';
}

/** The quiz named by the path, or null for `/` and unknown paths. Accepts a trailing slash. */
function quizFromPath(): QuizEntry | null {
  const path = location.pathname;
  if (!path.startsWith(BASE)) return null;
  return findQuiz(path.slice(BASE.length).replace(/\/+$/, '')) ?? null;
}

/**
 * Re-reads path + hash. On first load a hash without a mode/scope token falls back to the stored
 * preference; later (Back/Forward, a hand-edited hash) the URL is the whole truth, so a missing
 * token means the default (medium, states).
 */
function syncFromUrl(initial = false) {
  const prefs = initial ? stored : {};
  const tokens = location.hash.slice(1).split('/');
  const fromPath = quizFromPath();
  // `/` and unknown paths: a prototype-style hash (#usa/medium) or the last-used quiz.
  const legacy = tokens.map((t) => listsOf(t)[0]).find(Boolean);
  quiz = fromPath ?? legacy ?? findQuiz(stored.quiz) ?? defaultQuiz;
  mode = tokens.find(isMode) ?? prefs.mode ?? DEFAULT_MODE;
  // A quiz without the toggle has no scope in its URL; keep the preference for the next one.
  if (hasScope(quiz)) scope = tokens.find(isScope) ?? prefs.scope ?? 'states';
  const path = fromPath ? location.pathname : BASE + quiz.id;
  history.replaceState(null, '', path + hashFor());
  apply();
}

/** Switches quiz with a new history entry, so Back returns to the previous one. */
function navigate(next: QuizEntry) {
  if (next === quiz) return;
  quiz = next;
  history.pushState(null, '', BASE + quiz.id + hashFor());
  apply();
}

function button(k: string, v: string, label = v) {
  const b = document.createElement('button');
  b.className = 'ctl';
  b.type = 'button';
  b.dataset.k = k;
  b.dataset.v = v;
  b.textContent = label;
  return b;
}

// The place buttons are written into the page at build time (vite.config.ts); this covers a
// shell served without that step.
if (!placesGroup.querySelector('[data-k]')) placesGroup.append(...places().map((p) => button('place', p, listsOf(p)[0].name)));

/** List picker: only in the DOM when the selected place has more than one list. */
function renderLists() {
  const lists = listsOf(quiz.place);
  let group = $('lists') as HTMLElement | null;
  if (lists.length < 2) return group?.remove();
  if (!group || group.dataset.place !== quiz.place) {
    group?.remove();
    group = document.createElement('div');
    group.id = 'lists';
    group.dataset.place = quiz.place;
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'list');
    group.append(...lists.map((q) => button('list', q.list)));
    placesGroup.after(group);
  }
}

/** `resume`: a saved run to continue instead of starting a fresh one (first load only). */
function apply(resume?: SavedRun) {
  renderLists();
  const current: Record<string, string> = { place: quiz.place, list: quiz.list, mode, scope };
  for (const b of settingsNav.querySelectorAll<HTMLButtonElement>('[data-k]')) {
    b.setAttribute('aria-pressed', String(current[b.dataset.k!] === b.dataset.v));
  }
  scopeGroup.hidden = !hasScope(quiz);
  labelsButton.disabled = mode === 'hard'; // hard mode has no map
  document.title = quiz.title;
  descriptionMeta?.setAttribute('content', quiz.description);

  stored.quiz = quiz.id;
  stored.mode = mode;
  stored.scope = scope;
  save();

  const key = `${quiz.id}|${mode}|${runScope()}`;
  if (key === applied) return; // e.g. popstate followed by hashchange for the same entry
  applied = key;
  restart(resume);
}

settingsNav.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-k]');
  const { k, v } = b?.dataset ?? {};
  if (!k || !v) return;
  if (k === 'place' && v !== quiz.place) {
    // Keep the same kind of list when the new place has it (india/capitals -> usa/capitals).
    const lists = listsOf(v);
    const next = lists.find((q) => q.list === quiz.list) ?? lists[0];
    if (next) navigate(next);
  } else if (k === 'list' && v !== quiz.list) {
    const next = findQuiz(`${quiz.place}/${v}`);
    if (next) navigate(next);
  } else if ((k === 'mode' && isMode(v) && v !== mode) || (k === 'scope' && isScope(v) && v !== scope)) {
    if (k === 'mode') mode = v as Mode;
    else scope = v as Scope;
    history.replaceState(null, '', location.pathname + hashFor());
    apply();
  }
});

// Only shows or hides labels; the run carries on.
labelsButton.addEventListener('click', () => {
  stored.labels = !stored.labels;
  save();
  showLabels();
});

function showLabels() {
  body.classList.toggle('labels', !!stored.labels);
  labelsButton.setAttribute('aria-pressed', String(!!stored.labels));
}

addEventListener('popstate', () => syncFromUrl());
addEventListener('hashchange', () => syncFromUrl());

// ---- runs

let game: Game | undefined;
let loading = 0;
/** What the current run is, for saving it; unset while the next run loads. */
let runMeta: Pick<SavedRun, 'quizId' | 'mode' | 'scope'> | undefined;

// The in-progress run is saved so that a reload (pull-to-refresh, a discarded background tab,
// the dev server reconnecting) carries on. Saved on start, after each answer and when the page
// is hidden; cleared when the run ends or is replaced.
function saveRun() {
  const progress = game?.progress();
  if (runMeta && progress) storage.set(RUN_KEY, serializeRun({ ...runMeta, ...progress, savedAt: Date.now() }));
}

const clearRun = () => storage.remove(RUN_KEY);

function onState(state: State) {
  // Keep the map the size it was while playing: the results view would otherwise give the stage
  // its own height and the map would jump. Not with the phone keyboard up (the map was squeezed).
  if (state === 'over' && body.dataset.state !== 'over' && !body.classList.contains('kb')) {
    const h = els.stage.getBoundingClientRect().height;
    if (h > 0) body.style.setProperty('--stage-h', h + 'px');
  }
  body.dataset.state = state;
  if (state !== 'running') body.classList.remove('focus');
  if (state === 'over') clearRun();
}

async function restart(resume?: SavedRun) {
  const ticket = ++loading;
  const entry = quiz;
  const runMode = mode;
  const s = runScope();
  runMeta = undefined; // the old run, still playable while the next one loads, is no longer saved
  if (!resume) clearRun();
  try {
    const data = await entry.load();
    if (ticket !== loading) return; // a newer restart superseded this one
    game?.destroy();
    const noun = s === 'all' && entry.nounAll ? entry.nounAll : entry.noun;
    game = createGame(data, runMode, s, noun, els, onState, () => restart(), { onProgress: saveRun, resume });
    runMeta = { quizId: entry.id, mode: runMode, scope: s };
    if (resume && game.state !== 'running') clearRun(); // nothing in it was usable
  } catch {
    if (ticket !== loading) return;
    // Usually a chunk that failed to download. Restart (button or tab) tries again.
    game?.destroy();
    game = undefined;
    onState('idle');
    input.disabled = true;
    els.results.hidden = true;
    els.stage.className = 'stage';
    els.stage.textContent = 'could not load the map. check your connection, then press restart.';
    return;
  }
  // On touch devices, programmatic focus would pop the keyboard on every settings tap.
  if (finePointer.matches) input.focus();
}

// Names are letters, spaces and a little punctuation: digits, emoji and other symbols are dropped
// as they arrive. Skipped mid-composition, where rewriting the value confuses phone keyboards.
const JUNK = /[^\p{L}\p{M} '’ʻ.&-]/gu;

input.addEventListener('input', (e) => {
  if (!(e as InputEvent).isComposing) {
    const clean = input.value.replace(JUNK, '');
    if (clean !== input.value) input.value = clean;
  }
  game?.input();
  if (game?.state === 'running' && canHover.matches) body.classList.add('focus');
});

input.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  game?.submit();
});

addEventListener('keydown', (e) => {
  if (dialogOpen()) return; // the dialog handles its own keys (Esc closes it)
  const active = document.activeElement;
  if (e.key === 'Tab' && !e.shiftKey && (active === input || active === body || !active)) {
    e.preventDefault();
    if (!e.repeat && (game?.tab() ?? true)) restart(); // three quick presses mid-run, so a stray tab is harmless
  } else if (e.key === 'Escape') {
    if (!e.repeat) game?.escape(); // a held key is not a triple press
  } else if (
    game?.state === 'over' &&
    e.key.toLowerCase() === 'c' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    (active === body || !active)
  ) {
    // The input is disabled after a run, so focus sits on the page and tab restarts: `c` is the
    // keyboard way to "copy result".
    if (!e.repeat) document.querySelector<HTMLButtonElement>('#results [data-copy]')?.click();
  } else if (
    active !== input &&
    game?.state !== 'over' &&
    e.key.length === 1 &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    /\p{L}/u.test(e.key)
  ) {
    input.focus(); // focus moves before the key is delivered, so the letter lands in the input
  }
});

// With a mouse, a click anywhere puts the caret back in the input. On touch devices focusing would
// pop the keyboard, so there only a tap on the input itself opens it.
document.addEventListener('click', (e) => {
  if (!finePointer.matches || dialogOpen()) return;
  if (game?.state !== 'over' && !(e.target as Element).closest('button, a, input')) input.focus();
});

// With a mouse, text controls never steal focus from the input. On touch devices a tap on a control
// puts the keyboard away instead (iOS would otherwise keep it up, since buttons don't take focus).
document.addEventListener('pointerdown', (e) => {
  if (!finePointer.matches && (e.target as Element).closest('.ctl')) input.blur();
});
document.addEventListener('mousedown', (e) => {
  if (finePointer.matches && game?.state !== 'over' && !dialogOpen() && (e.target as Element).closest('.ctl'))
    e.preventDefault();
});

addEventListener('mousemove', () => canHover.matches && body.classList.remove('focus'), { passive: true });
$('restart').addEventListener('click', () => restart());
$('giveup').addEventListener('click', () => game?.giveUp());
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveRun());
addEventListener('pagehide', () => saveRun());

// ---- dialogs: the "why?" story and the map credits. Opening one pauses nothing; they're short reads.

const dialogs = [$<HTMLDialogElement>('story'), $<HTMLDialogElement>('credits')];
const dialogOpen = () => dialogs.some((d) => d.open);
for (const [open, d] of [[$('why'), dialogs[0]], [$('credits-open'), dialogs[1]]] as const) {
  open.addEventListener('click', () => {
    input.blur();
    d.showModal();
  });
  d.querySelector('header .ctl')!.addEventListener('click', () => d.close());
  d.addEventListener('click', (e) => e.target === d && d.close()); // backdrop click
  d.addEventListener('close', () => finePointer.matches && game?.state !== 'over' && input.focus());
}

// ---- theme (the initial value is set by the inline script in index.html)

const themeButton = $('theme');
const themeMeta = document.querySelector('meta[name="theme-color"]');
const systemLight = matchMedia('(prefers-color-scheme: light)');

function setTheme(theme: Theme) {
  html.dataset.theme = theme;
  const other = theme === 'dark' ? 'light' : 'dark';
  // The icon is picked in CSS from data-theme; the words live in the label and tooltip.
  themeButton.setAttribute('aria-label', `${theme} theme, switch to ${other}`);
  themeButton.title = `switch to ${other}`;
  themeMeta?.setAttribute('content', getComputedStyle(html).getPropertyValue('--bg').trim());
}

themeButton.addEventListener('click', () => {
  stored.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
  save();
  setTheme(stored.theme);
});
systemLight.addEventListener('change', () => {
  if (!stored.theme) setTheme(systemLight.matches ? 'light' : 'dark');
});
setTheme(html.dataset.theme === 'light' ? 'light' : 'dark');

// ---- keep the column sized to the visual viewport so the input stays above the on-screen keyboard

/**
 * The keyboard counts as open when the visual viewport is below this share of the tallest it has
 * been at the current width. Browser toolbars move it by under ~10%; a keyboard takes 35% or more.
 */
const KB_RATIO = 0.78;

const vv = window.visualViewport;
if (vv) {
  let width = 0;
  let tallest = 0;
  const fit = () => {
    if (vv.scale > 1.01) return; // pinch-zoomed: leave the layout alone
    // A new width (rotation, a resized window) starts the measurement again; on a phone the
    // keyboard only ever changes the height. Focus is no guide: Android's back gesture closes
    // the keyboard but leaves the input focused.
    if (Math.abs(vv.width - width) > 1) {
      width = vv.width;
      tallest = 0;
    }
    tallest = Math.max(tallest, vv.height);
    body.classList.toggle('kb', touchOnly.matches && vv.height < tallest * KB_RATIO);
    html.style.setProperty('--vvh', `${vv.height}px`);
    html.style.setProperty('--vvt', `${vv.offsetTop}px`);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

showLabels();

// A saved run (see saveRun) wins over the URL and the stored settings: switch to it and carry on.
const saved = parseRun(storage.get(RUN_KEY), (id) => !!findQuiz(id), Date.now());
if (saved) {
  quiz = findQuiz(saved.quizId)!;
  mode = saved.mode;
  if (hasScope(quiz)) scope = saved.scope;
  history.replaceState(null, '', BASE + quiz.id + hashFor());
  apply(saved);
} else {
  clearRun(); // expired, unknown or corrupt
  syncFromUrl(true);
}
