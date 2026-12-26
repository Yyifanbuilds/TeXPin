// Shared by TeX tidy and the paragraph editor.
const EN_ABBREV_RE = /(?:^|[\s(\[“"'])(?:Fig|Figs|Eq|Eqs|Ref|Refs|Sec|Secs|Tab|Tabs|Table|Dr|Mr|Mrs|Ms|Prof|Jr|Sr|vs|etc|e\.g|i\.e|al|No|Vol|pp|cf|resp|approx|Ch|Inc|Ltd|[A-Z])\.$/;

export function findUnescapedPercent(line) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] === '%') return i;
  }
  return -1;
}

export function beforeComment(line) {
  const index = findUnescapedPercent(line);
  return index < 0 ? line : line.slice(0, index);
}

// The block parser has source offsets, while TeX tidy works on strings.
export function documentBounds(lines) {
  const code = line => beforeComment(typeof line === 'string' ? line : line.text);
  const start = lines.findIndex(line => /\\begin\s*\{document\}/.test(code(line)));
  if (start >= 0) {
    for (let end = lines.length - 1; end > start; end--) {
      if (/\\end\s*\{document\}/.test(code(lines[end]))) return {start, end};
    }
  }
  return {start, end: lines.length};
}

function consumeAttachedMacros(text,i){
  let pos=i;
  for(;;){
    const rest=text.slice(pos);
    const m=/^(?:~)?\\(?:cite|citep|citet|ref|eqref|label|footnote)\*?(?:\[[^\]]*\])*(?:\{[^{}]*\})+/.exec(rest);
    if(!m)break;
    pos+=m[0].length;
  }
  return pos;
}
export function splitLatexSentences(paragraph, texQuotes = true){
  const result=[];
  let start=0,brace=0,bracket=0,cnParen=0,inDollar=false,inParenMath=false;
  const len=paragraph.length;
  const flush=end=>{
    const piece=paragraph.slice(start,end).trim();
    if(piece)result.push(piece);
    start=end;
    while(start<len&&(paragraph[start]===' '||paragraph[start]==='\t'))start++;
  };
  for(let i=0;i<len;i++){
    const ch=paragraph[i],next=paragraph[i+1];
    if(ch==='\\'){
      if(next==='('&&!inDollar){inParenMath=true;i++;continue;}
      if(next===')'&&inParenMath){inParenMath=false;i++;continue;}
      i++;continue;
    }
    if(ch==='$'&&!inParenMath){
      if(next==='$'){i++;continue;}
      inDollar=!inDollar;continue;
    }
    if(inDollar||inParenMath)continue;
    if(ch==='{'){brace++;continue;}
    if(ch==='}'){brace=Math.max(0,brace-1);continue;}
    if(brace>0)continue;
    if(ch==='['){bracket++;continue;}
    if(ch===']'){bracket=Math.max(0,bracket-1);continue;}
    if(ch==='（'){cnParen++;continue;}
    if(ch==='）'){cnParen=Math.max(0,cnParen-1);continue;}
    if(bracket>0||cnParen>0)continue;

    if(ch==='。'||ch==='！'||ch==='？'){
      let end=i+1;
      while(end<len&&/[”’」』》）\)\]"']/.test(paragraph[end]))end++;
      if(texQuotes && paragraph.slice(end,end+2)==="''")end+=2;
      end=consumeAttachedMacros(paragraph,end);
      while(end<len&&/[”’」』》）\)]/.test(paragraph[end]))end++;
      const remain=paragraph.slice(end).trim();
      if(remain){flush(end);i=start-1;}
      continue;
    }
    if((ch==='.'||ch==='!'||ch==='?')&&paragraph[i+1]!=='.'&&paragraph[i-1]!=='.'){
      if(ch==='.'&&/\d/.test(paragraph[i-1]||'')&&/\d/.test(paragraph[i+1]||''))continue;
      if(ch==='.'&&EN_ABBREV_RE.test(paragraph.slice(Math.max(0,i-16),i+1)))continue;
      let end=i+1;
      while(end<len&&/["'”’\)\]]/.test(paragraph[end]))end++;
      if(texQuotes && paragraph.slice(end,end+2)==="''")end+=2;
      end=consumeAttachedMacros(paragraph,end);
      let ws=end;
      while(ws<len&&(paragraph[ws]===' '||paragraph[ws]==='\t'))ws++;
      if(ws>end&&ws<len&&/[A-Z0-9$\\"“‘`(（\p{Script=Han}]/u.test(paragraph[ws])){
        flush(end);i=start-1;
      }
    }
  }
  const tail=paragraph.slice(start).trim();
  if(tail)result.push(tail);
  return result;
}
