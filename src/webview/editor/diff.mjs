import {tr} from '../i18n.mjs';
// Half-open coordinates in the original [start,end) and the edit [from,to).
// Prefix/suffix trimming and a bounded Myers search keep keystrokes inexpensive.
// On a large rewrite, split around a surviving run instead of marking the whole
// middle of a paragraph as replaced just because its length is above a cutoff.
function matchingRun(a, b, lo, hi, left, right) {
  const size = 6;
  if (Math.min(hi - lo, right - left) < size) return null;
  const mid = (lo + hi - size) / 2;
  const index = new Map();
  const key = (seq, i) => seq.slice(i, i + size).join('\0');
  for (let i = lo; i <= hi - size; i += size) {
    const k = key(a, i);
    if (!index.has(k) || Math.abs(i - mid) < Math.abs(index.get(k) - mid)) index.set(k, i);
  }
  const center = (left + right - size) / 2;
  let best = null, distance = Infinity;
  for (let j = left; j <= right - size; j++) {
    const i = index.get(key(b, j));
    if (i === undefined) continue;
    const d = Math.abs(j - center) + Math.abs(i - mid);
    if (d < distance && a.slice(i, i + size).every((v, n) => v === b[j + n])) {
      best = [i, j, size];
      distance = d;
    }
  }
  return best;
}

export function diffRanges(a, b) {
  const edits = [];
  function emit(start, end, from, to) {
    if (start === end && from === to) return;
    const prev = edits.at(-1);
    if (prev && prev.end === start && prev.to === from) {
      prev.end = end;
      prev.to = to;
    } else edits.push({start, end, from, to});
  }

  function visit(lo, hi, left, right, depth) {
    while (lo < hi && left < right && a[lo] === b[left]) { lo++; left++; }
    while (lo < hi && left < right && a[hi - 1] === b[right - 1]) { hi--; right--; }
    const n = hi - lo, m = right - left;
    if (!n || !m) return emit(lo, hi, left, right);
    const budget = Math.min(256, Math.max(16, Math.floor(2000000 / (n + m))));
    if (Math.abs(n - m) <= budget) {
      // Each diagonal keeps only its furthest point and the path to that point.
      const frontier = new Map([[0, {x: 0, path: null}]]);
      for (let d = 1; d <= budget; d++) {
        for (let k = -d; k <= d; k += 2) {
          const del = frontier.get(k - 1), ins = frontier.get(k + 1);
          const add = k === -d || (k !== d && del.x < ins.x);
          const prev = add ? ins : del;
          let x = prev.x + (add ? 0 : 1), y = x - k;
          const path = {x, y, add, prev: prev.path};
          while (x < n && y < m && a[lo + x] === b[left + y]) { x++; y++; }
          if (x === n && y === m) {
            const steps = [];
            for (let step = path; step; step = step.prev) steps.push(step);
            for (const step of steps.reverse()) {
              const end = lo + step.x, to = left + step.y;
              emit(end - (step.add ? 0 : 1), end, to - (step.add ? 1 : 0), to);
            }
            return;
          }
          frontier.set(k, {x, path});
        }
      }
    }
    const run = depth < 18 && matchingRun(a, b, lo, hi, left, right);
    if (!run) return emit(lo, hi, left, right);
    const [i, j, size] = run;
    visit(lo, i, left, j, depth + 1);
    visit(i + size, hi, j + size, right, depth + 1);
  }
  visit(0, a.length, 0, b.length, 0);
  return edits;
}

export const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

function lines(text) {
  // A repeated blank line cannot identify a paragraph after an AI inserts
  // another paragraph above it. Keep separators with their preceding line.
  const parts = text.match(/[^\n]*\n(?:[ \t]*\n)*|[^\n]+$/g) || [];
  return withOffsets(parts);
}

function withOffsets(parts) {
  const offsets = [0];
  for (const part of parts) offsets.push(offsets.at(-1) + part.length);
  return {parts, offsets};
}

// A command name, citation/label, or inline formula is indivisible during a
// three-way merge. Treat a Latin word or decimal as a unit, so a partial
// letter match cannot leave a fragment of a rejected replacement behind.
// The visual revision marks still compare individual graphemes.
const atom = /\\(?:cite[tp]?|(?:eq|auto|page)?ref|label|begin|end)\*?(?:\[[^\]\n]*\])*\{[^{}\n]*\}|\\\((?:\\(?!\))|[^\\\n])*\\\)|\$(?:\\.|[^$\\\n])+\$|\\(?:[a-zA-Z@]+\*?|[^\n])|(?:[A-Za-z]\p{M}*)+|[0-9]+(?:\.[0-9]+)?/gu;
function texParts(text) {
  const parts = [];
  let pos = 0;
  const add = end => {
    for (const {segment} of graphemes.segment(text.slice(pos, end))) parts.push(segment);
  };
  for (const m of text.matchAll(atom)) {
    add(m.index);
    parts.push(m[0]);
    pos = m.index + m[0].length;
  }
  add(text.length);
  return withOffsets(parts);
}

export function textEdits(base, changed) {
  if (base === changed) return [];
  const a = lines(base), b = lines(changed);
  const edits = [];
  for (const h of diffRanges(a.parts, b.parts)) {
    const start = a.offsets[h.start], end = a.offsets[h.end];
    const replacement = changed.slice(b.offsets[h.from], b.offsets[h.to]);
    if (start === end || !replacement) {
      edits.push({start, end, text: replacement});
      continue;
    }
    const old = texParts(base.slice(start, end)), next = texParts(replacement);
    for (const change of diffRanges(old.parts, next.parts)) {
      edits.push({
        start: start + old.offsets[change.start], end: start + old.offsets[change.end],
        text: replacement.slice(next.offsets[change.from], next.offsets[change.to]),
      });
    }
  }
  return edits;
}

export function applyEdits(base, edits, start = 0, end = base.length) {
  let out = '', cursor = start;
  for (const change of edits) {
    if (change.start < cursor || change.end < change.start || change.end > end) {
      throw new Error(tr('修订范围不一致，已保留草稿。', 'The edit ranges are inconsistent. Your draft is safe.'));
    }
    out += base.slice(cursor, change.start) + change.text;
    cursor = change.end;
  }
  return out + base.slice(cursor, end);
}

export function mapOffset(offset, edits) {
  let delta = 0;
  for (const edit of edits) {
    if (offset < edit.start) break;
    if (offset < edit.end) return delta + edit.start + Math.min(offset - edit.start, edit.text.length);
    delta += edit.text.length - (edit.end - edit.start);
  }
  return offset + delta;
}
