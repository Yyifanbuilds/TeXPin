import {tr, bindUI, uiElement as create} from './i18n.mjs';
import {centerPdfHorizontally, keepPdfCentered} from './navigation.mjs';

const shortcutDefaults = {'note-key': 'Ctrl+Shift+Z', 'save-key': 'Enter', 'mode-key': 'Ctrl+Shift+Z'};
const shortcutLabels = {'note-key': ['提问或批注', 'Ask or annotate'], 'save-key': ['保存批注', 'Save note'], 'mode-key': ['PDF / 富文本切换', 'Switch PDF / Rich Text']};

export const AI_CLIENTS = [
  {id: 'codex', name: 'Codex', keyOption: 'ai-key-codex', defaultKey: '自动', defaultEnabled: true},
  {id: 'antigravity', name: 'Antigravity', keyOption: 'ai-key-antigravity', defaultKey: '自动', defaultEnabled: true},
  {id: 'claude', name: 'Claude', keyOption: 'ai-key-claude', defaultKey: '自动', defaultEnabled: false},
  {id: 'copilot', name: 'Copilot', keyOption: 'ai-key-copilot', defaultKey: '自动', defaultEnabled: false},
];
const defaultEnabledClients = AI_CLIENTS.filter(c => c.defaultEnabled).map(c => c.id);

const button = (text, className = 'paperpdf-button') => create('button', {type: 'button', className, textContent: text});

let svgUid = 0;
function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function uiIcon(paths, viewBox = '0 0 24 24') {
  const icon = svgEl('svg', {viewBox, 'aria-hidden': 'true'});
  for (const item of paths) {
    if (typeof item === 'string') icon.append(svgEl('path', {d: item}));
    else icon.append(svgEl(item.tag, item.attrs));
  }
  return icon;
}

function iconButton(paths, label, className = 'paperpdf-button') {
  const btn = create('button', {type: 'button', className});
  btn.append(uiIcon(paths));
  if (label) {
    bindUI(btn, label, 'title');
    bindUI(btn, label, 'aria-label');
  }
  return btn;
}

// Official brand SVG icons matching each VS Code extension's official icon
export function createClientIcon(id) {
  const wrap = create('span', {className: 'paperpdf-target-icon ' + id});
  wrap.setAttribute('aria-hidden', 'true');
  if (id === 'codex') {
    // Official OpenAI Codex blossom icon (from openai.chatgpt/resources/blossom-black.svg)
    const s = svgEl('svg', {viewBox: '0 0 24 24'});
    s.append(svgEl('path', {
      fill: 'currentColor',
      d: 'M13.795 23.856q-1.188 0-2.256-.448a6.1 6.1 0 0 1-1.9-1.247 5.8 5.8 0 0 1-1.875.306 5.8 5.8 0 0 1-2.944-.777 6.1 6.1 0 0 1-2.184-2.12q-.807-1.34-.808-2.99 0-.682.19-1.482a6.3 6.3 0 0 1-1.472-2.002 5.76 5.76 0 0 1 .024-4.85q.546-1.177 1.52-2.024a5.5 5.5 0 0 1 2.303-1.2A5.55 5.55 0 0 1 5.485 2.62 6.06 6.06 0 0 1 7.575.925 5.85 5.85 0 0 1 10.21.313q1.187 0 2.255.447a6.1 6.1 0 0 1 1.9 1.248 5.8 5.8 0 0 1 1.875-.306q1.59 0 2.944.776a5.9 5.9 0 0 1 2.16 2.12q.832 1.34.832 2.99 0 .682-.19 1.483a6.2 6.2 0 0 1 1.472 2.024q.522 1.13.522 2.378 0 1.272-.546 2.449a6.1 6.1 0 0 1-1.543 2.048 5.45 5.45 0 0 1-2.28 1.177 5.4 5.4 0 0 1-1.115 2.402 5.8 5.8 0 0 1-2.066 1.695 5.85 5.85 0 0 1-2.635.612M7.93 20.913q1.188 0 2.066-.495l4.463-2.542a.52.52 0 0 0 .238-.448v-2.024L8.95 18.676a.97.97 0 0 1-1.044 0L3.419 16.11a.7.7 0 0 1-.024.165v.282q0 1.201.57 2.213.594.99 1.639 1.554 1.044.59 2.326.589m.238-3.838q.143.07.26.07a.46.46 0 0 0 .238-.07l1.781-1.012-5.722-3.296q-.522-.306-.522-.918v-5.11a4.27 4.27 0 0 0-1.9 1.602 4.13 4.13 0 0 0-.712 2.354q0 1.155.594 2.213.593 1.06 1.543 1.601zm5.627 5.227q1.258 0 2.279-.565a4.25 4.25 0 0 0 1.614-1.554q.594-.99.594-2.213v-5.085q0-.283-.237-.424l-1.805-1.036v6.568q0 .613-.522.919l-4.487 2.566q1.163.825 2.564.824m.902-8.617v-3.202l-2.683-1.507-2.707 1.507v3.202l2.707 1.507zm-6.933-7.51q0-.612.522-.918l4.488-2.567a4.34 4.34 0 0 0-2.564-.824q-1.26 0-2.28.565a4.25 4.25 0 0 0-1.614 1.554q-.57.99-.57 2.213v5.062q0 .283.237.447l1.781 1.036zm12.061 11.253a4.13 4.13 0 0 0 1.876-1.6 4.2 4.2 0 0 0 .712-2.355q0-1.154-.593-2.213-.594-1.06-1.544-1.6l-4.44-2.543q-.142-.095-.26-.071a.46.46 0 0 0-.238.07l-1.78.99 5.745 3.319q.26.141.38.377a.9.9 0 0 1 .142.518zm-4.772-11.96q.522-.33 1.045 0l4.51 2.614v-.424q0-1.13-.57-2.142a4.1 4.1 0 0 0-1.59-1.648q-1.02-.613-2.374-.613-1.187 0-2.066.495L9.545 6.292a.52.52 0 0 0-.238.448v2.025z',
    }));
    wrap.append(s);
  } else if (id === 'antigravity') {
    // Official Google Antigravity arch logo (from google.google-antigravity/img/logo.svg + brand colors)
    const gid = 'texpin-agy-' + (++svgUid);
    const s = svgEl('svg', {viewBox: '0 0 113 113'});
    const defs = svgEl('defs');
    const grad = svgEl('linearGradient', {id: gid, x1: '18%', y1: '86%', x2: '82%', y2: '14%'});
    for (const [offset, color] of [['0%', '#2b7fff'], ['34%', '#34a853'], ['58%', '#fbbc05'], ['80%', '#ea4335'], ['100%', '#4285f4']]) {
      grad.append(svgEl('stop', {offset, 'stop-color': color}));
    }
    defs.append(grad);
    s.append(defs, svgEl('path', {
      fill: `url(#${gid})`,
      d: 'M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 89.6992 93.695Z',
    }));
    wrap.append(s);
  } else if (id === 'claude') {
    // Official Anthropic Claude terracotta sunburst icon
    const s = svgEl('svg', {viewBox: '0 0 24 24'});
    s.append(svgEl('path', {
      fill: 'currentColor',
      d: 'M4.71 15.96l4.72-2.65.08-.23-.08-.13h-.23l-.79-.05-2.69-.07-2.33-.1-2.26-.12-.57-.12L0 11.78l.05-.35.48-.32.68.06 1.51.1 2.27.16 1.65.1 2.44.25h.39l.05-.16-.13-.1-.1-.09-2.34-1.59-2.54-1.68-1.33-.97-.72-.49-.36-.46-.16-1.01.65-.72.88.06.22.06.89.68 1.9 1.47 2.48 1.83.36.3.15-.1.02-.07-.17-.28-1.36-2.46-1.45-2.5-.65-1.04-.17-.62c-.06-.26-.1-.48-.1-.74l.76-1.03.42-.14 1.02.14.43.37.63 1.44 1.02 2.27 1.58 3.09.46.92.25.85.09.26h.16v-.15l.13-1.74.24-2.14.24-2.74.08-.77.38-.92.76-.5.59.28.49.7-.07.45-.29 1.87-.56 2.93-.37 1.97h.22l.25-.25 1-1.33 1.68-2.1.74-.83.86-.92.56-.44h1.05l.77 1.15-.35 1.19-1.08 1.37-.9 1.16-1.29 1.74-.8 1.38.07.11.19-.02 2.9-.62 1.57-.28 1.87-.32.85.4.09.4-.33.82-2.01.5-2.36.47-3.51.83-.04.03.05.06 1.58.15.68.04h1.65l3.08.23.8.53.48.65-.08.49-1.24.63-1.67-.4-3.9-.93-1.34-.33h-.18v.11l1.12 1.09 2.05 1.85 2.57 2.38.13.59-.33.47-.35-.05-2.26-1.7-.87-.77-1.97-1.66h-.13v.17l.45.66 2.41 3.62.12 1.1-.17.36-.62.22-.68-.13-1.4-1.97-1.45-2.22-1.17-1.99-.14.08-.69 7.45-.32.38-.75.29-.62-.47-.33-.76.33-1.51.4-1.96.32-1.56.29-1.93.17-.64-.01-.04-.14.02-1.41 1.93-2.14 2.89-1.69 1.81-.41.16-.7-.36.07-.65.39-.58 2.34-2.98 1.41-1.85.91-1.07-.01-.15h-.05L6.13 18.36l-1.1.14-.48-.44.06-.73.22-.24 1.86-1.28Z',
    }));
    wrap.append(s);
  } else {
    // Official GitHub Copilot goggles / visor octicon
    const s = svgEl('svg', {viewBox: '0 0 24 24'});
    s.append(svgEl('path', {
      fill: 'currentColor',
      d: 'M23.922 16.992c-.861 1.495-5.859 5.023-11.922 5.023-6.063 0-11.061-3.528-11.922-5.023A.641.641 0 0 1 0 16.736v-2.869a.841.841 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.195 10.195 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952 1.399-1.136 3.392-2.093 6.122-2.093 2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.832.832 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256ZM12.172 11h-.344a4.323 4.323 0 0 1-.355.508C10.703 12.455 9.555 13 7.965 13c-1.725 0-2.989-.359-3.782-1.259a2.005 2.005 0 0 1-.085-.104L4 11.741v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.323 4.323 0 0 1-.355-.508ZM12 3.5c-1.856 0-3.27.515-4.294 1.233.904.142 1.797.546 2.487 1.26.824.854 1.093 2.011 1.093 3.314v.193h1.428v-.193c0-1.303.269-2.46 1.093-3.314.69-.714 1.583-1.118 2.487-1.26C15.27 4.015 13.856 3.5 12 3.5ZM7.965 11.5c1.213 0 1.919-.386 2.34-.905.335-.413.481-.922.481-1.288 0-.968-.195-1.71-.674-2.206-.496-.513-1.273-.851-2.567-.851-1.132 0-1.766.332-2.126.701-.373.382-.573.987-.573 1.946 0 .82.132 1.482.517 1.919.373.423 1.08.684 2.602.684Zm8.07 0c1.522 0 2.229-.261 2.602-.684.385-.437.517-1.099.517-1.919 0-.959-.2-1.564-.573-1.946-.36-.369-.994-.701-2.126-.701-1.294 0-2.071.338-2.567.851-.479.496-.674 1.238-.674 2.206 0 .366.146.875.481 1.288.421.519 1.127.905 2.34.905ZM9.75 14a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 .75-.75Zm4.5 0a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 .75-.75Z',
    }));
    wrap.append(s);
  }
  return wrap;
}

