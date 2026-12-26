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
const RAW_ONLY_ENVS = new Set([
  'verbatim', 'verbatim*', 'lstlisting', 'minted', 'tikzpicture', 'pgfpicture',
  'comment', 'filecontents', 'filecontents*', 'algorithm', 'algorithmic', 'algorithm2e',
]);

const HEADING_RE = /^\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)(?:\[[^\]]*\])?\{/;
const HEADING_LEVEL = {part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4};
const INPUT_RE = /^\\(input|include|subfile)\s*\{([^}]+)\}/;
const BIB_REF_RE = /^\\(bibliography|printbibliography)\b/;
const BODY_META_CMD_RE = /^\\(title|subtitle|author|affil|address|institute|affiliation|ead|email|cortext|tnotetext|fntext|date|keywords|keyword|abstract)(\*?)(?=\s*(?:\[|\{))/;
const STANDALONE_SIZE_LAYOUT_RE = /^\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|noindent|centering|raggedbottom|raggedright|raggedleft|sloppy|fussy|onecolumn|twocolumn|singlespacing|onehalfspacing|doublespacing|begingroup|endgroup)\s*$/;
const STRUCTURAL_STANDALONE_RE = /^\\(?:maketitle|tableofcontents|listoffigures|listoftables|appendix|FloatBarrier|clearpage|cleardoublepage|newpage|pagebreak|smallskip|medskip|bigskip|vspace|hspace|label|setlength|setcounter|renewcommand|newcommand|providecommand|def|captionsetup|bibliographystyle|journal|abstracttitle|keywordtitle)\b/;
const SUBTLE_STRUCTURAL_RE = /^\\(?:maketitle|FloatBarrier|clearpage|cleardoublepage|newpage|pagebreak|noindent|smallskip|medskip|bigskip|vspace|hspace|label|setlength|setcounter|captionsetup|centering|bibliographystyle|journal|abstracttitle|keywordtitle|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|raggedbottom|raggedright|raggedleft|sloppy|fussy|onecolumn|twocolumn|singlespacing|onehalfspacing|doublespacing|begingroup|endgroup|appendix)\b/;
const EN_ABBREV_RE = /(?:^|[\s(\[“"'])(?:Fig|Figs|Eq|Eqs|Ref|Refs|Sec|Secs|Tab|Tabs|Table|Dr|Mr|Mrs|Ms|Prof|Jr|Sr|vs|etc|e\.g|i\.e|al|No|Vol|pp|cf|resp|approx|Ch|Inc|Ltd|[A-Z])\.$/;

export function findUnescapedPercent(line) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] === '%') return i;
  }
  return -1;
}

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
  const re = /\\includegraphics\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/g;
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
  // Strip comments per line
  body = body.split('\n').map(l => {
    const p = findUnescapedPercent(l);
    return p >= 0 ? l.slice(0, p) : l;
  }).join('\n');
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
  const hasHeader = /\\(?:toprule|midrule|hline|endhead|endfirsthead)\b/.test(raw);
  return rows.length ? {rows, hasHeader} : null;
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

export function parseLatexBlocks(source) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  const lines = lineOffsets(text);
  const blocks = [];
  let nextId = 1;
  const pushBlock = block => { blocks.push({id: 'b' + (nextId++), dirty: false, deleted: false, editedRaw: null, ...block}); };

  // Locate \begin{document} and \end{document}
  let docLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const pct = findUnescapedPercent(lines[i].text);
    const code = pct >= 0 ? lines[i].text.slice(0, pct) : lines[i].text;
    if (/\\begin\s*\{document\}/.test(code)) { docLineIdx = i; break; }
  }

  let bodyStartLine = 0;
  let bodyEndLine = lines.length;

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
    bodyStartLine = docLineIdx + 1;
    for (let i = lines.length - 1; i > docLineIdx; i--) {
      const pct = findUnescapedPercent(lines[i].text);
      const code = pct >= 0 ? lines[i].text.slice(0, pct) : lines[i].text;
      if (/\\end\s*\{document\}/.test(code)) { bodyEndLine = i; break; }
    }
  }

  // Body scanner (offset-based across lines[bodyStartLine .. bodyEndLine - 1])
  let inAbstract = false;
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

  while (i < bodyEndLine) {
    const line = lines[i];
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
            pushBlock({kind: 'paragraph', inAbstract: true, start: pos + 1, end: braceClose, raw: inner});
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
        const endLineIdx = lineIndexForOffset(endOff);
        const blockEnd = Math.max(endOff, lines[endLineIdx].end);
        const raw = text.slice(line.start, blockEnd);
        pushBlock({
          kind: 'math',
          env: delim === '\\]' ? '\\[\\]' : '$$',
          label: extractLabel(raw),
          start: line.start,
          end: blockEnd,
          raw,
        });
        i = endLineIdx + 1;
        continue;
      }
    }

    // \begin{env} (including \noindent\begin{tabularx})
    const beginM = /^(?:\\noindent\s*)?\\begin\s*\{([^}]+)\}/.exec(code);
    if (beginM) {
      const env = beginM[1];
      if (WRAPPER_ENVS.has(env) && !ABSTRACT_ENVS.has(env) && /^(?:\\noindent\s*)?\\begin\s*\{[^}]+\}\s*$/.test(code)) {
        flushProse();
        i++;
        continue;
      }
      const envPos = line.start + line.text.indexOf('\\begin');
      const endOff = findMatchingEnvEnd(text, envPos, env);
      if (endOff > envPos) {
        flushProse();
        const endLineIdx = lineIndexForOffset(endOff - 1);
        const blockEnd = Math.max(endOff, lines[endLineIdx].end);
        const raw = text.slice(line.start, blockEnd);
        if (DISPLAY_MATH_ENVS.has(env)) {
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
        i = endLineIdx + 1;
        continue;
      }
    }
    if (/^\\end\s*\{([^}]+)\}\s*$/.test(code)) {
      const env = /^\\end\s*\{([^}]+)\}/.exec(code)[1];
      if (WRAPPER_ENVS.has(env)) { flushProse(); i++; continue; }
    }

    // Heading(s) on this line (supports `\section{A}` and even `\section{A}\section{B}` or `\section{A}\label{...}`)
    if (HEADING_RE.test(code)) {
      flushProse();
      let cursor = line.start;
      const limit = codeEnd;
      let matchedAny = false;
      let lastHeading = null;
      while (cursor < limit) {
        while (cursor < limit && /\s/.test(text[cursor])) cursor++;
        if (cursor >= limit) break;
        const sub = text.slice(cursor, limit);
        const hm = HEADING_RE.exec(sub);
        if (!hm) break;
        const braceOpen = cursor + hm[0].length - 1;
        const braceClose = findBalancedBrace(text, braceOpen);
        if (braceClose < 0 || braceClose >= limit) break;
        let cmdEnd = braceClose + 1;
        // Check if immediately followed by \label{...} on same line
        let label = '';
        const after = text.slice(cmdEnd, limit);
        const lm = /^\s*\\label\s*\{([^}]+)\}/.exec(after);
        if (lm) { label = lm[1].trim(); cmdEnd += lm[0].length; }
        pushBlock({
          kind: 'heading',
          cmd: hm[1],
          starred: hm[2] === '*',
          level: HEADING_LEVEL[hm[1]] || 1,
          label,
          start: braceOpen + 1,
          end: braceClose,
          outerStart: cursor,
          outerEnd: cmdEnd,
          raw: text.slice(braceOpen + 1, braceClose),
        });
        lastHeading = blocks.at(-1);
        matchedAny = true;
        cursor = cmdEnd;
      }
      if (matchedAny) {
        // Fold an immediately following standalone \label{...} line into the heading metadata so it doesn't clutter as a raw block.
        if (lastHeading && !lastHeading.label && i + 1 < bodyEndLine) {
          const nextLine = lines[i + 1];
          const nextPct = findUnescapedPercent(nextLine.text);
          const nextCode = (nextPct >= 0 ? nextLine.text.slice(0, nextPct) : nextLine.text).trim();
          const nextLabelM = /^\\label\s*\{([^}]+)\}\s*$/.exec(nextCode);
          if (nextLabelM) {
            lastHeading.label = nextLabelM[1].trim();
            lastHeading.outerEnd = nextLine.end;
            i += 2;
            continue;
          }
        }
        i++;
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
  const pushText = value => {
    if (!value) return;
    if (tokens.at(-1)?.type === 'text') tokens.at(-1).text += value;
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
      if (prevCh && nextCh && !(cjk.test(prevCh) && cjk.test(nextCh))) pushText(' ');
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
      if (raw[i + 2] === '-') { pushText('—'); i += 3; continue; }
      pushText('–'); i += 2; continue;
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
      pushText(INLINE_ESCAPES[raw[i + 1]]);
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
      // \footnote{...} or generic command with brace args (e.g. \SI{10}{m/s}, \ce{H2O}, \url{...})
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
        if (name === 'textdegree') { pushText('°'); i = end; continue; }
        if (name === 'dots' || name === 'ldots') { pushText('…'); i = end; continue; }
        if (name === 'footnote' && args.length) {
          tokens.push({type: 'footnote', tex, inner: args[0]});
        } else {
          tokens.push({type: 'macro', tex, name, args});
        }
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
  // Split at sentence-ending punctuation outside math/braces/brackets
  const out = [];
  let start = 0, brace = 0, bracket = 0, cnParen = 0, inDollar = false, inParenMath = false;
  const len = clean.length;
  const flush = end => {
    const piece = clean.slice(start, end).trim();
    if (piece) out.push(piece);
    start = end;
    while (start < len && (clean[start] === ' ' || clean[start] === '\t')) start++;
  };
  const consumeAttached = pos => {
    for (;;) {
      const m = /^(?:~)?\\(?:cite|citep|citet|ref|eqref|label|footnote)\*?(?:\[[^\]]*\])*(?:\{[^{}]*\})+/.exec(clean.slice(pos));
      if (!m) break;
      pos += m[0].length;
    }
    return pos;
  };
  for (let i = 0; i < len; i++) {
    const ch = clean[i], next = clean[i + 1];
    if (ch === '\\') {
      if (next === '(' && !inDollar) { inParenMath = true; i++; continue; }
      if (next === ')' && inParenMath) { inParenMath = false; i++; continue; }
      i++; continue;
    }
    if (ch === '$' && !inParenMath) {
      if (next === '$') { i++; continue; }
      inDollar = !inDollar; continue;
    }
    if (inDollar || inParenMath) continue;
    if (ch === '{') { brace++; continue; }
    if (ch === '}') { brace = Math.max(0, brace - 1); continue; }
    if (brace > 0) continue;
    if (ch === '[') { bracket++; continue; }
    if (ch === ']') { bracket = Math.max(0, bracket - 1); continue; }
    if (ch === '（') { cnParen++; continue; }
    if (ch === '）') { cnParen = Math.max(0, cnParen - 1); continue; }
    if (bracket > 0 || cnParen > 0) continue;
    if (ch === '。' || ch === '！' || ch === '？') {
      let end = i + 1;
      while (end < len && /[”’」』》）\)\]"']/.test(clean[end])) end++;
      end = consumeAttached(end);
      while (end < len && /[”’」』》）\)]/.test(clean[end])) end++;
      if (clean.slice(end).trim()) { flush(end); i = start - 1; }
      continue;
    }
    if ((ch === '.' || ch === '!' || ch === '?') && clean[i + 1] !== '.' && clean[i - 1] !== '.') {
      if (ch === '.' && /\d/.test(clean[i - 1] || '') && /\d/.test(clean[i + 1] || '')) continue;
      if (ch === '.' && EN_ABBREV_RE.test(clean.slice(Math.max(0, i - 16), i + 1))) continue;
      let end = i + 1;
      while (end < len && /["'”’\)\]]/.test(clean[end])) end++;
      end = consumeAttached(end);
      let ws = end;
      while (ws < len && (clean[ws] === ' ' || clean[ws] === '\t')) ws++;
      if (ws > end && ws < len && /[A-Z0-9$\\"“‘`(（\p{Script=Han}]/u.test(clean[ws])) {
        flush(end); i = start - 1;
      }
    }
  }
  const tail = clean.slice(start).trim();
  if (tail) out.push(tail);
  return out.join('\n');
}

// =========================================================================
// Lossless Patch Assembler: untouched regions copy verbatim from `source`!
// =========================================================================

export function assembleLatexSource(source, blocks) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  const patches = [];
  for (const b of blocks) {
    if (b.deleted) {
      if (b.start < b.end) patches.push({start: b.start, end: b.end, latex: '', deleteBlock: true});
      continue;
    }
    if (b.inserted) {
      const body = (b.editedRaw ?? b.raw ?? '').trim();
      if (!body) continue;
      const sep = b.separatorBefore ?? '\n\n';
      patches.push({start: b.start, end: b.start, latex: sep + body, inserted: true});
      continue;
    }
    // Check sub-edits on figure/table captions or list items if block itself wasn't raw-edited
    if (b.dirty && b.editedRaw !== null && b.editedRaw !== b.raw) {
      patches.push({start: b.start, end: b.end, latex: b.editedRaw});
    } else if (b.caption?.dirty && b.caption.editedInner !== null && b.caption.editedInner !== b.caption.inner) {
      patches.push({start: b.caption.innerStart, end: b.caption.innerEnd, latex: b.caption.editedInner});
    } else if ((b.kind === 'list' || b.kind === 'bibliography') && b.items?.some(it => it.dirty && it.editedRaw !== null && it.editedRaw !== it.raw)) {
      for (const it of b.items) {
        if (it.dirty && it.editedRaw !== null && it.editedRaw !== it.raw) {
          patches.push({start: it.start, end: it.end, latex: it.editedRaw});
        }
      }
    }
  }
  if (!patches.length) return text;
  // Sort by start offset, preserving insertion order at identical offsets
  const ordered = patches.map((p, idx) => ({...p, idx}))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.idx - b.idx);

  let out = '';
  let cursor = 0;
  for (const p of ordered) {
    let {start, end, latex} = p;
    if (p.deleteBlock) {
      // Absorb surrounding redundant blank line so deleting a whole paragraph leaves clean spacing.
      let re = end;
      while (re < text.length && (text[re] === ' ' || text[re] === '\t')) re++;
      if (text.slice(re, re + 2) === '\n\n') end = re + 2;
      else if (text[re] === '\n') end = re + 1;
    }
    if (start < cursor) continue;
    out += text.slice(cursor, start) + latex;
    cursor = end;
  }
  out += text.slice(cursor);
  return out;
}

