import {applyEdits, diffRanges, graphemes, textEdits} from './diff.mjs';
import {beforeComment, documentBounds, findUnescapedPercent, splitLatexSentences} from './prose.mjs';
export {findUnescapedPercent};
// Lossless, block-level LaTeX document parser, inline tokenizer, and local-patch serializer.
// Invariant: untouched blocks copy verbatim from the original source (0 bytes changed).

const DISPLAY_MATH_ENVS = new Set([
  'equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'multline*',
  'flalign', 'flalign*', 'alignat', 'alignat*', 'eqnarray', 'eqnarray*', 'subequations',
]);
const FIGURE_ENVS = new Set(['figure', 'figure*', 'wrapfigure', 'SCfigure', 'graphicalabstract']);
const TABLE_ENVS = new Set(['table', 'table*', 'tabularx', 'longtable', 'tabular', 'tabular*']);
const LIST_ENVS = new Set(['itemize', 'enumerate', 'description', 'highlights']);
const ABSTRACT_ENVS = new Set(['abstract', 'abstract*', 'cabstract', 'eabstract', 'IEEEabstract']);
const KEYWORD_ENVS = new Set(['keyword', 'keywords', 'IEEEkeywords', 'ckeywords', 'ekeywords']);
const WRAPPER_ENVS = new Set(['frontmatter', 'titlepage', 'abstract', 'quote', 'quotation', 'center', 'flushleft', 'flushright', 'singlespace', 'doublespace']);
const HEADING_RE = /^\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\]\s*)?\{/;
const HEADING_LEVEL = {part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4};
const INPUT_RE = /^\\(input|include|subfile)\s*\{([^}]+)\}/;
const BIB_REF_RE = /^\\(bibliography|printbibliography)\b/;
const BODY_META_CMD_RE = /^\\(title|subtitle|author|affil|address|institute|affiliation|ead|email|cortext|tnotetext|fntext|date|keywords|keyword|abstract)(\*?)(?=\s*(?:\[|\{))/;
const STANDALONE_SIZE_LAYOUT_RE = /^(?:\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|noindent|centering|raggedbottom|raggedright|raggedleft|sloppy|fussy|onecolumn|twocolumn|singlespacing|onehalfspacing|doublespacing|begingroup|endgroup)\s*)+$/;
const STRUCTURAL_STANDALONE_RE = /^\\(?:maketitle|tableofcontents|listoffigures|listoftables|appendix|FloatBarrier|clearpage|cleardoublepage|newpage|pagebreak|smallskip|medskip|bigskip|vspace|hspace|label|setlength|setcounter|renewcommand|newcommand|providecommand|def|captionsetup|bibliographystyle|journal|abstracttitle|keywordtitle)\b/;
const SUBTLE_STRUCTURAL_RE = /^\\(?:maketitle|FloatBarrier|clearpage|cleardoublepage|newpage|pagebreak|noindent|smallskip|medskip|bigskip|vspace|hspace|label|setlength|setcounter|captionsetup|centering|bibliographystyle|journal|abstracttitle|keywordtitle|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|raggedbottom|raggedright|raggedleft|sloppy|fussy|onecolumn|twocolumn|singlespacing|onehalfspacing|doublespacing|begingroup|endgroup|appendix)\b/;
// Match balanced `{...}` starting at `openIdx` (where source[openIdx] === '{').
export function findBalancedBrace(source, openIdx) {
  if (source[openIdx] !== '{') return -1;
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '%') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Match optional `[...]` starting at `openIdx`.
function findBalancedBracket(source, openIdx) {
  if (source[openIdx] !== '[') return -1;
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineOffsets(source) {
  const lines = [];
  let pos = 0;
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos);
    const end = nl < 0 ? source.length : nl;
    lines.push({start: pos, end, text: source.slice(pos, end), lineNo: lines.length + 1});
    if (nl < 0) break;
    pos = nl + 1;
  }
  return lines;
}