// One document and one annotation owner; only the reading position belongs to this pane.
export function createPdfComparison({primary, mainViewer, PDFViewer, PDFLinkService, EventBus,
    ready, onAsk, onContext, onPaint, keepMainPosition, onInteract, mountOutline, getOutlineStyle, onOutlineStyleChange}) {
  const shell = primary.parentElement;
  const actionsHost = document.querySelector('#toolbar-actions') || document.querySelector('#app-toolbar');
  const frame = create('div', {id: 'paperpdf-compare', hidden: true});
  const bar = create('div', {className: 'paperpdf-compare-toolbar'});
  const scroll = create('div', {id: 'paperpdf-compare-preview', tabIndex: 0});
  scroll.setAttribute('role', 'region');
  bindUI(scroll, ['左侧只读 PDF 对照', 'Read-only PDF on the left'], 'aria-label');
  const pages = create('div', {className: 'pdfViewer'});
  const label = create('strong', {textContent: ['只读对照', 'Reference PDF']});
  const page = create('input', {type: 'number', min: '1', step: '1', value: '1', disabled: true});
  bindUI(page, ['对照栏页码', 'Reference page number'], 'aria-label');
  const total = create('span', {textContent: '/ —'});
  const width = button('100%');
  width.className = 'paperpdf-compare-zoom-btn';
  bindUI(width, ['点击在 100% 与 120% 之间切换', 'Click to switch between 100% and 120%'], 'title');
  const ask = button(['提问 / 批注', 'Ask / Note']);
  const close = iconButton(['M18 6 6 18', 'M6 6l12 12'], ['关闭左侧对照', 'Close the reference pane']);
  const toggle = create('button', {type: 'button', className: 'paperpdf-button'});
  const toggleLabel = create('span', {className: 'btn-label', textContent: ['左侧对照', 'Compare']});
  toggle.append(uiIcon(['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z', 'M12 3v18']), toggleLabel);
  toggle.setAttribute('aria-controls', frame.id);
  toggle.setAttribute('aria-expanded', 'false');
  bindUI(toggle, ['左侧打开同一 PDF，可独立或同步翻页', 'Open a second view of this PDF on the left'], 'title');
  bindUI(ask, ['选中左侧 PDF 文字后提问或添加批注', 'Select text in the reference PDF to ask a question or add a note'], 'title');
  ask.onpointerdown = event => event.preventDefault();
  ask.onclick = () => onAsk(scroll);

  const divider = create('div', {id: 'paperpdf-compare-divider', hidden: true, tabIndex: 0});
  divider.setAttribute('role', 'separator');
  bindUI(divider, ['调整对照栏宽度', 'Resize the reference pane'], 'aria-label');
  divider.setAttribute('aria-orientation', 'vertical');
  divider.setAttribute('aria-valuemin', '24');
  divider.setAttribute('aria-valuemax', '76');
  divider.setAttribute('aria-valuenow', '50');
  scroll.append(pages);
  bar.append(label, page, total, width, ask, close);
  const compareOutlineNode = create('nav', {id: 'paperpdf-compare-outline', className: 'pdf-outline', hidden: true});
  bindUI(compareOutlineNode, ['对照栏章节目录', 'Reference outline'], 'aria-label');
  frame.append(bar, scroll, compareOutlineNode);
  shell.insertBefore(frame, primary);
  shell.insertBefore(divider, primary);
  actionsHost.append(toggle);
  const status = create('div', {className: 'paperpdf-compare-status', role: 'status', hidden: true});
  frame.append(status);

  let viewer = null, links = null, compareOutline = null, generation = 0, built = '', settled = false, remembered = null, lastSide = false;
  let lastOutlineFallback = [];
  let baseFitScale = 0, compareZoomPct = 100, resizeWidth = 0, restoring = false;
  const shown = () => !frame.hidden;
  const note = message => { bindUI(status, message); status.hidden = !message; };
  const valid = () => shown() && viewer && settled && viewer.pdfDocument;
  const refreshZoomLabel = () => {
    const pct = baseFitScale > 0 && viewer?.currentScale
      ? Math.round(viewer.currentScale / baseFitScale * 100)
      : compareZoomPct;
    compareZoomPct = pct;
    width.textContent = pct + '%';
  };
  const applyCompareZoom = (pct, refit = false) => {
    if (!viewer?.pagesCount) return;
    const target = Math.round(pct) === 120 ? 120 : 100;
    const prevPage = viewer.currentPageNumber;
    const prevView = viewer.getPageView(prevPage - 1);
    const relY = prevView?.div?.clientHeight
      ? (scroll.scrollTop + scroll.clientHeight / 2 - prevView.div.offsetTop) / prevView.div.clientHeight
      : null;
    if (refit || !baseFitScale) {
      viewer.currentScaleValue = 'page-width';
      baseFitScale = viewer.currentScale || 1;
    }
    compareZoomPct = target;
    viewer.currentScale = baseFitScale * (target / 100);
    width.textContent = target + '%';
    if (relY !== null) {
      const nextView = viewer.getPageView(prevPage - 1);
      if (nextView?.div?.clientHeight) {
        scroll.scrollTop = Math.max(0, nextView.div.offsetTop + relY * nextView.div.clientHeight - scroll.clientHeight / 2);
      }
    }
    centerPdfHorizontally(scroll, viewer, prevPage);
    viewer.update();
  };
  const configure = () => {
    if (viewer) return;
    const events = new EventBus();
    links = new PDFLinkService({eventBus: events, externalLinkTarget: 2});
    viewer = new PDFViewer({
      container: scroll, viewer: pages, eventBus: events, linkService: links,
      annotationEditorMode: -1, removePageBorders: true, imageResourcesPath: '/vendor/pdfjs/web/images/',
    });
    links.setViewer(viewer);
    keepPdfCentered(scroll, viewer);
    if (mountOutline && !compareOutline) {
      compareOutline = mountOutline(
        compareOutlineNode, scroll, viewer, events,
        getOutlineStyle?.() || 'wheel',
        next => onOutlineStyleChange?.(next)
      );
    }
    events.on('pagechanging', e => { if (document.activeElement !== page) page.value = e.pageNumber; });
    events.on('scalechanging', refreshZoomLabel);
    let paintFrame = 0;
    const schedulePaint = () => {
      if (paintFrame) return;
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        if (valid()) onPaint(scroll, viewer);
      });
    };
    for (const name of ['pagerendered', 'textlayerrendered', 'scalechanging']) {
      events.on(name, schedulePaint);
    }
    new ResizeObserver(() => {
      if (!valid() || !scroll.clientWidth || scroll.clientWidth === resizeWidth) return;
      resizeWidth = scroll.clientWidth;
      applyCompareZoom(compareZoomPct, true);
    }).observe(scroll);
    const applyPaper = () => { scroll.dataset.paper = primary.dataset.paper || 'original'; };
    new MutationObserver(applyPaper).observe(primary, {attributes: true, attributeFilter: ['data-paper']});
    applyPaper();
  };
  function position() {
    const number = viewer?.currentPageNumber, view = viewer?.getPageView(number - 1);
    if (!valid() || !view?.div?.clientHeight) return null;
    const fracY = (scroll.scrollTop - view.div.offsetTop) / view.div.clientHeight;
    let x = 0, y;
    if (view.pdfPage && view.viewport) {
      const area = scroll.getBoundingClientRect(), rect = view.div.getBoundingClientRect();
      [x, y] = view.viewport.convertToPdfPoint(Math.max(0, area.left - rect.left), Math.max(0, area.top - rect.top));
    }
    return {page: number, fracY, x, y, zoomPct: compareZoomPct};
  }
  async function sync(doc, revision = '', outlineFallback = null) {
    if (Array.isArray(outlineFallback)) lastOutlineFallback = outlineFallback;
    if (!shown()) return;
    configure();
    if (doc === viewer.pdfDocument && revision === built) return;
    const pos = position() || remembered || {page: mainViewer.currentPageNumber || 1, zoomPct: compareZoomPct};
    const turn = ++generation;
    built = revision; settled = false; restoring = true; page.disabled = true; total.textContent = '/ —';
    note(doc ? '' : ['等待 PDF…', 'Waiting for PDF…']);
    try {
      links.setDocument(doc); viewer.setDocument(doc);
      if (!doc) { void compareOutline?.load(null); return; }
      await viewer.firstPagePromise;
      if (turn !== generation || !shown()) return;
      resizeWidth = scroll.clientWidth;
      viewer.currentScaleValue = 'page-width';
      baseFitScale = viewer.currentScale || 1;
      compareZoomPct = Math.round(pos.zoomPct) === 120 ? 120 : 100;
      if (compareZoomPct !== 100) viewer.currentScale = baseFitScale * (compareZoomPct / 100);
      width.textContent = compareZoomPct + '%';
      const number = Math.max(1, Math.min(doc.numPages, pos.page));
      const pdfPage = await doc.getPage(number);
      if (turn !== generation || !shown()) return;
      const view = viewer.getPageView(number - 1);
      if (view && !view.pdfPage) view.setPdfPage(pdfPage);
      await viewer.pagesPromise;
      if (turn !== generation || !shown()) return;
      if (Number.isFinite(pos.fracY) && view?.div?.clientHeight) {
        if (viewer.currentPageNumber !== number) viewer.currentPageNumber = number;
        scroll.scrollTop = Math.max(0, view.div.offsetTop + pos.fracY * view.div.clientHeight);
        centerPdfHorizontally(scroll, viewer, number);
      } else {
        const destination = Number.isFinite(pos.y) ? [null, {name: 'XYZ'}, pos.x, pos.y, null] : undefined;
        viewer.scrollPageIntoView({pageNumber: number, destArray: destination});
        centerPdfHorizontally(scroll, viewer, number);
      }
      settled = true; page.disabled = false; page.max = doc.numPages; page.value = number; total.textContent = '/ ' + doc.numPages;
      viewer.update(); onPaint(scroll, viewer);
      void compareOutline?.load(doc, lastOutlineFallback);
    } catch (error) {
      if (turn === generation) note(['对照栏加载失败：' + error.message, 'Could not open the reference PDF. ' + error.message]);
    } finally {
      if (turn === generation) restoring = false;
    }
  }
  function setOpen(open) {
    if (open === shown() || open && !ready()) return;
    if (!open) remembered = position() || remembered;
    keepMainPosition(() => {
      frame.hidden = divider.hidden = !open;
      if (open) shell.dataset.paperpdfCompare = 'on';
      else delete shell.dataset.paperpdfCompare;
    });
    toggle.setAttribute('aria-expanded', String(open));
    bindUI(toggleLabel, open ? ['关闭对照', 'Close comparison'] : ['左侧对照', 'Compare']);
    if (open) void sync(mainViewer.pdfDocument, ready());
    else {
      generation++; built = ''; settled = false; lastSide = false;
      void compareOutline?.load(null);
      links?.setDocument(null); viewer?.setDocument(null);
    }
  }
  function resize(value) {
    const percent = Math.max(24, Math.min(76, Math.round(value)));
    shell.style.setProperty('--paperpdf-compare-width', percent + '%');
    divider.setAttribute('aria-valuenow', String(percent));
  }
  divider.onpointerdown = e => { if (e.button === 0) { e.preventDefault(); divider.setPointerCapture(e.pointerId); } };
  divider.onpointermove = e => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    const rect = shell.getBoundingClientRect();
    resize((e.clientX - rect.left) / Math.max(1, rect.width) * 100);
  };
  divider.ondblclick = () => resize(50);
  divider.onkeydown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      resize(Number(divider.getAttribute('aria-valuenow')) + (e.key === 'ArrowLeft' ? -3 : 3));
    }
  };
  width.onclick = () => {
    if (!valid()) return;
    const next = Math.round(compareZoomPct) === 100 ? 120 : 100;
    applyCompareZoom(next, next === 100);
  };
  page.onchange = () => {
    if (!valid()) return;
    const number = Math.min(viewer.pagesCount, Math.max(1, Number.parseInt(page.value, 10) || viewer.currentPageNumber));
    viewer.currentPageNumber = number; page.value = number;
    centerPdfHorizontally(scroll, viewer, number);
  };
  page.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); page.blur(); } };
  toggle.onclick = () => setOpen(!shown()); close.onclick = () => { setOpen(false); toggle.focus(); };
  scroll.oncontextmenu = event => { if (valid()) onContext(event, scroll); };
  for (const event of ['pointerdown', 'focusin']) {
    frame.addEventListener(event, () => { lastSide = true; onInteract(); });
    primary.addEventListener(event, () => { lastSide = false; });
  }
  return {
    sync,
    setOpen,
    isOpen: shown,
    scrollEl: scroll,
    setOutlineStyle: next => compareOutline?.setStyle(next),
    refreshOutline: () => compareOutline?.refresh(),
    closeOutline: () => compareOutline?.close(),
    surface(build) { return valid() && build === built ? {pane: scroll, viewer} : null; },
    isRestoring: () => restoring,
    prefersLeft: () => lastSide,
  };
}

