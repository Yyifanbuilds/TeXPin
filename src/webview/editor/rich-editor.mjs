import {bindUI, tr, uiLabel} from '../i18n.mjs';
import katex from '/vendor/katex/katex.mjs';
import {
  parseLatexBlocks,
  parseRichDefinitions,
  tokenizeInlineLatex,
  retainUnits,
  formatEditedParagraph,
  assembleLatexSource,
  blockChanges,
  paragraphSlots,
  insertionPadding,
  sourceEdits,
  latexToUnits,
  diffUnits,
  unitsEqual,
  serializeUnitsToLatex,
} from './latex-blocks.mjs';
import {beforeComment} from './prose.mjs';

import {applyEdits, mapOffset, textEdits, graphemes as unitGraphemes} from './diff.mjs';
import {el, mountReview, mountRevisionIndex, resolveConflicts, reviewGroups} from './review.mjs';
import {bindParagraphSelection, extractUnitsFromDom, getLogicalOffset, getLogicalSelection, setLogicalSelection,
  wordBoundaryPrev, wordBoundaryNext, unitsToPlainText} from './positions.mjs';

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

const bibCount = n => [n + ' 条', n + (n === 1 ? ' entry' : ' entries')];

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

function typeset(tex, target, displayMode, macros) {
  target.classList.remove('rich-katex-fallback');
  let clean = String(tex || '').trim();
  if (displayMode) {
    // Drop annotations before matching delimiters, including a trailing label.
    clean = clean.split('\n').map(beforeComment).join('\n')
      .replace(/\\label\s*\{[^}]*\}/g, '')
      .replace(/\\notag\b|\\nonumber\b/g, '')
      .trim()
      .replace(/^\\begin\s*\{subequations\}([\s\S]*?)\\end\s*\{subequations\}$/, '$1').trim()
      .replace(/^\\\[([\s\S]*?)\\\]$/, '$1')
      .replace(/^\$\$([\s\S]*?)\$\$$/, '$1')
      .replace(/^\\begin\s*\{(equation\*?)\}([\s\S]*?)\\end\s*\{\1\}$/, '$2')
      .replace(/\\(begin|end)\s*\{split\}/g, '\\$1{aligned}')
      .trim();
    // Map align/gather/eqnarray to KaTeX-friendly aligned/gathered
    const envM = /^\\begin\s*\{(align(?:at)?\*?|gather\*?|multline\*?|flalign\*?|eqnarray\*?)\}([\s\S]*?)\\end\s*\{\1\}$/.exec(clean);
    if (envM) {
      const inner = envM[2].trim();
      const mapEnv = envM[1].startsWith('alignat') ? 'alignedat'
        : /^(gather|multline)/.test(envM[1]) ? 'gathered' : 'aligned';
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
      // KaTeX may mutate its macro dictionary while evaluating a formula.
      macros: {...macros},
      maxSize: 20,
      maxExpand: 1000,
    });
    return true;
  } catch {
    target.replaceChildren(el('span', '', displayMode ? ['公式暂无法预览，请点击「编辑公式」检查', 'Preview unavailable. Click Edit equation to check the source.'] : ['公式', 'Math']));
    target.classList.add('rich-katex-fallback');
    return false;
  }
}

const RICH_CLIP_MIME = 'application/x-texpin-rich';
const DISPLAY_MATH_PASTE_RE = /^(?:\$\$[\s\S]+\$\$|\\\[[\s\S]+\\\]|\\begin\s*\{(equation\*?|align\*?|gather\*?|multline\*?|flalign\*?|eqnarray\*?|subequations)\}[\s\S]+\\end\s*\{\1\})$/;
const INLINE_LATEX_HINT_RE = /(\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\(?:cite|citep|citet|ref|eqref|autoref|pageref|footnote|textbf|textit|emph|texttt|underline|SI|ce)\b)/;