function findMatchingEnvEnd(source, startPos, envName) {
  const esc = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\\\(begin|end)\\s*\\{${esc}\\}`, 'g');
  re.lastIndex = startPos;
  let depth = 0;
  for (let m; (m = re.exec(source));) {
    // Skip matches inside comments on that line
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    const pct = findUnescapedPercent(source.slice(lineStart, m.index));
    if (pct >= 0) continue;
    if (m[1] === 'begin') depth++;
    else {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    }
  }
  return -1;
}

function extractCommandArg(source, from, to, cmdName) {
  const re = new RegExp(`\\\\${cmdName}\\*?(?:\\s*\\[[^\\]]*\\])?\\s*\\{`, 'g');
  re.lastIndex = from;
  for (let m; (m = re.exec(source));) {
    if (m.index >= to) break;
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    if (findUnescapedPercent(source.slice(lineStart, m.index)) >= 0) continue;
    const braceOpen = m.index + m[0].length - 1;
    const braceClose = findBalancedBrace(source, braceOpen);
    if (braceClose > braceOpen && braceClose < to) {
      return {
        cmdStart: m.index,
        cmdEnd: braceClose + 1,
        innerStart: braceOpen + 1,
        innerEnd: braceClose,
        inner: source.slice(braceOpen + 1, braceClose),
      };
    }
  }
  return null;
}

function extractAllGraphics(raw) {
  const results = [];
  const re = /\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/g;
  for (const m of raw.matchAll(re)) {
    const lineStart = raw.lastIndexOf('\n', m.index) + 1;
    if (findUnescapedPercent(raw.slice(lineStart, m.index)) >= 0) continue;
    results.push({options: m[1] || '', path: m[2].trim()});
  }
  return results;
}

function extractLabel(raw) {
  const m = /\\label\s*\{([^}]+)\}/.exec(raw);
  return m ? m[1].trim() : '';
}

// Read literal definitions only. Keep templates separate from source ranges:
// a rendered caption must still edit the caller's argument, never the definition.
export function parseRichDefinitions(source) {
  const math = {'\\bm': '\\boldsymbol'};
  const floats = new Map(), refs = new Map();
  const pre = [];
  for (const line of source.split('\n')) {
    const code = beforeComment(line);
    if (/\\begin\s*\{document\}/.test(code)) break;
    pre.push(code);
  }
  const text = pre.join('\n');
  const declaration = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|newenvironment|renewenvironment|def)(\*?)\s*(?:\{\s*(\\?[a-zA-Z@]+)\s*\}|(\\[a-zA-Z@]+))\s*(?:\[\s*([0-9])\s*\]\s*|((?:#[1-9])+)\s*)?\{/g;
  for (let m; (m = declaration.exec(text));) {
    const start = declaration.lastIndex;
    const close = findBalancedBrace(text, start - 1);
    if (close < 0) continue;
    declaration.lastIndex = close + 1;
    const name = m[3] || m[4];
    const count = Number(m[5] || 0) || (m[6]?.length || 0) / 2;
    const body = text.slice(start, close).trim();
    const environment = m[1].endsWith('environment');
    const float = /\\begin\s*\{(figure\*?|table\*?|wrapfigure|SCfigure)\}/.exec(body);
    if (float || /\\includegraphics\b/.test(body)) {
      const kind = float?.[1].startsWith('table') ? 'table' : 'figure';
      const cap = extractCommandArg(body, 0, body.length, 'caption');
      const captionArg = /^#([1-9])$/.exec(cap?.inner.trim() || '');
      floats.set(name, {kind, count, body, captionIndex: captionArg ? Number(captionArg[1]) - 1 : -1});
    } else if (!environment && name.startsWith('\\')) {
      const ref = /^([^\\{}#]*)\\(ref|eqref|autoref|pageref)\s*\{([^{}]*#1[^{}]*)\}$/.exec(body);
      if (ref && count === 1) {
        refs.set(name.slice(1), {prefix: ref[1].replace(/~/g, '\u00a0'), kind: ref[2], key: ref[3]});
      } else if (m[1] === 'DeclareMathOperator') {
        math[name] = '\\operatorname' + m[2] + '{' + body + '}';
      } else if (m[1] !== 'providecommand' || !Object.hasOwn(math, name)) {
        // KaTeX infers argument count from consecutive #1, #2, ... placeholders.
        if (!count || body.includes('#' + count)) math[name] = body;
      }
    }
  }
  return {math, floats, refs};
}

function readFloatCall(text, pos, template, limit) {
  const args = [];
  for (let n = 0; n < template.count; n++) {
    while (pos < limit && /\s/.test(text[pos])) pos++;
    const close = findBalancedBrace(text, pos);
    if (close < 0 || close >= limit) return null;
    args.push({innerStart: pos + 1, innerEnd: close, inner: text.slice(pos + 1, close)});
    pos = close + 1;
  }
  // Substitute only in the path and label templates, not recursively in prose.
  const fill = value => value.replace(/#([1-9])/g, (match, n) => args[n - 1]?.inner ?? match);
  const images = extractAllGraphics(template.body).map(img => ({
    path: fill(img.path), options: fill(img.options),
  }));
  return {end: pos, images, label: fill(extractLabel(template.body)), caption: args[template.captionIndex] || null};
}

// Parse simple tabular / tabularx / longtable body into preview rows for visual display.
export function parseTablePreview(raw) {
  const beginM = /\\begin\s*\{(tabular\*?|tabularx|longtable)\}/.exec(raw);
  if (!beginM) return null;
  let pos = beginM.index + beginM[0].length;
  const env = beginM[1];
  // Skip width arg for tabularx / tabular*
  if (env === 'tabularx' || env === 'tabular*') {
    while (pos < raw.length && /\s/.test(raw[pos])) pos++;
    if (raw[pos] === '{') { const c = findBalancedBrace(raw, pos); if (c >= 0) pos = c + 1; }
  }
  // Skip optional [pos]
  while (pos < raw.length && /\s/.test(raw[pos])) pos++;
  if (raw[pos] === '[') { const c = findBalancedBracket(raw, pos); if (c >= 0) pos = c + 1; }
  // Skip column spec {...}
  while (pos < raw.length && /\s/.test(raw[pos])) pos++;
  if (raw[pos] === '{') { const c = findBalancedBrace(raw, pos); if (c >= 0) pos = c + 1; }

  const endIdx = raw.lastIndexOf(`\\end{${env}}`);
  if (endIdx < pos) return null;
  let body = raw.slice(pos, endIdx);
  body = body.split('\n').map(beforeComment).join('\n');
  const headEnd = body.search(/\\(?:midrule|endfirsthead|endhead)\b/);
  const hasHeader = /\\(?:toprule|midrule|hline|endhead|endfirsthead)\b/.test(body);
  const headerRows = headEnd >= 0 ? (body.slice(0, headEnd).match(/\\\\/g) || []).length : 0;
  // Strip longtable header/footer control macros
  body = body.replace(/\\(?:endfirsthead|endhead|endfoot|endlastfoot|hline|toprule|midrule|bottomrule|cline\{[^}]*\}|cmidrule(?:\([^)]*\))?\{[^}]*\}|addlinespace(?:\[[^\]]*\])?|caption\*?\{[^}]*\})/g, '');

  // Split rows on \\ (outside braces)
  const rawRows = [];
  let cur = '', brace = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '\\' && brace === 0) {
      rawRows.push(cur);
      cur = '';
      i++;
      // skip optional [6pt]
      if (body[i + 1] === '[') {
        const c = findBalancedBracket(body, i + 1);
        if (c >= 0) i = c;
      }
      continue;
    }
    if (ch === '\\') { cur += ch + (body[i + 1] || ''); i++; continue; }
    if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    cur += ch;
  }
  if (cur.trim()) rawRows.push(cur);

  const rows = [];
  for (const r of rawRows) {
    const t = r.trim();
    if (!t || /^\\(?:hline|toprule|midrule|bottomrule|label)/.test(t)) continue;
    const cells = [];
    let cell = '', b = 0;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (ch === '\\') { cell += ch + (t[i + 1] || ''); i++; continue; }
      if (ch === '{') b++;
      else if (ch === '}') b = Math.max(0, b - 1);
      if (ch === '&' && b === 0) { cells.push(cell.trim()); cell = ''; continue; }
      cell += ch;
    }
    cells.push(cell.trim());
    if (cells.some(c => c)) rows.push(cells);
  }
  return rows.length ? {rows, hasHeader, headerRows: headerRows || Number(hasHeader)} : null;
}

function parseEnumerateLabel(source, start) {
  while (/\s/.test(source[start] || '')) start++;
  const end = findBalancedBracket(source, start);
  if (end < 0) return '';
  for (let pos = start + 1; pos < end; pos++) {
    const optionStart = pos;
    while (pos < end && source[pos] !== ',') {
      if (source[pos] === '\\') {
        pos += 2;
      } else if (source[pos] === '{') {
        const close = findBalancedBrace(source, pos);
        if (close < 0 || close >= end) return '';
        pos = close + 1;
      } else {
        pos++;
      }
    }
    const match = /^\s*label\s*=\s*(.*?)\s*$/s.exec(source.slice(optionStart, pos));
    if (match) {
      const label = match[1].replace(/^\{([\s\S]*)\}$/, '$1');
      return /^[^\\{}]*\\arabic\*[^\\{}]*$/.test(label) ? label : '';
    }
  }
  return '';
}

function extractAllTopLevelCommandArgs(source, from, to, cmdName) {
  const results = [];
  const re = new RegExp(`\\\\${cmdName}\\*?(?:\\s*\\[[^\\]]*\\])?\\s*\\{`, 'g');
  re.lastIndex = from;
  for (let m; (m = re.exec(source));) {
    if (m.index >= to) break;
    const lineStart = source.lastIndexOf('\n', m.index) + 1;
    const prefix = source.slice(lineStart, m.index);
    if (findUnescapedPercent(prefix) >= 0) continue;
    // Only match top-level declarations (start of line), not definitions inside \newcommand
    if (prefix.trim()) continue;
    const braceOpen = m.index + m[0].length - 1;
    const braceClose = findBalancedBrace(source, braceOpen);
    if (braceClose > braceOpen && braceClose < to) {
      results.push({
        cmdStart: m.index,
        cmdEnd: braceClose + 1,
        innerStart: braceOpen + 1,
        innerEnd: braceClose,
        inner: source.slice(braceOpen + 1, braceClose),
      });
      re.lastIndex = braceClose + 1;
    }
  }
  return results;
}

function normalizeMetaType(cmd) {
  if (cmd === 'title' || cmd === 'subtitle' || cmd === 'author' || cmd === 'date') return cmd;
  if (cmd === 'affil' || cmd === 'address' || cmd === 'institute' || cmd === 'affiliation') return 'affil';
  if (cmd === 'ead' || cmd === 'email') return 'ead';
  return 'note';
}

function isAffiliationKv(inner) {
  return /(?:^|[,;\n])\s*(?:organization|department|addressline|city|state|postcode|postcoe|country)\s*=/i.test(inner);
}

function parseBibItems(source, bodyStart, bodyEnd) {
  const items = [];
  const matches = [];
  const slice = source.slice(bodyStart, bodyEnd);
  const re = /\\bibitem\b/g;
  for (const m of slice.matchAll(re)) {
    const ls = slice.lastIndexOf('\n', m.index) + 1;
    if (findUnescapedPercent(slice.slice(ls, m.index)) >= 0) continue;
    const itemStart = bodyStart + m.index;
    let pos = itemStart + m[0].length;
    while (pos < bodyEnd && /\s/.test(source[pos])) pos++;
    let optLabel = '';
    if (pos < bodyEnd && source[pos] === '[') {
      const bc = findBalancedBracket(source, pos);
      if (bc < 0 || bc >= bodyEnd) continue;
      optLabel = source.slice(pos + 1, bc).trim();
      pos = bc + 1;
      while (pos < bodyEnd && /\s/.test(source[pos])) pos++;
    }
    if (pos >= bodyEnd || source[pos] !== '{') continue;
    const keyClose = findBalancedBrace(source, pos);
    if (keyClose < 0 || keyClose >= bodyEnd) continue;
    const key = source.slice(pos + 1, keyClose).trim();
    matches.push({itemStart, optLabel, key, textStart: keyClose + 1});
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].itemStart : bodyEnd;
    let a = cur.textStart;
    while (a < nextStart && (source[a] === ' ' || source[a] === '\t')) a++;
    if (a < nextStart && source[a] === '\n') {
      a++;
      while (a < nextStart && (source[a] === ' ' || source[a] === '\t')) a++;
    }
    let b = nextStart;
    while (b > a && /\s/.test(source[b - 1])) b--;
    items.push({
      key: cur.key,
      optLabel: cur.optLabel,
      itemStart: cur.itemStart,
      start: a,
      end: b,
      raw: source.slice(a, b),
      dirty: false,
      editedRaw: null,
    });
  }
  return items;
}

function findLastEnvCloseOffset(source, blockStart, blockEnd, env) {
  const esc = env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\\\end\\s*\\{${esc}\\}`, 'g');
  const slice = source.slice(blockStart, blockEnd);
  let last = -1;
  for (const m of slice.matchAll(re)) {
    const ls = slice.lastIndexOf('\n', m.index) + 1;
    if (findUnescapedPercent(slice.slice(ls, m.index)) >= 0) continue;
    last = blockStart + m.index;
  }
  return last;
}

