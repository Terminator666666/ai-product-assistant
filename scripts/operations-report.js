// Local operators only. Opens SQLite read-only and exports counts, never task content.
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function operationsReport(database, { now = Date.now() } = {}) {
  const upper = new Date(now).toISOString();
  const lower = new Date(now - 7 * 86400000).toISOString();
  const report = {
    generatedAt: upper, window: { from: lower, to: upper, retentionDays: 7,
      scope: 'retained_tasks_only; deleted tasks are absent; unknown legacy diagnostics stay unknown' },
    tasks: { submitted: 0, settled: 0, active: 0, completed: 0, firstAttemptCompleted: 0,
      firstRequestCompleted: 0, completedAfterTaskRetry: 0, manualInput: 0,
      visionAnalyzed: 0, visionUnavailable: 0, missingAttemptDiagnostics: 0,
      firstRequestOutcomeUnknown: 0, firstRequestRateDenominator: 0, firstRequestCompletionRate: null },
    collection: { automaticPassed: 0, automaticFailed: 0, reused: 0, manual: 0, unknown: 0 },
    requests: { started: 0, passed: 0, failed: 0, interrupted: 0, repair: 0,
      transportRetry: 0, textFallback: 0, executionUnknown: 0 },
    failures: { task: {}, request: {} },
    latency: { scope: 'finished model requests including failures', samples: 0, medianMs: null, p95Ms: null },
    warnings: ['Rates are observed counts, not an SLA. First-request rate uses settled retained tasks with known outcomes; legacy unknown outcomes are excluded and counted separately.',
      'No automatic alerting or scheduled snapshots are configured. Save dated reports to retain evidence beyond seven days.']
  };
  const addCode = (target, code) => { if (typeof code === 'string' && /^[A-Z_]{1,60}$/.test(code)) target[code] = (target[code] || 0) + 1; };
  database.exec('BEGIN');
  try {
    const tasks = database.prepare(`SELECT status,
      json_array_length(payload, '$.diagnostics.attempts') AS attemptCount,
      json_extract(payload, '$.diagnostics.attempts[0].status') AS firstStatus,
      json_extract(payload, '$.diagnostics.attempts[0].modelCalls') AS firstCalls,
      json_extract(payload, '$.diagnostics.attempts[0].requests[0].status') AS firstRequestStatus,
      json_extract(payload, '$.result.vision.status') AS vision,
      json_extract(payload, '$.error.code') AS error,
      CASE WHEN length(json_extract(payload, '$.manualText')) > 0
        OR json_extract(payload, '$.rawProduct.source.type') = 'manual' THEN 1 ELSE 0 END AS manual
      FROM tasks WHERE created_at > ? AND created_at <= ?`);
    for (const row of tasks.iterate(lower, upper)) {
      const t = report.tasks;
      t.submitted++;
      if (['queued', 'running'].includes(row.status)) t.active++; else t.settled++;
      if (row.status === 'completed') t.completed++;
      if (row.firstStatus === 'completed') t.firstAttemptCompleted++;
      if (row.firstStatus === 'completed' && row.firstCalls === 1 && row.firstRequestStatus === 'passed') t.firstRequestCompleted++;
      if (row.status === 'completed' && row.attemptCount > 1) t.completedAfterTaskRetry++;
      if (!row.attemptCount) t.missingAttemptDiagnostics++;
      if (!['queued', 'running'].includes(row.status) &&
          (!row.attemptCount || (row.firstStatus === 'completed' && !['passed','failed'].includes(row.firstRequestStatus)))) t.firstRequestOutcomeUnknown++;
      t.manualInput += row.manual;
      if (row.status === 'completed' && row.vision === 'analyzed') t.visionAnalyzed++;
      if (row.status === 'completed' && row.vision === 'unavailable') t.visionUnavailable++;
      addCode(report.failures.task, row.error);
    }
    report.tasks.firstRequestRateDenominator=report.tasks.settled-report.tasks.firstRequestOutcomeUnknown;
    report.tasks.firstRequestCompletionRate = report.tasks.firstRequestRateDenominator
      ? report.tasks.firstRequestCompleted / report.tasks.firstRequestRateDenominator : null;
    for (const row of database.prepare(`SELECT json_extract(a.value, '$.collection.mode') AS mode,
      json_extract(a.value, '$.collection.status') AS status FROM tasks t, json_each(t.payload, '$.diagnostics.attempts') a
      WHERE t.created_at > ? AND t.created_at <= ?`).iterate(lower, upper)) {
      if (row.mode === 'automatic' && row.status === 'passed') report.collection.automaticPassed++;
      else if (row.mode === 'automatic' && row.status === 'failed') report.collection.automaticFailed++;
      else if (row.mode === 'reused') report.collection.reused++;
      else if (row.mode === 'manual') report.collection.manual++;
      else report.collection.unknown++;
    }
    const durations = [];
    for (const row of database.prepare(`SELECT json_extract(r.value, '$.status') AS status,
      json_extract(r.value, '$.purpose') AS purpose, json_extract(r.value, '$.error.code') AS code,
      json_extract(r.value, '$.executionOutcome') AS executionOutcome,
      json_extract(r.value, '$.durationMs') AS durationMs
      FROM tasks t, json_each(t.payload, '$.diagnostics.attempts') a, json_each(a.value, '$.requests') r
      WHERE t.created_at > ? AND t.created_at <= ?`).iterate(lower, upper)) {
      if (['started', 'passed', 'failed', 'interrupted'].includes(row.status)) report.requests[row.status]++;
      if (row.purpose === 'repair') report.requests.repair++;
      if (row.purpose === 'transport_retry') report.requests.transportRetry++;
      if (row.purpose === 'text_fallback') report.requests.textFallback++;
      if (row.executionOutcome === 'unknown') report.requests.executionUnknown++;
      addCode(report.failures.request, row.code);
      if (row.status !== 'started' && Number.isFinite(row.durationMs) && row.durationMs >= 0) durations.push(row.durationMs);
    }
    durations.sort((a, b) => a - b);
    report.latency.samples = durations.length;
    if (durations.length) report.latency.medianMs = durations[Math.floor((durations.length - 1) / 2)];
    if (durations.length >= 20) report.latency.p95Ms = durations[Math.ceil(durations.length * .95) - 1];
    database.exec('COMMIT');
    return report;
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

if (require.main === module) {
  require('dotenv').config();
  const arg = process.argv.slice(2);
  if (arg.length > 1 || (arg.length && !arg[0].startsWith('--database='))) {
    console.error('Usage: node scripts/operations-report.js [--database=D:/path/tasks.sqlite3]');
    process.exitCode = 1;
  } else {
    let database;
    try {
      const filename = arg[0]?.slice(11) || path.resolve(__dirname, '..', process.env.DATA_DIR || 'data', 'tasks.sqlite3');
      database = new DatabaseSync(filename, { readOnly: true });
      database.exec('PRAGMA busy_timeout=5000');
      console.log(JSON.stringify(operationsReport(database), null, 2));
    } catch { console.error('Cannot read task database. Check its path, schema and availability.'); process.exitCode = 1; }
    finally { database?.close(); }
  }
}
module.exports = { operationsReport };
