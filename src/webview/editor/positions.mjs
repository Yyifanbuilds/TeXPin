import {latexToUnits} from './latex-blocks.mjs';
import {graphemes as unitGraphemes} from './diff.mjs';

function isRevisionMark(node) {
  return node?.nodeType === Node.ELEMENT_NODE
    && node.classList.contains('rich-rev-mark');
}

export function extractUnitsFromDom(root, fmt = '') {
  const out = [];
  for (const child of root.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const clean = child.data.replace(/[\u200b\r]/g, '').replace(/\n/g, ' ');
      if (!clean) continue;
      for (const {segment} of unitGraphemes.segment(clean)) {
        out.push({type: 'char', ch: segment, fmt});
      }
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if (isRevisionMark(child)) continue;
      if (child.dataset?.tex !== undefined) {
        const baseUnit = child._unit || latexToUnits(child.dataset.tex)[0] || {
          type: 'chip',
          chipKind: child.dataset.chipKind || 'macro',
          tex: child.dataset.tex,
        };
        out.push({...baseUnit, fmt});
      } else if (child.tagName === 'STRONG' || child.tagName === 'B') {
        out.push(...extractUnitsFromDom(child, 'strong'));
      } else if (child.tagName === 'EM' || child.tagName === 'I') {
        out.push(...extractUnitsFromDom(child, 'em'));
      } else if (child.tagName === 'CODE') {
        out.push(...extractUnitsFromDom(child, 'code'));
      } else if (child.tagName === 'U') {
        out.push(...extractUnitsFromDom(child, 'u'));
      } else if (child.tagName === 'BR') {
        continue;
      } else {
        out.push(...extractUnitsFromDom(child, fmt));
      }
    }
  }
  return out;
}

function countLiveUnitsInNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const clean = node.data.replace(/[\u200b\r]/g, '');
    if (!clean) return 0;
    let n = 0;
    for (const _ of unitGraphemes.segment(clean)) n++;
    return n;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  if (isRevisionMark(node)) return 0;
  if (node.dataset?.tex !== undefined) return 1;
  let total = 0;
  for (const child of node.childNodes) total += countLiveUnitsInNode(child);
  return total;
}

function hasProgressInChip(chip, targetNode, targetOffset) {
  if (targetNode === chip) return targetOffset > 0;
  let passed = false;
  let done = false;
  const walk = node => {
    if (done) return;
    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (targetOffset > 0) passed = true;
      } else {
        for (let i = 0; i < Math.min(targetOffset, node.childNodes.length); i++) {
          if (node.childNodes[i].textContent?.trim()) { passed = true; break; }
        }
      }
      done = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.data.replace(/[\u200b\r]/g, '')) passed = true;
      return;
    }
    for (const child of node.childNodes) {
      walk(child);
      if (done) return;
    }
  };
  walk(chip);
  return passed;
}

export function getLogicalOffset(root, targetNode, targetOffset, biasEnd = false) {
  if (!targetNode || (targetNode !== root && !root.contains(targetNode))) return null;
  let count = 0;
  let found = false;
  const walk = node => {
    if (found) return;
    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        const prefix = node.data.slice(0, targetOffset).replace(/[\u200b\r]/g, '');
        for (const _ of unitGraphemes.segment(prefix)) count++;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (isRevisionMark(node)) { found = true; return; }
        if (node.dataset?.tex !== undefined) {
          if (targetOffset > 0) count += 1;
          found = true;
          return;
        }
        const limit = Math.min(targetOffset, node.childNodes.length);
        for (let i = 0; i < limit; i++) count += countLiveUnitsInNode(node.childNodes[i]);
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const clean = node.data.replace(/[\u200b\r]/g, '');
      for (const _ of unitGraphemes.segment(clean)) count++;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (isRevisionMark(node)) {
      if (node.contains(targetNode)) { found = true; return; }
      return;
    }
    if (node.dataset?.tex !== undefined) {
      if (node.contains(targetNode)) {
        if (biasEnd && hasProgressInChip(node, targetNode, targetOffset)) count += 1;
        found = true;
        return;
      }
      count += 1;
      return;
    }
    for (const child of node.childNodes) {
      walk(child);
      if (found) return;
    }
  };
  walk(root);
  return count;
}

