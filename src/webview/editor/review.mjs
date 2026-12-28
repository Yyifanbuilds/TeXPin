import {bindUI, tr} from '../i18n.mjs';
import {serializeUnitsToLatex} from './latex-blocks.mjs';
import {unitsToPlainText} from './positions.mjs';

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) bindUI(node, text);
  return node;
}

function action(label, title, click) {
  const button = el('button', 'rich-review-action', label);
  button.type = 'button';
  bindUI(button, title, 'title');
  button.onclick = click;
  button.onpointerdown = e => e.preventDefault();
  return button;
}

// Group nearby edits for reading only. Never absorb the unchanged text into a
// deletion or insertion: it is shown in the normal ink on both sides.
export function reviewGroups(ops, previous = []) {
  const groups = [];
  // A new edit next to an existing one must remain independently restorable.
  const owners = new WeakMap();
  for (const change of previous) for (const run of change.runs) {
    if (run.op !== 'same') for (const unit of run.units) owners.set(unit, change);
  }
  let pos = 0, active;
  for (let i = 0; i < ops.length; i++) {
    const run = ops[i];
    if (run.op === 'same') {
      // A long rewrite can share a full stop or a few characters with the
      // old sentence. Keep that pair together, with shared text unmarked.
      const a = ops[i + 1], b = ops[i + 2];
      const removed = a?.op === 'deleted' ? a.units.length : 0;
      const add = removed ? b : a;
      const written = add?.op === 'added' ? add.units.length : 0;
      const size = run.units.length;
      const total = active ? active.added + active.deleted + removed + written : 0;
      const rewrite = total >= Math.max(6, size * 3)
        && (active?.added || written) && (active?.deleted || removed);
      const inline = size === 1 && /[ \t]/.test(run.units[0].ch) && total >= 4;
      if (active && a && owners.get(active.runs[0].units[0]) === owners.get(a.units[0])
          && size <= (total > 20 ? 6 : 4) && (rewrite || inline) &&
          !run.units.some(u => u.type === 'chip' || u.ch === '\n' || (total < 14 && /[。！？]/u.test(u.ch)))) {
        active.runs.push(run);
        active.end += run.units.length;
      } else active = null;
    } else {
      if (!active) {
        active = {number: groups.length + 1, start: pos, end: pos, runs: [], added: 0, deleted: 0};
        groups.push(active);
      }
      active.runs.push(run);
      active[run.op] += run.units.length;
      if (run.op === 'added') active.end += run.units.length;
    }
    if (run.op !== 'deleted') pos += run.units.length;
  }
  for (const change of groups) {
    const {runs, deleted, added} = change;
    const paragraphs = runs.reduce((n, r) => r.op === 'deleted'
      ? n + r.units.reduce((sum, u) => sum + Number(!!u.paragraph), 0) : n, 0);
    const text = omit => runs.map(r => r.op === omit ? '' : unitsToPlainText(r.units)).join('');
    change.format = deleted === added && text('added') === text('deleted');
    change.removed = change.format ? 0 : deleted - paragraphs;
    change.written = change.format ? 0 : added;
    change.paragraphs = paragraphs;
  }
  return groups;
}

function describe(change, en = false) {
  if (en) return [
    change.removed && change.removed + ' deleted',
    change.written && change.written + ' inserted',
    change.paragraphs && 'paragraphs merged',
    change.format && 'formatting changed',
  ].filter(Boolean).join(', ');
  return [
    change.removed && '删除 ' + change.removed,
    change.written && '新增 ' + change.written,
    change.paragraphs && '合并 ' + change.paragraphs + ' 个段落标记',
    change.format && '调整格式',
  ].filter(Boolean).join('，');
}

// The marker has no text nodes. It is not a character in the editable model,
// the clipboard, the accessible name of adjacent text, or the TeX source.
function numberMarker(change, number) {
  const marker = change.marker;
  change.number = number;
  marker.firstElementChild.dataset.number = number;
  const label = '第 ' + number + ' 处，' + describe(change);
  const english = 'Change ' + number + ', ' + describe(change, true);
  bindUI(marker, [label + '，查看明细', english + ', show details'], 'aria-label');
  bindUI(marker, [
    label + (change.preview ? '\n原文：' + change.preview : '') + '\n点击查看修订',
    english + (change.preview ? '\nOriginal: ' + change.preview : '') + '\nClick to review'
  ], 'title');
}

