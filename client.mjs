import {mountReviewUi} from './review-ui.mjs';

const prefix='/__paperpdf/';
const client=crypto.randomUUID().replaceAll('-','');

export function paperOptions(options) {
  if ((options?.method || 'GET').toUpperCase()!=='POST') return options;
  const headers=new Headers(options.headers);
  headers.set('X-PaperPDF-Client',client);
  return {...options,headers};
}

export function literalPdfRange(source, selection, context) {
  // Titles and other layout macros can be tagged to a different row by SyncTeX.
  // Prefer a literal match, using nearby PDF text to distinguish repeated phrases.
  const spacing=/[\s\u00ad\u200b-\u200d]/u;
  const compact=text=>(text||'').replace(/[\s\u00ad\u200b-\u200d]/gu,'');
  const needle=compact(selection);
  if(needle.length<4||!/\p{Letter}/u.test(needle))return null;
  let flat='';
  const offsets=[];
  for(let i=0;i<source.length;i++)if(!spacing.test(source[i])){
    offsets.push(i);flat+=source[i];
  }
  const before=compact(context?.before).slice(-60),after=compact(context?.after).slice(0,60);
  const hits=[];
  for(let hit=flat.indexOf(needle);hit!==-1;hit=flat.indexOf(needle,hit+1)){
    const srcStart=offsets[hit];
    const lead=source.slice(source.lastIndexOf('\n',srcStart-1)+1,srcStart);
    if(/(?:^|[^\\])(?:\\\\)*%/.test(lead))continue;
    let left=0,right=0;
    while(left<before.length&&flat[hit-left-1]===before[before.length-left-1])left++;
    while(right<after.length&&flat[hit+needle.length+right]===after[right])right++;
    hits.push({hit,score:left+right});
  }
  hits.sort((a,b)=>b.score-a.score);
  if(!hits.length||(hits.length>1&&(hits[0].score<6||hits[0].score-hits[1].score<4)))return null;
  const found=hits[0].hit;
  const point=index=>{
    const before=source.slice(0,index);
    return {line:before.split('\n').length-1,ch:index-before.lastIndexOf('\n')-1};
  };
  return {from:point(offsets[found]),to:point(offsets[found+needle.length-1]+1)};
}

export function syncLineRange(source, locations) {
  const lines=source.split('\n');
  const rows=locations.map(line=>line-1).filter(i=>Number.isInteger(i)&&i>=0
    &&(i<lines.length-1||i===lines.length-1&&lines[i].length));
  if(!rows.length)return null;
  const first=Math.min(...rows),last=Math.max(...rows);
  if(last-first>400)return null;
  const to=lines[last].length?{line:last,ch:lines[last].length}:{line:last+1,ch:0};
  return {from:{line:first,ch:0},to,positional:true};
}