export function getLogicalSelection(root) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const startInside = range.startContainer === root || root.contains(range.startContainer);
  const endInside = range.endContainer === root || root.contains(range.endContainer);
  let s, e;
  if (startInside && endInside) {
    s = getLogicalOffset(root, range.startContainer, range.startOffset, false);
    e = range.collapsed ? s : getLogicalOffset(root, range.endContainer, range.endOffset, true);
  } else {
    // BoundaryPoints' START_TO_END / END_TO_START labels are easy to
    // reverse. For a crossing selection only the two end blocks are partial.
    if (!range.intersectsNode(root)) return null;
    s = startInside ? getLogicalOffset(root, range.startContainer, range.startOffset) : 0;
    e = endInside ? getLogicalOffset(root, range.endContainer, range.endOffset, true) : countLiveUnitsInNode(root);
  }
  if (s === null || e === null) return null;
  const start = Math.min(s, e);
  const end = Math.max(s, e);
  return {start, end, collapsed: start === end};
}

function collectLiveLeaves(root) {
  const leaves = [];
  const walk = (node, inIns) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.parentElement?.classList.contains('rich-caret-anchor')) continue;
        const clean = child.data.replace(/[\u200b\r]/g, '');
        if (!clean) continue;
        leaves.push({node: child, isChip: false, inIns});
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (isRevisionMark(child) || child.classList.contains('rich-caret-anchor')) continue;
        if (child.dataset?.tex !== undefined) {
          leaves.push({node: child, isChip: true, inIns});
        } else {
          const nextIns = inIns || child.tagName === 'INS' || child.classList.contains('rich-rev-ins');
          walk(child, nextIns);
        }
      }
    }
  };
  walk(root, false);
  return leaves;
}

function graphemeEndOffsets(str) {
  const offsets = [0];
  let pos = 0;
  for (const {segment} of unitGraphemes.segment(str)) {
    pos += segment.length;
    offsets.push(pos);
  }
  return offsets;
}

function resolveLogicalPos(root, targetIdx, preferIns = false) {
  const leaves = collectLiveLeaves(root);
  if (!leaves.length) {
    const anchor = root.querySelector('.rich-caret-anchor');
    if (anchor?.firstChild?.nodeType === Node.TEXT_NODE) {
      return {node: anchor.firstChild, offset: anchor.firstChild.data.length};
    }
    return {node: root, offset: root.childNodes.length};
  }

  let acc = 0;
  let candidate = null;
  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i];
    if (leaf.isChip) {
      const parent = leaf.node.parentNode;
      const idxInParent = Array.prototype.indexOf.call(parent.childNodes, leaf.node);
      if (targetIdx === acc) {
        if (candidate && !preferIns) return candidate;
        return {node: parent, offset: idxInParent};
      }
      acc += 1;
      if (targetIdx === acc) {
        candidate = {node: parent, offset: idxInParent + 1};
        if (!preferIns) {
          const next = leaves[i + 1];
          if (!next || !next.inIns) return candidate;
        }
      }
    } else {
      const offsets = graphemeEndOffsets(leaf.node.data);
      const count = offsets.length - 1;
      if (targetIdx === acc && candidate && preferIns && leaf.inIns) {
        return {node: leaf.node, offset: 0};
      }
      if (targetIdx >= acc && targetIdx < acc + count) {
        return {node: leaf.node, offset: offsets[targetIdx - acc]};
      }
      if (targetIdx === acc + count) {
        candidate = {node: leaf.node, offset: leaf.node.data.length};
        const next = leaves[i + 1];
        if (!preferIns && !(next && next.inIns && !leaf.inIns)) return candidate;
      }
      acc += count;
    }
  }
  if (candidate) return candidate;
  const last = leaves[leaves.length - 1];
  if (last.isChip) {
    const parent = last.node.parentNode;
    return {node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, last.node) + 1};
  }
  return {node: last.node, offset: last.node.data.length};
}

