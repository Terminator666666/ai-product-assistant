import { errorMessage, request, taskPath } from './api.js';
import { button, el, setMessage } from './dom.js';
import { draftView } from './draft.js';
import { editor } from './editor.js';
import { renderHistory, statusLabels, taskName } from './history.js';
import { setupIntake } from './intake.js';
import { inspector } from './inspector.js';
import { productDetails, productHero } from './product.js';
import { elapsed, isActive, taskDetails, taskView } from './task-view.js';

const find = selector => document.querySelector(selector);
const screen = find('#screen');
const empty = screen.firstElementChild;
const intakeSection = find('#intake');
const history = find('#history');
const historyMore = find('#more-history');
const announcement = find('#announcement');
const menu = find('#open-menu');
const menuOverlay = find('#close-menu');
const sidebar = find('#sidebar');
const drawerClose = find('#dismiss-menu');
const deletionDialog = find('#delete-dialog');
const service = find('#service');
const intake = setupIntake((task, reused) => {
  if (reused) announce('已打开已有任务。');
  openTask(task.id, task);
});
let current = null;
let currentId = null;
let tasks = [];
let historyError = '';
let historyRequest = 0;
let historyChanges = 0;
let nextCursor = null;
let generation = 0;
let timer = null;
let limit = 150;
let speechRate = 4;
let deletion = null;

function remember(id) {
  currentId = id;
  try {
    if (id) sessionStorage.setItem('current-product-task', id);
    else sessionStorage.removeItem('current-product-task');
  } catch {
    // Task navigation works without browser storage.
  }
}

function restore() {
  try {
    const id = sessionStorage.getItem('current-product-task');
    if (id) openTask(id, null, false);
  } catch {
    // The selected task cannot be restored when browser storage is disabled.
  }
}

function announce(message) {
  announcement.textContent = message;
}

function refreshHistoryView() {
  renderHistory(history, tasks, currentId, {
    select(task) {
      setMenu(false);
      if (task.id === currentId && current) {
        focusScreen();
        return;
      }
      openTask(task.id);
    },
    remove: askDelete
  }, historyError);
}

async function loadHistory(append = false) {
  if (append && (!nextCursor || historyMore.disabled)) return;
  const token = ++historyRequest;
  const changes = historyChanges;
  const query = new URLSearchParams({ limit: '50' });
  if (append) query.set('cursor', nextCursor);
  historyMore.disabled = true;
  try {
    const data = await request(`/api/tasks?${query}`);
    if (token !== historyRequest) return;
    if (changes !== historyChanges) {
      historyMore.disabled = false;
      await loadHistory(append);
      return;
    }
    const merged = new Map((append ? tasks : []).map(task => [task.id, task]));
    for (const task of data.tasks) {
      if (!merged.has(task.id)) merged.set(task.id, task);
    }
    tasks = [...merged.values()];
    nextCursor = data.nextCursor ?? null;
    historyError = '';
  } catch (problem) {
    if (token !== historyRequest) return;
    historyError = errorMessage(problem);
  } finally {
    if (token === historyRequest) {
      if (!nextCursor && document.activeElement === historyMore) find('#refresh-history').focus();
      historyMore.hidden = !nextCursor;
      historyMore.disabled = false;
    }
  }
  refreshHistoryView();
}

function upsertHistory(task) {
  historyChanges += 1;
  const index = tasks.findIndex(item => item.id === task.id);
  if (index < 0) tasks.unshift(task);
  else tasks[index] = task;
  refreshHistoryView();
}

function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  sidebar.classList.toggle('is-open', open);
  menuOverlay.hidden = !open;
  find('.main-shell').inert = open;
  if (open) find('#new-task').focus();
}

menu.addEventListener('click', () => setMenu(true));
drawerClose.addEventListener('click', () => {
  setMenu(false);
  menu.focus();
});
menuOverlay.addEventListener('click', () => {
  setMenu(false);
  menu.focus();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && sidebar.classList.contains('is-open') && !deletionDialog.open) {
    setMenu(false);
    menu.focus();
  }
  if (event.key === 'Tab' && sidebar.classList.contains('is-open') && !deletionDialog.open) {
    const controls = [...sidebar.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled)')]
      .filter(node => !node.hidden && node.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus();
    }
  }
});
matchMedia('(max-width: 740px)').addEventListener('change', event => {
  if (!event.matches) setMenu(false);
});

function focusScreen() {
  screen.querySelector('h2[tabindex]')?.focus();
}

function cancelPolling() {
  clearTimeout(timer);
  generation += 1;
}

function showNew() {
  cancelPolling();
  current = null;
  remember(null);
  setMenu(false);
  find('#page-name').textContent = '新建分析';
  intakeSection.hidden = false;
  screen.replaceChildren(empty);
  intake.reset();
  refreshHistoryView();
}

find('#new-task').addEventListener('click', showNew);
find('#refresh-history').addEventListener('click', () => loadHistory());
historyMore.addEventListener('click', () => loadHistory(true));

async function loadConfiguration() {
  try {
    const data = await request('/api/config');
    limit = data.limits?.script || limit;
    speechRate = data.speechCharactersPerSecond ?? speechRate;
    service.textContent = data.modelConfigured ? '模型已配置' : '模型未配置';
    service.dataset.state = data.modelConfigured ? 'ready' : 'warning';
    if (data.retentionDays) find('#retention').textContent = `历史保留 ${data.retentionDays} 天`;
  } catch {
    service.textContent = '服务暂不可用';
    service.dataset.state = 'warning';
  }
}