function parseListItems(source, bodyStart, bodyEnd) {
  const items = [];
  const slice = source.slice(bodyStart, bodyEnd);
  const re = /\\item\b(?:\s*\[([^\]]*)\])?/g;
  const matches = [];
  for (const m of slice.matchAll(re)) {
    const ls = slice.lastIndexOf('\n', m.index) + 1;
    if (findUnescapedPercent(slice.slice(ls, m.index)) >= 0) continue;
    matches.push(m);
  }
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const textStart = bodyStart + m.index + m[0].length;
    const nextStart = i + 1 < matches.length ? bodyStart + matches[i + 1].index : bodyEnd;
    let a = textStart;
    while (a < nextStart && (source[a] === ' ' || source[a] === '\t')) a++;
    let b = nextStart;
    while (b > a && /\s/.test(source[b - 1])) b--;
    items.push({
      label: m[1] || '',
      start: a,
      end: b,
      raw: source.slice(a, b),
    });
  }
  return items;
}

export function parseLatexBlocks(source, definitions = parseRichDefinitions(String(source || ''))) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  const lines = lineOffsets(text);
  const blocks = [];
  let nextId = 1, front = false, inAbstract = false;
  const pushBlock = block => {
    blocks.push({id: 'b' + (nextId++), dirty: false, deleted: false, editedRaw: null, front, inAbstract, ...block});
  };

  const {start: docLineIdx, end: bodyEndLine} = documentBounds(lines);
  const bodyStartLine = docLineIdx + 1;
  if (docLineIdx >= 0) {
    // Check for top-level \title, \subtitle, \author, \affil, \address, \affiliation in preamble
    const preambleEnd = lines[docLineIdx].start;
    const metaNames = ['title', 'subtitle', 'author', 'affil', 'address', 'institute', 'affiliation'];
    const metaBlocks = [];
    for (const name of metaNames) {
      for (const found of extractAllTopLevelCommandArgs(text, 0, preambleEnd, name)) {
        if (found.inner.trim()) metaBlocks.push({name, ...found});
      }
    }
    metaBlocks.sort((a, b) => a.cmdStart - b.cmdStart);
    const firstMetaStart = metaBlocks.length ? metaBlocks[0].cmdStart : preambleEnd;
    // Trim trailing whitespace before firstMetaStart
    let preEnd = firstMetaStart;
    while (preEnd > 0 && text[preEnd - 1] === '\n') preEnd--;
    if (preEnd > 0) {
      pushBlock({
        kind: 'preamble',
        start: 0,
        end: preEnd,
        raw: text.slice(0, preEnd),
        lineCount: text.slice(0, preEnd).split('\n').length,
      });
    }
    for (const meta of metaBlocks) {
      const metaType = meta.name === 'affiliation' && isAffiliationKv(meta.inner)
        ? 'affil-kv'
        : normalizeMetaType(meta.name);
      pushBlock({
        kind: 'meta',
        metaType,
        start: meta.innerStart,
        end: meta.innerEnd,
        outerStart: meta.cmdStart,
        outerEnd: meta.cmdEnd,
        raw: meta.inner,
      });
    }
  }

  // Body scanner (offset-based across lines[bodyStartLine .. bodyEndLine - 1])
  let abstractEnv = '';
  let i = bodyStartLine;
  const bodyEndOffset = lines[bodyEndLine]?.start ?? text.length;
  let proseStart = -1, proseEnd = -1;
  const flushProse = () => {
    if (proseStart >= 0 && proseEnd > proseStart) {
      const raw = text.slice(proseStart, proseEnd);
      if (raw.trim()) {
        pushBlock({
          kind: 'paragraph',
          inAbstract,
          start: proseStart,
          end: proseEnd,
          raw,
        });
      }
    }
    proseStart = proseEnd = -1;
  };

  // Track line index from char offset
  const lineIndexForOffset = off => {
    let lo = 0, hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid].start <= off) lo = mid; else hi = mid - 1;
    }
    return lo;
  };

  // A heading and the next object need not start on separate lines.
  // Resume at the exact source offset rather than skipping the line's tail.
  let resume = -1;
  function finishDisplay(end) {
    i = lineIndexForOffset(end - 1);
    const tail = text.slice(end, lines[i].end);
    const prefix = tail.match(/^(?:[ \t]*\\label\s*\{[^}]+\})*[ \t]*/)[0];
    const next = tail.slice(prefix.length);
    if (HEADING_RE.test(next) || /^(?:\\begin\s*\{|\\\[|\$\$)/.test(next)) {
      resume = end + prefix.length;
      return resume;
    }
    return lines[i++].end;
  }

  while (i < bodyEndLine) {
    const line = resume > lines[i].start
      ? {start: resume, end: lines[i].end, text: text.slice(resume, lines[i].end)} : lines[i];
    resume = -1;
    const trimmed = line.text.trim();
    const pct = findUnescapedPercent(line.text);
    const codeEnd = pct >= 0 ? line.start + pct : line.end;
    const code = text.slice(line.start, codeEnd).trim();

    if (!trimmed) {
      flushProse();
      i++;
      continue;
    }

    if (trimmed.startsWith('%')) {
      flushProse();
      const cStart = line.start;
      let j = i;
      while (j + 1 < bodyEndLine && lines[j + 1].text.trim().startsWith('%')) j++;
      const cEnd = lines[j].end;
      pushBlock({kind: 'comment', start: cStart, end: cEnd, raw: text.slice(cStart, cEnd)});
      i = j + 1;
      continue;
    }

    // \begin{abstract} ... \end{abstract} (also supports single-line and inline start/end)
    const absBeginM = /^\\begin\s*\{(abstract\*?|cabstract|eabstract|IEEEabstract)\}/.exec(code);
    if (absBeginM) {
      flushProse();
      const env = absBeginM[1];
      const envPos = line.start + line.text.indexOf('\\begin');
      let afterOpen = text.indexOf('}', envPos) + 1;
      while (afterOpen < codeEnd && (text[afterOpen] === ' ' || text[afterOpen] === '\t')) afterOpen++;
      if (afterOpen < codeEnd && text[afterOpen] === '[') {
        const bc = findBalancedBracket(text, afterOpen);
        if (bc >= 0 && bc < codeEnd) afterOpen = bc + 1;
      }
      pushBlock({
        kind: 'abstract-banner',
        env,
        start: line.start,
        end: afterOpen,
        raw: text.slice(line.start, afterOpen),
        editable: false,
      });
      const rest = text.slice(afterOpen, codeEnd);
      const escEnv = env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const sameLineEnd = new RegExp(`\\\\end\\s*\\{${escEnv}\\}`).exec(rest);
      if (sameLineEnd) {
        let a = afterOpen;
        let b = afterOpen + sameLineEnd.index;
        while (a < b && /\s/.test(text[a])) a++;
        while (b > a && /\s/.test(text[b - 1])) b--;
        if (b > a) {
          const inner = text.slice(a, b);
          const innerInp = INPUT_RE.exec(inner);
          if (innerInp) {
            pushBlock({kind: 'input', cmd: innerInp[1], target: innerInp[2].trim(), start: a, end: b, raw: inner});
          } else {
            pushBlock({kind: 'paragraph', inAbstract: true, start: a, end: b, raw: inner});
          }
        }
        inAbstract = false;
        abstractEnv = '';
      } else {
        inAbstract = true;
        abstractEnv = env;
        if (rest.trim()) {
          let a = afterOpen;
          while (a < codeEnd && /\s/.test(text[a])) a++;
          proseStart = a;
          proseEnd = line.end;
        }
      }
      i++;
      continue;
    }

    const absEndM = /^\\end\s*\{(abstract\*?|cabstract|eabstract|IEEEabstract)\}\s*$/.exec(code);
    if (absEndM) {
      flushProse();
      inAbstract = false;
      abstractEnv = '';
      i++;
      continue;
    }

    if (inAbstract && abstractEnv) {
      const escEnv = abstractEnv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const inlineEndM = new RegExp(`\\\\end\\s*\\{${escEnv}\\}`).exec(text.slice(line.start, codeEnd));
      if (inlineEndM && inlineEndM.index > 0) {
        let b = line.start + inlineEndM.index;
        while (b > line.start && /\s/.test(text[b - 1])) b--;
        if (proseStart < 0) proseStart = line.start;
        proseEnd = b;
        flushProse();
        inAbstract = false;
        abstractEnv = '';
        i++;
        continue;
      }
    }

    // Body metadata commands (\title, \author, \affiliation, \ead, \cortext, \keywords, \abstract{...}, etc.)
    if (BODY_META_CMD_RE.test(code)) {
      let cursor = line.start;
      let matchedAny = false;
      let lastEnd = line.start;
      while (cursor < bodyEndOffset) {
        const curLineIdx = lineIndexForOffset(cursor);
        const curLine = lines[curLineIdx];
        const curPct = findUnescapedPercent(curLine.text);
        const curCodeEnd = curPct >= 0 ? curLine.start + curPct : curLine.end;
        while (cursor < curCodeEnd && (text[cursor] === ' ' || text[cursor] === '\t')) cursor++;
        if (cursor >= curCodeEnd) break;
        const sub = text.slice(cursor, curCodeEnd);
        const mm = BODY_META_CMD_RE.exec(sub);
        if (!mm) break;
        const cmd = mm[1];
        let pos = cursor + mm[0].length;
        let optArg = '';
        while (pos < bodyEndOffset) {
          let ws = pos;
          while (ws < bodyEndOffset && /\s/.test(text[ws])) ws++;
          if (text[ws] === '[') {
            const bc = findBalancedBracket(text, ws);
            if (bc < 0 || bc >= bodyEndOffset) break;
            optArg = text.slice(ws + 1, bc).trim();
            pos = bc + 1;
          } else {
            pos = ws;
            break;
          }
        }
        if (pos >= bodyEndOffset || text[pos] !== '{') break;
        const braceClose = findBalancedBrace(text, pos);
        if (braceClose < 0 || braceClose >= bodyEndOffset) break;
        if (!matchedAny) flushProse();
        const inner = text.slice(pos + 1, braceClose);
        if (cmd === 'abstract') {
          pushBlock({kind: 'abstract-banner', env: 'abstract', start: cursor, end: pos + 1, raw: text.slice(cursor, pos + 1), editable: false});
          if (inner.trim()) {
            pushBlock({kind: 'paragraph', inAbstract: true, argument: true, start: pos + 1, end: braceClose, raw: inner});
          }
        } else if (cmd === 'keywords' || cmd === 'keyword') {
          if (inner.trim()) {
            pushBlock({
              kind: 'keywords',
              env: cmd,
              start: pos + 1,
              end: braceClose,
              outerStart: cursor,
              outerEnd: braceClose + 1,
              raw: inner,
            });
          }
        } else if (inner.trim()) {
          const metaType = cmd === 'affiliation' && isAffiliationKv(inner)
            ? 'affil-kv'
            : normalizeMetaType(cmd);
          pushBlock({
            kind: 'meta',
            metaType,
            optArg,
            start: pos + 1,
            end: braceClose,
            outerStart: cursor,
            outerEnd: braceClose + 1,
            raw: inner,
          });
        }
        matchedAny = true;
        cursor = braceClose + 1;
        lastEnd = braceClose + 1;
      }
      if (matchedAny) {
        i = lineIndexForOffset(lastEnd - 1) + 1;
        continue;
      }
    }

    // Display math via \[ ... \] or $$ ... $$
    if (/^(?:\\\[|\$\$)/.test(code)) {
      flushProse();
      const delim = code.startsWith('\\[') ? '\\]' : '$$';
      const openPos = line.start + line.text.indexOf(code.startsWith('\\[') ? '\\[' : '$$');
      const closePos = text.indexOf(delim, openPos + 2);
      if (closePos >= 0 && closePos < bodyEndOffset) {
        const endOff = closePos + 2;
        const blockEnd = finishDisplay(endOff);
        const raw = text.slice(line.start, blockEnd);
        pushBlock({
          kind: 'math',
          env: delim === '\\]' ? '\\[\\]' : '$$',
          label: extractLabel(raw),
          start: line.start,
          end: blockEnd,
          raw,
        });
        continue;
      }
    }

    // Standalone graphics and author-defined figure commands, including
    // multi-line calls with nested braces in their captions.
    const command = /^\\[a-zA-Z@]+/.exec(code)?.[0];
    const template = definitions.floats.get(command);
    if (template || command === '\\includegraphics') {
      const start = line.start + line.text.indexOf(command);
      const call = template
        ? readFloatCall(text, start + command.length, template, bodyEndOffset)
        : extractCommandArg(text, start, bodyEndOffset, 'includegraphics');
      const end = call?.end ?? call?.cmdEnd;
      if (end && (template || call.cmdStart === start)) {
        flushProse();
        const raw = text.slice(start, end);
        pushBlock({
          kind: template?.kind || 'figure', env: command.slice(1), start, end, raw,
          label: call.label || '', images: call.images || extractAllGraphics(raw),
          caption: call.caption || null,
        });
        i = lineIndexForOffset(end - 1);
        if (beforeComment(text.slice(end, lines[i].end)).trim()) resume = end;
        else i++;
        continue;
      }
    }

    // \begin{env} (including \noindent\begin{tabularx})
    const beginM = /^(?:\\noindent\s*)?\\begin\s*\{([^}]+)\}/.exec(code);
    if (beginM) {
      const env = beginM[1];
      if (WRAPPER_ENVS.has(env) && !ABSTRACT_ENVS.has(env) && /^(?:\\noindent\s*)?\\begin\s*\{[^}]+\}\s*$/.test(code)) {
        flushProse();
        if (env === 'frontmatter' || env === 'titlepage') front = true;
        i++;
        continue;
      }
      const envPos = line.start + line.text.indexOf('\\begin');
      const endOff = findMatchingEnvEnd(text, envPos, env);
      if (endOff > envPos) {
        flushProse();
        const blockEnd = finishDisplay(endOff);
        const raw = text.slice(line.start, blockEnd);
        const wrapper = definitions.floats.get(env);
        const call = wrapper && readFloatCall(text, text.indexOf('}', envPos) + 1, wrapper, endOff);
        if (call) {
          pushBlock({
            kind: wrapper.kind, env, start: line.start, end: blockEnd, raw,
            label: call.label || extractLabel(raw),
            caption: call.caption || extractCommandArg(text, line.start, blockEnd, 'caption'),
            images: [...call.images, ...extractAllGraphics(raw)],
            previewRows: wrapper.kind === 'table' ? parseTablePreview(raw) : undefined,
          });
        } else if (DISPLAY_MATH_ENVS.has(env)) {
          pushBlock({kind: 'math', env, label: extractLabel(raw), start: line.start, end: blockEnd, raw});
        } else if (FIGURE_ENVS.has(env)) {
          const cap = extractCommandArg(text, line.start, blockEnd, 'caption');
          pushBlock({
            kind: 'figure', env,
            images: extractAllGraphics(raw),
            label: extractLabel(raw),
            caption: cap,
            start: line.start, end: blockEnd, raw,
          });
        } else if (TABLE_ENVS.has(env)) {
          const cap = extractCommandArg(text, line.start, blockEnd, 'caption');
          pushBlock({
            kind: 'table', env,
            label: extractLabel(raw),
            caption: cap,
            previewRows: parseTablePreview(raw),
            start: line.start, end: blockEnd, raw,
          });
        } else if (LIST_ENVS.has(env)) {
          const openEnd = text.indexOf('}', envPos) + 1;
          const closeStart = findLastEnvCloseOffset(text, line.start, blockEnd, env);
          const items = closeStart > openEnd ? parseListItems(text, openEnd, closeStart) : [];
          const labelPattern = env === 'enumerate' ? parseEnumerateLabel(text, openEnd) : '';
          pushBlock({kind: 'list', env, items, labelPattern, start: line.start, end: blockEnd, raw});
        } else if (KEYWORD_ENVS.has(env)) {
          let openEnd = text.indexOf('}', envPos) + 1;
          while (openEnd < blockEnd && /\s/.test(text[openEnd])) openEnd++;
          if (openEnd < blockEnd && text[openEnd] === '[') {
            const bc = findBalancedBracket(text, openEnd);
            if (bc >= 0 && bc < blockEnd) openEnd = bc + 1;
          }
          const closeStart = findLastEnvCloseOffset(text, line.start, blockEnd, env);
          let a = openEnd;
          let b = closeStart >= openEnd ? closeStart : blockEnd;
          while (a < b && /\s/.test(text[a])) a++;
          while (b > a && /\s/.test(text[b - 1])) b--;
          pushBlock({
            kind: 'keywords',
            env,
            start: a,
            end: b,
            outerStart: line.start,
            outerEnd: blockEnd,
            raw: text.slice(a, b),
          });
        } else if (env === 'thebibliography') {
          let openEnd = text.indexOf('}', envPos) + 1;
          // Skip required width arg {9} or {99}
          while (openEnd < blockEnd && /\s/.test(text[openEnd])) openEnd++;
          if (openEnd < blockEnd && text[openEnd] === '{') {
            const wc = findBalancedBrace(text, openEnd);
            if (wc >= 0 && wc < blockEnd) openEnd = wc + 1;
          }
          const closeStart = findLastEnvCloseOffset(text, line.start, blockEnd, env);
          const items = closeStart > openEnd ? parseBibItems(text, openEnd, closeStart) : [];
          pushBlock({
            kind: 'bibliography',
            env,
            items,
            start: line.start,
            end: blockEnd,
            raw,
          });
        } else {
          pushBlock({kind: 'raw', env, start: line.start, end: blockEnd, raw});
        }
        continue;
      }
    }
    if (/^\\end\s*\{([^}]+)\}\s*$/.test(code)) {
      const env = /^\\end\s*\{([^}]+)\}/.exec(code)[1];
      if (WRAPPER_ENVS.has(env)) {
        flushProse();
        if (env === 'frontmatter' || env === 'titlepage') front = false;
        i++;
        continue;
      }
    }

    const heading = HEADING_RE.exec(code);
    if (heading) {
      const cursor = line.start + line.text.indexOf('\\');
      const open = cursor + heading[0].length - 1;
      const close = findBalancedBrace(text, open);
      if (close >= 0 && close < bodyEndOffset) {
        flushProse();
        i = lineIndexForOffset(close);
        const tail = beforeComment(text.slice(close + 1, lines[i].end));
        const label = /^[ \t]*\\label\s*\{([^}]+)\}/.exec(tail);
        const outerEnd = close + 1 + (label?.[0].length ?? 0);
        pushBlock({
          kind: 'heading', cmd: heading[1], starred: heading[2] === '*',
          level: HEADING_LEVEL[heading[1]] || 1, label: label?.[1].trim() ?? '',
          start: open + 1, end: close, outerStart: cursor, outerEnd,
          raw: text.slice(open + 1, close),
        });
        const remaining = tail.slice(outerEnd - close - 1);
        if (remaining.trim()) resume = outerEnd + remaining.search(/\S/);
        else i++;
        continue;
      }
    }

    // \bibliography{...} / \printbibliography
    const bibRefM = BIB_REF_RE.exec(code);
    if (bibRefM) {
      flushProse();
      let target = '';
      if (bibRefM[1] === 'bibliography') {
        const argM = /^\\bibliography\s*\{([^}]+)\}/.exec(code);
        if (argM) target = argM[1].trim();
      }
      pushBlock({kind: 'bib-ref', cmd: bibRefM[1], target, start: line.start, end: line.end, raw: line.text});
      i++;
      continue;
    }

    // \input / \include / \subfile
    const inpM = INPUT_RE.exec(code);
    if (inpM) {
      flushProse();
      pushBlock({kind: 'input', cmd: inpM[1], target: inpM[2].trim(), start: line.start, end: line.end, raw: line.text});
      i++;
      continue;
    }

    // A standalone label still belongs to the preceding heading or display,
    // even if a blank line separates them. The label is not editable prose.
    const labelLine = /^\\label\s*\{([^}]+)\}\s*$/.exec(code);
    if (labelLine) {
      flushProse();
      const last = blocks.at(-1);
      const owner = last?.kind === 'comment' ? blocks.findLast(b => b.kind !== 'comment') : last;
      if (owner && ['heading', 'figure', 'table', 'math'].includes(owner.kind)) {
        owner.label ||= labelLine[1].trim();
        owner.outerEnd = last.outerEnd = line.end;
        if (last !== owner) last.labelFor = owner.id;
        i++;
        continue;
      }
    }

    // Standalone structural / layout commands (\maketitle, \FloatBarrier, \small, \setlength, etc.)
    if ((STANDALONE_SIZE_LAYOUT_RE.test(code) || STRUCTURAL_STANDALONE_RE.test(code))
        && !/\\(?:textbf|textit|emph|underline|texttt|cite|ref|eqref|href|url|textcolor)\b/.test(code)) {
      flushProse();
      pushBlock({kind: 'raw', subtle: SUBTLE_STRUCTURAL_RE.test(code), start: line.start, end: line.end, raw: line.text});
      i++;
      continue;
    }

    // Otherwise: prose line! Accumulate into current paragraph block
    if (proseStart < 0) proseStart = line.start;
    proseEnd = line.end;
    i++;
  }
  flushProse();

  // Assign human-readable hierarchical display numbers to non-starred headings
  let c1 = 0, c2 = 0, c3 = 0;
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];
  for (const b of blocks) {
    if (b.kind !== 'heading' || b.starred) continue;
    if (b.level === 1) { c1++; c2 = 0; c3 = 0; b.displayNum = ROMAN[c1] || String(c1); }
    else if (b.level === 2) { c2++; c3 = 0; b.displayNum = String.fromCharCode(64 + ((c2 - 1) % 26) + 1); }
    else if (b.level === 3) { c3++; b.displayNum = String(c3); }
  }

  return blocks;
}