function changeRow(track, change, revert, renderChips) {
  const row = el('div', 'rich-change');
  const pair = change.added && change.deleted;
  const body = el('div', 'rich-change-body');
  const old = change.runs.filter(r => r.op !== 'added').flatMap(r => r.units);
  const format = change.format;
  const jumpLabel = ['定位到正文中的第 ' + change.number + ' 处修订', 'Go to change ' + change.number + ' in the text'];
  const jump = action(String(change.number), jumpLabel, () => {
    change.marker.scrollIntoView({block: 'center', inline: 'nearest'});
    flash(change.marker);
  });
  jump.classList.add('rich-change-number');
  bindUI(jump, jumpLabel, 'aria-label');
  row.append(jump);
  function line(kind, label) {
    const line = el('div', 'rich-change-line is-' + kind);
    const content = el('span', 'rich-change-text');
    for (const run of change.runs) {
      if (run.op === 'same') content.append(unitsToPlainText(run.units));
      if (run.op !== kind) continue;
      const span = el(kind === 'added' ? 'ins' : 'del');
      if (renderChips && run.units.some(u => u.type === 'chip')) {
        renderChips(span, run.units);
      } else {
        const text = format ? serializeUnitsToLatex(run.units) : unitsToPlainText(run.units);
        bindUI(span, text === '\n' ? ['段落标记 ¶', 'Paragraph break ¶'] : text.trim() ? text : '␣'.repeat(text.length));
      }
      content.append(span);
    }
    line.append(el('span', 'rich-change-label', label), content);
    body.append(line);
  }
  if (change.deleted) line('deleted', (pair ? ['改前', 'Before'] : ['删除', 'Deleted']).map(s => s + (change.removed ? ' −' + change.removed : '')));
  if (change.added) line('added', (pair ? ['改后', 'After'] : ['新增', 'Added']).map(s => s + (change.written ? ' +' + change.written : '')));
  row.append(body);
  if (!track.block?.deleted && track.el.isContentEditable) {
    row.append(action(['还原', 'Revert'], ['仅还原这处修订', 'Revert this change only'], () => revert(track, change, old)));
  }
  return row;
}

function flash(node) {
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    node.animate([{backgroundColor: 'var(--accent-soft)'}, {backgroundColor: 'transparent'}], 1200);
  }
}

// The review is a sibling of the edited block. Old text never participates in
// selection, line breaking, composition, clipboard data, or TeX serialization.
export function mountReview({container, sheet, invalidate, revert, renderChips}) {
  const modes = el('div', 'rich-review-modes');
  modes.setAttribute('role', 'group');
  bindUI(modes, ['修订显示', 'Show changes'], 'aria-label');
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
    if (!card.classList.contains('is-dirty') || !card.isConnected || card.hidden) return;
    const list = container.dataset.review === 'all' ? el('aside', 'rich-change-list') : null;
    let count = 0, removed = 0, written = 0;
    for (const ed of card.querySelectorAll('[contenteditable="true"]')) {
      const track = ed._track;
      for (const change of track?.changes ?? []) {
        if (!change.marker) continue;
        count++;
        if (change.number !== count) numberMarker(change, count);
        if (!list) continue;
        removed += change.removed;
        written += change.written;
        const row = changeRow(track, change, revert, renderChips);
        rows.set(change, row);
        list.append(row);
      }
    }
    if (!list || !count) return;
    bindUI(list, ['本段修订明细', 'Changes in this paragraph'], 'aria-label');
    if (count > 1) {
      const summary = el('div', 'rich-change-summary');
      summary.append(el('span', '', ['共 ' + count + ' 处', count + ' changes']));
      if (removed) summary.append(el('span', 'is-deleted', ['删除 ' + removed, removed + ' deleted']));
      if (written) summary.append(el('span', 'is-added', ['新增 ' + written, written + ' added']));
      list.prepend(summary);
    }
    card.after(list);
    details.set(card, list);
    if (top) list.scrollTop = top;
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
    ['all', ['全部', 'All'], ['显示修订明细，改前与改后分行对照', 'Show the original and revised text on separate lines']],
    ['simple', ['简洁', 'Simple'], ['只显示修订编号和新增文字，点编号查看明细', 'Show change numbers and insertions. Click a number for details']],
    ['clean', ['无标记', 'Clean'], ['只看修改后的正文，继续编辑并保留修订', 'Hide markup and keep tracking changes']],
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
    flash(row);
  }

  function marker(change) {
    const mark = action('', '', () => reveal(change));
    mark.className = 'rich-rev-mark';
    mark.contentEditable = 'false';
    const counts = el('span', 'rich-rev-count');
    mark.append(el('span', 'rich-rev-index'), counts);
    mark.onkeydown = e => e.stopPropagation();
    mark.ondblclick = e => e.stopPropagation();
    change.marker = mark;
    if (change.removed) {
      counts.dataset.deleted = '−' + change.removed;
      change.preview = change.runs.filter(r => r.op === 'deleted')
        .map(r => unitsToPlainText(r.units.slice(0, 100))).join(' … ').slice(0, 100);
    }
    if (change.written) counts.dataset.added = '+' + change.written;
    if (change.paragraphs || change.format) mark.firstElementChild.dataset.symbol = change.format ? 'Aa' : '¶';
    numberMarker(change, change.number);
    return mark;
  }
  show('all');
  return {modes, update, clear, show, marker};
}

