// Only UI strings explicitly marked [Chinese, English] are live bindings.
// No text scan of the paper, notes, source fields or PDF text layer.
let english = false;
const bindings = new WeakMap();
export const tr = (zh, en) => english ? en : zh;
export const uiLabel = node => bindings.get(node)?.get('textContent') || node.textContent;

function paint(node, key, value) {
  if (key.startsWith('aria-')) node.setAttribute(key, value);
  else node[key] = value;
}

export function bindUI(node, value, key = 'textContent') {
  if (Array.isArray(value)) {
    if (!bindings.has(node)) {
      bindings.set(node, new Map());
      node.setAttribute('data-tp-ui', '');
    }
    bindings.get(node).set(key, value);
    paint(node, key, tr(...value));
  } else {
    bindings.get(node)?.delete(key);
    paint(node, key, value);
  }
  return node;
}

export function uiElement(tag, props = {}) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) bindUI(node, value, key);
  return node;
}

export function initLabels() {
  for (const [attr, prop] of [['data-en','textContent'], ['data-en-title','title'],
      ['data-en-aria','aria-label'], ['data-en-placeholder','placeholder']]) {
    for (const el of document.querySelectorAll('[' + attr + ']')) {
      const zh = prop === 'aria-label' ? el.getAttribute(prop) : el[prop];
      bindUI(el, [zh, el.getAttribute(attr)], prop);
    }
  }
  for (const el of document.querySelectorAll('#theme option, #pdf-paper option:not([data-l])')) {
    const parts = el.textContent.split(' · ');
    if (parts.length === 2) bindUI(el, [el.textContent, parts[1]]);
  }
}

export function setUILanguage(language) {
  english = language === 'en';
  for (const node of document.querySelectorAll('[data-tp-ui]')) {
    for (const [key, labels] of bindings.get(node) || []) paint(node, key, tr(...labels));
  }
}
