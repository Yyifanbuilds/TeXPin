import {bindUI, uiElement} from './i18n.mjs';
const el = (tag, className, text) => uiElement(tag, {className, textContent: text ?? ''});
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function centerPdfHorizontally(pane, viewer, pageNumber = 0) {
  if (!pane || !viewer?.pagesCount) return;
  const page = clamp(Number(pageNumber) || viewer.currentPageNumber || 1, 1, viewer.pagesCount);
  const view = viewer.getPageView(page - 1);
  const div = view?.div;
  if (!div?.clientWidth || !pane.clientWidth) return;
  const maxLeft = Math.max(0, pane.scrollWidth - pane.clientWidth);
  if (!maxLeft) {
    if (pane.scrollLeft) pane.scrollLeft = 0;
    return;
  }
  const targetLeft = clamp(Math.round(div.offsetLeft + (div.clientWidth - pane.clientWidth) / 2), 0, maxLeft);
  if (Math.abs(pane.scrollLeft - targetLeft) >= 0.5) pane.scrollLeft = targetLeft;
}

export function keepPdfCentered(pane, viewer) {
  if (!pane || !viewer || viewer._texpinCentered) return;
  viewer._texpinCentered = true;
  const origScrollPageIntoView = viewer.scrollPageIntoView.bind(viewer);
  viewer.scrollPageIntoView = opts => {
    origScrollPageIntoView(opts);
    centerPdfHorizontally(pane, viewer, opts?.pageNumber);
  };
}
const numberOf = title => /^(\d+(?:\.\d+)*|[IVXLCDM]+\.|[A-Z]\.\d+(?:\.\d+)*|[A-Z]\.)[\s\u00a0]+(.+)$/u.exec(title);
const svg = (tag, attrs) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

