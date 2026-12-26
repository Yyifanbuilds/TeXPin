import {serializeUnitsToLatex} from './latex-blocks.mjs';
import {unitsToPlainText} from './positions.mjs';

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function action(label, title, click) {
  const button = el('button', 'rich-review-action', label);
  button.type = 'button';
  button.title = title;
  button.onclick = click;
  button.onpointerdown = e => e.preventDefault();
  return button;
}

// Group nearby edits for reading only. Never absorb the unchanged text into a
// deletion or insertion: it is shown in the normal ink on both sides.
export function reviewGroups(ops) {
  const groups = [];
  let pos = 0, active;
  for (let i = 0; i < ops.length; i++) {
    const run = ops[i];
    if (run.op === 'same') {
      // A long rewrite can share a full stop or a few characters with the
      // old sentence. Keep that pair together, with shared text unmarked.
      const rewrite = active?.added && active.deleted && active.added + active.deleted >= 12
        && ops[i + 1]?.op === 'deleted' && ops[i + 2]?.op === 'added';
      if (active && i + 1 < ops.length && run.units.length <= (rewrite ? 6 : 4) &&
          !run.units.some(u => u.type === 'chip' || u.ch === '\n' || (!rewrite && /[。！？]/u.test(u.ch)))) {
        active.runs.push(run);
        active.end += run.units.length;
      } else active = null;
    } else {
      if (!active) {
        active = {start: pos, end: pos, runs: [], added: 0, deleted: 0};
        groups.push(active);
      }
      active.runs.push(run);
      active[run.op] += run.units.length;
      if (run.op === 'added') active.end += run.units.length;
    }
    if (run.op !== 'deleted') pos += run.units.length;
  }
  return groups;
}

function changeRow(track, change, revert) {
  const row = el('div', 'rich-change');
  const pair = change.added && change.deleted;
  const body = el('div', 'rich-change-body');
  const old = change.runs.filter(r => r.op !== 'added').flatMap(r => r.units);
  const next = change.runs.filter(r => r.op !== 'deleted').flatMap(r => r.units);
  const format = pair && unitsToPlainText(old) === unitsToPlainText(next);
  function line(kind, label) {
    const line = el('div', 'rich-change-line is-' + kind);
    const content = el('span', 'rich-change-text');
    for (const run of change.runs) {
      if (run.op === 'same') content.append(unitsToPlainText(run.units));
      if (run.op !== kind) continue;
      const text = format ? serializeUnitsToLatex(run.units) : unitsToPlainText(run.units);
      content.append(el(kind === 'added' ? 'ins' : 'del', '', text === '\n' ? '段落标记 ¶' : text.trim() ? text : '␣'.repeat(text.length)));
    }
    line.append(el('span', 'rich-change-label', label), content);
    body.append(line);
  }
  if (change.deleted) line('deleted', pair ? '改前' : '删除');
  if (change.added) line('added', pair ? '改后' : '新增');
  row.append(body);
  if (!track.block?.deleted && !track.block?.inserted && track.el.isContentEditable) {
    row.append(action('还原', '仅还原这处修订', () => revert(track, change, old)));
  }
  return row;
}

