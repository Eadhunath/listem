// The play area: an SVG map (easy/medium) or the names in rows by initial (hard).
// Built once per run; during a run only classes change.
import type { Mode, Quiz, Region } from './types';

export interface Board {
  /** Shows a region as named. */
  mark(id: string): void;
  /** Ends the run: shows the missed regions and, on maps, enables hover/tap to see names. */
  reveal(missed: string[]): void;
}

export function createBoard(
  root: HTMLElement,
  quiz: Quiz,
  mode: Mode,
  active: Set<string>,
  onPeek: (name: string | null) => void,
): Board {
  root.className = `stage ${mode}`;
  return mode === 'hard' ? createList(root, quiz) : createMap(root, quiz, mode, active, onPeek);
}

function createList(root: HTMLElement, quiz: Quiz): Board {
  const names = new Map(quiz.regions.map((r) => [r.id, r.name]));
  const list = document.createElement('div');
  list.className = 'list';
  root.replaceChildren(list);
  // One row per initial, made when its first name arrives, so an empty row never hints at
  // what is still missing. Each row is a letter and its names, as two cells of the grid.
  const rows = new Map<string, HTMLUListElement>();
  let latest: HTMLElement | undefined;

  const rowFor = (letter: string) => {
    let row = rows.get(letter);
    if (row) return row;
    const head = document.createElement('span');
    head.className = 'ltr';
    head.textContent = letter;
    head.setAttribute('aria-hidden', 'true');
    row = document.createElement('ul');
    const next = [...rows.keys()].filter((k) => k > letter).sort()[0];
    const before = next ? rows.get(next)!.previousElementSibling : null;
    list.insertBefore(head, before);
    list.insertBefore(row, before);
    rows.set(letter, row);
    return row;
  };

  const add = (id: string, cls: string) => {
    const name = names.get(id) ?? id;
    const li = document.createElement('li');
    li.className = cls;
    li.textContent = name;
    const row = rowFor(name.charAt(0).toUpperCase());
    const after = [...row.children].find((c) => (c.textContent ?? '').localeCompare(name) > 0);
    row.insertBefore(li, after ?? null);
    return li;
  };

  return {
    mark(id) {
      latest?.classList.remove('new');
      latest = add(id, 'new');
      latest.scrollIntoView({ block: 'nearest' });
    },
    reveal(missed) {
      for (const id of missed) add(id, 'miss');
    },
  };
}

function createMap(
  root: HTMLElement,
  quiz: Quiz,
  mode: Mode,
  active: Set<string>,
  onPeek: (name: string | null) => void,
): Board {
  const width = Number(quiz.viewBox.split(/[\s,]+/)[2]);
  const radius = +(width * 0.01).toFixed(2);
  const each = (f: (r: Region) => string) => quiz.regions.map(f).join('');
  // Paths, then leader lines, then dots, then names, so nothing paints over a dot or a name.
  // Labels are laid out at build time; CSS alone decides when each one shows.
  root.innerHTML =
    `<svg class="map ${mode}" viewBox="${quiz.viewBox}" font-size="${quiz.labelSize}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">` +
    (quiz.context?.length
      ? '<defs><pattern id="ctx-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
        '<line class="ctx-line" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>' +
        quiz.context.map((c) => `<path class="ctx" d="${c.d}"/>`).join('')
      : '') +
    (mode === 'medium' ? `<path class="outline" d="${quiz.outline}"/>` : '') +
    each((r) => `<path class="r${active.has(r.id) ? '' : ' off'}" data-id="${r.id}" d="${r.d}"/>`) +
    // Regions outside the run's scope (territories in states mode) get no label or leader.
    each(({ id, label: { leader: l } }) =>
      l && active.has(id) ? `<line class="ldr" data-id="${id}" x1="${l[0]}" y1="${l[1]}" x2="${l[2]}" y2="${l[3]}"/>` : '',
    ) +
    each((r) =>
      r.marker && active.has(r.id)
        ? `<circle class="r dot" data-id="${r.id}" cx="${r.marker[0]}" cy="${r.marker[1]}" r="${radius}"/>`
        : '',
    ) +
    each(({ id, label: { x, y, lines, leader } }) =>
      !active.has(id) ? '' :
      `<text class="lbl${leader ? ' out' : ''}" data-id="${id}" x="${x}" y="${y}">` +
      lines
        .map((s, i) => `<tspan x="${x}" dy="${i ? 1.15 : -0.575 * (lines.length - 1)}em">${esc(s)}</tspan>`)
        .join('') +
      '</text>',
    ) +
    (quiz.context ?? [])
      .map((c) => (c.label ? `<text class="ctx-lbl" x="${c.label[0]}" y="${c.label[1]}">${esc(c.name)}</text>` : ''))
      .join('') +
    '</svg>';

  const svg = root.firstElementChild as SVGSVGElement;
  const nodes = new Map<string, Element[]>();
  for (const el of svg.querySelectorAll('[data-id]')) {
    const id = el.getAttribute('data-id')!;
    nodes.set(id, [...(nodes.get(id) ?? []), el]);
  }
  const flag = (ids: string[], cls: string) => {
    for (const id of ids) for (const el of nodes.get(id) ?? []) el.classList.add(cls);
  };

  return {
    mark: (id) => flag([id], 'on'),
    reveal(missed) {
      flag(missed, 'miss');
      svg.classList.add('done');
      const names = new Map(quiz.regions.map((r) => [r.id, r.name]));
      svg.addEventListener('pointerover', (e) => {
        const id = (e.target as Element).getAttribute('data-id');
        onPeek((id && names.get(id)) || null);
      });
      // Touch pointers "leave" on lift; keep the tapped name visible.
      svg.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && onPeek(null));
    },
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