// Safe, LaTeX-aware formatter: one sentence per line, one blank line between paragraphs.
const RAW_TEX_ENVS=new Set([
  'equation','equation*','align','align*','gather','gather*','multline','multline*',
  'flalign','flalign*','alignat','alignat*','eqnarray','eqnarray*','split','cases','dcases',
  'tabular','tabular*','tabularx','longtable','array','table','table*','figure','figure*',
  'subfigure','minipage','verbatim','verbatim*','lstlisting','minted','tikzpicture','pgfpicture',
  'comment','filecontents','filecontents*','thebibliography','algorithm','algorithmic','algorithm2e',
]);
const STRUCTURAL_LINE_RE=/^\s*\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title|author|affil|maketitle|appendix|bibliography|bibliographystyle|input|include|label|caption|captionsetup|centering|includegraphics|FloatBarrier|clearpage|cleardoublepage|newpage|pagebreak|par|smallskip|medskip|bigskip|vspace|hspace|renewcommand|newcommand|providecommand|def|setlength|setcounter|item|hline|toprule|midrule|bottomrule|multicolumn|parbox|tableofcontents|listoffigures|listoftables)\b/;
const EN_ABBREV_RE=/(?:^|[\s(\[“"'])(?:Fig|Figs|Eq|Eqs|Ref|Refs|Sec|Secs|Tab|Tabs|Table|Dr|Mr|Mrs|Ms|Prof|Jr|Sr|vs|etc|e\.g|i\.e|al|No|Vol|pp|cf|resp|approx|Ch|Inc|Ltd|[A-Z])\.$/;
const CJK_JOIN_RE=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？；：、（）【】《》“”‘’「」『』—…]/u;

function findUnescapedPercent(line){
  for(let i=0;i<line.length;i++){
    if(line[i]==='\\'){i++;continue;}
    if(line[i]==='%')return i;
  }
  return -1;
}
function joinProseLines(lines){
  let out='';
  for(const raw of lines){
    const part=raw.trim();
    if(!part)continue;
    if(!out){out=part;continue;}
    const prevCh=Array.from(out).at(-1)||'';
    const nextCh=Array.from(part)[0]||'';
    const sep=(CJK_JOIN_RE.test(prevCh)&&CJK_JOIN_RE.test(nextCh))?'':' ';
    out+=sep+part;
  }
  return out;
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
function splitLatexSentences(paragraph){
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
      if(paragraph.slice(end,end+2)==="''")end+=2;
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
      if(paragraph.slice(end,end+2)==="''")end+=2;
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

export function tidyLatexSource(source){
  const text=String(source||'').replace(/\r\n?/g,'\n');
  const lines=text.split('\n');
  const docStart=lines.findIndex(line=>{
    const code=findUnescapedPercent(line)>=0?line.slice(0,findUnescapedPercent(line)):line;
    return /\\begin\s*\{document\}/.test(code);
  });
  if(docStart<0)return text;
  let docEnd=lines.length;
  for(let i=lines.length-1;i>docStart;i--){
    const code=findUnescapedPercent(lines[i])>=0?lines[i].slice(0,findUnescapedPercent(lines[i])):lines[i];
    if(/\\end\s*\{document\}/.test(code)){docEnd=i;break;}
  }

  const out=lines.slice(0,docStart+1);
  const rawStack=[];
  let inDisplayMath=false;
  let prose=[];
  let proseIndent='';
  const flushProse=()=>{
    if(!prose.length)return;
    const joined=joinProseLines(prose);
    if(joined){
      for(const s of splitLatexSentences(joined))out.push(proseIndent+s);
    }
    prose=[];proseIndent='';
  };
  const updateEnvState=code=>{
    for(const m of code.matchAll(/\\(begin|end)\s*\{([^}]+)\}/g)){
      const [,kind,env]=m;
      if(RAW_TEX_ENVS.has(env)){
        if(kind==='begin')rawStack.push(env);
        else{const at=rawStack.lastIndexOf(env);if(at>=0)rawStack.splice(at,1);}
      }
    }
    for(const m of code.matchAll(/\\\\|\\\[|\\\]|\$\$/g)){
      if(m[0]==='\\\\')continue;
      if(m[0]==='\\[')inDisplayMath=true;
      else if(m[0]==='\\]')inDisplayMath=false;
      else inDisplayMath=!inDisplayMath;
    }
  };

  for(let i=docStart+1;i<docEnd;i++){
    const line=lines[i];
    const pct=findUnescapedPercent(line);
    const code=pct>=0?line.slice(0,pct):line;
    const trimmed=line.trim();
    const wasRaw=rawStack.length>0||inDisplayMath;

    if(wasRaw){
      flushProse();
      out.push(line);
      updateEnvState(code);
      continue;
    }
    if(!trimmed){
      flushProse();
      if(out.length&&out.at(-1)!=='')out.push('');
      continue;
    }
    if(trimmed.startsWith('%')){
      flushProse();
      out.push(line);
      continue;
    }
    const hasEnv=/\\(?:begin|end)\s*\{[^}]+\}/.test(code);
    const hasDisplay=[...code.matchAll(/\\\\|\\\[|\\\]|\$\$/g)].some(m=>m[0]!=='\\\\');
    const isStructural=hasEnv||hasDisplay||STRUCTURAL_LINE_RE.test(code)||/\\\\(?:\[[^\]]*\])?\s*$/.test(code);
    if(isStructural){
      flushProse();
      out.push(line.replace(/[ \t]+$/,''));
      updateEnvState(code);
      continue;
    }
    if(pct>=0){
      if(!prose.length)proseIndent=(line.match(/^[ \t]*/)||[''])[0];
      prose.push(code);
      const joined=joinProseLines(prose);
      const parts=joined?splitLatexSentences(joined):[];
      if(parts.length){
        for(let k=0;k<parts.length-1;k++)out.push(proseIndent+parts[k]);
        out.push(proseIndent+parts.at(-1)+' '+line.slice(pct).trimEnd());
      }else{
        out.push(line.trimEnd());
      }
      prose=[];proseIndent='';
      continue;
    }
    if(!prose.length)proseIndent=(line.match(/^[ \t]*/)||[''])[0];
    prose.push(line);
  }
  flushProse();
  for(let i=docEnd;i<lines.length;i++)out.push(lines[i]);
  return out.join('\n');
}

async function control(route, data = {}, keepalive = false) {
  const response=await fetch(prefix+route,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({client,...data}),keepalive,signal:keepalive?undefined:AbortSignal.timeout(6000)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'论文工作台连接失败。');
  return result;
}

function make(tag, options={}) {
  const element=document.createElement(tag);
  Object.assign(element,options);
  return element;
}

export function startPaperWorkbench(hooks) {
  const notice=make('div',{className:'paperpdf-notice',role:'status',hidden:true});
  const gate=make('dialog',{id:'paperpdf-gate',className:'paperpdf-dialog'});
  const gateHeading=make('h2',{textContent:'TeXPin'});
  document.title='TeXPin';
  const gateStatus=make('p',{id:'paperpdf-state',role:'status'});
  const resume=make('button',{id:'paperpdf-continue',type:'button',textContent:'在此预览继续'});
  gate.append(gateHeading,gateStatus,resume);
  gate.addEventListener('cancel',event=>event.preventDefault());
  document.body.append(gate,notice);
  document.body.dataset.paperpdf='on';

  let active=false, want=true, opening=false, polling=false, stopped=false;
  let snapshotStamp='', stale=[], staleMain=null, noticeTimer=null;
  let saving=null, dirtyTimer=null, nativeBusy=false, attaching=false, pushing=false;
  let serverBuild='', deferredArchiveNotice=false, autoRetryAfter=0;
  let lastForwardSeq=0, queuedForward=null, eventStream=null;
  const richDirty=()=>!!globalThis.paperPdfRichDirty?.();
  const say=text=>{
    notice.hidden=false; notice.textContent=text;
    clearTimeout(noticeTimer); noticeTimer=setTimeout(()=>notice.hidden=true,6200);
  };
  const lock=(text,canResume=true)=>{
    gateStatus.textContent=text;
    resume.hidden=!canResume;
    if(!gate.open)gate.showModal();
    document.body.dataset.paperpdfActive='false';
  };
  function isEditingNote() {
    const el=document.activeElement;
    if(el&&(el.matches?.('.paperpdf-note-body')||el.closest?.('#chat-quick, #paperpdf-shortcuts, #settings-menu'))){
      return true;
    }
    return !!document.querySelector('#chat-quick:popover-open, #paperpdf-shortcuts:popover-open, #paperpdf-chat-targets:popover-open, #settings-menu:popover-open');
  }
  function draft() {
    const {main,page}=hooks.inspect(), rows=hooks.snapshot();
    return {main:main||staleMain,page:page||1,rows:[...stale,...rows]};
  }

  async function flush(force=false) {
    while (saving) await saving;
    if(!active||opening)return;
    const payload=draft(), stamp=JSON.stringify(payload);
    if(!force&&stamp===snapshotStamp)return;
    saving=control('draft',{draft:payload}).then(()=>{snapshotStamp=stamp;}).finally(()=>{saving=null;});
    return saving;
  }
  function scheduleSave(){
    if(!active||opening||dirtyTimer)return;
    dirtyTimer=setTimeout(()=>{
      dirtyTimer=null;
      flush().catch(error=>say('批注暂未保存：'+error.message));
    },140);
  }
  globalThis.paperPdfDraftChanged=scheduleSave;

  async function ide(action, data) {
    if(!active||opening||nativeBusy)throw new Error('请等当前操作结束。');
    nativeBusy=true;
    try {
      const incoming=await control('ide',{action,...data});
      for(let attempt=0;attempt<35;attempt++){
        const state=await control('ide-status',{id:incoming.id});
        if(state.state==='done'){
          if(!state.ok)throw new Error(state.message);
          return state.message;
        }
        await new Promise(resolve=>setTimeout(resolve,800));
      }
      throw new Error('VS Code 没有确认该操作。');
    } finally {nativeBusy=false;}
  }
  globalThis.paperPdfNativeReveal=where=>ide('reveal',{where});
  globalThis.paperPdfNativeAction=ide;

  const actionsHost=document.querySelector('#toolbar-actions')||document.querySelector('#app-toolbar');
  const iconSvg=paths=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg','svg');
    node.setAttribute('viewBox','0 0 24 24');node.setAttribute('aria-hidden','true');
    for(const d of paths){const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',d);node.append(p);}
    return node;
  };
  const makeActionBtn=(paths,text,extraClass='')=>{
    const btn=make('button',{type:'button',className:('paperpdf-button '+extraClass).trim()});
    const label=make('span',{className:'btn-label',textContent:text});
    btn.append(iconSvg(paths),label);
    return [btn,label];
  };

  const [ask]=makeActionBtn(['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z','M12 7v6','M9 10h6'],'提问 / 批注');
  ask.title='选中文字后提问或添加批注';
  ask.onpointerdown=event=>event.preventDefault();
  ask.onclick=()=>{if(!hooks.annotate())say('请先选中要提问或批注的文字。');};
  const richAnchor=document.getElementById('rich-save-btn');
  if(richAnchor&&richAnchor.parentElement===actionsHost)richAnchor.after(ask);
  else actionsHost.prepend(ask);

  const [tidyBtn]=makeActionBtn(['M3 6h18','M3 12h13','M3 18h16','m17 11 2 2 4-4'],'TeX 梳理');
  tidyBtn.id='texpin-tidy-button';
  tidyBtn.title='整理当前 .tex 正文为一句一行、段间空一行（不改动公式、图表与注释）';
  actionsHost.append(tidyBtn);
  tidyBtn.onclick=async()=>{
    if(!active||opening||nativeBusy||pushing)return;
    const mainPath=hooks.inspect().main;
    if(!/\.tex$/i.test(mainPath||'')){say('TeX 梳理仅支持当前 .tex 文件。');return;}
    if(richDirty()){say('请先推送或撤销当前富文本修订，再执行 TeX 梳理。');return;}
    if(!hooks.settleDraft()){say('请先保存正在输入的批注，再执行 TeX 梳理。');return;}
    tidyBtn.disabled=true;
    try{
      await flush(true);
      const snap=await control('edit-source');
      const before=snap.text,after=tidyLatexSource(before);
      if(before===after){
        say('当前 .tex 已经是一句一行、段间空一行格式，无需梳理。');
        return;
      }
      const beforeLines=before.split('\n').length,afterLines=after.split('\n').length;
      await ide('push-source',{path:snap.path,before,after});
      say('TeX 梳理完成（'+beforeLines+' 行 → '+afterLines+' 行），正在刷新 PDF…');
      await performRefresh({auto:false,skipDirtyCheck:true});
    }catch(error){say(error.message);}
    finally{tidyBtn.disabled=false;}
  };

  globalThis.paperPdfPushAndRefresh=async({path,before,after})=>{
    if(!active||opening||nativeBusy||pushing)throw new Error('请等当前操作结束。');
    if(!hooks.settleDraft())throw new Error('请先保存当前批注，再推送编辑。');
    pushing=true;
    try{
      await flush(true);
      if(before!==after){
        say(await ide('push-source',{path,before,after}));
        await performRefresh({auto:false,skipDirtyCheck:true});
      }
      return true;
    }finally{pushing=false;}
  };

  const findStale=row=>stale.findIndex(item=>item.id===row.id&&item.path===row.path&&item.start===row.start);
  function removeRow(row){
    if(row.stale){const i=findStale(row);if(i>=0)stale.splice(i,1);}
    else hooks.removeNote(row.id);
    review.render();scheduleSave();
  }
  const review=mountReviewUi({
    pdfEvents:hooks.pdfEvents, findStates:hooks.findStates,
    active:()=>active&&!opening,
    annotate:hooks.annotate,
    toggleMode:hooks.toggleMode,
    editing:()=>!!globalThis.paperPdfRichMode?.(),
    getOption:hooks.getOption, saveOption:hooks.saveOption, say,
    rows:()=>[...stale.map(row=>({...row,stale:true})),...hooks.snapshot()].sort((a,b)=>a.id-b.id),
    update(row,value){
      if(!active||opening)return;
      if(row.stale){
        const i=findStale(row);
        if(i>=0){stale[i].request=value;scheduleSave();}
      }else hooks.updateNote(row.id,value);
    },
    remove(row){
      if(!active||opening)return;
      removeRow(row);
    },
    async ask(row,target,shortcut=''){
      if(!active||opening||nativeBusy||attaching)throw new Error('请等当前操作结束。');
      const latest=(!row.stale&&hooks.snapshot().find(item=>item.id===row.id))||row;
      const record={
        path:latest.path,start:latest.start,end:latest.end,quote:latest.original,
        selection:latest.pdf?.selectionText,note:latest.request,
        sourceContext:latest.sourceContext,
        draftSelection:!!latest.pdf?.draftAnchor,approximate:latest.pdf?.approximate===true,
      };
      const message=await ide('direct',{records:[record],target,shortcut});
      removeRow(latest);
      await flush(true).catch(()=>{});
      say(message+' 已从批注栏删除。');
    },
    locate(row){
      if(hooks.locateNote(row))return;
      if(row.line&&row.path)void ide('reveal',{where:{path:row.path,line:row.line,column:1}}).catch(error=>say(error.message));
      else say('这条批注的源码位置已变化，请重新圈选。');
    },
    async direct(target,shortcut=''){
      if(!active||opening||nativeBusy||attaching)throw new Error('请等当前操作结束。');
      const draft=hooks.quickRequest();
      if(!draft)throw new Error('请重新选中正文并输入要交接的文字。');
      const message=await ide('direct',{records:[draft.record],target,shortcut});
      draft.finish();
      say(message);
    },
    async attach(target,shortcut=''){
      if(!active||opening||nativeBusy||attaching)return;
      if(!hooks.settleDraft()){say('请先保存批注，再附到对话框。');return;}
      const records=hooks.snapshot().map(row=>({noteId:row.id,path:row.path,start:row.start,end:row.end,quote:row.original,
        selection:row.pdf?.selectionText,note:row.request,sourceContext:row.sourceContext,
        draftSelection:!!row.pdf?.draftAnchor,approximate:row.pdf?.approximate===true}));
      if(!records.length){say('没有可定位的批注。');return;}
      attaching=true;review.setAttaching(true);
      try {
        await flush(true);
        const message=await ide('attach',{records,target,shortcut});
        say(message+(stale.length?' 有 '+stale.length+' 条批注待重新定位，未附上。':''));
      }catch(error){say(error.message);}
      finally{attaching=false;review.setAttaching(false);}
    }
  });
  let renderPending=false;
  globalThis.paperPdfRenderNotes=()=>{
    if(renderPending)return;
    renderPending=true;
    queueMicrotask(()=>{renderPending=false;review.render();});
  };
  globalThis.paperPdfShowNote=(id,focus)=>{if(!stopped&&active)review.open(id,focus);};

  function announceRestore(payload, auto=false){
    const parts=[];
    if(payload.cleared)parts.push('已清理 '+payload.cleared+' 条已归档批注');
    if(payload.reanchored)parts.push('已重新定位 '+payload.reanchored+' 条未处理批注');
    if(stale.length)parts.push(stale.length+' 条批注待重新定位，内容已保留');
    if(parts.length)say((auto?'已自动更新 PDF：':'')+parts.join('，')+'。');
    else if(auto)say('已自动更新 PDF。');
  }

  async function performRefresh({auto=false, pending=0, skipDirtyCheck=false}={}){
    if(!active||opening||nativeBusy||attaching||!hooks.canLeave())return false;
    if(!skipDirtyCheck&&richDirty()){
      if(!auto)say('请先推送或撤销富文本修订，再刷新。');
      return false;
    }
    if(auto&&isEditingNote())return false;
    if(!hooks.settleDraft())return false;
    let restoring=false;
    try{
      if(!auto){
        const main=hooks.inspect().main;
        await ide('refresh',{where:{path:main}});
      }
      opening=true;
      if(saving)await saving;
      await control('draft',{draft:draft()});
      lock(auto
        ? '检测到 '+pending+' 条批注已归档，正在自动更新 PDF…'
        : '正在用 VS Code 已保存的源码刷新 PDF…', false);
      const payload=await control('restore');
      restoring=true;
      stale=await hooks.loadState(payload);
      review.render();
      snapshotStamp=JSON.stringify(draft());
      announceRestore(payload, auto);
      return true;
    }catch(error){
      if(restoring){active=false;want=true;lock('正在重新接续已保存的批注…',false);}
      if(auto)autoRetryAfter=Date.now()+10000;
      say((auto?'自动更新 PDF 失败：':'')+error.message);
      return false;
    }finally{
      opening=false;
      if(active){if(gate.open)gate.close();document.body.dataset.paperpdfActive='true';}
      else void tick();
    }
  }

  globalThis.paperPdfNativeRefresh=()=>performRefresh({auto:false});
  globalThis.paperPdfChangeProject=async name=>{
    if(!active||opening||nativeBusy||attaching||pushing||richDirty()||
        !hooks.canLeave()||!hooks.settleDraft())
      throw new Error('请先处理未保存的批注或富文本修订。');
    await flush(true);
    opening=true;
    try{
      await hooks.changeProject(name);
      const saved=await control('restore');
      staleMain=saved.main;
      stale=await hooks.loadState(saved);
      review.render();snapshotStamp=JSON.stringify(draft());
      announceRestore(saved);
    }finally{opening=false;}
  };

  // Duplicate tabs must not write over one another's annotation drafts.
  async function release(){
    if(!active||opening||nativeBusy||pushing||richDirty()||!hooks.canLeave()||!hooks.settleDraft())return false;
    opening=true;
    try{
      if(saving)await saving;
      await control('release',{draft:draft()});
      active=false;want=false;
      lock('另一预览标签已接续。可以切回此预览。');
      return true;
    }catch(error){say(error.message);return false;}
    finally{opening=false;}
  }
  function handleForwardEvent(event){
    if(!event||!Number.isInteger(event.seq)||event.seq<=lastForwardSeq)return;
    lastForwardSeq=event.seq;
    if(!active||opening){
      queuedForward=event;
      return;
    }
    void control('forward-ack',{seq:event.seq}).catch(()=>{});
    void hooks.forwardTo?.(event);
  }
  function flushQueuedForward(){
    if(!queuedForward||!active||opening)return;
    const next=queuedForward;
    queuedForward=null;
    void control('forward-ack',{seq:next.seq}).catch(()=>{});
    void hooks.forwardTo?.(next);
  }
  function connectEvents(){
    if(stopped||eventStream||typeof EventSource!=='function')return;
    try{
      const es=new EventSource(prefix+'events?client='+encodeURIComponent(client));
      es.addEventListener('forward',e=>{
        try{handleForwardEvent(JSON.parse(e.data));}catch{}
      });
      es.onerror=()=>{
        if(stopped){es.close();if(eventStream===es)eventStream=null;}
      };
      eventStream=es;
    }catch{}
  }

  resume.onclick=()=>{want=true;void tick();};
  async function tick(){
    if(polling||opening||stopped)return;
    polling=true;
    try{
      const state=await control('lease',{wants:want,visible:document.visibilityState==='visible'});
      if(!state.mine){
        if(active){
          active=false;want=false;
          lock('另一预览标签已接续。可以切回此预览。');
        }else if(want)lock('正在保存旧预览的批注并接续到此窗口…',false);
        return;
      }
      if(!active){
        lock('正在载入论文和已保存的批注…',false);
        const saved=await control('restore');
        staleMain=saved.main;
        stale=await hooks.loadState(saved);
        review.render();
        snapshotStamp=JSON.stringify(draft());
        serverBuild=state.build||'';
        active=true;want=false;gate.close();
        document.body.dataset.paperpdfActive='true';
        announceRestore(saved);
      } else if(serverBuild&&state.build&&state.build!==serverBuild){
        if(!nativeBusy&&!attaching&&!pushing&&!richDirty()&&!isEditingNote()&&hooks.canLeave()&&hooks.settleDraft()){
          await flush(true);
          location.reload();
          return;
        }
      }
      if(state.forward)handleForwardEvent(state.forward);
      flushQueuedForward();
      if(state.handoff){
        if(!await release())say('另一预览标签正在等待当前操作完成。');
      }else if(state.archiveReady&&state.archivePending>0){
        if(Date.now()>=autoRetryAfter){
          if(nativeBusy||attaching||pushing||richDirty()||isEditingNote()||!hooks.canLeave()){
            if(!deferredArchiveNotice){
              deferredArchiveNotice=true;
              say('检测到 '+state.archivePending+' 条已归档批注，完成当前输入后将自动更新 PDF。');
            }
          }else{
            deferredArchiveNotice=false;
            await performRefresh({auto:true, pending:state.archivePending});
          }
        }else await flush();
      }else{
        deferredArchiveNotice=false;
        await flush();
      }
    }catch(error){
      if(!active)lock(error.message);
      else say(error.message);
    }finally{polling=false;}
  }
  lock('正在打开论文…',false);
  connectEvents();
  void tick();
  setInterval(tick,1350);
  setInterval(()=>{
    if(active&&!opening&&!pushing&&!richDirty())void hooks.sync();
  },2200);
  document.addEventListener('visibilitychange',()=>{
    if(active&&!opening){
      void control('visibility',{visible:document.visibilityState==='visible'}).catch(()=>{});
      if(document.visibilityState==='hidden')void flush().catch(()=>{});
    }
  });
  window.addEventListener('pagehide',()=>{
    stopped=true;
    if(eventStream){eventStream.close();eventStream=null;}
    if(!active||opening||nativeBusy||pushing||richDirty()||!hooks.canLeave()||!hooks.settleDraft())return;
    const payload=draft();
    if(new Blob([JSON.stringify(payload)]).size<60000)void control('release',{draft:payload},true).catch(()=>{});
  });
  window.addEventListener('pageshow',()=>{if(stopped){stopped=false;active=false;want=true;connectEvents();void tick();}});
}