// The review is a sibling of the edited block. Old text never participates in
// selection, line breaking, composition, clipboard data, or TeX serialization.
export function mountReview({container, sheet, invalidate, revert}) {
  const modes = el('div', 'rich-review-modes');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '修订显示');
  const details = new Map();
  const rows = new WeakMap();

  function update(card) {
    if (!card) return;
    const previous = details.get(card);
    const top = previous?.scrollTop || 0;
    if (previous) {
      previous.remove();
      details.delete(card);
    }
    if (container.dataset.review !== 'all' || !card.classList.contains('is-dirty') || !card.isConnected) return;
    const list = el('aside', 'rich-change-list');
    list.setAttribute('aria-label', '本段修订明细');
    for (const ed of card.querySelectorAll('[contenteditable]')) {
      const track = ed._track;
      if (!track || (track.block?.inserted && !track.changes.some(change => change.deleted))) continue;
      for (const change of track.changes || []) {
        const row = changeRow(track, change, revert);
        rows.set(change, row);
        list.append(row);
      }
    }
    if (list.childElementCount) {
      card.after(list);
      details.set(card, list);
      list.scrollTop = top;
    }
  }

  function clear() {
    for (const list of details.values()) list.remove();
    details.clear();
  }

  function show(mode) {
    const focused = document.activeElement?.closest?.('.rich-block');
    const y = focused?.getBoundingClientRect().top;
    container.dataset.review = mode;
    for (const button of modes.children) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    clear();
    if (mode === 'all') for (const card of sheet.querySelectorAll('.rich-block.is-dirty')) update(card);
    if (focused?.isConnected) container.scrollTop += focused.getBoundingClientRect().top - y;
    invalidate();
  }
  for (const [mode, name, title] of [
    ['all', '全部', '显示修订明细，改前与改后分行对照'],
    ['simple', '简洁', '只标记新增文字和删除位置'],
    ['clean', '无标记', '只看修改后的正文，继续编辑并保留修订'],
  ]) {
    const button = action(name, title, () => show(mode));
    button.dataset.mode = mode;
    modes.append(button);
  }
  function reveal(change) {
    if (container.dataset.review !== 'all') show('all');
    const row = rows.get(change);
    if (!row?.isConnected) return;
    row.scrollIntoView({block: 'nearest', inline: 'nearest'});
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      row.animate([{backgroundColor: 'var(--accent-soft)'}, {backgroundColor: 'transparent'}], 1200);
    }
  }
  show('all');
  return {modes, update, clear, show, reveal};
}

// A non-modal review keeps the draft usable. Confirming is explicit, including
// when a deletion or the manually composed result is an empty string.
export function resolveConflicts(host, conflicts) {
  return new Promise(resolve => {
    const pane = el('section', 'rich-conflicts');
    pane.setAttribute('aria-label', '合并重叠修订');
    const head = el('div', 'rich-conflict-head');
    const count = el('strong');
    const body = el('div', 'rich-conflict-body');
    const footer = el('div', 'rich-conflict-footer');
    const choices = new Array(conflicts.length);
    const drafts = new Map();
    let index = 0;
    const close = result => { pane.remove(); resolve(result); };
    const cancel = action('稍后处理', '取消本次推送，保留完整草稿', () => close(null));
    const prev = action('上一处', '上一处重叠修订', () => { index--; draw(); });
    const next = action('下一处', '下一处重叠修订', () => { index++; draw(); });
    const save = action('合并并推送', '核对最新源码后推送本次快照', () => close(choices.map(c => c.text)));
    save.classList.add('is-primary');
    head.append(count, cancel);
    footer.append(prev, next, save);
    function draw() {
      const c = conflicts[index];
      count.textContent = '同一处被修改 · ' + (index + 1) + ' / ' + conflicts.length + '　原稿第 ' + c.line + ' 行';
      const context = el('div', 'rich-conflict-context');
      context.append(c.before, el('mark', '', c.original || '〔插入位置〕'), c.after);
      const field = el('textarea', 'rich-conflict-input');
      field.setAttribute('aria-label', '手动合并这一处的 TeX 源码');
      field.rows = 2;
      field.spellcheck = false;
      field.value = drafts.get(index) ?? c.mine;
      const options = el('div', 'rich-conflict-options');
      const choose = (kind, text) => {
        choices[index] = {kind, text};
        refresh();
      };
      for (const [kind, name, value] of [['mine', '采用我的修改', c.mine], ['theirs', '采用最新源码', c.theirs]]) {
        const button = action('', name, () => choose(kind, value));
        button.dataset.choice = kind;
        button.append(el('strong', '', name), el('span', '', value || '〔删除〕'));
        options.append(button);
      }
      const manual = action('采用手动合并', '仅替换上面高亮的范围', () => choose('manual', field.value));
      manual.dataset.choice = 'manual';
      field.oninput = () => { drafts.set(index, field.value); choose('manual', field.value); };
      const custom = el('div', 'rich-conflict-custom');
      custom.append(field, manual);
      body.replaceChildren(context, options, custom);
      body.scrollTop = 0;
      function refresh() {
        for (const b of body.querySelectorAll('[data-choice]')) {
          b.setAttribute('aria-pressed', String(b.dataset.choice === choices[index]?.kind));
        }
        prev.disabled = index === 0;
        next.disabled = index === conflicts.length - 1;
        save.disabled = choices.filter(Boolean).length !== conflicts.length;
      }
      refresh();
    }
    pane.append(head, body, footer);
    host.append(pane);
    draw();
  });
}