// =========================================================================
// Word-Style Track Changes Unit Model (Inline Char + Atomic Chip Diffing)
// =========================================================================

const unitGraphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

function unitSame(a, b) {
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
  const out = [];
  for (const tok of tokens || []) {
    if (tok.type === 'text') {
      for (const {segment} of unitGraphemes.segment(tok.text)) {
        out.push({type: 'char', ch: segment, fmt});
      }
    } else if (tok.type === 'format') {
      const nextFmt = tok.cmd === 'textbf' ? 'strong'
        : tok.cmd === 'texttt' ? 'code'
          : tok.cmd === 'underline' ? 'u' : 'em';
      out.push(...tokensToUnits(tok.children, nextFmt));
    } else {
      out.push({
        type: 'chip',
        chipKind: tok.type,
        tex: tok.tex,
        inner: tok.inner,
        kind: tok.kind,
        keys: tok.keys,
        label: tok.label,
        name: tok.name,
        args: tok.args,
        fmt,
      });
    }
  }
  return out;
}

export function latexToUnits(raw) {
  return tokensToUnits(tokenizeInlineLatex(String(raw || '')));
}

function unitSemanticWeight(u) {
  if (u.type === 'chip') return 6;
  const ch = u.ch || '';
  if (/^[\s\p{P}\p{S}]$/u.test(ch)) return 0.5;
  if (/^[A-Za-z0-9]$/.test(ch)) return 0.6;
  return 1;
}

