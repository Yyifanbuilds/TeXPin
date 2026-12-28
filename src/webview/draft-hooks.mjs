import {bindUI} from './i18n.mjs';

import {rectLocation} from './selection.mjs';

const $=id=>document.getElementById(id);
const norm=value=>String(value??'').replace(/\r\n?/g,'\n');
const pathKey=value=>String(value??'').replaceAll('\\','/').toLowerCase();
const lineAt=(text,offset)=>text.slice(0,offset).split('\n').length;
const positionContext=(text,start,end)=>({
  before:Array.from(text.slice(Math.max(0,start-100),start)).slice(-96).join('').replace(/^[\uDC00-\uDFFF]/u,''),
  after:Array.from(text.slice(end,end+100)).slice(0,96).join('').replace(/[\uD800-\uDBFF]$/u,''),
});
const node=(tag,className)=>Object.assign(document.createElement(tag),{className});

export function mountNotes({locate,changed}) {
  const dialog=$('chat-quick'),input=$('chat-quick-input'),form=$('chat-quick-form'),handle=$('chat-quick-handle');
  const button=$('chat-quick-send'),direct=$('chat-quick-direct-send'),status=$('chat-quick-status'),attach=$('annotations-send');
  const rows=new Map(),pending=new Map();
  let sequence=0,current=null,anchor=null,dragged=null,closedAfterSave=false;
  let relocationEpoch=0,lastRevision='',renderPending=false;

  function notify() {
    attach.disabled=!rows.size||attach.dataset.attaching==='true';
    globalThis.paperPdfRenderNotes?.();
    globalThis.paperPdfDraftChanged?.();
    changed?.();
  }
  function placeDialog() {
    if(!dialog.matches(':popover-open')||!anchor)return;
    const width=dialog.offsetWidth, height=dialog.offsetHeight;
    const x=dragged?.x??anchor.left;
    const below=anchor.selectionBottom??anchor.top;
    const above=(anchor.selectionTop??anchor.top)-height-7;
    const y=dragged?.y??(below+height+13>innerHeight&&above>6?above:below+6);
    dialog.style.left=Math.max(8,Math.min(x,innerWidth-width-8))+'px';
    dialog.style.top=Math.max(8,Math.min(y,innerHeight-height-8))+'px';
  }
  function resize() {
    input.style.height='auto';
    input.style.height=Math.max(84,Math.min(input.scrollHeight,280))+'px';
    button.disabled=direct.disabled=!current||!input.value.trim();
    placeDialog();
  }
  input.addEventListener('input',resize);
  window.addEventListener('resize',placeDialog);
  handle.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    e.preventDefault();
    const rect=dialog.getBoundingClientRect(), dx=e.clientX-rect.left,dy=e.clientY-rect.top;
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove=move=>{dragged={x:move.clientX-dx,y:move.clientY-dy};placeDialog();};
    handle.onlostpointercapture=()=>{handle.onpointermove=null;};
  });
  handle.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    const r=dialog.getBoundingClientRect();
    dragged={x:r.left+(e.key==='ArrowLeft'?-12:e.key==='ArrowRight'?12:0),y:r.top+(e.key==='ArrowUp'?-12:e.key==='ArrowDown'?12:0)};
    placeDialog();e.preventDefault();
  };
  const directPending=()=>direct.getAttribute('aria-busy')==='true';
  function hidePopoverAsync(){
    queueMicrotask(()=>{
      if(current||!dialog.matches(':popover-open'))return;
      closedAfterSave=true;dialog.hidePopover();
      queueMicrotask(()=>{closedAfterSave=false;});
    });
  }
  function clear({hide=true}={}){
    current=null;anchor=null;dragged=null;input.value='';status.textContent='';
    if(hide&&dialog.matches(':popover-open')){
      closedAfterSave=true;dialog.hidePopover();
      queueMicrotask(()=>{closedAfterSave=false;});
    }
    resize();
  }
  function commitCurrent({showNote=false,hide=true}={}){
    const active=current, text=input.value;
    if(!active||!text.trim())return null;
    const {source,path,version,name,start,end,pdf}=active;
    const quote=source.slice(start,end);
    if(!quote.trim()){
      clear({hide});
      return null;
    }
    const row={
      id:++sequence,path,fileName:name,version,line:lineAt(source,start),start,end,
      sourceContext:positionContext(source,start,end),anchorOrigin:null,original:quote,request:text,
      style:null,pdf,reviewed:false,proposed:null,reviewReply:'',changes:null,group:null,order:null,
    };
    rows.set(row.id,row);
    clear({hide});notify();
    if(showNote)globalThis.paperPdfShowNote?.(row.id,false);
    return row;
  }
  function dismissCurrent({hide=true,deferHide=false}={}){
    if(closedAfterSave||!current||directPending())return;
    if(input.value.trim()){
      commitCurrent({showNote:false,hide:hide&&!deferHide});
      if(hide&&deferHide)hidePopoverAsync();
    }else if(!hide){
      clear({hide:false});
    }
  }
  dialog.addEventListener('beforetoggle',e=>{
    if(e.newState!=='closed'||closedAfterSave)return;
    dismissCurrent({hide:false});
  });
  dialog.addEventListener('toggle',e=>{
    if(e.newState==='open'||closedAfterSave)return;
    dismissCurrent({hide:false});
  });
  dialog.addEventListener('focusout',e=>{
    const next=e.relatedTarget;
    if(next&&!dialog.contains(next))dismissCurrent({hide:true,deferHide:true});
  });
  function open(record, position) {
    const old=[...rows.values()].find(row=>row.path===record.path&&row.start===record.start&&row.end===record.end&&
      row.pdf?.selectionText===record.pdf?.selectionText);
    if(old){globalThis.paperPdfShowNote?.(old.id);return true;}
    if(current&&input.value.trim()&&(current.path!==record.path||current.start!==record.start||current.end!==record.end||
        current.pdf?.selectionText!==record.pdf?.selectionText)){
      commitCurrent({showNote:false,hide:false});
      const dup=[...rows.values()].find(row=>row.path===record.path&&row.start===record.start&&row.end===record.end&&
        row.pdf?.selectionText===record.pdf?.selectionText);
      if(dup){globalThis.paperPdfShowNote?.(dup.id);return true;}
    }
    current=record;anchor=position;dragged=null;status.textContent='';
    dialog.style.width=Math.min(640,Math.max(440,innerWidth*.62))+'px';
    if(!dialog.matches(':popover-open'))dialog.showPopover();
    resize(); input.focus({preventScroll:true});
    return true;
  }
  form.addEventListener('submit',e=>{
    e.preventDefault();
    if(!current)return;
    if(!input.value.trim()){
      clear();
      return;
    }
    commitCurrent({showNote:true});
  });

  function restore(savedRows,sources,allowed) {
    rows.clear();pending.clear();relocationEpoch++;clear();
    const set=new Set([...allowed].map(pathKey));
    const stale=[];
    for(const row of savedRows) {
      if(Number.isSafeInteger(row.id)&&row.id>0)sequence=Math.max(sequence,row.id);
      const text=norm(sources[row.path]?.source),src=sources[row.path];
      if(!set.has(pathKey(row.path))||src?.version!==row.version||!Number.isSafeInteger(row.id)||row.id<1||
          rows.has(row.id)||!Number.isInteger(row.start)||!Number.isInteger(row.end)||row.start<0||row.end<=row.start||
          row.end>text.length||text.slice(row.start,row.end)!==row.original){
        stale.push(row);continue;
      }
      rows.set(row.id,{...row,fileName:row.fileName||String(row.path).split(/[\\/]/).at(-1),line:lineAt(text,row.start)});
    }
    notify();
    return stale;
  }
  function updateNote(id,request) {
    const row=rows.get(id);
    if(!row||!request.trim())return false;
    if(row.request!==request){row.request=request;globalThis.paperPdfDraftChanged?.();}
    return true;
  }
  function removeNote(id) {
    if(!rows.delete(id))return false;
    pending.delete(id);notify();return true;
  }
  function quickRequest() {
    if(!current||!input.value.trim())return null;
    const active=current, value=input.value;
    const {source,path,start,end,pdf}=active;
    return {record:{path,start,end,quote:source.slice(start,end),selection:pdf?.selectionText,note:value,
      sourceContext:positionContext(source,start,end),draftSelection:!!pdf?.draftAnchor,approximate:!!pdf?.approximate},
      finish(){if(current===active&&input.value===value)clear();}};
  }
  function markPushed(path,version){
    let count=0;
    for(const row of rows.values()) if(pathKey(row.path)===pathKey(path)&&row.pdf?.draftAnchor){
      row.pdf.draftAnchor.pushedVersion=version;count++;
    }
    if(count)globalThis.paperPdfDraftChanged?.();
    return count;
  }

  const queue=[];
  let locating=0;
  function pump(){
    while(locating<2&&queue.length){
      const {row,revision,epoch}=queue.shift();
      if(epoch!==relocationEpoch||revision!==lastRevision||rows.get(row.id)!==row)continue;
      locating++;
      void locate(row,revision).then(boxes=>{
        if(epoch!==relocationEpoch||lastRevision!==revision||rows.get(row.id)!==row||!boxes?.length)return;
        row.pdf={...row.pdf,pdf_revision:revision,rectangles:boxes};
        if(renderPending)return;
        renderPending=true;queueMicrotask(()=>{renderPending=false;notify();});
      }).catch(()=>{}).finally(()=>{locating--;pump();});
    }
  }
  function relocate(row,revision){
    if(!row.line||pending.get(row.id)===revision)return;
    pending.set(row.id,revision);
    queue.push({row,revision,epoch:relocationEpoch});pump();
  }

  const panesWithNoteMarks = new WeakSet();
  function paint(pane,viewer,revision,primary){
    if(!revision||!viewer.pdfDocument)return;
    if(primary&&lastRevision!==revision){
      lastRevision=revision;relocationEpoch++;pending.clear();queue.length=0;
    }
    if(!rows.size&&!panesWithNoteMarks.has(pane))return;
    const existing=new Map([...pane.querySelectorAll('[data-texpin-note-mark]')].map(el=>[el.dataset.texpinNoteMark,el]));
    const retained=new Set(), placed=new Map();
    const get=(key,view,tag,className)=>{
      retained.add(key);
      let el=existing.get(key);
      if(!el){el=node(tag,className);el.dataset.texpinNoteMark=key;view.div.append(el);}
      return el;
    };
    for(const row of rows.values()){
      if(row.pdf?.pdf_revision!==revision||!row.pdf.rectangles?.length){
        if(primary)relocate(row,revision);
        continue;
      }
      let pinned=false;
      for(const [i,item] of row.pdf.rectangles.entries()){
        const at=rectLocation(viewer,item);
        if(!at)continue;
        const {view,x,y,width,height}=at;
        const span=get(row.id+':'+i,view,'div','pdf-comment-highlight');
        Object.assign(span.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
        if(pinned)continue;
        const existingRows=placed.get(item.page)||[];
        let py=y+height/2;
        while(existingRows.some(old=>Math.abs(old-py)<24))py+=24;
        existingRows.push(py);placed.set(item.page,existingRows);
        const pin=get(row.id+':pin',view,'button','pdf-comment-pin');
        pin.type='button';pin.textContent=String(row.id);const label=['批注 '+row.id,'Note '+row.id];
        bindUI(pin,label,'title');bindUI(pin,label,'aria-label');
        Object.assign(pin.style,{left:Math.min(view.div.clientWidth-28,Math.max(4,x-28))+'px',top:py+'px'});
        pin.onclick=()=>globalThis.paperPdfShowNote?.(row.id);
        pinned=true;
      }
    }
    for(const [key,el] of existing) if(!retained.has(key))el.remove();
    if(retained.size)panesWithNoteMarks.add(pane); else panesWithNoteMarks.delete(pane);
  }
  function settle(){
    if(!current||!input.value.trim())return true;
    commitCurrent({showNote:false});
    return !current||!input.value.trim();
  }
  function cancelQuick(){
    if(current&&!input.value.trim())clear();
  }
  return {snapshot:()=>[...rows.values()],restore,updateNote,removeNote,quickRequest,markPushed,open,paint,
    settle,pending:()=>!!current&&!!input.value.trim(),clear,cancelQuick};
}
