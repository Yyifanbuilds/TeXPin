import {tr} from './i18n.mjs';

import {literalPdfRange,syncLineRange} from './client.mjs';

const pageOf=node=>node?.parentElement?.closest('.page')??null;
const normalizePath=value=>String(value||'').replaceAll('\\','/').toLowerCase();
const clean=value=>value.replace(/\u00ad|\u200b/gu,'').replace(/[\t\r]+/g,' ');
const element=(tag,className)=>Object.assign(document.createElement(tag),{className});

export function pdfPoint(viewer,page,left,top) {
  const number=Number(page.dataset.pageNumber),view=viewer.getPageView(number-1);
  if(!view?.pdfPage || !page.clientWidth || !page.clientHeight)return null;
  const bounds=page.getBoundingClientRect();
  const y=top-bounds.top-page.clientTop;
  const baseY=globalThis.paperPdfDraftBaseY?.(page,y)??y;
  const [x,yPdf]=view.viewport.convertToPdfPoint(
    (left-bounds.left-page.clientLeft)*view.viewport.width/page.clientWidth,
    baseY*view.viewport.height/page.clientHeight);
  return {page:number,x,y:yPdf,box:view.pdfPage.mediaBox??view.pdfPage.view};
}

export function rectLocation(viewer,{page,rect}) {
  const view=viewer.getPageView(page-1);
  if(!view?.pdfPage||!view.div.isConnected)return null;
  const a=view.viewport.convertToViewportPoint(rect[0],rect[1]),b=view.viewport.convertToViewportPoint(rect[2],rect[3]);
  const sx=view.div.clientWidth/view.viewport.width,sy=view.div.clientHeight/view.viewport.height;
  return {view,x:Math.min(a[0],b[0])*sx,y:Math.min(a[1],b[1])*sy,width:Math.abs(b[0]-a[0])*sx,height:Math.abs(b[1]-a[1])*sy};
}

function asPdfRect(viewer,page,raw) {
  const a=pdfPoint(viewer,page,raw.left,raw.top),b=pdfPoint(viewer,page,raw.right,raw.bottom);
  if(!a||!b)return null;
  return {page:a.page,rect:[Math.min(a.x,b.x),Math.min(a.y,b.y),Math.max(a.x,b.x),Math.max(a.y,b.y)]};
}

function runningNumbers(layer) {
  const page=layer.closest('.page'),area=page.getBoundingClientRect();
  const nodes=[...layer.querySelectorAll('span[role=presentation],span:not(:has(span))')].filter(e=>e.textContent.trim());
  const excludes=new Set();
  for(const node of nodes) {
    if(node.textContent.trim()!==page.dataset.pageNumber)continue;
    const rect=node.getBoundingClientRect();
    const x=(rect.left+rect.width/2-area.left)/area.width;
    const baseY=globalThis.paperPdfDraftBaseY?.(page,rect.top-area.top)??rect.top-area.top;
    const y=(baseY+rect.height/2)/area.height;
    if(rect.height&&Math.abs(x-.5)<.085&&(y<.075||y>.925)&&
      !nodes.some(n=>n!==node&&Math.abs(n.getBoundingClientRect().bottom-rect.bottom)<rect.height*.55))excludes.add(node);
  }
  return excludes;
}

function collectText(layer, filter) {
  const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
  let node;
  const chunks=[];
  while((node=walker.nextNode())) {
    if(!node.data||!node.parentElement.closest('span')||node.parentElement.closest('.endOfContent'))continue;
    const part=filter(node);
    if(!part||!part.toString().trim()&&!part.toString().includes(' '))continue;
    const rects=[...part.getClientRects()].filter(r=>r.width>.15&&r.height>1);
    if(rects.length)chunks.push({node,range:part,text:part.toString(),rects});
  }
  return chunks;
}

function rangeContext(layer,node,offset,before) {
  const r=document.createRange();
  r.selectNodeContents(layer);
  if(before)r.setEnd(node,offset);else r.setStart(node,offset);
  const full=r.toString();
  return before?full.slice(-120):full.slice(0,120);
}