export function keyName(event) {
  const key = /^Key[A-Z]$/.test(event.code ?? '') ? event.code.slice(3) :
    /^Digit[0-9]$/.test(event.code ?? '') ? event.code.slice(5) :
    event.key === ' ' ? 'Space' : event.key?.length === 1 ? event.key.toUpperCase() : event.key;
  if (!key || ['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Unidentified', 'Process'].includes(key)) return '';
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win', key].filter(Boolean).join('+');
}

function placeMenuAt(anchor, panel) {
  const r = anchor.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, r.right - panel.offsetWidth)) + 'px';
  const top = r.bottom + panel.offsetHeight + 14 <= innerHeight ? r.bottom + 6 : r.top - panel.offsetHeight - 6;
  panel.style.top = Math.max(8, top) + 'px';
}

function popup(anchor, panel) {
  panel.setAttribute('popover', 'auto');
  anchor.setAttribute('aria-controls', panel.id);
  anchor.setAttribute('aria-expanded', 'false');
  panel.addEventListener('toggle', () => anchor.setAttribute('aria-expanded', String(panel.matches(':popover-open'))));
  anchor.onclick = () => {
    if (panel.matches(':popover-open')) { panel.hidePopover(); return; }
    panel.showPopover();
    placeMenuAt(anchor, panel);
  };
}

