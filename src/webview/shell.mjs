
import {tr, bindUI, initLabels, setUILanguage} from './i18n.mjs';
import * as pdfjs from '/vendor/pdfjs/build/pdf.mjs';
import {EventBus,PDFViewer,PDFLinkService,PDFFindController,FindState} from '/vendor/pdfjs/web/pdf_viewer.mjs';
import {startPaperWorkbench,paperOptions} from './client.mjs';
import {createPdfComparison,keyName} from './review-ui.mjs';
import {mountZoomDial,mountOutline,centerPdfHorizontally,keepPdfCentered,createRightDoubleClickRouter} from './navigation.mjs';
import {mountBoxSelection,mountSmoothTextSelection,pdfPoint,rectLocation,resolveSelection,selectedText} from './selection.mjs';
import {mountNotes} from './draft-hooks.mjs';
import {mountRichEditor} from './editor/rich-editor.mjs';

const $=id=>document.getElementById(id);
const normalizePath=value=>String(value||'').replaceAll('\\','/').toLowerCase();
const normal=value=>String(value||'').replace(/\r\n?/g,'\n');
const cap=(x,a,b)=>Math.max(a,Math.min(b,x));
const preview=$('preview'), richHost=$('rich-editor'), fileMenu=$('file-menu'),settings=$('settings-menu'), status=$('status');
const modeSwitch=$('right-mode-switch'), modePdfBtn=$('mode-pdf-btn'), modeRichBtn=$('mode-rich-btn'), richSaveBtn=$('rich-save-btn');
const engine=$('tex-engine'), markdown=$('markdown-preview'), previewMode=$('markdown-pdf-toggle'),log=$('log');
const compile=$('compile'), paper=$('pdf-paper'), style=$('outline-style');
const outlineNode=$('pdf-outline'), panButton=$('pan-mode'), syncMarks=new Set();
const defaults={theme:'paper-white','outline-style':'wheel',language:'system','pdf-paper':'original',
  'editor-mode':'default','source-font-size':'14','forward-shortcut':'Ctrl+E','pdf-box-auto-comment':'on','auto-save':'off','auto-compile':'on','miktex-install':'off',
  'rich-font-scale':'100'};
