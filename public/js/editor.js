import { errorMessage, request, taskPath } from './api.js';
import { button, describe, details, el, formatDate, items, list, setMessage } from './dom.js';
import { linkedEvidence } from './product.js';
import { icon } from './icons.js';

export const countCharacters = text => Array.from(text).length;
const currentRuleVersion='2026-11-27.dimensions';

export function qualityPanel(quality) {
  if (!quality) return el('p', { class: 'muted' }, '本版本暂无检查记录。');
  const hardChecks = items(quality.hardChecks);
  const advisories = items(quality.advisories);
  return details('检查详情',
    quality.ruleVersion!==currentRuleVersion?el('p',{class:'muted'},'此版本使用旧检查规则，请复检当前稿。'):null,
    hardChecks.length
      ? list(hardChecks, check => el('li', {},
        el('strong', {}, `${check.passed ? '通过' : '待修改'} · ${check.label || check.id}`),
        check.detail ? el('p', {}, describe(check.detail)) : null))
      : el('p', { class: 'muted' }, '暂无逐项检查记录。'),
    advisories.length ? el('h3', {}, '人工确认建议') : null,
    advisories.length ? list(advisories) : null
  );
}

function storyboardPanel(task, script) {
  const storyboard = items(task.result.storyboard);
  const aligned = storyboard.length && storyboard.map(part => part.spokenLine).join('') === script;
  return details('拍摄分镜',
    aligned
      ? el('ol', { class: 'entry-list' }, ...storyboard.map(part => el('li', {},
        el('strong', {}, part.spokenLine),
        part.visual ? el('p', {}, `建议画面 · ${part.visual}`) : null,
        part.caption ? el('p', {}, `字幕 · ${part.caption}`) : null,
        linkedEvidence(part.evidenceIds, task.rawProduct)
      )))
      : el('p', { class: 'muted' }, '当前版本暂无匹配的拍摄分镜。'));
}

export async function copyScript(script) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(script);
    return;
  }
  const area = el('textarea', { class: 'sr-only', readonly: '', 'aria-label': '待复制口播' }, script);
  const active = document.activeElement;
  document.body.append(area);
  area.select();
  try {
    if (!document.execCommand('copy')) throw new Error('复制失败，请手动选中稿件复制。');
  } finally {
    area.remove();
    active?.focus();
  }
}

export function speechEstimate(script, quality, configuredRate) {
  if (!script.trim()) return '';
  const rate = quality?.speechRate ?? configuredRate;
  const text = script.trim();
  const hook = text.match(/^[^。！？!?]+[。！？!?]?/)?.[0]?.trim() || '';
  const whole = quality?.scriptEstimatedSeconds ?? (countCharacters(text) / rate).toFixed(1);
  const opening = quality?.hookEstimatedSeconds ?? (countCharacters(hook) / rate).toFixed(1);
  return `按每秒 ${rate} 字估算，整稿约 ${Number(whole)} 秒，开头约 ${Number(opening)} 秒。实际时长随语速、停顿和读法变化。`;
}