function readClientConfig(actions) {
  const validIds = new Set(AI_CLIENTS.map(c => c.id));
  const parse = raw => String(raw || '').split(',').map(s => s.trim()).filter(id => validIds.has(id));
  const detected = actions.getOption('detected-ai-clients');
  const defaults = new Set(detected ? parse(detected) : defaultEnabledClients);
  const custom = parse(actions.getOption('ai-clients'));
  const enabled = new Set(custom.length ? custom : defaults);
  const keys = Object.fromEntries(AI_CLIENTS.map(c => [c.id, actions.getOption(c.keyOption) || c.defaultKey]));
  return {enabled, keys, defaults};
}

function createClientMenu(id, parent, getClients, choose) {
  const choices = create('div', {id, className: 'paperpdf-menu'});
  bindUI(choices, ['选择 AI 客户端', 'Select an AI assistant'], 'aria-label');
  choices.setAttribute('popover', 'auto');
  function rebuild() {
    choices.replaceChildren();
    const list = getClients();
    if (!list.length) {
      choices.append(create('div', {className: 'paperpdf-target-empty', textContent: ['请先在当前 VS Code 中启用 AI 扩展，再到「自定义」选择客户端。', 'Enable an AI extension in VS Code, then select it under Customize.']}));
      return;
    }
    for (const client of list) {
      const target = button('', 'paperpdf-target');
      const icon = createClientIcon(client.id);
      const name = create('span', {className: 'paperpdf-target-name', textContent: client.name});
      const key = create('span', {className: 'paperpdf-target-key', textContent: client.shortcut === '自动' ? ['自动', 'Auto'] : client.shortcut});
      target.append(icon, name, key);
      target.dataset.target = client.id;
      target.onclick = () => {
        choices.hidePopover();
        void choose(client.id, client.shortcut);
      };
      choices.append(target);
    }
  }
  function openAt(anchor) {
    choices.showPopover();
    placeMenuAt(anchor, choices);
  }
  rebuild();
  parent.append(choices);
  return {panel: choices, rebuild, openAt};
}

function providerMenu(anchor, id, parent, getClients, choose) {
  const menu = createClientMenu(id, parent, getClients, choose);
  popup(anchor, menu.panel);
  return {rebuild: menu.rebuild};
}