// =========================================================================
// Inline LaTeX Tokenizer (for rendering editable paragraph / caption / heading)
// =========================================================================

const INLINE_LINK_RE = /^\\(cite|citep|citet|ref|eqref|autoref|pageref)\*?(?:\[[^\]]*\])*\{([^{}\n]+)\}/;
const INLINE_FMT_RE = /^\\(textbf|textit|emph|texttt|underline)\{/;
const INLINE_GENERIC_CMD_RE = /^\\([a-zA-Z@]+\*?)(?:\[[^\]]*\])*/;
const INLINE_ESCAPES = {'%': '%', '&': '&', '_': '_', '#': '#', '$': '$', '{': '{', '}': '}'};
const STYLED_GROUP_START_RE = /^\s*\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|bfseries|mdseries|itshape|slshape|scshape|upshape|rmfamily|sffamily|ttfamily|bf|it|rm|sf|tt|sc|em|centering|raggedright|raggedleft|color\s*(?:\[[^\]]*\])?\s*\{[^}]*\})\b/;

function stripLeadingStyleSwitches(str) {
  let s = String(str || '');
  for (;;) {
    const prev = s;
    s = s.replace(/^\s*\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|bfseries|mdseries|itshape|slshape|scshape|upshape|rmfamily|sffamily|ttfamily|bf|it|rm|sf|tt|sc|em|centering|raggedright|raggedleft|noindent)\b\s*/, '');
    s = s.replace(/^\s*\\color\s*(?:\[[^\]]*\])?\s*\{[^}]*\}\s*/, '');
    if (s === prev) break;
  }
  const pbM = /^\\parbox\s*(?:\[[^\]]*\]\s*)*\{/.exec(s);
  if (pbM) {
    const wClose = findBalancedBrace(s, pbM[0].length - 1);
    if (wClose > 0) {
      let p = wClose + 1;
      while (p < s.length && /\s/.test(s[p])) p++;
      if (s[p] === '{') {
        const cClose = findBalancedBrace(s, p);
        if (cClose > p && !s.slice(cClose + 1).trim()) {
          return stripLeadingStyleSwitches(s.slice(p + 1, cClose));
        }
      }
    }
  }
  const mbM = /^\\(?:mbox|makebox(?:\[[^\]]*\])*)\s*\{/.exec(s);
  if (mbM) {
    const cClose = findBalancedBrace(s, mbM[0].length - 1);
    if (cClose > 0 && !s.slice(cClose + 1).trim()) {
      return stripLeadingStyleSwitches(s.slice(mbM[0].length, cClose));
    }
  }
  return s.trim();
}