function compose(viewer,chunks,context={}) {
  if(!chunks.length)return null;
  let text='', previous=null;
  const groups=[], edges={};
  for(const item of chunks){
    const page=pageOf(item.node);
    if(!page)continue;
    const first=item.rects[0],last=item.rects.at(-1);
    const mid=(first.top+first.bottom)/2;
    if(previous&&text&&!/\s$/.test(text)&&!/^\s/.test(item.text)){
      const lineChange=previous.page!==page||Math.abs(mid-previous.mid)>Math.max(first.height,previous.rect.height)*.55;
      const gap=first.left-previous.rect.right;
      if(lineChange||gap>Math.max(2,first.height*.25))text+=' ';
    }
    text+=item.text;previous={page,mid,rect:last};
    edges.start??={node:item.node,offset:item.range.startOffset,y:mid};
    edges.end={node:item.node,offset:item.range.endOffset,y:(last.top+last.bottom)/2};
    for(const rect of item.rects) {
      const prior=groups.at(-1),baseline=(rect.top+rect.bottom)/2;
      if(prior?.page===page&&Math.abs(prior.baseline-baseline)<=Math.max(3,rect.height*.34)&&
          rect.left<=prior.right+Math.max(4,rect.height*.7)&&rect.right>=prior.left) {
        prior.left=Math.min(prior.left,rect.left);prior.right=Math.max(prior.right,rect.right);
        prior.top=Math.min(prior.top,rect.top);prior.bottom=Math.max(prior.bottom,rect.bottom);
      }else groups.push({page,baseline,top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right});
    }
  }
  if(!text.trim()||!groups.length)return null;
  const rectangles=groups.map(r=>asPdfRect(viewer,r.page,r)).filter(Boolean).slice(0,750);
  if(!rectangles.length)return null;
  // A long selection may contain hundreds of text boxes. Send evenly spaced
  // source probes, including the two boundaries, rather than one process per box.
  const indices=new Set(Array.from({length:Math.min(12,groups.length)},(_,i)=>Math.round(i*(groups.length-1)/Math.max(1,Math.min(12,groups.length)-1))));
  const points=[...indices].map(i=>{
    const g=groups[i], x=i===0?g.left+Math.min(4,(g.right-g.left)/2):
      i===groups.length-1?g.right-Math.min(4,(g.right-g.left)/2):(g.left+g.right)/2;
    return pdfPoint(viewer,g.page,x,g.baseline);
  }).filter(Boolean);
  return {text:clean(text),context,edges,rectangles,points};
}

export function selectedText(pane,viewer,range=null,bodyOnly=false) {
  const selection=window.getSelection();
  range??=selection?.rangeCount===1?selection.getRangeAt(0):null;
  if(!range||range.collapsed||!pane.contains(range.startContainer)||!pane.contains(range.endContainer))return null;
  const chunks=[];
  for(const layer of pane.querySelectorAll('.textLayer')){
    if(!range.intersectsNode(layer))continue;
    const omit=bodyOnly?runningNumbers(layer):new Set();
    chunks.push(...collectText(layer,node=>{
      if(omit.has(node.parentElement)||!range.intersectsNode(node))return null;
      const a=node===range.startContainer?range.startOffset:0;
      const b=node===range.endContainer?range.endOffset:node.length;
      if(a>=b)return null;
      const part=document.createRange();part.setStart(node,a);part.setEnd(node,b);
      return part;
    }));
  }
  const first=chunks[0],last=chunks.at(-1);
  if(!first||!last)return null;
  return compose(viewer,chunks,{
    before:rangeContext(first.node.parentElement.closest('.textLayer'),first.node,first.range.startOffset,true),
    after:rangeContext(last.node.parentElement.closest('.textLayer'),last.node,last.range.endOffset,false),
  });
}

function blockRange(from,to) {
  const lines=[0];
  for(let i=0;(i=from.indexOf('\n',i))!==-1;i++)lines.push(i+1);
  const start=lines[to.from.line]+to.from.ch;
  const end=to.to.line>=lines.length?from.length:lines[to.to.line]+to.to.ch;
  return {start,end};
}

