// One run: matching, timing, counter and end-of-run hand-off to the results panel.
import { createBoard } from './map';
import { createMatcher, normalize } from './match';
import { keepKnown, type SavedRun } from './persist';
import { renderResults } from './results';
import type { Mode, Quiz, Region, RunResult, Scope } from './types';

export type State = 'idle' | 'running' | 'over';

export interface Elements {
  stage: HTMLElement;
  input: HTMLInputElement;
  /** "↵ enter" hint under the input, shown while an exact answer waits for Enter. */
  enter: HTMLElement;
  timer: HTMLElement;
  count: HTMLElement;
  peek: HTMLElement;
  live: HTMLElement;
  results: HTMLElement;
}

export interface Game {
  readonly state: State;
  /** Call on every input event. */
  input(): void;
  /** Call on Enter. */
  submit(): void;
  /** Call on Escape: clears the box; three quick presses give up. */
  escape(): void;
  /** Call on Tab. True when the game should restart: at once unless a run is in progress, then on the third quick press. */
  tab(): boolean;
  giveUp(): void;
  /** What a saved run needs, or null when no run is in progress. */
  progress(): Pick<SavedRun, 'named' | 'elapsedMs'> | null;
  destroy(): void;
}

export interface Hooks {
  /** Called when the run starts and after every accepted answer (not after the last one). */
  onProgress?: () => void;
  /** A saved run to continue: its regions start filled and the clock resumes from elapsedMs. */
  resume?: Pick<SavedRun, 'named' | 'elapsedMs'>;
}

/** Max gap between Escape (or Tab) presses that count towards a triple press. */
const ESC_GAP_MS = 600;
/** Pause on a pending answer before the Enter hint appears. */
const HINT_DELAY_MS = 400;