export function setLogicalSelection(root, start, end = start, preferIns = false) {
  if (document.activeElement !== root) root.focus({preventScroll: true});
  const s = resolveLogicalPos(root, Math.max(0, start), preferIns);
  const e = start === end ? s : resolveLogicalPos(root, Math.max(start, end), preferIns);
  const range = document.createRange();
  try {
    range.setStart(s.node, s.offset);
    range.setEnd(e.node, e.offset);
  } catch {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function isWordChar(u) {
  if (!u || u.type !== 'char') return false;
  return /[\p{L}\p{N}_]/u.test(u.ch);
}

function isSpaceChar(u) {
  return u?.type === 'char' && /\s/.test(u.ch);
}

export function wordBoundaryPrev(units, idx) {
  let i = Math.max(0, idx);
  if (i === 0) return 0;
  if (units[i - 1]?.type === 'chip') return i - 1;
  while (i > 0 && isSpaceChar(units[i - 1])) i--;
  if (i > 0 && units[i - 1]?.type === 'chip') return i - 1;
  if (i > 0 && isWordChar(units[i - 1])) {
    const isHan = /\p{Script=Han}/u.test(units[i - 1].ch);
    if (isHan) return Math.max(0, i - 1);
    while (i > 0 && isWordChar(units[i - 1]) && !/\p{Script=Han}/u.test(units[i - 1].ch)) i--;
    return i;
  }
  return Math.max(0, i - 1);
}

export function wordBoundaryNext(units, idx) {
  const n = units.length;
  let i = Math.min(n, idx);
  if (i >= n) return n;
  if (units[i]?.type === 'chip') return i + 1;
  while (i < n && isSpaceChar(units[i])) i++;
  if (i < n && units[i]?.type === 'chip') return i + 1;
  if (i < n && isWordChar(units[i])) {
    const isHan = /\p{Script=Han}/u.test(units[i].ch);
    if (isHan) return Math.min(n, i + 1);
    while (i < n && isWordChar(units[i]) && !/\p{Script=Han}/u.test(units[i].ch)) i++;
    return i;
  }
  return Math.min(n, i + 1);
}

export function unitsToPlainText(units) {
  let out = '';
  for (const u of units || []) {
    if (u.type === 'char') out += u.ch === '\u00a0' ? ' ' : u.ch;
    else out += u.tex || '';
  }
  return out;
}

// Chromium confines native pointer selection to a single editing host. Keep
// native behaviour inside each paragraph, extending the range only while the
// pointer crosses into another paragraph. No decorative text enters the range.
export function bindParagraphSelection(sheet) {
  let drag = null;
  const selection = () => window.getSelection();
  const hit = e => {
    const range = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (!range) return null;
    const node = range.startContainer;
    const ed = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.('.rich-prose');
    if (!ed?._track || !sheet.contains(ed) || ed._track.block.deleted) return null;
    return {ed, node, offset: range.startOffset};
  };
  const clear = () => CSS.highlights?.delete('texpin-range');
  sheet.addEventListener('pointerdown', e => {
    clear();
    drag = !e.target.closest('button,.rich-change-list') && e.button === 0 && e.pointerType === 'mouse' && !e.shiftKey ? hit(e) : null;
  });
  const extend = e => {
    if (!drag) return;
    const end = hit(e);
    if (!end || (drag.ed === end.ed && !drag.crossed)) return;
    drag.crossed = true;
    selection().setBaseAndExtent(drag.node, drag.offset, end.node, end.offset);
    if (!CSS.highlights || !selection().rangeCount) return;
    const range = selection().getRangeAt(0);
    const ranges = [];
    for (const ed of sheet.querySelectorAll('.rich-prose[contenteditable="true"]')) {
      if (!range.intersectsNode(ed)) continue;
      const r = document.createRange();
      r.selectNodeContents(ed);
      if (ed.contains(range.startContainer)) r.setStart(range.startContainer, range.startOffset);
      if (ed.contains(range.endContainer)) r.setEnd(range.endContainer, range.endOffset);
      ranges.push(r);
    }
    CSS.highlights.set('texpin-range', new Highlight(...ranges));
  };
  sheet.addEventListener('pointermove', e => {
    if (drag && e.buttons === 1) extend(e);
  });
  document.addEventListener('pointerup', e => {
    if (drag?.crossed) extend(e);
    drag = null;
  });
  document.addEventListener('pointercancel', () => { drag = null; clear(); });
  document.addEventListener('selectionchange', () => {
    if (!drag && (selection().isCollapsed || !sheet.contains(selection().anchorNode)
        || selection().getRangeAt(0).commonAncestorContainer !== sheet)) clear();
  });
}