function unitsSemanticWeight(units) {
  let w = 0;
  for (const u of units) w += unitSemanticWeight(u);
  return w;
}

function mergeDiffOps(rawOps) {
  const ops = [];
  for (const item of rawOps) {
    if (!item?.units?.length) continue;
    if (ops.at(-1)?.op === item.op) ops.at(-1).units.push(...item.units);
    else ops.push({op: item.op, units: item.units.slice()});
  }
  if (!ops.length) return ops;

  let changed = true;
  let guard = 0;
  while (changed && guard++ < 64) {
    changed = false;
    const next = [];
    const pushOp = (op, units) => {
      if (!units.length) return;
      if (next.at(-1)?.op === op) next.at(-1).units.push(...units);
      else next.push({op, units: units.slice()});
    };

    let i = 0;
    while (i < ops.length) {
      if (ops[i].op === 'same') {
        pushOp('same', ops[i].units);
        i++;
        continue;
      }
      const del = [], add = [];
      let clusterCount = 0;
      while (i < ops.length && ops[i].op !== 'same') {
        if (ops[i].op === 'deleted') del.push(...ops[i].units);
        else add.push(...ops[i].units);
        clusterCount++;
        i++;
      }
      let pre = 0;
      while (pre < del.length && pre < add.length && unitSame(del[pre], add[pre])) pre++;
      let suf = 0;
      while (suf < del.length - pre && suf < add.length - pre && unitSame(del[del.length - 1 - suf], add[add.length - 1 - suf])) suf++;

      if (pre > 0) {
        pushOp('same', add.slice(0, pre));
        changed = true;
      }
      const midDel = del.slice(pre, del.length - suf);
      const midAdd = add.slice(pre, add.length - suf);
      if (midDel.length) pushOp('deleted', midDel);
      if (midAdd.length) pushOp('added', midAdd);
      if (suf > 0) {
        pushOp('same', add.slice(add.length - suf));
        changed = true;
      }
      if (clusterCount > 2) changed = true;
    }
    ops.length = 0;
    ops.push(...next);
  }
  return ops;
}