export function mountZoomDial(button, dial, zoom, change, commit = null) {
  const MIN_ZOOM = 50, MAX_ZOOM = 200;
  const face = dial.querySelector('.pdf-zoom-face'), ticks = dial.querySelector('.pdf-zoom-rotor');
  const indicator = dial.querySelector('.pdf-zoom-indicator');
  const radial = face.querySelector('svg');
  const cx = 234, cy = 10, plateR = 222, arcR = 190, innerR = 170, labelR = 144;
  const minAngle = 0.09 * (Math.PI / 2), maxAngle = 0.88 * (Math.PI / 2);
  const polar = (angle, r) => [cx - Math.cos(angle) * r, cy + Math.sin(angle) * r];

  radial.setAttribute('viewBox', '0 0 244 244');
  radial.replaceChildren();
  // Clean quarter-disc frosted plate with softly filleted corners
  const plateD = `M ${cx - plateR + 10} ${cy} L ${cx - 12} ${cy} Q ${cx} ${cy} ${cx} ${cy + 12} L ${cx} ${cy + plateR - 10} Q ${cx} ${cy + plateR} ${cx - 10} ${cy + plateR} A ${plateR} ${plateR} 0 0 1 ${cx - plateR} ${cy + 10} Q ${cx - plateR} ${cy} ${cx - plateR + 10} ${cy} Z`;
  const [a0x, a0y] = polar(minAngle, arcR), [a1x, a1y] = polar(maxAngle, arcR);
  const [i0x, i0y] = polar(minAngle, innerR), [i1x, i1y] = polar(maxAngle, innerR);
  radial.append(
    svg('path', {d: plateD, class: 'zoom-plate'}),
    svg('path', {d: `M ${a0x.toFixed(1)} ${a0y.toFixed(1)} A ${arcR} ${arcR} 0 0 0 ${a1x.toFixed(1)} ${a1y.toFixed(1)}`, class: 'zoom-main-arc'}),
    svg('path', {d: `M ${i0x.toFixed(1)} ${i0y.toFixed(1)} A ${innerR} ${innerR} 0 0 0 ${i1x.toFixed(1)} ${i1y.toFixed(1)}`, class: 'zoom-inner-arc'})
  );

  for (let i = 0; i <= 32; i++) {
    const theta = minAngle + (i / 32) * (maxAngle - minAngle);
    const major = i % 4 === 0;
    const [x, y] = polar(theta, major ? arcR - 9 : arcR - 4.5);
    const [u, v] = polar(theta, arcR + 1.5);
    radial.append(svg('line', {
      x1: x.toFixed(1), y1: y.toFixed(1), x2: u.toFixed(1), y2: v.toFixed(1),
      class: major ? 'zoom-tick major' : 'zoom-tick',
    }));
  }

  const readout = el('div', 'zoom-dial-value');
  const value = el('strong', '');
  const caption = el('span', 'zoom-dial-caption', ['滚轮或拖动', 'Scroll or drag']);
  readout.append(value, caption);
  face.append(readout);

  const ratio = v => clamp(Math.log(clamp(v, MIN_ZOOM, MAX_ZOOM) / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM), 0, 1);
  const fromRatio = r => MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, clamp(r, 0, 1));
  const angleFor = v => minAngle + ratio(v) * (maxAngle - minAngle);
  const position = (v, r) => polar(angleFor(v), r);

  const presets = [50, 75, 100, 125, 150, 200];
  const labels = presets.map(percent => {
    const tick = el('span', '', percent + '%'), [x, y] = position(percent, labelR);
    tick.style.left = x.toFixed(1) + 'px';
    tick.style.top = y.toFixed(1) + 'px';
    ticks.append(tick);
    return {percent, tick};
  });

  const update = () => {
    const raw = clamp(zoom(), MIN_ZOOM, MAX_ZOOM);
    const z = Math.round(raw), [x, y] = position(raw, arcR);
    button.textContent = z + '%';
    dial.setAttribute('aria-valuenow', String(z));
    dial.setAttribute('aria-valuetext', z + '%');
    value.textContent = z + '%';
    indicator.style.left = x.toFixed(2) + 'px';
    indicator.style.top = y.toFixed(2) + 'px';
    labels.forEach(({percent, tick}) => tick.toggleAttribute('data-active', Math.abs(percent - z) < 3));
  };

  let timer, drag = null, animTarget = null, animFrame = 0, animLast = 0, commitTimer = null;
  const stopAnim = () => {
    if (animFrame) { cancelAnimationFrame(animFrame); animFrame = 0; }
    animTarget = null;
    animLast = 0;
  };
  const scheduleCommit = (delay = 90) => {
    clearTimeout(commitTimer);
    if (!commit) return;
    commitTimer = setTimeout(() => { commitTimer = null; commit(); }, delay);
  };
  const animateTo = next => {
    clearTimeout(commitTimer);
    animTarget = clamp(next, MIN_ZOOM, MAX_ZOOM);
    if (animFrame) return;
    animLast = 0;
    const step = now => {
      animFrame = 0;
      if (animTarget === null || drag) return;
      const dt = Math.min(120, Math.max(4, animLast ? now - animLast : 16));
      animLast = now;
      const current = zoom();
      const diff = animTarget - current;
      if (Math.abs(diff) < 0.35) {
        const finalVal = clamp(Math.round(animTarget), MIN_ZOOM, MAX_ZOOM);
        animTarget = null;
        animLast = 0;
        change(finalVal, true);
        update();
        scheduleCommit(55);
        return;
      }
      const alpha = 1 - Math.exp(-dt / 28);
      change(current + diff * alpha, true);
      update();
      animFrame = requestAnimationFrame(step);
    };
    animFrame = requestAnimationFrame(step);
  };

  const close = () => {
    clearTimeout(timer);
    if (drag) return;
    if (dial.matches(':popover-open')) dial.hidePopover();
    button.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    clearTimeout(timer);
    if (button.disabled) return;
    if (!dial.matches(':popover-open')) dial.showPopover();
    button.setAttribute('aria-expanded', 'true');
    const b = button.getBoundingClientRect();
    dial.style.left = clamp(b.right - 234, 8, Math.max(8, innerWidth - 248)) + 'px';
    dial.style.top = (b.bottom + 6) + 'px';
    update();
  };
  const delayedClose = () => { clearTimeout(timer); timer = setTimeout(close, 260); };

  for (const target of [button, dial]) {
    target.addEventListener('pointerenter', open);
    target.addEventListener('pointerleave', delayedClose);
    target.addEventListener('wheel', e => {
      if (!e.deltaY) return;
      e.preventDefault();
      open();
      const modeScale = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 120 : 1;
      const dy = clamp(e.deltaY * modeScale, -180, 180);
      const base = animTarget ?? zoom();
      const next = clamp(base * Math.exp(-dy * 0.00075), MIN_ZOOM, MAX_ZOOM);
      animateTo(next);
    }, {passive: false});
    target.addEventListener('keydown', e => {
      if (e.key === 'Escape') { close(); button.focus({preventScroll: true}); return; }
      const base = animTarget ?? zoom();
      const desired = {
        ArrowLeft: base - 5, ArrowDown: base - 5, ArrowUp: base + 5, ArrowRight: base + 5,
        PageUp: base + 25, PageDown: base - 25, Home: MIN_ZOOM, End: MAX_ZOOM, Enter: 100,
      }[e.key];
      if (desired === undefined) return;
      e.preventDefault();
      open();
      animateTo(desired);
    });
  }

  button.onclick = () => {
    const next = Math.round(animTarget ?? zoom()) === 100 ? 120 : 100;
    animateTo(next);
  };
  dial.onpointerdown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopAnim();
    clearTimeout(commitTimer);
    const area = face.getBoundingClientRect();
    drag = {
      id: e.pointerId,
      angle: Math.atan2(e.clientY - area.top - cy, area.left + cx - e.clientX),
      initial: ratio(zoom()),
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      pending: null,
      frame: 0,
      area,
    };
    dial.setPointerCapture(e.pointerId);
    dial.classList.add('is-dragging');
  };
  dial.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) >= 2.5) drag.moved = true;
    const angle = Math.atan2(e.clientY - drag.area.top - cy, drag.area.left + cx - e.clientX);
    const next = clamp(drag.initial + (angle - drag.angle) / (maxAngle - minAngle), 0, 1);
    drag.pending = fromRatio(next);
    if (!drag.frame) {
      drag.frame = requestAnimationFrame(() => {
        if (!drag) return;
        drag.frame = 0;
        if (drag.pending !== null) {
          change(drag.pending, true);
          update();
        }
      });
    }
  };
  dial.onpointerup = dial.onpointercancel = dial.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return;
    const finished = drag;
    if (finished.frame) cancelAnimationFrame(finished.frame);
    drag = null;
    dial.classList.remove('is-dragging');
    if (!finished.moved && e.type === 'pointerup') {
      const clickR = Math.hypot(finished.area.left + cx - e.clientX, e.clientY - finished.area.top - cy);
      if (clickR >= innerR - 45 && clickR <= plateR + 6) {
        const clickAngle = Math.atan2(e.clientY - finished.area.top - cy, finished.area.left + cx - e.clientX);
        const r = clamp((clickAngle - minAngle) / (maxAngle - minAngle), 0, 1);
        const nearest = presets.find(p => Math.abs(ratio(p) - r) < 0.055);
        animateTo(nearest ?? Math.round(fromRatio(r)));
      }
    } else if (finished.pending !== null) {
      change(Math.round(finished.pending), true);
      update();
      commit?.();
    }
    delayedClose();
  };
  document.addEventListener('pointerdown', e => { if (!dial.contains(e.target) && !button.contains(e.target)) close(); });
  window.addEventListener('resize', () => { if (dial.matches(':popover-open')) open(); });
  update();
  return {update, close, cancel: () => { stopAnim(); clearTimeout(commitTimer); }};
}