export function tokenizeInlineLatex(raw) {
  const tokens = [];
  // Keep the exact spelling of visually equivalent forms (---, \ldots,
  // indentation after a newline, etc.) when nearby prose is edited.
  const pushText = (value, end = i + value.length) => {
    const spelling = raw.slice(i, end);
    const prev = tokens.at(-1);
    if (value !== spelling) tokens.push({type: 'text', text: value, spelling});
    else if (prev?.type === 'text' && !prev.spelling) prev.text += value;
    else tokens.push({type: 'text', text: value});
  };
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i];
    // Inline comment inside paragraph: preserve as raw comment chip
    if (ch === '%' && (i === 0 || raw[i - 1] !== '\\')) {
      const nl = raw.indexOf('\n', i);
      const end = nl < 0 ? len : nl;
      tokens.push({type: 'comment', tex: raw.slice(i, end)});
      i = end;
      continue;
    }
    // Single newline inside multi-line prose paragraph -> smart join space (no extra space between CJK)
    if (ch === '\n') {
      const prev = tokens.at(-1);
      const prevCh = prev?.type === 'text' ? Array.from(prev.text).at(-1) || '' : '';
      let j = i + 1;
      while (j < len && (raw[j] === ' ' || raw[j] === '\t')) j++;
      const nextCh = raw[j] || '';
      const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？；：、（）【】《》“”‘’]/u;
      pushText(prevCh && nextCh && !(cjk.test(prevCh) && cjk.test(nextCh)) ? ' ' : '', j);
      i = j;
      continue;
    }
    // Styled TeX brace group like {\LARGE Title} or {\large\color{muted}Subtitle}
    if (ch === '{') {
      const close = findBalancedBrace(raw, i);
      if (close > i) {
        const inner = raw.slice(i + 1, close);
        if (STYLED_GROUP_START_RE.test(inner)) {
          const display = stripLeadingStyleSwitches(inner);
          if (display) {
            tokens.push({type: 'macro', tex: raw.slice(i, close + 1), name: '__styled_group__', args: [display]});
            i = close + 1;
            continue;
          }
        }
      }
    }
    // Non-breaking space ~ -> visual NBSP (\u00A0) so it round-trips back to ~
    if (ch === '~') {
      pushText('\u00A0');
      i++;
      continue;
    }
    // En-dash / Em-dash in plain prose
    if (ch === '-' && raw[i + 1] === '-') {
      if (raw[i + 2] === '-') { pushText('—', i + 3); i += 3; continue; }
      pushText('–', i + 2); i += 2; continue;
    }
    // Inline math $...$
    if (ch === '$' && raw[i + 1] !== '$') {
      let j = i + 1;
      while (j < len) {
        if (raw[j] === '\\') { j += 2; continue; }
        if (raw[j] === '$') break;
        j++;
      }
      if (j < len && raw[j] === '$') {
        tokens.push({type: 'math', tex: raw.slice(i, j + 1), inner: raw.slice(i + 1, j)});
        i = j + 1;
        continue;
      }
    }
    // Inline math \( ... \)
    if (ch === '\\' && raw[i + 1] === '(') {
      const end = raw.indexOf('\\)', i + 2);
      if (end >= 0) {
        tokens.push({type: 'math', tex: raw.slice(i, end + 2), inner: raw.slice(i + 2, end)});
        i = end + 2;
        continue;
      }
    }
    // Explicit line break \\ or \\[6pt] or \\*[6pt]
    if (ch === '\\' && raw[i + 1] === '\\') {
      let end = i + 2;
      if (raw[end] === '*') end++;
      let ws = end;
      while (ws < len && (raw[ws] === ' ' || raw[ws] === '\t')) ws++;
      if (raw[ws] === '[') {
        const bc = findBalancedBracket(raw, ws);
        if (bc > ws) end = bc + 1;
      }
      tokens.push({type: 'macro', name: 'linebreak', tex: raw.slice(i, end), label: '↵'});
      i = end;
      continue;
    }
    // Escaped single-char literals: \%, \&, \_, \#, \$, \{, \}
    if (ch === '\\' && i + 1 < len && Object.hasOwn(INLINE_ESCAPES, raw[i + 1])) {
      pushText(INLINE_ESCAPES[raw[i + 1]], i + 2);
      i += 2;
      continue;
    }
    // Thin/explicit spaces \, \; \: \! \
    if (ch === '\\' && i + 1 < len && ',;:! '.includes(raw[i + 1])) {
      tokens.push({type: 'macro', tex: raw.slice(i, i + 2), label: ' '});
      i += 2;
      continue;
    }
    // \cite / \ref / \eqref
    if (ch === '\\') {
      const rest = raw.slice(i);
      const umlaut = /^\\\"(?:\{([a-zA-Z])\}|([a-zA-Z]))/.exec(rest);
      if (umlaut) {
        const end = i + umlaut[0].length;
        pushText(((umlaut[1] || umlaut[2]) + '\u0308').normalize('NFC'), end);
        i = end;
        continue;
      }
      const lm = INLINE_LINK_RE.exec(rest);
      if (lm) {
        tokens.push({type: 'link', kind: lm[1], keys: lm[2].trim(), tex: lm[0]});
        i += lm[0].length;
        continue;
      }
      // Inline formatting (\textbf, \emph, \textit, \texttt, \underline)
      const fm = INLINE_FMT_RE.exec(rest);
      if (fm) {
        const openIdx = i + fm[0].length - 1;
        const closeIdx = findBalancedBrace(raw, openIdx);
        if (closeIdx > openIdx) {
          const innerRaw = raw.slice(openIdx + 1, closeIdx);
          tokens.push({
            type: 'format',
            cmd: fm[1],
            tex: raw.slice(i, closeIdx + 1),
            children: tokenizeInlineLatex(innerRaw),
          });
          i = closeIdx + 1;
          continue;
        }
      }
      // Author notes are single editable units. Preserve \thanks, optional
      // numbers and spacing, and leave any following brace group alone.
      const note = /^\\(?:footnote|thanks)\s*(?:\[([^\]]*)\]\s*)?\{/.exec(rest);
      if (note) {
        const start = i + note[0].length;
        const close = findBalancedBrace(raw, start - 1);
        if (close >= start) {
          tokens.push({type: 'footnote', tex: raw.slice(i, close + 1), inner: raw.slice(start, close),
            prefix: note[0], number: note[1]});
          i = close + 1;
          continue;
        }
      }
      // Generic command with brace args (e.g. \SI{10}{m/s}, \ce{H2O}, \url{...})
      const gm = INLINE_GENERIC_CMD_RE.exec(rest);
      if (gm) {
        const name = gm[1];
        let end = i + gm[0].length;
        const args = [];
        while (end < len && raw[end] === '{') {
          const close = findBalancedBrace(raw, end);
          if (close < 0) break;
          args.push(raw.slice(end + 1, close));
          end = close + 1;
        }
        const tex = raw.slice(i, end);
        if (name === 'textdegree') { pushText('°', end); i = end; continue; }
        if (name === 'dots' || name === 'ldots') { pushText('…', end); i = end; continue; }
        tokens.push({type: 'macro', tex, name, args});
        i = end;
        continue;
      }
      // Unknown 2-char escape (like \\)
      if (i + 1 < len) {
        tokens.push({type: 'macro', tex: raw.slice(i, i + 2)});
        i += 2;
        continue;
      }
    }
    pushText(ch);
    i++;
  }
  return tokens;
}