export function resolveSelection(source,selected,locations,path) {
  const locationsHere=locations.filter(l=>normalizePath(l.path)===normalizePath(path));
  const literal=literalPdfRange(source,selected.text,selected.context);
  if(literal) {
    const match=blockRange(source,literal);
    return {...match,approximate:false};
  }
  const linked=syncLineRange(source,locationsHere.map(r=>r.line));
  if(!linked)return null;
  const match=blockRange(source,linked);
  return match.end>match.start?{...match,approximate:true}:null;
}

export function mathSpans(source) {
  // Skip TeX comments and literal \verb regions before finding math delimiters.
  const token=/%[^\n]*|\\verb\*?([^\w\s])[^\n]*?\1|\\(?:begin|end)\s*\{(?:equation\*?|align\*?|aligned|gather\*?|gathered|multline\*?|flalign\*?|alignat\*?|displaymath|math|split|cases|[bBpvV]?matrix\*?|eqnarray\*?)\}|\\(?:\(|\)|\[|\]|[%$\\])|\$\$|\$/gu;
  const result=[];
  let hold=null;
  for(const m of source.matchAll(token)){
    const text=m[0];
    if(text[0]==='%'||text.startsWith('\\verb')||/^\\[%$\\]$/.test(text))continue;
    const env=/^\\(begin|end)\s*\{([^}]+)\}/.exec(text);
    const close=env?'end:'+env[2]:({'\\(':'\\)','\\[':'\\]','$':'$','$$':'$$'})[text];
    const identity=env?env[1]+':'+env[2]:text;
    if(hold){
      if(hold.close===identity){result.push({from:hold.start,to:m.index+text.length});hold=null;}
      else if(hold.close==='$'&&source.slice(hold.start,m.index).includes('\n\n'))hold=null;
      else continue;
      if(result.at(-1)?.to===m.index+text.length)continue;
    }
    if(close&&(!env||env[1]==='begin'))hold={start:m.index,close};
  }
  if(hold)result.push({from:hold.start,to:source.length});
  return result;
}

function isSelectableTextNode(node) {
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.data) return false;
  const parent = node.parentElement;
  return Boolean(parent && parent.closest('span') && !parent.closest('.endOfContent') && !parent.closest('[role="img"]'));
}

function codePointOffsets(str) {
  const offsets = [0];
  for (let i = 0; i < str.length;) {
    const cp = str.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
    offsets.push(i);
  }
  return offsets;
}

function makeFlowStream(lines) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, heightSum = 0;
  for (const line of lines) {
    if (line.left < left) left = line.left;
    if (line.right > right) right = line.right;
    if (line.top < top) top = line.top;
    if (line.bottom > bottom) bottom = line.bottom;
    heightSum += line.baseHeight;
  }
  const last = lines.at(-1);
  return {
    lines,
    left, right, top, bottom,
    avgHeight: heightSum / Math.max(1, lines.length),
    lastMidY: last.midY,
    lastHeight: last.baseHeight,
    rotatedOnly: lines.every(l => l.rotated),
  };
}