export async function readOutline(pdf, fallback = []) {
  const raw = await pdf.getOutline().catch(() => null);
  const groups = [];
  async function visit(items, depth = 0, parent = -1) {
    for (const item of items) {
      const title = String(item.title ?? '').trim();
      let dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest).catch(() => null) : item.dest;
      let page = null;
      if (Array.isArray(dest)) {
        const ref = dest[0];
        if (Number.isInteger(ref)) page = ref + 1;
        else if (ref && typeof ref === 'object') page = 1 + await pdf.getPageIndex(ref).catch(() => -1);
      }
      if (!(page > 0 && page <= pdf.numPages)) dest = null;
      const i = groups.length;
      const label = numberOf(title);
      if (title && dest) {
        groups.push({title: label?.[2] ?? title, number: label?.[1] ?? '', page, dest, depth: Math.min(depth, 2), parent});
      }
      await visit(item.items ?? [], title && dest ? depth + 1 : depth, title && dest ? i : parent);
    }
  }
  if (raw?.length) await visit(raw);
  if (!groups.length) {
    for (const entry of fallback) {
      if (entry && typeof entry.title === 'string' && Number.isInteger(entry.page) && entry.page > 0 && entry.page <= pdf.numPages) {
        const depth = clamp(Number(entry.depth) || 0, 0, 2);
        let parent = groups.length - 1;
        while (parent >= 0 && groups[parent].depth >= depth) parent--;
        groups.push({...entry, depth, parent, dest: null});
      }
    }
  } else {
    const titleKey = value => value.replace(/\s+/gu, '').trim();
    for (const item of groups) {
      const matches = fallback.filter(record => titleKey(record.title) === titleKey(item.title) && record.number);
      if (matches.length === 1) {
        item.number ||= matches[0].number;
        item.depth = Math.max(item.depth, matches[0].depth ?? 0);
      }
    }
    const parents = [];
    for (const [i, item] of groups.entries()) {
      while (parents.length && groups[parents.at(-1)].depth >= item.depth) parents.pop();
      item.parent = parents.at(-1) ?? -1;
      parents.push(i);
    }
  }
  return groups;
}