export function escapeLatexProseText(text) {
  return String(text || '')
    .replace(/\u200b/g, '')
    .replace(/\u00a0/g, '~')
    .replace(/[\\{}%$&#_^]/g, ch => ({
      '\\': '\\textbackslash{}',
      '{': '\\{',
      '}': '\\}',
      '%': '\\%',
      '$': '\\$',
      '&': '\\&',
      '#': '\\#',
      '_': '\\_',
      '^': '\\textasciicircum{}',
    }[ch]));
}

// Re-split an edited prose paragraph into one-sentence-per-line when the original paragraph used it.
export function formatEditedParagraph(latex, keepOneSentencePerLine = false) {
  const clean = latex.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();
  if (!keepOneSentencePerLine || !clean) return clean;
  return splitLatexSentences(clean, false).join('\n');
}

// =========================================================================
// Lossless Patch Assembler: untouched regions copy verbatim from `source`!
// =========================================================================

// Visible neighbours can have invisible TeX between them. A paragraph belongs
// outside a heading's label, caption, template fields and closing environment.
export function paragraphSlots(source, blocks, visible) {
  const lines = lineOffsets(source);
  const bounds = documentBounds(lines);
  const start = lines[bounds.start]?.end ?? 0;
  const end = lines[bounds.end]?.start ?? source.length;
  const slots = [];
  let left = null, first = 0;
  for (let i = 0; i <= blocks.length; i++) {
    const right = blocks[i];
    if (right && (right.deleted || !visible(right))) continue;
    const lo = Math.max(start, left?.outerEnd ?? left?.end ?? 0);
    const hi = right?.outerStart ?? right?.start ?? end;
    const protectedField = right && (right.kind === 'preamble' || right.kind === 'meta'
      || right.kind === 'abstract-banner' || right.kind === 'keywords' || right.argument
      || (right.front && !right.inAbstract) || (right.subtle && /^\\label\b/.test(right.raw.trim())));
    if (!protectedField && lo <= hi && hi <= end) {
      const between = source.slice(lo, hi);
      // Keep an end-of-line comment with the command it annotates. A closing
      // wrapper (including an abstract) stays on the left of the new prose.
      const comment = between.match(/^[ \t]*%[^\n]*/)?.[0] ?? '';
      const tail = between.slice(comment.length);
      const outside = !left || left.kind === 'preamble' || left.kind === 'meta'
        || /\\end\s*\{|\\maketitle\b|\\label\s*\{|^\s*\}/.test(tail);
      const opening = tail.search(/^[ \t]*\\begin\s*\{/m);
      let offset = lo + comment.length;
      if (outside) offset = opening < 0 ? hi : offset + opening;
      if (right?.inserted) offset = hi;
      else if (left?.inserted && !outside) offset = lo;
      let index = i;
      while (index > first && (blocks[index - 1].outerStart ?? blocks[index - 1].start) >= offset) index--;
      slots.push({index, left, right, offset, inAbstract: !!right?.inAbstract});
    }
    left = right;
    first = i + 1;
  }
  return slots;
}

// Supply only missing line breaks. Several inserted blocks may share an
// original coordinate and must be emitted together in visual order.
export function insertionPadding(source, offset) {
  function missing(step) {
    let n = 2;
    for (let i = offset + (step < 0 ? -1 : 0); n && i >= 0 && i < source.length; i += step) {
      if (source[i] === '\n') n--;
      else if (!/[ \t]/.test(source[i])) break;
    }
    return '\n'.repeat(n);
  }
  return {before: offset ? missing(-1) : '', after: offset < source.length ? missing(1) : ''};
}

export function blockChanges(block) {
  if (block.inserted && !(block.editedRaw ?? '').trim()) return [];
  if (block.deleted || block.inserted) return [block];
  if (block.dirty && block.editedRaw != null && block.editedRaw !== block.raw) return [block];
  const cap = block.caption;
  if (cap?.dirty && cap.editedInner != null && cap.editedInner !== cap.inner) return [cap];
  return block.items?.filter(item => item.dirty && item.editedRaw != null && item.editedRaw !== item.raw) ?? [];
}

// Keep the editor's choice of occurrence if several phrases read identically.
// If a change crosses a TeX grouping boundary, refine the actual serialized
// result instead. Only use offsets that reproduce the patch byte for byte.
function inlineEdits(raw, text, track) {
  if (track) {
    const edits = [];
    let pos = 0;
    for (const op of diffUnits(track.baseline, track.current)) {
      const part = serializeUnitsToLatex(op.units);
      if (op.op === 'added') {
        const previous = edits.at(-1);
        if (previous && previous.end === pos) previous.text += part;
        else edits.push({start: pos, end: pos, text: part});
      } else {
        if (op.op === 'deleted') edits.push({start: pos, end: pos + part.length, text: ''});
        pos += part.length;
      }
    }
    const splitsWord = i => /[A-Za-z0-9]/.test(raw[i - 1] || '') && /[A-Za-z0-9]/.test(raw[i] || '');
    if (pos === raw.length && !edits.some(e => splitsWord(e.start) || splitsWord(e.end))
        && applyEdits(raw, edits) === text) return edits;
  }
  return textEdits(raw, text);
}

export function sourceEdits(source, blocks, tracks) {
  const patches = [], insertions = new Map();
  for (const [index, b] of blocks.entries()) {
    for (const target of blockChanges(b)) {
      if (b.deleted) {
        if (b.start >= b.end) continue;
        const previous = blocks[index - 1];
        if (previous?.kind === 'paragraph' && previous.end <= b.start && !source.slice(previous.end, b.start).trim()) {
          patches.push({start: previous.end, end: b.end, text: ''});
          continue;
        }
        let end = b.end;
        while (source[end] === ' ' || source[end] === '\t') end++;
        if (source[end] === '\n') end++;
        if (source[end] === '\n') end++;
        patches.push({start: b.start, end, text: ''});
      } else if (b.inserted) {
        const body = (b.editedRaw ?? b.raw ?? '').trim();
        const same = insertions.get(b.start);
        if (same) same.text += '\n\n' + body;
        else {
          const patch = {start: b.start, end: b.start, text: body};
          insertions.set(b.start, patch);
          patches.push(patch);
        }
      } else {
        const caption = target === b.caption;
        const start = caption ? target.innerStart : target.start;
        const end = caption ? target.innerEnd : target.end;
        const text = caption ? target.editedInner : target.editedRaw;
        if (!tracks) patches.push({start, end, text});
        else for (const edit of inlineEdits(source.slice(start, end), text, tracks.get(target))) {
          patches.push({start: start + edit.start, end: start + edit.end, text: edit.text});
        }
      }
    }
  }
  for (const patch of insertions.values()) {
    const {before, after} = insertionPadding(source, patch.start);
    patch.text = before + patch.text + after;
  }
  patches.sort((a, b) => a.start - b.start || a.end - b.end);
  const ordered = [];
  for (const patch of patches) {
    const last = ordered.at(-1);
    if (last && last.start === last.end && last.start === patch.start && patch.start === patch.end) {
      last.text += patch.text;
    } else ordered.push(patch);
  }
  return ordered;
}

export function assembleLatexSource(source, blocks) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  return applyEdits(text, sourceEdits(text, blocks));
}

// =========================================================================
// Word-Style Track Changes Unit Model (Inline Char + Atomic Chip Diffing)
// =========================================================================

// Private metadata never becomes executable TeX via a custom clipboard payload.
const spelling = Symbol('spelling');
const group = Symbol('group');
const gap = Symbol('gap');
const fmtCmd = {strong: 'textbf', em: 'emph', code: 'texttt', u: 'underline'};

export function unitSame(a, b) {
  if (a.type !== b.type) return false;
  if ((a.fmt || '') !== (b.fmt || '')) return false;
  if (a.type === 'char') return a.ch === b.ch;
  return a.tex === b.tex && a.chipKind === b.chipKind;
}

export function unitsEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!unitSame(a[i], b[i])) return false;
  return true;
}

