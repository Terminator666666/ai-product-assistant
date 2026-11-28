// Compare delivered content, accounting only for the exporter's documented
// Markdown escaping. Never remove arbitrary punctuation or normalize wording.
const assert = require('node:assert/strict');

function verifyExportContent(format, body, script) {
  if (format === 'text') return body === script + '\n';
  if (format === 'json') {
    const data = JSON.parse(body);
    return data.result?.videoScript === script && data.version?.script === script;
  }
  assert.equal(format, 'markdown');
  const section = body.match(/^## 中文口播\r?\n\r?\n([^\r\n]*)\r?\n/);
  if (!section) return false;
  const decoded = section[1].replace(/\\([\\`*_{}\[\]#|!])/g, '$1')
    .replace(/&(amp|lt|gt);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>' })[entity]);
  return decoded === script;
}

module.exports = { verifyExportContent };
