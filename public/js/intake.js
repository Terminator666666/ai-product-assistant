import { request, errorMessage } from './api.js';
import { setMessage } from './dom.js';

const reviewByteLimit = 150 * 1024;

function parseReviews(input) {
  if (new TextEncoder().encode(input).length > reviewByteLimit) throw new Error('评论 JSON 不能超过 150 KB。');
  let reviews;
  try {
    reviews = JSON.parse(input);
  } catch {
    throw new Error('评论资料的 JSON 格式有误，请检查引号、逗号和括号。');
  }
  if (!reviews || typeof reviews.asin !== 'string' || !/^[a-z0-9]{10}$/i.test(reviews.asin.trim()) ||
      !Array.isArray(reviews.items) || reviews.items.length < 1 || reviews.items.length > 50) {
    throw new Error('请填写 10 位 ASIN 和包含 1–50 条评论的 items 数组。');
  }
  for (const [index, item] of reviews.items.entries()) {
    if (typeof item?.text !== 'string' || !item.text.trim()) {
      throw new Error(`第 ${index + 1} 条评论缺少 text 正文。`);
    }
  }
  return reviews;
}

export function normalizeLink(value) {
  const clean = value.replace(/[\s\u200B-\u200D\u2060\uFEFF]+/gu, '');
  return /^(?:www\.)?amazon\./i.test(clean) ? `https://${clean}` : clean;
}

export function setupIntake(onTask) {
  const form = document.querySelector('#intake-form');
  const urlInput = form.elements.url;
  const error = document.querySelector('#intake-error');
  const manual = document.querySelector('#manual-panel');
  const preferences = document.querySelector('#preferences-panel');
  const reviewsPanel = document.querySelector('#reviews-panel');
  const reviewsInput = form.elements.reviewsJson;
  const reviewsFile = document.querySelector('#reviews-file');
  const reviewsError = document.querySelector('#reviews-error');
  const submit = form.querySelector('button[type="submit"]');
  let sequence = 0;
  let fileRead = 0;
  let readingFile = false;

  reviewsInput.addEventListener('input', () => {
    ++fileRead;
    readingFile = false;
    setMessage(reviewsError);
  });
  reviewsFile.addEventListener('change', async () => {
    const file = reviewsFile.files[0];
    if (!file) return;
    const token = ++fileRead;
    readingFile = false;
    reviewsFile.value = '';
    setMessage(reviewsError);
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      setMessage(reviewsError, '请选择 JSON 文件。');
      return;
    }
    if (file.size > reviewByteLimit) {
      setMessage(reviewsError, '评论文件不能超过 150 KB。');
      return;
    }
    readingFile = true;
    try {
      const input = await file.text();
      if (token === fileRead) {
        reviewsInput.value = input;
        parseReviews(input.trim());
      }
    } catch (problem) {
      if (token === fileRead) setMessage(reviewsError, problem instanceof Error && problem.name === 'Error'
        ? problem.message : '无法读取评论文件，请重新选择或粘贴 JSON。');
    } finally {
      if (token === fileRead) readingFile = false;
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (readingFile) {
      setMessage(reviewsError, '正在读取评论文件，请稍后提交。');
      return;
    }
    setMessage(error);
    const url = normalizeLink(urlInput.value);
    if (!url) {
      setMessage(error, '请输入 Amazon 商品链接。');
      urlInput.focus();
      return;
    }

    const body = { url, preferences: {} };
    for (const name of ['audience', 'platform', 'tone']) {
      const value = form.elements[name].value.trim();
      if (value) body.preferences[name] = value;
    }
    const manualText = form.elements.manualText.value.trim();
    if (manualText) body.manualText = manualText;
    setMessage(reviewsError);
    if (reviewsInput.value.trim()) {
      try {
        body.reviews = parseReviews(reviewsInput.value.trim());
      } catch (problem) {
        setMessage(reviewsError, problem.message);
        reviewsPanel.open = true;
        reviewsInput.focus();
        return;
      }
    }

    submit.disabled = true;
    const submitted = ++sequence;
    try {
      const { task, reused } = await request('/api/tasks', { method: 'POST', body });
      if (submitted === sequence) onTask(task, reused);
    } catch (problem) {
      if (submitted === sequence) setMessage(error, errorMessage(problem));
    } finally {
      if (submitted === sequence) submit.disabled = false;
    }
  });

  return {
    reset() {
      ++sequence;
      ++fileRead;
      readingFile = false;
      submit.disabled = false;
      form.reset();
      manual.open = false;
      preferences.open = false;
      reviewsPanel.open = false;
      setMessage(reviewsError);
      setMessage(error);
      urlInput.focus();
    },
    supplement(task) {
      ++sequence;
      ++fileRead;
      readingFile = false;
      urlInput.value = task.canonicalUrl || task.url || '';
      for (const name of ['audience', 'platform', 'tone']) {
        form.elements[name].value = task.preferences?.[name] || '';
      }
      form.elements.manualText.value = '';
      const imported = task.rawProduct?.reviews ?? task.reviewImport;
      reviewsInput.value = imported?.length ? JSON.stringify({
        asin: task.asin || task.rawProduct?.asin,
        items: imported.map(({ text, rating, date, sourceUrl }) => ({
          text, rating: rating ?? undefined, date: date || undefined, sourceUrl: sourceUrl || undefined
        }))
      }, null, 2) : '';
      reviewsFile.value = '';
      setMessage(reviewsError);
      reviewsPanel.open = Boolean(imported?.length);
      submit.disabled = false;
      setMessage(error);
      manual.open = true;
      form.elements.manualText.focus();
    }
  };
}