export function tokensToUnits(tokens, fmt = '') {
  const units = [];
  let pending = '';
  function append(unit, groups) {
    if (groups.length) unit[group] = groups;
    if (pending) unit[gap] = pending;
    pending = '';
    units.push(unit);
  }
  function visit(list, style, groups) {
    for (const tok of list) {
      if (tok.type === 'text') {
        if (!tok.text) pending += tok.spelling || '';
        for (const {segment} of graphemes.segment(tok.text)) {
          const unit = {type: 'char', ch: segment, fmt: style};
          if (tok.spelling || /[\\{}%$&#_^]/.test(segment)) unit[spelling] = tok.spelling || segment;
          append(unit, groups);
        }
      } else if (tok.type === 'format') {
        const next = {textbf: 'strong', texttt: 'code', underline: 'u'}[tok.cmd] || 'em';
        visit(tok.children, next, [...groups, {cmd: tok.cmd, fmt: next}]);
      } else {
        const {type, ...props} = tok;
        append({type: 'chip', chipKind: type, ...props, fmt: style}, groups);
      }
    }
  }
  visit(tokens || [], fmt, []);
  return units;
}

export function latexToUnits(raw) {
  return tokensToUnits(tokenizeInlineLatex(String(raw || '')));
}

// Only the gaps between surviving original units have to be compared. Keeping
// those identities is essential when deleting one of two identical sentences.
const key = u => (u.fmt || '') + '\0' + (u.type === 'char' ? 't' + u.ch : 'c' + u.chipKind + '\0' + u.tex);

// Inside an unanchored paste, random shared letters from different words
// are not useful anchors. Match whole Latin words first, then refine small
// corrections within a matched pair. Direct typing still uses unit identity.
function replacementRanges(a, b) {
  const keysA = a.map(key), keysB = b.map(key);
  const latin = u => u.type === 'char' && /^[\p{Script=Latin}\d]\p{M}*$/u.test(u.ch);
  if (!a.length || !b.length || !a.some(latin) || !b.some(latin)) {
    return diffRanges(keysA, keysB);
  }
  function words(units, keys) {
    const parts = [], offsets = [0];
    for (let i = 0; i < units.length;) {
      const start = i++;
      if (latin(units[start])) {
        while (i < units.length && latin(units[i]) && units[i].fmt === units[start].fmt) i++;
      }
      parts.push(keys.slice(start, i).join('\x01'));
      offsets.push(i);
    }
    return {parts, offsets};
  }
  const old = words(a, keysA), next = words(b, keysB);
  const result = [];
  for (const e of diffRanges(old.parts, next.parts)) {
    const start = old.offsets[e.start], end = old.offsets[e.end];
    const from = next.offsets[e.from], to = next.offsets[e.to];
    if (e.end === e.start + 1 && e.to === e.from + 1 && latin(a[start]) && latin(b[from])) {
      const small = diffRanges(keysA.slice(start, end), keysB.slice(from, to));
      const cost = small.reduce((n, h) => n + h.end - h.start + h.to - h.from, 0);
      const simple = small.length === 1 && (small[0].start === small[0].end || small[0].from === small[0].to);
      if (simple || cost <= 2 || cost * 2 <= end - start + to - from) {
        for (const h of small) result.push({start: start + h.start, end: start + h.end, from: from + h.from, to: from + h.to});
        continue;
      }
    }
    result.push({start, end, from, to});
  }
  return result;
}

export function diffUnits(original, current) {
  if (unitsEqual(original, current)) return original.length ? [{op: 'same', units: original}] : [];
  const positions = new Map(original.map((u, i) => [u, i]));
  const ops = [];
  let old = 0, now = 0, sameStart = 0;
  const push = (op, units) => { if (units.length) ops.push({op, units}); };
  function compare(end, to) {
    if (old === end && now === to) return;
    const a = original.slice(old, end), b = current.slice(now, to);
    for (const edit of replacementRanges(a, b)) {
      push('same', original.slice(sameStart, old + edit.start));
      push('deleted', a.slice(edit.start, edit.end));
      push('added', b.slice(edit.from, edit.to));
      sameStart = old + edit.end;
    }
  }
  for (let i = 0; i < current.length; i++) {
    const pos = positions.get(current[i]);
    if (pos === undefined || pos < old) continue;
    compare(pos, i);
    old = pos + 1;
    now = i + 1;
  }
  compare(original.length, current.length);
  push('same', original.slice(sameStart));
  return ops;
}

// DOM input (including IME composition) creates new text nodes. Restore the
// untouched sides using the actual selection, not a guess based on repeated text.
export function retainUnits(previous, next, selection) {
  let start = 0, end = 0;
  const prefix = selection?.start ?? previous.length;
  const suffix = previous.length - (selection?.end ?? 0);
  while (start < prefix && start < next.length && unitSame(previous[start], next[start])) {
    next[start] = previous[start];
    start++;
  }
  while (end < suffix && end < previous.length - start && end < next.length - start
      && unitSame(previous.at(-1 - end), next.at(-1 - end))) {
    next[next.length - 1 - end] = previous.at(-1 - end);
    end++;
  }
  return next;
}

export function serializeUnitsToLatex(units) {
  let out = '', open = [], comment = false;
  const close = n => {
    out += '}'.repeat(open.length - n);
    open = open.slice(0, n);
  };
  for (let i = 0; i < units.length; i++) {
    const u = units[i], fmt = u.fmt || '';
    // Newly typed text inherits the surrounding TeX wrapper, including nested
    // formats and the distinction between \textit and \emph.
    let groups = u[group];
    if (groups?.at(-1).fmt !== fmt) {
      const next = units[i + 1]?.[group];
      groups = !fmt || !Object.hasOwn(fmtCmd, fmt) ? []
        : open.at(-1)?.fmt === fmt ? open
          : next?.at(-1).fmt === fmt ? next : [{cmd: fmtCmd[fmt], fmt}];
    }
    let n = 0;
    while (n < open.length && n < groups.length && open[n] === groups[n]) n++;
    close(n);
    const space = u[gap] || '';
    if (comment && !space.includes('\n')) out += '\n';
    if (i) out += space;
    for (; n < groups.length; n++) out += '\\' + groups[n].cmd + '{';
    open = groups;
    out += u.type === 'chip' ? u.tex : u[spelling] ?? escapeLatexProseText(u.ch);
    comment = u.chipKind === 'comment';
  }
  close(0);
  return out;
}