const formatTime = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function createGame(
  quiz: Quiz,
  mode: Mode,
  scope: Scope,
  /** Singular noun for the placeholder, e.g. "state or territory". */
  noun: string,
  el: Elements,
  onState: (state: State) => void,
  onRestart: () => void,
  hooks: Hooks = {},
): Game {
  const regions = scope === 'all' ? quiz.regions : quiz.regions.filter((r) => r.group === 'state');
  const byId = new Map(regions.map((r) => [r.id, r]));
  const matcher = createMatcher(regions);
  const board = createBoard(el.stage, quiz, mode, new Set(byId.keys()), (name) => (el.peek.textContent = name));
  const placeholder = `type ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}…`;
  const named: RunResult['named'] = [];
  let state: State = 'idle';
  let t0 = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let escs = 0;
  let lastEsc = 0;
  let tabs = 0;
  let lastTab = 0;
  let pending = false;
  let hintTimer: ReturnType<typeof setTimeout> | undefined;

  const { input } = el;
  input.disabled = false;
  input.value = '';
  input.className = '';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', `${noun} name`);
  el.enter.classList.remove('on');
  el.timer.textContent = formatTime(0);
  el.peek.textContent = '';
  el.results.hidden = true;
  el.results.replaceChildren();
  updateCount();
  setState('idle');
  if (hooks.resume) resume(hooks.resume);

  /** Continues a saved run: regions filled at once (no flash), clock running from where it was. */
  function resume(saved: NonNullable<Hooks['resume']>) {
    for (const n of keepKnown(saved.named, (id) => byId.has(id))) {
      named.push(n);
      board.mark(n.id);
    }
    if (!named.length) return;
    for (const a of el.stage.getAnimations?.({ subtree: true }) ?? []) a.finish();
    updateCount();
    t0 = performance.now() - Math.max(saved.elapsedMs, named[named.length - 1].t);
    if (named.length === regions.length) return end(false);
    setState('running');
    tick();
    note('run restored');
  }

  function setState(next: State) {
    state = next;
    onState(next);
  }

  function updateCount() {
    el.count.textContent = `${named.length}/${regions.length}`;
  }

  /** Repaints the timer, then sleeps until the displayed second changes. */
  function tick() {
    const ms = performance.now() - t0;
    el.timer.textContent = formatTime(ms);
    timer = setTimeout(tick, 1000 - (ms % 1000));
  }

  /**
   * Shows or hides the Enter hint. It appears only once typing pauses on a pending value, so
   * passing through "ne" on the way to "new york" (NE is Nebraska) does not flash it; it is
   * announced once per pending state, never again while the input stays pending.
   */
  function hint(on: boolean) {
    if (on === pending) return;
    pending = on;
    clearTimeout(hintTimer);
    if (!on) {
      el.enter.classList.remove('on');
      return;
    }
    hintTimer = setTimeout(() => {
      el.enter.classList.add('on');
      el.live.textContent = 'press enter to accept';
    }, HINT_DELAY_MS);
  }

  /** Shows a transient message in place of the placeholder (in body text colour) and announces it. */
  function note(text: string) {
    input.placeholder = text;
    input.classList.add('note');
    el.live.textContent = text;
  }

  /** Back to the idle placeholder. */
  function unnote() {
    input.placeholder = placeholder;
    input.classList.remove('note');
  }

  function accept(region: Region, typed?: string) {
    const t = performance.now() - t0;
    named.push(typed ? { id: region.id, t, typed } : { id: region.id, t });
    hint(false);
    board.mark(region.id);
    input.value = '';
    updateCount();
    el.live.textContent = `${region.name}, ${named.length} of ${regions.length}`;
    if (named.length === regions.length) end(false);
    else hooks.onProgress?.();
  }

  const isNamed = (id: string) => named.some((n) => n.id === id);

  function end(gaveUp: boolean) {
    clearTimeout(timer);
    hint(false);
    const elapsedMs = performance.now() - t0;
    const missed = regions.filter((r) => !isNamed(r.id)).map((r) => r.id);
    el.timer.textContent = formatTime(elapsedMs);
    el.live.textContent = `run over: ${named.length} of ${regions.length} in ${formatTime(elapsedMs)}`;
    board.reveal(missed);
    input.disabled = true;
    setState('over');
    el.results.hidden = false;
    const run: RunResult = {
      quizId: quiz.id,
      quizTitle: `${quiz.title} ${quiz.list}`,
      mode,
      scope,
      total: regions.length,
      elapsedMs,
      gaveUp,
      named,
      missed,
    };
    renderResults(el.results, run, quiz, onRestart);
  }

  return {
    get state() {
      return state;
    },

    input() {
      if (state === 'over') return;
      escs = 0;
      tabs = 0;
      input.classList.remove('dupe', 'shake');
      unnote();
      const value = input.value;
      if (!value.trim()) return hint(false);
      if (state === 'idle') {
        t0 = performance.now();
        setState('running');
        tick();
        hooks.onProgress?.();
      }
      const id = matcher.auto(value);
      // An exact answer held back because it could still grow ("washington" -> "washington dc").
      // No hint when Enter would only say "already named".
      if (!id) return hint(matcher.pending(value) && !isNamed(matcher.submit(value) ?? ''));
      hint(false);
      // An already-named exact match just dims the text; Enter clears it with a note.
      if (isNamed(id)) input.classList.add('dupe');
      else accept(byId.get(id)!);
    },

    submit() {
      if (state !== 'running' || !input.value.trim()) return;
      const id = matcher.submit(input.value);
      if (!id) {
        input.classList.remove('shake');
        void input.offsetWidth; // restart the animation
        input.classList.add('shake');
        el.live.textContent = 'no match';
      } else if (isNamed(id)) {
        input.value = '';
        hint(false);
        input.classList.remove('dupe');
        note(`${byId.get(id)!.name} already named`);
      } else {
        // Record the raw text only when it got in through typo tolerance.
        const region = byId.get(id)!;
        const n = normalize(input.value);
        const exact = [region.name, ...region.aliases].some((s) => normalize(s) === n);
        accept(region, exact ? undefined : input.value.trim());
      }
    },

    escape() {
      if (state === 'over') return;
      clearTimeout(noteTimer);
      input.value = '';
      hint(false);
      input.classList.remove('dupe', 'shake');
      unnote();
      if (state !== 'running') return void (escs = 0);
      const now = performance.now();
      escs = now - lastEsc < ESC_GAP_MS ? escs + 1 : 1;
      lastEsc = now;
      tabs = 0;
      if (escs >= 3) {
        end(true);
      } else if (escs === 2) {
        note('esc once more to give up');
        noteTimer = setTimeout(unnote, ESC_GAP_MS);
      }
    },

    tab() {
      if (state !== 'running') return true;
      const now = performance.now();
      tabs = now - lastTab < ESC_GAP_MS ? tabs + 1 : 1;
      lastTab = now;
      escs = 0;
      clearTimeout(noteTimer);
      if (tabs >= 3) return true;
      note(tabs === 2 ? 'tab once more to restart' : 'tab ×3 to restart');
      noteTimer = setTimeout(unnote, ESC_GAP_MS);
      return false;
    },

    giveUp() {
      if (state === 'running') end(true);
    },

    progress() {
      return state === 'running' ? { named: named.slice(), elapsedMs: performance.now() - t0 } : null;
    },

    destroy() {
      clearTimeout(timer);
      hint(false);
      clearTimeout(noteTimer);
    },
  };
}
