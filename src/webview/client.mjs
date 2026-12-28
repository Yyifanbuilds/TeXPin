import {bindUI, tr, uiElement as make} from './i18n.mjs';
import {pushDraft} from './editor/merge.mjs';
import {documentBounds, findUnescapedPercent, splitLatexSentences} from './editor/prose.mjs';
import {mountReviewUi} from './review-ui.mjs';

const prefix='/__paperpdf/';
const client=crypto.randomUUID().replaceAll('-','');

export function paperOptions(options) {
  if ((options?.method || 'GET').toUpperCase()!=='POST') return options;
  const headers=new Headers(options.headers);
  headers.set('X-PaperPDF-Client',client);
  headers.set('X-TeXPin-Language',document.documentElement.lang);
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
const CJK_JOIN_RE=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？；：、（）【】《》“”‘’「」『』—…]/u;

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
export function tidyLatexSource(source){
  const text=String(source||'').replace(/\r\n?/g,'\n');
  const lines=text.split('\n');
  const {start:docStart,end:docEnd}=documentBounds(lines);
  if(docStart<0)return text;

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
  const response=await fetch(prefix+route,{method:'POST',headers:{'Content-Type':'application/json','X-TeXPin-Language':document.documentElement.lang},
    body:JSON.stringify({client,...data}),keepalive,signal:keepalive?undefined:AbortSignal.timeout(6000)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||tr('论文工作台连接失败。', 'Could not connect to TeXPin.'));
  return result;
}

export function startPaperWorkbench(hooks) {
  const notice=make('div',{className:'paperpdf-notice',role:'status',hidden:true});
  const gate=make('dialog',{id:'paperpdf-gate',className:'paperpdf-dialog'});
  const gateHeading=make('h2',{textContent:'TeXPin'});
  document.title='TeXPin';
  const gateStatus=make('p',{id:'paperpdf-state',role:'status'});
  const resume=make('button',{id:'paperpdf-continue',type:'button',textContent:['在此预览继续', 'Continue here']});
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
  document.addEventListener('texpin-language',()=>{notice.hidden=true;});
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
      flush().catch(error=>say(tr('批注暂未保存：', 'Notes have not been saved. ')+error.message));
    },140);
  }
  globalThis.paperPdfDraftChanged=scheduleSave;

  async function ide(action, data) {
    if(!active||opening||nativeBusy)throw new Error(tr('请等当前操作结束。', 'Wait for the current operation to finish.'));
    nativeBusy=true;
    try {
      const incoming=await control('ide',{action,...data});
      for(let attempt=0;attempt<35;attempt++){
        const state=await control('ide-status',{id:incoming.id});
        if(state.state==='done'){
          if(!state.ok)throw Object.assign(new Error(state.message),{code:state.code});
          return state.message;
        }
        await new Promise(resolve=>setTimeout(resolve,800));
      }
      throw new Error(tr('VS Code 没有确认该操作。', 'VS Code did not confirm the operation.'));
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

  const [ask]=makeActionBtn(['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z','M12 7v6','M9 10h6'],['提问 / 批注', 'Ask / Note']);
  bindUI(ask, ['选中文字后提问或添加批注', 'Select text to ask a question or add a note'], 'title');
  ask.onpointerdown=event=>event.preventDefault();
  ask.onclick=()=>{if(!hooks.annotate())say(tr('请先选中要提问或批注的文字。', 'Select some text to ask a question or add a note.'));};
  const richAnchor=document.getElementById('rich-save-btn');
  if(richAnchor&&richAnchor.parentElement===actionsHost)richAnchor.after(ask);
  else actionsHost.prepend(ask);

  const [tidyBtn]=makeActionBtn(['M3 6h18','M3 12h13','M3 18h16','m17 11 2 2 4-4'],['TeX 梳理', 'Format TeX']);
  tidyBtn.id='texpin-tidy-button';
  bindUI(tidyBtn, ['整理当前 .tex 正文为一句一行、段间空一行（不改动公式、图表与注释）', 'Put each sentence on a new line and separate paragraphs with a blank line. Equations, figures, tables and comments stay intact.'], 'title');
  actionsHost.append(tidyBtn);
  tidyBtn.onclick=async()=>{
    if(!active||opening||nativeBusy||pushing)return;
    const mainPath=hooks.inspect().main;
    if(!/\.tex$/i.test(mainPath||'')){say(tr('TeX 梳理仅支持当前 .tex 文件。', 'Format TeX works on the current .tex file only.'));return;}
    if(richDirty()){say(tr('请先推送或撤销当前富文本修订，再执行 TeX 梳理。', 'Apply or undo your rich text edits before formatting the TeX file.'));return;}
    if(!hooks.settleDraft()){say(tr('请先保存正在输入的批注，再执行 TeX 梳理。', 'Save your note before formatting the TeX file.'));return;}
    tidyBtn.disabled=true;
    try{
      await flush(true);
      const snap=await control('edit-source');
      const before=snap.text,after=tidyLatexSource(before);
      if(before===after){
        say(tr('当前 .tex 已经是一句一行、段间空一行格式，无需梳理。', 'The file already uses one sentence per line and a blank line between paragraphs.'));
        return;
      }
      const beforeLines=before.split('\n').length,afterLines=after.split('\n').length;
      await ide('push-source',{path:snap.path,before,after});
      say(tr('TeX 梳理完成（'+beforeLines+' 行 → '+afterLines+' 行），正在刷新 PDF…','Formatted TeX ('+beforeLines+' → '+afterLines+' lines). Refreshing PDF…'));
      await performRefresh({auto:false,skipDirtyCheck:true});
    }catch(error){say(error.message);}
    finally{tidyBtn.disabled=false;}
  };

  globalThis.paperPdfPushAndRefresh=async(snapshot,{resolve,committed})=>{
    if(!active||pushing)throw new Error(tr('请等当前操作结束。草稿已保留。', 'Wait for the current operation to finish. Your draft is safe.'));
    pushing=true;
    try{
      // A source lookup or automatic refresh can start just before Ctrl+S.
      // Keep the requested snapshot, and let the writer continue typing.
      const deadline=Date.now()+30000;
      while(active&&(opening||nativeBusy)&&Date.now()<deadline){
        await new Promise(done=>setTimeout(done,80));
      }
      if(!active||opening||nativeBusy)throw new Error(tr('上一次操作还未结束，草稿已保留。请稍后再推送。', 'An operation is still in progress. Your draft is safe. Try applying your edits again shortly.'));
      if(!hooks.settleDraft())throw new Error(tr('请先保存当前批注，再推送编辑。', 'Save the current note before applying edits.'));
      await flush(true);
      const saved=await pushDraft(snapshot,{
        read:()=>control('edit-source'),
        write:patch=>ide('push-source',patch),
        pause:ms=>new Promise(done=>setTimeout(done,ms)),
        resolve,
      });
      if(!saved){say(tr('已取消推送，草稿仍可编辑。', 'Canceled. You can keep editing your draft.'));return;}
      committed(saved);
      say((saved.merged?tr('已合并最新源码并保存。', 'Merged with the latest source and saved. '):tr('已保存。', 'Saved. '))+(richDirty()?tr('后续输入保留为新修订。', 'Further edits are pending.'):''));
      await performRefresh({skipDirtyCheck:true});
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
      if(!active||opening||nativeBusy||attaching)throw new Error(tr('请等当前操作结束。', 'Wait for the current operation to finish.'));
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
      say(message+tr(' 已从批注栏删除。', ' Removed from Notes.'));
    },
    locate(row){
      if(hooks.locateNote(row))return;
      if(row.line&&row.path)void ide('reveal',{where:{path:row.path,line:row.line,column:1}}).catch(error=>say(error.message));
      else say(tr('这条批注的源码位置已变化，请重新圈选。', 'The source has changed. Select the passage again.'));
    },
    async direct(target,shortcut=''){
      if(!active||opening||nativeBusy||attaching)throw new Error(tr('请等当前操作结束。', 'Wait for the current operation to finish.'));
      const draft=hooks.quickRequest();
      if(!draft)throw new Error(tr('请重新选中正文并输入要交接的文字。', 'Select the passage again and enter a message for the assistant.'));
      const message=await ide('direct',{records:[draft.record],target,shortcut});
      draft.finish();
      say(message);
    },
    async attach(target,shortcut=''){
      if(!active||opening||nativeBusy||attaching)return;
      if(!hooks.settleDraft()){say(tr('请先保存批注，再附到对话框。', 'Save your note before attaching it to a chat.'));return;}
      const records=hooks.snapshot().map(row=>({noteId:row.id,path:row.path,start:row.start,end:row.end,quote:row.original,
        selection:row.pdf?.selectionText,note:row.request,sourceContext:row.sourceContext,
        draftSelection:!!row.pdf?.draftAnchor,approximate:row.pdf?.approximate===true}));
      if(!records.length){say(tr('没有可定位的批注。', 'No notes are linked to the current source.'));return;}
      attaching=true;review.setAttaching(true);
      try {
        await flush(true);
        const message=await ide('attach',{records,target,shortcut});
        say(message+(stale.length?tr(' 有 '+stale.length+' 条批注待重新定位，未附上。',' Skipped notes that need new anchors: '+stale.length+'.'):''));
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
    if(payload.cleared)parts.push(tr('已清理 '+payload.cleared+' 条已归档批注','Archived notes cleared: '+payload.cleared));
    if(payload.reanchored)parts.push(tr('已重新定位 '+payload.reanchored+' 条未处理批注','Notes reanchored: '+payload.reanchored));
    if(stale.length)parts.push(tr(stale.length+' 条批注待重新定位，内容已保留','Notes kept for manual reanchoring: '+stale.length));
    if(parts.length)say((auto?tr('已自动更新 PDF：', 'PDF updated automatically. '):'')+parts.join(tr('，','. '))+tr('。','.'));
    else if(auto)say(tr('已自动更新 PDF。', 'PDF updated automatically.'));
  }

  async function performRefresh({auto=false, pending=0, skipDirtyCheck=false}={}){
    if(!active||opening||nativeBusy||attaching||!hooks.canLeave())return false;
    if(!skipDirtyCheck&&richDirty()){
      if(!auto)say(tr('请先推送或撤销富文本修订，再刷新。', 'Apply or undo rich text edits before refreshing.'));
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
      if(!globalThis.paperPdfRichMode?.())lock(auto
        ? tr('检测到 '+pending+' 条批注已归档，正在自动更新 PDF…','Notes archived: '+pending+'. Refreshing PDF…')
        : tr('正在用 VS Code 已保存的源码刷新 PDF…', 'Refreshing the PDF from the source saved in VS Code…'), false);
      const payload=await control('restore');
      restoring=true;
      stale=await hooks.loadState(payload);
      review.render();
      snapshotStamp=JSON.stringify(draft());
      announceRestore(payload, auto);
      return true;
    }catch(error){
      if(restoring&&!globalThis.paperPdfRichMode?.()){active=false;want=true;lock(tr('正在重新接续已保存的批注…', 'Reconnecting to saved notes…'),false);}
      if(auto)autoRetryAfter=Date.now()+10000;
      say((auto?tr('自动更新 PDF 失败：', 'Automatic PDF refresh failed. '):'')+error.message);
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
      throw new Error(tr('请先处理未保存的批注或富文本修订。', 'Save or discard pending notes and rich text edits first.'));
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
      lock(tr('另一预览标签已接续。可以切回此预览。', 'Another tab is active. You can resume here.'));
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
          lock(tr('另一预览标签已接续。可以切回此预览。', 'Another tab is active. You can resume here.'));
        }else if(want)lock(tr('正在保存旧预览的批注并接续到此窗口…', 'Saving notes from the previous tab and resuming here…'),false);
        return;
      }
      if(!active){
        lock(tr('正在载入论文和已保存的批注…', 'Loading your paper and saved notes…'),false);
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
        if(!await release())say(tr('另一预览标签正在等待当前操作完成。', 'Another preview is waiting for the current operation to finish.'));
      }else if(state.archiveReady&&state.archivePending>0){
        if(Date.now()>=autoRetryAfter){
          if(nativeBusy||attaching||pushing||richDirty()||isEditingNote()||!hooks.canLeave()){
            if(!deferredArchiveNotice){
              deferredArchiveNotice=true;
              say(tr('检测到 '+state.archivePending+' 条已归档批注，完成当前输入后将自动更新 PDF。','Notes archived: '+state.archivePending+'. The PDF will refresh when you finish typing.'));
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
  lock(tr('正在打开论文…', 'Opening your paper…'),false);
  connectEvents();
  void tick();
  setInterval(tick,1350);
  setInterval(()=>{
    if(active&&!opening&&!pushing)void hooks.sync();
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
