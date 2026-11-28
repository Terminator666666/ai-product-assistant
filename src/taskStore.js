const { DatabaseSync } = require('node:sqlite');
const { randomBytes } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { closeOpenRequests } = require('./modelReliability');

const RETENTION_DAYS = 7;
const RETENTION_MS = RETENTION_DAYS * 86400_000;
const ACTIVE = new Set(['queued', 'running']);
const decode = row => row ? JSON.parse(row.payload) : null;

function createTaskStore({ db, dataDir, now = Date.now } = {}) {
  let filename = ':memory:';
  if (!db && dataDir) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    filename = path.join(dataDir, 'tasks.sqlite3');
  }
  const database = db || new DatabaseSync(filename);
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, fingerprint TEXT NOT NULL,
      status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_owner_history ON tasks(owner, created_at DESC);
    CREATE INDEX IF NOT EXISTS task_owner_pages ON tasks(owner, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS task_queue ON tasks(status, updated_at);
    CREATE TABLE IF NOT EXISTS model_calls (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const insert = database.prepare('INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?)');
  const update = database.prepare('UPDATE tasks SET status = ?, updated_at = ?, payload = ? WHERE id = ?');
  const get = database.prepare('SELECT payload FROM tasks WHERE id = ?');
  const getOwned = database.prepare('SELECT payload FROM tasks WHERE owner = ? AND id = ?');
  const list = database.prepare(`
    SELECT id, status, created_at AS createdAt, updated_at AS updatedAt,
      json_extract(payload, '$.stage') AS stage,
      json_extract(payload, '$.message') AS message,
      json_extract(payload, '$.url') AS url,
      json_extract(payload, '$.canonicalUrl') AS canonicalUrl,
      json_extract(payload, '$.asin') AS asin,
      json_extract(payload, '$.rawProduct.title') AS title
    FROM tasks WHERE owner = ? AND (created_at, id) < (?, ?)
    ORDER BY created_at DESC, id DESC LIMIT ?
  `);
  const matching = database.prepare(`SELECT payload FROM tasks
    WHERE owner = ? AND fingerprint = ? AND status IN ('queued', 'running') LIMIT 1`);
  const recentMaterial = database.prepare(`
    SELECT json_extract(payload, '$.rawProduct') AS material FROM tasks
    WHERE owner = ? AND json_extract(payload, '$.materialKey') = ?
      AND json_extract(payload, '$.rawProduct.source.type') IN ('amazon_html', 'amazon_markdown')
      AND json_extract(payload, '$.rawProduct.source.fetchedAt') BETWEEN ? AND ?
    ORDER BY json_extract(payload, '$.rawProduct.source.fetchedAt') DESC, created_at DESC LIMIT 1
  `);
  const queued = database.prepare("SELECT payload FROM tasks WHERE status = 'queued' ORDER BY updated_at, rowid LIMIT 1");
  const unsettled = database.prepare("SELECT payload FROM tasks WHERE status IN ('queued', 'running')");
  const count = database.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'queued'");
  const remove = database.prepare('DELETE FROM tasks WHERE owner = ? AND id = ?');
  const purge = database.prepare('DELETE FROM tasks WHERE created_at <= ? RETURNING id');
  const putSetting = database.prepare('INSERT OR IGNORE INTO settings VALUES (?, ?)');
  const getSetting = database.prepare('SELECT value FROM settings WHERE key = ?');
  const consume = database.prepare(`
    INSERT INTO model_calls VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET calls = calls + 1 WHERE calls < ?
  `);
  const purgeCalls = database.prepare('DELETE FROM model_calls WHERE day < ?');

  const stamp = () => new Date(now()).toISOString();
  function save(task) {
    return update.run(task.status, task.updatedAt, JSON.stringify(task), task.id).changes > 0;
  }
  function interrupt() {
    for (const row of unsettled.all()) {
      const task = decode(row);
      const message = '服务已重启，可以重试此任务。';
      const updatedAt = stamp();
      const attempt = task.diagnostics?.attempts.at(-1);
      if (attempt?.status === 'running') {
        Object.assign(attempt, { status: 'interrupted', finishedAt: updatedAt, errorCode: 'TASK_INTERRUPTED' });
        closeOpenRequests(attempt, 'TASK_INTERRUPTED', updatedAt, 'interrupted');
      }
      save({
        ...task, status: 'interrupted', stage: 'interrupted', message, updatedAt,
        error: { code: 'TASK_INTERRUPTED', message }
      });
    }
  }
  return {
    stamp,
    insert(task, owner, fingerprint) {
      insert.run(task.id, owner, fingerprint, task.status, task.createdAt, task.updatedAt, JSON.stringify(task));
    },
    save,
    get: id => decode(get.get(id)),
    getOwned: (owner, id) => decode(getOwned.get(owner, id)),
    list: (owner, createdAt, id, size) => list.all(owner, createdAt, id, size)
      .map(({ title, ...summary }) => ({ ...summary, rawProduct: title == null ? null : { title } })),
    matching: (owner, fingerprint) => decode(matching.get(owner, fingerprint)),
    findRecentMaterial(owner, materialKey, cutoff, upperBound) {
      const row = recentMaterial.get(owner, materialKey, cutoff, upperBound);
      return row ? JSON.parse(row.material) : null;
    },
    next: () => decode(queued.get()),
    queueSize: () => count.get().count,
    remove: (owner, id) => remove.run(owner, id).changes > 0,
    purge() {
      const cutoff = new Date(now() - RETENTION_MS).toISOString();
      purgeCalls.run(cutoff.slice(0, 10));
      return purge.all(cutoff).map(row => row.id);
    },
    interrupt,
    consumeModelCall(limit) {
      return limit > 0 && consume.run(stamp().slice(0, 10), limit).changes > 0;
    },
    sessionSecret() {
      putSetting.run('session_secret', randomBytes(32).toString('hex'));
      return getSetting.get('session_secret').value;
    },
    close() {
      if (!db) database.close();
    }
  };
}

module.exports = { createTaskStore, RETENTION_DAYS, ACTIVE };