function mountDirectSend(actions, getClients) {
  const quick = document.querySelector('#chat-quick'), form = quick.querySelector('#chat-quick-form');
  const save = form.querySelector('#chat-quick-send'), direct = form.querySelector('#chat-quick-direct-send');
  const status = quick.querySelector('#chat-quick-status');
  const updateLabel = () => {
    const names = getClients().map(c => c.name).join(' / ');
    const label = ['直接交接到当前对话（' + (names || 'AI 客户端') + '）', 'Attach to the current chat in ' + (names || 'your AI assistant')];
    bindUI(direct, label, 'title');
    bindUI(direct, label, 'aria-label');
  };
  direct.removeAttribute('data-i18n-title');
  direct.removeAttribute('data-i18n-aria-label');
  direct.replaceChildren(save.querySelector('svg').cloneNode(true));
  save.after(direct);
  const menu = providerMenu(direct, 'paperpdf-direct-targets', quick, getClients, async (target, shortcut) => {
    if (direct.getAttribute('aria-busy') === 'true') return;
    direct.setAttribute('aria-busy', 'true');
    status.dataset.error = 'false';
    status.textContent = tr('正在交接当前文字…', 'Preparing the selection…');
    try {
      await actions.direct(target, shortcut);
      status.textContent = '';
    } catch (error) {
      status.dataset.error = 'true';
      status.textContent = error.message;
      actions.say(error.message);
    } finally { direct.removeAttribute('aria-busy'); }
  });
  updateLabel();
  const open = direct.onclick;
  direct.onclick = () => { if (actions.active() && direct.getAttribute('aria-busy') !== 'true') open(); };
  return () => { menu.rebuild(); updateLabel(); };
}

function mountCustomize(actions, systemHost, onClientsChange) {
  const shortcutValues = Object.fromEntries(
    Object.entries(shortcutDefaults).map(([key, value]) => [key, actions.getOption(key) || value])
  );
  const clientConfig = readClientConfig(actions);

  const customButton = create('button', {type: 'button', id: 'paperpdf-shortcuts-button'});
  customButton.append(
    uiIcon(['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6']),
    create('span', {className: 'btn-label', textContent: ['自定义', 'Customize']})
  );
  bindUI(customButton, ['自定义批注快捷键与 AI 客户端', 'Customize note shortcuts and AI assistants'], 'title');

  const menu = create('div', {id: 'paperpdf-shortcuts', className: 'paperpdf-menu'});
  bindUI(menu, ['自定义', 'Customize'], 'aria-label');

  const header = create('div', {className: 'custom-header'});
  header.append(create('strong', {textContent: ['自定义', 'Customize']}), create('span', {textContent: ['快捷键与 AI 客户端', 'Shortcuts and AI assistants']}));

  // Section 1: Quick Shortcuts (Ask/Note, Save Note, PDF <-> Rich-Text Toggle)
  const secNotes = create('div', {className: 'custom-section'});
  secNotes.append(
    create('div', {className: 'custom-section-title', textContent: ['快捷操作', 'Keyboard shortcuts']}),
    create('small', {className: 'custom-hint', textContent: ['点击右侧按键框按组合键录入。若「提问或批注」与「PDF / 富文本切换」相同：框选文字或打开芯片/源码时触发提问，未框选时直接切换 PDF 与富文本。', 'Click a field and press a key combination. If both actions share a shortcut, it opens a note for a selection or an open inline or source editor. Otherwise it switches views.']})
  );
  const noteFields = {};
  for (const [key, value] of Object.entries(shortcutValues)) {
    const row = create('label', {className: 'custom-row'});
    row.append(create('span', {className: 'custom-row-label', textContent: shortcutLabels[key]}));
    const field = create('input', {className: 'custom-key-input', readOnly: true, type: 'text', value});
    bindUI(field, [shortcutLabels[key][0] + '快捷键', shortcutLabels[key][1] + ' shortcut'], 'aria-label');
    row.append(field);
    secNotes.append(row);
    noteFields[key] = field;
    field.addEventListener('keydown', e => {
      if (e.key === 'Tab' || e.key === 'Escape' || e.isComposing) return;
      e.preventDefault();
      const combo = keyName(e);
      if (combo) field.value = combo;
    });
  }

  // Section 2: AI Clients & Line-Number Insertion Shortcuts
  const secClients = create('div', {className: 'custom-section'});
  secClients.append(
    create('div', {className: 'custom-section-title', textContent: ['AI 客户端与行号导入快捷键', 'AI assistants and source shortcuts']}),
    create('small', {className: 'custom-hint', textContent: ['默认按客户端命令附加源码，无需统一快捷键。可录入已有组合键，按退格键恢复自动。', 'Auto uses each extension’s command to attach source lines. Enter an existing shortcut or press Backspace to restore Auto.']})
  );
  const clientList = create('div', {className: 'custom-clients'});
  const clientControls = {};
  for (const client of AI_CLIENTS) {
    const enabled = clientConfig.enabled.has(client.id);
    const row = create('div', {className: 'custom-client-row' + (enabled ? ' is-enabled' : '')});
    const checkLabel = create('label', {className: 'custom-client-check'});
    const check = create('input', {type: 'checkbox', checked: enabled});
    bindUI(check, ['启用 ' + client.name, 'Enable ' + client.name], 'aria-label');
    const icon = createClientIcon(client.id);
    const name = create('span', {className: 'custom-client-name', textContent: client.name});
    checkLabel.append(check, icon, name);

    const field = create('input', {
      className: 'custom-key-input',
      readOnly: true,
      type: 'text',
      value: clientConfig.keys[client.id] === client.defaultKey ? '' : clientConfig.keys[client.id],
      placeholder: ['自动', 'Auto'],
      title: ['设置 ' + client.name + ' 选取行号加入对话的快捷键', 'Set the shortcut to attach source lines in ' + client.name],
    });
    bindUI(field, [client.name + ' 选取行号快捷键', client.name + ' source shortcut'], 'aria-label');
    field.addEventListener('keydown', e => {
      if (e.key === 'Tab' || e.key === 'Escape' || e.isComposing) return;
      e.preventDefault();
      const combo = keyName(e);
      if (e.key === 'Backspace' || e.key === 'Delete') field.value = '';
      else if (combo) field.value = combo;
    });
    check.onchange = () => {
      row.classList.toggle('is-enabled', check.checked);
    };
    row.append(checkLabel, field);
    clientList.append(row);
    clientControls[client.id] = {row, check, field, def: client};
  }
  secClients.append(clientList);

  const foot = create('div', {className: 'paperpdf-menu-footer'});
  const reset = button(['恢复默认', 'Reset defaults'], 'paperpdf-button custom-reset-btn');
  const save = button(['保存', 'Save'], 'paperpdf-button custom-save-btn');

  reset.onclick = () => {
    for (const key of Object.keys(noteFields)) noteFields[key].value = shortcutDefaults[key];
    for (const client of AI_CLIENTS) {
      const ctrl = clientControls[client.id];
      ctrl.check.checked = clientConfig.defaults.has(client.id);
      ctrl.row.classList.toggle('is-enabled', ctrl.check.checked);
      ctrl.field.value = '';
    }
  };

  save.onclick = async () => {
    const selectedIds = AI_CLIENTS.filter(c => clientControls[c.id].check.checked).map(c => c.id);
    if (!selectedIds.length && clientConfig.defaults.size) {
      actions.say(tr('请至少勾选一个 AI 客户端。', 'Select at least one AI assistant.'));
      return;
    }
    save.disabled = true;
    try {
      for (const key of Object.keys(noteFields)) {
        await actions.saveOption(key, noteFields[key].value);
        shortcutValues[key] = noteFields[key].value;
      }
      const automatic = selectedIds.length === clientConfig.defaults.size && selectedIds.every(id => clientConfig.defaults.has(id));
      await actions.saveOption('ai-clients', automatic ? '' : selectedIds.join(','));
      clientConfig.enabled = new Set(selectedIds);
      for (const client of AI_CLIENTS) {
        const val = clientControls[client.id].field.value.trim() || client.defaultKey;
        await actions.saveOption(client.keyOption, val);
        clientConfig.keys[client.id] = val;
      }
      onClientsChange();
      menu.hidePopover();
      actions.say(tr('自定义配置已保存。', 'Shortcuts and AI assistants saved.'));
    } catch (error) {
      actions.say(error.message);
    } finally {
      save.disabled = false;
    }
  };

  foot.append(reset, save);
  menu.append(header, secNotes, secClients, foot);

  const settingsBtn = document.querySelector('#settings-menu-button');
  if (systemHost && settingsBtn && systemHost.contains(settingsBtn)) {
    systemHost.insertBefore(customButton, document.querySelector('#language-toggle') || settingsBtn);
  } else {
    systemHost?.append(customButton);
  }
  document.body.append(menu);
  popup(customButton, menu);

  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    for (const key of Object.keys(noteFields)) noteFields[key].value = shortcutValues[key];
    for (const client of AI_CLIENTS) {
      const ctrl = clientControls[client.id];
      const on = clientConfig.enabled.has(client.id);
      ctrl.check.checked = on;
      ctrl.row.classList.toggle('is-enabled', on);
      ctrl.field.value = clientConfig.keys[client.id] === client.defaultKey ? '' : clientConfig.keys[client.id];
    }
  });

  globalThis.paperPdfIsNoteKey = e => keyName(e) === shortcutValues['note-key'];
  document.addEventListener('keydown', e => {
    if (!actions.active() || e.isComposing || e.keyCode === 229 || menu.matches(':popover-open')) return;
    const el = e.target?.closest ? e.target : null;
    const combo = keyName(e);
    if (!combo) return;
    const commit = el?.closest('#chat-quick') && el.matches('textarea');
    if ((combo === shortcutValues['save-key'] && (commit || el?.matches('.paperpdf-note-body')))
        || (commit && combo === 'Enter' && !el.value.trim())) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat) return;
      if (commit) document.getElementById('chat-quick-form').requestSubmit();
      else el.blur();
      return;
    }
    if (e.repeat) return;
    // Block global shortcuts when typing inside dialogs, popovers, find bar, or notes sidebar
    const inModalOrTool = el?.closest('#chat-quick, #paperpdf-notes, #texpin-pdf-find, #settings-menu, #project-dialog, .rich-conflicts, dialog[open], [popover]:popover-open, input, select');
    const inRichArea = el?.closest('#rich-editor, .rich-chip-popover');
    if (inModalOrTool && !el?.closest('.rich-chip-popover')) return;
    if (!inRichArea && el?.closest('textarea, [contenteditable=true], [role=slider]')) return;

    const isNoteKey = combo === shortcutValues['note-key'];
    const isModeKey = combo === shortcutValues['mode-key'];

    if (isNoteKey && isModeKey) {
      // Shared shortcut (default Ctrl+Shift+Z): Ask/Note if anything is selected or chip/source is active; otherwise toggle PDF <-> Rich-Text!
      if (actions.annotate()) {
        e.preventDefault(); e.stopImmediatePropagation();
        return;
      }
      // Do not toggle mode if user is focused inside a raw source textarea or chip popover
      if (el?.closest('.rich-chip-popover') || el?.matches?.('textarea.rich-code-area')) return;
      if (actions.toggleMode?.()) {
        e.preventDefault(); e.stopImmediatePropagation();
      }
      return;
    }
    if (isNoteKey) {
      if (actions.annotate()) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if (isModeKey) {
      if (el?.closest('.rich-chip-popover') || el?.matches?.('textarea.rich-code-area')) return;
      if (actions.toggleMode?.()) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    const comparison = document.getElementById('paperpdf-compare-preview')?.contains(window.getSelection()?.anchorNode);
    if (!inRichArea && !el?.closest('button') && combo === 'Enter' && (!actions.editing() || comparison) && actions.annotate()) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }, true);

  return {
    getEnabledClients: () => AI_CLIENTS
      .filter(c => clientConfig.enabled.has(c.id))
      .map(c => ({...c, shortcut: clientConfig.keys[c.id] || c.defaultKey})),
    getShortcut: id => clientConfig.keys[id] || AI_CLIENTS.find(c => c.id === id)?.defaultKey || '',
  };
}