// This index is built on demand, from the current diff, not the undo stack.
export function mountRevisionIndex(toolbar, status, entries) {
  const pane = el('aside', 'rich-revision-index');
  pane.hidden = true;
  pane.id = 'rich-revision-index';
  bindUI(pane, ['未推送的修订', 'Pending changes'], 'aria-label');
  status.setAttribute('aria-controls', pane.id);
  status.setAttribute('aria-expanded', 'false');
  const head = el('div', 'rich-revision-head');
  const list = el('div', 'rich-revision-list');
  const close = () => {
    pane.hidden = true;
    status.setAttribute('aria-expanded', 'false');
    list.replaceChildren();
  };
  head.append(el('strong', '', ['未推送的修订', 'Pending changes']), action(['关闭', 'Close'], ['关闭修订列表', 'Close the list of changes'], close));
  pane.append(head, list);
  toolbar.append(pane);
  function refresh() {
    if (pane.hidden) return;
    if (status.disabled) return close();
    const scroll = list.scrollTop;
    const frag = document.createDocumentFragment();
    for (const {node, label, restore} of entries()) {
      const row = el('div', 'rich-revision-row');
      const jump = action(label, tr('定位到', 'Go to ') + label, () => {
        close();
        node.scrollIntoView({block: 'center', inline: 'nearest'});
        flash(node);
      });
      row.append(jump, action(['还原', 'Revert'], ['仅还原这处修订', 'Revert this change only'], restore));
      frag.append(row);
    }
    list.replaceChildren(frag);
    list.scrollTop = scroll;
  }
  status.onclick = () => {
    if (!pane.hidden) return close();
    pane.hidden = false;
    status.setAttribute('aria-expanded', 'true');
    refresh();
  };
  document.addEventListener('pointerdown', e => {
    if (!pane.hidden && !pane.contains(e.target) && !status.contains(e.target)) close();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !pane.hidden) close();
  });
  document.addEventListener('texpin-language', refresh);
  return refresh;
}

// A non-modal review keeps the draft usable. Confirming is explicit, including
// when a deletion or the manually composed result is an empty string.
export function resolveConflicts(host, conflicts) {
  return new Promise(resolve => {
    const pane = el('section', 'rich-conflicts');
    bindUI(pane, ['合并重叠修订', 'Resolve conflicting edits'], 'aria-label');
    const head = el('div', 'rich-conflict-head');
    const count = el('strong');
    const body = el('div', 'rich-conflict-body');
    const footer = el('div', 'rich-conflict-footer');
    const choices = new Array(conflicts.length);
    const drafts = new Map();
    let index = 0;
    const close = result => { pane.remove(); resolve(result); };
    const cancel = action(['稍后处理', 'Decide later'], ['取消本次推送，保留完整草稿', 'Cancel and keep the entire draft'], () => close(null));
    const prev = action(['上一处', 'Previous'], ['上一处重叠修订', 'Previous conflict'], () => { index--; draw(); });
    const next = action(['下一处', 'Next'], ['下一处重叠修订', 'Next conflict'], () => { index++; draw(); });
    const save = action(['合并并推送', 'Merge and apply'], ['核对最新源码后推送本次快照', 'Check the latest source and apply these edits'], () => close(choices.map(c => c.text)));
    save.classList.add('is-primary');
    head.append(count, cancel);
    footer.append(prev, next, save);
    function draw() {
      const c = conflicts[index];
      const position = (index + 1) + ' / ' + conflicts.length;
      bindUI(count, ['同一处被修改 · ' + position + '　原稿第 ' + c.line + ' 行', 'Conflict ' + position + ' · Original line ' + c.line]);
      const context = el('div', 'rich-conflict-context');
      context.append(c.before, el('mark', '', c.original || ['〔插入位置〕', '[Insertion point]']), c.after);
      const field = el('textarea', 'rich-conflict-input');
      bindUI(field, ['手动合并这一处的 TeX 源码', 'Edit the merged TeX source here'], 'aria-label');
      field.rows = 2;
      field.spellcheck = false;
      field.value = drafts.get(index) ?? c.mine;
      const options = el('div', 'rich-conflict-options');
      const choose = (kind, text) => {
        choices[index] = {kind, text};
        refresh();
      };
      for (const [kind, name, value] of [['mine', ['采用我的修改', 'Use my edits'], c.mine], ['theirs', ['采用最新源码', 'Use latest source'], c.theirs]]) {
        const button = action('', name, () => choose(kind, value));
        button.dataset.choice = kind;
        button.append(el('strong', '', name), el('span', '', value || ['〔删除〕', '[Deleted]']));
        options.append(button);
      }
      const manual = action(['采用手动合并', 'Use manual merge'], ['仅替换上面高亮的范围', 'Replace only the highlighted range'], () => choose('manual', field.value));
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