export function editor(task, { limit, speechRate, onSaved, reload }) {
  const { result } = task;
  const versions = items(task.versions);
  const latest = versions.at(-1);
  const script = latest?.script ?? result.videoScript ?? '';
  const quality = latest?.qualityCheck ?? result.qualityCheck;
  const legacyQuality=quality?.ruleVersion!==currentRuleVersion;
  const section = el('section', { class: 'work-section writing-workspace', 'aria-labelledby': 'editor-title' },
    el('div', { class: 'section-head writing-heading' },
      el('h2', { id: 'editor-title', tabindex: '-1' }, icon('pen'), '口播与拍摄'),
      el('span', { class: 'format-label' }, '中文短视频'))
  );
  const editorView = el('div', { id: 'script-editor', hidden: '' });
  const original = el('p', { class: 'script' }, script || '当前任务暂无可复制的口播稿。');
  const counter = el('span', { class: 'counter', id: 'script-count' });
  const timing = el('p', { class: 'hint' });
  const status = el('span', { class: 'status', role: 'status' });
  const message = el('p', { class: 'message', role: 'status', hidden: '' });
  const conflict = button('加载当前版本', reload, { class: 'version-action', hidden: '' });
  const input = el('textarea', {
    id: 'script-text', rows: '5', 'aria-describedby': 'script-count'
  });
  input.value = script;
  const audit = qualityPanel(quality);
  const storyboard = storyboardPanel(task, script);
  // A generated rationale describes its whole script, not every future edit.
  const selected=items(result.hooks).find(hook=>hook.script===script);
  const decision=el('div',{class:'creative-decision'},
    el('h3',{},'当前表达角度'),
    selected?el('strong',{},selected.angle):null,
    selected?.reason?el('p',{},selected.reason):null,
    selected?el('p',{class:'muted'},'这是选稿建议，实际效果还需要试读和发布验证。'):
      el('p',{class:'muted'},'这份稿件没有对应的角度说明，请结合正文重新判断。'),
    selected?linkedEvidence(selected.evidenceIds,task.rawProduct):null);
  let busy = false;
  const alternatives = [];

  async function save(next) {
    if (busy || !next.trim() || countCharacters(next) > limit) return;
    busy = true;
    conflict.hidden = true;
    feedback('正在重新检查稿件…');
    update();
    try {
      const { task: updated } = await request(`${taskPath(task.id)}/revisions`, {
        method: 'POST',
        body: { script: next, baseVersion: latest?.id }
      });
      const passed = updated.versions?.at(-1)?.qualityCheck?.passed;
      onSaved(updated, passed ? '已保存版本，通过检查。' : '已保存版本，请查看检查详情。', passed);
    } catch (problem) {
      feedback(errorMessage(problem), true);
      conflict.hidden = problem.status !== 409;
    } finally {
      busy = false;
      update();
    }
  }

  const copy = button('复制口播', async () => {
    try {
      await copyScript(script);
      feedback('已复制口播正文。');
    } catch {
      feedback('复制失败，请手动选中稿件复制。', true);
    }
  }, { class: 'primary' });
  const edit = button('编辑', () => {
    editorView.hidden = false;
    original.hidden = true;
    input.focus();
    update();
  }, { 'aria-controls': 'script-editor', 'aria-expanded': 'false' });
  const recheck=button('复检当前稿',()=>save(script),{class:'version-action'});
  const saveButton = button('复检并保存', () => save(input.value), { class: 'primary' });
  const cancel = button('取消编辑', () => {
    input.value = script;
    editorView.hidden = true;
    original.hidden = false;
    feedback();
    update();
    edit.focus();
  });
  const exports = details('导出',
    el('div', { class: 'exports' }, ...[
      ['markdown', 'Markdown'], ['json', 'JSON'], ['text', '纯文本']
    ].map(([format, label]) => el('a', {
      href: `${taskPath(task.id)}/export?format=${format}`, download: ''
    }, label))));

  editorView.append(el('label', { class: 'form-label', for: 'script-text' }, '完整口播正文'),
    input, el('div', { class: 'actions version-action' }, cancel, saveButton));
  section.append(el('div', { class: 'script-panel' },
    el('div', { class: 'script-meta' }, el('span', {}, '主口播稿'), counter),
    original, editorView, el('div', { class: 'section-head' }, status), timing,
    el('div', { class: 'toolbar version-action' }, copy, edit, recheck),
    exports, message, conflict), decision);

  const hooks = items(result.hooks);
  if (hooks.length) {
    section.append(details(`开头角度（${hooks.length}）`,
      el('p', { class: 'muted' }, '前 5 秒为创作目标，实际时长取决于语速与停顿。'),
      el('ul', { class: 'entry-list' }, ...hooks.map((hook, index) => {
        const current = hook.script === script;
        const action = button('使用这个开头', () => save(hook.script), { class: 'version-action' });
        if (hook.script?.trim() && countCharacters(hook.script) <= limit && !current) alternatives.push(action);
        return el('li', {},
          el('strong', {}, hook.angle || `开头 ${index + 1}`),
          index === 0 ? el('span', { class: 'muted' }, ' · 推荐') : null,
          current ? el('span', { class: 'muted' }, ' · 已包含在完整口播内') : null,
          el('p', {}, hook.spokenLine),
          hook.reason ? el('p', { class: 'muted' }, hook.reason) : null,
          hook.visual ? el('p', {}, `建议画面 · ${hook.visual}`) : null,
          hook.caption ? el('p', {}, `字幕 · ${hook.caption}`) : null,
          linkedEvidence(hook.evidenceIds, task.rawProduct),
          alternatives.includes(action) ? action : null);
      }))));
  }

  section.append(storyboard, audit);
  if (versions.length) {
    section.append(details(`版本记录（${versions.length}）`,
      el('ol', { class: 'entry-list versions' }, ...versions.slice().reverse().map((version, index) => {
        const restore = button('恢复并复检', () => save(version.script), { class: 'version-action' });
        if (index > 0 && version.script?.trim() && countCharacters(version.script) <= limit) alternatives.push(restore);
        return el('li', {},
          el('strong', {}, index === 0 ? '当前版本' : `版本 ${versions.length - index}`),
          el('p', { class: 'muted' }, [formatDate(version.createdAt),
            version.qualityCheck ? (version.qualityCheck.passed ? '通过检查' : '有待修改项') : '暂无检查记录'
          ].filter(Boolean).join(' · ')),
          el('p', {}, version.script),
          alternatives.includes(restore) ? restore : null);
      }))));
  }

  function update() {
    const dirty = input.value !== script;
    const length = countCharacters(input.value);
    counter.textContent = `${length} / ${limit} 字符`;
    setMessage(timing, speechEstimate(input.value, dirty ? null : quality, speechRate));
    counter.classList.toggle('over', length > limit);
    status.textContent = dirty ? '已修改，待重新检查'
      : legacyQuality?'旧规则检查，请复检':quality ? (quality.passed ? '已通过检查' : '有待修改项') : '暂无检查记录';
    status.classList.toggle('good', !dirty && !legacyQuality && quality?.passed === true);
    audit.hidden = dirty;
    storyboard.hidden = dirty;
    decision.hidden = dirty;
    exports.hidden = dirty;
    copy.disabled = busy || dirty || !script;
    edit.hidden = !editorView.hidden;
    edit.setAttribute('aria-expanded', String(!editorView.hidden));
    input.readOnly = busy;
    recheck.hidden=!legacyQuality;
    recheck.disabled=busy||dirty;
    cancel.disabled = busy;
    saveButton.disabled = busy || !dirty || !input.value.trim() || length > limit;
    for (const action of alternatives) action.disabled = busy || dirty;
  }

  function feedback(text, error = false) {
    setMessage(message, text);
    message.classList.toggle('error', error);
  }

  input.addEventListener('input', () => {
    feedback();
    update();
  });
  update();
  return section;
}
