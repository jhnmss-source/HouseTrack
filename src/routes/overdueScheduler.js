// jobs/overdueScheduler.js: flags late dues as Overdue every day (node-cron)
const cron = require('node-cron');
const db = require('../db');
const { todayManila, getGraceDays, logAudit } = require('../utils/dueHelpers');

// Any Unpaid / Partially Paid due whose (due_date + grace_period_days) is already past becomes Overdue.
// grace_period_days comes from system_settings, so the Admin can change it without touching code.
async function markOverdueDues() {
  const grace = await getGraceDays(db);
  const [result] = await db.query(
    `UPDATE dues SET status = 'Overdue'
     WHERE status IN ('Unpaid', 'Partially Paid')
       AND DATE_ADD(due_date, INTERVAL ? DAY) < ?`,
    [grace, todayManila()]
  );
  if (result.affectedRows > 0) {
    await logAudit(db, null, 'MARK_OVERDUE', 'due', null,
      `Scheduler marked ${result.affectedRows} due(s) as Overdue (grace period ${grace} day(s))`);
  }
  console.log(`[Scheduler] ${result.affectedRows} due(s) marked Overdue`);
  return result.affectedRows;
}

function startOverdueScheduler() {
  // Every day at 12:05 AM Manila time. For a live demo change '5 0 * * *' to '* * * * *' (every minute).
  cron.schedule('5 0 * * *', () => {
    markOverdueDues().catch((err) => console.error('[Scheduler] failed:', err.message));
  }, { timezone: 'Asia/Manila' });

  // Catch-up run on startup, in case the server was off at midnight
  markOverdueDues().catch((err) => console.error('[Scheduler] startup run failed:', err.message));
  console.log('[Scheduler] Overdue check scheduled for 12:05 AM Asia/Manila daily');
}

module.exports = { startOverdueScheduler, markOverdueDues };