const LEGACY_THEMES={
  eclipse:'paper-white',idea:'paper-white',neo:'paper-white','base16-light':'paper-white',
  'solarized-light':'warm-ivory',
  'gray-dfdfdf':'soft-stone','gray-d2d2d2':'soft-stone','gray-25':'soft-stone','gray-50':'soft-stone',
  nord:'nordic',
  cobalt:'midnight','ayu-dark':'midnight','material-palenight':'midnight',
  'gruvbox-dark':'espresso',
  'solarized-dark':'forest',
  dracula:'obsidian',monokai:'obsidian','gray-75':'obsidian','material-darker':'obsidian',
};
const normalizeTheme=value=>LEGACY_THEMES[value]??value;
const stateText={
  zh:['正在打开…','已保存 · 编译成功','正在编译…','已保存 · Markdown 预览','源码已更新；批注归档后将自动刷新，也可点「刷新 PDF」立即同步','编译失败，请查看日志。','选字','拖动','刷新 PDF'],
  en:['Opening…','Saved · Compiled','Compiling…','Saved · Markdown preview','Source changed. Refresh PDF or archive your notes to update.','Compilation failed. See the log.','Select','Pan','Refresh PDF'],
  tw:['正在開啟…','已儲存 · 編譯成功','正在編譯…','已儲存 · Markdown 預覽','原始碼已更新，可按「重新整理 PDF」立即同步','編譯失敗，請查看日誌。','選字','拖動','重新整理 PDF'],
  ja:['開いています…','保存済み · コンパイル完了','コンパイル中…','保存済み · Markdown プレビュー','ソースが変更されました。PDF を更新してください。','コンパイルに失敗しました。ログをご確認ください。','選択','移動','PDF を更新'],
  fr:['Ouverture…','Enregistré · Compilé','Compilation…','Enregistré · Aperçu Markdown','La source a changé. Actualisez le PDF.','Échec de la compilation. Voir le journal.','Sélection','Main','Actualiser le PDF'],
  de:['Wird geöffnet…','Gespeichert · Kompiliert','Kompilierung…','Gespeichert · Markdown-Vorschau','Die Quelle wurde geändert. Aktualisieren Sie das PDF.','Kompilierung fehlgeschlagen. Siehe Protokoll.','Auswahl','Hand','PDF aktualisieren'],
  es:['Abriendo…','Guardado · Compilado','Compilando…','Guardado · Vista Markdown','La fuente ha cambiado. Actualice el PDF.','Error de compilación. Consulte el registro.','Selección','Mano','Actualizar PDF'],
};
const localeKeys=['project','reload','download','entry','choose','cancel','apply','language','system','editorMode','defaultMode','sourceFont','forward','paper','original','green','gray','outlineStyle','wheel','timeline','palette','light','dark','saveSettings','compiling','autoSave','autoCompile','engine','engineAuto','miKTeX','pdfPreview','install','panHelp','note'];
const localeValues={
  en:['Project settings','Reload file','Download PDF','Main file','Choose file','Cancel','Apply','Language','System','Editor mode','Standard','Source font size','Go to PDF shortcut','PDF background','White (original)','Pale green','Dark grey','Outline style','Wheel','Timeline','Theme','Light','Dark','Save settings','Compiling…','Auto-save','Auto-compile','Compiler','Automatic','Allow MiKTeX to install missing packages','PDF preview','Install missing packages and recompile','Space to pan · Alt + Space to zoom','Ask or annotate'],
  tw:['專案設定','重新讀取檔案','下載 PDF','論文主檔案','選擇檔案','取消','套用','語言','跟隨系統','編輯模式','一般編輯','原始碼字級','原始碼定位 PDF 快捷鍵','PDF 背景','白色（原始）','淺綠色','深灰色','章節目錄樣式','輪盤','章節時間線','配色','淺色','深色','儲存設定','正在編譯…','自動儲存','自動編譯','編譯引擎','自動辨識','允許 MiKTeX 自動安裝缺少的套件','PDF 預覽','安裝套件並重新編譯','空白鍵拖動 · Alt + 空白鍵縮放','新增批註'],
  ja:['プロジェクト設定','ファイルを再読み込み','PDF をダウンロード','メインファイル','ファイルを選択','キャンセル','適用','言語','システム設定','編集モード','標準編集','ソースの文字サイズ','PDF 位置のショートカット','PDF の背景','白（元の PDF）','薄い緑','濃い灰色','目次のスタイル','ホイール','章のタイムライン','テーマ','ライト','ダーク','設定を保存','コンパイル中…','自動保存','自動コンパイル','コンパイラ','自動認識','MiKTeX の自動インストールを許可','PDF プレビュー','インストールして再コンパイル','Space で移動 · Alt + Space で拡大縮小','注釈を追加'],
  fr:['Paramètres du projet','Recharger le fichier','Télécharger le PDF','Fichier principal','Choisir un fichier','Annuler','Appliquer','Langue','Système','Mode d’édition','Édition normale','Taille du texte source','Raccourci source vers PDF','Fond du PDF','Blanc (original)','Vert pâle','Gris foncé','Style du sommaire','Roue','Chronologie des chapitres','Thème','Clair','Sombre','Enregistrer','Compilation…','Enregistrement automatique','Compilation automatique','Compilateur','Automatique','Autoriser les installations MiKTeX','Aperçu PDF','Installer puis recompiler','Espace pour déplacer · Alt + Espace pour zoomer','Ajouter une note'],
  de:['Projekteinstellungen','Datei neu laden','PDF herunterladen','Hauptdatei','Datei auswählen','Abbrechen','Anwenden','Sprache','System','Bearbeitungsmodus','Normale Bearbeitung','Quelltextgröße','Tastenkürzel Quelle zu PDF','PDF-Hintergrund','Weiß (Original)','Hellgrün','Dunkelgrau','Gliederungsstil','Rad','Kapitel-Zeitleiste','Farbschema','Hell','Dunkel','Einstellungen speichern','Kompilierung…','Automatisch speichern','Automatisch kompilieren','Compiler','Automatisch','MiKTeX-Installationen zulassen','PDF-Vorschau','Installieren und neu kompilieren','Leertaste zum Verschieben · Alt + Leertaste zum Zoomen','Notiz hinzufügen'],
  es:['Ajustes del proyecto','Recargar archivo','Descargar PDF','Archivo principal','Elegir archivo','Cancelar','Aplicar','Idioma','Sistema','Modo de edición','Edición normal','Tamaño de fuente del código','Atajo de código a PDF','Fondo del PDF','Blanco (original)','Verde claro','Gris oscuro','Estilo del índice','Rueda','Cronología de capítulos','Tema','Claro','Oscuro','Guardar ajustes','Compilando…','Guardado automático','Compilación automática','Compilador','Automático','Permitir instalaciones de MiKTeX','Vista previa PDF','Instalar y recompilar','Espacio para mover · Alt + Espacio para ampliar','Añadir nota'],
};
const supplemental={
  en:{projectHelp:'Use a path relative to this project, or choose a file.',languageHelp:'Follows the system language. Defaults to English when unavailable.',forwardHelp:'Enter a shortcut such as Ctrl+E. Press Enter or leave the field to save, Esc to cancel.',box:'Open the note composer after a box selection',settingsSaved:'Settings are saved and restored automatically.',autoHelp:'Auto-compile requires auto-save.',miKTeXHelp:'Download missing packages for this preview.'},
  tw:{projectHelp:'選擇檔案或輸入相對於目前專案的路徑。',languageHelp:'跟隨系統語言，無法辨識時使用英文。',forwardHelp:'輸入組合鍵如 Ctrl+E，按 Enter 或離開輸入框儲存，Esc 取消。',box:'框選後自動開啟 PDF 批註（無需右鍵）',settingsSaved:'設定會自動儲存，下次開啟時復原。',autoHelp:'自動編譯需先啟用自動儲存。',miKTeXHelp:'啟用後可下載缺少的套件，僅影響此預覽。'},
};
const languageToggle=$('language-toggle');
initLabels();
const translateNodes=[...document.querySelectorAll('[data-l],[data-l-label]')].map(el=>{
  const label=el.hasAttribute('data-l-label');return {el,label,key:label?el.dataset.lLabel:el.dataset.l,original:label?el.label:el.textContent};
});
let language='zh',preferences={...defaults},statusKind=0;
let model=null,pdfTask=null,pdfBuild='',loading=false,compiling=false,navigating=false,savingSettings=Promise.resolve(),polling=false;
let conf=false,mdMode=false,richMode=false,richSaving=false,zoom=100,panMode=false,space=false,spaceZoom=false,drag=null,readingAnchor=null,lastRightPdfPos=null,suppressRichScrollSync=false,refreshStatus=false;
let compare,notes,outline,box,zoomDial,richEditor,renderNotesFrame=0,paintGeneration=0;
let lastMarkdown='',pendingForward=false,queuedRange=null;
const rightClickRouter=createRightDoubleClickRouter();
function message(text,error=false){
  statusKind=-1;status.textContent=text;status.title=text;status.dataset.error=String(error);
}
function setStatus(kind,error=false){
  statusKind=kind;status.textContent=stateText[language][kind];status.title=status.textContent;status.dataset.error=String(error);
  status.dataset.activity=kind===1||kind===3?'ready':kind===2?'busy':'idle';
}
function translate(){
  const value=preferences.language==='system'?navigator.language:preferences.language;
  language=/^zh-(TW|HK|MO)/i.test(value)?'tw':/^zh/i.test(value)?'zh':value.split('-')[0];
  if(!stateText[language])language='en';
  document.documentElement.lang=language==='tw'?'zh-TW':language==='zh'?'zh-CN':language;
  setUILanguage(language);
  languageToggle.title=language==='en'?'切换到简体中文':'Switch to English';
  languageToggle.setAttribute('aria-label',languageToggle.title);
  const row=localeValues[language], labels=row?Object.fromEntries(localeKeys.map((key,i)=>[key,row[i]])):{};
  for(const {el,label,key,original} of translateNodes){
    const text=labels[key]??supplemental[language]?.[key]??(language==='zh'?null:supplemental.en[key])??original;
    if(label)el.label=text;else el.textContent=text;
  }
  compile.querySelector('.compile-idle').textContent=stateText[language][8];
  $('pan-label').textContent=stateText[language][panMode?7:6];
  if(statusKind>=0)setStatus(statusKind,status.dataset.error==='true');
  else if(model){
    // A transient message may refer to an operation in the previous language.
    const state=compiling?2:conf?4:mdMode?3:model.sync?1:5;
    setStatus(state,state===5);
  }
}
async function request(name,body) {
  const options=body===undefined?{}:paperOptions({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const response=await fetch('/'+name,options);
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||tr('本地预览请求失败。', 'The local preview request failed.'));
  return result;
}
function saveSetting(key,value) {
  preferences[key]=String(value);
  const sent=preferences[key];
  const task=savingSettings.catch(()=>{}).then(()=>request('preferences',{[key]:sent}));
  savingSettings=task;
  return task;
}
Object.assign(preferences,await request('preferences').catch(()=>({})));

function popover(button,menu,align='left'){
  const place=()=>{
    if(!menu.matches(':popover-open'))return;
    const anchor=button.getBoundingClientRect(), width=menu.offsetWidth;
    const x=align==='right'?anchor.right-width:anchor.left;
    menu.style.left=cap(x,8,Math.max(8,innerWidth-width-8))+'px';
    menu.style.top=(button.closest('#app-toolbar')?.getBoundingClientRect().bottom+6??anchor.bottom+6)+'px';
  };
  menu.addEventListener('toggle',()=>{button.setAttribute('aria-expanded',String(menu.matches(':popover-open')));place();});
  button.onclick=()=>{if(menu.matches(':popover-open'))menu.hidePopover();else {menu.showPopover();place();}};
  window.addEventListener('resize',place);
}
popover($('file-menu-button'),fileMenu);
popover($('settings-menu-button'),settings,'right');
popover($('compile-menu-button'),$('compile-menu'));
function option(id,cb=()=>{}) {
  const input=$(id);
  const property=input.type==='checkbox'?'checked':'value';
  const value=preferences[id];
  if(property==='checked')input.checked=value==='on';
  else if(input.tagName!=='SELECT'||Array.from(input.options).some(o=>o.value===value))input.value=value;
  input.onchange=()=>{
    const value=property==='checked'?(input.checked?'on':'off'):input.value;
    void saveSetting(id,value).catch(error=>message(error.message,true));cb(value);
  };
  return input;
}
function setTheme(value){
  const resolved=normalizeTheme(value);
  const select=$('theme');
  const valid=Array.from(select.options).some(o=>o.value===resolved)?resolved:'paper-white';
  select.value=valid;
  document.body.dataset.theme=valid;
  const dark=select.querySelector('optgroup:last-child');
  document.body.dataset.color=[...dark.children].some(x=>x.value===valid)?'dark':'light';
}
preferences.theme=normalizeTheme(preferences.theme);
option('theme',setTheme);setTheme(preferences.theme);
function changeLanguage(){
  const anchor=richMode?richEditor?.saveScrollState():null;
  translate();
  updateView();
  richEditor?.invalidateLayout();
  if(richEditor){
    updateRichSaveBtn(richEditor.dirtyCount());
    if(anchor)richEditor.restoreScroll(anchor);
    if(pendingEditBoxes.length){
      const changes=new Map(richEditor.getPendingRevisions().map(r=>[r.blockId,r]));
      for(const entry of pendingEditBoxes){
        const change=changes.get(entry.blockId);
        if(change){entry.action=change.action;entry.summary=change.summary;}
      }
    }
    queuePaint();
  }
  document.dispatchEvent(new Event('texpin-language'));
}
option('language',changeLanguage);translate();
languageToggle.onpointerdown=e=>e.preventDefault();
languageToggle.onclick=()=>{
  const select=$('language');
  select.value=language==='en'?'zh-CN':'en';
  select.dispatchEvent(new Event('change'));
};
option('editor-mode');option('source-font-size');
if(preferences['pdf-paper']==='black')preferences['pdf-paper']='gray';
option('pdf-paper',v=>preview.dataset.paper=v);preview.dataset.paper=paper.value;
option('outline-style',v=>{outline?.setStyle(v);compare?.setOutlineStyle(v);});
option('pdf-box-auto-comment');
option('auto-save',()=>{$('auto-compile').disabled=!$('auto-save').checked;});
option('auto-compile');$('auto-compile').disabled=!$('auto-save').checked;
option('miktex-install');
const forward=$('forward-shortcut');
forward.value=preferences['forward-shortcut'];
let oldShortcut=forward.value;
function saveForward(){
  const value=forward.value.trim()||'Ctrl+E';
  forward.value=value;oldShortcut=value;
  void saveSetting('forward-shortcut',value).catch(error=>message(error.message,true));
}
forward.onfocus=()=>oldShortcut=forward.value;
forward.onblur=saveForward;
forward.onkeydown=e=>{
  if(e.key==='Enter'||e.key==='Escape'){
    if(e.key==='Escape')forward.value=oldShortcut;
    e.preventDefault();forward.blur();
  }else if((e.ctrlKey||e.altKey||e.metaKey)&&keyName(e)){
    e.preventDefault();forward.value=keyName(e);
  }
};
$('settings-save').onclick=async()=>{
  try{
    await savingSettings;
    bindUI($('settings-save-status'),['设置已保存。','Settings saved.']);
  }catch(error){bindUI($('settings-save-status'),error.message);}
};

pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/build/pdf.worker.mjs';
const pdfEvents=new EventBus(),links=new PDFLinkService({eventBus:pdfEvents,externalLinkTarget:2,externalLinkRel:'noopener noreferrer'});
const find=new PDFFindController({eventBus:pdfEvents,linkService:links});
const viewerEl=$('pdf-viewer');
const viewer=new PDFViewer({container:preview,viewer:viewerEl,eventBus:pdfEvents,linkService:links,
  findController:find,annotationEditorMode:-1,removePageBorders:true,imageResourcesPath:'/vendor/pdfjs/web/images/'});
links.setViewer(viewer);
keepPdfCentered(preview,viewer);
outline=mountOutline(outlineNode,preview,viewer,pdfEvents,style.value,next=>{
  style.value=next;
  compare?.setOutlineStyle(next);
  void saveSetting('outline-style',next).catch(error=>message(error.message,true));
},group=>{
  if(!richMode)return false;
  richEditor.scrollToHeading(group);
  if(richSyncBound){
    const side=compare?.surface(pdfBuild);
    if(side){
      lockSync('rich');
      side.viewer.scrollPageIntoView({pageNumber:group.page,destArray:group.dest||undefined});
      centerPdfHorizontally(side.pane,side.viewer,group.page);
    }
  }
  return true;
},{
  extraScroller:richHost,
  getScroller:()=>richMode?richHost:preview,
  activeGroupIndex:groups=>richEditor.activeGroupIndex(groups),
});
let richSyncBound=false,syncLock='',syncLockTimer=null,syncFrame=0,syncPendingSource='',syncAnchorsCache=null,modeSwitchEpoch=0,syncCalibrationAnchor=null;
let pendingEditBoxes=[],pendingEditStamp='',pendingEditEpoch=0,pendingEditTimer=null;
function lockSync(owner,ms=180){
  syncLock=owner;
  clearTimeout(syncLockTimer);
  syncLockTimer=setTimeout(()=>{syncLock='';},ms);
}
function capturePdfHeadingAnchors(pdfPane,pdfViewer){
  const pts=[];
  if(!pdfViewer?.pagesCount)return pts;
  for(const group of outline.getGroups()){
    const view=pdfViewer.getPageView(group.page-1);
    if(!view?.div)continue;
    let pdfY=view.div.offsetTop;
    if(group.dest&&Number.isFinite(group.dest[3])&&view.viewport?.height){
      const pt=view.viewport.convertToViewportPoint(group.dest[2]||0,group.dest[3]);
      if(pt)pdfY+=pt[1]*view.div.clientHeight/view.viewport.height;
    }
    pts.push({group,pdfY});
  }
  return pts;
}
function combineAnchors(richAnchors,pdfAnchors,richMax,pdfMax,cal=null){
  const pdfByGroup=new Map(pdfAnchors.map(a=>[a.group,a.pdfY]));
  const raw=[];
  for(const {richY,group} of richAnchors){
    const pdfY=pdfByGroup.get(group);
    if(!Number.isFinite(pdfY))continue;
    if(richY>8&&pdfY>8&&richY<richMax-8&&pdfY<pdfMax-8)raw.push({r:richY,p:pdfY});
  }
  const hasCal=cal&&Number.isFinite(cal.r)&&Number.isFinite(cal.p);
  const startPt=(hasCal&&cal.r<=4)?{r:0,p:cap(cal.p,0,pdfMax)}:{r:0,p:0};
  const endPt=(hasCal&&cal.r>=richMax-4)?{r:richMax,p:cap(cal.p,0,pdfMax)}:{r:richMax,p:pdfMax};
  const pts=[startPt];
  if(hasCal&&cal.r>4&&cal.r<richMax-4){
    const calP=cap(cal.p,0,pdfMax);
    for(const pt of raw){
      if(pt.r<cal.r-16&&pt.p<calP-16){
        const prev=pts.at(-1);
        if(pt.r>prev.r+8&&pt.p>prev.p+8)pts.push(pt);
      }
    }
    pts.push({r:cal.r,p:calP});
    for(const pt of raw){
      if(pt.r>cal.r+16&&pt.p>calP+16){
        const prev=pts.at(-1);
        if(pt.r>prev.r+8&&pt.p>prev.p+8)pts.push(pt);
      }
    }
  }else{
    for(const pt of raw){
      if(pt.p<=startPt.p+8||pt.p>=endPt.p-8)continue;
      const prev=pts.at(-1);
      if(pt.r>prev.r+8&&pt.p>prev.p+8)pts.push(pt);
    }
  }
  pts.push(endPt);
  return pts;
}
function buildSyncAnchors(side){
  const richMax=Math.max(1,richHost.scrollHeight-richHost.clientHeight);
  const pdfMax=Math.max(1,side.pane.scrollHeight-side.pane.clientHeight);
  const groups=outline.getGroups();
  const pdfScale=side.viewer?.currentScale||0;
  const richEpoch=richEditor?.getLayoutEpoch?.()??0;
  if(
    syncAnchorsCache&&
    syncAnchorsCache.pdfBuild===pdfBuild&&
    syncAnchorsCache.pane===side.pane&&
    syncAnchorsCache.viewer===side.viewer&&
    syncAnchorsCache.groups===groups&&
    syncAnchorsCache.richMax===richMax&&
    syncAnchorsCache.pdfMax===pdfMax&&
    Math.abs(syncAnchorsCache.pdfScale-pdfScale)<1e-6&&
    syncAnchorsCache.richFontScale===richFontScale&&
    syncAnchorsCache.richEpoch===richEpoch&&
    syncAnchorsCache.cal===syncCalibrationAnchor
  ){
    return syncAnchorsCache.pts;
  }
  const pts=combineAnchors(
    richEditor.getHeadingAnchors(groups),
    capturePdfHeadingAnchors(side.pane,side.viewer),
    richMax,pdfMax,syncCalibrationAnchor
  );
  syncAnchorsCache={pdfBuild,pane:side.pane,viewer:side.viewer,groups,richMax,pdfMax,pdfScale,richFontScale,richEpoch,cal:syncCalibrationAnchor,pts};
  return pts;
}
async function waitCompareSurface(timeoutMs=2600){
  const deadline=Date.now()+timeoutMs;
  while(Date.now()<deadline){
    const side=compare?.surface(pdfBuild);
    if(side)return side;
    await new Promise(r=>setTimeout(r,60));
  }
  return compare?.surface(pdfBuild)||null;
}
async function centerLeftPdfOnRichPoint(info){
  if(!pdfBuild||pdfBuild!==model?.pdf_revision){
    message(tr('PDF 尚未准备好，请先等待编译完成。', 'The PDF is not ready yet. Wait for the build to finish.'),true);
    return;
  }
  if(compare&&!compare.isOpen())compare.setOpen(true);
  const side=await waitCompareSurface();
  if(!side||!richMode)return;
  const hit=await locateRevisionBox(info,pdfBuild,{allowStale:!model?.sync});
  if(!hit){
    message(tr('当前位置暂未找到对应的 PDF 区域。', 'Could not find this location in the PDF.'),true);
    return;
  }
  const curSide=compare?.surface(pdfBuild);
  if(!curSide||!richMode)return;
  const view=curSide.viewer.getPageView(hit.page-1);
  if(view&&!view.pdfPage&&curSide.viewer.pdfDocument){
    try{view.setPdfPage(await curSide.viewer.pdfDocument.getPage(hit.page));}catch{}
  }
  const at=rectLocation(curSide.viewer,hit);
  if(!at?.view?.div)return;
  const targetCenterY=at.view.div.offsetTop+at.y+at.height/2;
  const maxScroll=Math.max(0,curSide.pane.scrollHeight-curSide.pane.clientHeight);
  const targetScrollTop=cap(Math.round(targetCenterY-curSide.pane.clientHeight/2),0,maxScroll);
  if(syncFrame){cancelAnimationFrame(syncFrame);syncFrame=0;syncPendingSource='';}
  lockSync('rich');
  if(curSide.viewer.currentPageNumber!==hit.page)curSide.viewer.currentPageNumber=hit.page;
  curSide.pane.scrollTop=targetScrollTop;
  centerPdfHorizontally(curSide.pane,curSide.viewer,hit.page);
  curSide.viewer.update();
  compare.refreshOutline?.();

  // Re-calibrate left-right bound scrolling around this exact point!
  syncCalibrationAnchor={r:richHost.scrollTop,p:targetScrollTop};

  // Visual pulse on the centered target in Left Compare PDF
  dropSyncMarks();
  const mark=document.createElement('div');
  mark.className='sync-highlight';
  Object.assign(mark.style,{left:at.x+'px',top:at.y+'px',width:Math.max(18,at.width)+'px',height:Math.max(12,at.height)+'px'});
  at.view.div.append(mark);
  syncMarks.add(mark);
  setTimeout(()=>{mark.remove();syncMarks.delete(mark);},1600);
  message(richSyncBound?tr('已在左侧对照居中展示，并重新校准左右翻页绑定。', 'Centered the passage in the reference PDF and realigned linked scrolling.'):tr('已在左侧对照居中展示对应内容。', 'Centered the passage in the reference PDF.'));
}
function captureTopPdfProbes(pdfPane,pdfViewer){
  const probes=[];
  if(!pdfViewer?.pagesCount)return probes;
  const viewRect=pdfPane.getBoundingClientRect();
  if(viewRect.width<=0||viewRect.height<=0)return probes;
  const curPage=pdfViewer.currentPageNumber||1;
  for(let p=Math.max(1,curPage-1);p<=Math.min(pdfViewer.pagesCount,curPage+1)&&probes.length<3;p++){
    const view=pdfViewer.getPageView(p-1);
    const pageEl=view?.div;
    if(!pageEl)continue;
    const pRect=pageEl.getBoundingClientRect();
    if(pRect.bottom<viewRect.top+10||pRect.top>viewRect.bottom-10)continue;
    const spans=pageEl.querySelectorAll('.textLayer span');
    let lastY=-1e9;
    for(const sp of spans){
      const txt=sp.textContent?.trim();
      if(!txt||txt.length<2)continue;
      const r=sp.getBoundingClientRect();
      if(r.width<4||r.height<4||r.bottom<viewRect.top+12||r.top>viewRect.top+viewRect.height*0.6)continue;
      const cy=(r.top+r.bottom)/2;
      if(Math.abs(cy-lastY)<22)continue;
      const pt=pdfPoint(pdfViewer,pageEl,(r.left+r.right)/2,cy);
      if(pt){probes.push(pt);lastY=cy;if(probes.length>=3)break;}
    }
  }
  return probes;
}
function jumpSurfaceToPos(pane,v,pos){
  if(!pos||!v?.pagesCount)return false;
  const page=cap(pos.page,1,v.pagesCount),view=v.getPageView(page-1);
  if(!view?.div?.clientHeight)return false;
  if(v.currentPageNumber!==page)v.currentPageNumber=page;
  pane.scrollTop=Math.max(0,view.div.offsetTop+pos.y*view.div.clientHeight);
  centerPdfHorizontally(pane,v,page);
  v.update();
  return true;
}
function interpSync(pts,val,fromKey,toKey){
  if(val<=pts[0][fromKey])return pts[0][toKey];
  const last=pts.at(-1);
  if(val>=last[fromKey])return last[toKey];
  for(let i=0;i<pts.length-1;i++){
    const a=pts[i],b=pts[i+1];
    if(val>=a[fromKey]&&val<=b[fromKey]){
      const span=Math.max(1,b[fromKey]-a[fromKey]);
      const t=(val-a[fromKey])/span;
      return a[toKey]+t*(b[toKey]-a[toKey]);
    }
  }
  return last[toKey];
}
function syncScrollFrom(source){
  if(!richMode||!richSyncBound||syncLock&&syncLock!==source)return;
  if(!compare?.surface(pdfBuild))return;
  syncPendingSource=source;
  if(syncFrame)return;
  syncFrame=requestAnimationFrame(()=>{
    syncFrame=0;
    const src=syncPendingSource;
    syncPendingSource='';
    if(syncLock&&syncLock!==src)return;
    const cur=compare?.surface(pdfBuild);
    if(!cur||!richMode||!richSyncBound)return;
    const pts=buildSyncAnchors(cur);
    if(src==='rich'){
      const target=interpSync(pts,richHost.scrollTop,'r','p');
      if(Math.abs(target-cur.pane.scrollTop)<0.5)return;
      lockSync('rich');
      cur.pane.scrollTop=target;
    }else{
      const target=interpSync(pts,cur.pane.scrollTop,'p','r');
      if(Math.abs(target-richHost.scrollTop)<0.5)return;
      lockSync('pdf');
      richHost.scrollTop=target;
    }
  });
}
async function locateRevisionBox(rev,revision,{allowStale=false}={}){
  const tried=new Set();
  const candidates=[rev.line,rev.line+1,rev.line-1,rev.startLine,rev.endLine]
    .filter(n=>Number.isInteger(n)&&n>=1);
  for(const line of candidates){
    if(tried.has(line))continue;
    tried.add(line);
    try{
      const hits=await boxesAt({path:model.path,line},revision,{allowStale});
      if(hits?.length)return hits[0];
    }catch{}
  }
  return null;
}
function schedulePendingEditPins(immediate=false){
  clearTimeout(pendingEditTimer);
  pendingEditTimer=null;
  if(!richEditor?.isDirty()){
    pendingEditBoxes=[];
    pendingEditStamp='';
    pendingEditEpoch++;
    queuePaint();
    return;
  }
  if(immediate){
    void refreshPendingEditPins();
  }else{
    pendingEditTimer=setTimeout(()=>{pendingEditTimer=null;void refreshPendingEditPins();},260);
  }
}
async function refreshPendingEditPins(){
  if(!richEditor||richSaving||conf||loading||compiling||!model?.sync||!pdfBuild||pdfBuild!==model.pdf_revision)return;
  if(richMode&&!compare?.isOpen())return;
  const revs=richEditor.getPendingRevisions().filter(r=>r.hasPdfBox);
  if(!revs.length){
    pendingEditBoxes=[];pendingEditStamp='';queuePaint();return;
  }
  const stamp=`${pdfBuild}|${model.version}|${revs.map(r=>`${r.index}:${r.blockId}:${r.line}`).join(',')}`;
  if(stamp===pendingEditStamp&&pendingEditBoxes.length){
    queuePaint();
    return;
  }
  const epoch=++pendingEditEpoch;
  const revision=pdfBuild;
  // Each lookup may start SyncTeX. Bound the number in flight and stop
  // scheduling work for a preview that has already been superseded.
  const current=()=>epoch===pendingEditEpoch&&revision===pdfBuild&&!richSaving&&!compiling&&!loading&&!conf;
  const resolved=new Array(revs.length);
  let next=0;
  async function locateNext(){
    while(current()&&next<revs.length){
      const index=next++,rev=revs[index];
      const box=await locateRevisionBox(rev,revision,{allowStale:true});
      if(box)resolved[index]={...rev,box};
    }
  }
  await Promise.all(Array.from({length:Math.min(3,revs.length)},locateNext));
  if(!current())return;
  pendingEditStamp=stamp;
  pendingEditBoxes=resolved.filter(Boolean);
  queuePaint();
}
const panesWithEditPins=new WeakSet();
function paintPendingEditPins(pane,v,revision){
  if(!pendingEditBoxes.length&&!panesWithEditPins.has(pane))return;
  const existing=new Map([...pane.querySelectorAll('[data-texpin-edit-pin]')].map(el=>[el.dataset.texpinEditPin,el]));
  const retained=new Set();
  if(revision&&v?.pdfDocument&&pendingEditBoxes.length){
    const placed=new Map();
    for(const entry of pendingEditBoxes){
      const at=rectLocation(v,entry.box);
      if(!at)continue;
      const {view,x,y,height}=at;
      const key=`${entry.blockId}:${entry.index}`;
      retained.add(key);
      let pin=existing.get(key);
      if(!pin){
        pin=document.createElement('button');
        pin.type='button';
        pin.className='pdf-edit-sphere';
        pin.dataset.texpinEditPin=key;
        view.div.append(pin);
      }else if(pin.parentElement!==view.div){
        view.div.append(pin);
      }
      pin.textContent=String(entry.index);
      const tip=tr(`待推送修订 #${entry.index}（${entry.action}）：${entry.summary}（点击前往富文本查看）`,
        `Pending change #${entry.index} (${entry.action}): ${entry.summary}. Click to review in Rich Text.`);
      pin.title=tip;
      pin.setAttribute('aria-label',tip);
      // Avoid vertical collision with existing amber note pins and sibling red spheres on this page
      let usedY=placed.get(entry.box.page);
      if(!usedY){
        usedY=[...view.div.querySelectorAll('.pdf-comment-pin')].map(n=>parseFloat(n.style.top)).filter(Number.isFinite);
        placed.set(entry.box.page,usedY);
      }
      let py=y+height/2;
      while(usedY.some(old=>Math.abs(old-py)<26))py+=26;
      usedY.push(py);
      const leftPx=Math.min(view.div.clientWidth-30,Math.max(6,x-30));
      Object.assign(pin.style,{left:leftPx+'px',top:py+'px'});
      pin.onclick=ev=>{
        ev.stopPropagation();
        if(!richMode)setRightMode('rich',{skipAutoLocate:true});
        requestAnimationFrame(()=>richEditor.scrollToBlock(entry.blockId));
      };
    }
  }
  for(const [key,el] of existing) if(!retained.has(key))el.remove();
  if(retained.size)panesWithEditPins.add(pane); else panesWithEditPins.delete(pane);
}
function openRichNote(captured,anchor=null){
  if(!captured||!model)return false;
  if(captured.dirty){
    message(tr('当前段落有未推送改动，请先按 Ctrl+S 推送编辑后再提问或添加批注。', 'This paragraph has pending edits. Press Ctrl+S to apply them before asking a question or adding a note.'),true);
    return true;
  }
  const box=captured.box;
  const pos=anchor||{left:box.left,top:box.bottom,selectionTop:box.top,selectionBottom:box.bottom};
  notes.open({
    start:captured.start,end:captured.end,source:captured.source,version:captured.version,
    path:captured.path,name:model.name,
    pdf:{pdf_revision:pdfBuild,rectangles:[],selectionText:captured.selectionText,approximate:false},
  },pos);
  return true;
}
const warnRichUnsaved=e=>{e.preventDefault();e.returnValue='';};
function updateRichSaveBtn(count){
  const label=richSaveBtn.querySelector('.btn-label');
  if(label)bindUI(label,count?[`推送编辑（${count}）`,`Apply edits (${count})`]:['推送编辑','Apply edits']);
  richSaveBtn.disabled=richSaving||!count;
  richSaveBtn.dataset.dirty=String(count>0);
  if(count)window.addEventListener('beforeunload',warnRichUnsaved);
  else window.removeEventListener('beforeunload',warnRichUnsaved);
}
function loadRichDocument(source,path,version,force=false){
  suppressRichScrollSync=true;
  try{richEditor.load(source,path,version,force);}
  finally{requestAnimationFrame(()=>{suppressRichScrollSync=false;});}
  syncAnchorsCache=null;
  outline?.refresh?.();
}
let pushQueued=false, restorePdfScale=false;
async function saveRichEdits(){
  if(!richEditor?.isDirty()||!model)return;
  if(richHost.querySelector('.rich-conflicts')){
    if(!richMode)setRightMode('rich',{skipAutoLocate:true});
    message(tr('请核对重叠修订，或选择稍后处理。', 'Review the conflicts or choose Decide later.'));
    return;
  }
  if(richSaving||compiling||loading){
    pushQueued=true;
    message(tr('已记下推送请求，当前操作结束后继续。', 'Your edits will be applied when the current operation finishes.'));
    return;
  }
  richSaving=true;
  richEditor.setSaving(true);
  updateRichSaveBtn(richEditor.dirtyCount());
  try{
    const snap=richEditor.getSnapshot();
    await globalThis.paperPdfPushAndRefresh(snap,{
      resolve:changes=>{
        pushQueued=false;
        if(!richMode)setRightMode('rich',{skipAutoLocate:true});
        return richEditor.resolveConflicts(changes);
      },
      committed:saved=>{
        richEditor.acknowledge(snap,saved);
        syncAnchorsCache=null;
        schedulePendingEditPins(true);
      },
    });
  }catch(error){pushQueued=false;message(error.message,true);}
  finally{
    richSaving=false;
    richEditor.setSaving(false);
    queuePaint();
    updateRichSaveBtn(richEditor.dirtyCount());
    schedulePendingEditPins();
    resumeQueuedPush();
  }
}
function resumeQueuedPush(){
  if(!pushQueued||richSaving||compiling||loading)return;
  pushQueued=false;
  setTimeout(()=>void saveRichEdits(),0);
}
richSaveBtn.onclick=()=>void saveRichEdits();
richEditor=mountRichEditor({
  container:richHost,
  pdfjs,
  getNumbers:()=>({labels:model?.labels??{},citations:model?.citations??{},bibliography:model?.bibliography??[]}),
  onDirtyChange:count=>{
    updateRichSaveBtn(count);
    schedulePendingEditPins(count===0);
  },
  onSave:saveRichEdits,
  onAsk:(captured,anchor)=>openRichNote(captured,anchor),
  onReveal:(line,column=1)=>{if(model?.path)void globalThis.paperPdfNativeReveal?.({path:model.path,line,column}).then(msg=>{if(msg)message(msg);}).catch(e=>message(e.message,true));},
  onSyncToggle:enabled=>{
    richSyncBound=enabled;
    if(enabled){
      if(compare&&!compare.isOpen())compare.setOpen(true);
      setTimeout(()=>syncScrollFrom('rich'),260);
    }
  },
  onDoubleClickLocate:info=>{void centerLeftPdfOnRichPoint(info);},
  onContextMenu:e=>rightClickRouter.handle(e,richRightHandler,richHost),
  say:text=>message(text,false),
});
richHost.addEventListener('scroll',()=>{if(!suppressRichScrollSync)syncScrollFrom('rich');},{passive:true});
function setRightMode(next,opts={}){
  const wantRich=next==='rich';
  if(wantRich===richMode)return;
  const epoch=++modeSwitchEpoch;
  if(wantRich){
    if(model?.document_type!=='latex'){message(tr('富文本模式仅支持当前 .tex 论文。', 'Rich Text is available for the current .tex file only.'),true);return;}
    // Capture right-side PDF position, heading anchors, and visible text probes BEFORE hiding #preview!
    const savedPdfTop=preview.scrollTop;
    const savedPdfMax=Math.max(1,preview.scrollHeight-preview.clientHeight);
    const savedPdfPos=position();
    if(savedPdfPos)lastRightPdfPos=savedPdfPos;
    const pdfHeadingPts=capturePdfHeadingAnchors(preview,viewer);
    const probes=!opts.skipAutoLocate?captureTopPdfProbes(preview,viewer):[];

    richMode=true;
    if(!richSaving)loadRichDocument(model.source,model.path,model.version,false);
    updateView();
    if(!opts.skipAutoLocate)richEditor.clearPendingScroll?.();
    outline?.refresh?.();

    if(!opts.skipAutoLocate){
      // Frame 0: immediate anchor-interpolated jump so Rich-Text opens right at the PDF's reading position!
      const richMax=Math.max(1,richHost.scrollHeight-richHost.clientHeight);
      const pts=combineAnchors(richEditor.getHeadingAnchors(outline.getGroups()),pdfHeadingPts,richMax,savedPdfMax);
      lockSync('rich');
      richHost.scrollTop=interpSync(pts,savedPdfTop,'p','r');

      // If 绑定左栏翻页 is already ON, jump Left Compare PDF together with Right!
      if(richSyncBound&&savedPdfPos){
        const side=compare?.surface(pdfBuild);
        if(side){
          lockSync('rich');
          jumpSurfaceToPos(side.pane,side.viewer,savedPdfPos);
        }
      }

      // Pinpoint refinement via backward SyncTeX on the topmost visible right-PDF text spans
      if(probes.length&&pdfState().ready&&!richSaving&&!richEditor.isDirty()){
        void syncRequest('selection',{points:probes}).then(res=>{
          if(epoch!==modeSwitchEpoch||!richMode||richSaving||richEditor.isDirty()||richEditor.editing())return;
          const hit=res?.results?.map(r=>r.data).find(d=>d&&normalizePath(d.path)===normalizePath(model.path)&&d.line>0);
          if(hit){
            lockSync('rich');
            richEditor.scrollToSourceLine(hit.line);
            outline?.refresh?.();
          }
        }).catch(()=>{});
      }
    }else{
      richEditor.restoreScroll?.();
    }
    if(richEditor.isDirty())schedulePendingEditPins(true);
  }else{
    // Switching Rich-Text -> Right PDF: preserve reading position & show pending-edit red spheres!
    richEditor?.saveScrollState?.();
    const savedRichTop=richHost.scrollTop;
    const savedRichMax=Math.max(1,richHost.scrollHeight-richHost.clientHeight);
    const savedTopLine=!opts.skipAutoLocate?richEditor.topVisibleLine():0;
    const richHeadingPts=!opts.skipAutoLocate?richEditor.getHeadingAnchors(outline.getGroups()):[];

    richMode=false;
    richEditor.closePopovers();
    updateView();
    if(restorePdfScale&&viewer.pdfDocument){
      restorePdfScale=false;
      setZoom(zoom,true,null);
    }
    outline?.refresh?.();

    if(!opts.skipAutoLocate&&viewer.pagesCount){
      const pdfMax=Math.max(1,preview.scrollHeight-preview.clientHeight);
      const pts=combineAnchors(richHeadingPts,capturePdfHeadingAnchors(preview,viewer),savedRichMax,pdfMax);
      preview.scrollTop=interpSync(pts,savedRichTop,'r','p');
      centerPdfHorizontally(preview,viewer,viewer.currentPageNumber);
      viewer.update();

      if(savedTopLine>0&&pdfState().ready&&!richSaving){
        void boxesAt({path:model.path,line:savedTopLine},pdfBuild).then(hits=>{
          if(epoch!==modeSwitchEpoch||richMode||!hits?.length)return;
          const first=hits[0];
          const at=rectLocation(viewer,first);
          if(at?.view?.div){
            if(viewer.currentPageNumber!==first.page)viewer.currentPageNumber=first.page;
            preview.scrollTop=Math.max(0,at.view.div.offsetTop+at.y-72);
            centerPdfHorizontally(preview,viewer,first.page);
            viewer.update();
          }
        }).catch(()=>{});
      }
    }
    queuePaint();
    if(richEditor.isDirty())schedulePendingEditPins(true);
  }
}
modePdfBtn.onclick=()=>setRightMode('pdf');
modeRichBtn.onclick=()=>setRightMode('rich');
globalThis.paperPdfRichMode=()=>richMode;
globalThis.paperPdfRichDirty=()=>!!richEditor?.isDirty()||!!richEditor?.editing();
const MIN_ZOOM=50,MAX_ZOOM=200;
let committedZoom=100,baseFitScale=0,zoomGesture=null,wheelZoomTarget=null,wheelZoomFrame=0,wheelZoomLast=0,wheelZoomCommit=null;
let richFontScale=cap(Math.round(Number(preferences['rich-font-scale'])||100),MIN_ZOOM,MAX_ZOOM),richFontSaveTimer=null;
function applyRichFontScale(value,persist=false){
  richFontScale=cap(Number(value)||100,MIN_ZOOM,MAX_ZOOM);
  richHost.style.setProperty('--rich-font-scale',(richFontScale/100).toFixed(4));
  richEditor?.invalidateLayout?.();
  syncAnchorsCache=null;
  syncCalibrationAnchor=null;
  zoomDial?.update();
  outline?.refresh?.();
  if(persist){
    clearTimeout(richFontSaveTimer);
    richFontSaveTimer=setTimeout(()=>{
      richFontSaveTimer=null;
      void saveSetting('rich-font-scale',String(Math.round(richFontScale))).catch(()=>{});
    },180);
  }
}
applyRichFontScale(richFontScale,false);
richHost.addEventListener('wheel',e=>{
  if(!e.ctrlKey||!e.deltaY)return;
  e.preventDefault();
  zoomDial?.cancel?.();
  const modeScale=e.deltaMode===1?24:e.deltaMode===2?120:1;
  const dy=cap(e.deltaY*modeScale,-180,180);
  applyRichFontScale(richFontScale*Math.exp(-dy*0.00085),true);
},{passive:false});
zoomDial=mountZoomDial(
  $('zoom-fit'),
  $('pdf-zoom-dial'),
  ()=>richMode?richFontScale:zoom,
  (value,live)=>richMode?applyRichFontScale(value,!live):(live?previewZoom(value):setZoom(value)),
  ()=>richMode?applyRichFontScale(Math.round(richFontScale),true):commitZoom()
);

function position(){
  const page=viewer.currentPageNumber,v=viewer.getPageView(page-1);
  return v?.div.clientHeight?{page,y:(preview.scrollTop-v.div.offsetTop)/v.div.clientHeight,
    x:preview.scrollLeft/Math.max(1,preview.scrollWidth)}:null;
}
function keep(which){
  if(!which||!viewer.pagesCount)return;
  const page=cap(which.page,1,viewer.pagesCount),v=viewer.getPageView(page-1);
  if(!v?.div)return;
  if(viewer.currentPageNumber!==page)viewer.currentPageNumber=page;
  preview.scrollTop=v.div.offsetTop+which.y*v.div.clientHeight;
  centerPdfHorizontally(preview,viewer,page);
  viewer.update();
}
function dropSyncMarks(){for(const mark of syncMarks)mark.remove();syncMarks.clear();}
function captureFocalAnchor(fx,fy){
  if(!viewer.pagesCount)return null;
  const scrollLeft0=preview.scrollLeft,scrollTop0=preview.scrollTop;
  const vx=scrollLeft0+fx,vy=scrollTop0+fy;
  let page=viewer.currentPageNumber,view=viewer.getPageView(page-1);
  for(let p=Math.max(1,page-2);p<=Math.min(viewer.pagesCount,page+2);p++){
    const cand=viewer.getPageView(p-1);
    if(cand?.div&&vy>=cand.div.offsetTop&&vy<=cand.div.offsetTop+cand.div.clientHeight){page=p;view=cand;break;}
  }
  if(!view?.div?.clientHeight||!view?.div?.clientWidth)return null;
  return {
    page,fx,fy,scrollLeft0,scrollTop0,
    scrollHeight0:preview.scrollHeight,
    pageW0:view.div.clientWidth,
    pageCenter0:view.div.offsetLeft+view.div.clientWidth/2,
    cx:vx,cy:vy,
    relX:(vx-view.div.offsetLeft)/view.div.clientWidth,
    relY:(vy-view.div.offsetTop)/view.div.clientHeight,
  };
}
function clearZoomTransform(){
  zoomGesture=null;
  viewerEl.style.transform='';
  viewerEl.style.transformOrigin='';
  viewerEl.style.willChange='';
}
function cancelWheelZoom(){
  if(wheelZoomFrame){cancelAnimationFrame(wheelZoomFrame);wheelZoomFrame=0;}
  clearTimeout(wheelZoomCommit);wheelZoomCommit=null;
  wheelZoomTarget=null;wheelZoomLast=0;
}
function previewZoom(value,focal=null){
  const next=cap(Number(value)||100,MIN_ZOOM,MAX_ZOOM);
  zoom=next;
  if(!viewer.pagesCount){zoomDial.update();return;}
  if(!zoomGesture){
    const fx=focal?focal.x:preview.clientWidth/2;
    const fy=focal?focal.y:preview.clientHeight/2;
    const anchor=captureFocalAnchor(fx,fy);
    if(!anchor){setZoom(next);return;}
    zoomGesture={baseZoom:committedZoom,anchor};
    viewerEl.style.transformOrigin='0 0';
    viewerEl.style.willChange='transform';
    dropSyncMarks();
  }
  const {baseZoom,anchor}=zoomGesture;
  const r=next/baseZoom;
  const clientW=preview.clientWidth,clientH=preview.clientHeight;
  const tx=anchor.scrollLeft0+clientW/2-anchor.pageCenter0*r;
  const maxScrollY=Math.max(0,anchor.scrollHeight0*r-clientH);
  const clampedY=cap(anchor.cy*r-anchor.fy,0,maxScrollY);
  const ty=anchor.scrollTop0-clampedY;
  viewerEl.style.transform=`translate3d(${tx.toFixed(2)}px,${ty.toFixed(2)}px,0) scale(${r.toFixed(5)})`;
  zoomDial.update();
}
function commitZoom(){
  const gesture=zoomGesture;
  const target=cap(Math.round(zoom)||100,MIN_ZOOM,MAX_ZOOM);
  clearZoomTransform();
  zoom=target;
  if(!viewer.pagesCount){committedZoom=target;zoomDial.update();return;}
  if(Math.abs(target-committedZoom)>0.01){
    const scale=baseFitScale?baseFitScale*target/100:viewer.currentScale*target/committedZoom;
    committedZoom=target;
    viewer.currentScale=scale;
    if(gesture?.anchor){
      const a=gesture.anchor;
      const page=cap(a.page,1,viewer.pagesCount),v=viewer.getPageView(page-1);
      if(v?.div?.clientHeight&&v?.div?.clientWidth){
        if(viewer.currentPageNumber!==page)viewer.currentPageNumber=page;
        preview.scrollTop=Math.max(0,v.div.offsetTop+a.relY*v.div.clientHeight-a.fy);
        centerPdfHorizontally(preview,viewer,page);
        viewer.update();
      }
    }else{
      centerPdfHorizontally(preview,viewer,viewer.currentPageNumber);
    }
    dropSyncMarks();
  }else{
    centerPdfHorizontally(preview,viewer,viewer.currentPageNumber);
  }
  zoomDial.update();
  rememberPosition();
}
function setZoom(value,fit=false,anchor=position()) {
  cancelWheelZoom();
  zoomDial?.cancel?.();
  clearZoomTransform();
  const previous=committedZoom;
  zoom=committedZoom=cap(Math.round(Number(value)||100),MIN_ZOOM,MAX_ZOOM);
  if(viewer.pagesCount){
    if(fit){
      viewer.currentScaleValue='page-width';
      baseFitScale=viewer.currentScale;
      viewer.currentScale=baseFitScale*zoom/100;
    }else{
      const scale=baseFitScale?baseFitScale*zoom/100:viewer.currentScale*zoom/previous;
      viewer.currentScale=scale;
    }
    if(anchor)keep(anchor);
    else centerPdfHorizontally(preview,viewer,viewer.currentPageNumber);
  }
  dropSyncMarks();zoomDial.update();
}
let dimensions=[0,0],rememberPosTimer=0,rememberPosFrame=0;
function rememberPosition(){
  if(zoomGesture)return;
  if(preview.clientWidth===dimensions[0]&&preview.clientHeight===dimensions[1]&&viewer.pdfDocument){
    const pos=position();
    if(pos){readingAnchor={doc:viewer.pdfDocument,pos};lastRightPdfPos=pos;}
  }
}
function scheduleRememberPosition(){
  if(zoomGesture||rememberPosTimer||rememberPosFrame)return;
  rememberPosTimer=setTimeout(()=>{
    rememberPosTimer=0;
    rememberPosFrame=requestAnimationFrame(()=>{rememberPosFrame=0;rememberPosition();});
  },100);
}
preview.addEventListener('scroll',scheduleRememberPosition,{passive:true});
pdfEvents.on('updateviewarea',scheduleRememberPosition);
new ResizeObserver(()=>{
  if(zoomGesture||!preview.clientWidth||!preview.clientHeight)return;
  if(rememberPosTimer){clearTimeout(rememberPosTimer);rememberPosTimer=0;}
  if(rememberPosFrame){cancelAnimationFrame(rememberPosFrame);rememberPosFrame=0;}
  const width=preview.clientWidth,height=preview.clientHeight;
  const anchor=readingAnchor&&readingAnchor.doc===viewer.pdfDocument?readingAnchor.pos:position();
  const fit=width!==dimensions[0],h=height!==dimensions[1];dimensions=[width,height];
  if(fit)setZoom(zoom,true,anchor);else if(h)keep(anchor);
  rememberPosition();
}).observe(preview);
preview.addEventListener('wheel',e=>{
  if(!e.ctrlKey||!e.deltaY||!viewer.pagesCount)return;
  e.preventDefault();
  zoomDial?.cancel?.();
  const rect=preview.getBoundingClientRect();
  const focal={x:cap(e.clientX-rect.left,0,preview.clientWidth),y:cap(e.clientY-rect.top,0,preview.clientHeight)};
  const modeScale=e.deltaMode===1?24:e.deltaMode===2?120:1;
  const dy=cap(e.deltaY*modeScale,-180,180);
  const base=wheelZoomTarget??zoom;
  wheelZoomTarget=cap(base*Math.exp(-dy*0.00085),MIN_ZOOM,MAX_ZOOM);
  clearTimeout(wheelZoomCommit);
  if(!wheelZoomFrame){
    wheelZoomLast=0;
    const step=now=>{
      wheelZoomFrame=0;
      if(wheelZoomTarget===null)return;
      const dt=Math.min(48,Math.max(4,wheelZoomLast?now-wheelZoomLast:16));
      wheelZoomLast=now;
      const diff=wheelZoomTarget-zoom;
      if(Math.abs(diff)<0.14){
        const finalVal=cap(Math.round(wheelZoomTarget),MIN_ZOOM,MAX_ZOOM);
        wheelZoomTarget=null;wheelZoomLast=0;
        previewZoom(finalVal,focal);
        wheelZoomCommit=setTimeout(()=>{wheelZoomCommit=null;commitZoom();},70);
        return;
      }
      previewZoom(zoom+diff*(1-Math.exp(-dt/42)),focal);
      wheelZoomFrame=requestAnimationFrame(step);
    };
    wheelZoomFrame=requestAnimationFrame(step);
  }
},{passive:false});

function pdfState() {
  return {build:pdfBuild,revision:model?.version??'',ready:Boolean(model?.sync&&pdfBuild&&
    pdfBuild===model.pdf_revision&&!loading&&!compiling&&!conf&&!mdMode&&log.hidden)};
}
function visibleLayer(preferred){
  const left=compare?.surface(pdfBuild);
  const node=window.getSelection()?.anchorNode;
  if(left&&(preferred===left.pane||!preferred&&left.pane.contains(node)))return left;
  return {pane:preview,viewer};
}
function capture(r=null,pane=null,bodyOnly=false){
  const surface=visibleLayer(pane);
  return selectedText(surface.pane,surface.viewer,r,bodyOnly);
}
async function syncRequest(direction,detail={}){
  return request('sync',{direction,version:model.version,pdf_revision:pdfBuild,...detail});
}
async function reverse(selected){
  const response=await syncRequest('selection',{points:selected.points});
  const rows=response.results.map(r=>r.data).filter(Boolean);
  if(!rows.length)throw new Error(response.results.find(r=>r.error)?.error||tr('没有找到选区的 LaTeX 源码。', 'Could not find the LaTeX source for this selection.'));
  return rows;
}
async function mapSelection(selected,state,mainOnly=false){
  let source={version:model.version,path:model.path,name:model.name,source:model.source};
  let rows=[];
  try{rows=await reverse(selected);}
  catch(error){
    if(!resolveSelection(source.source,selected,[],source.path))throw error;
  }
  if(state.revision!==model?.version||state.build!==pdfBuild||!model.sync)return null;
  if(rows.length&&!mainOnly&&normalizePath(rows[0].path)!==normalizePath(source.path)){
    source=await request('snapshot',{path:rows[0].path});
    source.source=normal(source.source);
  }
  if(state.revision!==model?.version||state.build!==pdfBuild||!model.sync)return null;
  if(mainOnly&&rows.some(r=>normalizePath(r.path)!==normalizePath(source.path)))return null;
  const mapped=resolveSelection(source.source,selected,rows,source.path);
  return mapped?{...mapped,...source}:null;
}
async function noteFor(selected,bounds) {
  const requestState=pdfState();
  if(!requestState.ready){message(tr('请先成功编译当前修改，再定位。', 'Compile your latest changes before jumping to this location.'),true);return;}
  try{
    const mapped=await mapSelection(selected,requestState);
    if(!mapped)throw new Error(tr('没有找到选区的 LaTeX 源码。', 'Could not find the LaTeX source for this selection.'));
    notes.open({...mapped,pdf:{pdf_revision:requestState.build,rectangles:selected.rectangles,
        selectionText:selected.text.trim(),approximate:mapped.approximate}},
      {left:bounds.left,top:bounds.bottom,selectionTop:bounds.top,selectionBottom:bounds.bottom});
  }catch(error){message(error.message,true);}
}
function selectionAndBounds(pane=null) {
  const surface=visibleLayer(pane);
  if(surface.pane===preview&&box.selection)return [box.selection,box.bounds()];
  const selection=window.getSelection(), range=selection?.rangeCount===1?selection.getRangeAt(0):null;
  return [capture(range,surface.pane),range?.getBoundingClientRect()];
}
function annotate(pane=null) {
  if(!pane&&richMode){
    const captured=richEditor.captureSelection();
    if(captured)return openRichNote(captured);
    // Also allow annotating a live selection in the left comparison PDF pane!
    const side=compare?.surface(pdfBuild);
    const node=window.getSelection()?.anchorNode;
    if(!(side&&side.pane.contains(node)))return false;
  }
  if(visibleLayer(pane).pane===preview&&(panMode||space))return false;
  const [selected,bounds]=selectionAndBounds(pane);
  if(!selected||!bounds)return false;
  void noteFor(selected,bounds);return true;
}
const quickMenu=$('pdf-menu'),quickAction=$('pdf-chat-quick-menu');
const PDF_RIGHT_IGNORE='button,a,input,.pdf-outline,.pdf-comment-pin,.pdf-edit-sphere';
function preparePdfContextMenu(event,pane){
  if((pane===preview&&(space||panMode))||!pdfState().ready)return null;
  const [selected,bounds]=selectionAndBounds(pane);
  if(!selected||!bounds)return null;
  return {
    open(){
      queuedRange={selected,bounds};
      if(!quickMenu.matches(':popover-open'))quickMenu.showPopover();
      quickMenu.style.left=cap(event.clientX,4,innerWidth-quickMenu.offsetWidth-4)+'px';
      quickMenu.style.top=cap(event.clientY+3,4,innerHeight-quickMenu.offsetHeight-4)+'px';
      quickAction.focus({preventScroll:true});
    },
    close(){
      queuedRange=null;
      if(quickMenu.matches(':popover-open'))quickMenu.hidePopover();
    },
  };
}
function prepareRichContextMenu(event){
  const captured=richEditor.captureSelection({keepPopover:true});
  if(!captured)return null;
  return {
    open(){
      richEditor.closePopovers();
      openRichNote(captured,{left:event.clientX,top:event.clientY,selectionTop:captured.box.top,selectionBottom:captured.box.bottom});
    },
    close(){
      notes.cancelQuick?.();
    },
  };
}
const previewRightHandler={
  isActive:()=>!richMode&&!mdMode&&log.hidden,
  shouldIgnore:e=>Boolean(e.target?.closest?.(PDF_RIGHT_IGNORE)),
  prepareSingle:e=>preparePdfContextMenu(e,preview),
  onDouble:e=>reverseFromPdf(e,preview,viewer),
};
const compareRightHandler={
  isActive:()=>Boolean(compare?.isOpen()&&!mdMode),
  shouldIgnore:e=>Boolean(e.target?.closest?.(PDF_RIGHT_IGNORE)),
  prepareSingle:e=>preparePdfContextMenu(e,compare.scrollEl),
  onDouble:e=>{
    const side=compare.surface(pdfBuild);
    if(side)void reverseFromPdf(e,side.pane,side.viewer);
    else message(tr('左侧对照 PDF 尚未准备好。', 'The reference PDF is not ready yet.'),true);
  },
};
const richRightHandler={
  isActive:()=>richMode&&!mdMode&&log.hidden,
  shouldIgnore:e=>Boolean(e.target?.closest?.('.rich-toolbar,.rich-chip-popover,button,.rich-card-actions,.rich-change-list')),
  prepareSingle:e=>prepareRichContextMenu(e),
  onDouble:e=>{
    if(!richEditor.revealAtEvent(e))message(tr('请右键双击富文本正文、公式或图卡以定位到源码。', 'Double-right-click text, an equation or a figure in Rich Text to jump to its source.'),true);
  },
};
quickAction.onclick=()=>{
  const captured=queuedRange;queuedRange=null;quickMenu.hidePopover();
  if(captured)void noteFor(captured.selected,captured.bounds);
};
preview.oncontextmenu=e=>rightClickRouter.handle(e,previewRightHandler,preview);
box=mountBoxSelection(preview,viewer,{
  enabled:()=>!panMode&&!space&&!richMode&&pdfState().ready,
  onSelect(){if($('pdf-box-auto-comment').checked)annotate(preview);},
  message,
});
mountSmoothTextSelection(preview,{
  enabled:()=>!panMode&&!space&&!richMode&&!mdMode&&log.hidden&&Boolean(viewer.pdfDocument),
});

function queuePaint(){
  if(renderNotesFrame)return;
  renderNotesFrame=requestAnimationFrame(()=>{
    renderNotesFrame=0;
    if(!model?.sync||pdfBuild!==model.pdf_revision||(richMode&&!compare?.isOpen()))return;
    notes.paint(preview,viewer,pdfBuild,!richSaving&&!loading&&!compiling&&!conf);
    paintPendingEditPins(preview,viewer,pdfBuild);
    const side=compare.surface(pdfBuild);
    if(side){
      notes.paint(side.pane,side.viewer,pdfBuild,false);
      paintPendingEditPins(side.pane,side.viewer,pdfBuild);
    }
  });
}
compare=createPdfComparison({
  primary:preview,mainViewer:viewer,PDFViewer,PDFLinkService,EventBus,ready:()=>mdMode?'':pdfBuild,
  keepMainPosition(change){const prior=position();change();if(!richMode)setZoom(zoom,true,prior);},
  onAsk(pane){if(!annotate(pane))message(tr('请先在左侧 PDF 选中文字。', 'Select text in the reference PDF first.'));},
  onContext:(e,pane)=>rightClickRouter.handle(e,compareRightHandler,pane),
  onPaint(pane,v){
    if(model?.sync){
      if(richMode)queuePaint();
      notes.paint(pane,v,pdfBuild,false);
      paintPendingEditPins(pane,v,pdfBuild);
      if(richEditor?.isDirty()&&!pendingEditBoxes.length)schedulePendingEditPins(true);
    }
  },
  onInteract:()=>box.clear(),
  mountOutline,
  getOutlineStyle:()=>style.value,
  onOutlineStyleChange:next=>{
    style.value=next;
    outline?.setStyle(next);
    void saveSetting('outline-style',next).catch(error=>message(error.message,true));
  },
});
compare.scrollEl.addEventListener('scroll',()=>{if(!compare.isRestoring?.())syncScrollFrom('pdf');},{passive:true});
mountSmoothTextSelection(compare.scrollEl,{
  enabled:()=>compare.isOpen()&&!mdMode,
  allowWhitespaceStart:true,
});
async function boxesAt(row,revision,{allowStale=false}={}){
  if(!pdfBuild||pdfBuild!==revision)return [];
  if(!allowStale&&!model?.sync)return [];
  const response=await syncRequest('forward',{path:row.path,line:row.line,limit:4,...(allowStale?{allow_stale:true}:{})});
  if(pdfBuild!==revision)return [];
  const points=[];
  for(const found of response.results){
    if(found.rect){points.push(found);continue;}
    const p=await viewer.pdfDocument?.getPage(found.page);
    if(!p||pdfBuild!==revision)break;
    const [left,,,top]=p.mediaBox??p.view;
    const [x,y,w,h]=found.offset;
    points.push({page:found.page,rect:[left+x,top-y,left+x+w,top-y+h]});
  }
  return points;
}
async function findForwardBox(where,revision,{allowStale=false}={}){
  if(!where?.path||!Number.isInteger(where.line)||where.line<1)return null;
  const base=where.line,tried=new Set();
  for(const delta of [0,1,-1,2,-2,3,-3]){
    const line=base+delta;
    if(line<1||tried.has(line))continue;
    tried.add(line);
    try{
      const hits=await boxesAt({path:where.path,line},revision,{allowStale});
      if(hits?.length)return {box:hits[0],matchedLine:line};
    }catch{}
  }
  return null;
}
async function focusPdfBox(pane,targetViewer,hit,{dropOld=true}={}){
  if(!pane||!targetViewer||!hit)return false;
  const view=targetViewer.getPageView(hit.page-1);
  if(view&&!view.pdfPage&&targetViewer.pdfDocument){
    try{view.setPdfPage(await targetViewer.pdfDocument.getPage(hit.page));}catch{}
  }
  const at=rectLocation(targetViewer,hit);
  if(at?.view?.div&&pane.clientHeight>0){
    const targetCenterY=at.view.div.offsetTop+at.y+at.height/2;
    const maxScroll=Math.max(0,pane.scrollHeight-pane.clientHeight);
    const targetScrollTop=cap(Math.round(targetCenterY-pane.clientHeight/2),0,maxScroll);
    if(targetViewer.currentPageNumber!==hit.page)targetViewer.currentPageNumber=hit.page;
    pane.scrollTop=targetScrollTop;
    centerPdfHorizontally(pane,targetViewer,hit.page);
    targetViewer.update();
  }else{
    targetViewer.scrollPageIntoView({pageNumber:hit.page,destArray:[null,{name:'XYZ'},hit.rect[0],hit.rect[3]+16,null]});
    centerPdfHorizontally(pane,targetViewer,hit.page);
  }
  const target=at||rectLocation(targetViewer,hit);
  if(target?.view?.div){
    if(dropOld)dropSyncMarks();
    const mark=document.createElement('div');
    mark.className='sync-highlight';
    Object.assign(mark.style,{
      left:target.x+'px',top:target.y+'px',
      width:Math.max(18,target.width)+'px',height:Math.max(12,target.height)+'px',
    });
    target.view.div.append(mark);
    syncMarks.add(mark);
    setTimeout(()=>{mark.remove();syncMarks.delete(mark);},1800);
  }
  return true;
}
notes=mountNotes({locate:boxesAt,changed:queuePaint});
for(const type of ['pagerendered','textlayerrendered','pagesinit','scalechanging'])pdfEvents.on(type,queuePaint);
pdfEvents.on('scalechanging',()=>box.clear());

async function showPdf(artifact,reset=false){
  if(!artifact.pdf_revision||pdfBuild===artifact.pdf_revision)return;
  cancelWheelZoom();zoomDial?.cancel?.();clearZoomTransform();
  const turn=++paintGeneration,existing=pdfTask,old=viewer.pdfDocument,scale=viewer.currentScale;
  const livePrior=reset?null:position();
  const prior=reset?null:(livePrior||lastRightPdfPos||(readingAnchor?.doc===old?readingAnchor.pos:null));
  if(reset)lastRightPdfPos=null;
  else if(prior)lastRightPdfPos=prior;
  const newTask=pdfjs.getDocument({url:'/pdf?revision='+encodeURIComponent(artifact.pdf_revision),
    cMapUrl:'/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/',
    wasmUrl:'/vendor/pdfjs/wasm/',iccUrl:'/vendor/pdfjs/iccs/',disableFontFace:true,isEvalSupported:false});
  try{
    const doc=await newTask.promise;
    await doc.getPage(1);
    if(turn!==paintGeneration){await newTask.destroy();return;}
    links.setDocument(doc);viewer.setDocument(doc);
    await viewer.firstPagePromise;
    // PDF.js scrolls on scale assignment. A hidden right pane has no
    // offsetParent, so fit it when the reader returns from rich editing.
    restorePdfScale=preview.hidden;
    if(!restorePdfScale){
      if(old&&!reset)viewer.currentScale=scale;else setZoom(zoom,true,null);
    }
    if(prior){
      const page=Math.min(doc.numPages,prior.page),current=viewer.getPageView(page-1);
      if(current&&!current.pdfPage)current.setPdfPage(await doc.getPage(page));
      if(!preview.hidden)viewer.currentPageNumber=page;
      await viewer.pagesPromise;
      if(!preview.hidden){keep(prior);rememberPosition();}
    }
    box.clear();dropSyncMarks();pdfTask=newTask;pdfBuild=artifact.pdf_revision;
    const download=$('pdf-download');
    download.href='/pdf?revision='+encodeURIComponent(pdfBuild);
    download.download=model.name.replace(/\.[^.]+$/,'.pdf');download.setAttribute('aria-disabled','false');
    void outline.load(doc,artifact.outline??[]);
    void compare.sync(doc,pdfBuild,artifact.outline??[]);
    syncAnchorsCache=null;
    syncCalibrationAnchor=null;
    if(existing)await existing.destroy();
    queuePaint();
    if(richEditor?.isDirty())schedulePendingEditPins(true);
  }catch(error) {
    if(turn===paintGeneration){links.setDocument(old);viewer.setDocument(old);if(old){await viewer.firstPagePromise;viewer.currentScale=scale;keep(prior);}}
    await newTask.destroy();throw error;
  }
}
async function clearPdf(){
  ++paintGeneration;
  const old=pdfTask;pdfTask=null;pdfBuild='';box.clear();dropSyncMarks();
  links.setDocument(null);viewer.setDocument(null);void compare.sync(null);
  void outline.load(null);$('pdf-download').removeAttribute('href');$('pdf-download').setAttribute('aria-disabled','true');
  if(old)await old.destroy();
}
async function showMarkdownSource(text) {
  if(lastMarkdown===text)return;
  const {renderMarkdown}=await import('./markdown.mjs');
  renderMarkdown(markdown,text);lastMarkdown=text;
}
function updateView(){
  $('open-folder').disabled=!model;
  compile.disabled=!model||compiling;compile.setAttribute('aria-busy',String(compiling));
  const isMd=model?.document_type==='markdown';
  const isLatex=model?.document_type==='latex';
  if(!isLatex&&richMode){richMode=false;}
  modeSwitch.hidden=!isLatex||mdMode;
  modePdfBtn.setAttribute('aria-pressed',String(!richMode));
  modeRichBtn.setAttribute('aria-pressed',String(richMode));
  // 推送编辑 button stays visible in BOTH PDF and Rich-Text modes!
  richSaveBtn.hidden=mdMode||!isLatex;
  previewMode.hidden=!isMd;
  previewMode.textContent=isMd&&!mdMode?tr('Markdown 预览', 'Markdown preview'):(localeValues[language]?.[localeKeys.indexOf('pdfPreview')]??tr('PDF 预览', 'PDF preview'));
  previewMode.setAttribute('aria-pressed',String(isMd&&!mdMode));
  markdown.hidden=!mdMode;
  richHost.hidden=!richMode||mdMode||!log.hidden;
  preview.hidden=mdMode||richMode;
  outlineNode.hidden=mdMode||!log.hidden||(!pdfBuild&&!richMode);
  const viewPill=$('toolbar-view');
  const hideViewPill=mdMode;
  if(viewPill){
    viewPill.hidden=hideViewPill;
    const prevSep=viewPill.previousElementSibling;
    if(prevSep?.classList.contains('toolbar-sep'))prevSep.hidden=hideViewPill;
    const findBtn=viewPill.querySelector('.toolbar-find-btn');
    if(findBtn)findBtn.hidden=richMode||mdMode;
  }
  panButton.hidden=richMode||mdMode;
  panButton.disabled=richMode||mdMode;
  const zoomBtn=$('zoom-fit');
  zoomBtn.disabled=hideViewPill;
  zoomBtn.title=richMode
    ?tr('点击切换 100% / 120%，悬停可在 50%–200% 间缩放。行内公式跟随文字，独立公式和图片保持原大小。', 'Click to switch between 100% and 120%, or hover to zoom from 50% to 200%. Inline math scales with the text. Display equations and images keep their size.')
    :tr('PDF 缩放：点击在 100% 与 120% 之间切换，悬停展开 50%–200% 缩放滚轮', 'Click to switch between 100% and 120%, or hover to open the PDF zoom dial (50%–200%).');
  if(hideViewPill)zoomDial.close();
  else zoomDial.update();
}
function canonical(key){return normalizePath(key).replaceAll('/','\\');}
function compileEngine(){
  try{const choices=JSON.parse(preferences['tex-engines']||'{}');return choices[canonical(model.path)]??choices[normalizePath(model.path)]??'auto';}
  catch{return 'auto';}
}
function logView(show) {
  if(show&&richMode)richEditor?.saveScrollState?.();
  log.hidden=!show;
  richHost.hidden=show||!richMode||mdMode;
  outlineNode.hidden=show||(!pdfBuild&&!richMode)||mdMode;
  if(show){outline.close();log.focus({preventScroll:true});}
  else{
    if(richMode){
      suppressRichScrollSync=true;
      try{richEditor?.restoreScroll?.();}
      finally{requestAnimationFrame(()=>{suppressRichScrollSync=false;});}
    }
    outline?.refresh?.();
  }
}
function showLog(result){
  $('log-text').textContent=result.log??'';
  $('rich-log-open').hidden=!richMode||result.ok!==false;
  const jump=$('log-jump'),where=result.error;
  jump.hidden=!where?.path;
  bindUI(jump,where?.line?['定位到第 '+where.line+' 行','Go to line '+where.line]:'');
  jump.onclick=()=>{if(where?.path)void globalThis.paperPdfNativeReveal(where).catch(error=>message(error.message,true));};
  const install=$('compile-install');install.hidden=!/not found|missing.+package|cannot find/i.test(result.log||'')||$('miktex-install').checked;
}
async function compileProject(force,reset){
  compiling=true;updateView();setStatus(2);
  try{
    const result=await request('compile',{engine:compileEngine(),install:$('miktex-install').checked,force});
    const version=model.version,versionChanged=result.version!==version;
    model={...model,...result,version,sync:result.sync&&!versionChanged};
    showLog(result);
    if(result.ok&&result.pdf_revision){
      await showPdf(result,reset);logView(false);
      if(result.sync&&!versionChanged){setStatus(1);return true;}
    }
    model.sync=false;
    message(result.error?.message||stateText[language][5],true);
    if(!richMode)logView(true);
    return false;
  }catch(error) {
    model.sync=false;$('log-text').textContent=error.message;
    $('rich-log-open').hidden=!richMode;
    message(error.message,true);
    if(!richMode)logView(true);
    return false;
  }finally{compiling=false;updateView();queuePaint();}
}
async function readProject(force=false,requested=null){
  loading=true;
  try{
    const previous=model,current=await request('document',{});
    const changed=normalizePath(current.path)!==normalizePath(previous?.path);
    if(changed&&previous)await clearPdf();
    model={...current,source:normal(current.source)};
    if(current.document_type!=='markdown')mdMode=false;
    else if(requested!==null)mdMode=!requested;
    else if(changed)mdMode=true;
    conf=false;
    engine.value=compileEngine();
    if(!engine.value)engine.value='auto';
    document.title=model.name+' — TeXPin';updateView();
    if(mdMode){
      await showMarkdownSource(model.source);setStatus(3);logView(false);
    }else if(model.sync&&model.pdf_revision&&!force){
      showLog(model);await showPdf(model,changed);setStatus(1);
    }else await compileProject(force,changed);
    if(model.document_type==='latex'&&(changed||(!richEditor.isDirty()&&!richEditor.editing()))){
      loadRichDocument(model.source,model.path,model.version,changed);
    }
    return model;
  }finally{loading=false;updateView();queuePaint();resumeQueuedPush();}
}
async function pollSource(){
  if(!model||loading||polling||navigating||compiling||richSaving)return;
  polling=true;
  try{
    if(richMode&&!document.hidden)richEditor.refreshFigures();
    const next=await request('document',{include_source:false});
    if(richSaving||loading||compiling||navigating)return;
    if(next.version===model.version&&next.project_version===model.project_version){
      if(conf){conf=false;setStatus(mdMode?3:model.sync?1:5);queuePaint();}
      return;
    }
    if(notes.snapshot().length||notes.pending()||globalThis.paperPdfRichDirty()){
      if(!conf){
        conf=true;
        if(richEditor.isDirty())message(tr('源码已更新，可继续编辑。推送时将自动合并，重叠部分会请你核对。', 'The source changed. Keep editing. TeXPin will merge your edits when you apply them and ask you to review conflicts.'));
        else setStatus(4);
      }
      return;
    }
    await readProject();
  }catch(error){if(!/编辑权|继续|active preview|resume here/i.test(error.message))message(error.message,true);}
  finally{polling=false;}
}
async function nativeRefresh(){
  if(richMode)richEditor.refreshFigures(true);
  refreshStatus=true;
  try{await globalThis.paperPdfNativeRefresh();}
  finally{refreshStatus=false;}
}
compile.onclick=nativeRefresh;
$('reload').onclick=()=>{fileMenu.hidePopover();return nativeRefresh();};
$('pdf-download').onclick=()=>fileMenu.hidePopover();
$('open-folder').onclick=()=>void request('open-folder',{}).catch(error=>message(error.message,true));
$('rich-log-open').onclick=()=>logView(true);
const logCloseBtn=$('log-close');
if(logCloseBtn)logCloseBtn.onclick=()=>logView(false);
$('compile-install').onclick=()=>{
  $('miktex-install').checked=true;void saveSetting('miktex-install','on').then(nativeRefresh).catch(err=>message(err.message,true));
};
engine.onchange=()=>{
  if(!model)return;
  let choices;
  try{choices=JSON.parse(preferences['tex-engines']||'{}');}catch{choices={};}
  if(!choices||typeof choices!=='object'||Array.isArray(choices))choices={};
  delete choices[normalizePath(model.path)];
  choices[canonical(model.path)]=engine.value;
  void saveSetting('tex-engines',JSON.stringify(choices)).then(nativeRefresh).catch(err=>message(err.message,true));
};
previewMode.onclick=async()=>{
  if(!model||loading||compiling)return;
  try{await readProject(false,mdMode);}
  catch(error){message(error.message,true);}
};

const projectDialog=$('project-dialog'),projectInput=$('project-entry'),projectError=$('project-error');
$('project-open').onclick=()=>{
  if(!model)return;
  fileMenu.hidePopover();projectInput.value=model.path;
  projectError.hidden=true;projectDialog.showModal();
  projectInput.focus({preventScroll:true});projectInput.select();
};
$('project-cancel').onclick=()=>projectDialog.close();
$('project-choose').onclick=async()=>{
  if(!model)return;
  try{
    const chosen=await globalThis.paperPdfNativeAction('choose-project',{where:{path:model.path}});
    if(chosen)projectInput.value=chosen;
  }catch(error){projectError.hidden=false;projectError.textContent=error.message;}
};
$('project-form').onsubmit=async e=>{
  e.preventDefault();
  $('project-apply').disabled=true;projectError.hidden=true;
  try{await globalThis.paperPdfChangeProject(projectInput.value.trim());projectDialog.close();}
  catch(error){projectError.hidden=false;projectError.textContent=error.message;}
  finally{$('project-apply').disabled=false;}
};

function cursorClass(){
  preview.classList.toggle('hand-tool',panMode||space);
  preview.classList.toggle('zoom-tool',space&&spaceZoom);
  $('pan-hint').hidden=!space;
}
panButton.onclick=()=>{
  panMode=!panMode;box.clear();panButton.setAttribute('aria-pressed',String(panMode));
  $('pan-label').textContent=stateText[language][panMode?7:6];cursorClass();
};
function stopDrag(){
  if(drag&&preview.hasPointerCapture(drag.id))preview.releasePointerCapture(drag.id);
  drag=null;preview.classList.remove('dragging');
}
function stopSpace(){space=false;spaceZoom=false;stopDrag();cursorClass();}
preview.addEventListener('pointerdown',e=>{
  if((!panMode&&!space)||e.button!==0||e.target.closest('button,a,input'))return;
  e.preventDefault();e.stopPropagation();box.clear();window.getSelection()?.removeAllRanges();
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,top:preview.scrollTop,left:preview.scrollLeft,base:zoom,pos:position(),zoom:spaceZoom};
  preview.setPointerCapture(e.pointerId);preview.classList.add('dragging');
});
preview.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId)return;
  if(drag.zoom)previewZoom(drag.base+(e.clientX-drag.x)*.45);
  else{preview.scrollTop=drag.top-(e.clientY-drag.y);preview.scrollLeft=drag.left-(e.clientX-drag.x);}
});
for(const event of ['pointerup','pointercancel','lostpointercapture'])preview.addEventListener(event,()=>{
  const wasZoom=drag?.zoom;
  drag=null;preview.classList.remove('dragging');
  if(wasZoom)commitZoom();
});
window.addEventListener('blur',()=>{stopSpace();box.clear();});
document.addEventListener('keyup',e=>{if(e.code==='Space'&&space)stopSpace();});
document.addEventListener('keydown',e=>{
  if(e.isComposing||e.target.closest?.('input,textarea,select,[contenteditable=true],dialog,[popover]:popover-open'))return;
  if(e.key==='Escape'){box.clear();stopSpace();outline.close();compare?.closeOutline?.();return;}
  if(e.code==='Space'&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.repeat&&preview.contains(e.target)&&!e.target.closest('button,a')){
    e.preventDefault();box.clear();space=true;spaceZoom=e.altKey;cursorClass();return;
  }
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='s'&&richEditor?.isDirty()){
    e.preventDefault();void saveRichEdits();return;
  }
  if(keyName(e)===preferences['forward-shortcut']&&!pendingForward&&(pdfState().ready||richMode)){
    e.preventDefault();void forwardFromIde();
  }
});
let forwardEpoch=0;
async function jumpToSourceLocation(where){
  if(!where?.path||!Number.isInteger(where.line)||where.line<1||!model)return;
  const epoch=++forwardEpoch;
  pendingForward=true;
  try{
    const sameMain=normalizePath(where.path)===normalizePath(model.path);
    const lineLabel=tr('第 '+where.line+' 行','line '+where.line);
    const staleHint=(where.dirty||conf||!model.sync)?tr('（源码有未同步改动，位置可能略有偏差）', ' (The source has changed, so the position may be approximate.)'):'';
    if(mdMode){
      const total=Math.max(1,(model.source||'').split('\n').length);
      const frac=cap((where.line-1)/Math.max(1,total-1),0,1);
      markdown.scrollTop=Math.round(frac*Math.max(0,markdown.scrollHeight-markdown.clientHeight));
      message(tr('已定位到 Markdown ', 'Located in Markdown at ')+lineLabel+staleHint);
      return;
    }
    if(richMode){
      if(!log.hidden)logView(false);
      if(syncFrame){cancelAnimationFrame(syncFrame);syncFrame=0;syncPendingSource='';}
      lockSync('jump',360);
      let jumpedRich=false;
      if(sameMain){
        jumpedRich=richEditor.scrollToSourceLine(where.line,{center:true,flash:true});
        outline?.refresh?.();
      }
      const side=compare?.surface(pdfBuild);
      let jumpedLeftPdf=false;
      if(side&&pdfBuild){
        const found=await findForwardBox(where,pdfBuild,{allowStale:true});
        if(epoch!==forwardEpoch)return;
        const liveSide=compare?.surface(pdfBuild);
        if(found?.box&&liveSide){
          lockSync('jump',360);
          jumpedLeftPdf=await focusPdfBox(liveSide.pane,liveSide.viewer,found.box,{dropOld:true});
          compare.refreshOutline?.();
          if(jumpedRich){
            syncCalibrationAnchor={r:richHost.scrollTop,p:liveSide.pane.scrollTop};
            syncAnchorsCache=null;
          }
        }
      }else if(!sameMain&&pdfBuild){
        setRightMode('pdf',{skipAutoLocate:true});
        const found=await findForwardBox(where,pdfBuild,{allowStale:true});
        if(epoch!==forwardEpoch)return;
        if(!found?.box)throw new Error(tr('这个位置没有对应的 PDF 内容。', 'No PDF content matches this location.'));
        await focusPdfBox(preview,viewer,found.box,{dropOld:true});
        rememberPosition();
        outline?.refresh?.();
        message(tr('已定位到 PDF ', 'Located in the PDF at ')+lineLabel+staleHint);
        return;
      }
      if(jumpedRich||jumpedLeftPdf){
        const targetDesc=jumpedRich&&jumpedLeftPdf?tr('富文本与左侧 PDF ', 'Rich Text and the reference PDF at '):jumpedRich?tr('富文本', 'Rich Text at '):tr('左侧 PDF ', 'the reference PDF at ');
        message(tr('已定位到', 'Located in ')+targetDesc+lineLabel+staleHint);
        return;
      }
      throw new Error(tr('这个位置没有对应的预览内容。', 'No preview content matches this location.'));
    }
    if(!pdfBuild)throw new Error(tr('PDF 尚未准备好，请先等待编译完成。', 'The PDF is not ready yet. Wait for the build to finish.'));
    if(!log.hidden)logView(false);
    const found=await findForwardBox(where,pdfBuild,{allowStale:true});
    if(epoch!==forwardEpoch)return;
    if(!found?.box)throw new Error(tr('这个位置没有对应的 PDF 内容。', 'No PDF content matches this location.'));
    await focusPdfBox(preview,viewer,found.box,{dropOld:true});
    rememberPosition();
    outline?.refresh?.();
    message(tr('已定位到 PDF ', 'Located in the PDF at ')+lineLabel+staleHint);
  }catch(error){
    if(epoch===forwardEpoch)message(error.message,true);
  }finally{
    if(epoch===forwardEpoch)pendingForward=false;
  }
}
async function forwardFromIde(){
  const before=forwardEpoch;
  pendingForward=true;
  try{
    const result=await globalThis.paperPdfNativeAction('editor-cursor',{where:{path:model.path}});
    const where=JSON.parse(result);
    await jumpToSourceLocation(where);
  }catch(error){message(error.message,true);}
  finally{if(forwardEpoch===before)pendingForward=false;}
}
let lastRevealAt=0,lastPdfLinkAt=0;
async function reverseFromPdf(e,pane,v){
  if(e.target?.closest?.(PDF_RIGHT_IGNORE))return;
  if(!pdfState().ready){
    if(!pdfBuild)message(tr('PDF 尚未准备好，请先等待编译完成。', 'The PDF is not ready yet. Wait for the build to finish.'),true);
    else message(tr('源码已改动或未同步，请先刷新 PDF 后再定位到 .tex 源码。', 'The PDF is out of sync. Refresh it before jumping to the .tex source.'),true);
    return;
  }
  const page=e.target.closest('.page'),point=page&&pdfPoint(v,page,e.clientX,e.clientY);
  if(!point)return;
  const now=Date.now();
  if(now-lastRevealAt<350)return;
  lastRevealAt=now;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  box.clear();
  try{
    const where=await syncRequest('backward',point);
    message(await globalThis.paperPdfNativeReveal(where));
  }catch(error){
    const text=/没有对应源码|no matching source/i.test(error.message)?tr('该处没有对应的富文本位置，请双击 PDF 正文或公式。', 'No matching location in Rich Text. Double-click text or an equation in the PDF.'):error.message;
    message(text,true);
  }
}
async function jumpRichFromLeftPdf(e,pane,v){
  if(!richMode||e.target?.closest?.(PDF_RIGHT_IGNORE))return;
  const page=e.target.closest('.page'),point=page&&pdfPoint(v,page,e.clientX,e.clientY);
  if(!point)return;
  const now=Date.now();
  if(now-lastPdfLinkAt<250)return;
  lastPdfLinkAt=now;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  if(!pdfState().ready){
    message(tr('PDF 尚未与当前源码同步，请先刷新 PDF 后再定位富文本。', 'The PDF is out of sync. Refresh it before jumping to Rich Text.'),true);
    return;
  }
  try{
    const where=await syncRequest('backward',point);
    if(!richMode)return;
    if(normalizePath(where.path)===normalizePath(model.path)){
      if(syncFrame){cancelAnimationFrame(syncFrame);syncFrame=0;syncPendingSource='';}
      lockSync('pdf',360);
      const jumped=richEditor.scrollToSourceLine(where.line,{center:true,flash:true});
      outline?.refresh?.();
      if(jumped){
        syncCalibrationAnchor={r:richHost.scrollTop,p:pane.scrollTop};
        syncAnchorsCache=null;
        message(richSyncBound
          ?tr('已在右侧富文本定位第 '+where.line+' 行，并重新校准左右翻页绑定。','Located line '+where.line+' in Rich Text and realigned linked scrolling.')
          :tr('已在右侧富文本定位第 '+where.line+' 行。','Located line '+where.line+' in Rich Text.'));
      }else{
        message(tr('未在右侧富文本中找到第 '+where.line+' 行对应内容。','Could not find line '+where.line+' in Rich Text.'),true);
      }
    }else{
      const subName=String(where.path||'').split(/[\\/]/).at(-1)||where.path;
      message(tr('该位置位于子文件 '+subName+' 第 '+where.line+' 行（富文本仅展示主文件）。','This location is in '+subName+' at line '+where.line+'. Rich Text shows only the main file.'));
    }
  }catch(error){
    const text=/没有对应源码|no matching source/i.test(error.message)?tr('该处没有对应的富文本位置，请双击 PDF 正文或公式。', 'No matching location in Rich Text. Double-click text or an equation in the PDF.'):error.message;
    message(text,true);
  }
}
async function jumpBetweenPdfs(e,fromPane,fromViewer,toPane,toViewer,targetLabel){
  if(richMode||(fromPane===preview&&(panMode||space))||e.target?.closest?.(PDF_RIGHT_IGNORE))return;
  if(!pdfBuild||!fromViewer?.pdfDocument||!toViewer?.pdfDocument)return;
  const page=e.target.closest('.page'),point=page&&pdfPoint(fromViewer,page,e.clientX,e.clientY);
  if(!point)return;
  const now=Date.now();
  if(now-lastPdfLinkAt<250)return;
  lastPdfLinkAt=now;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  box.clear();
  let rect=null;
  const span=e.target.closest('.textLayer span:not(.endOfContent)');
  if(span){
    const r=span.getBoundingClientRect();
    if(r.width>1&&r.height>1&&r.width<page.clientWidth*0.95&&r.height<page.clientHeight*0.3){
      const a=pdfPoint(fromViewer,page,r.left,r.top),b=pdfPoint(fromViewer,page,r.right,r.bottom);
      if(a&&b&&a.page===point.page&&b.page===point.page){
        rect=[Math.min(a.x,b.x),Math.min(a.y,b.y),Math.max(a.x,b.x),Math.max(a.y,b.y)];
      }
    }
  }
  if(!rect){
    const [bx0,by0,bx1,by1]=point.box;
    rect=[Math.max(bx0,point.x-36),Math.max(by0,point.y-10),Math.min(bx1,point.x+36),Math.min(by1,point.y+10)];
  }
  await focusPdfBox(toPane,toViewer,{page:point.page,rect},{dropOld:true});
  if(toPane===preview){rememberPosition();outline?.refresh?.();}
  else compare.refreshOutline?.();
  message(tr('已在'+targetLabel+'居中定位第 '+point.page+' 页对应位置。','Centered the matching position on page '+point.page+' in the '+targetLabel+'.'));
}
preview.addEventListener('dblclick',e=>{
  if(richMode||mdMode||!compare.isOpen())return;
  const side=compare.surface(pdfBuild);
  if(side)void jumpBetweenPdfs(e,preview,viewer,side.pane,side.viewer,tr('左侧对照 PDF', 'reference PDF'));
});
compare.scrollEl.addEventListener('dblclick',e=>{
  if(mdMode)return;
  const side=compare.surface(pdfBuild);
  if(!side)return;
  if(richMode)void jumpRichFromLeftPdf(e,side.pane,side.viewer);
  else void jumpBetweenPdfs(e,side.pane,side.viewer,preview,viewer,tr('右侧 PDF', 'PDF on the right'));
});