function buildPageTextGeometry(page) {
  const layer = page?.querySelector('.textLayer');
  if (!layer) return null;
  const pageRect = page.getBoundingClientRect();
  if (!pageRect.width || !pageRect.height) return null;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const measureRange = document.createRange();
  const segments = [];
  let node;
  while ((node = walker.nextNode())) {
    if (!isSelectableTextNode(node)) continue;
    const parent = node.parentElement;
    let rect;
    if (parent.tagName === 'SPAN' && parent.childNodes.length === 1) {
      rect = parent.getBoundingClientRect();
    } else {
      measureRange.selectNodeContents(node);
      rect = measureRange.getBoundingClientRect();
    }
    if (rect.width <= 0.15 || rect.height <= 0.5) continue;
    const left = rect.left - pageRect.left;
    const right = rect.right - pageRect.left;
    const top = rect.top - pageRect.top;
    const bottom = rect.bottom - pageRect.top;
    const width = right - left, height = bottom - top;
    const rotated = width > 0 && height > width * 2.2 && node.data.trim().length >= 3;
    segments.push({node, left, right, top, bottom, width, height, midY: (top + bottom) / 2, rotated});
  }
  if (!segments.length) return null;

  const lines = [];
  for (const seg of segments) {
    const prev = lines.at(-1);
    const sameLine = prev && !prev.rotated && !seg.rotated &&
      Math.abs(seg.midY - prev.midY) <= Math.max(seg.height, prev.baseHeight) * 0.65;
    if (sameLine) {
      prev.segments.push(seg);
      prev.left = Math.min(prev.left, seg.left);
      prev.right = Math.max(prev.right, seg.right);
      prev.top = Math.min(prev.top, seg.top);
      prev.bottom = Math.max(prev.bottom, seg.bottom);
      prev.baseHeight = Math.max(prev.baseHeight, seg.height);
      if (seg.height >= prev.baseHeight * 0.85) {
        prev.midY = (prev.midY * prev.majorCount + seg.midY) / (prev.majorCount + 1);
        prev.majorCount++;
      }
    } else {
      lines.push({
        segments: [seg],
        rotated: seg.rotated,
        left: seg.left, right: seg.right, top: seg.top, bottom: seg.bottom,
        baseHeight: seg.height, midY: seg.midY, majorCount: 1,
      });
    }
  }
  for (const line of lines) {
    line.visualSegments = line.segments.length > 1
      ? [...line.segments].sort((a, b) => a.left - b.left)
      : line.segments;
  }

  const streams = [];
  for (const line of lines) {
    const current = streams.at(-1);
    const jumpedUp = current && line.midY < current.lastMidY - Math.max(line.baseHeight, current.lastHeight) * 1.1;
    if (jumpedUp) {
      const splitIdx = current.lines.findIndex(l => l.midY >= line.top - line.baseHeight);
      if (splitIdx > 0 && current.lines.length >= 4) {
        const upper = makeFlowStream(current.lines.slice(0, splitIdx));
        const lower = makeFlowStream(current.lines.slice(splitIdx));
        if (upper.right - lower.right > 40 || lower.left - upper.left > 40) {
          streams[streams.length - 1] = upper;
          streams.push(lower);
        }
      }
      streams.push(makeFlowStream([line]));
    } else if (current) {
      current.lines.push(line);
      if (line.left < current.left) current.left = line.left;
      if (line.right > current.right) current.right = line.right;
      if (line.top < current.top) current.top = line.top;
      if (line.bottom > current.bottom) current.bottom = line.bottom;
      const n = current.lines.length;
      current.avgHeight = (current.avgHeight * (n - 1) + line.baseHeight) / n;
      current.lastMidY = line.midY;
      current.lastHeight = line.baseHeight;
      if (!line.rotated) current.rotatedOnly = false;
    } else {
      streams.push(makeFlowStream([line]));
    }
  }
  return {lines, streams};
}

function isNearLineSegment(page, clientX, clientY, xPad = 8) {
  const geom = buildPageTextGeometry(page);
  if (!geom) return false;
  const pageRect = page.getBoundingClientRect();
  const px = clientX - pageRect.left, py = clientY - pageRect.top;
  for (const line of geom.lines) {
    if (py < line.top || py > line.bottom || px < line.left - xPad || px > line.right + xPad) continue;
    for (const seg of line.visualSegments) {
      if (py >= seg.top && py <= seg.bottom && px >= seg.left - xPad && px <= seg.right + xPad) return true;
    }
  }
  return false;
}