export function mountRichEditor({container, pdfjs, getNumbers, onDirtyChange, onSave, onAsk, onReveal, onSyncToggle, onDoubleClickLocate, onContextMenu, say}) {
  let source = '';
  let definitions = parseRichDefinitions('');
  function renderKatexSafe(tex, target, displayMode = false) {
    return typeset(tex, target, displayMode, definitions.math);
  }
  let sourcePath = '';
  let sourceVersion = '';
  let loadedNumSig = '';
  let blocks = [];
  let blockEls = new Map();
  let lastFocusedEditable = null;
  let figureQueue = [];
  let figuresLoading = 0;
  let figureObserver = null;
  let figureRequest = 0;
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
  let checkpoint = null;
  let tracks = new WeakMap();
  let composing = false;
  const editing = () => {
    const track = document.activeElement?._track;
    return composing || !!activeChip || !!(track?.block?.inserted && !track.current.length);
  };
  container.addEventListener('compositionstart', () => { composing = true; }, true);
  container.addEventListener('compositionend', () => { composing = false; }, true);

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
    bindUI(btn, title, 'title');
    btn.onpointerdown = e => e.preventDefault(); // Keep the insertion point in the document.
    btn.onclick = onClick;
    return btn;
  };

  const btnBold = mkToolBtn('B', ['加粗 (Ctrl+B)', 'Bold (Ctrl+B)'], () => applyFormatCommand('bold'));
  btnBold.classList.add('rich-tool-bold');
  const btnItalic = mkToolBtn('I', ['斜体 (Ctrl+I)', 'Italic (Ctrl+I)'], () => applyFormatCommand('italic'));
  btnItalic.classList.add('rich-tool-italic');
  const btnInlineMath = mkToolBtn(['$ 公式', '$ Inline'], ['在光标处插入行内公式 (Ctrl+M)', 'Insert inline math (Ctrl+M)'], () => insertInlineMathAtCaret());
  const btnDisplayMath = mkToolBtn(['$$ 独立公式', '$$ Equation'], ['在当前段落后插入独立公式块', 'Insert a display equation after this paragraph'], () => insertDisplayMathBlock());
  const btnCite = mkToolBtn(['[引用]', '[Cite]'], ['在光标处插入文献引用 \\cite{}', 'Insert a citation \\cite{} at the cursor'], () => insertChipAtCaret('link', '\\cite{key}', {kind: 'cite', keys: 'key'}));
  const btnParagraph = mkToolBtn(['＋ 段落', '＋ Paragraph'], ['在下方插入自然段 (Ctrl+Enter)，按住 Shift 在上方插入', 'Insert a paragraph below (Ctrl+Enter). Hold Shift to insert above'], e => {
    const card = document.activeElement?.closest('.rich-block')
      || activeEditableContext()?.closest('.rich-block')
      || findNearestBlockCard(stickyBar.getBoundingClientRect().bottom + 20);
    insertParagraph(slotBy(card, e.shiftKey));
  });
  toolLeft.append(btnBold, btnItalic, btnInlineMath, btnDisplayMath, btnCite, btnParagraph);

  const btnSyncBind = el('button', 'rich-sync-bind-btn');
  btnSyncBind.id = 'rich-sync-pdf-btn';
  btnSyncBind.type = 'button';
  bindUI(btnSyncBind, ['绑定左栏翻页', 'Link scrolling'], 'aria-label');
  btnSyncBind.setAttribute('aria-pressed', 'false');
  bindUI(btnSyncBind, ['与左侧对照 PDF 绑定同步翻页（未打开左侧对照时将自动打开）', 'Sync scrolling with the reference PDF. Opens the left pane if needed'], 'title');
  const linkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  linkSvg.setAttribute('viewBox', '0 0 24 24');
  linkSvg.setAttribute('aria-hidden', 'true');
  for (const d of ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71']) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    linkSvg.append(p);
  }
  const syncLabel = el('span', '', ['绑定左栏翻页', 'Link scrolling']);
  btnSyncBind.append(linkSvg, syncLabel);
  btnSyncBind.onclick = () => {
    syncBound = !syncBound;
    btnSyncBind.setAttribute('aria-pressed', String(syncBound));
    bindUI(syncLabel, syncBound ? ['已绑定翻页', 'Scrolling linked'] : ['绑定左栏翻页', 'Link scrolling']);
    onSyncToggle?.(syncBound);
  };

  const statusText = el('button', 'rich-sync-badge', ['已同步', 'Synced']);
  statusText.type = 'button';
  statusText.disabled = true;
  bindUI(statusText, ['查看、定位或单独还原修订 · Ctrl+S 推送编辑', 'Review, locate or revert individual edits. Press Ctrl+S to apply'], 'title');
  const btnRevert = el('button', 'rich-revert-btn', ['撤销全部', 'Revert all']);
  btnRevert.type = 'button';
  btnRevert.hidden = true;
  btnRevert.onclick = () => {
    if (!dirtyCount()) return;
    load(checkpoint?.saved ?? source, sourcePath, checkpoint?.version ?? sourceVersion, true);
    say?.(tr('已撤销未推送的全部修订。', 'All pending changes reverted.'));
  };
  toolRight.append(btnSyncBind, statusText, btnRevert);
  const sheet = el('div', 'rich-sheet');
  sheet.tabIndex = -1;
  let slots = [];
  function restoreChange(track, change, old = change.runs.filter(r => r.op !== 'added').flatMap(r => r.units)) {
    if (!track.el.isConnected || !track.changes.includes(change) || track.composing) return;
    if (old.some(unit => unit.paragraph)) {
      const parts = [[]];
      for (const unit of old) {
        if (unit.paragraph) parts.push([]);
        else parts.at(-1).push(unit);
      }
      replaceParagraphs(track, change.start, track, change.end, parts, true);
      return;
    }
    const next = [...track.current.slice(0, change.start), ...old, ...track.current.slice(change.end)];
    applyTrackedUnits(track, next, change.start, change.start + old.length, {
      undoKind: 'restore', prevSelStart: change.start, prevSelEnd: change.end, forceFocus: true,
    });
  }
  const review = mountReview({
    container, sheet, invalidate: invalidateLayoutCache, revert: restoreChange,
    renderChips(span, units) {
      for (const u of units) {
        if (u.type === 'char') span.append(u.ch);
        else if (u.chipKind === 'footnote') {
          const note = el('span');
          renderTokensInto(note, u.inner);
          span.append(note);
        } else span.append(makeInlineChip(u));
      }
    },
  });
  stickyBar.append(toolLeft, review.modes, toolRight);
  const refreshRevisionIndex = mountRevisionIndex(stickyBar, statusText, revisionEntries);

  container.replaceChildren(stickyBar, sheet);
  bindParagraphSelection(sheet);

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
  const chipDelete = el('button', 'rich-chip-pop-del', ['删除', 'Delete']);
  chipDelete.type = 'button';
  const chipCopy = el('button', 'rich-chip-pop-copy', ['复制', 'Copy']);
  chipCopy.type = 'button';
  bindUI(chipCopy, ['直接复制该公式 / 引用（可直接 Ctrl+V 粘贴）', 'Copy this equation or citation and paste it with Ctrl+V'], 'title');
  const chipAsk = el('button', 'rich-chip-pop-ask', ['提问 / 批注', 'Ask / Note']);
  chipAsk.type = 'button';
  bindUI(chipAsk, ['针对该引用/公式源码提问或添加批注（也支持批注快捷键）', 'Ask about or annotate this citation or equation. The note shortcut works here too'], 'title');
  const chipCancel = el('button', 'rich-chip-pop-cancel', ['取消', 'Cancel']);
  chipCancel.type = 'button';
  const chipApply = el('button', 'rich-chip-pop-apply', ['确定', 'Apply']);
  chipApply.type = 'button';
  chipActions.append(chipDelete, chipCopy, chipAsk, chipCancel, chipApply);
  chipHeader.append(chipTitle);
  chipPopover.append(chipHeader, chipPreview, chipInput, chipActions);
  document.body.append(chipPopover);

  function closeChipPopover() {
    chipPopover.hidden = true;
    activeChip = null;
  }

  function openChipPopover(chipNode, track, liveIdx, anchor = chipNode) {
    if (!track?.current[liveIdx]) return;
    activeChip = {chipNode, editableEl: track.el, track, liveIdx};
    const kind = chipNode.dataset.chipKind || 'macro';
    const rawTex = chipNode.dataset.tex || '';
    const titles = {
      math: ['编辑行内公式（LaTeX）', 'Edit inline math (LaTeX)'],
      link: ['编辑引用 / 交叉引用', 'Edit citation or cross-reference'],
      footnote: ['编辑脚注内容', 'Edit footnote'],
      comment: ['编辑行内注释', 'Edit inline comment'],
      macro: ['编辑 LaTeX 命令', 'Edit LaTeX command'],
    };
    bindUI(chipTitle, titles[kind] || ['编辑 LaTeX 片段', 'Edit LaTeX snippet']);
    chipPopover.classList.toggle('is-footnote', kind === 'footnote');
    chipInput.rows = kind === 'footnote' ? 4 : 2;
    bindUI(chipInput, uiLabel(chipTitle), 'aria-label');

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
      chipInput.value = track.current[liveIdx].inner ?? '';
      chipPreview.hidden = false;
      renderTokensInto(chipPreview, chipInput.value);
    } else {
      chipInput.value = rawTex;
      chipPreview.hidden = true;
    }

    chipPopover.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const popW = Math.min(kind === 'footnote' ? 510 : 380, innerWidth - 20);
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
    const kind = activeChip?.chipNode.dataset.chipKind;
    if (kind === 'footnote') return renderTokensInto(chipPreview, chipInput.value);
    if (kind !== 'math') return;
    chipPreview.replaceChildren();
    renderKatexSafe(chipInput.value, chipPreview, false);
  });

  function commitChipPopover(erase = false) {
    if (!activeChip) return;
    const {chipNode, track, liveIdx} = activeChip;
    const kind = chipNode.dataset.chipKind;
    const val = erase ? '' : chipInput.value.trim();
    let tex = val;
    if (val && kind === 'math') {
      tex = chipNode.dataset.tex.startsWith('\\(') ? `\\(${val}\\)` : `$${val}$`;
    } else if (val && kind === 'footnote') {
      tex = (track.current[liveIdx].prefix || '\\footnote{') + val + '}';
    }
    const fmt = track.current[liveIdx].fmt || '';
    const replacement = latexToUnits(tex).map(u => ({...u, fmt: u.fmt || fmt}));
    const next = track.current.slice();
    next.splice(liveIdx, 1, ...replacement);
    closeChipPopover();
    applyTrackedUnits(track, next, liveIdx + replacement.length, liveIdx + replacement.length, {
      undoKind: 'chip', prevSelStart: liveIdx, prevSelEnd: liveIdx + 1,
      forceFocus: true, preferIns: true,
    });
  }

  chipApply.onclick = () => commitChipPopover();
  chipDelete.onclick = () => commitChipPopover(true);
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
    void writeClipboardText(rawTex, {kind: 'units', units: [unit]}, tr('已复制：', 'Copied: ') + rawTex);
  };
  chipAsk.onclick = () => {
    const cap = captureChipSelection();
    if (!cap) return;
    closeChipPopover();
    onAsk?.(cap);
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
    if (e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      e.stopPropagation();
      commitChipPopover();
      void onSave?.();
      return;
    }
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

  // Dirty State Tracking & Toolbar Sync.
  function stamp(block) {
    if (block.deleted) return null;
    return JSON.stringify(blockChanges(block).map(part =>
      [part.start ?? part.innerStart, part.editedRaw ?? part.editedInner ?? '']));
  }

  function pending(block) {
    if (!checkpoint || !checkpoint.stamps.has(block)) return !!blockChanges(block).length;
    return checkpoint.stamps.get(block) !== stamp(block);
  }

  // Use the same current differences for counting and selective restore.
  // The surviving paragraph owns the markers for any merged paragraphs.
  function pendingChanges() {
    const changes = [];
    for (const block of blocks) {
      if (block.deleted || !pending(block)) continue;
      const own = tracks.get(block);
      if (block.inserted && !checkpoint?.stamps.has(block)) {
        changes.push({block, track: own, insertion: true});
        if (!own?.markBase) continue;
      }
      if (!own && (block.dirty || checkpoint?.raw.has(block))) {
        const base = checkpoint?.raw.get(block) ?? block.raw;
        const original = blockEls.get(block.id)?._withCurrentFields?.(base) ?? base;
        if ((block.editedRaw ?? block.raw) !== original) changes.push({block, original});
      }
      for (const part of block.caption ? [block.caption] : block.items || [block]) {
        const track = tracks.get(part);
        if (!track || track.el.contentEditable !== 'true') continue;
        for (const change of track.changes) changes.push({block, track, change});
      }
    }
    return changes;
  }

  function dirtyCount() {
    const count = pendingChanges().length;
    return count || Number(!!checkpoint && assemble() !== checkpoint.local);
  }

  function restoreBlock({block, insertion, original}) {
    const card = blockEls.get(block.id);
    if (!card?.isConnected) return;
    if (insertion) {
      const track = tracks.get(block);
      if (track?.markBase) return joinAtEdge(track, true);
      const i = blocks.indexOf(block);
      return toggleInserted(block, card, i, false, blockEls.get(blocks[i - 1]?.id), true);
    }
    const area = card.querySelector('textarea.rich-code-area');
    if (!area || original == null) return;
    const previous = block.editedRaw ?? block.raw;
    const apply = value => {
      area.value = value;
      area.dispatchEvent(new Event('input'));
      area.dispatchEvent(new Event('blur'));
      card.focus({preventScroll: true});
    };
    remember({undo: () => apply(previous), redo: () => apply(original)});
    apply(original);
  }

  function revisionEntries() {
    const names = {paragraph: tr('正文', 'Text'), heading: tr('标题', 'Heading'), meta: tr('题名与作者信息', 'Title and authors'), keywords: tr('关键词', 'Keywords'),
      math: tr('独立公式', 'Display equation'), figure: tr('插图', 'Figure'), table: tr('表格', 'Table'), list: tr('列表', 'List'), bibliography: tr('参考文献', 'References'),
      preamble: tr('导言区', 'Preamble'), comment: tr('注释', 'Comment')};
    return pendingChanges().map(item => {
      const {block, track, change, insertion} = item;
      const card = blockEls.get(block.id);
      const meta = {title: tr('论文标题', 'Paper title'), author: tr('作者', 'Author'), affil: tr('单位', 'Affiliation')}[block.metaType];
      let label = card.querySelector('.rich-card-badge')?.textContent || meta || names[block.kind] || tr('源码', 'Source');
      if (insertion) label = track?.markBase ? tr('分段', 'Paragraph break') : tr('新增', 'Inserted ') + label;
      if (change) {
        const brief = op => change.runs.filter(r => r.op === op).flatMap(r => r.units).slice(0, 22)
          .map(u => u.ch ?? (u.chipKind === 'footnote' ? tr('脚注 ', 'Footnote ') + u.inner.slice(0, 10).split(/[\\$]/, 1)[0]
            : u.chipKind === 'math' ? tr('行内公式', 'Inline math') : u.keys || tr('命令', 'Command'))).join('').trim();
        const old = brief('deleted'), next = brief('added');
        if (block.caption) label += tr(' · 题注', ' · Caption');
        const context = track.current.slice(Math.max(0, change.start - 9), change.start).map(u => u.ch || '').join('');
        label += ' · ' + (change.format ? tr('调整格式', 'Formatting') : change.paragraphs ? tr('合并段落', 'Paragraphs merged') :
          old === next ? context + old : old && next ? old + ' → ' + next : old ? tr('删除 ', 'Deleted ') + old : tr('新增 ', 'Added ') + next);
      }
      const node = change?.marker && container.dataset.review !== 'clean' ? change.marker : track?.el || card;
      return {label: tr('第 ', 'Line ') + lineOfOffset(block.caption && track ? block.caption.innerStart : block.start) + tr(' 行 · ', ' · ') + label, node,
        restore: () => change ? restoreChange(track, change) : restoreBlock(item)};
    });
  }

  function notifyDirty() {
    invalidateLayoutCache();
    const count = dirtyCount();
    if (checkpoint) {
      for (const block of blocks) blockEls.get(block.id)?.classList.toggle('is-dirty', pending(block));
    }
    bindUI(statusText, count ? [`${count} 处修订`, count + (count === 1 ? ' change' : ' changes')] : ['已同步', 'Synced']);
    statusText.disabled = !count;
    statusText.dataset.dirty = String(count > 0);
    refreshRevisionIndex();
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

  // Inline Token & Track-Changes Redline DOM Rendering.
  function makeInlineChip(tok, {added, track, liveIdx} = {}) {
    const numbers = getNumbers?.() || {};
    const chipType = tok.chipKind || tok.type || 'macro';
    const chip = el('span', 'rich-chip rich-chip-' + chipType);
    chip.contentEditable = 'false';
    chip.dataset.tex = tok.tex;
    chip.dataset.chipKind = chipType;
    chip._unit = tok;

    if (added) chip.classList.add('rich-rev-ins-chip');
    if (liveIdx !== undefined) chip.dataset.liveIdx = String(liveIdx);
    bindUI(chip, added ? ['已添加：' + tok.tex, 'Added: ' + tok.tex] : tok.tex, 'title');

    if (chipType === 'math') {
      bindUI(chip, track ? ['点击编辑行内公式', 'Edit inline math'] : '', 'title');
      renderKatexSafe(tok.inner ?? tok.tex.replace(/^\$|\$$/g, ''), chip, false);
    } else if (chipType === 'link') {
      const linkKind = tok.kind || 'cite';
      const isCite = linkKind.startsWith('cite');
      chip.classList.add(isCite ? 'rich-chip-cite' : 'rich-chip-ref');
      chip.textContent = isCite
        ? formatCitationBadge(tok.keys, numbers.citations)
        : formatRefBadge(linkKind, tok.keys, numbers.labels);
    } else if (chipType === 'footnote') {
      bindUI(chip, tok.number || ['注', 'Note']);
      bindUI(chip, track ? ['点击编辑脚注', 'Edit footnote'] : tok.inner || '', 'title');
    } else if (chipType === 'comment') {
      chip.textContent = tok.tex;
    } else {
      const renderInnerClean = innerTex => {
        if (innerTex && innerTex !== tok.tex && innerTex.length < tok.tex.length) {
          renderTokensInto(chip, innerTex);
          for (const nested of chip.querySelectorAll('.rich-chip')) nested.style.pointerEvents = 'none';
        } else {
          chip.textContent = innerTex || tok.tex;
        }
      };
      const ref = definitions.refs.get(tok.name);
      if (ref && tok.args?.length === 1) {
        const key = ref.key.replace(/#1/g, () => tok.args[0]);
        chip.classList.remove('rich-chip-macro');
        chip.classList.add('rich-chip-ref');
        chip.textContent = ref.prefix + formatRefBadge(ref.kind, key, numbers.labels);
      } else if (tok.name === '__styled_group__' && tok.args?.[0]) {
        chip.classList.add('rich-chip-inline-text');
        if (/^\{\s*\\large\b/.test(tok.tex)) chip.classList.add('rich-chip-large');
        renderInnerClean(tok.args[0]);
      } else if (tok.name === 'texorpdfstring' && tok.args?.length >= 2) {
        chip.classList.add('rich-chip-inline-text');
        const disp = (tok.args[1] || '').trim() || tok.args[0];
        renderInnerClean(disp);
      } else if (tok.name === 'href' && tok.args?.length >= 2) {
        chip.classList.add('rich-chip-href');
        renderInnerClean(tok.args[1]);
        bindUI(chip, ['链接：', 'Link: '].map(s => s + tok.args[0] + '\n' + tok.tex), 'title');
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
        chip.append(document.createElement('br'));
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
      } else if (tok.label === ' ') {
        chip.classList.add('rich-chip-space');
        chip.textContent = tok.tex === '\\!' ? '' : '\u2009';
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

    if (track) {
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
        openChipPopover(chip, track, liveIdx);
      });
    }
    return chip;
  }

  function renderTokensInto(target, raw) {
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
          sub.append(makeInlineChip(tok));
        }
      }
      return sub;
    };
    frag.append(buildNodes(tokens));
    target.replaceChildren(frag);
  }

  // The small-print rows are projections of the editable chips, outside
  // contenteditable. A save, undo or copy must include each note only once.
  function renderFootnotes(track) {
    const ed = track.el;
    if (!ed.matches('.rich-meta-edit, .rich-prose') || !ed.parentElement) return;
    const chips = ed.querySelectorAll('[data-chip-kind="footnote"][data-live-idx]');
    track.notes?.remove();
    track.notes = null;
    if (!chips.length) return;
    const notes = el('div', 'rich-footnotes');
    for (const chip of chips) {
      const idx = Number(chip.dataset.liveIdx);
      const row = el('button', 'rich-footnote-row');
      row.type = 'button';
      bindUI(row, ['点击编辑脚注', 'Edit footnote'], 'title');
      row._chip = chip;
      const mark = el('span', 'rich-footnote-mark');
      const body = el('span', 'rich-footnote-body');
      renderTokensInto(body, track.current[idx].inner || '');
      row.append(mark, body);
      row.onclick = () => openChipPopover(chip, track, idx, row);
      notes.append(row);
    }
    track.notes = notes;
    ed.after(notes);
  }

  function numberFootnotes() {
    const symbols = ['∗', '†', '‡', '§', '¶', '‖', '∗∗', '††', '‡‡'];
    let front = 0, body = 0;
    for (const row of sheet.querySelectorAll('.rich-block:not([hidden]) .rich-footnote-row')) {
      const chip = row._chip;
      const meta = row.closest('.rich-meta');
      const n = chip._unit.number || (meta ? ++front : ++body);
      const mark = (meta && symbols[Number(n) - 1]) || String(n);
      chip.textContent = row.firstElementChild.textContent = mark;
      bindUI(chip, ['编辑脚注 ' + mark, 'Edit footnote ' + mark], 'aria-label');
    }
  }

  function appendUnitRuns(parent, units, {added, track, liveCounter}) {
    let i = 0;
    while (i < units.length) {
      const fmt = units[i].fmt || '';
      const host = fmt && FMT_TAG[fmt] ? document.createElement(FMT_TAG[fmt]) : parent;
      while (i < units.length && (units[i].fmt || '') === fmt) {
        if (units[i].type === 'chip') {
          host.append(makeInlineChip(units[i], {added, track, liveIdx: liveCounter.val++}));
          i++;
        } else {
          let textBuf = '';
          while (i < units.length && units[i].type === 'char' && (units[i].fmt || '') === fmt) {
            textBuf += units[i].ch;
            liveCounter.val++;
            i++;
          }
          if (textBuf) host.append(document.createTextNode(textBuf));
        }
      }
      if (host !== parent) parent.append(host);
    }
  }

  function renderTrackedEditable(track) {
    const base = track.reviewBase ?? track.markBase ?? track.baseline;
    const ops = diffUnits(base, track.current);
    track.changes = reviewGroups(ops, track.changes);
    // Closely spaced counters can take up more space than the sentence itself.
    // Keep every index; the row, summary and tooltip still show exact counts.
    track.el.classList.toggle('has-dense-marks',
      track.changes.length >= 4 && track.current.length < track.changes.length * 12);
    const newParagraph = track.block?.inserted && !base.length && !track.reviewBase;
    if (track.block?.inserted) {
      const wrap = track.el.closest('.rich-para-wrap');
      wrap?.classList.toggle('is-inserted', !track.reviewBase);
      const pill = wrap?.querySelector('.rich-para-rev-pill');
      if (pill) {
        pill.hidden = !!track.reviewBase;
        bindUI(pill, newParagraph ? ['新增段落', 'New paragraph'].map(s => s + (track.current.length ? ' +' + track.current.length : '')) : ['分段', 'Paragraph break']);
      }
    }
    // Reuse original, unchanged units to preserve their exact spelling and
    // location across a sequence of DOM input events.
    if (!track.reviewBase && !track.markBase) track.current = ops.filter(o => o.op !== 'deleted').flatMap(o => o.units);
    const frag = document.createDocumentFragment();
    const liveCounter = {val: 0};
    let groupIndex = 0;
    for (const op of ops) {
      const change = track.changes[groupIndex];
      if (change && change.start === liveCounter.val && op.op !== 'same') {
        groupIndex++;
        if (!newParagraph) frag.append(review.marker(change));
      }
      if (op.op === 'deleted') continue;
      const added = op.op === 'added' && !newParagraph;
      const parent = added ? el('ins', 'rich-rev-ins') : frag;
      appendUnitRuns(parent, op.units, {added, track, liveCounter});
      if (added) frag.append(parent);
    }

    if (!track.current.length) {
      const anchor = el('span', 'rich-caret-anchor', '\u200b');
      frag.append(anchor);
    }

    track.el.replaceChildren(frag);
    if (track.notes || track.current.some(u => u.chipKind === 'footnote')) {
      renderFootnotes(track);
      if (track.el.isConnected) numberFootnotes();
    }
  }

  // Tracked Editing Controller, Undo/Redo & Word-Style Revisions.
  function remember(entry) {
    undoStack.push(entry);
    if (undoStack.length > 120) undoStack.shift();
    redoStack = [];
  }

  function pushUndo(track, prevUnits, selStart, selEnd, kind, next) {
    const now = Date.now();
    const top = undoStack.at(-1);
    const coalesce = (kind === 'type' || kind === 'del') && !redoStack.length
      && top?.track === track && top.kind === kind && selStart === selEnd
      && selStart === top.next && (now - top.ts) < 480;
    if (coalesce) {
      top.ts = now;
      top.next = next;
    } else {
      remember({
        track, next,
        units: prevUnits,
        selStart: Math.max(0, selStart ?? 0),
        selEnd: Math.max(0, selEnd ?? selStart ?? 0),
        ts: now,
        kind,
      });
    }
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
      pushUndo(track, prevUnits, prevSelStart, prevSelEnd, undoKind, nextSelEnd);
    }
    track.current = nextUnits;
    renderTrackedEditable(track);
    if (restoreSelection && (forceFocus || document.activeElement === track.el)) {
      setLogicalSelection(track.el, nextSelStart, nextSelEnd, preferIns);
    }
    const dirty = !unitsEqual(track.baseline, track.current);
    track.onSync(track.current, dirty);
    review.update(track.el.closest('.rich-block'));
    if (restoreSelection) keepCaretVisible(track.el);
  }

  function stepHistory(from, to, direction) {
    while (from.length) {
      const entry = from.pop();
      if (entry[direction]) {
        to.push(entry);
        entry[direction]();
        return;
      }
      const {track, units, selStart, selEnd} = entry;
      if (!track.el.isConnected || track.el.contentEditable !== 'true' || track.block?.deleted) continue;
      const sel = getLogicalSelection(track.el);
      to.push({track, units: track.current,
        selStart: sel?.start ?? track.current.length, selEnd: sel?.end ?? track.current.length});
      applyTrackedUnits(track, units, selStart, selEnd, {recordUndo: false, forceFocus: true});
      return;
    }
  }

  function reconcileFromDom(track, kind = 'type') {
    const sel = getLogicalSelection(track.el);
    const compPre = track._compPre ?? track._beforeInput;
    track._compPre = track._beforeInput = null;
    const nextUnits = retainUnits(track.current, extractUnitsFromDom(track.el), compPre?.sel);

    if (unitsEqual(nextUnits, track.current)) {
      if (track.el.querySelector('br') || track.changes.length) {
        renderTrackedEditable(track);
        review.update(track.el.closest('.rich-block'));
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

  function bindTrackedEditable(editableEl, {baselineRaw, currentRaw, singleLine = false, block = null, target = block, onSync}) {
    const baseline = latexToUnits(baselineRaw);
    const current = currentRaw == null || currentRaw === baselineRaw ? baseline : latexToUnits(currentRaw);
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
    if (target) tracks.set(target, track);
    editableEl._track = track;
    renderTrackedEditable(track);

    editableEl.addEventListener('focus', () => {
      lastFocusedEditable = editableEl;
      setSelectedBlock(null);
    });

    const enter = (sel, shortcut, before) => {
      const card = editableEl.closest('.rich-block');
      if (singleLine || shortcut || block?.argument) {
        const above = before || (!shortcut && sel.collapsed && !sel.start && track.current.length > 0);
        insertParagraph(slotBy(card, above));
      } else if (block && !before) {
        const slot = sel.collapsed && sel.start === track.current.length && !block.inAbstract && slotBy(card, false);
        if (slot) {
          insertParagraph(slot);
        } else {
          replaceParagraphs(track, sel.start, track, sel.end, [[], []]);
        }
      }
    };

    editableEl.addEventListener('beforeinput', e => {
      if (!track.composing && !e.isComposing) {
        if (e.cancelable && ['insertParagraph', 'insertLineBreak'].includes(e.inputType)) {
          e.preventDefault();
          const sel = getLogicalSelection(editableEl);
          if (sel) enter(sel, false, e.inputType === 'insertLineBreak');
          return;
        }
        track._beforeInput = {units: track.current, sel: getLogicalSelection(editableEl)};
      }
    });
    editableEl.addEventListener('compositionstart', () => {
      track.composing = true;
      track.crossComposition = selectedParagraphs();
      track._compPre = {
        units: track.current,
        sel: getLogicalSelection(editableEl),
      };
    });

    editableEl.addEventListener('compositionend', e => {
      track.composing = false;
      if (track.crossComposition) {
        const replace = track.crossComposition;
        track._compPre = track.crossComposition = null;
        if (e.data) replace([parseInlineTextToUnits(e.data)]);
        else renderTrackedEditable(track);
        return;
      }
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
      const paragraphs = !singleLine && block && (payload?.kind === 'blocks' || /\n[ \t]*\n/.test(rawPlain))
        ? pastedParagraphs(payload, rawPlain) : null;
      if (paragraphs?.length > 1) {
        e.preventDefault();
        const sel = getLogicalSelection(editableEl);
        if (sel) replaceParagraphs(track, sel.start, track, sel.end, paragraphs);
        return;
      }
      let inserted = null;
      if (payload?.kind === 'units' && Array.isArray(payload.units)) {
        inserted = cloneUnits(payload.units);
      } else if (payload?.kind === 'blocks' && Array.isArray(payload.blocks)) {
        const joined = payload.blocks.map(item => item.text || item.tex || '').filter(Boolean).join(' ');
        inserted = parseInlineTextToUnits(joined);
      } else {
        if (!rawPlain) return;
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
      if (e.isComposing || e.keyCode === 229 || track.composing || e.target !== editableEl) return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); applyFormatCommand('bold'); return; }
        if (k === 'i') { e.preventDefault(); applyFormatCommand('italic'); return; }
        if (k === 'm') { e.preventDefault(); insertInlineMathAtCaret(); return; }
      }

      if (!['Enter', 'Backspace', 'Delete'].includes(e.key)) return;
      if (spansMultipleBlocks()) return;
      const sel = getLogicalSelection(editableEl);
      if (!sel) return;
      e.preventDefault();
      if (e.key === 'Enter') {
        enter(sel, e.ctrlKey || e.metaKey, e.shiftKey);
        return;
      }
      const backward = e.key === 'Backspace';
      let {start, end} = sel;
      if (sel.collapsed) {
        if (backward ? !start : end === track.current.length) {
          if (block?.inserted && !track.current.length && !track.markBase?.length && !track.reviewBase) {
            removeEmptyParagraph(track, backward);
          } else if (!singleLine && block) joinAtEdge(track, backward);
          return;
        }
        const word = e.ctrlKey || e.metaKey;
        if (backward) start = word ? wordBoundaryPrev(track.current, start) : start - 1;
        else end = word ? wordBoundaryNext(track.current, end) : end + 1;
      }
      applyTrackedUnits(track, [...track.current.slice(0, start), ...track.current.slice(end)], start, start,
        {undoKind: 'del', prevSelStart: sel.start, prevSelEnd: sel.end});
    });

    return track;
  }

  // Quick Formatting / Insert Actions in Sticky Bar.
  function activeEditableContext() {
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const node = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
    const ed = node?.closest?.('[contenteditable="true"]') || lastFocusedEditable;
    return ed && container.contains(ed) && ed._track ? ed : null;
  }

  function applyFormatCommand(cmd) {
    const ed = activeEditableContext();
    if (!ed) { say?.(tr('请先将光标放到可编辑的正文段落中。', 'Place the cursor in an editable paragraph first.')); return; }
    const track = ed._track;
    const sel = getLogicalSelection(ed);
    if (!sel || sel.collapsed) {
      say?.(tr('请先选中要设置格式的文字。', 'Select the text you want to format.'));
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
    if (!ed) { say?.(tr('请先将光标放到可编辑的正文段落中。', 'Place the cursor in an editable paragraph first.')); return; }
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
    if (insertedChip) openChipPopover(insertedChip, track, sel.start);
  }

  function insertInlineMathAtCaret() {
    insertChipAtCaret('math', '$x$', {inner: 'x'});
  }

  function refreshSlots() {
    numberFootnotes();
    for (const gap of sheet.querySelectorAll('.rich-gap')) gap.remove();
    slots = paragraphSlots(source, blocks, b => !blockEls.get(b.id)?.hidden);
    for (const slot of slots) {
      const gap = el('div', 'rich-gap');
      const button = el('button', 'rich-add-paragraph');
      button.type = 'button';
      button.tabIndex = -1;
      const label = ['在此插入自然段', 'Insert a paragraph here'];
      bindUI(button, label, 'title');
      bindUI(button, label, 'aria-label');
      button.onpointerdown = e => e.preventDefault();
      button.onclick = () => insertParagraph(slot);
      gap.append(button);
      sheet.insertBefore(gap, blockEls.get(slot.right?.id) ?? null);
    }
    invalidateHeadingCache();
  }

  function slotBy(card, before) {
    if (!card) return slots.at(-1);
    const id = card.dataset.blockId;
    return slots.find(slot => before ? slot.right?.id === id : slot.left?.id === id || slot.left?.labelFor === id);
  }

  function focusEdge(card, end) {
    const ed = card?.querySelector('.rich-prose,.rich-heading-edit');
    if (ed?._track) setLogicalSelection(ed, end ? ed._track.current.length : 0);
    else (card?.isConnected && card.hasAttribute('tabindex') ? card : sheet).focus({preventScroll: true});
  }

  // Keep a single history action for the block and its DOM. It works in both
  // directions, including Backspace on an empty paragraph between two figures.
  function toggleInserted(block, node, index, insert, neighbour, atEnd) {
    const active = document.activeElement;
    const sel = insert && active?._track ? getLogicalSelection(active) : null;
    const apply = present => {
      if (present) {
        const next = blockEls.get(blocks[index]?.id) ?? null;
        blocks.splice(index, 0, block);
        blockEls.set(block.id, node);
        sheet.insertBefore(node, next);
      } else {
        blocks.splice(index, 1);
        blockEls.delete(block.id);
        node.remove();
        if (selectedBlockId === block.id) setSelectedBlock(null);
      }
      refreshSlots();
      notifyDirty();
      review.update(node);
      if (present) {
        if (block.kind === 'paragraph') {
          const p = node.querySelector('.rich-prose');
          setLogicalSelection(p, 0);
          keepCaretVisible(p);
        } else {
          setSelectedBlock(block.id);
          node.focus({preventScroll: true});
        }
        node.scrollIntoView({block: 'nearest', inline: 'nearest'});
      } else if (sel && active.isConnected) {
        setLogicalSelection(active, sel.start, sel.end);
      } else {
        focusEdge(neighbour, atEnd);
      }
    };
    remember({undo: () => apply(!insert), redo: () => apply(insert)});
    apply(insert);
  }

  function insertBlock(slot, values) {
    if (!slot) {
      say?.(tr('请在正文的段落间隙插入，避免改动模板或文档信息。', 'Insert between body paragraphs to keep the template and document details intact.'));
      return null;
    }
    const block = {
      id: 'ins' + crypto.randomUUID(), inserted: true, deleted: false,
      start: slot.offset, end: slot.offset, inAbstract: slot.inAbstract, raw: '', ...values,
    };
    const node = renderBlock(block);
    toggleInserted(block, node, slot.index, true, blockEls.get((slot.left ?? slot.right)?.id), !!slot.left);
    return node;
  }

  function insertParagraph(slot) {
    if (composing) return;
    return insertBlock(slot, {kind: 'paragraph', editedRaw: '', dirty: false});
  }

  function removeEmptyParagraph(track, backward) {
    const b = track.block;
    const node = blockEls.get(b.id);
    const neighbour = backward ? slotBy(node, true)?.left : slotBy(node, false)?.right;
    toggleInserted(b, node, blocks.indexOf(b), false, blockEls.get(neighbour?.id), backward);
  }

  function insertDisplayMathBlock(initialTex = null, openEditor = true, afterEditable = null) {
    const selectedEl = selectedBlockId ? blockEls.get(selectedBlockId) : null;
    const ed = afterEditable || (selectedEl ? null : activeEditableContext());
    const host = ed?.closest?.('[data-block-id]') || selectedEl;
    const tex = initialTex || '\\begin{equation}\n  E = mc^2\n\\end{equation}';
    const node = insertBlock(slotBy(host, false), {
      kind: 'math', env: /^\\begin\s*\{([^}]+)\}/.exec(tex)?.[1] || 'equation',
      label: '', editedRaw: tex, dirty: true,
    });
    if (openEditor) node?.querySelector('.rich-math-toggle')?.click();
  }

  // A figure can change without a TeX edit, including files outside the source
  // tree reached through \graphicspath. Only re-decode a changed resource.
  async function loadFigure(task) {
    const {host, path, options} = task;
    const resource = '/resource?path=' + encodeURIComponent(path);
    const response = await fetch(resource, {method: 'HEAD', cache: 'no-store'});
    if (!host.isConnected) return;
    if (!response.ok) throw new Error('Missing image');
    const type = response.headers.get('content-type') || '';
    const version = response.headers.get('etag') || type + ':' + response.headers.get('content-length');
    if (task.version === version) return;
    // A fresh URL also invalidates the browser's decoded image cache.
    const url = resource + '&rev=' + (++figureRequest);
    if (!type.startsWith('application/pdf')) {
      const pic = el('img', 'rich-figure-img');
      pic.alt = path;
      pic.src = url;
      await pic.decode();
      return {image: pic, version};
    }
    const pdf = pdfjs.getDocument({
      url, cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true,
      standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
      wasmUrl: '/vendor/pdfjs/wasm/', iccUrl: '/vendor/pdfjs/iccs/',
      disableFontFace: true, isEvalSupported: false,
    });
    try {
      const doc = await pdf.promise;
      const pageNum = Number(/(?:^|,)\s*page\s*=\s*(\d+)/.exec(options)?.[1] || 1);
      const page = await doc.getPage(pageNum);
      if (!host.isConnected) return;
      const base = page.getViewport({scale: 1});
      const cssScale = Math.min(2.2, 700 / Math.max(1, base.width), 480 / Math.max(1, base.height));
      const dpr = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
      const vp = page.getViewport({scale: cssScale * dpr});
      const canvas = el('canvas', 'rich-figure-canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', path);
      canvas.width = Math.max(1, Math.ceil(vp.width));
      canvas.height = Math.max(1, Math.ceil(vp.height));
      canvas.style.width = Math.round(base.width * cssScale) + 'px';
      await page.render({canvasContext: canvas.getContext('2d'), viewport: vp}).promise;
      return {image: canvas, version};
    } finally {
      await pdf.destroy().catch(() => {});
    }
  }

  function queueFigure(task) {
    if (!task.near || task.busy) return;
    task.busy = true;
    figureQueue.push(task);
  }

  function refreshFigures(force = false) {
    for (const host of sheet.querySelectorAll('.rich-figure-frame')) {
      const task = host._figureTask;
      if (force) task.version = null;
      queueFigure(task);
    }
    pumpFigureQueue();
  }

  function pumpFigureQueue() {
    while (figuresLoading < 2 && figureQueue.length) {
      const task = figureQueue.shift();
      const {host} = task;
      if (!host.isConnected || !task.near) { task.busy = false; continue; }
      figuresLoading++;
      loadFigure(task).then(result => {
        if (!result || !host.isConnected) return;
        task.version = result.version;
        host.classList.remove('is-error');
        host.classList.add('is-loaded');
        host.replaceChildren(result.image);
        invalidateLayoutCache();
      }).catch(() => {
        if (!host.isConnected || host.classList.contains('is-error')) return;
        task.version = null;
        host.classList.remove('is-loaded');
        host.classList.add('is-error');
        host.replaceChildren(el('div', 'rich-figure-fallback', ['无法预览 ' + task.path + '，请检查图片路径或格式', 'Cannot preview ' + task.path + '. Check the image path and format.']));
        invalidateLayoutCache();
      }).finally(() => {
        task.busy = false;
        figuresLoading--;
        pumpFigureQueue();
      });
    }
  }

  function renderGallery(gallery, images) {
    if (!figureObserver) {
      figureObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const task = entry.target._figureTask;
          task.near = entry.isIntersecting;
          if (entry.target.isConnected) queueFigure(task);
        }
        pumpFigureQueue();
      }, {root: container, rootMargin: '360px 0px'});
    }
    for (const frame of gallery.children) figureObserver.unobserve(frame);
    gallery.replaceChildren();
    for (const {path, options} of images) {
      const host = el('div', 'rich-figure-frame');
      host.append(el('span', 'rich-figure-loading', ['正在载入图片…', 'Loading image…']));
      host._figureTask = {host, path, options, near: false, busy: false, version: null};
      gallery.append(host);
      figureObserver.observe(host);
    }
    if (!images.length) gallery.append(el('div', 'rich-figure-fallback', ['未识别到图片，点击查看源码', 'No image found. Click to view source']));
  }

  // Paragraph Split / Merge / Delete Logic.
  function syncParagraphUnits(block, units, isDirty) {
    block.dirty = block.inserted ? !!units.length : isDirty || block.deleted;
    block.editedRaw = null;
    if (block.dirty && !block.deleted) {
      const serialized = serializeUnitsToLatex(units);
      // Retain original line breaks (especially after % comments). Only split
      // new sentences if the source already follows that convention.
      const bySentence = /[。！？.!?][”’"']*\n/.test(block.raw) && !serialized.includes('%');
      block.editedRaw = bySentence ? serialized.split('\n').map(line => {
        const indent = line.match(/^[ \t]*/)[0];
        return indent + formatEditedParagraph(line, true);
      }).join('\n') : serialized;
    }
    const card = blockEls.get(block.id);
    card?.classList.toggle('is-dirty', block.dirty);
    card?.classList.toggle('is-empty', !units.length && block.inserted);
  }

  // A split, join or multiple-paragraph replacement is one undoable change.
  // Keep the nodes of affected paragraphs only, so undo restores chip identity
  // and doesn't rebuild unrelated equations or discard their source editors.
  function replaceParagraphs(first, start, last, end, parts, restore = false) {
    const a = blocks.indexOf(first.block), b = blocks.indexOf(last.block);
    const span = blocks.slice(a, b + 1);
    if (restore) {
      while (span.length < parts.length && blocks[a + span.length]?.deleted) span.push(blocks[a + span.length]);
    }
    const live = span.filter(block => !block.deleted);
    if (a < 0 || b < a || !parts.length || live.some(block =>
        block.kind !== 'paragraph' || block.inAbstract !== first.block.inAbstract)
        || span.some((block, i) => i && source.slice(span[i - 1].end, block.start).trim())) {
      say?.(tr('选区跨过公式、标题或其他结构，请分开修改正文。', 'The selection crosses an equation, heading or other block. Edit each section separately.'));
      return false;
    }
    const state = (block, node = blockEls.get(block.id)) => {
      const track = node.querySelector('.rich-prose')._track;
      return {block, node, track, units: track.current, base: track.markBase, deleted: block.deleted};
    };
    const before = span.map(block => state(block));
    const prior = restore ? before : before.filter(row => !row.deleted);
    const head = first.current.slice(0, start), tail = last.current.slice(end);
    const after = [];
    const bases = prior.map(({track}) => track.reviewBase ?? (restore ? null : track.markBase) ?? track.baseline);
    const boundary = {type: 'char', ch: '\n', paragraph: true, fmt: ''};
    // Moving the unchanged tail into another paragraph must not look like
    // deleting the whole tail in one place and inserting it again in another.
    if (parts.length > prior.length) {
      const original = bases.at(-1);
      let at = original.length;
      if (tail.length) {
        const anchor = original.indexOf(tail[0]);
        at = anchor >= 0 ? anchor : Math.max(0, at - tail.length);
      }
      bases[bases.length - 1] = original.slice(0, at);
      while (bases.length < parts.length - 1) bases.push([]);
      bases.push(original.slice(at));
    } else if (parts.length < prior.length) {
      const joined = bases[parts.length - 1].slice();
      for (let i = parts.length; i < prior.length; i++) {
        if (!prior[i].block.inserted) joined.push(boundary);
        for (const u of bases[i]) joined.push(u);
      }
      bases[parts.length - 1] = joined;
    }
    for (let i = 0; i < parts.length; i++) {
      let row = prior[i];
      if (!row) {
        const block = {
          id: 'ins' + crypto.randomUUID(), kind: 'paragraph', inAbstract: first.block.inAbstract,
          start: last.block.end, end: last.block.end, raw: '', editedRaw: '', dirty: true,
          inserted: true, deleted: false,
        };
        row = state(block, renderBlock(block));
      }
      const units = [...(i === 0 ? head : []), ...parts[i], ...(i === parts.length - 1 ? tail : [])];
      after.push({...row, units, base: bases[i], deleted: false});
    }
    const focusRow = after.at(-1);
    const caret = focusRow.units.length - tail.length;
    const kept = new Set(after.map(r => r.block));
    for (const row of before) {
      if (!row.block.inserted && !kept.has(row.block)) {
        after.push({...row, deleted: true});
      }
    }

    // Hidden originals still own source ranges. Keep them between the same
    // neighbours so the next drag or join never mistakes them for raw TeX.
    after.sort((a, b) => a.block.start - b.block.start || a.block.end - b.block.end);

    function install(from, to, focus, position) {
      const index = blocks.indexOf(from[0].block);
      if (index < 0) return;
      const next = blockEls.get(blocks[index + from.length]?.id) ?? null;
      for (const row of from) {
        row.node.remove();
        review.update(row.node);
        blockEls.delete(row.block.id);
      }
      blocks.splice(index, from.length, ...to.map(row => row.block));
      const frag = document.createDocumentFragment();
      for (const row of to) {
        const {block, node, track, units, base, deleted} = row;
        block.deleted = node.hidden = deleted;
        blockEls.set(block.id, node);
        track.current = units;
        track.markBase = base;
        if (!deleted) renderTrackedEditable(track);
        syncParagraphUnits(block, track.current, !unitsEqual(track.baseline, track.current));
        frag.append(node);
      }
      sheet.insertBefore(frag, next);
      for (const row of to) if (!row.deleted) review.update(row.node);
      refreshSlots();
      notifyDirty();
      setLogicalSelection(focus.el, position);
      keepCaretVisible(focus.el);
    }
    const redo = () => install(before, after, focusRow.track, caret);
    const undo = () => install(after, before, first, start);
    remember({undo, redo});
    redo();
    return true;
  }

  function joinAtEdge(track, backward) {
    let i = blocks.indexOf(track.block);
    do { i += backward ? -1 : 1; } while (blocks[i]?.deleted);
    const other = blocks[i];
    if (other?.kind !== 'paragraph') return;
    const neighbor = blockEls.get(other.id).querySelector('.rich-prose')._track;
    const [first, last] = backward ? [neighbor, track] : [track, neighbor];
    replaceParagraphs(first, first.current.length, last, 0, [[]]);
  }

  function keepCaretVisible(ed) {
    if (document.activeElement !== ed || container.hidden) return;
    const selection = window.getSelection();
    if (!selection.rangeCount || !selection.isCollapsed) return;
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    const viewport = container.getBoundingClientRect();
    const top = stickyBar.getBoundingClientRect().bottom + 8;
    if (!rect.height) return;
    if (rect.top < top) container.scrollTop += rect.top - top;
    else if (rect.bottom > viewport.bottom - 18) container.scrollTop += rect.bottom - viewport.bottom + 18;
  }

  function renderMathPreview(block, previewEl) {
    previewEl.replaceChildren();
    previewEl.classList.remove('rich-katex-fallback', 'is-rev-diff', 'is-rev-inserted');
    const curTex = block.editedRaw ?? block.raw;
    if (block.inserted) {
      previewEl.classList.add('is-rev-inserted');
      const box = el('div', 'rich-math-rev-new');
      const tag = el('span', 'rich-math-rev-tag', ['新增', 'Added']);
      const body = el('div', 'rich-math-rev-body');
      renderKatexSafe(curTex, body, true);
      box.append(tag, body);
      previewEl.append(box);
      return;
    }
    if (block.dirty && block.editedRaw !== null && block.editedRaw !== block.raw) {
      previewEl.classList.add('is-rev-diff');
      const oldBox = el('div', 'rich-math-rev-old');
      oldBox.append(el('span', 'rich-math-rev-tag', ['原', 'Before']));
      const oldBody = el('div', 'rich-math-rev-body');
      renderKatexSafe(block.raw, oldBody, true);
      oldBox.append(oldBody);

      const newBox = el('div', 'rich-math-rev-new');
      newBox.append(el('span', 'rich-math-rev-tag', ['改', 'After']));
      const newBody = el('div', 'rich-math-rev-body');
      renderKatexSafe(curTex, newBody, true);
      newBox.append(newBody);

      previewEl.append(oldBox, newBox);
      return;
    }
    renderKatexSafe(curTex, previewEl, true);
  }

  function bindField(ed, target, sync, caption = false) {
    const original = caption ? target.inner : target.raw;
    const edited = caption ? 'editedInner' : 'editedRaw';
    ed.contentEditable = 'true';
    ed.spellcheck = false;
    return bindTrackedEditable(ed, {
      target, baselineRaw: original, currentRaw: target[edited] ?? original, singleLine: true,
      onSync(units, dirty) {
        target[edited] = dirty ? serializeUnitsToLatex(units).trim() : null;
        target.dirty = dirty;
        sync(target);
      },
    });
  }

  function textField(className, block, wrap) {
    const ed = el('div', className);
    bindField(ed, block, () => {
      wrap.classList.toggle('is-dirty', block.dirty);
      notifyDirty();
    });
    return ed;
  }

  // A caption or bibliography entry and its source drawer edit the same
  // content. Re-parse only this card when switching back from raw LaTeX.
  function sourcePanel(block, card, badge, toggle, refreshPreview) {
    const panel = el('div', 'rich-card-editor');
    const area = el('textarea', 'rich-code-area');
    const closed = uiLabel(toggle);
    const targets = block.caption ? [block.caption] : block.items ?? [];
    const isCaption = !!block.caption;
    panel.hidden = true;
    area.spellcheck = false;
    panel.append(area);
    function update() {
      const dirty = !!blockChanges(block).length;
      card.classList.toggle('is-dirty', dirty);
      badge.hidden = !dirty;
      notifyDirty();
    }
    const parseCard = raw => parseLatexBlocks(raw, definitions).find(b => b.kind === block.kind);
    function locate(parsed) {
      return targets.map((target, i) => {
        const field = isCaption ? parsed?.caption : parsed?.items?.[i];
        if (!field || field.key !== target.key) return null;
        return isCaption ? [field.innerStart, field.innerEnd] : [field.start, field.end];
      });
    }
    // Restoring an image path or a table must not revert a later caption edit.
    const originalFields = locate(block);
    card._withCurrentFields = base => {
      if (!targets.length) return base;
      const ranges = base === block.raw ? originalFields : locate(parseCard(base));
      const edits = [];
      targets.forEach((target, i) => {
        const track = tracks.get(target);
        if (!ranges[i] || !track?.changes.length || track.el.contentEditable !== 'true') return;
        const offset = base === block.raw ? block.start : 0;
        const [start, end] = ranges[i];
        const text = isCaption ? target.editedInner ?? target.inner : target.editedRaw ?? target.raw;
        edits.push({start: start - offset, end: end - offset, text});
      });
      return applyEdits(base, edits);
    };
    function refreshFields() {
      const raw = block.editedRaw ?? block.raw;
      const parsed = parseCard(raw);
      refreshPreview?.(parsed);
      if (!targets.length) return;
      const locations = locate(parsed);
      targets.forEach((target, i) => {
        const track = tracks.get(target);
        if (!track) return;
        const range = locations[i];
        track.el.contentEditable = String(!!range);
        bindUI(track.el, range ? '' : ['源码结构已改变，请在源码中继续编辑或先推送。', 'The structure has changed. Edit the source or apply your changes first.'], 'title');
        if (!range) return;
        const value = raw.slice(...range);
        const key = isCaption ? 'editedInner' : 'editedRaw';
        target.dirty = value !== (isCaption ? target.inner : target.raw);
        target[key] = target.dirty ? value : null;
        const units = target.dirty ? latexToUnits(value) : track.baseline;
        if (!unitsEqual(units, track.current)) {
          track.current = units;
          renderTrackedEditable(track);
        }
      });
      review.update(card);
    }
    function sync(target) {
      if (block.dirty) {
        const range = locate(parseCard(block.editedRaw))[targets.indexOf(target)];
        if (range) {
          const raw = block.editedRaw;
          const value = isCaption ? target.editedInner ?? target.inner : target.editedRaw ?? target.raw;
          block.editedRaw = raw.slice(0, range[0]) + value + raw.slice(range[1]);
          block.dirty = block.editedRaw !== block.raw;
        }
      }
      if (!panel.hidden) area.value = current();
      update();
    }
    function current() {
      return applyEdits(source, sourceEdits(source, [block]), block.start, block.end);
    }
    let changed = false;
    area.addEventListener('input', () => {
      changed = true;
      block.editedRaw = area.value;
      block.dirty = area.value !== block.raw;
      if (!block.dirty) {
        refreshFields();
        changed = false;
      }
      update();
    });
    area.addEventListener('blur', () => {
      if (!changed) return;
      changed = false;
      refreshFields();
      update();
    });
    toggle.onclick = () => {
      panel.hidden = !panel.hidden;
      bindUI(toggle, panel.hidden ? closed : ['收起源码', 'Hide source']);
      if (panel.hidden) return;
      area.value = current();
      const rows = area.value.split('\n').length + 1;
      area.rows = block.kind === 'figure' ? Math.min(16, Math.max(5, rows)) : Math.min(20, Math.max(6, rows));
      area.focus({preventScroll: true});
    };
    return {panel, sync};
  }

  function renderBlock(block) {
    const numbers = getNumbers?.() || {};

    if (block.kind === 'preamble') {
      const details = el('details', 'rich-block rich-preamble');
      details.dataset.blockId = block.id;
      const summary = el('summary', 'rich-preamble-summary');
      const revBadge = el('span', 'rich-card-rev-badge', ['已修订', 'Edited']);
      revBadge.hidden = !block.dirty;
      summary.append(
        el('span', 'rich-preamble-icon', '⚙'),
        el('span', 'rich-preamble-title', [`导言区设置（模板与宏包 · ${block.lineCount} 行）`, `Preamble · Template and packages (${block.lineCount} lines)`]),
        revBadge,
        el('span', 'rich-preamble-hint', ['点击展开源码', 'Show source'])
      );
      const area = el('textarea', 'rich-code-area');
      area.value = block.editedRaw ?? block.raw;
      area.spellcheck = false;
      area.rows = Math.min(18, Math.max(6, block.lineCount));
      area.addEventListener('blur', () => {
        const next = parseRichDefinitions(area.value + source.slice(block.end));
        const changed = JSON.stringify(next.math) !== JSON.stringify(definitions.math);
        definitions = next;
        if (!changed) return;
        for (const chip of sheet.querySelectorAll('.rich-chip-math')) {
          renderKatexSafe(chip._unit.inner, chip);
        }
        for (const b of blocks) if (b.kind === 'math') {
          renderMathPreview(b, blockEls.get(b.id).querySelector('.rich-math-preview'));
        }
        invalidateLayoutCache();
      });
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
        bindUI(display, ['点击展开编辑单位字段源码', 'Edit affiliation source'], 'title');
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
      const ed = textField('rich-meta-edit', block, wrap);
      if (block.metaType === 'ead') {
        const row = el('div', 'rich-meta-ead-row');
        row.append(el('span', 'rich-meta-ead-label', 'Email: '), ed);
        wrap.append(row);
      } else {
        wrap.append(ed);
      }
      renderFootnotes(ed._track);
      return wrap;
    }

    if (block.kind === 'abstract-banner') {
      const bar = el('div', 'rich-block rich-abstract-banner');
      bar.dataset.blockId = block.id;
      bar.append(el('span', 'rich-abstract-tag', ['摘要 · Abstract', 'Abstract']));
      return bar;
    }

    if (block.kind === 'keywords') {
      const wrap = el('div', 'rich-block rich-keywords-wrap');
      wrap.dataset.blockId = block.id;
      wrap.append(el('span', 'rich-keywords-tag', ['关键词 · Keywords', 'Keywords']));
      const ed = textField('rich-keywords-edit', block, wrap);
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
      const ed = textField('rich-heading-edit', block, wrap);
      wrap.append(ed);
      return wrap;
    }

    if (block.kind === 'paragraph') {
      const wrap = el('div', 'rich-block rich-para-wrap'
        + (block.inAbstract ? ' is-abstract' : '')
        + (block.inserted ? ' is-inserted is-empty' : ''));
      wrap.dataset.blockId = block.id;

      if (block.inserted) {
        const insTag = el('span', 'rich-para-rev-pill is-ins', ['新增段落', 'New paragraph']);
        wrap.append(insTag);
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
        onSync: (units, isDirty) => { syncParagraphUnits(block, units, isDirty); notifyDirty(); },
      });
      wrap.append(p);
      renderFootnotes(p._track);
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
        ? ['公式', 'Equation'].map(s => `${s} (${numbers.labels[block.label]})`) : ['公式', 'Equation'].map(s => `${s} · ${block.env}`);
      const revBadge = el('span', 'rich-card-rev-badge', block.inserted ? ['新增公式', 'New equation'] : ['已修订', 'Edited']);
      revBadge.hidden = !(block.dirty || block.inserted);
      headLeft.append(el('span', 'rich-card-badge', resolvedNum), revBadge);
      head.append(headLeft);

      const headActions = el('div', 'rich-card-actions');
      const copyBtn = el('button', 'rich-card-btn', ['复制公式', 'Copy equation']);
      copyBtn.type = 'button';
      bindUI(copyBtn, ['直接复制该独立公式（无需进入源码，可直接 Ctrl+V 粘贴）', 'Copy this equation without opening the source. Paste with Ctrl+V'], 'title');
      copyBtn.onclick = ev => {
        ev.stopPropagation();
        const rawTex = block.editedRaw ?? block.raw;
        void writeClipboardText(rawTex, {kind: 'display-math', tex: rawTex}, tr('已复制公式，可直接 Ctrl+V 粘贴。', 'Equation copied. Press Ctrl+V to paste.')).then(ok => {
          if (!ok) return;
          bindUI(copyBtn, ['已复制 ✓', 'Copied ✓'], 'textContent');
          setTimeout(() => { bindUI(copyBtn, ['复制公式', 'Copy equation'], 'textContent'); }, 1200);
        });
      };
      const askBtn = el('button', 'rich-card-btn', ['提问 / 批注', 'Ask / Note']);
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, card);
      const toggleBtn = el('button', 'rich-card-btn rich-math-toggle', ['编辑公式', 'Edit equation']);
      toggleBtn.type = 'button';
      toggleBtn.setAttribute('aria-expanded', 'false');
      headActions.append(copyBtn, askBtn, toggleBtn);
      head.append(headActions);

      const preview = el('div', 'rich-math-preview');
      bindUI(preview, ['点击选中后按 Ctrl+C 可直接复制公式源码，Ctrl+V 可粘贴新公式', 'Click to select, then press Ctrl+C to copy the equation source or Ctrl+V to paste an equation'], 'title');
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
      bindUI(area, ['编辑公式源码', 'Edit equation source'], 'aria-label');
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
        toggleBtn.setAttribute('aria-expanded', String(!editorWrap.hidden));
        bindUI(toggleBtn, editorWrap.hidden ? ['编辑公式', 'Edit equation'] : ['收起源码', 'Hide source']);
        if (!editorWrap.hidden) area.focus({preventScroll: true});
      };
      toggleBtn.onclick = toggleEdit;
      area.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !e.isComposing) {
          e.preventDefault();
          toggleEdit();
          toggleBtn.focus({preventScroll: true});
        }
      });

      card.append(head, preview, editorWrap);
      return card;
    }

    if (block.kind === 'figure') {
      const card = el('div', 'rich-block rich-card rich-figure-card');
      card.dataset.blockId = block.id;
      const head = el('div', 'rich-card-head');
      const headLeft = el('div', 'rich-card-head-left');
      const figNum = block.env === 'graphicalabstract'
        ? ['图文摘要 · Graphical Abstract', 'Graphical abstract']
        : (block.label && Object.hasOwn(numbers.labels || {}, block.label)
          ? ['图', 'Figure'].map(s => `${s} ${numbers.labels[block.label]}`) : ['插图', 'Figure']);
      const revBadge = el('span', 'rich-card-rev-badge', ['已修订', 'Edited']);
      revBadge.hidden = !(block.dirty || block.caption?.dirty);
      headLeft.append(el('span', 'rich-card-badge', figNum), revBadge);
      head.append(headLeft);

      const headActions = el('div', 'rich-card-actions');
      const askBtn = el('button', 'rich-card-btn', ['提问 / 批注', 'Ask / Note']);
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, card);
      const toggleBtn = el('button', 'rich-card-btn', ['源码', 'Source']);
      toggleBtn.type = 'button';
      headActions.append(askBtn, toggleBtn);
      head.append(headActions);

      const gallery = el('div', 'rich-figure-gallery');
      bindUI(gallery, ['点击图片可展开源码（支持快捷键提问或批注）', 'Click the image to view source or use the note shortcut'], 'title');
      let images = block.images || [];
      renderGallery(gallery, images);
      const {panel, sync} = sourcePanel(block, card, revBadge, toggleBtn, parsed => {
        const next = parsed?.images || [];
        if (JSON.stringify(next) === JSON.stringify(images) && !gallery.querySelector('.is-error')) return;
        images = next;
        renderGallery(gallery, images);
      });

      const capRow = el('div', 'rich-caption-row');
      if (block.caption) {
        capRow.append(el('span', 'rich-caption-prefix', [figNum[0] + '：', figNum[1] + '. ']));
        const capEdit = el('div', 'rich-caption-edit');
        bindField(capEdit, block.caption, sync, true);
        capRow.append(capEdit);
      }
      gallery.addEventListener('click', toggleBtn.onclick);
      card.append(head, gallery);
      if (block.caption) card.append(capRow);
      card.append(panel);
      return card;
    }

    if (block.kind === 'table') {
      const card = el('div', 'rich-block rich-card rich-table-card');
      card.dataset.blockId = block.id;
      const head = el('div', 'rich-card-head');
      const headLeft = el('div', 'rich-card-head-left');
      const tabNum = block.label && Object.hasOwn(numbers.labels || {}, block.label)
        ? ['表', 'Table'].map(s => `${s} ${numbers.labels[block.label]}`) : ['表格', 'Table'].map(s => `${s} · ${block.env}`);
      const revBadge = el('span', 'rich-card-rev-badge', ['已修订', 'Edited']);
      revBadge.hidden = !(block.dirty || block.caption?.dirty);
      headLeft.append(el('span', 'rich-card-badge', tabNum), revBadge);
      head.append(headLeft);

      const headActions = el('div', 'rich-card-actions');
      const askBtn = el('button', 'rich-card-btn', ['提问 / 批注', 'Ask / Note']);
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, card);
      const toggleBtn = el('button', 'rich-card-btn', ['编辑表格源码', 'Edit table source']);
      toggleBtn.type = 'button';
      headActions.append(askBtn, toggleBtn);
      head.append(headActions);

      const {panel, sync} = sourcePanel(block, card, revBadge, toggleBtn, renderTable);
      card.append(head);
      if (block.caption) {
        const capRow = el('div', 'rich-caption-row');
        capRow.append(el('span', 'rich-caption-prefix', [tabNum[0] + '：', tabNum[1] + '. ']));
        const capEdit = el('div', 'rich-caption-edit');
        bindField(capEdit, block.caption, sync, true);
        capRow.append(capEdit);
        card.append(capRow);
      }

      const tableWrap = el('div', 'rich-table-scroll');
      function renderTable(parsed) {
        const {rows, headerRows} = parsed?.previewRows || {};
        tableWrap.hidden = !rows?.length;
        tableWrap.replaceChildren();
        if (tableWrap.hidden) return;
        const tbl = el('table', 'rich-table');
        const tbody = document.createElement('tbody');
        rows.forEach((rowCells, rIdx) => {
          const tr = document.createElement('tr');
          for (const cellTex of rowCells) {
            const cellEl = document.createElement(rIdx < headerRows ? 'th' : 'td');
            const multi = /^\\multicolumn\s*\{(\d+)\}\s*\{[^}]*\}\s*\{([\s\S]*)\}$/.exec(cellTex);
            if (multi) cellEl.colSpan = Number(multi[1]);
            renderTokensInto(cellEl, multi ? multi[2] : cellTex);
            tr.append(cellEl);
          }
          tbody.append(tr);
        });
        tbl.append(tbody);
        tableWrap.append(tbl);
      }
      renderTable(block);
      card.append(tableWrap, panel);
      return card;
    }

    if (block.kind === 'list') {
      const wrap = el('div', 'rich-block rich-list-wrap' + (block.env === 'highlights' ? ' is-highlights' : ''));
      wrap.dataset.blockId = block.id;
      if (block.env === 'highlights') {
        const banner = el('div', 'rich-highlights-head');
        banner.append(el('span', 'rich-abstract-tag', ['研究亮点 · Highlights', 'Highlights']));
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
        bindField(ed, item, () => {
          wrap.classList.toggle('is-dirty', block.items.some(it => it.dirty));
          notifyDirty();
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
      const countTag = el('span', 'rich-bib-count', bibCount(block.items?.length || 0));
      const revBadge = el('span', 'rich-card-rev-badge', ['已修订', 'Edited']);
      revBadge.hidden = !(block.dirty || block.items?.some(it => it.dirty));
      const askBtn = el('button', 'rich-card-btn', ['提问 / 批注', 'Ask / Note']);
      askBtn.type = 'button';
      askBtn.onclick = () => askBlock(block, section);
      const toggleBtn = el('button', 'rich-card-btn', ['源码', 'Source']);
      toggleBtn.type = 'button';
      actions.append(countTag, revBadge, askBtn, toggleBtn);
      head.append(heading, actions);
      section.append(head);

      const {panel, sync} = sourcePanel(block, section, revBadge, toggleBtn);
      const listEl = el('ol', 'rich-bib-list');
      (block.items || []).forEach((item, idx) => {
        const li = el('li', 'rich-bib-item');
        li.dataset.bibKey = item.key || '';
        li.dataset.bibIdx = String(idx);
        const badge = el('span', 'rich-bib-num', formatBibItemBadge(item, idx, numbers.citations));
        bindUI(badge, item.key ? ['引用键：', 'Citation key: '].map(s => s + `\\cite{${item.key}}`) : '', 'title');
        const ed = el('div', 'rich-bib-text');
        bindField(ed, item, sync);
        li.append(badge, ed);
        listEl.append(li);
      });
      if (!block.items?.length) {
        section.append(el('div', 'rich-bib-empty', ['当前参考文献环境暂无条目，可点击右上角“源码”进行编辑。', 'No references yet. Click Source to add entries.']));
      } else {
        section.append(listEl);
      }

      panel.classList.add('rich-bib-editor');
      section.append(panel);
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
      if (bblItems.length) actions.append(el('span', 'rich-bib-count', bibCount(bblItems.length)));
      if (onReveal) {
        const openBtn = el('button', 'rich-card-btn', ['在源码查看', 'View source']);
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
          bindUI(badge, entry.key ? ['引用键：', 'Citation key: '].map(s => s + `\\cite{${entry.key}}`) : '', 'title');
          const textEl = el('div', 'rich-bib-text is-readonly');
          renderTokensInto(textEl, cleanBblDisplayLatex(entry.raw || ''));
          for (const c of textEl.querySelectorAll('.rich-chip')) c.style.pointerEvents = 'none';
          li.append(badge, textEl);
          listEl.append(li);
        });
        section.append(listEl);
      } else {
        const hint = el('div', 'rich-bib-empty');
        hint.append(
          el('span', '', ['参考文献由外部书目库 ', 'References are generated from ']),
          el('code', 'rich-input-path', block.target || 'biblatex'),
          el('span', '', [' 生成；刷新编译 PDF 后可在此展示已编译的参考文献条目。', '. Recompile the PDF to see the bibliography here.'])
        );
        section.append(hint);
      }
      return section;
    }

    if (block.kind === 'input') {
      const strip = el('div', 'rich-block rich-input-strip');
      strip.dataset.blockId = block.id;
      strip.append(
        el('span', 'rich-card-badge', ['外部子文件', 'Included file']),
        el('code', 'rich-input-path', block.target)
      );
      if (onReveal) {
        const openBtn = el('button', 'rich-card-btn', ['在源码查看', 'View source']);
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
      if (/^\\(?:maketitle|FloatBarrier|small|normalsize|footnotesize|scriptsize|tiny|large|Large|LARGE|huge|Huge|setlength|setcounter|smallskip|medskip|bigskip|vspace|hspace|noindent|centering|raggedbottom|raggedright|raggedleft|sloppy|fussy|singlespacing|onehalfspacing|doublespacing|begingroup|endgroup|bibliographystyle|captionsetup|journal|abstracttitle|keywordtitle)\b/.test(block.raw.trim())) {
        chip.hidden = true;
      }
      chip.append(el('span', '', block.raw.trim()));
      return chip;
    }
    const card = el('details', 'rich-block rich-raw-card');
    card.dataset.blockId = block.id;
    const sum = el('summary', 'rich-raw-summary');
    const revBadge = el('span', 'rich-card-rev-badge', ['已修订', 'Edited']);
    revBadge.hidden = !block.dirty;
    sum.append(el('span', '', ['LaTeX 源码块', 'LaTeX source'].map(s => s + (block.env ? ' · ' + block.env : ''))), revBadge);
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

  // Keyboard Shortcuts & Context Menu inside Rich Editor.
  function pastedParagraphs(payload, text) {
    if (payload?.kind === 'blocks' && Array.isArray(payload.blocks)) {
      return payload.blocks.map(part => Array.isArray(part.units)
        ? cloneUnits(part.units) : parseInlineTextToUnits(part.text || part.tex || ''));
    }
    if (payload?.kind === 'units' && Array.isArray(payload.units)) return [cloneUnits(payload.units)];
    return text.split(/\n(?:[ \t]*\n)+/).map(part => parseInlineTextToUnits(part));
  }

  function selectedParagraphs() {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (range.commonAncestorContainer !== sheet) return null;
    const editorAt = node => (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)
      ?.closest?.('.rich-prose')?._track;
    const first = editorAt(range.startContainer), last = editorAt(range.endContainer);
    if (!first || !last || first === last) return null;
    const start = getLogicalOffset(first.el, range.startContainer, range.startOffset);
    const end = getLogicalOffset(last.el, range.endContainer, range.endOffset, true);
    return parts => replaceParagraphs(first, start, last, end, parts);
  }

  // Handle a cross-host selection before either contenteditable can consume
  // just its own half of the event.
  sheet.addEventListener('paste', e => {
    const replace = selectedParagraphs();
    if (!replace || !e.clipboardData) return;
    e.preventDefault();
    e.stopPropagation();
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const payload = readClipboardRichPayload(e.clipboardData, text);
    if (text || payload) replace(pastedParagraphs(payload, text));
  }, true);

  sheet.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || !['Backspace', 'Delete', 'Enter'].includes(e.key)) return;
    if (e.key === 'Enter' && e.target.matches('.rich-block[tabindex]')) {
      e.preventDefault();
      e.stopPropagation();
      insertParagraph(slotBy(e.target, e.shiftKey));
      return;
    }
    const replace = selectedParagraphs();
    if (!replace) return;
    e.preventDefault();
    e.stopPropagation();
    replace(e.key === 'Enter' ? [[], []] : [[]]);
  }, true);

  sheet.addEventListener('beforeinput', e => {
    if (!e.cancelable || e.isComposing || e.inputType !== 'insertText' || !e.data) return;
    const replace = selectedParagraphs();
    if (!replace) return;
    e.preventDefault();
    e.stopPropagation();
    replace([parseInlineTextToUnits(e.data)]);
  }, true);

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
    const replace = selectedParagraphs();
    if (replace) return replace([[]]);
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
        writeClipboardEvent(e, text, {kind: 'blocks', blocks: slices.map(s => ({kind: s.kind, text: s.text, tex: s.tex, units: s.parts?.length === 1 ? s.parts[0].units : undefined}))});
      }
      return;
    }
    const cardEl = e.target?.closest?.('.rich-math-card') || (selectedBlockId ? blockEls.get(selectedBlockId) : null);
    if (cardEl?.classList.contains('rich-math-card')) {
      const blk = blocks.find(b => b.id === cardEl.dataset.blockId);
      if (blk) {
        const rawTex = blk.editedRaw ?? blk.raw;
        writeClipboardEvent(e, rawTex, {kind: 'display-math', tex: rawTex});
        say?.(tr('已复制公式，可直接 Ctrl+V 粘贴。', 'Equation copied. Press Ctrl+V to paste.'));
      }
    }
  });

  sheet.addEventListener('cut', e => {
    if (e.defaultPrevented || e.target?.matches?.('textarea, input')) return;
    const slices = collectSelectedSheetSlices();
    if (!slices) return;
    const text = slices.map(s => s.text).filter(Boolean).join('\n\n');
    writeClipboardEvent(e, text, {kind: 'blocks', blocks: slices.map(s => ({kind: s.kind, text: s.text, tex: s.tex, units: s.parts?.length === 1 ? s.parts[0].units : undefined}))});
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
    if (e.defaultPrevented || e.isComposing || e.target?.matches?.('textarea, input')) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'z') stepHistory(undoStack, redoStack, 'undo');
      else stepHistory(redoStack, undoStack, 'redo');
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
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
    if (!onDoubleClickLocate || e.target.closest('button,.rich-change-list')) return;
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

  // Public API.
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

  function restoreScroll(anchor = pendingScrollRestore) {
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
    if (!force && path === sourcePath && (dirtyCount() || editing())) return;
    if (!force && normalized === source && path === sourcePath && nextNumSig === loadedNumSig && blocks.length) {
      sourceVersion = version;
      return;
    }
    loadedNumSig = nextNumSig;
    const samePath = !sourcePath || path === sourcePath;
    const caret = samePath ? captureCaret(normalized) : null;
    const savedAnchor = samePath
      ? (captureScrollAnchor() || (lastVisibleScrollTop ? {path: sourcePath, scrollTop: lastVisibleScrollTop, source} : null))
      : null;
    if (!samePath) {
      lastScrollAnchor = null;
      pendingScrollRestore = null;
      lastVisibleScrollTop = 0;
    }
    closeChipPopover();
    figureQueue = [];
    figureObserver?.disconnect();
    figureObserver = null;
    undoStack = [];
    redoStack = [];

    checkpoint = null;
    tracks = new WeakMap();
    source = normalized;
    sourcePath = path || '';
    sourceVersion = version || '';
    definitions = parseRichDefinitions(source);
    blocks = parseLatexBlocks(source, definitions);
    blockEls.clear();
    lastFocusedEditable = null;
    selectedBlockId = null;

    const frag = document.createDocumentFragment();
    for (const b of blocks) {
      const node = renderBlock(b);
      if (node.matches('.rich-card,.rich-list-wrap,.rich-input-strip,.rich-bib-section')) node.tabIndex = 0;
      blockEls.set(b.id, node);
      frag.append(node);
    }
    review.clear();
    sheet.replaceChildren(frag);
    refreshSlots();
    if (caret) restoreCaret(caret);
    if (savedAnchor) {
      pendingScrollRestore = savedAnchor;
      restoreScroll();
    }
    notifyDirty();
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => invalidateLayoutCache()).observe(sheet);
  }

  function captureCaret(nextSource) {
    const active = document.activeElement;
    const card = active?.closest?.('.rich-block');
    if (!card || !sheet.contains(card)) return null;
    const track = active._track;
    const textarea = active.matches('textarea');
    const sel = textarea ? {start: active.selectionStart, end: active.selectionEnd} : getLogicalSelection(active);
    if ((!track && !textarea) || !sel) return null;
    const block = blocks.find(b => b.id === card.dataset.blockId);
    if (!block) return null;
    const type = textarea ? 'textarea' : '[contenteditable="true"]';
    const index = Array.from(card.querySelectorAll(type)).indexOf(active);
    // Several new paragraphs can share the same source coordinate. Count
    // their actual serialized lengths first, then account for external edits.
    const prior = blocks.slice(0, blocks.indexOf(block));
    const preceding = sourceEdits(source, prior);
    let start = block.start;
    for (const edit of preceding) start += edit.text.length - (edit.end - edit.start);
    if (block.inserted) {
      const padding = insertionPadding(source, block.start);
      const continued = prior.some(b => b.inserted && b.start === block.start && blockChanges(b).length);
      start += continued ? 2 - padding.after.length : padding.before.length;
    }
    const offset = mapOffset(start, textEdits(assemble(), nextSource));
    return {type, index, offset, kind: block.kind, sel, value: textarea ? active.value : track.current};
  }

  function restoreCaret({type, index, offset, kind, sel, value}) {
    let best, distance = Infinity;
    for (const b of blocks) {
      if (b.kind !== kind) continue;
      const diff = b.start <= offset && offset < b.end ? 0 : Math.abs(b.start - offset);
      if (diff < distance) { best = b; distance = diff; }
    }
    const field = best && blockEls.get(best.id)?.querySelectorAll(type)[index];
    if (!field) return;
    if (field._track) {
      const changes = diffUnits(value, field._track.current);
      const edits = [];
      let pos = 0;
      for (const run of changes) {
        if (run.op === 'added') edits.push({start: pos, end: pos, text: run.units});
        else {
          if (run.op === 'deleted') edits.push({start: pos, end: pos + run.units.length, text: ''});
          pos += run.units.length;
        }
      }
      setLogicalSelection(field, mapOffset(sel.start, edits), mapOffset(sel.end, edits));
    } else {
      const details = field.closest('details');
      if (details) details.open = true;
      const box = field.closest('.rich-card-editor');
      if (box?.hidden) box.closest('.rich-block')?.querySelector('.rich-card-actions button:last-child, .rich-meta-kv-display')?.click();
      if (!field.getClientRects().length) return;
      const edits = textEdits(value, field.value);
      field.focus({preventScroll: true});
      field.setSelectionRange(mapOffset(sel.start, edits), mapOffset(sel.end, edits));
    }
  }

  function getSnapshot() {
    if (composing) throw new Error(tr('请先完成输入法选字。', 'Finish composing the current text first.'));
    // A keystroke after Ctrl+S starts a new undo group even on a slow save.
    if (undoStack.length) undoStack.at(-1).ts = 0;
    const before = checkpoint?.local ?? source;
    const structural = blocks.some(b => b.inserted || b.deleted);
    const edits = checkpoint || structural ? null : sourceEdits(source, blocks, tracks);
    const after = edits ? applyEdits(source, edits) : assemble();
    const units = new Map();
    for (const ed of sheet.querySelectorAll('[contenteditable]')) {
      if (ed._track) units.set(ed._track, ed._track.current);
    }
    return {path: sourcePath, version: sourceVersion, before, after, edits, units,
      raw: new Map(blocks.filter(b => b.dirty && !tracks.has(b)).map(b => [b, b.editedRaw ?? b.raw])),
      stamps: new Map(blocks.map(b => [b, stamp(b)]))};
  }

  // Confirm the exact local snapshot that was sent, never whatever happens
  // to be in the editor when the IDE replies. With newer typing keep the DOM,
  // selection and IME session, and rebase the next push from that snapshot.
  function acknowledge(sent, saved) {
    if (sent.path !== sourcePath) return;
    if (!editing() && assemble() === sent.after) {
      load(saved.text, sent.path, saved.version, true);
      return;
    }
    checkpoint = {local: sent.after, saved: saved.text, version: saved.version, stamps: sent.stamps, raw: sent.raw};
    const active = document.activeElement;
    const caret = active?._track && !editing() ? getLogicalSelection(active) : null;
    for (const [track, units] of sent.units) {
      if (!track.el.isConnected || track.reviewBase === units) continue;
      track.reviewBase = units;
      if (track.composing || activeChip?.track === track) continue;
      if (track.changes.length || track.current !== units) renderTrackedEditable(track);
    }
    notifyDirty();
    review.clear();
    for (const card of sheet.querySelectorAll('.rich-block.is-dirty')) review.update(card);
    if (caret) setLogicalSelection(active, caret.start, caret.end);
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
      .filter(c => c.dataset.tex === tex);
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
      const needleTex = serializeUnitsToLatex(extractUnitsFromDom(tmp)).trim();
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
    bindUI(syncLabel, syncBound ? ['已绑定翻页', 'Scrolling linked'] : ['绑定左栏翻页', 'Link scrolling']);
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
    const ops = diffUnits(track.reviewBase ?? track.markBase ?? track.baseline, track.current);
    const del = ops.find(o => o.op === 'deleted')?.units;
    const add = ops.find(o => o.op === 'added')?.units;
    const fmtSnip = units => unitsToPlainText(units).replace(/\s+/g, ' ').trim().slice(0, 18);
    if (del && add) return tr(`替换「${fmtSnip(del)}」→「${fmtSnip(add)}」`, `Replace “${fmtSnip(del)}” with “${fmtSnip(add)}”`);
    if (del) return tr(`删除「${fmtSnip(del)}」`, `Delete “${fmtSnip(del)}”`);
    if (add) return tr(`添加「${fmtSnip(add)}」`, `Add “${fmtSnip(add)}”`);
    return tr('已修订', 'Edited');
  }

  function getPendingRevisions() {
    const list = [];
    let index = 0;
    for (const b of blocks) {
      const hasCap = !!(b.caption?.dirty && b.caption.editedInner !== null && b.caption.editedInner !== b.caption.inner);
      const dirtyItem = (b.kind === 'list' || b.kind === 'bibliography')
        ? b.items?.find(it => it.dirty && it.editedRaw !== null && it.editedRaw !== it.raw)
        : null;
      if (!pending(b)) continue;
      index++;
      let anchorOffset = b.start;
      let action = tr('修订', 'Edit');
      let summary = '';
      const node = blockEls.get(b.id);

      if (b.inserted) {
        action = tr('新增', 'Insertion');
        anchorOffset = Math.max(0, b.start - 1);
        const body = (b.editedRaw ?? b.raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 22);
        summary = b.kind === 'math' ? tr('新增独立公式', 'New display equation') : (body ? tr(`新增段落：${body}`, `New paragraph: ${body}`) : tr('新增段落', 'New paragraph'));
      } else if (b.deleted) {
        action = tr('删除', 'Deletion');
        anchorOffset = b.start;
        const body = b.raw.replace(/\s+/g, ' ').trim().slice(0, 22);
        summary = body ? tr(`删除段落：${body}`, `Deleted paragraph: ${body}`) : tr('删除段落', 'Deleted paragraph');
      } else if (hasCap && !(b.dirty && b.editedRaw !== null && b.editedRaw !== b.raw)) {
        const dOff = firstDiffOffset(b.caption.inner, b.caption.editedInner);
        anchorOffset = b.caption.innerStart + Math.min(dOff, Math.max(0, b.caption.inner.length - 1));
        const ed = node?.querySelector('.rich-caption-edit');
        summary = (b.kind === 'figure' ? tr('图注：', 'Figure caption: ') : tr('表注：', 'Table caption: ')) + (summarizeTrack(ed?._track) || tr('已修订', 'Edited'));
      } else if (dirtyItem) {
        const dOff = firstDiffOffset(dirtyItem.raw, dirtyItem.editedRaw);
        anchorOffset = dirtyItem.start + Math.min(dOff, Math.max(0, dirtyItem.raw.length - 1));
        if (b.kind === 'bibliography') {
          const itemIdx = b.items.indexOf(dirtyItem);
          const ed = node?.querySelectorAll('.rich-bib-text')?.[itemIdx];
          const badge = formatBibItemBadge(dirtyItem, itemIdx, getNumbers?.()?.citations);
          summary = tr(`参考文献 ${badge}：`, `Reference ${badge}: `) + (summarizeTrack(ed?._track) || tr('已修订', 'Edited'));
        } else {
          summary = tr('列表项已修订', 'List item edited');
        }
      } else {
        const dOff = firstDiffOffset(b.raw, b.editedRaw);
        anchorOffset = b.start + Math.min(dOff, Math.max(0, b.raw.length - 1));
        const ed = node?.querySelector('.rich-prose, .rich-heading-edit, .rich-meta-edit, .rich-keywords-edit');
        if (ed?._track) summary = (b.kind === 'keywords' ? tr('关键词：', 'Keywords: ') : '') + summarizeTrack(ed._track);
        else if (b.kind === 'bibliography') summary = tr('参考文献源码已修订', 'Reference source edited');
        else if (b.metaType === 'affil-kv') summary = tr('单位信息已修订', 'Affiliation edited');
        else if (b.kind === 'math') summary = tr('独立公式已修订', 'Display equation edited');
        else if (b.kind === 'figure') summary = tr('插图源码已修订', 'Figure source edited');
        else if (b.kind === 'table') summary = tr('表格源码已修订', 'Table source edited');
        else if (b.kind === 'preamble') summary = tr('导言区已修订', 'Preamble edited');
        else summary = tr('内容已修订', 'Content edited');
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
    refreshFigures,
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
    resolveConflicts: changes => resolveConflicts(stickyBar, changes),
    setSaving(busy) {
      btnRevert.disabled = busy;
      bindUI(btnRevert, busy ? ['正在推送，仍可继续输入和逐处撤销', 'Applying edits. You can keep typing or revert individual changes.'] : ['撤销全部未推送的修订', 'Revert all pending changes'], 'title');
    },
    editing, getSnapshot, acknowledge,
  };
}