function mountPdfFind(actions, viewHost) {
  const preview = document.querySelector('#preview');
  const toggle = iconButton(
    [{tag: 'circle', attrs: {cx: '11', cy: '11', r: '7'}}, 'm20 20-3.5-3.5'],
    ['查找 PDF 全文 (Ctrl+F)', 'Find in PDF (Ctrl+F)'],
    'toolbar-find-btn'
  );
  const bar = create('div', {id: 'texpin-pdf-find', hidden: true});
  bar.setAttribute('role', 'search');
  bindUI(bar, ['PDF 全文查找', 'Find in PDF'], 'aria-label');
  toggle.setAttribute('aria-controls', bar.id);
  toggle.setAttribute('aria-expanded', 'false');
  const input = create('input', {type: 'text', placeholder: ['查找 PDF 全文…', 'Find in PDF…'], autocomplete: 'off', spellcheck: false});
  bindUI(input, ['查找 PDF 全文', 'Find in PDF'], 'aria-label');
  const count = create('output');
  count.setAttribute('aria-live', 'polite');
  const previous = iconButton(['m18 15-6-6-6 6'], ['上一处 (Shift+Enter)', 'Previous match (Shift+Enter)']);
  const next = iconButton(['m6 9 6 6 6-6'], ['下一处 (Enter)', 'Next match (Enter)']);
  const close = iconButton(['M18 6 6 18', 'M6 6l12 12'], ['关闭查找 (Esc)', 'Close search (Esc)']);
  bar.append(input, count, previous, next, close);
  preview.parentElement.append(bar);
  viewHost.append(toggle);
  const events = actions.pdfEvents, states = actions.findStates;
  let submitted = '';

  function search(type = '', backward = false) {
    const query = input.value;
    if (!type && query === submitted) return;
    submitted = query;
    previous.disabled = next.disabled = !query;
    if (!query) {
      bindUI(count, '');
      events.dispatch('findbarclose', {source: bar});
      return;
    }
    events.dispatch('find', {
      source: bar, type, query, highlightAll: true, findPrevious: backward,
      caseSensitive: false, entireWord: false, matchDiacritics: false,
    });
  }
  function show() {
    if (!actions.active() || !preview.getClientRects().length) return;
    bar.hidden = false; toggle.setAttribute('aria-expanded', 'true');
    input.focus({preventScroll: true}); input.select(); search();
    previous.disabled = next.disabled = !input.value;
  }
  function hide() {
    bar.hidden = true; toggle.setAttribute('aria-expanded', 'false');
    submitted = ''; bindUI(count, '');
    events.dispatch('findbarclose', {source: bar});
    preview.focus({preventScroll: true});
  }
  const showCount = ({current, total}) => { if (total) bindUI(count, current + ' / ' + total); };
  events.on('updatefindcontrolstate', ({state, rawQuery, matchesCount}) => {
    if (bar.hidden || !submitted || rawQuery !== submitted) return;
    if (state === states.PENDING) bindUI(count, ['查找中…', 'Searching…']);
    else if (state === states.NOT_FOUND) bindUI(count, ['无匹配', 'No matches']);
    else showCount(matchesCount);
  });
  events.on('updatefindmatchescount', ({matchesCount}) => {
    if (!bar.hidden && submitted) showCount(matchesCount);
  });
  events.on('pagesdestroy', () => { submitted = ''; bindUI(count, ''); });
  events.on('pagesinit', () => { if (!bar.hidden) search(); });
  input.oninput = e => { if (!e.isComposing) search(); };
  input.oncompositionend = () => search();
  previous.onclick = () => { search('again', true); input.focus(); };
  next.onclick = () => { search('again'); input.focus(); };
  close.onclick = hide;
  toggle.onclick = () => bar.hidden ? show() : hide();
  window.addEventListener('keydown', e => {
    if (!actions.active() || e.isComposing || e.keyCode === 229 || !preview.getClientRects().length) return;
    const inside = bar.contains(e.target);
    if (!inside && e.target.closest?.('input, textarea, [contenteditable=true], #paperpdf-notes, dialog[open], [popover]:popover-open')) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'f' || e.code === 'KeyF')) {
      e.preventDefault(); e.stopImmediatePropagation(); show();
    } else if (!bar.hidden && e.key === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation(); hide();
    } else if (e.target === input && e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); e.stopImmediatePropagation(); if (input.value) search('again', e.shiftKey);
    }
  }, true);
}

