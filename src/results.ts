// End-of-run results panel: headline stats, pace graph, gap stats, typos, naming order, actions.
import './results.css';
import type { Quiz, RunResult } from './types';

type Named = RunResult['named'];

const pad = (n: number) => String(n).padStart(2, '0');

/** m:ss.t (tenths, truncated). */
export function fmtTime(ms: number): string {
  const t = Math.floor(Math.max(0, ms) / 100);
  return `${Math.floor(t / 600)}:${pad(Math.floor(t / 10) % 60)}.${t % 10}`;
}

/** m:ss (seconds, truncated). */
export function fmtClock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** Short duration: "0.8s", "41s", "2:05". Truncated like the clocks, so no unit ever rolls over. */
export function fmtGap(ms: number): string {
  if (ms >= 60_000) return fmtClock(ms);
  return ms < 10_000 ? `${(Math.floor(ms / 100) / 10).toFixed(1)}s` : `${Math.floor(ms / 1000)}s`;
}

export function shareText(run: RunResult, url: string): string {
  const { quizTitle, mode, named, total, elapsedMs } = run;
  return `listem · ${quizTitle} · ${mode} · ${named.length}/${total} · ${fmtClock(elapsedMs)}\n${url}`;
}

/**
 * Link back to the exact quiz, mode and scope of a run. Explicit even for easy (`#easy`), so the
 * recipient's own stored preference does not replace it. `scoped`: the quiz has a scope toggle.
 */
export function shareUrl(origin: string, run: RunResult, scoped: boolean): string {
  const scope = scoped && run.scope === 'all' ? '/all' : '';
  return `${origin}${import.meta.env.BASE_URL}${run.quizId}#${run.mode}${scope}`;
}

export interface GapStats {
  fastest: number;
  longest: number;
  /** Id of the region named right after the longest gap. */
  longestBefore: string;
  /** Mean ms per region named. */
  avg: number;
}

/** Gaps between consecutive names, the first measured from the start. Null when nothing was named. */
export function gapStats(named: Named): GapStats | null {
  if (!named.length) return null;
  let prev = 0;
  let fastest = Infinity;
  let longest = -1;
  let longestBefore = '';
  for (const { id, t } of named) {
    const gap = t - prev;
    prev = t;
    fastest = Math.min(fastest, gap);
    if (gap > longest) [longest, longestBefore] = [gap, id];
  }
  return { fastest, longest, longestBefore, avg: prev / named.length };
}

/** Names accepted through typo tolerance, in the order named. */
export function acceptedTypos(named: Named): { id: string; typed: string }[] {
  return named.flatMap(({ id, typed }) => (typed?.trim() ? [{ id, typed: typed.trim() }] : []));
}

/**
 * Name-column width for a list, in ch: sized to the longest label, clamped so short lists stay
 * compact and one very long name cannot force a single column (it ellipsizes instead).
 */
export function nameWidth(labels: string[]): number {
  return Math.min(Math.max(10, ...labels.map((l) => l.length)), 27);
}

export interface PaceGraph {
  /** ms represented by the full x axis. */
  span: number;
  /** Count represented by the full y axis. */
  top: number;
  /** One per named region, in percent of the plot box (x right, y down). */
  points: { x: number; y: number }[];
}

export function paceGraph(named: Named, elapsedMs: number, total: number): PaceGraph {
  const span = Math.max(elapsedMs, named[named.length - 1]?.t ?? 0, 1);
  const top = Math.max(total, named.length, 1);
  const points = named.map(({ t }, i) => ({ x: (t / span) * 100, y: 100 - ((i + 1) / top) * 100 }));
  return { span, top, points };
}

