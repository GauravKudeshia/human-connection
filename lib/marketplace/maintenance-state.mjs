export const maintenanceTaskNames = Object.freeze([
  "beta_daily_check",
  "alert_refresh", "notification_delivery", "session_expiry", "payment_reconciliation",
  "analytics_retention", "privacy_requests", "privacy_retention", "guest_retention", "upload_recovery", "quota_pruning",
]);
export const maintenanceStaleMs = 5 * 60 * 1000;

export function createMaintenanceState(db, { clock = Date.now } = {}) {
  const sql = (query, ...values) => db.prepare(query).bind(...values);
  async function start(runId) {
    const now = clock();
    await sql(`INSERT INTO mp_maintenance_state(name,run_id,started_at,status,failed_tasks)
      VALUES('marketplace',?,?,'RUNNING','[]') ON CONFLICT(name) DO UPDATE SET
      run_id=excluded.run_id,started_at=excluded.started_at,finished_at=NULL,
      status='RUNNING',failed_tasks='[]' WHERE excluded.started_at>=mp_maintenance_state.started_at`, runId, now).run();
  }
  async function finish(runId, failures) {
    const failedTasks = [...new Set(failures)].filter(name => maintenanceTaskNames.includes(name) || name === "maintenance_recording");
    const now = clock();
    await sql(`UPDATE mp_maintenance_state SET finished_at=?,status=?,failed_tasks=?,
      last_success_at=CASE WHEN ?=0 THEN ? ELSE last_success_at END
      WHERE name='marketplace' AND run_id=?`, now, failedTasks.length ? "FAILED" : "PASSED",
      JSON.stringify(failedTasks), failedTasks.length, now, runId).run();
  }
  async function read() {
    const row = await sql("SELECT started_at,finished_at,last_success_at,status,failed_tasks FROM mp_maintenance_state WHERE name='marketplace'").first();
    if (!row) return { status: "NEVER_RUN", lastSuccessAt: null, failedTasks: [], stale: true };
    let tasks = [];
    try { tasks = JSON.parse(row.failed_tasks); } catch { /* Invalid telemetry is not trusted. */ }
    const failedTasks = Array.isArray(tasks) ? tasks.filter(name => maintenanceTaskNames.includes(name) || name === "maintenance_recording") : [];
    return {
      status: row.status, startedAt: row.started_at, finishedAt: row.finished_at,
      lastSuccessAt: row.last_success_at, failedTasks,
      stale: row.last_success_at === null || row.last_success_at > clock() || clock() - row.last_success_at > maintenanceStaleMs,
    };
  }
  return { start, finish, read };
}