function cleanupSemanticOps(rawOps) {
  let ops = mergeDiffOps(rawOps);
  if (ops.length < 3) return ops;

  const MAX_ABSORB_WEIGHT = 4;
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 128) {
    changed = false;
    const equalities = [];
    let wDel1 = 0, wAdd1 = 0, wDel2 = 0, wAdd2 = 0;

    for (let i = 0; i < ops.length; i++) {
      const cur = ops[i];
      if (cur.op === 'same') {
        equalities.push(i);
        wDel1 = wDel2;
        wAdd1 = wAdd2;
        wDel2 = 0;
        wAdd2 = 0;
      } else {
        if (cur.op === 'deleted') wDel2 += unitsSemanticWeight(cur.units);
        else wAdd2 += unitsSemanticWeight(cur.units);

        const lastEqIdx = equalities.at(-1);
        if (lastEqIdx !== undefined && (wDel1 > 0 || wAdd1 > 0) && (wDel2 > 0 || wAdd2 > 0)) {
          const eqUnits = ops[lastEqIdx].units;
          const hasChip = eqUnits.some(u => u.type === 'chip');
          const wEq = hasChip ? Infinity : unitsSemanticWeight(eqUnits);
          if (wEq <= MAX_ABSORB_WEIGHT && wEq <= Math.max(wDel1, wAdd1) && wEq <= Math.max(wDel2, wAdd2)) {
            ops.splice(lastEqIdx, 1,
              {op: 'deleted', units: eqUnits.slice()},
              {op: 'added', units: eqUnits.slice()},
            );
            changed = true;
            ops = mergeDiffOps(ops);
            break;
          }
        }
      }
    }
  }
  return ops;
}