export function mountOutline(container, preview, viewer, events, initial = 'wheel', onStyleChange = null, onJump = null, scrollerOpts = null) {
  container.classList.add('pdf-outline');
  const extraScroller = scrollerOpts?.extraScroller || null;
  const activeScroller = () => scrollerOpts?.getScroller?.() || preview;
  const drawerId = (container.id || 'pdf-outline') + '-drawer';
  const handle = el('button', 'pdf-dial-handle');
  handle.type = 'button';
  handle.setAttribute('aria-expanded', 'false');
  handle.setAttribute('aria-controls', drawerId);
  const top = el('strong', ''), bottom = el('small', '');
  const mark = el('span', 'outline-grip');
  handle.append(mark, top, bottom);

  const rotor = el('div', 'pdf-dial-rotor');
  rotor.id = drawerId;

  const wheel = el('div', 'outline-wheel-layer');
  wheel.setAttribute('aria-hidden', 'true');
  const orbit = svg('svg', {viewBox: '0 0 504 414', preserveAspectRatio: 'none'});
  orbit.append(
    svg('path', {d: 'M 494 22 A 390 390 0 0 0 494 392', class: 'outline-wheel-arc'}),
    svg('path', {d: 'M 232 36 A 280 280 0 0 1 232 378', class: 'outline-wheel-inner'})
  );
  wheel.append(orbit);

  const heading = el('div', 'outline-heading');
  const modeSwitch = el('div', 'outline-mode-switch');
  modeSwitch.setAttribute('role', 'group');
  bindUI(modeSwitch, ['切换目录样式', 'Switch outline style'], 'aria-label');
  const wheelBtn = el('button', 'outline-mode-btn', ['轮盘', 'Wheel']);
  const timelineBtn = el('button', 'outline-mode-btn', ['时间线', 'Timeline']);
  wheelBtn.type = 'button';
  timelineBtn.type = 'button';
  modeSwitch.append(wheelBtn, timelineBtn);
  heading.append(el('span', 'outline-title', ['章节目录', 'Outline']), modeSwitch);

  const list = el('div', 'outline-chapters'), sub = el('div', 'pdf-subdial');
  rotor.append(wheel, heading, list, sub);
  container.append(rotor, handle);

  let style = initial === 'wheel' ? 'wheel' : 'timeline', groups = [], generation = 0, cells = [], listFocus = 0, lastOpen = false;
  let active = -1, center = 0, subCenter = 0, closeTimer = null, hoverTimer = null, handleDrag = null, dialDrag = null, suppressClick = false;
  let jumpStamp = null, frame = 0;
  let prevSize = -1, prevDialY = -1, prevDrawerTop = -1, prevDisplayPage = -1, prevTotal = -1, prevTitlePage = -1, prevTitleTotal = -1, prevInExtra = null, prevClassActive = -2, prevStyle = '';
  const prefersReduce = matchMedia('(prefers-reduced-motion: reduce)');

  function syncModeButtons() {
    wheelBtn.setAttribute('aria-pressed', String(style === 'wheel'));
    timelineBtn.setAttribute('aria-pressed', String(style === 'timeline'));
  }
  function switchStyle(next, notify = true) {
    const normalized = next === 'wheel' ? 'wheel' : 'timeline';
    if (style === normalized) return;
    style = normalized;
    render();
    if (lastOpen) positionDrawer();
    if (notify) onStyleChange?.(style);
  }
  wheelBtn.onclick = () => switchStyle('wheel', true);
  timelineBtn.onclick = () => switchStyle('timeline', true);

  function setOpen(open) {
    clearTimeout(closeTimer);
    lastOpen = open && !container.hidden && groups.length > 0;
    container.classList.toggle('is-open', lastOpen);
    handle.setAttribute('aria-expanded', String(lastOpen));
    rotor.inert = !lastOpen;
    if (lastOpen && style === 'timeline' && cells[active] && !dialDrag) {
      const row = cells[active], offset = row.offsetTop - list.offsetTop;
      if (offset < list.scrollTop || offset + row.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = Math.max(0, offset - list.clientHeight / 2);
      }
    }
    if (lastOpen) {
      if (style === 'wheel') layoutWheel();
      else if (prevClassActive !== active || prevStyle !== style) updateClasses();
      positionDrawer();
    }
  }

  const delayClose = () => {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!container.matches(':focus-within') && !handleDrag && !dialDrag) setOpen(false);
    }, 320);
  };
  handle.onpointerenter = () => { clearTimeout(closeTimer); hoverTimer = setTimeout(() => setOpen(true), 130); };
  handle.onpointerleave = () => { clearTimeout(hoverTimer); delayClose(); };
  rotor.onpointerenter = () => clearTimeout(closeTimer);
  rotor.onpointerleave = delayClose;
  handle.onclick = () => { if (suppressClick) { suppressClick = false; return; } setOpen(true); };

  function metrics() {
    const sc = activeScroller();
    const h = sc.clientHeight, range = Math.max(0, sc.scrollHeight - h);
    const size = range ? Math.max(46, Math.min(76, h * h / Math.max(1, sc.scrollHeight))) : 56;
    return {sc, h, range, size, track: Math.max(1, h - size)};
  }
  function positionDrawer() {
    const {sc, h, range, size, track} = metrics(), height = rotor.offsetHeight;
    if (!height) return;
    const y = range ? sc.scrollTop / range * track + size / 2 : h / 2;
    const topPx = Math.round(clamp(y - height * 0.42, 12, Math.max(12, h - height - 12)));
    if (topPx !== prevDrawerTop) {
      prevDrawerTop = topPx;
      rotor.style.top = topPx + 'px';
    }
  }

  handle.onpointerdown = e => {
    if (e.button !== 0) return;
    const sc = activeScroller();
    handleDrag = {id: e.pointerId, y: e.clientY, top: sc.scrollTop, moved: false};
    suppressClick = false;
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = e => {
    if (handleDrag?.id !== e.pointerId) return;
    const dy = e.clientY - handleDrag.y;
    if (!handleDrag.moved && Math.abs(dy) < 5) return;
    handleDrag.moved = true;
    setOpen(false);
    const {sc, range, track} = metrics();
    sc.scrollTop = handleDrag.top + dy * range / track;
  };
  handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = e => {
    if (handleDrag?.id !== e.pointerId) return;
    suppressClick = handleDrag.moved;
    handleDrag = null;
    if (suppressClick) setTimeout(() => { suppressClick = false; }, 0);
  };
  handle.addEventListener('wheel', e => {
    const sc = activeScroller();
    if (e.ctrlKey && sc === preview) {
      e.preventDefault();
      preview.dispatchEvent(new WheelEvent('wheel', {ctrlKey: true, deltaY: e.deltaY, cancelable: true}));
      return;
    }
    e.preventDefault();
    sc.scrollTop += e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? sc.clientHeight : 1);
  }, {passive: false});
  document.addEventListener('pointerdown', e => { if (!container.contains(e.target)) setOpen(false); });

  function majorAt(index) {
    while (index >= 0 && groups[index]?.depth) index = groups[index]?.parent ?? -1;
    return index;
  }
  const majors = () => groups.map((group, i) => group.depth ? -1 : i).filter(i => i >= 0);
  function currentFamily() {
    const main = majors(), candidate = main[clamp(Math.round(center), 0, Math.max(0, main.length - 1))];
    return groups.map((group, i) => group.depth && majorAt(i) === candidate ? i : -1).filter(i => i >= 0);
  }

  function displayNumber(group) {
    if (!group.number) return '';
    if (!group.depth) return group.number;
    const parts = group.number.split('.').filter(Boolean);
    return parts.length > 1 ? parts.at(-1) : group.number;
  }

  function makeCell(group, index, subsection = false) {
    const cell = el('button', 'pdf-dial-tick' + (group.depth ? '' : ' is-major'));
    cell.type = 'button';
    cell.dataset.index = String(index);
    cell.dataset.depth = String(group.depth);
    const headingText = (group.number ? group.number + ' ' : '') + group.title;
    const labels = [headingText + ' (第 ' + group.page + ' 页)', headingText + ' (p. ' + group.page + ')'];
    bindUI(cell, labels, 'title');
    bindUI(cell, ['跳转到章节 ' + labels[0], 'Go to section ' + labels[1]], 'aria-label');
    const title = el('span', 'pdf-dial-title', group.title);
    const shortNum = displayNumber(group);
    if (style === 'timeline') {
      if (shortNum) cell.append(el('span', 'pdf-timeline-num', shortNum));
      cell.append(title, el('span', 'pdf-timeline-page', String(group.page)));
      const marker = el('span', 'pdf-timeline-marker');
      marker.append(el('span', 'pdf-timeline-dot'));
      cell.append(marker);
    } else {
      if (shortNum) cell.append(el('span', 'pdf-dial-number', shortNum));
      cell.append(title);
      if (!subsection) cell.append(el('span', 'pdf-dial-page', String(group.page)));
    }
    if (subsection) cell.classList.add('outline-subsection');
    cell.onclick = () => { if (!suppressClick) jump(index); };
    return cell;
  }

  function render() {
    prevClassActive = -2;
    prevStyle = '';
    prevDrawerTop = -1;
    container.dataset.outlineStyle = style;
    syncModeButtons();
    sub.replaceChildren();
    list.replaceChildren();
    cells.length = 0;
    if (style === 'timeline') {
      rotor.classList.remove('no-subdial');
      groups.forEach((g, i) => { const cell = makeCell(g, i); cells[i] = cell; list.append(cell); });
    } else {
      for (const index of majors()) {
        const cell = makeCell(groups[index], index);
        cells[index] = cell;
        list.append(cell);
      }
      layoutWheel();
    }
    updateState();
  }

  function layoutWheel() {
    if (style !== 'wheel' || !groups.length) return;
    const main = majors(), i = clamp(Math.round(center), 0, Math.max(0, main.length - 1));
    const focused = main[i];
    const maxDelta = 3.5;
    const edgeCos = Math.cos(maxDelta * 0.27);

    const layoutArc = (indices, cellMap, pivot, yRadius, xSwing, direction) => {
      for (const [at, index] of indices.entries()) {
        const cell = cellMap[index];
        if (!cell) continue;
        const delta = at - pivot;
        const clamped = clamp(delta, -maxDelta, maxDelta);
        const angle = clamped * 0.27;
        // Curve strictly inward from the panel edge so items never clip off-canvas
        const bow = Math.max(0, Math.cos(angle) - edgeCos);
        const x = direction * bow * xSwing;
        const y = Math.sin(angle) * yRadius;
        const visible = Math.abs(delta) < maxDelta;
        cell.style.setProperty('--wheel-x', x.toFixed(1) + 'px');
        cell.style.setProperty('--wheel-y', y.toFixed(1) + 'px');
        cell.style.setProperty('--wheel-fade', String(Math.max(0.24, 1 - Math.abs(delta) * 0.21)));
        cell.style.setProperty('--wheel-scale', String(Math.max(0.92, 1 - Math.abs(delta) * 0.022)));
        cell.hidden = !visible;
        cell.classList.toggle('is-wheel-center', Math.round(pivot) === at);
      }
    };

    const children = currentFamily();
    rotor.classList.toggle('no-subdial', !children.length);
    layoutArc(main, cells, center, 210, children.length ? 20 : 34, -1);

    if (Number(sub.dataset.parent) !== focused || sub.children.length !== children.length) {
      sub.dataset.parent = String(focused);
      sub.replaceChildren();
      for (const index of children) sub.append(makeCell(groups[index], index, true));
    }
    sub.hidden = !children.length;
    const mapping = {};
    for (const child of sub.children) mapping[child.dataset.index] = child;
    subCenter = clamp(subCenter, 0, Math.max(0, children.length - 1));
    layoutArc(children, mapping, subCenter, 168, 16, 1);
    updateClasses();
  }

  function jump(index) {
    const item = groups[index];
    if (!item) return;
    if (!onJump?.(item)) {
      viewer.scrollPageIntoView({pageNumber: item.page, destArray: item.dest || undefined});
      centerPdfHorizontally(preview, viewer, item.page);
    }
    jumpStamp = {i: index, y: activeScroller().scrollTop};
    active = index;
    listFocus = index;
    const pivot = majors().indexOf(majorAt(index));
    if (pivot >= 0) center = pivot;
    const subPivot = currentFamily().indexOf(index);
    if (subPivot >= 0) subCenter = subPivot;
    layoutWheel();
    updateState();
  }

  function updateClasses() {
    prevClassActive = active;
    prevStyle = style;
    if (style === 'wheel') {
      for (const button of [...list.children, ...sub.children]) {
        const index = Number(button.dataset.index);
        button.classList.toggle('is-current', index === active || index === majorAt(active));
        button.classList.toggle('is-completed', index < active);
      }
    } else {
      cells.forEach((cell, i) => {
        cell.classList.toggle('is-current', i === active);
        cell.classList.toggle('is-completed', i < active);
        if (i === active) cell.setAttribute('aria-current', 'location');
        else cell.removeAttribute('aria-current');
      });
    }
  }

  function updateState() {
    if (container.hidden) return;
    // Phase 1: batch all layout & state reads before any DOM writes to avoid forced reflows
    const {sc, h, range, size, track} = metrics();
    const scrollTop = sc.scrollTop;
    const total = viewer.pagesCount || 0;
    const inExtra = Boolean(extraScroller && sc === extraScroller);
    const dialY = Math.round(range ? scrollTop / range * track : (h - size) / 2);
    const sizePx = Math.round(size);
    const drawerHeight = lastOpen ? rotor.offsetHeight : 0;

    let displayPage = viewer.currentPageNumber || 1;
    let nextActive = active;
    const shouldResolveActive = !jumpStamp || Math.abs(scrollTop - jumpStamp.y) > 3;
    if (shouldResolveActive) {
      nextActive = -1;
      if (inExtra && scrollerOpts?.activeGroupIndex) {
        nextActive = scrollerOpts.activeGroupIndex(groups);
        if (nextActive >= 0 && groups[nextActive]?.page) displayPage = groups[nextActive].page;
        else if (total && range > 0) displayPage = clamp(Math.round(scrollTop / range * (total - 1)) + 1, 1, total);
      } else {
        const previewTop = sc === preview ? scrollTop : preview.scrollTop;
        let pageInfo = null;
        for (const [i, g] of groups.entries()) {
          if (g.page < displayPage) { nextActive = i; continue; }
          if (g.page > displayPage) continue;
          if (!pageInfo) {
            const view = viewer.getPageView(displayPage - 1);
            const div = view?.div;
            const height = view?.viewport?.height || 1;
            pageInfo = {view, y: div?.offsetTop ?? 0, scaleY: div ? div.clientHeight / height : 0};
          }
          const point = g.dest && Number.isFinite(g.dest[3]) && pageInfo.view?.viewport?.convertToViewportPoint(g.dest[2] || 0, g.dest[3]);
          const shift = point ? point[1] * pageInfo.scaleY : 0;
          if (pageInfo.y + shift <= previewTop + 12) nextActive = i;
        }
        if (nextActive < 0 && groups[0]?.page === displayPage) nextActive = 0;
      }
    } else if (inExtra && active >= 0 && groups[active]?.page) {
      displayPage = groups[active].page;
    }

    // Phase 2: apply only changed DOM writes
    if (shouldResolveActive) jumpStamp = null;
    if (sizePx !== prevSize) {
      prevSize = sizePx;
      handle.style.height = sizePx + 'px';
    }
    if (dialY !== prevDialY) {
      prevDialY = dialY;
      container.style.setProperty('--dial-top', dialY + 'px');
    }
    if (lastOpen && drawerHeight) {
      const y = range ? scrollTop / range * track + size / 2 : h / 2;
      const drawerTop = Math.round(clamp(y - drawerHeight * 0.42, 12, Math.max(12, h - drawerHeight - 12)));
      if (drawerTop !== prevDrawerTop) {
        prevDrawerTop = drawerTop;
        rotor.style.top = drawerTop + 'px';
      }
    }
    const activeChanged = shouldResolveActive && nextActive !== active;
    if (activeChanged) {
      active = nextActive;
      if (style === 'wheel') {
        center = Math.max(0, majors().indexOf(majorAt(active)));
        if (lastOpen) layoutWheel();
      }
    }
    if (displayPage !== prevDisplayPage) {
      prevDisplayPage = displayPage;
      top.textContent = String(displayPage);
    }
    if (total !== prevTotal) {
      prevTotal = total;
      bottom.textContent = '/' + (total || '—');
    }
    if (displayPage !== prevTitlePage || total !== prevTitleTotal || inExtra !== prevInExtra) {
      prevTitlePage = displayPage;
      prevTitleTotal = total;
      prevInExtra = inExtra;
      const nextTitle = (inExtra ? '富文本 · 对应第 ' : 'PDF 第 ') + displayPage + ' 页，共 ' + total + ' 页 · 拖动翻页，悬停或点击打开章节目录';
      const labels = [nextTitle, (inExtra ? 'Rich Text · PDF page ' : 'PDF page ') + displayPage + ' of ' + total + ' · Drag to turn pages, hover or click for the outline'];
      bindUI(handle, labels, 'title');
      bindUI(handle, labels, 'aria-label');
    }
    if (lastOpen && (activeChanged || prevClassActive !== active || prevStyle !== style)) {
      updateClasses();
    }
  }

  function track() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; updateState(); });
  }

  rotor.addEventListener('wheel', e => {
    if (style !== 'wheel' || !e.deltaY) return;
    e.preventDefault();
    if (sub.contains(e.target)) subCenter = clamp(subCenter + Math.sign(e.deltaY), 0, Math.max(0, currentFamily().length - 1));
    else { center = clamp(center + Math.sign(e.deltaY), 0, Math.max(0, majors().length - 1)); subCenter = 0; }
    layoutWheel();
  }, {passive: false});

  rotor.onpointerdown = e => {
    if (style !== 'wheel' || e.button !== 0 || e.target.closest('.outline-heading')) return;
    dialDrag = {id: e.pointerId, y: e.clientY, sub: sub.contains(e.target), moved: false};
    dialDrag.start = dialDrag.sub ? subCenter : center;
  };
  rotor.onpointermove = e => {
    if (dialDrag?.id !== e.pointerId || !e.buttons) return;
    const d = dialDrag, delta = e.clientY - d.y;
    if (!d.moved && Math.abs(delta) < 5) return;
    if (!d.moved) rotor.setPointerCapture(e.pointerId);
    d.moved = true;
    e.preventDefault();
    if (d.sub) subCenter = clamp(d.start - delta / 46, 0, Math.max(0, currentFamily().length - 1));
    else { center = clamp(d.start - delta / 46, 0, Math.max(0, majors().length - 1)); subCenter = 0; }
    rotor.classList.add('is-dragging');
    layoutWheel();
  };
  rotor.onpointerup = rotor.onpointercancel = rotor.onlostpointercapture = e => {
    if (dialDrag?.id !== e.pointerId) return;
    suppressClick = dialDrag.moved;
    dialDrag = null;
    center = Math.round(center);
    subCenter = Math.round(subCenter);
    rotor.classList.remove('is-dragging');
    layoutWheel();
    if (suppressClick) setTimeout(() => { suppressClick = false; }, 0);
  };

  container.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); handle.focus({preventScroll: true}); return; }
    if (e.target === handle && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const {sc, range, h} = metrics(), steps = {ArrowUp: -64, ArrowDown: 64, PageUp: -h, PageDown: h};
      sc.scrollTop = clamp(e.key === 'Home' ? 0 : e.key === 'End' ? range : sc.scrollTop + steps[e.key], 0, range);
      return;
    }
    if (!lastOpen || !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const n = groups.length, step = {ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5};
    listFocus = clamp(e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : Number(e.target.dataset.index ?? listFocus) + step[e.key], 0, n - 1);
    if (style === 'wheel') {
      center = Math.max(0, majors().indexOf(majorAt(listFocus)));
      subCenter = 0;
      layoutWheel();
    }
    const candidate = [...list.children, ...sub.children].find(c => Number(c.dataset.index) === listFocus);
    candidate?.focus({preventScroll: true});
    if (style === 'timeline') candidate?.scrollIntoView({block: 'nearest', behavior: prefersReduce.matches ? 'instant' : 'smooth'});
  };

  preview.addEventListener('scroll', track, {passive: true});
  if (extraScroller) {
    extraScroller.addEventListener('scroll', track, {passive: true});
    new ResizeObserver(track).observe(extraScroller);
  }
  new ResizeObserver(track).observe(preview);
  for (const type of ['pagechanging', 'pagesinit', 'pagerendered', 'scalechanging', 'updateviewarea']) events.on(type, track);

  return {
    async load(doc, fallback = []) {
      const turn = ++generation;
      jumpStamp = null;
      if (!doc) {
        groups = [];
        setOpen(false);
        container.hidden = true;
        preview.classList.remove('outline-scrollbar');
        extraScroller?.classList.remove('outline-scrollbar');
        return;
      }
      container.hidden = false;
      preview.classList.add('outline-scrollbar');
      extraScroller?.classList.add('outline-scrollbar');
      updateState();
      const entries = await readOutline(doc, fallback);
      if (turn !== generation) return;
      groups = entries;
      active = -1;
      center = 0;
      subCenter = 0;
      sub.removeAttribute('data-parent');
      render();
      track();
    },
    setStyle(next) {
      style = next === 'wheel' ? 'wheel' : 'timeline';
      render();
    },
    getGroups: () => groups,
    refresh: track,
    close: () => setOpen(false),
  };
}