startPaperWorkbench({
  pdfEvents,findStates:FindState,
  inspect:()=>({main:model?.path,page:viewer.currentPageNumber}),
  canLeave:()=>!!model&&!loading&&!compiling&&!navigating&&!pendingForward,
  settleDraft:notes.settle,quickRequest:notes.quickRequest,snapshot:notes.snapshot,updateNote:notes.updateNote,
  removeNote:notes.removeNote,markDraftPushed:notes.markPushed,annotate,
  toggleMode(){
    if(model?.document_type!=='latex'||mdMode||!log.hidden)return false;
    setRightMode(richMode?'pdf':'rich');
    return true;
  },
  getOption:key=>preferences[key],
  saveOption:saveSetting,
  locateNote(row){
    const where=row.pdf?.pdf_revision===pdfBuild&&row.pdf.rectangles?.[0];
    if(!where)return false;
    const side=compare.prefersLeft()&&compare.surface(pdfBuild);
    const targetPane=side?.pane||preview,targetViewer=side?.viewer||viewer;
    targetViewer.scrollPageIntoView({pageNumber:where.page,destArray:[null,{name:'XYZ'},where.rect[0],where.rect[3]+16,null]});
    centerPdfHorizontally(targetPane,targetViewer,where.page);
    return true;
  },
  async changeProject(main){
    navigating=true;
    try{return await request('project',{main,version:model.version});}
    finally{navigating=false;}
  },
  async loadState(payload){
    const prevPath=model?.path;
    const hadSameDoc=!!prevPath&&normalizePath(payload?.main)===normalizePath(prevPath);
    await readProject(refreshStatus);
    const same=normalizePath(payload?.main)===normalizePath(model.path);
    const stale=notes.restore(payload?.rows??[],payload?.sources??{},model.files);
    if(!hadSameDoc&&same&&Number.isInteger(payload?.page)&&payload.page>0&&payload.page<=viewer.pagesCount&&viewer.currentPageNumber!==payload.page){
      viewer.currentPageNumber=payload.page;
      centerPdfHorizontally(preview,viewer,payload.page);
    }
    queuePaint();return stale;
  },
  refresh:queuePaint,
  sync:pollSource,
  forwardTo:jumpToSourceLocation,
});
