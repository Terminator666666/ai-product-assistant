import { errorMessage, request, taskPath } from './api.js';
import { button, el, formatDate, items, list, setMessage } from './dom.js';
import { copyScript, countCharacters, qualityPanel, speechEstimate } from './editor.js';

export function draftView(task, { limit, speechRate, onSaved }) {
  const { script, qualityCheck, issues, updatedAt } = task.draft;
  const endpoint = taskPath(task.id);
  const date = formatDate(updatedAt);
  const counter = el('span', { class: 'counter', id: 'draft-count' });
  const timing = el('p', { class: 'hint' });
  const feedback = el('p', { class: 'message', role: 'status', hidden: '' });
  const original = el('p', { class: 'script' }, script);
  const editor = el('div', { id: 'draft-editor', hidden: '' });
  const input = el('textarea', { id: 'draft-text', rows: '5', 'aria-describedby': 'draft-count' });
  const audit = qualityPanel(qualityCheck);
  let busy = false;
  input.value = script;

  function update() {
    const editing = !editor.hidden;
    const dirty = input.value !== script;
    const length = countCharacters(input.value);
    counter.textContent = `${length} / ${limit} 字符`;
    counter.classList.toggle('over', length > limit);
    setMessage(timing, speechEstimate(input.value, dirty ? null : qualityCheck, speechRate));
    original.hidden = editing;
    audit.hidden = dirty;
    toolbar.hidden = editing;
    edit.setAttribute('aria-expanded', String(editing));
    save.disabled = busy || !dirty || !input.value.trim() || length > limit;
    cancel.disabled = busy;
    input.readOnly = busy;
  }

  function showMessage(message, error = false) {
    setMessage(feedback, message);
    feedback.classList.toggle('error', error);
  }

  const edit = button('编辑草稿', () => {
    editor.hidden = false;
    showMessage();
    update();
    input.focus();
  }, { 'aria-controls': 'draft-editor', 'aria-expanded': 'false', class: 'primary' });
  const cancel = button('取消编辑', () => {
    editor.hidden = true;
    input.value = script;
    showMessage();
    update();
    edit.focus();
  });
  const save = button('复检并保存草稿', async () => {
    if (save.disabled) return;
    busy = true;
    showMessage('正在重新检查草稿…');
    update();
    try {
      const { task: updated } = await request(`${endpoint}/draft-revisions`, {
        method: 'POST', body: { script: input.value }
      });
      onSaved(updated, '已保存草稿。');
    } catch (problem) {
      showMessage(errorMessage(problem), true);
    } finally {
      busy = false;
      update();
    }
  }, { class: 'primary' });
  const copy = button('复制草稿', async () => {
    try {
      await copyScript(script);
      showMessage('已复制草稿正文。');
    } catch {
      showMessage('复制失败，请手动选中草稿复制。', true);
    }
  });
  const toolbar = el('div', { class: 'toolbar draft-actions' },
    edit, copy, el('a', { href: `${endpoint}/draft-export`, download: '' }, '导出草稿（Markdown）'));

  editor.append(el('label', { class: 'form-label', for: 'draft-text' }, '草稿正文'),
    input, el('div', { class: 'actions version-action' }, cancel, save));
  input.addEventListener('input', () => {
    showMessage();
    update();
  });
  update();

  return el('section', { class: 'work-section draft-section', 'aria-labelledby': 'draft-title' },
    el('h2', { id: 'draft-title', tabindex: '-1' }, '待修改草稿'),
    el('p', { class: 'draft-state' }, qualityCheck?.passed
      ? '文字检查已通过，可重试完成商品分析。' : '草稿已保存，请按下面的问题修改。'),
    items(issues).length ? list(issues) : null,
    el('div', { class: 'script-panel' },
      original, editor,
      el('div', { class: 'section-head' }, el('span', { class: 'muted' }, date ? `更新于 ${date}` : ''), counter),
      timing, toolbar, feedback),
    audit);
}