function caretOffsetInTextNode(node, clientX, clientY, rotated, range) {
  const text = node.data;
  if (!text) return 0;
  const offsets = codePointOffsets(text);
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  const glyphRect = idx => {
    range.setStart(node, offsets[idx]);
    range.setEnd(node, offsets[idx + 1]);
    return range.getBoundingClientRect();
  };
  if (rotated) {
    let bestOffset = offsets[0], bestDist = Infinity;
    for (let i = 0; i < count; i++) {
      const r = glyphRect(i);
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      const d = Math.hypot(clientX - cx, clientY - cy);
      if (d < bestDist) {
        bestDist = d;
        const after = Math.abs(r.bottom - r.top) >= Math.abs(r.right - r.left)
          ? clientY > cy : clientX > cx;
        bestOffset = offsets[after ? i + 1 : i];
      }
    }
    return bestOffset;
  }
  const firstRect = glyphRect(0);
  const lastRect = count > 1 ? glyphRect(count - 1) : firstRect;
  const rtl = count > 1 && (firstRect.left + firstRect.right) > (lastRect.left + lastRect.right);
  let lo = 0, hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const r = glyphRect(mid);
    const center = (r.left + r.right) / 2;
    if (rtl ? clientX < center : clientX > center) lo = mid + 1;
    else hi = mid;
  }
  return offsets[lo];
}

function pickLineInGeometry(geom, px, py) {
  if (!geom?.lines.length) return null;
  // Direct hit on any text segment always wins with exact fidelity.
  let directLine = null, directDist = Infinity;
  for (const line of geom.lines) {
    if (py < line.top || py > line.bottom || px < line.left || px > line.right) continue;
    for (const seg of line.visualSegments) {
      if (px >= seg.left && px <= seg.right && py >= seg.top && py <= seg.bottom) {
        const d = Math.hypot(px - (seg.left + seg.right) / 2, py - seg.midY);
        if (d < directDist) { directDist = d; directLine = line; }
      }
    }
  }
  if (directLine) return directLine;

  const nonRotated = geom.streams.filter(s => !s.rotatedOnly);
  const pool = nonRotated.length ? nonRotated : geom.streams;
  const covering = [];
  for (const s of pool) {
    const sDy = py < s.top ? s.top - py : py > s.bottom ? py - s.bottom : 0;
    const sDx = px < s.left ? s.left - px : px > s.right ? px - s.right : 0;
    const pad = Math.max(s.avgHeight, 12);
    if (sDy <= pad) covering.push({s, sDy, sDx});
  }
  let targetStream = null;
  if (covering.length) {
    covering.sort((a, b) => a.sDx - b.sDx || a.sDy - b.sDy);
    targetStream = covering[0].s;
  } else {
    let bestDy = Infinity, bestDx = Infinity;
    for (const s of pool) {
      const sDy = py < s.top ? s.top - py : py > s.bottom ? py - s.bottom : 0;
      const sDx = px < s.left ? s.left - px : px > s.right ? px - s.right : 0;
      if (sDy < bestDy - 0.5 || (Math.abs(sDy - bestDy) <= 0.5 && sDx < bestDx)) {
        bestDy = sDy; bestDx = sDx; targetStream = s;
      }
    }
  }
  if (!targetStream?.lines.length) return null;

  let bestLine = null, bestDy = Infinity, bestMidDy = Infinity, bestDx = Infinity;
  for (const line of targetStream.lines) {
    const dy = py < line.top ? line.top - py : py > line.bottom ? py - line.bottom : 0;
    const midDy = Math.abs(line.midY - py);
    const dx = px < line.left ? line.left - px : px > line.right ? px - line.right : 0;
    if (
      dy < bestDy - 0.25 ||
      (Math.abs(dy - bestDy) <= 0.25 && (midDy < bestMidDy - 0.25 || (Math.abs(midDy - bestMidDy) <= 0.25 && dx < bestDx)))
    ) {
      bestDy = dy; bestMidDy = midDy; bestDx = dx; bestLine = line;
    }
  }
  return bestLine;
}

