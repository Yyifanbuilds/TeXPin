import {tr} from '../i18n.mjs';
import {applyEdits, textEdits} from './diff.mjs';

// A shared character can split a single rewrite into "insert + replace".
// If the other rewrite also covers that short island, ask about the whole
// phrase. Otherwise keep edits (including adjacent edits) independent.
function joinSplitEdits(base, edits, other) {
  if (edits.length < 2) return edits;
  const out = [];
  let j = 0;
  for (const edit of edits) {
    const prev = out.at(-1);
    const gap = prev && edit.start - prev.end;
    if (gap > 0 && gap <= 4 && (prev.start === prev.end || edit.start === edit.end || !prev.text || !edit.text)) {
      while (j < other.length && other[j].end <= prev.end) j++;
      const cross = other[j];
      const common = base.slice(prev.end, edit.start);
      if (cross && cross.start <= prev.end && cross.end >= edit.start && /^\p{Script=Han}+$/u.test(common)
          && (cross.start < prev.end || cross.end > edit.start || prev.start === prev.end || edit.start === edit.end)) {
        out[out.length - 1] = {start: prev.start, end: edit.end, text: prev.text + common + edit.text};
        continue;
      }
    }
    out.push(edit);
  }
  return out;
}

// Changes are expressed in coordinates of the *same* saved source. Adjacent
// edits are independent. Two insertions at the very same caret need a choice.
export function mergeSource(base, draft, latest, localEdits = null) {
  if (draft === latest || base === latest) return {text: draft, conflicts: []};
  if (base === draft) return {text: latest, conflicts: []};
  const local = localEdits ?? textEdits(base, draft);
  if (localEdits && applyEdits(base, local) !== draft) throw new Error(tr('修订快照不一致，已保留草稿。', 'The revision snapshot is inconsistent. Your draft is safe.'));
  const remote = textEdits(base, latest);
  const changes = [
    ...joinSplitEdits(base, local, remote).map(e => ({...e, mine: true})),
    ...joinSplitEdits(base, remote, local),
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  const result = [], conflicts = [];
  let line = 1, counted = 0;
  for (let i = 0; i < changes.length;) {
    const first = changes[i++], start = first.start;
    let end = first.end;
    const group = [first];
    while (i < changes.length) {
      const next = changes[i];
      if (next.start >= end && !(start === end && next.start === start && next.end === end)) break;
      group.push(next);
      end = Math.max(end, next.end);
      i++;
    }
    if (group.length === 1) {
      result.push(first);
      continue;
    }
    const mine = applyEdits(base, group.filter(e => e.mine), start, end);
    const theirs = applyEdits(base, group.filter(e => !e.mine), start, end);
    const change = {start, end, text: mine};
    if (mine !== theirs) {
      for (; counted < start; counted++) if (base[counted] === '\n') line++;
      change.conflict = conflicts.length;
      conflicts.push({
        start, end, mine, theirs, original: base.slice(start, end),
        line,
        before: base.slice(Math.max(0, start - 50), start).split('\n').at(-1),
        after: base.slice(end, end + 50).split('\n')[0],
      });
    }
    result.push(change);
  }
  if (!conflicts.length) return {text: applyEdits(base, result), conflicts};
  return {
    conflicts,
    resolve(choices) {
      if (!Array.isArray(choices) || conflicts.some((_, i) => typeof choices[i] !== 'string')) {
        throw new Error(tr('请先核对每处重叠修订。', 'Review each conflicting edit first.'));
      }
      return applyEdits(base, result.map(e => e.conflict === undefined
        ? e : {...e, text: choices[e.conflict]}));
    },
  };
}

// A push is a compare-and-save, never a blind overwrite. If the source changes
// during a review, rebase the reviewed result on the next version. A failed
// compile or an unavailable preview must not turn a successful save into a retry.
export async function pushDraft(snapshot, {read, write, resolve, pause}) {
  let {path, before, after, edits} = snapshot;
  let merged = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await read();
    if (current.path !== path) throw new Error(tr('当前主文件已切换，修订仍保留在原稿中。', 'The main file has changed. Your edits are still in the original draft.'));
    const latest = current.text;
    if (before.trim() && !latest.trim()) throw new Error(tr('源码暂时为空。请等待写入完成再推送，草稿已保留。', 'The source is empty. Wait for the write to finish, then apply your edits again. Your draft is safe.'));
    const plan = mergeSource(before, after, latest, edits);
    merged ||= latest !== before && latest !== after;
    if (plan.conflicts.length) {
      const choices = await resolve(plan.conflicts);
      if (!choices) return null;
      after = plan.resolve(choices);
      before = latest;
      edits = null;
      // The review could have taken minutes. Re-read before attempting a write.
      continue;
    }
    if (latest !== plan.text) {
      try {
        await write({path, before: latest, after: plan.text});
      } catch (error) {
        if (error.code !== 'SOURCE_CHANGED') throw error;
        await pause(120 * (attempt + 1));
        continue;
      }
    }
    return {text: plan.text, merged, version: latest === plan.text ? current.version : ''};
  }
  throw new Error(tr('源码仍在连续写入，修订已保留。稍后再按 Ctrl+S 即可继续合并。', 'The source is still being written. Your edits are safe. Press Ctrl+S again shortly to resume merging.'));
}