function openTask(id, known, focus = true) {
  cancelPolling();
  remember(id);
  current = null;
  intakeSection.hidden = true;
  find('#page-name').textContent = '商品分析';
  refreshHistoryView();
  if (known) {
    acceptTask(known, focus);
    if (isActive(known)) schedule(id, generation);
    return;
  }
  const loading = el('h2', { tabindex: '-1' }, '正在加载任务');
  screen.replaceChildren(el('section', { class: 'task-summary' }, loading));
  if (focus) loading.focus();
  fetchTask(id, generation, focus);
}

function schedule(id, token, delay = 1500) {
  timer = setTimeout(() => fetchTask(id, token, false), delay);
}

async function fetchTask(id, token, focus) {
  try {
    const { task } = await request(taskPath(id));
    if (token !== generation) return;
    const viewChanged = !current || current.stage !== task.stage || current.status !== task.status ||
      current.message !== task.message || current.updatedAt !== task.updatedAt ||
      Boolean(screen.querySelector('[data-poll-error]'));
    if (viewChanged) acceptTask(task, (focus && !current) || screen.contains(document.activeElement));
    if (isActive(task)) schedule(id, token);
  } catch (problem) {
    if (token !== generation) return;
    if (current && isActive(current) && problem.status !== 404) {
      if (!screen.querySelector('[data-poll-error]')) {
        screen.firstElementChild.append(el('p', {
          class: 'message error', role: 'status', 'data-poll-error': ''
        }, '暂时无法刷新进度，工作台会自动重试。'));
      }
      schedule(id, token, 4000);
      return;
    }
    if (problem.status === 404) {
      remember(null);
      current = null;
      tasks = tasks.filter(task => task.id !== id);
      historyChanges += 1;
      refreshHistoryView();
    }
    const message = problem.status === 404 ? '该任务可能已删除或过期。' : errorMessage(problem);
    screen.replaceChildren(el('section', { class: 'task-summary' },
      el('h2', { tabindex: '-1' }, '无法打开任务'),
      el('p', { class: 'message error', role: 'alert' }, message),
      el('div', { class: 'actions' },
        problem.status === 404 ? null : button('重新加载', () => openTask(id)),
        button('新建分析', showNew, { class: 'primary' }))));
    focusScreen();
  }
}

function acceptTask(task, focus, message, passed) {
  const previous = current;
  current = task;
  find('#page-name').textContent = '商品分析';
  upsertHistory(task);

  if (task.result && task.status === 'completed') {
    const writing = editor(task, {
      limit, speechRate,
      onSaved: (updated, notice, verified) => {
        if (currentId === updated.id) acceptTask(updated, true, notice, verified);
        else upsertHistory(updated);
      },
      reload: () => openTask(task.id)
    });
    if (message) writing.prepend(el('p', { class: `message ${passed ? 'good' : 'error'}`, role: 'status' }, message));
    const result = el('article', { class: 'result', 'aria-labelledby': 'result-title' },
      productHero(task), el('div', { class: 'result-grid' }, writing, inspector(task)),
      el('div', { class: 'result-diagnostics' }, taskDetails(task)));
    screen.replaceChildren(result);
  } else {
    const summary = taskView(task, { retry, supplement });
    screen.replaceChildren(summary);
    if (['failed', 'interrupted'].includes(task.status) && task.draft?.script) {
      const draft = draftView(task, {
        limit, speechRate,
        onSaved: (updated, notice) => {
          if (current === task) acceptTask(updated, true, notice);
        }
      });
      if (message) draft.prepend(el('p', { class: 'message', role: 'status' }, message));
      screen.append(draft);
    }
    if (task.rawProduct && !isActive(task)) {
      screen.append(el('article', { class: 'result', 'aria-labelledby': 'result-title' },
        productHero(task), productDetails(task)));
    }
  }

  if (focus) {
    if (message) screen.querySelector('#editor-title, #draft-title')?.focus();
    else focusScreen();
  }
  if (message) announce(message);
  else if (previous?.stage !== task.stage || previous?.status !== task.status) {
    announce([statusLabels[task.status], task.message].filter(Boolean).join('。'));
  }
}

function supplement(task) {
  intakeSection.hidden = false;
  intake.supplement(task);
}

async function retry(task, action, feedback) {
  const token = generation;
  action.disabled = true;
  setMessage(feedback);
  try {
    const { task: updated } = await request(`${taskPath(task.id)}/retry`, { method: 'POST' });
    if (token === generation) openTask(updated.id, updated);
    else upsertHistory(updated);
  } catch (problem) {
    setMessage(feedback, errorMessage(problem));
  } finally {
    action.disabled = false;
  }
}

function askDelete(task) {
  deletion = task;
  const description = deletionDialog.querySelector('p');
  description.textContent = `“${taskName(task)}”及其分析结果和口播版本会从历史中移除。`;
  setMessage(find('#delete-error'));
  deletionDialog.showModal();
}

find('#confirm-delete').addEventListener('click', async event => {
  const action = event.currentTarget;
  const task = deletion;
  if (!task) return;
  action.disabled = true;
  try {
    await request(taskPath(task.id), { method: 'DELETE' });
    tasks = tasks.filter(item => item.id !== task.id);
    historyChanges += 1;
    deletionDialog.close();
    if (currentId === task.id) showNew();
    else {
      refreshHistoryView();
      find('#refresh-history').focus();
    }
    announce('任务已删除。');
  } catch (problem) {
    setMessage(find('#delete-error'), errorMessage(problem));
  } finally {
    action.disabled = false;
  }
});

setInterval(() => {
  const display = screen.querySelector('[data-elapsed]');
  if (display && current && isActive(current)) display.textContent = elapsed(current);
}, 1000);

refreshHistoryView();
Promise.all([loadHistory(), loadConfiguration()]).then(() => {
  if (!generation) restore();
});