export function mountReviewUi(actions) {
  const app = document.querySelector('body > main'), pdf = document.querySelector('#preview').closest('section');
  const toggle = document.querySelector('#annotations-toggle'), attach = document.querySelector('#annotations-send');
  const toggleLabel = toggle.querySelector('.btn-label') || toggle;
  const attachLabel = attach.querySelector('.btn-label') || attach;
  toggle.removeAttribute('popovertarget'); attach.removeAttribute('popovertarget');
  const viewHost = document.querySelector('#toolbar-view') || document.querySelector('#app-toolbar');
  const systemHost = document.querySelector('#toolbar-system') || document.querySelector('#app-toolbar');
  mountPdfFind(actions, viewHost);

  const notes = create('aside', {id: 'paperpdf-notes', hidden: true});
  bindUI(notes, ['PDF 批注', 'PDF notes'], 'aria-label');
  const sidebarHeader = create('header', {className: 'paperpdf-notes-heading'});
  const heading = create('strong', {textContent: ['全部批注', 'All notes']});
  const close = iconButton(['M18 6 6 18', 'M6 6l12 12'], ['关闭批注栏', 'Close notes']);
  sidebarHeader.append(heading, close);
  const list = create('div', {className: 'paperpdf-notes-list'});
  const empty = create('p', {className: 'paperpdf-notes-empty', textContent: ['选中文字后点「提问 / 批注」、右键或使用自定义快捷键；PDF 模式下也可按 Enter。', 'Select text and click Ask / Note, right-click, or use your shortcut. In PDF view you can also press Enter.']});
  notes.append(sidebarHeader, empty, list);

  const divider = create('div', {id: 'paperpdf-notes-divider', hidden: true, tabIndex: 0});
  divider.setAttribute('role', 'separator'); bindUI(divider, ['调整批注栏宽度', 'Resize the notes pane'], 'aria-label');
  divider.setAttribute('aria-orientation', 'vertical');
  app.insertBefore(notes, pdf); app.insertBefore(divider, pdf);

  function setOpen(open) {
    if (open) app.dataset.paperpdfNotes = 'open'; else delete app.dataset.paperpdfNotes;
    notes.hidden = divider.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  setOpen(false);
  let width = Number(actions.getOption('notes-width')) || 336, drag = null;
  function setWidth(px) {
    width = Math.max(180, Math.min(660, Math.round(px)));
    app.style.setProperty('--paperpdf-notes-width', width + 'px');
    divider.setAttribute('aria-valuenow', String(width));
  }
  setWidth(width);
  divider.setAttribute('aria-valuemin', '180'); divider.setAttribute('aria-valuemax', '660');
  const storeWidth = () => actions.saveOption('notes-width', String(width)).catch(error => actions.say(error.message));
  divider.onpointerdown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = {id: e.pointerId, start: e.clientX, width: notes.getBoundingClientRect().width};
    divider.setPointerCapture(e.pointerId); app.classList.add('paperpdf-notes-resizing');
  };
  divider.onpointermove = e => { if (drag?.id === e.pointerId) setWidth(drag.width + e.clientX - drag.start); };
  divider.onpointerup = divider.onpointercancel = divider.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return;
    drag = null; app.classList.remove('paperpdf-notes-resizing');
    void storeWidth();
  };
  divider.ondblclick = () => { setWidth(336); void storeWidth(); };
  divider.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); setWidth(notes.offsetWidth + (e.key === 'ArrowRight' ? 20 : -20)); void storeWidth();
  };
  divider.addEventListener('wheel', e => {
    if (drag || notes.hidden || !e.deltaY) return;
    list.scrollTop += e.deltaY;
    e.preventDefault();
  }, {passive: false});

  const scales = ['0.75', '0.85', '1', '1.15', '1.25', '1.5', '1.75', '2'];
  const fontSettings = create('label');
  fontSettings.htmlFor = 'texpin-note-scale';
  const fontSelect = create('select', {id: 'texpin-note-scale'});
  const applyScale = scale => notes.style.setProperty('--texpin-note-scale', scale);
  fontSettings.append(create('span', {textContent: ['批注内容字号倍率', 'Note text size']}), fontSelect);
  for (const scale of scales) fontSelect.add(create('option', {value: scale, textContent: scale === '1' ? ['1（默认）', '1 (default)'] : scale}));
  const initial = actions.getOption('note-scale');
  fontSelect.value = scales.includes(initial) ? initial : '1'; applyScale(fontSelect.value);
  bindUI(fontSelect, ['1 是默认字号，倍率不改变「全部批注」标题', '1 is the default size. This setting affects note text only.'], 'title');
  fontSelect.onchange = () => {
    applyScale(fontSelect.value);
    void actions.saveOption('note-scale', fontSelect.value).catch(error => actions.say(error.message));
  };
  const settings = document.querySelector('#settings-menu');
  settings?.insertBefore(fontSettings, settings.querySelector('#settings-save'));

  const cards = new Map();
  let openNoteAsk = () => {};
  function render() {
    const rows = actions.rows(), seen = new Set();
    const valid = rows.filter(r => !r.stale).length;
    const count = rows.length ? ' · ' + rows.length : '';
    bindUI(toggleLabel, ['批注' + count, 'Notes' + count]);
    toggle.hidden = false;
    attach.hidden = valid === 0;
    bindUI(heading, ['全部批注' + count, 'All notes' + count]);
    empty.hidden = !!rows.length;
    for (const row of rows) {
      const key = (row.stale ? 'stale:' : 'live:') + row.id + ':' + row.path;
      if (seen.has(key)) continue;
      seen.add(key);
      let card = cards.get(key);
      if (!card) {
        const node = create('article', {className: 'paperpdf-note'});
        const header = create('div', {className: 'paperpdf-note-header'});
        const jump = button('', 'paperpdf-note-jump');
        const actionsBar = create('div', {className: 'paperpdf-note-actions'});
        const ask = button(['返回提问', 'Ask AI'], 'paperpdf-note-ask');
        const remove = button(['删除', 'Delete'], 'paperpdf-note-remove');
        const quote = create('blockquote');
        const area = create('textarea', {className: 'paperpdf-note-body', rows: 3, spellcheck: false});
        actionsBar.append(ask, remove);
        header.append(jump, actionsBar);
        node.append(header, quote, area); list.append(node);
        card = {node, area, jump, ask, quote, row}; cards.set(key, card);
        bindUI(ask, ['发送到 AI 对话框提问（已提问后自动从批注栏删除）', 'Send this note to an AI chat and remove it from the list on success'], 'title');
        ask.setAttribute('aria-controls', 'paperpdf-note-ask-targets');
        ask.setAttribute('aria-expanded', 'false');
        bindUI(area, ['批注 ' + row.id, 'Note ' + row.id], 'aria-label');
        const syncArea = () => { if (area.value.trim()) actions.update(card.row, area.value); };
        area.oninput = syncArea;
        area.onchange = syncArea;
        area.onblur = () => {
          if (area.value.trim()) actions.update(card.row, area.value);
          else area.value = card.row.request;
        };
        jump.onclick = () => actions.locate(card.row);
        ask.onclick = () => openNoteAsk(card);
        remove.onclick = () => { if (confirm(tr('删除这条批注？', 'Delete this note?'))) actions.remove(card.row); };
      }
      card.row = row;
      const location = '#' + row.id + ' · ' + (row.fileName || row.path.split(/[\\/]/).at(-1));
      bindUI(card.jump, [
        location + (row.stale ? ' · 待重新定位' : row.line ? ' · 第 ' + row.line + ' 行' : '') + (row.pdf?.draftAnchor ? ' · 未推送修订' : ''),
        location + (row.stale ? ' · Needs a new anchor' : row.line ? ' · Line ' + row.line : '') + (row.pdf?.draftAnchor ? ' · Pending edits' : '')
      ]);
      bindUI(card.jump, ['在 PDF 中定位', 'Show in PDF'], 'title');
      card.jump.disabled = row.stale;
      const label = row.pdf?.selectionText || row.original;
      if (card.quote.textContent !== label) card.quote.textContent = label;
      if (document.activeElement !== card.area && card.area.value !== row.request) card.area.value = row.request;
    }
    for (const [key, card] of cards) if (!seen.has(key)) { card.node.remove(); cards.delete(key); }
  }

  toggle.setAttribute('aria-controls', notes.id);
  toggle.onclick = () => { setOpen(notes.hidden); render(); };
  close.onclick = () => { setOpen(false); toggle.focus(); };

  let refreshDirect = () => {};
  let attachMenu = null;
  let noteAskMenu = null;
  const syncClients = () => {
    attachMenu?.rebuild();
    noteAskMenu?.rebuild();
    refreshDirect();
    const names = custom.getEnabledClients().map(c => c.name).join(' / ');
    bindUI(attach, names ? ['附到对话（' + names + '）', 'Attach to chat (' + names + ')'] : ['请先在「自定义」中勾选 AI 客户端', 'Choose an AI assistant under Customize first'], 'title');
  };
  const custom = mountCustomize(actions, systemHost, syncClients);

  let pendingAskCard = null;
  noteAskMenu = createClientMenu('paperpdf-note-ask-targets', document.body, custom.getEnabledClients, async (target, shortcut) => {
    const card = pendingAskCard;
    if (!card || !actions.active() || card.ask.getAttribute('aria-busy') === 'true') return;
    if (card.area.value.trim()) actions.update(card.row, card.area.value);
    card.ask.setAttribute('aria-busy', 'true');
    card.ask.disabled = true;
    bindUI(card.ask, ['提问中…', 'Sending…']);
    try {
      await actions.ask(card.row, target, shortcut);
    } catch (error) {
      actions.say(error.message);
    } finally {
      if (pendingAskCard === card) pendingAskCard = null;
      if (card.ask.isConnected) {
        card.ask.removeAttribute('aria-busy');
        card.ask.disabled = false;
        bindUI(card.ask, ['返回提问', 'Ask AI'], 'textContent');
      }
    }
  });
  noteAskMenu.panel.addEventListener('toggle', () => {
    if (!noteAskMenu.panel.matches(':popover-open')) {
      for (const c of cards.values()) c.ask.setAttribute('aria-expanded', 'false');
    }
  });
  openNoteAsk = card => {
    if (!actions.active() || card.ask.getAttribute('aria-busy') === 'true') return;
    if (card.area.value.trim()) actions.update(card.row, card.area.value);
    if (noteAskMenu.panel.matches(':popover-open') && pendingAskCard === card) {
      noteAskMenu.panel.hidePopover();
      return;
    }
    pendingAskCard = card;
    noteAskMenu.openAt(card.ask);
    for (const c of cards.values()) c.ask.setAttribute('aria-expanded', String(c === card));
  };

  bindUI(attachLabel, ['附到对话框', 'Attach to chat'], 'textContent');
  attachMenu = providerMenu(attach, 'paperpdf-chat-targets', document.body, custom.getEnabledClients, actions.attach);
  refreshDirect = mountDirectSend(actions, custom.getEnabledClients);
  syncClients();
  render();
  return {
    render,
    open(id, focus = true) {
      setOpen(true); render();
      const card = [...cards.values()].find(item => item.row.id === id && !item.row.stale);
      if (card) {
        const limit = list.getBoundingClientRect();
        const rect = (focus ? card.area : card.node).getBoundingClientRect();
        if (rect.top < limit.top + 8 || rect.bottom > limit.bottom - 8) list.scrollTop += rect.top - limit.top - 8;
        if (focus) card.area.focus({preventScroll: true});
      }
    },
    setAttaching(busy) {
      attach.dataset.attaching = String(busy);
      attach.setAttribute('aria-busy', String(busy));
      attach.disabled = busy;
    },
  };
}