function caretInLine(line, clientX, clientY, pageRect, range) {
  const px = clientX - pageRect.left, py = clientY - pageRect.top;
  const snapTol = Math.max(12, line.baseHeight * 0.85);
  const segs = line.visualSegments;
  if (py > line.bottom + snapTol) {
    const last = segs.at(-1);
    return {node: last.node, offset: last.node.length};
  }
  if (py < line.top - snapTol) {
    return {node: segs[0].node, offset: 0};
  }
  if (px <= line.left) return {node: segs[0].node, offset: 0};
  if (px >= line.right) {
    const last = segs.at(-1);
    return {node: last.node, offset: last.node.length};
  }

  let matched = null, bestMidDy = Infinity;
  for (const seg of segs) {
    if (px >= seg.left && px <= seg.right) {
      const midDy = Math.abs(seg.midY - py);
      if (midDy < bestMidDy) { bestMidDy = midDy; matched = seg; }
    }
  }
  if (matched) {
    return {node: matched.node, offset: caretOffsetInTextNode(matched.node, clientX, clientY, matched.rotated, range)};
  }
  // Point is in a horizontal gap between two segments on the same line.
  let before = null, after = null;
  for (const seg of segs) {
    if (seg.right < px) before = seg;
    else if (seg.left > px) { after = seg; break; }
  }
  if (before && after) {
    return px < (before.right + after.left) / 2
      ? {node: before.node, offset: before.node.length}
      : {node: after.node, offset: 0};
  }
  if (before) return {node: before.node, offset: before.node.length};
  if (after) return {node: after.node, offset: 0};
  return {node: segs[0].node, offset: 0};
}

