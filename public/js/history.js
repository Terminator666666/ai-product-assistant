import { button, el, formatDate } from './dom.js';
import { icon } from './icons.js';

export const statusLabels = {
  queued: '排队中',
  running: '处理中',
  needs_input: '需要补充资料',
  completed: '已完成',
  failed: '处理失败',
  interrupted: '任务中断'
};

export function taskName(task) {
  return task.result?.productInfo?.name || task.rawProduct?.title || task.asin || '商品分析';
}

export function renderHistory(container, tasks, current, { select, remove }, error) {
  if (!tasks.length) {
    container.replaceChildren(el('p', { class: 'history-empty' }, error || '暂无任务'));
    return;
  }
  const active = document.activeElement;
  const row = active?.closest('.history-row');
  const focusId = row?.dataset.id;
  const focusAction = active?.dataset.action;
  const rows = tasks.map(task => {
    const name = taskName(task);
    const item = button('', () => select(task), {
      class: 'history-item', title: name, 'aria-current': String(task.id === current), 'data-action': 'open'
    });
    item.append(
      el('span', { class: 'history-title' }, name),
      el('span', { class: 'history-meta', 'data-state': task.status }, [statusLabels[task.status], formatDate(task.createdAt)].filter(Boolean).join(' · '))
    );
    return el('div', { class: 'history-row', 'data-id': task.id }, item,
      button(icon('trash'), () => remove(task), {
        class: 'icon-button', title: '删除任务', 'aria-label': `删除 ${name}`, 'data-action': 'delete'
      })
    );
  });
  container.replaceChildren(...rows);
  rows.find(item => item.dataset.id === focusId)?.querySelector(`[data-action="${focusAction}"]`)?.focus();
  if (error) container.append(el('p', { class: 'history-empty' }, error));
}