// Coordinate single right-click (selection menu / popover) vs right-button double-click
// across preview and editor panes without letting the browser native menu swallow click #2.
export function createRightDoubleClickRouter({windowMs = 420, singleDelayMs = 240, maxDist = 18} = {}) {
  let pending = null;
  let lastRightUpAt = 0;
  let lastRightDownAt = 0;

  const clearPending = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending = null;
  };

  const isMouseRightContext = e => {
    if (e.button === 2) return true;
    const now = performance.now();
    return now - lastRightUpAt < 140 || now - lastRightDownAt < 240;
  };

  const toOriginEvent = (e, entry) => (
    entry.pane?.contains?.(e.target)
      ? e
      : {target: entry.originTarget, clientX: e.clientX, clientY: e.clientY, preventDefault: () => e.preventDefault()}
  );

  document.addEventListener('pointerdown', e => {
    if (e.button === 2) {
      lastRightDownAt = performance.now();
    } else if (pending && !pending.opened) {
      clearPending();
    }
  }, true);

  document.addEventListener('pointerup', e => {
    if (e.button === 2) lastRightUpAt = performance.now();
  }, true);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') clearPending();
  }, true);

  // If a pending single-click popover just opened and the 2nd right-click lands on it
  // within the double-click window, dismiss it and trigger the double-right-click action.
  document.addEventListener('contextmenu', e => {
    if (e.defaultPrevented || e.shiftKey || !pending || !pending.opened) return;
    if (!isMouseRightContext(e)) return;
    const hit = pending;
    if (!hit.pane?.contains?.(e.target) && !e.target?.closest?.('#pdf-menu, #chat-quick')) return;
    const now = performance.now();
    if (now - hit.time > windowMs || Math.hypot(e.clientX - hit.x, e.clientY - hit.y) > maxDist) {
      clearPending();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    clearPending();
    hit.closeSingle?.();
    void hit.onDouble(toOriginEvent(e, hit));
  }, true);

  function handle(e, handler, pane = e.currentTarget) {
    if (e.shiftKey || !handler?.isActive?.()) return false;
    if (handler.shouldIgnore?.(e)) return false;
    if (!isMouseRightContext(e)) return false;

    const now = performance.now();
    if (
      pending &&
      pending.handler === handler &&
      now - pending.time <= windowMs &&
      Math.hypot(e.clientX - pending.x, e.clientY - pending.y) <= maxDist
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const hit = pending;
      clearPending();
      if (hit.opened) hit.closeSingle?.();
      void handler.onDouble(toOriginEvent(e, hit));
      return true;
    }

    clearPending();
    e.preventDefault();
    e.stopImmediatePropagation();

    const single = handler.prepareSingle?.(e) || null;
    const entry = {
      handler,
      pane,
      originTarget: e.target,
      x: e.clientX,
      y: e.clientY,
      time: now,
      timer: null,
      opened: false,
      closeSingle: single?.close || null,
      onDouble: handler.onDouble,
    };
    if (single?.open) {
      entry.timer = setTimeout(() => {
        if (pending !== entry) return;
        entry.timer = null;
        entry.opened = true;
        single.open();
      }, singleDelayMs);
    }
    pending = entry;
    return true;
  }

  return {
    bind(el, handler) {
      el.addEventListener('contextmenu', e => {
        handle(e, handler, el);
      });
    },
    handle,
    clear: clearPending,
  };
}