export function mountSmoothTextSelection(pane, {enabled = () => true, allowWhitespaceStart = false} = {}) {
  const IGNORE = 'button,a,input,textarea,select,.pdf-outline,.pdf-comment-pin,.pdf-edit-sphere';
  const measureRange = document.createRange();
  let drag = null, cache = new Map(), scrollRaf = 0;

  const geometryFor = page => {
    if (!cache.has(page)) cache.set(page, buildPageTextGeometry(page));
    return cache.get(page);
  };

  function targetPageAt(clientY) {
    const pages = [...pane.querySelectorAll('.page')].filter(p => p.querySelector('.textLayer'));
    if (!pages.length) return null;
    let best = null, bestDy = Infinity;
    for (const page of pages) {
      const r = page.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (clientY >= r.top && clientY <= r.bottom) return {page, rect: r};
      const dy = clientY < r.top ? r.top - clientY : clientY - r.bottom;
      if (dy < bestDy) { bestDy = dy; best = {page, rect: r}; }
    }
    return best;
  }

  function resolveCaret(clientX, clientY, preferredPage = null) {
    const hit = preferredPage
      ? {page: preferredPage, rect: preferredPage.getBoundingClientRect()}
      : targetPageAt(clientY);
    if (!hit?.page || !hit.rect.width || !hit.rect.height) return null;
    const geom = geometryFor(hit.page);
    if (!geom) return null;
    const px = clientX - hit.rect.left, py = clientY - hit.rect.top;
    const line = pickLineInGeometry(geom, px, py);
    if (!line) return null;
    return caretInLine(line, clientX, clientY, hit.rect, measureRange);
  }

  function inPaneTextLayer(node) {
    if (!node || !pane.contains(node)) return false;
    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    return Boolean(el?.closest?.('.textLayer') && !el.closest('.endOfContent'));
  }

  function applySelection(anchor, focus) {
    if (!anchor?.node?.isConnected || !focus?.node?.isConnected) return;
    if (drag?.lastFocus?.node === focus.node && drag?.lastFocus?.offset === focus.offset) return;
    const sel = window.getSelection();
    if (!sel) return;
    try {
      sel.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
      if (drag) drag.lastFocus = focus;
    } catch {}
  }

  function stopAutoScroll() {
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
  }

  function stepAutoScroll() {
    scrollRaf = 0;
    if (!drag?.moved) return;
    const rect = pane.getBoundingClientRect();
    const edge = 28;
    let dy = 0;
    if (drag.lastY < rect.top + edge) {
      dy = -Math.min(26, Math.max(4, Math.round((rect.top + edge - drag.lastY) * 0.32)));
    } else if (drag.lastY > rect.bottom - edge) {
      dy = Math.min(26, Math.max(4, Math.round((drag.lastY - (rect.bottom - edge)) * 0.32)));
    }
    if (!dy) return;
    const before = pane.scrollTop;
    pane.scrollTop += dy;
    if (pane.scrollTop !== before) {
      const focus = resolveCaret(drag.lastX, drag.lastY);
      if (focus && drag.anchor) applySelection(drag.anchor, focus);
      scrollRaf = requestAnimationFrame(stepAutoScroll);
    }
  }

  function updateAutoScroll() {
    if (!drag?.moved) { stopAutoScroll(); return; }
    const rect = pane.getBoundingClientRect();
    const edge = 28;
    if (drag.lastY < rect.top + edge || drag.lastY > rect.bottom - edge) {
      if (!scrollRaf) scrollRaf = requestAnimationFrame(stepAutoScroll);
    } else {
      stopAutoScroll();
    }
  }

  function stopDrag() {
    stopAutoScroll();
    drag = null;
    cache.clear();
    pane.classList.remove('text-selecting');
  }

  pane.addEventListener('mousedown', e => {
    if (e.button !== 0 || !enabled() || e.detail > 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest?.(IGNORE)) return;
    const page = e.target.closest?.('.page');
    if (!page || !page.querySelector('.textLayer')) return;

    cache.clear();
    if (e.shiftKey) {
      const sel = window.getSelection();
      if (sel?.anchorNode && inPaneTextLayer(sel.anchorNode)) {
        const focus = resolveCaret(e.clientX, e.clientY, page);
        if (focus) {
          e.preventDefault();
          const anchor = {node: sel.anchorNode, offset: sel.anchorOffset};
          drag = {
            startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
            moved: true, anchor, lastFocus: null,
          };
          pane.classList.add('text-selecting');
          applySelection(anchor, focus);
        }
      }
      return;
    }

    const span = e.target.closest?.('.textLayer span');
    const onText = Boolean(span && !span.classList.contains('endOfContent') && span.getAttribute('role') !== 'img');
    const nearLine = !onText && (allowWhitespaceStart || isNearLineSegment(page, e.clientX, e.clientY));
    if (!onText && !nearLine) return;

    const anchor = resolveCaret(e.clientX, e.clientY, page);
    if (!anchor) return;
    e.preventDefault();
    if (document.activeElement !== pane) pane.focus({preventScroll: true});
    const sel = window.getSelection();
    if (sel) {
      try { sel.setBaseAndExtent(anchor.node, anchor.offset, anchor.node, anchor.offset); } catch {}
    }
    drag = {
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
      moved: false, anchor, lastFocus: anchor,
    };
  });

  window.addEventListener('mousemove', e => {
    if (!drag) return;
    if ((e.buttons & 1) === 0) { stopDrag(); return; }
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
      drag.moved = true;
      pane.classList.add('text-selecting');
    }
    e.preventDefault();
    const focus = resolveCaret(e.clientX, e.clientY);
    if (focus && drag.anchor) applySelection(drag.anchor, focus);
    updateAutoScroll();
  });

  window.addEventListener('mouseup', () => { if (drag) stopDrag(); });
  window.addEventListener('pointerup', () => { if (drag) stopDrag(); });
  window.addEventListener('pointercancel', () => { if (drag) stopDrag(); });
  window.addEventListener('blur', () => { if (drag) stopDrag(); });
  document.addEventListener('dragstart', e => {
    if (!drag) return;
    e.preventDefault();
  }, true);

  return {clear: stopDrag};
}

