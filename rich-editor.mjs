import katex from '/vendor/katex/katex.mjs';
import {
  parseLatexBlocks,
  tokenizeInlineLatex,
  escapeLatexProseText,
  formatEditedParagraph,
  assembleLatexSource,
  latexToUnits,
  diffUnits,
  unitsEqual,
  serializeUnitsToLatex,
} from './latex-blocks.mjs';

const el = (tag, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const unitGraphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const FMT_TAG = {strong: 'strong', em: 'em', code: 'code', u: 'u'};

function cloneUnits(units) {
  return (units || []).map(u => ({...u}));
}

function formatCitationBadge(keys, citations = {}) {
  const items = String(keys || '').split(',').map(k => k.trim()).filter(Boolean);
  if (!items.length) return '[?]';
  if (!items.every(k => Object.hasOwn(citations, k))) return '[' + items.join(', ') + ']';
  const nums = items.map(k => Number(citations[k]));
  if (nums.every(Number.isFinite)) {
    const sorted = [...nums].sort((a, b) => a - b);
    const runs = [];
    for (let i = 0; i < sorted.length;) {
      let j = i + 1;
      while (j < sorted.length && sorted[j] === sorted[j - 1] + 1) j++;
      runs.push(j - i > 2 ? `${sorted[i]}–${sorted[j - 1]}` : sorted.slice(i, j).join(', '));
      i = j;
    }
    return '[' + runs.join(', ') + ']';
  }
  return '[' + items.map(k => citations[k]).join(', ') + ']';
}

function formatRefBadge(kind, keys, labels = {}) {
  const key = String(keys || '').trim();
  const val = Object.hasOwn(labels, key) ? String(labels[key]) : '';
  if (val) return kind === 'eqref' ? `(${val})` : val;
  return kind === 'eqref' ? `(${key})` : key;
}

function formatAffiliationKv(raw) {
  const values = [];
  const str = String(raw || '');
  let i = 0;
  while (i < str.length) {
    const m = /([a-zA-Z]+)\s*=\s*/g;
    m.lastIndex = i;
    const hit = m.exec(str);
    if (!hit) break;
    let pos = hit.index + hit[0].length;
    let val = '';
    if (str[pos] === '{') {
      let depth = 0;
      const start = pos + 1;
      for (; pos < str.length; pos++) {
        if (str[pos] === '\\') { pos++; continue; }
        if (str[pos] === '{') depth++;
        else if (str[pos] === '}') {
          depth--;
          if (depth === 0) { val = str.slice(start, pos).trim(); pos++; break; }
        }
      }
    } else {
      const comma = str.indexOf(',', pos);
      const end = comma < 0 ? str.length : comma;
      val = str.slice(pos, end).trim();
      pos = end + 1;
    }
    if (val) values.push(val);
    i = Math.max(pos, hit.index + 1);
  }
  if (!values.length) return str.replace(/\s+/g, ' ').trim();
  const sep = /[\p{Script=Han}]/u.test(values.join('')) ? '，' : ', ';
  return values.join(sep);
}

function resolveBibHeading(src) {
  const docAt = src.indexOf('\\begin{document}');
  const head = docAt > 0 ? src.slice(0, docAt) : src.slice(0, 4000);
  const m = /\\renewcommand\s*\{\s*\\(?:refname|bibname)\s*\}\s*\{([^{}]+)\}/.exec(head);
  if (m && m[1].trim()) return m[1].trim();
  return /[\p{Script=Han}]/u.test(src) ? '参考文献' : 'References';
}

function formatBibItemBadge(item, idx, citations = {}) {
  if (item?.key && Object.hasOwn(citations, item.key)) {
    const val = String(citations[item.key]).trim();
    if (val) return `[${val}]`;
  }
  if (item?.optLabel) {
    const clean = item.optLabel.replace(/^\{([\s\S]*)\}$/, '$1').trim();
    if (clean && clean.length <= 16 && !/[\\()]/.test(clean)) return `[${clean}]`;
  }
  return `[${idx + 1}]`;
}

function cleanBblDisplayLatex(raw) {
  let s = String(raw || '');
  // Convert common BibTeX accents like {\"u}, {\'{e}}, etc. for clean read-only display
  const accentMap = {
    '"': {a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü'},
    "'": {a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', c: 'ć', n: 'ń', s: 'ś', z: 'ź', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú'},
    '`': {a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù'},
    '^': {a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û'},
    '~': {a: 'ã', n: 'ñ', o: 'õ', A: 'Ã', N: 'Ñ', O: 'Õ'},
  };
  s = s.replace(/\{\\(["'`^~])\{?([a-zA-Z])\}?\}/g, (all, acc, ch) => accentMap[acc]?.[ch] || all);
  s = s.replace(/\\(["'`^~])\{([a-zA-Z])\}/g, (all, acc, ch) => accentMap[acc]?.[ch] || all);
  s = s.replace(/\\c\{([cCsS])\}/g, (_, ch) => ({c: 'ç', C: 'Ç', s: 'ş', S: 'Ş'}[ch] || ch));
  s = s.replace(/\\natexlab\{([^{}]*)\}/g, '$1');
  s = s.replace(/``/g, '“').replace(/''/g, '”');
  // Unwrap simple capitalization-protection braces like {eVTOL} or {FADP}
  s = s.replace(/(^|[\s([“"'-])\{([A-Za-z0-9][A-Za-z0-9\s\-/.:]*)\}/g, '$1$2');
  return s;
}

function renderKatexSafe(tex, target, displayMode = false) {
  let clean = String(tex || '').trim();
  if (displayMode) {
    // Strip outer \[ \], $$ $$, or \begin{equation[*]?}...\end{...} so KaTeX renders cleanly
    clean = clean
      .replace(/^\\\[([\s\S]*?)\\\]$/, '$1')
      .replace(/^\$\$([\s\S]*?)\$\$$/, '$1')
      .replace(/^\\begin\s*\{(equation\*?)\}([\s\S]*?)\\end\s*\{\1\}$/, '$2')
      .replace(/\\label\s*\{[^}]*\}/g, '')
      .replace(/\\notag\b|\\nonumber\b/g, '')
      .trim();
    // Map align/gather/eqnarray to KaTeX-friendly aligned/gathered
    const envM = /^\\begin\s*\{(align\*?|gather\*?|multline\*?|flalign\*?|eqnarray\*?|subequations)\}([\s\S]*?)\\end\s*\{\1\}$/.exec(clean);
    if (envM) {
      const inner = envM[2].replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\notag\b|\\nonumber\b/g, '').trim();
      const mapEnv = envM[1].startsWith('gather') ? 'gathered' : 'aligned';
      clean = `\\begin{${mapEnv}}\n${inner}\n\\end{${mapEnv}}`;
    }
  }
  try {
    katex.render(clean || '\\;', target, {
      displayMode,
      output: 'html',
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      macros: {'\\bm': '\\boldsymbol'},
    });
    return true;
  } catch {
    target.textContent = tex;
    target.classList.add('rich-katex-fallback');
    return false;
  }
}

function isDelNode(node) {
  return node?.nodeType === Node.ELEMENT_NODE
    && (node.tagName === 'DEL' || node.classList?.contains('rich-rev-del'));
}

function serializeInlineDom(root) {
  let out = '';
  for (const child of root.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const clean = child.data.replace(/\u200b/g, '');
      if (clean) out += escapeLatexProseText(clean);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if (isDelNode(child)) continue;
      if (child.dataset?.tex !== undefined) {
        out += child.dataset.tex;
      } else if (child.tagName === 'STRONG' || child.tagName === 'B') {
        const inner = serializeInlineDom(child);
        if (inner) out += `\\textbf{${inner}}`;
      } else if (child.tagName === 'EM' || child.tagName === 'I') {
        const inner = serializeInlineDom(child);
        if (inner) out += `\\emph{${inner}}`;
      } else if (child.tagName === 'CODE') {
        const inner = serializeInlineDom(child);
        if (inner) out += `\\texttt{${inner}}`;
      } else if (child.tagName === 'U') {
        const inner = serializeInlineDom(child);
        if (inner) out += `\\underline{${inner}}`;
      } else if (child.tagName === 'BR') {
        if (!child.classList.contains('rich-caret-br')) out += ' ';
      } else {
        out += serializeInlineDom(child);
      }
    }
  }
  return out;
}

function extractUnitsFromDom(root, fmt = '') {
  const out = [];
  for (const child of root.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const clean = child.data.replace(/[\u200b\r]/g, '').replace(/\n/g, ' ');
      if (!clean) continue;
      for (const {segment} of unitGraphemes.segment(clean)) {
        out.push({type: 'char', ch: segment, fmt});
      }
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if (isDelNode(child)) continue;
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
  if (isDelNode(node)) return 0;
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

function getLogicalOffset(root, targetNode, targetOffset, biasEnd = false) {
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
        if (isDelNode(node)) { found = true; return; }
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
    if (isDelNode(node)) {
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

function getLogicalSelection(root) {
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
    const rootRange = document.createRange();
    rootRange.selectNodeContents(root);
    if (range.compareBoundaryPoints(Range.END_TO_START, rootRange) <= 0
      || range.compareBoundaryPoints(Range.START_TO_END, rootRange) >= 0) {
      return null;
    }
    s = range.compareBoundaryPoints(Range.START_TO_START, rootRange) <= 0
      ? 0
      : getLogicalOffset(root, range.startContainer, range.startOffset, false);
    e = range.compareBoundaryPoints(Range.END_TO_END, rootRange) >= 0
      ? countLiveUnitsInNode(root)
      : getLogicalOffset(root, range.endContainer, range.endOffset, true);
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
        if (isDelNode(child) || child.classList.contains('rich-caret-anchor')) continue;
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

function setLogicalSelection(root, start, end = start, preferIns = false) {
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

function setCaretEdge(elRoot, atEnd = false) {
  const track = elRoot?._track;
  if (track) {
    const idx = atEnd ? track.current.length : 0;
    setLogicalSelection(elRoot, idx, idx, false);
    return;
  }
  elRoot.focus({preventScroll: true});
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(elRoot);
  range.collapse(!atEnd);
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

function wordBoundaryPrev(units, idx) {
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

function wordBoundaryNext(units, idx) {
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

function unitsToPlainText(units) {
  let out = '';
  for (const u of units || []) {
    if (u.type === 'char') out += u.ch === '\u00a0' ? ' ' : u.ch;
    else out += u.tex || '';
  }
  return out;
}

const RICH_CLIP_MIME = 'application/x-texpin-rich';
const DISPLAY_MATH_PASTE_RE = /^(?:\$\$[\s\S]+\$\$|\\\[[\s\S]+\\\]|\\begin\s*\{(equation\*?|align\*?|gather\*?|multline\*?|flalign\*?|eqnarray\*?|subequations)\}[\s\S]+\\end\s*\{\1\})$/;
const INLINE_LATEX_HINT_RE = /(\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\(?:cite|citep|citet|ref|eqref|autoref|pageref|footnote|textbf|textit|emph|texttt|underline|SI|ce)\b)/;

export function mountRichEditor({container, pdfjs, getNumbers, onDirtyChange, onSave, onAsk, onReveal, onSyncToggle, onDoubleClickLocate, onContextMenu, say}) {
  let source = '';
  let sourcePath = '';
  let sourceVersion = '';
  let loadedNumSig = '';
  let blocks = [];
  let blockEls = new Map();
  let lastFocusedEditable = null;
  let pdfRenderQueue = [];
  let pdfRendering = 0;
  let pdfObserver = null;
  let activeChip = null;
  let syncBound = false;
  let undoStack = [];
  let redoStack = [];
  let cachedHeadingEls = null;
  let cachedExactHeadings = null;
  let cachedMatchByGroup = new WeakMap();
  let cachedLayoutEpoch = 0;
  let cachedGroupData = null;
  let lastScrollAnchor = null;
  let pendingScrollRestore = null;
  let lastVisibleScrollTop = 0;
  let lastCopiedRich = null;
  let selectedBlockId = null;

  function setSelectedBlock(blockId = null) {
    if (selectedBlockId && selectedBlockId !== blockId) {
      blockEls.get(selectedBlockId)?.classList.remove('is-selected');
    }
    selectedBlockId = blockId;
    if (blockId) {
      lastFocusedEditable = null;
      blockEls.get(blockId)?.classList.add('is-selected');
    }
  }

  function writeClipboardEvent(e, text, payload = null) {
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
    if (payload) {
      try { e.clipboardData?.setData(RICH_CLIP_MIME, JSON.stringify(payload)); } catch {}
    }
    lastCopiedRich = payload ? {text, payload} : null;
  }

  async function writeClipboardText(text, payload = null, feedback = '') {
    lastCopiedRich = payload ? {text, payload} : null;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.append(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch {}
      ta.remove();
    }
    if (ok && feedback) say?.(feedback);
    return ok;
  }

  function readClipboardRichPayload(clipboardData, rawPlain) {
    const rawRich = clipboardData?.getData(RICH_CLIP_MIME);
    if (rawRich) {
      try {
        const parsed = JSON.parse(rawRich);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {}
    }
    if (lastCopiedRich && rawPlain === lastCopiedRich.text) return lastCopiedRich.payload;
    return null;
  }

  function parseInlineTextToUnits(rawText, inheritFmt = '') {
    const clean = String(rawText || '').replace(/\r\n?/g, '\n').replace(/\n+/g, ' ');
    if (!clean) return [];
    if (INLINE_LATEX_HINT_RE.test(clean)) {
      const safe = clean.replace(/(^|[^\\])%/g, '$1\\%');
      const parsed = latexToUnits(safe);
      if (parsed.length) return parsed.map(u => (u.fmt ? u : {...u, fmt: inheritFmt}));
    }
    const inserted = [];
    for (const {segment} of unitGraphemes.segment(clean)) {
      inserted.push({type: 'char', ch: segment, fmt: inheritFmt});
    }
    return inserted;
  }

  container.addEventListener('scroll', () => {
    if (!container.hidden && container.clientHeight > 0) lastVisibleScrollTop = container.scrollTop;
  }, {passive: true});

  function invalidateHeadingCache() {
    cachedHeadingEls = null;
    cachedExactHeadings = null;
    cachedMatchByGroup = new WeakMap();
    cachedLayoutEpoch++;
    cachedGroupData = null;
  }

  function invalidateLayoutCache() {
    cachedLayoutEpoch++;
    cachedGroupData = null;
  }

  // Build shell DOM inside container
  const stickyBar = el('div', 'rich-toolbar');
  const toolLeft = el('div', 'rich-toolbar-group');
  const toolRight = el('div', 'rich-toolbar-status');

  const mkToolBtn = (label, title, onClick) => {
    const btn = el('button', 'rich-tool-btn', label);
    btn.type = 'button';
    btn.title = title;
    btn.onpointerdown = e => e.preventDefault(); // Keep caret inside contenteditable!
    btn.onclick = onClick;
    return btn;
  };

  const btnBold = mkToolBtn('B', '加粗 (Ctrl+B)', () => applyFormatCommand('bold'));
  btnBold.classList.add('rich-tool-bold');
  const btnItalic = mkToolBtn('I', '斜体 (Ctrl+I)', () => applyFormatCommand('italic'));
  btnItalic.classList.add('rich-tool-italic');
  const btnInlineMath = mkToolBtn('$ 公式', '在光标处插入行内公式 (Ctrl+M)', () => insertInlineMathAtCaret());
  const btnDisplayMath = mkToolBtn('$$ 独立公式', '在当前段落后插入独立公式块', () => insertDisplayMathBlock());
  const btnCite = mkToolBtn('[引用]', '在光标处插入文献引用 \\cite{}', () => insertChipAtCaret('link', '\\cite{key}', {kind: 'cite', keys: 'key'}));
  toolLeft.append(btnBold, btnItalic, btnInlineMath, btnDisplayMath, btnCite);

  const btnSyncBind = el('button', 'rich-sync-bind-btn');
  btnSyncBind.id = 'rich-sync-pdf-btn';
  btnSyncBind.type = 'button';
  btnSyncBind.setAttribute('aria-pressed', 'false');
  btnSyncBind.title = '与左侧对照 PDF 绑定同步翻页（未打开左侧对照时将自动打开）';
  const linkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  linkSvg.setAttribute('viewBox', '0 0 24 24');
  linkSvg.setAttribute('aria-hidden', 'true');
  for (const d of ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71']) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    linkSvg.append(p);
  }
  const syncLabel = el('span', '', '绑定左栏翻页');
  btnSyncBind.append(linkSvg, syncLabel);
  btnSyncBind.onclick = () => {
    syncBound = !syncBound;
    btnSyncBind.setAttribute('aria-pressed', String(syncBound));
    syncLabel.textContent = syncBound ? '已绑定翻页' : '绑定左栏翻页';
    onSyncToggle?.(syncBound);
  };

  const statusText = el('span', 'rich-sync-badge', '与源码同步');
  const btnRevert = el('button', 'rich-revert-btn', '撤销全部');
  btnRevert.type = 'button';
  btnRevert.hidden = true;
  btnRevert.onclick = () => {
    if (!dirtyCount()) return;
    load(source, sourcePath, sourceVersion, true);
    say?.('已撤销未推送的全部修订。');
  };
  toolRight.append(btnSyncBind, statusText, btnRevert);
  stickyBar.append(toolLeft, toolRight);

  const sheet = el('div', 'rich-sheet');
  container.replaceChildren(stickyBar, sheet);

  // Floating Inline Chip Popover (shared singleton)
  const chipPopover = el('div', 'rich-chip-popover');
  chipPopover.hidden = true;
  const chipHeader = el('div', 'rich-chip-pop-head');
  const chipTitle = el('span', 'rich-chip-pop-title');
  const chipPreview = el('div', 'rich-chip-pop-preview');
  const chipInput = el('textarea', 'rich-chip-pop-input');
  chipInput.rows = 2;
  chipInput.spellcheck = false;
  const chipActions = el('div', 'rich-chip-pop-actions');
  const chipDelete = el('button', 'rich-chip-pop-del', '删除');
  chipDelete.type = 'button';
  const chipCopy = el('button', 'rich-chip-pop-copy', '复制');
  chipCopy.type = 'button';
  chipCopy.title = '直接复制该公式 / 引用（可直接 Ctrl+V 粘贴）';
  const chipAsk = el('button', 'rich-chip-pop-ask', '提问 / 批注');
  chipAsk.type = 'button';
  chipAsk.title = '针对该引用/公式源码提问或添加批注（也支持批注快捷键）';
  const chipCancel = el('button', 'rich-chip-pop-cancel', '取消');
  chipCancel.type = 'button';
  const chipApply = el('button', 'rich-chip-pop-apply', '确定');
  chipApply.type = 'button';
  chipActions.append(chipDelete, chipCopy, chipAsk, chipCancel, chipApply);
  chipHeader.append(chipTitle);
  chipPopover.append(chipHeader, chipPreview, chipInput, chipActions);
  document.body.append(chipPopover);

  function closeChipPopover() {
    chipPopover.hidden = true;
    activeChip = null;
  }

  function openChipPopover(chipNode, editableEl, onChange, track = null, liveIdx = -1) {
    activeChip = {chipNode, editableEl, onChange, track: track || editableEl?._track || null, liveIdx};
    const kind = chipNode.dataset.chipKind || 'macro';
    const rawTex = chipNode.dataset.tex || '';
    const titles = {
      math: '编辑行内公式（LaTeX）',
      link: '编辑引用 / 交叉引用',
      footnote: '编辑脚注内容',
      comment: '编辑行内注释',
      macro: '编辑 LaTeX 命令',
    };
    chipTitle.textContent = titles[kind] || '编辑 LaTeX 片段';

    if (kind === 'math') {
      const inner = rawTex.startsWith('\\(') && rawTex.endsWith('\\)')
        ? rawTex.slice(2, -2)
        : rawTex.replace(/^\$|\$$/g, '');
      chipInput.value = inner;
      chipPreview.hidden = false;
      chipPreview.replaceChildren();
      renderKatexSafe(inner, chipPreview, false);
    } else if (kind === 'link') {
      chipInput.value = rawTex;
      chipPreview.hidden = true;
    } else if (kind === 'footnote') {
      const m = /^\\footnote\{([\s\S]*)\}$/.exec(rawTex);
      chipInput.value = m ? m[1] : rawTex;
      chipPreview.hidden = true;
    } else {
      chipInput.value = rawTex;
      chipPreview.hidden = true;
    }

    chipPopover.hidden = false;
    const rect = chipNode.getBoundingClientRect();
    const popW = Math.min(360, innerWidth - 20);
    chipPopover.style.width = popW + 'px';
    const left = Math.max(10, Math.min(rect.left, innerWidth - popW - 10));
    const below = rect.bottom + 8;
    const popH = chipPopover.offsetHeight || 160;
    const top = below + popH > innerHeight - 10 ? Math.max(10, rect.top - popH - 8) : below;
    chipPopover.style.left = left + 'px';
    chipPopover.style.top = top + 'px';
    chipInput.focus({preventScroll: true});
    chipInput.select();
  }

  chipInput.addEventListener('input', () => {
    if (!activeChip || activeChip.chipNode.dataset.chipKind !== 'math') return;
    chipPreview.replaceChildren();
    renderKatexSafe(chipInput.value, chipPreview, false);
  });

  function commitChipPopover() {
    if (!activeChip) return;
    const {chipNode, editableEl, onChange, track, liveIdx} = activeChip;
    const kind = chipNode.dataset.chipKind || 'macro';
    const val = chipInput.value.trim();

    if (track && liveIdx >= 0 && liveIdx < track.current.length) {
      const prevFmt = track.current[liveIdx]?.fmt || '';
      if (!val) {
        const nextUnits = track.current.slice();
        nextUnits.splice(liveIdx, 1);
        closeChipPopover();
        applyTrackedUnits(track, nextUnits, liveIdx, liveIdx, {
          undoKind: 'chip',
          prevSelStart: liveIdx,
          prevSelEnd: liveIdx + 1,
          forceFocus: true,
        });
        return;
      }
      let nextTex = val;
      if (kind === 'math') {
        const hadParen = (chipNode.dataset.tex || '').startsWith('\\(');
        nextTex = hadParen ? `\\(${val}\\)` : `$${val}$`;
      } else if (kind === 'footnote') {
        nextTex = `\\footnote{${val}}`;
      }
      const parsed = latexToUnits(nextTex).map(u => ({...u, fmt: u.fmt || prevFmt}));
      const replacement = parsed.length ? parsed : [{
        type: 'chip',
        chipKind: kind,
        tex: nextTex,
        fmt: prevFmt,
      }];
      const nextUnits = [
        ...track.current.slice(0, liveIdx),
        ...replacement,
        ...track.current.slice(liveIdx + 1),
      ];
      closeChipPopover();
      applyTrackedUnits(track, nextUnits, liveIdx + replacement.length, liveIdx + replacement.length, {
        undoKind: 'chip',
        prevSelStart: liveIdx,
        prevSelEnd: liveIdx + 1,
        preferIns: true,
        forceFocus: true,
      });
      return;
    }

    // Legacy fallback if chip wasn't in a tracked editable
    if (!val) {
      chipNode.remove();
      onChange?.();
      closeChipPopover();
      editableEl?.focus({preventScroll: true});
      return;
    }
    const numbers = getNumbers?.() || {};
    if (kind === 'math') {
      const hadParen = (chipNode.dataset.tex || '').startsWith('\\(');
      chipNode.dataset.tex = hadParen ? `\\(${val}\\)` : `$${val}$`;
      chipNode.title = chipNode.dataset.tex;
      chipNode.replaceChildren();
      renderKatexSafe(val, chipNode, false);
    } else if (kind === 'footnote') {
      chipNode.dataset.tex = `\\footnote{${val}}`;
      chipNode.title = val;
    } else if (kind === 'link') {
      chipNode.dataset.tex = val;
      chipNode.title = val;
      const m = /^\\(cite|citep|citet|ref|eqref|autoref|pageref)\*?(?:\[[^\]]*\])*\{([^{}\n]+)\}$/.exec(val);
      if (m) {
        const isCite = m[1].startsWith('cite');
        chipNode.textContent = isCite
          ? formatCitationBadge(m[2], numbers.citations)
          : formatRefBadge(m[1], m[2], numbers.labels);
      } else {
        chipNode.textContent = val;
      }
    } else {
      chipNode.dataset.tex = val;
      chipNode.title = val;
      chipNode.textContent = val;
    }
    onChange?.();
    closeChipPopover();
    editableEl?.focus({preventScroll: true});
  }

  chipApply.onclick = commitChipPopover;
  chipCancel.onclick = () => {
    const ed = activeChip?.editableEl;
    closeChipPopover();
    ed?.focus({preventScroll: true});
  };
  chipCopy.onclick = () => {
    if (!activeChip) return;
    const {chipNode, track, liveIdx} = activeChip;
    const rawTex = chipNode.dataset.tex || '';
    if (!rawTex) return;
    const unit = track && liveIdx >= 0 && track.current[liveIdx]
      ? cloneUnits([track.current[liveIdx]])[0]
      : (chipNode._unit || latexToUnits(rawTex)[0] || {type: 'chip', chipKind: chipNode.dataset.chipKind || 'math', tex: rawTex, fmt: ''});
    void writeClipboardText(rawTex, {kind: 'units', units: [unit]}, `已复制：${rawTex}`);
  };
  chipAsk.onclick = () => {
    const cap = captureChipSelection();
    if (!cap) return;
    closeChipPopover();
    onAsk?.(cap);
  };
  chipDelete.onclick = () => {
    if (!activeChip) return;
    const {chipNode, editableEl, onChange, track, liveIdx} = activeChip;
    if (track && liveIdx >= 0 && liveIdx < track.current.length) {
      const nextUnits = track.current.slice();
      nextUnits.splice(liveIdx, 1);
      closeChipPopover();
      applyTrackedUnits(track, nextUnits, liveIdx, liveIdx, {
        undoKind: 'chip',
        prevSelStart: liveIdx,
        prevSelEnd: liveIdx + 1,
        forceFocus: true,
      });
      return;
    }
    chipNode.remove();
    onChange?.();
    closeChipPopover();
    editableEl?.focus({preventScroll: true});
  };
  chipInput.addEventListener('copy', e => {
    if (!activeChip || activeChip.chipNode.dataset.chipKind !== 'math') return;
    if (chipInput.selectionStart === 0 && chipInput.selectionEnd === chipInput.value.length && chipInput.value.trim()) {
      const hadParen = (activeChip.chipNode.dataset.tex || '').startsWith('\\(');
      const tex = hadParen ? `\\(${chipInput.value.trim()}\\)` : `$${chipInput.value.trim()}$`;
      const unit = latexToUnits(tex)[0] || {type: 'chip', chipKind: 'math', tex, fmt: ''};
      writeClipboardEvent(e, tex, {kind: 'units', units: [unit]});
    }
  });
  chipInput.addEventListener('paste', e => {
    if (!activeChip || activeChip.chipNode.dataset.chipKind !== 'math') return;
    const raw = (e.clipboardData?.getData('text/plain') || '').trim();
    const unwrapped = raw.startsWith('\\(') && raw.endsWith('\\)')
      ? raw.slice(2, -2).trim()
      : (/^\$[^$\n]+\$$/.test(raw) ? raw.slice(1, -1).trim() : '');
    if (!unwrapped) return;
    e.preventDefault();
    const s = chipInput.selectionStart ?? 0, end = chipInput.selectionEnd ?? s;
    chipInput.value = chipInput.value.slice(0, s) + unwrapped + chipInput.value.slice(end);
    chipInput.setSelectionRange(s + unwrapped.length, s + unwrapped.length);
    chipPreview.replaceChildren();
    renderKatexSafe(chipInput.value, chipPreview, false);
  });
  chipInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); chipCancel.click(); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitChipPopover(); }
  });
  document.addEventListener('pointerdown', e => {
    if (!chipPopover.hidden && !chipPopover.contains(e.target) && !e.target.closest?.('.rich-chip')) {
      closeChipPopover();
    }
    if (selectedBlockId && !e.target.closest?.('.rich-math-card')) {
      setSelectedBlock(null);
    }
  });

  // =========================================================================
  // Dirty State Tracking & Toolbar Sync
  // =========================================================================

  function dirtyCount() {
    let n = 0;
    for (const b of blocks) {
      if (b.deleted || b.inserted) { n++; continue; }
      if (b.dirty && b.editedRaw !== null && b.editedRaw !== b.raw) { n++; continue; }
      if (b.caption?.dirty && b.caption.editedInner !== null && b.caption.editedInner !== b.caption.inner) { n++; continue; }
      if ((b.kind === 'list' || b.kind === 'bibliography') && b.items?.some(it => it.dirty && it.editedRaw !== null && it.editedRaw !== it.raw)) n++;
    }
    return n;
  }

  function notifyDirty() {
    invalidateLayoutCache();
    const count = dirtyCount();
    statusText.textContent = count ? `审阅修订 ${count} 处 · Ctrl+S 推送编辑` : '与源码同步';
    statusText.dataset.dirty = String(count > 0);
    btnRevert.hidden = !count;
    onDirtyChange?.(count);
  }

  function askBlock(block, anchorEl) {
    if (block.dirty || block.inserted || block.deleted) {
      onAsk?.({dirty: true, selectionText: block.raw.slice(0, 40), box: anchorEl.getBoundingClientRect()});
      return;
    }
    const box = anchorEl.getBoundingClientRect();
    onAsk?.({
      dirty: false,
      start: block.start,
      end: block.end,
      source,
      path: sourcePath,
      version: sourceVersion,
      selectionText: source.slice(block.start, block.end).trim().slice(0, 120),
      box,
    });
  }

  // =========================================================================
  // Inline Token & Track-Changes Redline DOM Rendering
  // =========================================================================

  function makeInlineChip(tok, editableEl, onChange, opts = {}) {
    const numbers = getNumbers?.() || {};
    const chipType = tok.chipKind || tok.type || 'macro';
    const chip = el('span', 'rich-chip rich-chip-' + chipType);
    chip.contentEditable = 'false';
    chip.dataset.tex = tok.tex;
    chip.dataset.chipKind = chipType;
    chip._unit = tok;

    if (opts.deleted) {
      chip.classList.add('rich-chip-del');
      chip.title = '已删除：' + tok.tex;
    } else {
      if (opts.added) chip.classList.add('rich-rev-ins-chip');
      if (Number.isInteger(opts.liveIdx) && opts.liveIdx >= 0) {
        chip.dataset.liveIdx = String(opts.liveIdx);
      }
      chip.title = opts.added ? ('已添加：' + tok.tex) : tok.tex;
    }

    if (chipType === 'math') {
      renderKatexSafe(tok.inner ?? tok.tex.replace(/^\$|\$$/g, ''), chip, false);
    } else if (chipType === 'link') {
      const linkKind = tok.kind || 'cite';
      const isCite = linkKind.startsWith('cite');
      chip.classList.add(isCite ? 'rich-chip-cite' : 'rich-chip-ref');
      chip.textContent = isCite
        ? formatCitationBadge(tok.keys, numbers.citations)
        : formatRefBadge(linkKind, tok.keys, numbers.labels);
    } else if (chipType === 'footnote') {
      chip.textContent = '注';
      chip.title = (opts.deleted ? '已删除脚注：' : '脚注：') + (tok.inner || '');
    } else if (chipType === 'comment') {
      chip.textContent = tok.tex;
    } else {
      const renderInnerClean = innerTex => {
        if (innerTex && innerTex !== tok.tex && innerTex.length < tok.tex.length) {
          renderTokensInto(chip, innerTex, () => {}, true);
          for (const nested of chip.querySelectorAll('.rich-chip')) nested.style.pointerEvents = 'none';
        } else {
          chip.textContent = innerTex || tok.tex;
        }
      };
      if (tok.name === '__styled_group__' && tok.args?.[0]) {
        chip.classList.add('rich-chip-inline-text');
        renderInnerClean(tok.args[0]);
      } else if (tok.name === 'texorpdfstring' && tok.args?.length >= 2) {
        chip.classList.add('rich-chip-inline-text');
        const disp = (tok.args[1] || '').trim() || tok.args[0];
        renderInnerClean(disp);
      } else if (tok.name === 'href' && tok.args?.length >= 2) {
        chip.classList.add('rich-chip-href');
        renderInnerClean(tok.args[1]);
        chip.title = (opts.deleted ? '已删除链接：' : '链接：') + tok.args[0] + '\n' + tok.tex;
      } else if ((tok.name === 'url' || tok.name === 'path') && tok.args?.[0]) {
        chip.classList.add('rich-chip-url');
        chip.textContent = tok.args[0];
      } else if (tok.name === 'doi' && tok.args?.[0]) {
        chip.classList.add('rich-chip-href');
        chip.textContent = 'doi:' + tok.args[0];
      } else if (tok.name === 'enquote' && tok.args?.[0]) {
        chip.classList.add('rich-chip-inline-text');
        renderInnerClean(`“${tok.args[0]}”`);
      } else if (tok.name === 'textcolor' && tok.args?.length >= 2) {
        chip.classList.add('rich-chip-color');
        renderInnerClean(tok.args[1]);
      } else if (tok.name === 'TeX' || tok.name === 'LaTeX' || tok.name === 'LaTeXe') {
        chip.classList.add('rich-chip-symbol');
        chip.textContent = tok.name === 'LaTeXe' ? 'LaTeX2e' : tok.name;
      } else if (tok.name === 'sep') {
        chip.classList.add('rich-chip-sep');
        chip.textContent = '·';
      } else if (tok.name === 'linebreak') {
        chip.classList.add('rich-chip-br');
        chip.textContent = '↵';
      } else if (tok.name === 'corref' || tok.name === 'fnref' || tok.name === 'tnoteref') {
        chip.classList.remove('rich-chip-macro');
        chip.classList.add('rich-chip-footnote');
        chip.textContent = tok.name === 'corref' ? '*' : '†';
      } else if ((tok.name === 'textsuperscript' || tok.name === 'textsubscript') && tok.args?.[0]) {
        chip.classList.add('rich-chip-inline-text');
        const sub = document.createElement(tok.name === 'textsuperscript' ? 'sup' : 'sub');
        sub.textContent = tok.args[0];
        chip.append(sub);
      } else if (tok.name === 'newblock') {
        chip.classList.add('rich-chip-quiet');
        chip.textContent = ' ';
      } else if (tok.name === 'urlprefix') {
        chip.classList.add('rich-chip-quiet');
        chip.textContent = 'URL: ';
      } else if (tok.name === 'bibinfo' && tok.args?.length >= 2) {
        chip.classList.add('rich-chip-inline-text');
        renderInnerClean(tok.args[1]);
      } else if (tok.name === 'noindent') {
        chip.classList.add('rich-chip-quiet');
        chip.textContent = '·';
      } else if (tok.label) {
        chip.textContent = tok.label;
      } else if (tok.name === 'SI' && tok.args?.length >= 2) {
        chip.textContent = `${tok.args[0]} ${tok.args[1]}`;
      } else if (tok.name === 'ce' && tok.args?.length) {
        chip.textContent = tok.args[0];
      } else {
        chip.textContent = tok.tex;
      }
    }

    if (!opts.deleted && !opts.readOnly) {
      let chipDown = null;
      chip.addEventListener('pointerdown', e => {
        chipDown = {x: e.clientX, y: e.clientY};
      });
      chip.addEventListener('click', e => {
        const moved = chipDown && Math.hypot(e.clientX - chipDown.x, e.clientY - chipDown.y) > 4;
        chipDown = null;
        const winSel = window.getSelection();
        if (moved || (winSel && !winSel.isCollapsed)) return;
        e.preventDefault();
        e.stopPropagation();
        const liveIdx = chip.dataset.liveIdx !== undefined ? Number(chip.dataset.liveIdx) : -1;
        openChipPopover(chip, editableEl, onChange, opts.track || editableEl?._track || null, liveIdx);
      });
    }
    return chip;
  }

  function renderTokensInto(target, raw, onChange, readOnly = false) {
    const frag = document.createDocumentFragment();
    const tokens = tokenizeInlineLatex(raw);
    const buildNodes = list => {
      const sub = document.createDocumentFragment();
      for (const tok of list) {
        if (tok.type === 'text') {
          sub.append(document.createTextNode(tok.text));
        } else if (tok.type === 'format') {
          const tag = tok.cmd === 'textbf' ? 'strong'
            : tok.cmd === 'texttt' ? 'code'
              : tok.cmd === 'underline' ? 'u' : 'em';
          const wrap = document.createElement(tag);
          wrap.append(buildNodes(tok.children));
          sub.append(wrap);
        } else {
          sub.append(makeInlineChip(tok, target, onChange, {readOnly}));
        }
      }
      return sub;
    };
    frag.append(buildNodes(tokens));
    target.replaceChildren(frag);
  }

  function appendUnitRuns(parent, units, {deleted, added, track, liveCounter}) {
    let i = 0;
    while (i < units.length) {
      const fmt = units[i].fmt || '';
      const host = fmt && FMT_TAG[fmt] ? document.createElement(FMT_TAG[fmt]) : parent;
      while (i < units.length && (units[i].fmt || '') === fmt) {
        if (units[i].type === 'chip') {
          const liveIdx = deleted ? -1 : liveCounter.val++;
          host.append(makeInlineChip(units[i], track.el, null, {deleted, added, track, liveIdx}));
          i++;
        } else {
          let textBuf = '';
          while (i < units.length && units[i].type === 'char' && (units[i].fmt || '') === fmt) {
            textBuf += units[i].ch;
            if (!deleted) liveCounter.val++;
            i++;
          }
          if (textBuf) host.append(document.createTextNode(textBuf));
        }
      }
      if (host !== parent) parent.append(host);
    }
  }

  function renderTrackedEditable(track) {
    const ops = diffUnits(track.baseline, track.current);
    const frag = document.createDocumentFragment();
    const liveCounter = {val: 0};

    for (const op of ops) {
      if (!op.units.length) continue;
      if (op.op === 'same') {
        appendUnitRuns(frag, op.units, {deleted: false, added: false, track, liveCounter});
      } else if (op.op === 'deleted') {
        const del = el('del', 'rich-rev-del');
        if (op.units.length === 1 && op.units[0].type === 'chip') del.classList.add('is-chip-only');
        del.contentEditable = 'false';
        del.dataset.revDel = '1';
        del.title = '已删除（推送编辑后生效）';
        appendUnitRuns(del, op.units, {deleted: true, added: false, track, liveCounter});
        frag.append(del);
      } else if (op.op === 'added') {
        const ins = el('ins', 'rich-rev-ins');
        if (op.units.length === 1 && op.units[0].type === 'chip') ins.classList.add('is-chip-only');
        ins.dataset.revIns = '1';
        ins.title = '已添加（推送编辑后生效）';
        appendUnitRuns(ins, op.units, {deleted: false, added: true, track, liveCounter});
        frag.append(ins);
      }
    }

    if (track.current.length === 0) {
      const anchor = el('span', 'rich-caret-anchor', '\u200b');
      frag.append(anchor);
    }

    track.el.replaceChildren(frag);
  }

  // =========================================================================
  // Tracked Editing Controller, Undo/Redo & Word-Style Revisions
  // =========================================================================

  function pushUndo(track, prevUnits, selStart, selEnd, kind) {
    const now = Date.now();
    const top = undoStack.at(-1);
    const coalesce = (kind === 'type' || kind === 'del')
      && top && top.track === track && top.kind === kind && (now - top.ts) < 480;
    if (coalesce) {
      top.ts = now;
    } else {
      undoStack.push({
        track,
        units: cloneUnits(prevUnits),
        selStart: Math.max(0, selStart ?? 0),
        selEnd: Math.max(0, selEnd ?? selStart ?? 0),
        ts: now,
        kind,
      });
      if (undoStack.length > 120) undoStack.shift();
    }
    redoStack = [];
  }

  function applyTrackedUnits(track, nextUnits, nextSelStart, nextSelEnd = nextSelStart, opts = {}) {
    const {
      recordUndo = true,
      undoKind = 'edit',
      prevUnits = track.current,
      prevSelStart = nextSelStart,
      prevSelEnd = nextSelEnd,
      preferIns = false,
      restoreSelection = true,
      forceFocus = false,
    } = opts;

    if (recordUndo && !unitsEqual(prevUnits, nextUnits)) {
      pushUndo(track, prevUnits, prevSelStart, prevSelEnd, undoKind);
    }
    track.current = nextUnits;
    renderTrackedEditable(track);
    if (restoreSelection && (forceFocus || document.activeElement === track.el)) {
      setLogicalSelection(track.el, nextSelStart, nextSelEnd, preferIns);
    }
    const dirty = track.block?.inserted ? true : !unitsEqual(track.baseline, track.current);
    track.onSync(track.current, dirty);
  }

  function performUndo() {
    while (undoStack.length) {
      const entry = undoStack.pop();
      if (!entry.track.el.isConnected || entry.track.block?.deleted) continue;
      const curSel = getLogicalSelection(entry.track.el) || {start: entry.track.current.length, end: entry.track.current.length};
      redoStack.push({
        track: entry.track,
        units: cloneUnits(entry.track.current),
        selStart: curSel.start,
        selEnd: curSel.end,
        ts: Date.now(),
        kind: 'redo',
      });
      applyTrackedUnits(entry.track, cloneUnits(entry.units), entry.selStart, entry.selEnd, {
        recordUndo: false,
        forceFocus: true,
      });
      return true;
    }
    return false;
  }

  function performRedo() {
    while (redoStack.length) {
      const entry = redoStack.pop();
      if (!entry.track.el.isConnected || entry.track.block?.deleted) continue;
      const curSel = getLogicalSelection(entry.track.el) || {start: entry.track.current.length, end: entry.track.current.length};
      undoStack.push({
        track: entry.track,
        units: cloneUnits(entry.track.current),
        selStart: curSel.start,
        selEnd: curSel.end,
        ts: Date.now(),
        kind: 'undo',
      });
      applyTrackedUnits(entry.track, cloneUnits(entry.units), entry.selStart, entry.selEnd, {
        recordUndo: false,
        forceFocus: true,
      });
      return true;
    }
    return false;
  }

  function reconcileFromDom(track, kind = 'type') {
    const sel = getLogicalSelection(track.el);
    const nextUnits = extractUnitsFromDom(track.el);
    const compPre = track._compPre;
    track._compPre = null;

    if (unitsEqual(nextUnits, track.current)) {
      // Still clean up if browser touched a <del> node or inserted a stray <br>
      if (track.el.querySelector('br') || (diffUnits(track.baseline, track.current).some(o => o.op === 'deleted') && !track.el.querySelector('.rich-rev-del'))) {
        renderTrackedEditable(track);
        if (sel) setLogicalSelection(track.el, sel.start, sel.end, true);
      }
      return;
    }

    const prevUnits = compPre ? compPre.units : track.current;
    const prevSelStart = compPre?.sel?.start ?? Math.max(0, (sel?.start ?? nextUnits.length) - Math.max(1, nextUnits.length - prevUnits.length));
    const prevSelEnd = compPre?.sel?.end ?? prevSelStart;
    const nextPos = sel ? sel.end : nextUnits.length;

    applyTrackedUnits(track, nextUnits, nextPos, nextPos, {
      recordUndo: true,
      undoKind: kind,
      prevUnits,
      prevSelStart,
      prevSelEnd,
      preferIns: true,
    });
  }

  function bindTrackedEditable(editableEl, {baselineRaw, currentRaw, singleLine = false, block = null, onSync}) {
    const baseline = latexToUnits(baselineRaw);
    const current = currentRaw !== undefined && currentRaw !== null ? latexToUnits(currentRaw) : cloneUnits(baseline);
    const track = {
      el: editableEl,
      baseline,
      current,
      composing: false,
      singleLine,
      block,
      onSync,
      _compPre: null,
    };
    editableEl._track = track;
    renderTrackedEditable(track);

    editableEl.addEventListener('focus', () => {
      lastFocusedEditable = editableEl;
      setSelectedBlock(null);
    });

    editableEl.addEventListener('compositionstart', () => {
      track.composing = true;
      track._compPre = {
        units: cloneUnits(track.current),
        sel: getLogicalSelection(editableEl),
      };
    });

    editableEl.addEventListener('compositionend', () => {
      track.composing = false;
      reconcileFromDom(track, 'ime');
    });

    editableEl.addEventListener('input', e => {
      if (e.isComposing || track.composing) return;
      reconcileFromDom(track, 'type');
    });

    editableEl.addEventListener('paste', e => {
      const rawPlain = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
      const payload = readClipboardRichPayload(e.clipboardData, rawPlain);
      if (payload?.kind === 'display-math' && payload.tex) {
        e.preventDefault();
        insertDisplayMathBlock(payload.tex, false, editableEl);
        return;
      }
      if (!payload && DISPLAY_MATH_PASTE_RE.test(rawPlain.trim())) {
        e.preventDefault();
        insertDisplayMathBlock(rawPlain.trim(), false, editableEl);
        return;
      }
      let inserted = null;
      if (payload?.kind === 'units' && Array.isArray(payload.units)) {
        inserted = cloneUnits(payload.units);
      } else if (payload?.kind === 'blocks' && Array.isArray(payload.blocks)) {
        const joined = payload.blocks.map(item => item.text || item.tex || '').filter(Boolean).join(' ');
        inserted = parseInlineTextToUnits(joined);
      } else {
        if (!rawPlain.trim() && !rawPlain) return;
        const sel = getLogicalSelection(editableEl) || {start: track.current.length, end: track.current.length};
        const inheritFmt = sel.start > 0 && track.current[sel.start - 1]?.type === 'char'
          ? (track.current[sel.start - 1].fmt || '') : '';
        inserted = parseInlineTextToUnits(rawPlain, inheritFmt);
      }
      e.preventDefault();
      if (!inserted?.length) return;
      const sel = getLogicalSelection(editableEl) || {start: track.current.length, end: track.current.length};
      const nextUnits = [
        ...track.current.slice(0, sel.start),
        ...inserted,
        ...track.current.slice(sel.end),
      ];
      applyTrackedUnits(track, nextUnits, sel.start + inserted.length, sel.start + inserted.length, {
        undoKind: 'paste',
        prevSelStart: sel.start,
        prevSelEnd: sel.end,
        preferIns: true,
        forceFocus: true,
      });
    });

    const spansMultipleBlocks = () => {
      const ws = window.getSelection();
      if (!ws?.rangeCount || ws.isCollapsed) return false;
      const ancestor = ws.getRangeAt(0).commonAncestorContainer;
      if (ancestor === editableEl || editableEl.contains(ancestor)) return false;
      return (collectSelectedSheetSlices()?.length || 0) > 1;
    };

    editableEl.addEventListener('copy', e => {
      if (spansMultipleBlocks()) return;
      const sel = getLogicalSelection(editableEl);
      if (!sel || sel.collapsed) return;
      const slice = track.current.slice(sel.start, sel.end);
      writeClipboardEvent(e, unitsToPlainText(slice), {kind: 'units', units: cloneUnits(slice)});
    });

    editableEl.addEventListener('cut', e => {
      if (spansMultipleBlocks()) return;
      const sel = getLogicalSelection(editableEl);
      if (!sel || sel.collapsed) return;
      const slice = track.current.slice(sel.start, sel.end);
      writeClipboardEvent(e, unitsToPlainText(slice), {kind: 'units', units: cloneUnits(slice)});
      const nextUnits = [
        ...track.current.slice(0, sel.start),
        ...track.current.slice(sel.end),
      ];
      applyTrackedUnits(track, nextUnits, sel.start, sel.start, {
        undoKind: 'cut',
        prevSelStart: sel.start,
        prevSelEnd: sel.end,
        forceFocus: true,
      });
    });

    editableEl.addEventListener('keydown', e => {
      if (e.isComposing || track.composing) return;

      // Ctrl+Z / Ctrl+Y undo-redo (strictly never steal Ctrl+Shift+Z!)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); performUndo(); return; }
        if (k === 'y') { e.preventDefault(); performRedo(); return; }
        if (k === 'b') { e.preventDefault(); applyFormatCommand('bold'); return; }
        if (k === 'i') { e.preventDefault(); applyFormatCommand('italic'); return; }
        if (k === 'm') { e.preventDefault(); insertInlineMathAtCaret(); return; }
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        if (!singleLine && !e.shiftKey && block) {
          splitParagraphAtCaret(block, editableEl);
        }
        return;
      }

      if (e.key === 'Backspace') {
        if (spansMultipleBlocks()) return;
        const sel = getLogicalSelection(editableEl);
        if (!sel) return;
        e.preventDefault();
        if (!sel.collapsed) {
          const nextUnits = [
            ...track.current.slice(0, sel.start),
            ...track.current.slice(sel.end),
          ];
          applyTrackedUnits(track, nextUnits, sel.start, sel.start, {
            undoKind: 'del',
            prevSelStart: sel.start,
            prevSelEnd: sel.end,
          });
          return;
        }
        if (sel.start === 0) {
          if (!singleLine && block) mergeParagraphWithPrev(block, editableEl);
          return;
        }
        const delFrom = (e.ctrlKey || e.metaKey) ? wordBoundaryPrev(track.current, sel.start) : sel.start - 1;
        const nextUnits = [
          ...track.current.slice(0, delFrom),
          ...track.current.slice(sel.start),
        ];
        applyTrackedUnits(track, nextUnits, delFrom, delFrom, {
          undoKind: 'del',
          prevSelStart: sel.start,
          prevSelEnd: sel.start,
        });
        return;
      }

      if (e.key === 'Delete') {
        if (spansMultipleBlocks()) return;
        const sel = getLogicalSelection(editableEl);
        if (!sel) return;
        e.preventDefault();
        if (!sel.collapsed) {
          const nextUnits = [
            ...track.current.slice(0, sel.start),
            ...track.current.slice(sel.end),
          ];
          applyTrackedUnits(track, nextUnits, sel.start, sel.start, {
            undoKind: 'del',
            prevSelStart: sel.start,
            prevSelEnd: sel.end,
          });
          return;
        }
        if (sel.end >= track.current.length) {
          if (!singleLine && block) mergeParagraphWithNext(block, editableEl);
          return;
        }
        const delTo = (e.ctrlKey || e.metaKey) ? wordBoundaryNext(track.current, sel.end) : sel.end + 1;
        const nextUnits = [
          ...track.current.slice(0, sel.end),
          ...track.current.slice(delTo),
        ];
        applyTrackedUnits(track, nextUnits, sel.end, sel.end, {
          undoKind: 'del',
          prevSelStart: sel.end,
          prevSelEnd: sel.end,
        });
      }
    });

    return track;
  }

  // =========================================================================
  // Quick Formatting / Insert Actions in Sticky Bar
  // =========================================================================

  function activeEditableContext() {
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const node = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
    const ed = node?.closest?.('[contenteditable="true"]') || lastFocusedEditable;
    return ed && container.contains(ed) && ed._track ? ed : null;
  }

  function applyFormatCommand(cmd) {
    const ed = activeEditableContext();
    if (!ed) { say?.('请先将光标放到可编辑的正文段落中。'); return; }
    const track = ed._track;
    const sel = getLogicalSelection(ed);
    if (!sel || sel.collapsed) {
      say?.('请先选中要设置格式的文字。');
      return;
    }
    const targetFmt = cmd === 'bold' ? 'strong' : 'em';
    const slice = track.current.slice(sel.start, sel.end);
    const allHave = slice.length > 0 && slice.every(u => u.fmt === targetFmt);
    const nextFmt = allHave ? '' : targetFmt;
    const nextUnits = track.current.map((u, idx) => (idx >= sel.start && idx < sel.end ? {...u, fmt: nextFmt} : u));
    applyTrackedUnits(track, nextUnits, sel.start, sel.end, {
      undoKind: 'fmt',
      prevSelStart: sel.start,
      prevSelEnd: sel.end,
      forceFocus: true,
    });
  }

  function insertChipAtCaret(kind, tex, tokExtra = {}) {
    const ed = activeEditableContext();
    if (!ed) { say?.('请先将光标放到可编辑的正文段落中。'); return; }
    const track = ed._track;
    const sel = getLogicalSelection(ed) || {start: track.current.length, end: track.current.length};
    const parsed = latexToUnits(tex);
    const newUnits = parsed.length ? parsed : [{type: 'chip', chipKind: kind, tex, ...tokExtra, fmt: ''}];
    const nextUnits = [
      ...track.current.slice(0, sel.start),
      ...newUnits,
      ...track.current.slice(sel.end),
    ];
    applyTrackedUnits(track, nextUnits, sel.start + newUnits.length, sel.start + newUnits.length, {
      undoKind: 'chip',
      prevSelStart: sel.start,
      prevSelEnd: sel.end,
      preferIns: true,
      forceFocus: true,
    });
    const insertedChip = ed.querySelector(`.rich-chip[data-live-idx="${sel.start}"]`);
    if (insertedChip) openChipPopover(insertedChip, ed, null, track, sel.start);
  }

  function insertInlineMathAtCaret() {
    insertChipAtCaret('math', '$x$', {inner: 'x'});
  }

  function insertDisplayMathBlock(initialTex = null, openEditor = true, afterEditable = null) {
    const selectedEl = selectedBlockId ? blockEls.get(selectedBlockId) : null;
    const ed = afterEditable || (selectedEl ? null : activeEditableContext());
    const hostCard = ed?.closest?.('[data-block-id]') || selectedEl;
    const idx = hostCard ? blocks.findIndex(b => b.id === hostCard.dataset.blockId) : blocks.length - 1;
    const refBlock = blocks[Math.max(0, idx)];
    if (!refBlock) return null;
    const rawTex = initialTex || '\\begin{equation}\n  E = mc^2\n\\end{equation}';
    const envM = /^\\begin\s*\{([^}]+)\}/.exec(rawTex);
    const newBlock = {
      id: 'ins' + Date.now() + Math.random().toString(36).slice(2, 6),
      kind: 'math',
      env: envM ? envM[1] : 'equation',
      label: '',
      start: refBlock.end,
      end: refBlock.end,
      raw: '',
      editedRaw: rawTex,
      dirty: true,
      inserted: true,
      deleted: false,
      separatorBefore: '\n\n',
    };
    blocks.splice(idx + 1, 0, newBlock);
    const node = renderBlock(newBlock);
    const refEl = blockEls.get(refBlock.id);
    if (refEl?.parentNode) refEl.after(node);
    else sheet.append(node);
    blockEls.set(newBlock.id, node);
    notifyDirty();
    if (openEditor) node.querySelector('.rich-math-toggle')?.click();
    else {
      setSelectedBlock(newBlock.id);
      node.focus({preventScroll: true});
    }
    return newBlock;
  }

  // =========================================================================
  // Lazy PDF Figure Canvas Renderer (renders .pdf vector figures via PDF.js!)
  // =========================================================================

  function pumpPdfFigureQueue() {
    while (pdfRendering < 2 && pdfRenderQueue.length) {
      const task = pdfRenderQueue.shift();
      if (!task.canvas.isConnected) continue;
      pdfRendering++;
      void (async () => {
        let loadTask = null;
        try {
          loadTask = pdfjs.getDocument({
            url: '/resource?path=' + encodeURIComponent(task.path),
            cMapUrl: '/vendor/pdfjs/cmaps/',
            cMapPacked: true,
            standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
            wasmUrl: '/vendor/pdfjs/wasm/',
            iccUrl: '/vendor/pdfjs/iccs/',
            disableFontFace: true,
            isEvalSupported: false,
          });
          const doc = await loadTask.promise;
          const page = await doc.getPage(1);
          const base = page.getViewport({scale: 1});
          const maxW = Math.min(680, Math.max(320, (task.host.clientWidth || 620) - 24));
          const cssScale = Math.min(2.2, maxW / Math.max(1, base.width));
          const dpr = Math.min(2, window.devicePixelRatio || 1.5);
          const vp = page.getViewport({scale: cssScale * dpr});
          task.canvas.width = Math.max(1, Math.round(vp.width));
          task.canvas.height = Math.max(1, Math.round(vp.height));
          task.canvas.style.width = Math.round(base.width * cssScale) + 'px';
          task.canvas.style.height = Math.round(base.height * cssScale) + 'px';
          await page.render({canvasContext: task.canvas.getContext('2d'), viewport: vp}).promise;
          task.host.classList.add('is-loaded');
          invalidateLayoutCache();
        } catch {
          task.host.classList.add('is-error');
          task.fallback.hidden = false;
        } finally {
          if (loadTask) await loadTask.destroy().catch(() => {});
          pdfRendering--;
          pumpPdfFigureQueue();
        }
      })();
    }
  }

  function observePdfFigure(host, canvas, fallback, imgPath) {
    if (!pdfObserver) {
      pdfObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const item = entry.target._pdfTask;
          if (!item || item.queued) continue;
          item.queued = true;
          pdfObserver.unobserve(entry.target);
          pdfRenderQueue.push(item);
          pumpPdfFigureQueue();
        }
      }, {root: container, rootMargin: '280px 0px'});
    }
    host._pdfTask = {host, canvas, fallback, path: imgPath, queued: false};
    pdfObserver.observe(host);
  }

  // =========================================================================
  // Paragraph Split / Merge / Delete Logic (Word Track-Changes Aware!)
  // =========================================================================

  function syncParagraphUnits(block, units, isDirty) {
    if (block.inserted) {
      const serialized = serializeUnitsToLatex(units);
      block.editedRaw = formatEditedParagraph(serialized, false);
      block.dirty = true;
    } else if (!isDirty && !block.deleted) {
      block.editedRaw = null;
      block.dirty = false;
    } else {
      const wasMultiLine = block.raw.trim().includes('\n');
      const serialized = serializeUnitsToLatex(units);
      block.editedRaw = formatEditedParagraph(serialized, wasMultiLine);
      block.dirty = true;
    }
    const card = blockEls.get(block.id);
    card?.classList.toggle('is-dirty', block.dirty || block.inserted || block.deleted);
    notifyDirty();
  }

  function markParagraphDeleted(block, editableEl) {
    const card = blockEls.get(block.id);
    const track = editableEl?._track;
    block.deleted = true;
    block.dirty = true;
    if (track && track.current.length) {
      track.current = [];
      renderTrackedEditable(track);
    }
    if (editableEl) editableEl.contentEditable = 'false';
    card?.classList.add('is-deleted', 'is-dirty');
    notifyDirty();
  }

  function restoreDeletedParagraph(block, editableEl) {
    const card = blockEls.get(block.id);
    const track = editableEl?._track;
    block.deleted = false;
    if (editableEl) editableEl.contentEditable = 'true';
    card?.classList.remove('is-deleted');
    if (track) {
      applyTrackedUnits(track, cloneUnits(track.baseline), 0, 0, {
        recordUndo: false,
        restoreSelection: false,
      });
    } else {
      block.editedRaw = null;
      block.dirty = false;
      card?.classList.remove('is-dirty');
      notifyDirty();
    }
    if (editableEl) setCaretEdge(editableEl, false);
  }

  function splitParagraphAtCaret(block, editableEl) {
    const track = editableEl?._track;
    if (!track) return;
    const sel = getLogicalSelection(editableEl);
    if (!sel) return;

    const leftUnits = track.current.slice(0, sel.start);
    const rightUnits = track.current.slice(sel.end);
    const rightLatex = formatEditedParagraph(serializeUnitsToLatex(rightUnits), block.raw.trim().includes('\n'));

    // Update current block (if Enter was pressed at the very end, leftUnits === current so zero spurious redline!)
    applyTrackedUnits(track, leftUnits, leftUnits.length, leftUnits.length, {
      undoKind: 'split',
      prevSelStart: sel.start,
      prevSelEnd: sel.end,
      restoreSelection: false,
    });

    // Insert new paragraph block directly after
    const idx = blocks.indexOf(block);
    const newBlock = {
      id: 'ins' + Date.now() + Math.random().toString(36).slice(2, 6),
      kind: 'paragraph',
      inAbstract: block.inAbstract,
      start: block.end,
      end: block.end,
      raw: '',
      editedRaw: rightLatex,
      dirty: true,
      inserted: true,
      deleted: false,
      separatorBefore: '\n\n',
    };
    blocks.splice(idx + 1, 0, newBlock);
    const newNode = renderBlock(newBlock);
    const curNode = blockEls.get(block.id);
    curNode.after(newNode);
    blockEls.set(newBlock.id, newNode);
    notifyDirty();

    const newEd = newNode.querySelector('.rich-prose');
    if (newEd) setLogicalSelection(newEd, 0, 0, true);
  }

  function mergeParagraphWithPrev(block, editableEl) {
    const track = editableEl?._track;
    if (!track) return false;
    const idx = blocks.indexOf(block);
    let prevIdx = idx - 1;
    while (prevIdx >= 0 && blocks[prevIdx].deleted) prevIdx--;
    const prev = blocks[prevIdx];
    const isEmpty = track.current.length === 0;

    if (isEmpty) {
      if (block.inserted) {
        blocks.splice(idx, 1);
        blockEls.get(block.id)?.remove();
        blockEls.delete(block.id);
        notifyDirty();
      } else {
        markParagraphDeleted(block, editableEl);
      }
      const prevEd = prev && blockEls.get(prev.id)?.querySelector('.rich-prose');
      if (prevEd) setCaretEdge(prevEd, true);
      return true;
    }

    if (!prev || prev.kind !== 'paragraph' || prev.inAbstract !== block.inAbstract) return false;
    if (!block.inserted && !prev.inserted) {
      const gap = source.slice(prev.end, block.start);
      if (gap.trim()) return false;
    }
    const prevEd = blockEls.get(prev.id)?.querySelector('.rich-prose');
    const prevTrack = prevEd?._track;
    if (!prevTrack) return false;

    const joinAt = prevTrack.current.length;
    const mergedUnits = [...prevTrack.current, ...track.current];

    if (block.inserted) {
      blocks.splice(idx, 1);
      blockEls.get(block.id)?.remove();
      blockEls.delete(block.id);
    } else {
      markParagraphDeleted(block, editableEl);
    }

    applyTrackedUnits(prevTrack, mergedUnits, joinAt, joinAt, {
      undoKind: 'merge',
      prevSelStart: joinAt,
      prevSelEnd: joinAt,
      forceFocus: true,
    });
    return true;
  }

  function mergeParagraphWithNext(block, editableEl) {
    const track = editableEl?._track;
    if (!track) return false;
    const idx = blocks.indexOf(block);
    let nextIdx = idx + 1;
    while (nextIdx < blocks.length && blocks[nextIdx].deleted) nextIdx++;
    const next = blocks[nextIdx];
    if (!next || next.kind !== 'paragraph' || next.inAbstract !== block.inAbstract) return false;
    if (!next.inserted && !block.inserted && source.slice(block.end, next.start).trim()) return false;
    const nextEd = blockEls.get(next.id)?.querySelector('.rich-prose');
    const nextTrack = nextEd?._track;
    if (!nextTrack) return false;

    const joinAt = track.current.length;
    const mergedUnits = [...track.current, ...nextTrack.current];

    if (next.inserted) {
      blocks.splice(nextIdx, 1);
      blockEls.get(next.id)?.remove();
      blockEls.delete(next.id);
    } else {
      markParagraphDeleted(next, nextEd);
    }

    applyTrackedUnits(track, mergedUnits, joinAt, joinAt, {
      undoKind: 'merge',
      prevSelStart: joinAt,
      prevSelEnd: joinAt,
      forceFocus: true,
    });
    return true;
  }

  // =========================================================================
  // Block Renderers
  // =========================================================================

  function renderMathPreview(block, previewEl) {
    previewEl.replaceChildren();
    previewEl.classList.remove('rich-katex-fallback', 'is-rev-diff', 'is-rev-inserted');
    const curTex = block.editedRaw ?? block.raw;
    if (block.inserted) {
      previewEl.classList.add('is-rev-inserted');
      const box = el('div', 'rich-math-rev-new');
      const tag = el('span', 'rich-math-rev-tag', '新增');
      const body = el('div', 'rich-math-rev-body');
      renderKatexSafe(curTex, body, true);
      box.append(tag, body);
      previewEl.append(box);
      return;
    }
    if (block.dirty && block.editedRaw !== null && block.editedRaw !== block.raw) {
      previewEl.classList.add('is-rev-diff');
      const oldBox = el('div', 'rich-math-rev-old');
      oldBox.append(el('span', 'rich-math-rev-tag', '原'));
      const oldBody = el('div', 'rich-math-rev-body');
      renderKatexSafe(block.raw, oldBody, true);
      oldBox.append(oldBody);

      const newBox = el('div', 'rich-math-rev-new');
      newBox.append(el('span', 'rich-math-rev-tag', '改'));
      const newBody = el('div', 'rich-math-rev-body');
      renderKatexSafe(curTex, newBody, true);
      newBox.append(newBody);

      previewEl.append(oldBox, newBox);
      return;
    }
    renderKatexSafe(curTex, previewEl, true);
  }

  function renderBlock(block) {
    const numbers = getNumbers?.() || {};

    if (block.kind === 'preamble') {
      const details = el('details', 'rich-block rich-preamble');
      details.dataset.blockId = block.id;
      const summary = el('summary', 'rich-preamble-summary');
      const revBadge = el('span', 'rich-card-rev-badge', '已修订');
      revBadge.hidden = !block.dirty;
      summary.append(
        el('span', 'rich-preamble-icon', '⚙'),
        el('span', 'rich-preamble-title', `导言区设置（模板与宏包 · ${block.lineCount} 行）`),
        revBadge,
        el('span', 'rich-preamble-hint', '点击展开源码')
      );
      const area = el('textarea', 'rich-code-area');
      area.value = block.editedRaw ?? block.raw;
      area.spellcheck = false;
      area.rows = Math.min(18, Math.max(6, block.lineCount));
      area.addEventListener('input', () => {
        block.editedRaw = area.value;
        block.dirty = area.value !== block.raw;
        details.classList.toggle('is-dirty', block.dirty);
        revBadge.hidden = !block.dirty;
        notifyDirty();
      });
      details.append(summary, area);
      return details;
    }

    if (block.kind === 'meta') {
      if (block.metaType === 'affil-kv') {
        const wrap = el('div', 'rich-block rich-meta rich-meta-affil rich-meta-affil-kv');
        wrap.dataset.blockId = block.id;
        const display = el('div', 'rich-meta-kv-display', formatAffiliationKv(block.editedRaw ?? block.raw));
        display.title = '点击展开编辑单位字段源码';
        const editorWrap = el('div', 'rich-card-editor');
        editorWrap.hidden = true;
        const area = el('textarea', 'rich-code-area');
        area.value = block.editedRaw ?? block.raw;
        area.spellcheck = false;
        area.rows = Math.min(10, Math.max(3, area.value.split('\n').length));
        area.addEventListener('input', () => {
          block.editedRaw = area.value;
          block.dirty = area.value !== block.raw;
          display.textContent = formatAffiliationKv(area.value);
          wrap.classList.toggle('is-dirty', block.dirty);
          notifyDirty();
        });
        display.onclick = () => {
          editorWrap.hidden = !editorWrap.hidden;
          if (!editorWrap.hidden) area.focus({preventScroll: true});
        };
        editorWrap.append(area);
        wrap.append(display, editorWrap);
        return wrap;
      }
      const wrap = el('div', `rich-block rich-meta rich-meta-${block.metaType}`);
      wrap.dataset.blockId = block.id;
      const ed = el('div', 'rich-meta-edit');
      ed.contentEditable = 'true';
      ed.spellcheck = false;
      bindTrackedEditable(ed, {
        baselineRaw: block.raw,
        currentRaw: block.editedRaw ?? block.raw,
        singleLine: true,
        block,
        onSync: (units, isDirty) => {
          block.editedRaw = isDirty ? serializeUnitsToLatex(units).trim() : null;
          block.dirty = isDirty;
          wrap.classList.toggle('is-dirty', isDirty);
          notifyDirty();
        },
      });
      if (block.metaType === 'ead') {
        const row = el('div', 'rich-meta-ead-row');
        row.append(el('span', 'rich-meta-ead-label', 'Email: '), ed);
        wrap.append(row);
      } else {
        wrap.append(ed);
      }
      return wrap;
    }

    if (block.kind === 'abstract-banner') {
      const bar = el('div', 'rich-block rich-abstract-banner');
      bar.dataset.blockId = block.id;
      bar.append(el('span', 'rich-abstract-tag', '摘要 · Abstract'));
      return bar;
    }

    if (block.kind === 'keywords') {
      const wrap = el('div', 'rich-block rich-keywords-wrap');
      wrap.dataset.blockId = block.id;
      wrap.append(el('span', 'rich-keywords-tag', '关键词 · Keywords'));
      const ed = el('div', 'rich-keywords-edit');
      ed.contentEditable = 'true';
      ed.spellcheck = false;
      bindTrackedEditable(ed, {
        baselineRaw: block.raw,
        currentRaw: block.editedRaw ?? block.raw,
        singleLine: true,
        block,
        onSync: (units, isDirty) => {
          block.editedRaw = isDirty ? serializeUnitsToLatex(units).trim() : null;
          block.dirty = isDirty;
          wrap.classList.toggle('is-dirty', isDirty);
          notifyDirty();
        },
      });
      wrap.append(ed);
      return wrap;
    }

    if (block.kind === 'heading') {
      const wrap = el('div', `rich-block rich-heading rich-h${block.level}`);
      wrap.dataset.blockId = block.id;
      wrap.dataset.headingTitle = block.raw.replace(/\s+/gu, '').trim();
      if (block.displayNum) {
        wrap.append(el('span', 'rich-heading-num', block.displayNum));
      }
      const ed = el('div', 'rich-heading-edit');
      ed.contentEditable = 'true';
      ed.spellcheck = false;
      bindTrackedEditable(ed, {
        baselineRaw: block.raw,
        currentRaw: block.editedRaw ?? block.raw,
        singleLine: true,
        block,
        onSync: (units, isDirty) => {
          block.editedRaw = isDirty ? serializeUnitsToLatex(units).trim() : null;
          block.dirty = isDirty;
          wrap.classList.toggle('is-dirty', isDirty);
          notifyDirty();
        },
      });
      wrap.append(ed);
      return wrap;
    }

    if (block.kind === 'paragraph') {
      const wrap = el('div', 'rich-block rich-para-wrap'
        + (block.inAbstract ? ' is-abstract' : '')
        + (block.inserted ? ' is-inserted is-dirty' : '')
        + (block.deleted ? ' is-deleted is-dirty' : ''));
      wrap.dataset.blockId = block.id;

      if (block.inserted) {
        const insTag = el('span', 'rich-para-rev-pill is-ins', '新增段落');
        wrap.append(insTag);
      } else {
        const delBar = el('div', 'rich-para-del-bar');
        delBar.append(el('span', 'rich-para-rev-pill is-del', '已删除段落（推送编辑后移除）'));
        const restoreBtn = el('button', 'rich-para-restore-btn', '恢复段落');
        restoreBtn.type = 'button';
        restoreBtn.onclick = () => restoreDeletedParagraph(block, p);
        delBar.append(restoreBtn);
        wrap.append(delBar);
      }

      const p = el('div', 'rich-prose');
      p.contentEditable = block.deleted ? 'false' : 'true';
      p.spellcheck = false;
      p.setAttribute('role', 'textbox');
      p.setAttribute('aria-multiline', 'true');
      bindTrackedEditable(p, {
        baselineRaw: block.inserted ? '' : block.raw,
        currentRaw: block.deleted ? '' : (block.editedRaw ?? block.raw),
        singleLine: false,
        block,
        onSync: (units, isDirty) => syncParagraphUnits(block, units, isDirty),
      });
      wrap.append(p);
      return wrap;
    }

    if (block.kind === 'math') {
      const card = el('div', 'rich-block rich-card rich-math-card'
        + (block.inserted ? ' is-inserted is-dirty' : (block.dirty ? ' is-dirty' : '')));
      card.dataset.blockId = block.id;
      card.tabIndex = 0;
      const head = el('div', 'rich-card-head');
      const headLeft = el('div', 'rich-card-head-left');
      const resolvedNum = block.label && Object.hasOwn(numbers.labels || {}, block.label)
        ? `公式 (${numbers.labels[block.label]})` : `公式 · ${block.env}`;
      const revBadge = el('span', 'rich-card-rev-badge', block.inserted ? '新增公式' : '已修订');
      revBadge.hidden = !(block.dirty || block.inserted);
      headLeft.append(el('span', 'rich-card-badge', resolvedNum), revBadge);
      head.append(headLeft);

      const headActions = el('div', 'rich-card-actions');
      const copyBtn = el('button', 'rich-card-btn', '复制公式');
      copyBtn.type = 'button';
      copyBtn.title = '直接复制该独立公式（无需进入源码，可直接 Ctrl+V 粘贴）';
      copyBtn.onclick = ev => {
        ev.stopPropagation();
        const rawTex = block.editedRaw ?? block.raw;
        void writeClipboardText(rawTex, {kind: 'display-math', tex: rawTex}, '已复制公式，可直接 Ctrl+V 粘贴。').then(ok => {
          if (!ok) return;
          copyBtn.textContent = '已复制 ✓';
          setTimeout(() => { copyBtn.textContent = '复制公式'; }, 1200);
        });
      };
      const askBtn = el('button', 'rich-card-btn', '提问 / 批注');
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, card);
      const toggleBtn = el('button', 'rich-card-btn rich-math-toggle', '编辑公式');
      toggleBtn.type = 'button';
      headActions.append(copyBtn, askBtn, toggleBtn);
      head.append(headActions);

      const preview = el('div', 'rich-math-preview');
      preview.title = '点击选中后按 Ctrl+C 可直接复制公式源码，Ctrl+V 可粘贴新公式';
      preview.addEventListener('click', () => {
        const s = window.getSelection();
        if (s && !s.isCollapsed) return;
        setSelectedBlock(block.id);
        card.focus({preventScroll: true});
      });
      renderMathPreview(block, preview);

      const editorWrap = el('div', 'rich-card-editor');
      editorWrap.hidden = true;
      const area = el('textarea', 'rich-code-area');
      area.value = block.editedRaw ?? block.raw;
      area.spellcheck = false;
      area.rows = Math.min(12, Math.max(3, area.value.split('\n').length + 1));
      area.addEventListener('input', () => {
        block.editedRaw = area.value;
        block.dirty = block.inserted ? true : (area.value !== block.raw);
        card.classList.toggle('is-dirty', block.dirty || block.inserted);
        revBadge.hidden = !(block.dirty || block.inserted);
        renderMathPreview(block, preview);
        notifyDirty();
      });
      editorWrap.append(area);

      const toggleEdit = () => {
        editorWrap.hidden = !editorWrap.hidden;
        toggleBtn.textContent = editorWrap.hidden ? '编辑公式' : '收起源码';
        if (!editorWrap.hidden) area.focus({preventScroll: true});
      };
      toggleBtn.onclick = toggleEdit;

      card.append(head, preview, editorWrap);
      return card;
    }

    if (block.kind === 'figure') {
      const card = el('div', 'rich-block rich-card rich-figure-card');
      card.dataset.blockId = block.id;
      const head = el('div', 'rich-card-head');
      const headLeft = el('div', 'rich-card-head-left');
      const figNum = block.env === 'graphicalabstract'
        ? '图文摘要 · Graphical Abstract'
        : (block.label && Object.hasOwn(numbers.labels || {}, block.label)
          ? `图 ${numbers.labels[block.label]}` : '插图');
      const revBadge = el('span', 'rich-card-rev-badge', '已修订');
      revBadge.hidden = !(block.dirty || block.caption?.dirty);
      headLeft.append(el('span', 'rich-card-badge', figNum), revBadge);
      head.append(headLeft);

      const headActions = el('div', 'rich-card-actions');
      const askBtn = el('button', 'rich-card-btn', '提问 / 批注');
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, card);
      const toggleBtn = el('button', 'rich-card-btn', '源码');
      toggleBtn.type = 'button';
      headActions.append(askBtn, toggleBtn);
      head.append(headActions);

      const syncFigDirty = () => {
        const dirty = !!(block.dirty || block.caption?.dirty);
        card.classList.toggle('is-dirty', dirty);
        revBadge.hidden = !dirty;
        notifyDirty();
      };

      const gallery = el('div', 'rich-figure-gallery');
      gallery.title = '点击图片可展开源码（支持快捷键提问或批注）';
      for (const img of block.images || []) {
        const frame = el('div', 'rich-figure-frame');
        const isPdf = /\.pdf$/i.test(img.path);
        if (isPdf) {
          const canvas = el('canvas', 'rich-figure-canvas');
          const fallback = el('div', 'rich-figure-fallback', img.path);
          fallback.hidden = true;
          frame.append(canvas, fallback);
          observePdfFigure(frame, canvas, fallback, img.path);
        } else {
          const pic = el('img', 'rich-figure-img');
          pic.src = '/resource?path=' + encodeURIComponent(img.path);
          pic.alt = img.path;
          pic.loading = 'lazy';
          pic.onerror = () => { pic.replaceWith(el('div', 'rich-figure-fallback', img.path)); };
          frame.append(pic);
        }
        gallery.append(frame);
      }

      const capRow = el('div', 'rich-caption-row');
      if (block.caption) {
        capRow.append(el('span', 'rich-caption-prefix', figNum + '：'));
        const capEdit = el('div', 'rich-caption-edit');
        capEdit.contentEditable = 'true';
        capEdit.spellcheck = false;
        bindTrackedEditable(capEdit, {
          baselineRaw: block.caption.inner,
          currentRaw: block.caption.editedInner ?? block.caption.inner,
          singleLine: true,
          block: null,
          onSync: (units, isDirty) => {
            block.caption.editedInner = isDirty ? serializeUnitsToLatex(units).trim() : null;
            block.caption.dirty = isDirty;
            syncFigDirty();
          },
        });
        capRow.append(capEdit);
      }

      const editorWrap = el('div', 'rich-card-editor');
      editorWrap.hidden = true;
      const area = el('textarea', 'rich-code-area');
      area.spellcheck = false;
      area.addEventListener('input', () => {
        block.editedRaw = area.value;
        block.dirty = area.value !== block.raw;
        syncFigDirty();
      });
      editorWrap.append(area);

      const openFigSource = () => {
        if (editorWrap.hidden) {
          let curRaw = block.editedRaw ?? block.raw;
          if (!block.dirty && block.caption?.dirty && block.caption.editedInner !== null) {
            const relStart = block.caption.innerStart - block.start;
            const relEnd = block.caption.innerEnd - block.start;
            curRaw = block.raw.slice(0, relStart) + block.caption.editedInner + block.raw.slice(relEnd);
          }
          area.value = curRaw;
          area.rows = Math.min(16, Math.max(5, curRaw.split('\n').length + 1));
          editorWrap.hidden = false;
          toggleBtn.textContent = '收起源码';
          area.focus({preventScroll: true});
        } else {
          editorWrap.hidden = true;
          toggleBtn.textContent = '源码';
        }
      };
      toggleBtn.onclick = openFigSource;
      gallery.addEventListener('click', openFigSource);

      card.append(head, gallery);
      if (block.caption) card.append(capRow);
      card.append(editorWrap);
      return card;
    }

    if (block.kind === 'table') {
      const card = el('div', 'rich-block rich-card rich-table-card');
      card.dataset.blockId = block.id;
      const head = el('div', 'rich-card-head');
      const headLeft = el('div', 'rich-card-head-left');
      const tabNum = block.label && Object.hasOwn(numbers.labels || {}, block.label)
        ? `表 ${numbers.labels[block.label]}` : `表格 · ${block.env}`;
      const revBadge = el('span', 'rich-card-rev-badge', '已修订');
      revBadge.hidden = !(block.dirty || block.caption?.dirty);
      headLeft.append(el('span', 'rich-card-badge', tabNum), revBadge);
      head.append(headLeft);

      const headActions = el('div', 'rich-card-actions');
      const askBtn = el('button', 'rich-card-btn', '提问 / 批注');
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, card);
      const toggleBtn = el('button', 'rich-card-btn', '编辑表格源码');
      toggleBtn.type = 'button';
      headActions.append(askBtn, toggleBtn);
      head.append(headActions);

      const syncTabDirty = () => {
        const dirty = !!(block.dirty || block.caption?.dirty);
        card.classList.toggle('is-dirty', dirty);
        revBadge.hidden = !dirty;
        notifyDirty();
      };

      card.append(head);
      if (block.caption) {
        const capRow = el('div', 'rich-caption-row');
        capRow.append(el('span', 'rich-caption-prefix', tabNum + '：'));
        const capEdit = el('div', 'rich-caption-edit');
        capEdit.contentEditable = 'true';
        capEdit.spellcheck = false;
        bindTrackedEditable(capEdit, {
          baselineRaw: block.caption.inner,
          currentRaw: block.caption.editedInner ?? block.caption.inner,
          singleLine: true,
          block: null,
          onSync: (units, isDirty) => {
            block.caption.editedInner = isDirty ? serializeUnitsToLatex(units).trim() : null;
            block.caption.dirty = isDirty;
            syncTabDirty();
          },
        });
        capRow.append(capEdit);
        card.append(capRow);
      }

      const previewData = block.previewRows;
      const previewRows = Array.isArray(previewData) ? previewData : previewData?.rows;
      const hasHeader = Array.isArray(previewData) ? previewRows.length > 2 : !!previewData?.hasHeader;
      if (previewRows?.length) {
        const tableWrap = el('div', 'rich-table-scroll');
        const tbl = el('table', 'rich-table');
        const tbody = document.createElement('tbody');
        previewRows.forEach((rowCells, rIdx) => {
          const tr = document.createElement('tr');
          for (const cellTex of rowCells) {
            const cellEl = document.createElement(rIdx === 0 && hasHeader ? 'th' : 'td');
            const cleanCell = cellTex.replace(/^\\multicolumn\{\d+\}\{[^}]*\}\{([\s\S]*)\}$/, '$1');
            renderTokensInto(cellEl, cleanCell, () => {}, true);
            for (const c of cellEl.querySelectorAll('.rich-chip')) c.style.pointerEvents = 'none';
            tr.append(cellEl);
          }
          tbody.append(tr);
        });
        tbl.append(tbody);
        tableWrap.append(tbl);
        card.append(tableWrap);
      }

      const editorWrap = el('div', 'rich-card-editor');
      editorWrap.hidden = true;
      const area = el('textarea', 'rich-code-area');
      area.spellcheck = false;
      area.addEventListener('input', () => {
        block.editedRaw = area.value;
        block.dirty = area.value !== block.raw;
        syncTabDirty();
      });
      editorWrap.append(area);
      toggleBtn.onclick = () => {
        if (editorWrap.hidden) {
          let curRaw = block.editedRaw ?? block.raw;
          if (!block.dirty && block.caption?.dirty && block.caption.editedInner !== null) {
            const relStart = block.caption.innerStart - block.start;
            const relEnd = block.caption.innerEnd - block.start;
            curRaw = block.raw.slice(0, relStart) + block.caption.editedInner + block.raw.slice(relEnd);
          }
          area.value = curRaw;
          area.rows = Math.min(20, Math.max(6, curRaw.split('\n').length + 1));
          editorWrap.hidden = false;
          toggleBtn.textContent = '收起源码';
          area.focus({preventScroll: true});
        } else {
          editorWrap.hidden = true;
          toggleBtn.textContent = '编辑表格源码';
        }
      };
      card.append(editorWrap);
      return card;
    }

    if (block.kind === 'list') {
      const wrap = el('div', 'rich-block rich-list-wrap' + (block.env === 'highlights' ? ' is-highlights' : ''));
      wrap.dataset.blockId = block.id;
      if (block.env === 'highlights') {
        const banner = el('div', 'rich-highlights-head');
        banner.append(el('span', 'rich-abstract-tag', '研究亮点 · Highlights'));
        wrap.append(banner);
      }
      const listEl = document.createElement(block.env === 'enumerate' ? 'ol' : 'ul');
      listEl.className = 'rich-list';
      const labelPattern = block.labelPattern;
      if (labelPattern) listEl.classList.add('rich-list-custom');
      let number = 0;
      for (const item of block.items || []) {
        const li = document.createElement('li');
        if (item.label) {
          li.append(el('strong', 'rich-list-label', item.label + ' '));
        } else if (labelPattern) {
          li.append(el('span', 'rich-list-label', labelPattern.replace(/\\arabic\*/g, String(++number))));
        }
        const ed = el('span', 'rich-list-item-edit');
        ed.contentEditable = 'true';
        ed.spellcheck = false;
        bindTrackedEditable(ed, {
          baselineRaw: item.raw,
          currentRaw: item.editedRaw ?? item.raw,
          singleLine: true,
          block: null,
          onSync: (units, isDirty) => {
            item.editedRaw = isDirty ? serializeUnitsToLatex(units).trim() : null;
            item.dirty = isDirty;
            wrap.classList.toggle('is-dirty', block.items.some(it => it.dirty));
            notifyDirty();
          },
        });
        li.append(ed);
        listEl.append(li);
      }
      wrap.append(listEl);
      return wrap;
    }

    if (block.kind === 'bibliography') {
      const section = el('section', 'rich-block rich-bib-section');
      section.dataset.blockId = block.id;
      const bibTitle = resolveBibHeading(source);

      const head = el('div', 'rich-bib-head');
      const heading = el('div', 'rich-heading rich-h1 rich-bib-heading');
      heading.dataset.headingTitle = bibTitle.replace(/\s+/gu, '').trim();
      heading.append(el('span', 'rich-bib-title', bibTitle));
      const actions = el('div', 'rich-bib-actions');
      const countTag = el('span', 'rich-bib-count', `${(block.items || []).length} 条`);
      const revBadge = el('span', 'rich-card-rev-badge', '已修订');
      revBadge.hidden = !(block.dirty || block.items?.some(it => it.dirty));
      const askBtn = el('button', 'rich-card-btn', '提问 / 批注');
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, section);
      const toggleBtn = el('button', 'rich-card-btn', '源码');
      toggleBtn.type = 'button';
      actions.append(countTag, revBadge, askBtn, toggleBtn);
      head.append(heading, actions);
      section.append(head);

      const syncBibDirty = () => {
        const dirty = !!(block.dirty || block.items?.some(it => it.dirty));
        section.classList.toggle('is-dirty', dirty);
        revBadge.hidden = !dirty;
        notifyDirty();
      };

      const listEl = el('ol', 'rich-bib-list');
      (block.items || []).forEach((item, idx) => {
        const li = el('li', 'rich-bib-item');
        li.dataset.bibKey = item.key || '';
        li.dataset.bibIdx = String(idx);
        const badge = el('span', 'rich-bib-num', formatBibItemBadge(item, idx, numbers.citations));
        badge.title = item.key ? `引用键：\\cite{${item.key}}` : '';
        const ed = el('div', 'rich-bib-text');
        ed.contentEditable = 'true';
        ed.spellcheck = false;
        bindTrackedEditable(ed, {
          baselineRaw: item.raw,
          currentRaw: item.editedRaw ?? item.raw,
          singleLine: true,
          block: null,
          onSync: (units, isDirty) => {
            item.editedRaw = isDirty ? serializeUnitsToLatex(units).trim() : null;
            item.dirty = isDirty;
            syncBibDirty();
          },
        });
        li.append(badge, ed);
        listEl.append(li);
      });
      if (!block.items?.length) {
        section.append(el('div', 'rich-bib-empty', '当前参考文献环境暂无条目，可点击右上角“源码”进行编辑。'));
      } else {
        section.append(listEl);
      }

      const editorWrap = el('div', 'rich-card-editor rich-bib-editor');
      editorWrap.hidden = true;
      const area = el('textarea', 'rich-code-area');
      area.spellcheck = false;
      area.addEventListener('input', () => {
        block.editedRaw = area.value;
        block.dirty = area.value !== block.raw;
        syncBibDirty();
      });
      editorWrap.append(area);

      toggleBtn.onclick = () => {
        if (editorWrap.hidden) {
          let curRaw = block.editedRaw ?? block.raw;
          if (!block.dirty && block.items?.some(it => it.dirty && it.editedRaw !== null)) {
            let patched = '';
            let cursor = block.start;
            for (const it of block.items) {
              if (it.dirty && it.editedRaw !== null && it.editedRaw !== it.raw) {
                patched += source.slice(cursor, it.start) + it.editedRaw;
                cursor = it.end;
              }
            }
            patched += source.slice(cursor, block.end);
            curRaw = patched;
          }
          area.value = curRaw;
          area.rows = Math.min(20, Math.max(6, curRaw.split('\n').length + 1));
          editorWrap.hidden = false;
          toggleBtn.textContent = '收起源码';
          area.focus({preventScroll: true});
        } else {
          editorWrap.hidden = true;
          toggleBtn.textContent = '源码';
        }
      };
      section.append(editorWrap);
      return section;
    }

    if (block.kind === 'bib-ref') {
      const section = el('section', 'rich-block rich-bib-section rich-bib-external');
      section.dataset.blockId = block.id;
      const bibTitle = resolveBibHeading(source);
      const bblItems = Array.isArray(numbers.bibliography) ? numbers.bibliography : [];

      const head = el('div', 'rich-bib-head');
      const heading = el('div', 'rich-heading rich-h1 rich-bib-heading');
      heading.dataset.headingTitle = bibTitle.replace(/\s+/gu, '').trim();
      heading.append(el('span', 'rich-bib-title', bibTitle));
      const actions = el('div', 'rich-bib-actions');
      if (block.target) actions.append(el('code', 'rich-input-path', block.target + '.bib'));
      if (bblItems.length) actions.append(el('span', 'rich-bib-count', `${bblItems.length} 条`));
      if (onReveal) {
        const openBtn = el('button', 'rich-card-btn', '在源码查看');
        openBtn.type = 'button';
        openBtn.onclick = () => onReveal(source.slice(0, block.start).split('\n').length);
        actions.append(openBtn);
      }
      head.append(heading, actions);
      section.append(head);

      if (bblItems.length) {
        const listEl = el('ol', 'rich-bib-list is-readonly');
        bblItems.forEach((entry, idx) => {
          const li = el('li', 'rich-bib-item');
          li.dataset.bibKey = entry.key || '';
          const badge = el('span', 'rich-bib-num', formatBibItemBadge(entry, idx, numbers.citations));
          badge.title = entry.key ? `引用键：\\cite{${entry.key}}` : '';
          const textEl = el('div', 'rich-bib-text is-readonly');
          renderTokensInto(textEl, cleanBblDisplayLatex(entry.raw || ''), () => {}, true);
          for (const c of textEl.querySelectorAll('.rich-chip')) c.style.pointerEvents = 'none';
          li.append(badge, textEl);
          listEl.append(li);
        });
        section.append(listEl);
      } else {
        const hint = el('div', 'rich-bib-empty');
        hint.append(
          document.createTextNode('参考文献由外部书目库 '),
          el('code', 'rich-input-path', block.target || 'biblatex'),
          document.createTextNode(' 生成；刷新编译 PDF 后可在此展示已编译的参考文献条目。')
        );
        section.append(hint);
      }
      return section;
    }

    if (block.kind === 'input') {
      const strip = el('div', 'rich-block rich-input-strip');
      strip.dataset.blockId = block.id;
      strip.append(
        el('span', 'rich-card-badge', '外部子文件'),
        el('code', 'rich-input-path', block.target)
      );
      if (onReveal) {
        const openBtn = el('button', 'rich-card-btn', '在源码查看');
        openBtn.type = 'button';
        openBtn.onclick = () => onReveal(source.slice(0, block.start).split('\n').length);
        strip.append(openBtn);
      }
      return strip;
    }

    if (block.kind === 'comment') {
      const wrap = el('div', 'rich-block rich-comment');
      wrap.dataset.blockId = block.id;
      const preview = el('div', 'rich-comment-text', block.raw);
      const area = el('textarea', 'rich-code-area');
      area.hidden = true;
      area.value = block.raw;
      area.spellcheck = false;
      area.rows = Math.max(2, block.raw.split('\n').length);
      area.addEventListener('input', () => {
        block.editedRaw = area.value;
        block.dirty = area.value !== block.raw;
        preview.textContent = area.value;
        wrap.classList.toggle('is-dirty', block.dirty);
        notifyDirty();
      });
      preview.onclick = () => { preview.hidden = true; area.hidden = false; area.focus({preventScroll: true}); };
      area.onblur = () => { area.hidden = true; preview.hidden = false; };
      wrap.append(preview, area);
      return wrap;
    }

    // Raw / structural command
    if (block.subtle) {
      const chip = el('div', 'rich-block rich-subtle-cmd');
      chip.dataset.blockId = block.id;
      if (/^\\(?:maketitle|small|normalsize|footnotesize|scriptsize|tiny|large|Large|LARGE|huge|Huge|setlength|setcounter|smallskip|medskip|bigskip|vspace|hspace|noindent|centering|raggedbottom|raggedright|raggedleft|sloppy|fussy|singlespacing|onehalfspacing|doublespacing|begingroup|endgroup|bibliographystyle|captionsetup|journal|abstracttitle|keywordtitle)\b/.test(block.raw.trim())) {
        chip.hidden = true;
      }
      chip.append(el('span', '', block.raw.trim()));
      return chip;
    }
    const card = el('details', 'rich-block rich-raw-card');
    card.dataset.blockId = block.id;
    const sum = el('summary', 'rich-raw-summary');
    const revBadge = el('span', 'rich-card-rev-badge', '已修订');
    revBadge.hidden = !block.dirty;
    sum.append(el('span', '', `LaTeX 源码块${block.env ? ' · ' + block.env : ''}`), revBadge);
    const area = el('textarea', 'rich-code-area');
    area.value = block.editedRaw ?? block.raw;
    area.spellcheck = false;
    area.rows = Math.min(14, Math.max(3, area.value.split('\n').length));
    area.addEventListener('input', () => {
      block.editedRaw = area.value;
      block.dirty = area.value !== block.raw;
      card.classList.toggle('is-dirty', block.dirty);
      revBadge.hidden = !block.dirty;
      notifyDirty();
    });
    card.append(sum, area);
    return card;
  }

  // =========================================================================
  // Keyboard Shortcuts & Context Menu inside Rich Editor
  // =========================================================================

  function collectSelectedSheetSlices() {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!sheet.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== sheet) return null;
    const slices = [];
    for (const b of blocks) {
      if (b.deleted) continue;
      const node = blockEls.get(b.id);
      if (!node || node.hidden || !range.intersectsNode(node)) continue;
      if (b.kind === 'math') {
        const tex = b.editedRaw ?? b.raw;
        if (tex) slices.push({kind: 'display-math', tex, text: tex});
        continue;
      }
      const eds = [...node.querySelectorAll('[contenteditable="true"]')].filter(el => el._track);
      if (eds.length) {
        const parts = [];
        for (const ed of eds) {
          const lSel = getLogicalSelection(ed);
          if (!lSel || lSel.collapsed) continue;
          const unitSlice = ed._track.current.slice(lSel.start, lSel.end);
          parts.push({ed, track: ed._track, sel: lSel, units: unitSlice, text: unitsToPlainText(unitSlice)});
        }
        if (parts.length) {
          slices.push({kind: 'editable', block: b, parts, text: parts.map(p => p.text).join(' ')});
        }
      }
    }
    return slices.length ? slices : null;
  }

  function deleteCrossBlockSelection(slices) {
    if (!slices?.length) return false;
    let focusTarget = null;
    let focusAt = 0;
    for (const item of slices) {
      if (item.kind !== 'editable') continue;
      for (const p of item.parts) {
        const nextUnits = [
          ...p.track.current.slice(0, p.sel.start),
          ...p.track.current.slice(p.sel.end),
        ];
        applyTrackedUnits(p.track, nextUnits, p.sel.start, p.sel.start, {
          undoKind: 'del',
          prevSelStart: p.sel.start,
          prevSelEnd: p.sel.end,
          restoreSelection: false,
        });
        if (!focusTarget) { focusTarget = p.ed; focusAt = p.sel.start; }
      }
    }
    if (focusTarget) setLogicalSelection(focusTarget, focusAt, focusAt, false);
    return !!focusTarget;
  }

  sheet.addEventListener('copy', e => {
    if (e.defaultPrevented || e.target?.matches?.('textarea, input')) return;
    const slices = collectSelectedSheetSlices();
    if (slices) {
      const text = slices.map(s => s.text).filter(Boolean).join('\n\n');
      if (slices.length === 1 && slices[0].kind === 'display-math') {
        writeClipboardEvent(e, text, {kind: 'display-math', tex: slices[0].tex});
      } else if (slices.length === 1 && slices[0].kind === 'editable' && slices[0].parts.length === 1) {
        const units = slices[0].parts[0].units;
        writeClipboardEvent(e, text, {kind: 'units', units: cloneUnits(units)});
      } else {
        writeClipboardEvent(e, text, {kind: 'blocks', blocks: slices.map(s => ({kind: s.kind, text: s.text, tex: s.tex}))});
      }
      return;
    }
    const cardEl = e.target?.closest?.('.rich-math-card') || (selectedBlockId ? blockEls.get(selectedBlockId) : null);
    if (cardEl?.classList.contains('rich-math-card')) {
      const blk = blocks.find(b => b.id === cardEl.dataset.blockId);
      if (blk) {
        const rawTex = blk.editedRaw ?? blk.raw;
        writeClipboardEvent(e, rawTex, {kind: 'display-math', tex: rawTex});
        say?.('已复制公式，可直接 Ctrl+V 粘贴。');
      }
    }
  });

  sheet.addEventListener('cut', e => {
    if (e.defaultPrevented || e.target?.matches?.('textarea, input')) return;
    const slices = collectSelectedSheetSlices();
    if (!slices) return;
    const text = slices.map(s => s.text).filter(Boolean).join('\n\n');
    writeClipboardEvent(e, text, {kind: 'blocks', blocks: slices.map(s => ({kind: s.kind, text: s.text, tex: s.tex}))});
    deleteCrossBlockSelection(slices);
  });

  sheet.addEventListener('paste', e => {
    if (e.defaultPrevented || e.target?.matches?.('textarea, input')) return;
    const rawPlain = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    const payload = readClipboardRichPayload(e.clipboardData, rawPlain);
    if (payload?.kind === 'display-math' && payload.tex) {
      e.preventDefault();
      insertDisplayMathBlock(payload.tex, false);
      return;
    }
    if (!payload && DISPLAY_MATH_PASTE_RE.test(rawPlain.trim())) {
      e.preventDefault();
      insertDisplayMathBlock(rawPlain.trim(), false);
    }
  });

  container.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      e.stopImmediatePropagation();
      void onSave?.();
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.isComposing && !e.target?.matches?.('textarea, input')) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) {
        const slices = collectSelectedSheetSlices();
        if (slices?.some(s => s.kind === 'editable')) {
          e.preventDefault();
          deleteCrossBlockSelection(slices);
        }
      }
    }
  });

  container.addEventListener('contextmenu', e => {
    if (onContextMenu) {
      onContextMenu(e);
      return;
    }
    if (e.shiftKey) return;
    const captured = captureSelection();
    if (!captured) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onAsk?.(captured, {left: e.clientX, top: e.clientY, selectionTop: captured.box.top, selectionBottom: captured.box.bottom});
  });

  function pointAtOffset(offset) {
    const clamped = Math.max(0, Math.min(source.length, offset | 0));
    const nl = clamped > 0 ? source.lastIndexOf('\n', clamped - 1) : -1;
    return {line: lineOfOffset(clamped), column: clamped - nl};
  }

  function findNearestBlockCard(clientY) {
    let best = null;
    let bestDist = Infinity;
    for (const child of sheet.children) {
      if (child.hidden || !child.dataset?.blockId) continue;
      const r = child.getBoundingClientRect();
      if (!r.height && !r.width) continue;
      const dist = clientY < r.top ? (r.top - clientY) : clientY > r.bottom ? (clientY - r.bottom) : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = child;
        if (dist === 0) break;
      }
    }
    return best;
  }

  function resolveSourceOffsetInEditable(ed, baseStart, rawSlice, isDirtyBlock, e) {
    const units = ed?._track?.current;
    if (!units?.length || !document.caretRangeFromPoint) return null;
    const ptRange = document.caretRangeFromPoint(e.clientX, e.clientY);
    const off = ptRange ? getLogicalOffset(ed, ptRange.startContainer, ptRange.startOffset) : null;
    if (off === null) return null;
    const frac = Math.max(0, Math.min(1, off / Math.max(1, units.length)));
    if (!isDirtyBlock && rawSlice) {
      const approxIdx = Math.round(frac * rawSlice.length);
      const before = serializeUnitsToLatex(units.slice(Math.max(0, off - 6), off)).replace(/\s+/g, '');
      const after = serializeUnitsToLatex(units.slice(off, Math.min(units.length, off + 6))).replace(/\s+/g, '');
      const needle = before + after;
      if (needle.length >= 4) {
        let flat = '';
        const map = [];
        for (let i = 0; i < rawSlice.length; i++) {
          if (!/\s/.test(rawSlice[i])) {
            flat += rawSlice[i];
            map.push(i);
          }
        }
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let hit = flat.indexOf(needle); hit >= 0; hit = flat.indexOf(needle, hit + 1)) {
          const anchorFlat = Math.min(Math.max(0, flat.length - 1), hit + before.length);
          const rawIdx = map[anchorFlat] ?? map[hit] ?? 0;
          const dist = Math.abs(rawIdx - approxIdx);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = rawIdx;
          }
        }
        if (bestIdx >= 0) return {offset: baseStart + bestIdx, frac};
      }
    }
    return {offset: null, frac};
  }

  function resolveSourcePointAtEvent(e, {allowMetaBlocks = false} = {}) {
    const target = e.target?.closest ? e.target : null;
    const ignoreSelector = allowMetaBlocks
      ? 'button, .rich-toolbar, .rich-chip-popover, .rich-card-actions, .rich-para-del-bar'
      : 'button, textarea, input, summary, .rich-chip-popover, .rich-card-actions, .rich-para-del-bar';
    if (target?.closest(ignoreSelector)) return null;
    const card = target?.closest('[data-block-id]') || (allowMetaBlocks ? findNearestBlockCard(e.clientY) : null);
    if (!card) return null;
    const block = blocks.find(b => b.id === card.dataset.blockId);
    if (!block) return null;
    if (!allowMetaBlocks && (block.kind === 'preamble' || block.kind === 'comment')) return null;

    let startLine = lineOfOffset(block.start);
    let endLine = lineOfOffset(Math.max(block.start, block.end));
    let exactLine = startLine;
    let column = 1;

    if (block.inserted) {
      const pt = pointAtOffset(Math.max(0, block.start - 1));
      exactLine = startLine = endLine = pt.line;
      column = pt.column;
    } else if (block.caption && target?.closest('.rich-caption-row')) {
      const capEd = target.closest('[contenteditable="true"]');
      const resolved = resolveSourceOffsetInEditable(
        capEd, block.caption.innerStart, block.caption.inner, Boolean(block.caption.dirty), e
      );
      if (resolved?.offset !== null && resolved?.offset !== undefined) {
        const pt = pointAtOffset(resolved.offset);
        exactLine = pt.line;
        column = pt.column;
      } else {
        const cStart = lineOfOffset(block.caption.innerStart);
        const cEnd = lineOfOffset(Math.max(block.caption.innerStart, block.caption.innerEnd));
        exactLine = resolved ? Math.round(cStart + resolved.frac * Math.max(0, cEnd - cStart)) : cStart;
      }
    } else if (allowMetaBlocks && target?.closest('textarea.rich-code-area')) {
      const ta = target.closest('textarea.rich-code-area');
      if (!block.dirty && typeof ta.selectionStart === 'number') {
        const pt = pointAtOffset(block.start + Math.min(ta.selectionStart, Math.max(0, block.end - block.start)));
        exactLine = pt.line;
        column = pt.column;
      }
    } else if (block.kind === 'list' || block.kind === 'bibliography') {
      const li = target?.closest('li');
      const liIdx = li ? [...card.querySelectorAll('li')].indexOf(li) : -1;
      const item = liIdx >= 0 ? block.items?.[liIdx] : null;
      const ed = target?.closest('[contenteditable="true"]');
      if (item) {
        const iStart = lineOfOffset(item.start);
        const iEnd = lineOfOffset(Math.max(item.start, item.end));
        const resolved = resolveSourceOffsetInEditable(ed, item.start, item.raw, Boolean(item.dirty), e);
        if (resolved?.offset !== null && resolved?.offset !== undefined) {
          const pt = pointAtOffset(resolved.offset);
          exactLine = pt.line;
          column = pt.column;
        } else {
          exactLine = resolved ? Math.round(iStart + resolved.frac * Math.max(0, iEnd - iStart)) : iStart;
        }
      }
    } else {
      const ed = target?.closest('[contenteditable="true"]');
      const resolved = resolveSourceOffsetInEditable(ed, block.start, block.raw, Boolean(block.dirty), e);
      if (resolved?.offset !== null && resolved?.offset !== undefined) {
        const pt = pointAtOffset(resolved.offset);
        exactLine = pt.line;
        column = pt.column;
      } else if (endLine > startLine) {
        let frac = resolved?.frac;
        if (frac === undefined || frac === null) {
          const rect = card.getBoundingClientRect();
          frac = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
        }
        exactLine = Math.round(startLine + frac * (endLine - startLine));
      }
    }

    return {
      blockId: block.id,
      line: exactLine,
      column,
      startLine,
      endLine,
      richScrollTop: container.scrollTop,
    };
  }

  // Left-button double-click on Rich-Text content -> center nearby content in Left Compare PDF & re-calibrate sync!
  sheet.addEventListener('dblclick', e => {
    if (!onDoubleClickLocate) return;
    const info = resolveSourcePointAtEvent(e, {allowMetaBlocks: false});
    if (!info) return;

    // Collapse accidental double-click word highlight cleanly (no need to select text!)
    const sel = window.getSelection();
    if (sel?.rangeCount && !sel.isCollapsed) {
      try { sel.collapseToStart(); } catch {}
    }

    onDoubleClickLocate(info);
  });

  function revealAtEvent(e) {
    const info = resolveSourcePointAtEvent(e, {allowMetaBlocks: true});
    if (!info) return false;
    const sel = window.getSelection();
    if (sel?.rangeCount && !sel.isCollapsed) {
      try { sel.collapseToStart(); } catch {}
    }
    onReveal?.(info.line, info.column);
    return true;
  }

  // =========================================================================
  // Public API
  // =========================================================================

  function captureScrollAnchor() {
    if (container.hidden || container.clientHeight <= 0 || !blocks.length) return lastScrollAnchor;
    const scrollTop = container.scrollTop;
    lastVisibleScrollTop = scrollTop;
    const viewTop = scrollTop + 68;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const node = blockEls.get(b.id);
      if (!node || node.hidden) continue;
      const top = node.offsetTop;
      const h = Math.max(1, node.offsetHeight);
      if (top + h >= viewTop) {
        lastScrollAnchor = {
          path: sourcePath,
          scrollTop,
          source,
          blockKind: b.kind,
          blockRawKey: (b.raw || '').replace(/\s+/g, '').slice(0, 64),
          blockLine: lineOfOffset(b.start),
          relOffset: viewTop - top,
        };
        return lastScrollAnchor;
      }
    }
    lastScrollAnchor = {
      path: sourcePath,
      scrollTop,
      source,
      blockKind: '',
      blockRawKey: '',
      blockLine: 1,
      relOffset: 0,
    };
    return lastScrollAnchor;
  }

  function resolveRestoredScrollTop(anchor) {
    if (!anchor) return 0;
    if (anchor.scrollTop < 12) return 0;
    if (anchor.source === source) return anchor.scrollTop;
    let bestNode = null;
    let bestScore = Infinity;
    if (anchor.blockRawKey) {
      for (const b of blocks) {
        const node = blockEls.get(b.id);
        if (!node || node.hidden) continue;
        const key = (b.raw || '').replace(/\s+/g, '').slice(0, 64);
        if (b.kind === anchor.blockKind && key === anchor.blockRawKey) {
          const dist = Math.abs(lineOfOffset(b.start) - anchor.blockLine);
          if (dist < bestScore) { bestScore = dist; bestNode = node; }
        }
      }
    }
    if (!bestNode) {
      const targetLine = anchor.blockLine || 1;
      for (const b of blocks) {
        const node = blockEls.get(b.id);
        if (!node || node.hidden) continue;
        const sLine = lineOfOffset(b.start), eLine = lineOfOffset(b.end);
        if (targetLine >= sLine && targetLine <= eLine) { bestNode = node; break; }
        const dist = targetLine < sLine ? (sLine - targetLine) : (targetLine - eLine);
        if (dist < bestScore) { bestScore = dist; bestNode = node; }
      }
    }
    if (bestNode) {
      const maxOffset = Math.max(0, bestNode.offsetHeight - 12);
      return Math.max(0, Math.round(bestNode.offsetTop + Math.max(0, Math.min(maxOffset, anchor.relOffset)) - 68));
    }
    return anchor.scrollTop;
  }

  function restoreScroll() {
    const anchor = pendingScrollRestore;
    if (!anchor || container.hidden || container.clientHeight <= 0) return false;
    pendingScrollRestore = null;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const target = Math.max(0, Math.min(maxTop, resolveRestoredScrollTop(anchor)));
    container.scrollTop = target;
    lastVisibleScrollTop = container.scrollTop;
    captureScrollAnchor();
    return true;
  }

  function load(nextSource, path, version, force = false) {
    const normalized = String(nextSource || '').replace(/\r\n?/g, '\n');
    const nums = getNumbers?.() || {};
    const nextNumSig = `${Object.keys(nums.labels || {}).length}:${Object.keys(nums.citations || {}).length}:${(nums.bibliography || []).length}`;
    if (!force && version === sourceVersion && path === sourcePath && nextNumSig === loadedNumSig && blocks.length) return;
    loadedNumSig = nextNumSig;
    const samePath = !sourcePath || path === sourcePath;
    const savedAnchor = samePath
      ? (captureScrollAnchor() || (lastVisibleScrollTop ? {path: sourcePath, scrollTop: lastVisibleScrollTop, source} : null))
      : null;
    if (!samePath) {
      lastScrollAnchor = null;
      pendingScrollRestore = null;
      lastVisibleScrollTop = 0;
    }
    closeChipPopover();
    pdfRenderQueue = [];
    pdfObserver?.disconnect();
    pdfObserver = null;
    undoStack = [];
    redoStack = [];

    source = normalized;
    sourcePath = path || '';
    sourceVersion = version || '';
    blocks = parseLatexBlocks(source);
    blockEls.clear();
    lastFocusedEditable = null;

    const frag = document.createDocumentFragment();
    for (const b of blocks) {
      const node = renderBlock(b);
      blockEls.set(b.id, node);
      frag.append(node);
    }
    sheet.replaceChildren(frag);
    invalidateHeadingCache();
    if (savedAnchor) {
      pendingScrollRestore = savedAnchor;
      restoreScroll();
    }
    notifyDirty();
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => invalidateLayoutCache()).observe(sheet);
  }

  function assemble() {
    return assembleLatexSource(source, blocks);
  }

  function scrollToHeading(group) {
    const target = matchHeadingEl(group);
    if (!target) return false;
    target.scrollIntoView({behavior: 'smooth', block: 'start'});
    target.classList.remove('is-jump-flash');
    void target.offsetWidth;
    target.classList.add('is-jump-flash');
    setTimeout(() => target.classList.remove('is-jump-flash'), 1200);
    return true;
  }

  function captureChipSelection() {
    if (!activeChip || chipPopover.hidden) return null;
    const {chipNode, editableEl} = activeChip;
    const card = editableEl?.closest?.('[data-block-id]');
    const block = card && blocks.find(b => b.id === card.dataset.blockId);
    if (!block) return null;
    const tex = chipNode.dataset.tex || '';
    const box = chipNode.getBoundingClientRect();
    if (block.dirty || block.inserted || block.deleted) return {dirty: true, selectionText: tex, box};
    const sameChips = [...editableEl.querySelectorAll('.rich-chip')]
      .filter(c => !c.closest('.rich-rev-del') && c.dataset.tex === tex);
    const nth = Math.max(0, sameChips.indexOf(chipNode));
    const slice = source.slice(block.start, block.end);
    let pos = -1, from = 0;
    for (let k = 0; k <= nth; k++) {
      pos = slice.indexOf(tex, from);
      if (pos < 0) break;
      from = pos + tex.length;
    }
    const start = pos >= 0 ? block.start + pos : block.start;
    const end = pos >= 0 ? start + tex.length : block.end;
    return {
      dirty: false,
      start,
      end,
      source,
      path: sourcePath,
      version: sourceVersion,
      selectionText: chipNode.textContent?.trim() || tex,
      box,
    };
  }

  // Capture user selection inside #rich-editor (text, opened source textarea, or clicked chip popover) with EXACT `.tex` offsets!
  function captureSelection(opts = {}) {
    if (activeChip && !chipPopover.hidden) {
      const chipCap = captureChipSelection();
      if (chipCap) {
        if (!opts?.keepPopover) closeChipPopover();
        return chipCap;
      }
    }

    const activeEl = document.activeElement;
    if (activeEl?.matches?.('textarea.rich-code-area') && container.contains(activeEl)) {
      const card = activeEl.closest('[data-block-id]');
      const block = card && blocks.find(b => b.id === card.dataset.blockId);
      if (block) {
        const box = activeEl.getBoundingClientRect();
        if (block.dirty || block.inserted || block.deleted) {
          return {dirty: true, selectionText: activeEl.value.slice(0, 60), box};
        }
        const s0 = activeEl.selectionStart ?? 0, s1 = activeEl.selectionEnd ?? 0;
        const hasRange = s1 > s0 && activeEl.value === source.slice(block.start, block.end);
        const start = hasRange ? block.start + s0 : block.start;
        const end = hasRange ? block.start + s1 : block.end;
        return {
          dirty: false,
          start,
          end,
          source,
          path: sourcePath,
          version: sourceVersion,
          selectionText: source.slice(start, end).trim().slice(0, 140),
          box,
        };
      }
    }

    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
    const selectedText = sel.toString().trim();
    if (!selectedText) return null;

    const startNode = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
    const endNode = range.endContainer.nodeType === Node.TEXT_NODE ? range.endContainer.parentElement : range.endContainer;
    const startCard = startNode?.closest?.('[data-block-id]');
    const endCard = endNode?.closest?.('[data-block-id]');
    if (!startCard || !endCard) return null;

    const b1 = blocks.find(b => b.id === startCard.dataset.blockId);
    const b2 = blocks.find(b => b.id === endCard.dataset.blockId);
    if (!b1 || !b2) return null;

    const box = range.getBoundingClientRect();
    const isBlockDirty = b => !!(b.dirty || b.inserted || b.deleted || b.items?.some(it => it.dirty));
    if (isBlockDirty(b1) || isBlockDirty(b2)) {
      return {dirty: true, selectionText: selectedText, box};
    }

    let start = Math.min(b1.start, b2.start);
    let end = Math.max(b1.end, b2.end);

    if (b1 === b2 && b1.start < b1.end) {
      let scopeStart = b1.start;
      let scopeEnd = b1.end;
      if (b1.kind === 'bibliography' || b1.kind === 'list') {
        const li1 = startNode?.closest?.('li');
        const li2 = endNode?.closest?.('li');
        if (li1 && li1 === li2) {
          const liIdx = [...startCard.querySelectorAll('li')].indexOf(li1);
          const item = liIdx >= 0 ? b1.items?.[liIdx] : null;
          if (item && item.start < item.end) {
            scopeStart = item.start;
            scopeEnd = item.end;
            start = scopeStart;
            end = scopeEnd;
          }
        }
      }
      const frag = range.cloneContents();
      const tmp = el('div');
      tmp.append(frag);
      const needleTex = serializeInlineDom(tmp).trim();
      const rawSlice = source.slice(scopeStart, scopeEnd);
      const exactAt = needleTex ? rawSlice.indexOf(needleTex) : -1;
      if (exactAt >= 0) {
        start = scopeStart + exactAt;
        end = start + needleTex.length;
      } else {
        const compactNeedle = selectedText.replace(/\s+/g, '');
        if (compactNeedle.length >= 2) {
          let flat = '';
          const map = [];
          for (let i = 0; i < rawSlice.length; i++) {
            if (!/\s/.test(rawSlice[i])) { flat += rawSlice[i]; map.push(i); }
          }
          const hit = flat.indexOf(compactNeedle);
          if (hit >= 0) {
            start = scopeStart + map[hit];
            end = scopeStart + map[hit + compactNeedle.length - 1] + 1;
          }
        }
      }
    }

    return {
      dirty: false,
      start,
      end,
      source,
      path: sourcePath,
      version: sourceVersion,
      selectionText: selectedText,
      box,
    };
  }

  function getHeadingCatalog() {
    if (!cachedHeadingEls) {
      cachedHeadingEls = [...sheet.querySelectorAll('.rich-heading')];
      cachedExactHeadings = new Map();
      for (const h of cachedHeadingEls) {
        const title = h.dataset.headingTitle;
        if (title && !cachedExactHeadings.has(title)) cachedExactHeadings.set(title, h);
      }
    }
    return {headings: cachedHeadingEls, exact: cachedExactHeadings};
  }

  function matchHeadingEl(group) {
    if (!group) return null;
    if (cachedMatchByGroup.has(group)) return cachedMatchByGroup.get(group);
    const key = String(group?.title || '').replace(/\s+/gu, '').trim();
    let hit = null;
    if (key) {
      const {headings, exact} = getHeadingCatalog();
      hit = exact.get(key)
        || headings.find(h => h.dataset.headingTitle && (h.dataset.headingTitle.includes(key) || key.includes(h.dataset.headingTitle)))
        || null;
    }
    cachedMatchByGroup.set(group, hit);
    return hit;
  }

  function getGroupLayout(groups) {
    if (!groups?.length) return {items: [], anchors: []};
    if (cachedGroupData && cachedGroupData.groups === groups && cachedGroupData.epoch === cachedLayoutEpoch) {
      return cachedGroupData;
    }
    const items = [];
    const anchors = [];
    const seen = new Set();
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const h = matchHeadingEl(g);
      if (!h) continue;
      const richY = h.offsetTop;
      items.push({index: i, richY});
      if (!seen.has(h)) {
        seen.add(h);
        anchors.push({richY, group: g});
      }
    }
    anchors.sort((a, b) => a.richY - b.richY);
    cachedGroupData = {groups, epoch: cachedLayoutEpoch, items, anchors};
    return cachedGroupData;
  }

  function activeGroupIndex(groups) {
    if (!groups?.length) return -1;
    const top = container.scrollTop + 96;
    const {items} = getGroupLayout(groups);
    let best = -1;
    for (let i = 0; i < items.length; i++) {
      if (items[i].richY <= top) best = items[i].index;
    }
    return best;
  }

  function getHeadingAnchors(groups) {
    return getGroupLayout(groups).anchors;
  }

  function setSyncBound(enabled) {
    syncBound = !!enabled;
    btnSyncBind.setAttribute('aria-pressed', String(syncBound));
    syncLabel.textContent = syncBound ? '已绑定翻页' : '绑定左栏翻页';
  }

  function lineOfOffset(offset) {
    const clamped = Math.max(0, Math.min(source.length, offset | 0));
    let line = 1;
    for (let i = 0; i < clamped; i++) if (source.charCodeAt(i) === 10) line++;
    return line;
  }

  function firstDiffOffset(a, b) {
    const s1 = String(a || ''), s2 = String(b || '');
    const lim = Math.min(s1.length, s2.length);
    let i = 0;
    while (i < lim && s1.charCodeAt(i) === s2.charCodeAt(i)) i++;
    return i;
  }

  function summarizeTrack(track) {
    if (!track) return '';
    const ops = diffUnits(track.baseline, track.current);
    const del = ops.find(o => o.op === 'deleted')?.units;
    const add = ops.find(o => o.op === 'added')?.units;
    const fmtSnip = units => unitsToPlainText(units).replace(/\s+/g, ' ').trim().slice(0, 18);
    if (del && add) return `替换「${fmtSnip(del)}」→「${fmtSnip(add)}」`;
    if (del) return `删除「${fmtSnip(del)}」`;
    if (add) return `添加「${fmtSnip(add)}」`;
    return '已修订';
  }

  function getPendingRevisions() {
    const list = [];
    let index = 0;
    for (const b of blocks) {
      const hasCap = !!(b.caption?.dirty && b.caption.editedInner !== null && b.caption.editedInner !== b.caption.inner);
      const dirtyItem = (b.kind === 'list' || b.kind === 'bibliography')
        ? b.items?.find(it => it.dirty && it.editedRaw !== null && it.editedRaw !== it.raw)
        : null;
      const isModified = !!(b.deleted || b.inserted || (b.dirty && b.editedRaw !== null && b.editedRaw !== b.raw) || hasCap || dirtyItem);
      if (!isModified) continue;
      index++;
      let anchorOffset = b.start;
      let action = '修订';
      let summary = '';
      const node = blockEls.get(b.id);

      if (b.inserted) {
        action = '新增';
        anchorOffset = Math.max(0, b.start - 1);
        const body = (b.editedRaw ?? b.raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 22);
        summary = b.kind === 'math' ? '新增独立公式' : (body ? `新增段落：${body}` : '新增段落');
      } else if (b.deleted) {
        action = '删除';
        anchorOffset = b.start;
        const body = b.raw.replace(/\s+/g, ' ').trim().slice(0, 22);
        summary = body ? `删除段落：${body}` : '删除段落';
      } else if (hasCap && !(b.dirty && b.editedRaw !== null && b.editedRaw !== b.raw)) {
        const dOff = firstDiffOffset(b.caption.inner, b.caption.editedInner);
        anchorOffset = b.caption.innerStart + Math.min(dOff, Math.max(0, b.caption.inner.length - 1));
        const ed = node?.querySelector('.rich-caption-edit');
        summary = (b.kind === 'figure' ? '图注：' : '表注：') + (summarizeTrack(ed?._track) || '已修订');
      } else if (dirtyItem) {
        const dOff = firstDiffOffset(dirtyItem.raw, dirtyItem.editedRaw);
        anchorOffset = dirtyItem.start + Math.min(dOff, Math.max(0, dirtyItem.raw.length - 1));
        if (b.kind === 'bibliography') {
          const itemIdx = b.items.indexOf(dirtyItem);
          const ed = node?.querySelectorAll('.rich-bib-text')?.[itemIdx];
          const badge = formatBibItemBadge(dirtyItem, itemIdx, getNumbers?.()?.citations);
          summary = `参考文献 ${badge}：` + (summarizeTrack(ed?._track) || '已修订');
        } else {
          summary = '列表项已修订';
        }
      } else {
        const dOff = firstDiffOffset(b.raw, b.editedRaw);
        anchorOffset = b.start + Math.min(dOff, Math.max(0, b.raw.length - 1));
        const ed = node?.querySelector('.rich-prose, .rich-heading-edit, .rich-meta-edit, .rich-keywords-edit');
        if (ed?._track) summary = (b.kind === 'keywords' ? '关键词：' : '') + summarizeTrack(ed._track);
        else if (b.kind === 'bibliography') summary = '参考文献源码已修订';
        else if (b.metaType === 'affil-kv') summary = '单位信息已修订';
        else if (b.kind === 'math') summary = '独立公式已修订';
        else if (b.kind === 'figure') summary = '插图源码已修订';
        else if (b.kind === 'table') summary = '表格源码已修订';
        else if (b.kind === 'preamble') summary = '导言区已修订';
        else summary = '内容已修订';
      }

      list.push({
        index,
        blockId: b.id,
        kind: b.kind,
        action,
        summary,
        line: lineOfOffset(anchorOffset),
        startLine: lineOfOffset(b.start),
        endLine: lineOfOffset(Math.max(b.start, b.end)),
        hasPdfBox: b.kind !== 'preamble' && b.kind !== 'comment',
      });
    }
    return list;
  }

  function scrollToBlock(blockId) {
    const node = blockEls.get(blockId);
    if (!node) return false;
    const top = Math.max(0, node.offsetTop - Math.max(72, Math.round(container.clientHeight * 0.24)));
    container.scrollTop = top;
    node.classList.remove('is-jump-flash');
    void node.offsetWidth;
    node.classList.add('is-jump-flash');
    setTimeout(() => node.classList.remove('is-jump-flash'), 1400);
    return true;
  }

  function topVisibleLine() {
    const viewTop = container.scrollTop + 68;
    let fallback = null;
    for (const b of blocks) {
      if (b.inserted || b.kind === 'preamble' || b.kind === 'comment' || b.kind === 'abstract-banner' || b.subtle) continue;
      if (b.start >= b.end) continue;
      const node = blockEls.get(b.id);
      if (!node || node.hidden) continue;
      const top = node.offsetTop;
      const h = Math.max(1, node.offsetHeight);
      if (!fallback) fallback = {block: b, node, top, h};
      if (top + h >= viewTop) {
        const sLine = lineOfOffset(b.start);
        const eLine = lineOfOffset(b.end);
        const frac = Math.max(0, Math.min(1, (viewTop - top) / h));
        return Math.round(sLine + frac * Math.max(0, eLine - sLine));
      }
    }
    return fallback ? lineOfOffset(fallback.block.start) : 1;
  }

  function scrollToSourceLine(targetLine, opts = {}) {
    if (!Number.isFinite(targetLine) || targetLine < 1) return false;
    const center = opts?.center === true;
    const flash = opts?.flash === true;
    const flashNode = node => {
      if (!flash || !node) return;
      node.classList.remove('is-jump-flash');
      void node.offsetWidth;
      node.classList.add('is-jump-flash');
      setTimeout(() => node.classList.remove('is-jump-flash'), 1600);
    };
    const scrollOffset = () => center ? Math.max(72, Math.round(container.clientHeight * 0.36)) : 68;
    const clampTop = top => {
      const max = Math.max(0, container.scrollHeight - container.clientHeight);
      return Math.max(0, Math.min(max, Math.round(top)));
    };
    let best = null;
    let bestDist = Infinity;
    for (const b of blocks) {
      if (b.inserted || b.kind === 'preamble' || b.kind === 'comment' || b.subtle) continue;
      if (b.start >= b.end) continue;
      const node = blockEls.get(b.id);
      if (!node || node.hidden) continue;
      const sLine = lineOfOffset(b.start);
      const eLine = lineOfOffset(Math.max(b.start, b.end - 1));
      if (targetLine >= sLine && targetLine <= eLine) {
        const frac = eLine > sLine ? (targetLine - sLine) / (eLine - sLine) : 0;
        container.scrollTop = clampTop(node.offsetTop + frac * node.offsetHeight - scrollOffset());
        flashNode(node);
        return true;
      }
      const dist = targetLine < sLine ? (sLine - targetLine) : (targetLine - eLine);
      if (dist < bestDist) { bestDist = dist; best = {node, sLine, eLine}; }
    }
    if (!best) return false;
    container.scrollTop = clampTop(best.node.offsetTop - scrollOffset());
    flashNode(best.node);
    return true;
  }

  return {
    load,
    assemble,
    dirtyCount,
    isDirty: () => dirtyCount() > 0,
    getPendingRevisions,
    scrollToBlock,
    topVisibleLine,
    scrollToSourceLine,
    scrollToHeading,
    activeGroupIndex,
    getHeadingAnchors,
    setSyncBound,
    isSyncBound: () => syncBound,
    getLayoutEpoch: () => cachedLayoutEpoch,
    invalidateLayout: invalidateLayoutCache,
    saveScrollState: captureScrollAnchor,
    restoreScroll,
    clearPendingScroll: () => { pendingScrollRestore = null; },
    captureSelection,
    revealAtEvent,
    closePopovers: closeChipPopover,
    getSnapshot: () => ({path: sourcePath, version: sourceVersion, before: source, after: assemble()}),
  };
}
