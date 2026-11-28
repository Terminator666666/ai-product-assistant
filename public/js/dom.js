export function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (value != null) node.setAttribute(key, String(value));
  }
  node.append(...children.filter(child => child != null));
  return node;
}

export function button(label, action, options = {}) {
  const node = el('button', { type: 'button', ...options }, label);
  node.addEventListener('click', action);
  return node;
}

export function details(label, ...children) {
  return el('details', {}, el('summary', {}, label), ...children);
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {
    return null;
  }
  return null;
}

export function externalLink(value, label) {
  const url = safeUrl(value);
  return url && el('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer' }, label);
}

export function formatDate(value) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(date);
}

export function items(value) {
  return Array.isArray(value) ? value : [];
}

export function describe(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(describe).filter(Boolean).join('、');
  if (typeof value === 'object') {
    if (value.message || value.detail) return describe(value.message || value.detail);
    return Object.entries(value).map(([label, item]) => `${label}：${describe(item)}`).join('，');
  }
  return String(value);
}

export function list(values, render = value => el('li', {}, describe(value))) {
  return el('ul', {}, ...items(values).map(render));
}

export function metadata(rows) {
  return el('dl', { class: 'meta-list' }, ...rows.flatMap(([label, value]) => [
    el('dt', {}, label), el('dd', {}, value || '未提供')
  ]));
}

export function setMessage(node, message = '') {
  node.textContent = message;
  node.hidden = !message;
}