export function mountBoxSelection(preview,viewer,actions) {
  let drag=null,selection=null,stroke=null,marks=[],bounds=null;
  function clear(){
    const current=drag;drag=null;
    if(current&&preview.hasPointerCapture(current.id))preview.releasePointerCapture(current.id);
    stroke?.remove();stroke=null;
    for(const mark of marks) mark.remove();
    selection=null;bounds=null;marks=[];preview.classList.remove('box-selecting');
  }
  function draw(e){
    const d=drag,clip=d.page.getBoundingClientRect();
    const x=Math.max(clip.left,Math.min(clip.right,e.clientX));
    const y=Math.max(clip.top,Math.min(clip.bottom,e.clientY));
    const rect={left:Math.min(d.x,x),right:Math.max(d.x,x),top:Math.min(d.y,y),bottom:Math.max(d.y,y)};
    if(!stroke){stroke=element('div','pdf-box-drag');d.page.append(stroke);}
    Object.assign(stroke.style,{left:rect.left-clip.left+'px',top:rect.top-clip.top+'px',width:rect.right-rect.left+'px',height:rect.bottom-rect.top+'px'});
    return rect;
  }
  preview.addEventListener('pointerdown',e=>{
    if(e.button!==0||!actions.enabled()||e.detail>1||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.target.closest('button,a,input'))return;
    clear();
    if(getComputedStyle(e.target).cursor==='text'||e.target.closest('.textLayer span'))return;
    const page=e.target.closest('.page');
    if(!page||!viewer.pdfDocument)return;
    if(isNearLineSegment(page,e.clientX,e.clientY))return;
    e.preventDefault();window.getSelection()?.removeAllRanges();
    drag={id:e.pointerId,page,x:e.clientX,y:e.clientY,moved:false};
    preview.setPointerCapture(e.pointerId);
  });
  preview.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;
    drag.moved=true;e.preventDefault();preview.classList.add('box-selecting');draw(e);
  });
  preview.addEventListener('pointerup',e=>{
    if(drag?.id!==e.pointerId)return;
    const {page,moved}=drag;
    const rect=moved?draw(e):null;
    clear();
    const layer=rect&&page.querySelector('.textLayer');
    if(!layer)return;
    const omit=runningNumbers(layer);
    const hit=[];
    for(const chunk of collectText(layer,node=>{
      if(omit.has(node.parentElement))return null;
      const r=document.createRange();r.selectNodeContents(node);
      const box=r.getBoundingClientRect();
      if(box.left>=rect.right||box.right<=rect.left||box.top>=rect.bottom||box.bottom<=rect.top)return null;
      if(box.left>=rect.left&&box.right<=rect.right)return r;
      let start=-1,end=-1;
      // Include intersecting glyphs at a box edge, without treating partial
      // overlap with a span as selection of an entire rendered sentence.
      for(let i=0;i<node.length;i++){
        r.setStart(node,i);r.setEnd(node,i+1);
        const glyph=r.getBoundingClientRect(),x=(glyph.left+glyph.right)/2;
        if(x>=rect.left&&x<=rect.right){if(start<0)start=i;end=i+1;}
      }
      if(start<0)return null;
      r.setStart(node,start);r.setEnd(node,end);return r;
    }))hit.push(chunk);
    const captured=compose(viewer,hit);
    if(!captured){actions.message(tr('框内没有可选择的文字，请扩大选框。', 'No selectable text here. Try a larger selection.'));return;}
    selection={...captured,kind:'box'};bounds=rect;
    for(const box of selection.rectangles) {
      const at=rectLocation(viewer,box);
      if(!at)continue;
      const mark=element('div','pdf-box-highlight');
      Object.assign(mark.style,{left:at.x+'px',top:at.y+'px',width:at.width+'px',height:at.height+'px'});
      at.view.div.append(mark);marks.push(mark);
    }
    actions.message(tr('已框选 PDF 内容，右键添加批注 · Esc 取消', 'PDF selection ready. Right-click to annotate or press Esc to cancel.'));
    actions.onSelect();
  });
  preview.addEventListener('pointercancel',clear);
  preview.addEventListener('lostpointercapture',()=>{if(drag)clear();});
  document.addEventListener('copy',e=>{
    if(!selection||!actions.enabled()||window.getSelection()?.toString().trim())return;
    const focused=document.activeElement;
    if(focused?.matches('input,textarea,[contenteditable]'))return;
    e.clipboardData?.setData('text/plain',selection.text);e.preventDefault();
  });
  return {clear,get selection(){return selection;},bounds:()=>bounds};
}