export function diffUnits(original, current) {
  const a = original || [], b = current || [];
  let first = 0, tail = 0;
  while (first < a.length && first < b.length && unitSame(a[first], b[first])) first++;
  while (tail < a.length - first && tail < b.length - first && unitSame(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++;

  const ops = [];
  const push = (op, unit) => {
    if (ops.at(-1)?.op === op) ops.at(-1).units.push(unit);
    else ops.push({op, units: [unit]});
  };

  for (let i = 0; i < first; i++) push('same', a[i]);

  const x = a.slice(first, a.length - tail);
  const y = b.slice(first, b.length - tail);
  if (x.length && y.length && x.length * y.length <= 160000) {
    const stride = y.length + 1;
    const dp = new Uint16Array((x.length + 1) * stride);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        dp[i * stride + j] = unitSame(x[i], y[j])
          ? 1 + dp[(i + 1) * stride + j + 1]
          : Math.max(dp[(i + 1) * stride + j], dp[i * stride + j + 1]);
      }
    }
    for (let i = 0, j = 0; i < x.length || j < y.length;) {
      if (i < x.length && j < y.length && unitSame(x[i], y[j])) {
        push('same', y[j]);
        i++; j++;
      } else if (i < x.length && (j === y.length || dp[(i + 1) * stride + j] >= dp[i * stride + j + 1])) {
        push('deleted', x[i++]);
      } else {
        push('added', y[j++]);
      }
    }
  } else {
    for (const u of x) push('deleted', u);
    for (const u of y) push('added', u);
  }

  for (let i = b.length - tail; i < b.length; i++) push('same', b[i]);
  return cleanupSemanticOps(ops);
}

export function serializeUnitsToLatex(units) {
  const fmtCmd = {strong: 'textbf', em: 'emph', code: 'texttt', u: 'underline'};
  let out = '';
  let i = 0;
  while (i < units.length) {
    const fmt = units[i].fmt || '';
    let inner = '';
    while (i < units.length && (units[i].fmt || '') === fmt) {
      if (units[i].type === 'chip') {
        inner += units[i].tex;
        i++;
      } else {
        let buf = '';
        while (i < units.length && units[i].type === 'char' && (units[i].fmt || '') === fmt) {
          buf += units[i].ch;
          i++;
        }
        inner += escapeLatexProseText(buf);
      }
    }
    if (fmt && fmtCmd[fmt] && inner) out += `\\${fmtCmd[fmt]}{${inner}}`;
    else out += inner;
  }
  return out;
}