/** Stepped path through the points, from the origin to the right edge. */
export function stepPath(points: PaceGraph['points']): string {
  return `M0 100${points.map((p) => `H${p.x.toFixed(2)}V${p.y.toFixed(2)}`).join('')}H100`;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

/** "label value" pair used in the stat rows. */
function stat(label: string, value: string, cls = 'res-stat'): HTMLElement {
  const el = h('div', cls);
  el.append(h('div', 'res-label', label), h('div', 'res-value', value));
  return el;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea');
    ta.value = text;
    ta.readOnly = true; // no on-screen keyboard
    ta.style.cssText = 'position:fixed;opacity:0;font-size:16px'; // 16px: no iOS zoom on focus
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length); // iOS ignores select()
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function renderResults(root: HTMLElement, run: RunResult, quiz: Quiz, onRestart: () => void): void {

  const names = new Map(quiz.regions.map((r) => [r.id, r.name]));
  const name = (id: string) => names.get(id) ?? id;
  const n = run.named.length;
  const panel = h('section', 'res');
  panel.setAttribute('aria-label', 'results');

  // 1. headline
  const stats = h('div', 'res-stats');
  const count = stat('named', `${n}`);
  count.lastChild!.appendChild(h('span', 'res-dim', `/${run.total}`));
  stats.append(stat('time', fmtTime(run.elapsedMs)), count);
  // Scope is shown (and shared) only for quizzes that have territories to include.
  const scoped = quiz.regions.some((r) => r.group === 'territory');
  const scopeText = scoped ? ` · ${run.scope === 'all' ? 'states + territories' : 'states'}` : '';
  const meta = h('p', 'res-meta', `${run.quizTitle} · ${run.mode}${scopeText}`);
  if (run.gaveUp) meta.append(' · ', h('span', 'res-quit', 'gave up'));
  else if (n === run.total) meta.append(' · ', h('span', 'res-done', 'complete'));
  const head = h('div', 'res-head');
  head.append(stats, meta);

  // 2. pace graph
  const { span, top, points } = paceGraph(run.named, run.elapsedMs, run.total);
  const yTicks = [...new Set([0, Math.round(top / 2), top])];
  const plot = h('div', 'res-plot');
  plot.setAttribute('role', 'img');
  plot.setAttribute('aria-label', 'named over time');
  plot.innerHTML =
    `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">` +
    `<path class="res-grid" d="${yTicks.map((v) => `M0 ${100 - (v / top) * 100}H100`).join('')}"/>` +
    `<path class="res-line" d="${stepPath(points)}"/></svg>`;
  for (const v of yTicks) {
    const lab = h('span', 'res-ax res-y', `${v}`);
    lab.style.top = `${100 - (v / top) * 100}%`;
    plot.append(lab);
  }
  const xLabels = new Map<string, number>();
  for (const x of [0, 50, 100]) {
    const text = fmtClock((span * x) / 100);
    if (!xLabels.has(text)) xLabels.set(text, x);
  }
  for (const [text, x] of xLabels) {
    const lab = h('span', 'res-ax res-x', text);
    lab.style.left = `${x}%`;
    lab.style.transform = `translateX(-${x}%)`;
    plot.append(lab);
  }
  const readout = h('p', 'res-readout');
  if (points.length) {
    const dot = h('span', 'res-dot');
    dot.hidden = true;
    plot.append(dot);
    const pick = (e: PointerEvent) => {
      const r = plot.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 100;
      let i = 0;
      points.forEach((p, j) => {
        if (Math.abs(p.x - x) < Math.abs(points[i].x - x)) i = j;
      });
      dot.hidden = false;
      dot.style.left = `${points[i].x}%`;
      dot.style.top = `${points[i].y}%`;
      readout.textContent = `${i + 1} · ${name(run.named[i].id)} · ${fmtTime(run.named[i].t)}`;
    };
    plot.addEventListener('pointermove', pick);
    plot.addEventListener('pointerdown', pick);
  }
  const graph = h('div', 'res-graph');
  graph.append(plot);
  const pace = h('div', 'res-pace');
  pace.append(graph, readout);

  // 3. gap stats
  const gaps = gapStats(run.named);
  const extra = h('div', 'res-extra');
  if (gaps) {
    if (n > 1) {
      extra.append(
        stat('fastest', fmtGap(gaps.fastest), 'res-pair'),
        stat('longest pause', `${fmtGap(gaps.longest)} before ${name(gaps.longestBefore)}`, 'res-pair'),
      );
    }
    extra.append(stat('avg', `${fmtGap(gaps.avg)} each`, 'res-pair'));
  }

  // 4. typos let through
  const typoList = acceptedTypos(run.named);
  const typos = h('div', 'res-typos');
  if (typoList.length) {
    const ul = h('ul');
    for (const { id, typed } of typoList) {
      const li = h('li');
      li.title = `${typed} → ${name(id)}`;
      li.append(h('span', 'res-typed', typed), h('span', 'res-arrow', ' → '), name(id));
      ul.append(li);
    }
    typos.append(h('div', 'res-label', 'typos let through'), ul);
  }

  // 5. order + missed: one line per entry; columns sized to the names (see results.css)
  const lists = h('div', 'res-lists');
  const list = (tag: 'ol' | 'ul', cls: string, labels: string[]) => {
    const el = h(tag, cls);
    el.style.setProperty('--res-w', `${nameWidth(labels)}ch`);
    return el;
  };
  if (n) {
    const order = list('ol', 'res-cols', run.named.map(({ id }) => name(id)));
    const typedBy = new Map(typoList.map((x) => [x.id, x.typed]));
    for (const { id, t } of run.named) {
      const li = h('li');
      const label = h('span', 'res-name', name(id));
      const typed = typedBy.get(id);
      li.title = typed ? `${name(id)} · typed ${typed}` : name(id);
      if (typed) label.classList.add('res-typo');
      li.append(label, h('span', 'res-t', fmtClock(t)));
      order.append(li);
    }
    lists.append(h('div', 'res-label', 'order'), order);
  }
  if (run.missed.length) {
    const labels = run.missed.map(name).sort((a, b) => a.localeCompare(b));
    const missed = list('ul', 'res-cols res-missed', labels);
    for (const label of labels) {
      const li = h('li');
      li.title = label;
      li.append(h('span', 'res-name', label));
      missed.append(li);
    }
    lists.append(h('div', 'res-label res-miss', 'missed'), missed);
  }

  // 6. actions
  const copyBtn = h('button', 'res-btn', 'copy result');
  const restartBtn = h('button', 'res-btn', 'restart');
  copyBtn.type = restartBtn.type = 'button';
  copyBtn.dataset.copy = ''; // main.ts clicks it for the `c` key
  let flash = 0;
  copyBtn.addEventListener('click', async (e) => {
    const ok = await copyText(shareText(run, shareUrl(location.origin, run, scoped)));
    // A real click keeps focus on the button; the `c` key (detail 0) leaves it on the page so the
    // next tab still restarts.
    if (e.detail) copyBtn.focus();
    copyBtn.textContent = ok ? 'copied' : 'copy failed';
    clearTimeout(flash);
    flash = window.setTimeout(() => (copyBtn.textContent = 'copy result'), 1500);
  });
  restartBtn.addEventListener('click', onRestart);
  const actions = h('div', 'res-actions');
  actions.append(copyBtn, restartBtn);
  const hint = h('p', 'res-hint');
  hint.append(h('kbd', 'res-key', 'tab'), ' to restart · ', h('kbd', 'res-key', 'c'), ' to copy');
  const foot = h('div', 'res-foot');
  foot.append(actions, hint);

  panel.append(head, pace, extra, typos, lists, foot);
  root.replaceChildren(panel);
}
